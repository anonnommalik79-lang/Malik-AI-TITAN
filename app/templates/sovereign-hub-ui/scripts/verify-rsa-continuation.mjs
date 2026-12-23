import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { resolve } from "node:path"
import { test } from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"

const maxEnginePath = "lib/server/malik-max-engine.ts"
const filesUnderTest = [maxEnginePath, "lib/ai/code-continuation.ts", "lib/ai/answer-completion.ts", "app/api/stream/route-impl.ts"]
const baselineSources = Object.fromEntries(filesUnderTest.map(file => [resolve(file), process.env.MALIK_TEST_BASELINE
  ? execFileSync("git", ["show", `${process.env.MALIK_TEST_BASELINE}:./${file}`], { encoding: "utf8" }) : undefined]))
const load = workTestLoader({
  "@/lib/server/request-entitlement": { resolveRequestEntitlement: async () => ({ authenticated: true, userId: "fixture", plan: "owner" }) },
}, baselineSources)
const { runMalikMax } = load(maxEnginePath)
const prompt = "Напиши полный код Python для RSA с p=1000000007, q=1000000009 и e=65537"
const prefix = "```python\np = 1000000007\nq = 1000000009\ne = 65537\nn = p * q\nd = pow(e, -1, (p - 1) * (q - "
const remainder = "1))\nmessage = 42\ncipher = pow(message, e, n)\nassert pow(cipher, d, n) == message\nprint(n, cipher)\n```"
const divergent = "```python\np = 61\nq = 53\ne = 17\nprint(pow(42, e, p * q))\n```"

function lane(id) {
  return { id, provider: "fixture", providerModel: id, protocol: "openai", label: id,
    key: "fixture", keyIndex: 0, power: 90, vision: false,
    def: { id, label: id, provider: "openai", providerModel: id, tier: "free", capabilities: ["text"] },
    direct: { url: "https://fixture.invalid/" + id, outputCap: 16000 } }
}
function stream(text, finish, usage) {
  const event = value => "data: " + JSON.stringify(value) + "\n\n"
  const pieces = text.match(/[\s\S]{1,27}/gu) || []
  const frames = pieces.map(content => event({ choices: [{ index: 0, delta: { content } }] }))
  frames.push(event({ choices: [{ index: 0, delta: {}, finish_reason: finish }] }))
  if (usage) frames.push(event({ choices: [], usage }))
  return new Response(frames.join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } })
}

test("MAX never appends a rewritten RSA program inside the first draft", async () => {
  let calls = 0
  let streamed = ""
  const result = await runMalikMax({ prompt, systemPrompt: "Answer in code", maxTokens: 8000, onToken: text => { streamed += text } }, {
    lanes: [lane("rsa-rewrite"), lane("rsa-recovery")],
    fetcher: async (_url, init) => {
      const count = calls++
      if (count === 0) return stream(prefix, "length")
      if (count === 1) return stream(divergent, "stop")
      const request = JSON.parse(init.body)
      const anchor = request.messages.at(-1).content.match(/CONTINUATION CHECKPOINT \(JSON string\): (.+)/)?.[1]
      assert.ok(anchor, "recovery must request the exact checkpoint")
      return stream(JSON.parse(anchor) + remainder, "stop")
    },
  })
  assert.equal(streamed, prefix + remainder)
  assert.equal(result.content, prefix + remainder)
  assert.equal(result.incomplete, undefined)
  assert.equal(calls, 3)
  // The encrypted value is independently computed with integer modular power.
  let n = 1000000007n * 1000000009n, base = 42n, power = 65537n, cipher = 1n
  while (power) {
    if (power % 2n) cipher = cipher * base % n
    base = base * base % n
    power >>= 1n
  }
  const code = result.content.split("\n").slice(1, -1).join("\n")
  const run = spawnSync("python3", ["-I", "-c", code], { encoding: "utf8", timeout: 3000 })
  assert.equal(run.status, 0, run.stderr)
  assert.equal(run.stdout.trim(), `${n} ${cipher}`)
})

/** Ordinary chat entry point, real MAX and fallback ordering. No network,
 * session writes or quota changes: provider and account boundaries are fixtures. */
const app = {
  path: "app/api/stream/route.ts",
  prompt: "Напиши полный JavaScript-код функции paint(ctx) для заливки холста градиентом. Верни один блок кода.",
  head: [
    "```javascript",
    "function paint(ctx) {",
    "  const grad = ctx.createLinearGradient(0, 0, 80, 80);",
    "  grad.addColorStop(0, 'rgba(",
  ].join("\n"),
  tail: [
    "20,80,160,0.5)');",
    "  grad.addColorStop(1, 'rgba(0,0,0,0)');",
    "  ctx.fillStyle = grad;",
    "  ctx.fillRect(0, 0, 80, 80);",
    "}",
    "```",
  ].join("\n"),
}
const models = {
  eliteA: "gpt-5-fixture",
  eliteB: "grok-4-fixture",
  reserve: "meta/llama-3.3-70b-instruct",
}
const decodeCheckpoint = value => {
  const marker = value.match(/CONTINUATION CHECKPOINT \(JSON string\): (.+)/u)?.[1]
  return marker ? JSON.parse(marker) : null
}
const normalizeFenceEol = value => value.replace(/\r(?!\n)/gu, "\n")
async function withChatFixture(run) {
  const previousFetch = globalThis.fetch
  const oldEnvironment = { ...process.env }
  // Strip pre-existing credentials and provider controls to avoid enabling a
  // real integration. The mocked fetch fails closed for every unexpected URL.
  for (const key of Object.keys(process.env)) if (/API_KEY|TOKEN|PASSWORD|^MALIK_|_BASE_URL$|^ALLOW_ROUTER_PAYG_MODELS$/i.test(key)) delete process.env[key]
  Object.assign(process.env, {
    OPENAI_API_KEY: "fixture-openai-1", OPENAI_API_KEY_1: "fixture-openai-2",
    OPENAI_CODE_MODEL: models.eliteA, OPENAI_BASE_URL: "https://elite-a.fixture.invalid",
    XAI_API_KEY: "fixture-xai", GROK_CODE_MODEL: models.eliteB, GROK_BASE_URL: "https://elite-b.fixture.invalid",
    NVIDIA_NIM_API_KEY: "fixture-nim", NVIDIA_NIM_CODE_MODEL: models.reserve,
    NVIDIA_NIM_BASE_URL: "https://reserve.fixture.invalid", NVIDIA_NIM_ENABLED: "false",
    MALIK_MUSE_ENABLED: "0",
  })
  const calls = [], pendingAfter = []
  let respond = () => { throw new Error("Unexpected fixture call") }
  globalThis.fetch = async (url, init) => {
    const host = new URL(url).hostname
    assert.ok(["elite-a.fixture.invalid", "elite-b.fixture.invalid", "reserve.fixture.invalid"].includes(host), "fixture forbids every real network call")
    const request = JSON.parse(init.body)
    const checkpoint = decodeCheckpoint(request.messages.at(-1).content)
    const attempt = { model: request.model, checkpoint, limit: request.max_completion_tokens ?? request.max_tokens, signal: init.signal }
    calls.push(attempt)
    return respond(attempt, calls)
  }
  const owner = { userId: "max-recovery-fixture", authenticated: true, plan: "pro" }
  try {
    const routeLoader = workTestLoader({
      "next/server": { after: fn => pendingAfter.push(fn) },
      "@/lib/auth/server": { getOptionalWorkOSAuth: async () => ({ user: { id: owner.userId } }) },
      "@/lib/server/request-entitlement": { resolveRequestEntitlement: async () => owner },
      "@/lib/server/account-addressing": { addressChatResponse: response => response, withVerifiedComicChatContext: body => body },
      "@/lib/server/founder-request-audit": { withFounderRequestAudit: handler => handler },
      "@/lib/server/malik-agent-runtime": { prepareMalikAgentRuntime: async () => null },
      "@/lib/limits/rate-limit": { checkUsageLimit: async () => ({ ok: true }), recordChatUsage: async () => {} },
      "@/lib/server/daily-text-token-quota": { getDailyTextTokenQuota: () => ({ remaining: 8000 }) },
      "@/lib/malik-compute/runtime": {
        withCompute: handler => handler, observeComputeResult: () => {}, hasReservedGuestChatCompute: () => true,
      },
    }, baselineSources)
    const { POST } = routeLoader(app.path)
    const { ChatTextBuffer, parseChatSseFrame } = routeLoader("lib/ai/chat-stream-contract.ts")
    const { CONTINUE_PROMPT, resumeText } = routeLoader("lib/ai/answer-completion.ts")
    const post = (prompt = app.prompt, extra = {}, signal) => POST(new Request("https://malik.fixture.invalid/api/stream", {
      method: "POST", headers: { "content-type": "application/json", accept: "text/event-stream" }, signal,
      body: JSON.stringify({ originalQuestion: prompt, prompt, model: "malik-max", workspaceMode: "chat", stream: true,
        disableResearch: true, maxTokens: 2400, chatRecovery: true, ...extra }),
    }))
    const read = async response => {
      assert.equal(response.status, 200)
      assert.match(response.headers.get("content-type"), /^text\/event-stream/)
      const raw = await response.text()
      const frames = raw.split("\n\n").map(parseChatSseFrame).filter(Boolean)
      const buffer = new ChatTextBuffer()
      const content = frames.filter(event => event.type === "content")
      const done = frames.filter(event => event.type === "done")
      assert.equal(frames.filter(event => event.type === "error").length, 0, raw.slice(-2000))
      assert.equal(done.length, 1)
      for (const event of content) buffer.apply(event.payload)
      const streamed = buffer.content
      buffer.complete(done[0].payload)
      for (const after of pendingAfter.splice(0)) await after()
      return { answer: normalizeFenceEol(buffer.content), rawAnswer: buffer.content,
        streamed: normalizeFenceEol(streamed), done: done[0].payload }
    }
    await run({ post, read, calls, setResponse: fn => { respond = fn }, CONTINUE_PROMPT, resumeText })
  } finally {
    globalThis.fetch = previousFetch
    for (const key of Object.keys(process.env)) if (!(key in oldEnvironment)) delete process.env[key]
    Object.assign(process.env, oldEnvironment)
  }
}

function assertCompletedCanvas(value) {
  assert.equal(value.answer, app.head + app.tail)
  assert.equal(value.done.incomplete, null)
  assert.doesNotMatch(value.answer, /Ответ не завершён/)
  assert.equal(value.answer.match(/^```/gmu).length, 2)
  const script = value.answer.split("\n").slice(1, -1).join("\n")
  // Execute only this fixed, byte-for-byte fixture, never arbitrary model code.
  const paint = new Function(`${script}\nreturn paint`)()
  const stops = [], fills = []
  const gradient = { addColorStop: (...args) => stops.push(args) }
  const ctx = { createLinearGradient: () => gradient, fillRect: (...args) => fills.push(args) }
  paint(ctx)
  assert.deepEqual(stops, [[0, "rgba(20,80,160,0.5)"], [1, "rgba(0,0,0,0)"]])
  assert.deepEqual(fills, [[0, 0, 80, 80]])
  assert.equal(ctx.fillStyle, gradient)
}

test("public MAX chat finishes an interrupted JavaScript string after a matching fenced CRLF checkpoint", async () => {
  await withChatFixture(async fixture => {
    fixture.setResponse(attempt => !attempt.checkpoint ? stream(app.head, "length")
      : stream("```javascript\r\n" + attempt.checkpoint.replaceAll("\n", "\r\n") + app.tail, "stop"))
    const result = await fixture.read(await fixture.post())
    assertCompletedCanvas(result)
    assert.equal(fixture.calls.length, 2, "no unnecessary third model call")
  })
})

test("public MAX chat tries the reserve when faster models return unanchored rewrites", async () => {
  await withChatFixture(async fixture => {
    fixture.setResponse(attempt => !attempt.checkpoint ? stream(app.head, "length")
      : attempt.model === models.reserve ? stream(attempt.checkpoint + app.tail, "stop") : stream(divergent, "stop"))
    const result = await fixture.read(await fixture.post())
    assertCompletedCanvas(result)
    assert.doesNotMatch(result.streamed, /p = 61/)
    assert.deepEqual(fixture.calls.map(call => call.model), [models.eliteA, models.eliteA, models.eliteB, models.reserve])
    assert.equal(result.done.model, models.reserve)
  })
})

test("all rejected continuations keep the exact partial answer and a real Continue action", async () => {
  await withChatFixture(async fixture => {
    fixture.setResponse(attempt => !attempt.checkpoint ? stream(app.head, "length") : stream(divergent, "stop"))
    const partial = await fixture.read(await fixture.post())
    assert.equal(partial.done.incomplete?.reason, "continuation-failed")
    assert.equal(partial.done.incomplete?.openFence, true)
    assert.equal(partial.done.model, models.eliteA, "only a model whose text was accepted may be attributed")
    assert.equal(fixture.resumeText(partial.rawAnswer), app.head)
    assert.match(partial.answer, /блок кода не закрыт.*Продолжить/u)
    assert.doesNotMatch(partial.answer, /p = 61/)
    assert.deepEqual(fixture.calls.map(call => call.model), [models.eliteA, models.eliteA, models.eliteB, models.reserve])
    fixture.setResponse(attempt => stream("```javascript\r\n" + attempt.checkpoint.replaceAll("\n", "\r\n") + app.tail, "stop"))
    const command = fixture.CONTINUE_PROMPT.ru.text
    const resumed = await fixture.read(await fixture.post(command, { messages: [
      { role: "user", content: app.prompt }, { role: "assistant", content: partial.rawAnswer }, { role: "user", content: command },
    ] }))
    assertCompletedCanvas(resumed)
    assert.equal(fixture.calls.length, 5, "a new manual resume gets a fresh, bounded attempt")
  })
})
test("the saved warning preserves spaces, indentation and existing code before a manual resume", () => {
  const { resumeText, withIncompleteNote, hasOpenFence } = load("lib/ai/answer-completion.ts")
  for (const lead of [app.head, "```python\ndef apply():\n", "~~~~js\r\nconst label = 'x "]) {
    for (const whitespace of [" ", "  ", "\n    ", "\t", "\r\n\t"]) {
      const partial = lead + whitespace
      const stored = withIncompleteNote(partial, { reason: "continuation-failed", openFence: true })
      assert.equal(hasOpenFence(stored), false, "display fence is closed")
      assert.equal(resumeText(stored), partial, "recovery keeps original source")
    }
  }
})

test("the checkpoint never accepts a guessed suffix, altered indentation or a different language", () => {
  const { checkedCodeContinuation, codeContinuationCheckpoint } = load("lib/ai/code-continuation.ts")
  const checkpoint = codeContinuationCheckpoint(app.head)
  assert.equal(checkedCodeContinuation(app.head, checkpoint + app.tail), app.tail)
  assert.equal(checkedCodeContinuation(app.head, checkpoint.replaceAll("\n", "\r") + app.tail), app.tail)
  for (const invalid of [
    app.tail, "\n" + checkpoint + app.tail, checkpoint.slice(1) + app.tail, checkpoint + "   ",
    "```python\n" + checkpoint + app.tail, "~~~javascript\n" + checkpoint + app.tail,
    "```javascript\n" + checkpoint.replace("  grad", " grad") + app.tail,
  ]) assert.equal(checkedCodeContinuation(app.head, invalid), null)
})

test("rejected output counts against the MAX allowance and never buys another attempt", async () => {
  const caps = []
  let visible = ""
  const result = await runMalikMax({
    prompt: app.prompt, systemPrompt: "Return exactly the code.", maxTokens: 96,
    onToken(chunk) { visible += chunk },
  }, {
    lanes: [lane("budget-a"), lane("budget-b")],
    fetcher: async (_url, init) => {
      const body = JSON.parse(init.body)
      caps.push(body.max_tokens)
      return caps.length === 1
        ? stream(app.head, "length", { prompt_tokens: 80, completion_tokens: 61 })
        : stream(divergent, "stop", { prompt_tokens: 80, completion_tokens: 35 })
    },
  })
  assert.deepEqual(caps, [96, 35])
  assert.equal(result.incomplete?.reason, "budget")
  assert.equal(result.content, app.head)
  assert.equal(visible, app.head)
})

test("an exact suffix moves the checkpoint and allows a previously rejected model again", async () => {
  const [a, b] = [lane("new-checkpoint-a"), lane("new-checkpoint-b")]
  const first = app.tail.slice(0, app.tail.indexOf("\n") + 1), rest = app.tail.slice(first.length)
  let content = ""
  const calls = []
  const result = await runMalikMax({ prompt: app.prompt, systemPrompt: "Answer in code", maxTokens: 4000,
    onToken(chunk) { content += chunk },
  }, {
    lanes: [a, b],
    fetcher: async (url, init) => {
      const model = new URL(url).pathname.slice(1)
      calls.push(model)
      const anchor = decodeCheckpoint(JSON.parse(init.body).messages.at(-1).content)
      switch (calls.length) {
        case 1: return stream(app.head, "length")
        case 3: return stream(anchor + first, "length")
        case 5: return stream(anchor + rest, "stop")
        default: return stream(divergent, "stop")
      }
    },
  })
  assert.deepEqual(calls, [a.id, a.id, b.id, b.id, a.id])
  assert.deepEqual([result.content, content], [app.head + app.tail, app.head + app.tail])
  assert.equal(result.incomplete, undefined)
})

test("Stop in an alternate MAX continuation aborts that provider and prevents further calls", { timeout: 20_000 }, async () => {
  await withChatFixture(async fixture => {
    const request = new AbortController()
    let reachedAlternate
    const alternateReady = new Promise(resolve => { reachedAlternate = resolve })
    fixture.setResponse((attempt, calls) => {
      if (!attempt.checkpoint) return stream(app.head, "length")
      if (calls.length === 2) return stream(divergent, "stop")
      return new Promise((_resolve, reject) => {
        attempt.signal.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError")), { once: true })
        reachedAlternate(attempt)
      })
    })
    const response = await fixture.post(app.prompt, {}, request.signal)
    const reading = response.text()
    const alternate = await alternateReady
    request.abort()
    const wire = await reading
    assert.equal(alternate.model, models.eliteB)
    assert.equal(alternate.signal.aborted, true)
    assert.equal(fixture.calls.length, 3)
    assert.doesNotMatch(wire, /event: done|p = 61|20,80,160,0.5/u)
  })
})

const sitePrompt = "Сделай одностраничный сайт студии «Акцент»: один файл index.html, без анимации, изображений и внешних ресурсов. Верни HTML код здесь."
const page = viewport => [
  "```html", "<!doctype html><html lang=\"ru\">",
  "<head><meta charset=\"utf-8\">",
  viewport ? '<meta name="viewport" content="width=device-width,initial-scale=1">' : "",
  "<title>Акцент</title></head><body><main><h1>Акцент</h1><p>Студия света</p></main></body></html>",
  "```",
].join("\n")

test("an exhausted MAX site keeps its open checkpoint and cannot start an unrelated upgrade draft", async () => {
  const partial = "```html\n<!doctype html><html><body><canvas></canvas><script>\n" + app.head.split("\n").slice(1).join("\n")
  await withChatFixture(async fixture => {
    fixture.setResponse((attempt, calls) => calls.length === 1 ? stream(partial, "length")
      : attempt.checkpoint ? stream(divergent, "stop") : stream(page(true), "stop"))
    const result = await fixture.read(await fixture.post(sitePrompt))
    assert.equal(result.done.incomplete?.reason, "continuation-failed")
    assert.equal(fixture.resumeText(result.rawAnswer), partial)
    assert.equal(fixture.calls.length, 4)
    assert.doesNotMatch(result.answer, /Студия света/)
  })
})

test("a finished MAX site still receives the one audited upgrade", async () => {
  await withChatFixture(async fixture => {
    fixture.setResponse((_attempt, calls) => stream(page(calls.length > 1), "stop"))
    const result = await fixture.read(await fixture.post(sitePrompt))
    assert.equal(result.done.incomplete, null)
    assert.equal(fixture.calls.length, 2)
    assert.match(result.answer, /meta name="viewport"/)
    assert.equal(result.answer.match(/^```/gmu).length, 2)
  })
})
