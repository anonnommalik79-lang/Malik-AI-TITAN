// MalikLLM MAX engine: lanes race, the first to write wins and streams, dead
// lanes are rested, a dropped answer is finished by another lane, and every
// provider's stream format is read. Providers are simulated; no network.
//
//   npm run test:max

import assert from "node:assert/strict"

const root = new URL("..", import.meta.url).pathname
const engine = await import(`${root}lib/server/malik-max-engine.ts`)
const god = await import(`${root}lib/ai/answer-budget.ts`)

let failures = 0
let count = 0
async function check(name, fn) {
  count += 1
  try {
    await fn()
    console.log(`  ok  ${name}`)
  } catch (error) {
    failures += 1
    console.log(`  FAIL ${name}\n       ${String(error?.stack || error).split("\n").slice(0, 3).join("\n       ")}`)
  }
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms)
  signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("aborted")) }, { once: true })
})

let laneSeq = 0
function lane(name, { protocol = "openai", power = 80, vision = false } = {}) {
  laneSeq += 1
  return {
    id: `test:${name}#${laneSeq}`,
    provider: `test-${protocol}`,
    providerModel: name,
    label: name,
    protocol,
    keyIndex: 0,
    key: "k",
    def: {
      id: `max:test:${name}`,
      label: name,
      description: "test",
      tier: "free",
      provider: "openai",
      providerModel: name,
      capabilities: vision ? ["text", "vision"] : ["text"],
      brand: "router",
      hidden: true,
    },
    direct: { url: `https://fake.test/${name}`, outputCap: 16_000 },
    power,
    vision,
  }
}

function sse(lines, { delay = 5, failAfter, signal } = {}) {
  const encoder = new TextEncoder()
  let index = 0
  return new ReadableStream({
    async pull(controller) {
      try {
        if (failAfter !== undefined && index === failAfter) throw new Error("connection reset")
        if (index >= lines.length) return controller.close()
        await sleep(delay, signal)
        controller.enqueue(encoder.encode(`${lines[index]}\n\n`))
        index += 1
      } catch (error) {
        controller.error(error)
      }
    },
  })
}

const RESTART_REPEAT = "Section two describes how packets travel between networks, hop by hop, each router choosing the next step from its own table. Section three explains how names become addresses: a resolver asks the root, the zone, then the authoritative server, and caches the reply for later requests. "
const RESTART_FIRST = `Section one introduces the subject and the questions this story answers. ${RESTART_REPEAT}`
const openaiChunk = (text, finish) => `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: finish || null }] })}`
const words = (text) => text.match(/\S+\s*/g)

/** A fake provider: the last path segment says how it behaves. */
function makeFetcher(log = []) {
  return async (url, init) => {
    const name = new URL(url).pathname.slice(1)
    const signal = init.signal
    const body = JSON.parse(init.body)
    log.push({ name, body })
    const stream = (lines, options = {}) => new Response(sse(lines, { ...options, signal }), { status: 200, headers: { "content-type": "text/event-stream" } })
    if (name.startsWith("slow")) {
      await sleep(1500, signal)
      return stream([...words("Slow lane answer.").map((w) => openaiChunk(w)), openaiChunk("", "stop"), "data: [DONE]"])
    }
    if (name.startsWith("fast")) return stream([...words("Fast lane wins the race and writes the whole answer.").map((w) => openaiChunk(w)), openaiChunk("", "stop"), "data: [DONE]"])
    if (name.startsWith("missing")) return new Response(JSON.stringify({ error: { message: "The model `x` does not exist" } }), { status: 404, headers: { "content-type": "application/json" } })
    if (name.startsWith("limited")) return new Response(JSON.stringify({ error: { message: "Rate limit" } }), { status: 429, headers: { "content-type": "application/json", "retry-after": "30" } })
    if (name.startsWith("cut")) return stream(words("First half of a long answer that stops right").map((w) => openaiChunk(w)), { failAfter: 8 })
    if (name.startsWith("finisher")) {
      const prompt = JSON.stringify(body.messages)
      const text = /CURRENT ANSWER TAIL/.test(prompt) ? "stops right here and then the answer is complete." : "Finisher original answer."
      return stream([...words(text).map((w) => openaiChunk(w)), openaiChunk("", "stop")])
    }
    if (name.startsWith("long")) {
      const prompt = JSON.stringify(body.messages)
      if (/CURRENT ANSWER TAIL/.test(prompt)) return stream([...words("Part two ends the answer.").map((w) => openaiChunk(w)), openaiChunk("", "stop")])
      return stream([...words("Part one of a very long answer. ").map((w) => openaiChunk(w)), openaiChunk("", "length")])
    }
    // A continuation that restarts far back (more than the old 240-char seam).
    if (name.startsWith("restart")) {
      const prompt = JSON.stringify(body.messages)
      if (/CURRENT ANSWER TAIL/.test(prompt)) return stream([...words(`${RESTART_REPEAT}Section four closes the story with a clear ending.`).map((w) => openaiChunk(w)), openaiChunk("", "stop")])
      return stream([...words(RESTART_FIRST).map((w) => openaiChunk(w)), openaiChunk("", "length")])
    }
    // Every call stops on the length limit and re-sends the same text: no progress.
    if (name.startsWith("stuck")) return stream([...words("Stuck answer fragment that keeps hitting the token limit again and again ").map((w) => openaiChunk(w)), openaiChunk("", "length")])
    // The first call is cut by its length limit; the continuation call fails.
    if (name.startsWith("contfail")) {
      const prompt = JSON.stringify(body.messages)
      if (/CURRENT ANSWER TAIL/.test(prompt)) return new Response(JSON.stringify({ error: { message: "The model `x` does not exist" } }), { status: 404, headers: { "content-type": "application/json" } })
      return stream([...words("The first part of an answer that the provider cut off by its length limit right ").map((w) => openaiChunk(w)), openaiChunk("", "length")])
    }
    if (name.startsWith("think")) return stream([openaiChunk("<thi"), openaiChunk("nk>hidden plan</th"), openaiChunk("ink>Visible "), openaiChunk("answer only."), openaiChunk("", "stop")])
    if (name.startsWith("quota")) return stream([openaiChunk("Insufficient balance: please topup your account to continue using this model."), openaiChunk("", "stop")])
    if (name.startsWith("json")) return new Response(JSON.stringify({ choices: [{ message: { content: "Plain JSON answer from a lane that does not stream." }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } })
    if (name.startsWith("gemini")) return stream([
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "thinking", thought: true }] } }] })}`,
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "Gemini streamed " }] } }] })}`,
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "this answer." }] }, finishReason: "STOP" }] })}`,
    ])
    if (name.startsWith("claude")) return stream([
      `event: message_start\ndata: ${JSON.stringify({ type: "message_start" })}`,
      `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "Claude streamed " } })}`,
      `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "this answer." } })}`,
      `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" } })}`,
    ])
    if (name.startsWith("silent")) {
      await sleep(60_000, signal)
      return stream([])
    }
    return new Response("unknown", { status: 500 })
  }
}

const raceTiming = { hedgeMs: 250, firstTokenMs: 4_000, firstDeadlineMs: 6_000, idleMs: 3_000, totalMs: 20_000 }
const call = { prompt: "Explain something", systemPrompt: "Be helpful.", maxTokens: 800, codeMode: false, fastMode: false }

function pendingProviderStream(lines, recurringLine) {
  const encoder = new TextEncoder()
  let safetyTimer
  let recurringTimer
  let cancelled = false
  const stopTimers = () => {
    clearTimeout(safetyTimer)
    clearInterval(recurringTimer)
  }
  const response = new Response(new ReadableStream({
    start(controller) {
      const enqueue = (line) => controller.enqueue(encoder.encode(line + "\n\n"))
      lines.forEach(enqueue)
      if (recurringLine) recurringTimer = setInterval(() => enqueue(recurringLine), 20)
      // Let the test fail rather than hang when cancellation is broken.
      safetyTimer = setTimeout(() => { stopTimers(); controller.close() }, 1_000)
    },
    cancel() {
      cancelled = true
      stopTimers()
    },
  }), { headers: { "content-type": "text/event-stream" } })
  return { response, wasCancelled: () => cancelled }
}

await check("Stop on the first MAX token cancels the body and leaves no race timers", async () => {
  // This is the first test in the serial runner: count timers before making
  // the upstream so its own safety timer must be released as well.
  const timers = () => process.getActiveResourcesInfo().filter(type => type === "Timeout").length
  const before = timers()
  const upstream = pendingProviderStream([openaiChunk("Hello."), openaiChunk("Later token.")])
  const controller = new AbortController()
  let visible = ""
  await assert.rejects(engine.raceLanes({
    lanes: [lane("cancel-on-first-token")], call, minFlush: 2, ...raceTiming, signal: controller.signal,
    fetcher: async () => upstream.response,
    onToken(chunk) { visible += chunk; controller.abort() },
  }), { name: "AbortError" })
  assert.equal(visible, "Hello.")
  assert.equal(upstream.wasCancelled(), true)
  assert.equal(timers(), before)
})

await check("a MAX lane timing out after JSON headers releases the stalled body and retries once", async () => {
  let cancelled = false, visible = "", calls = 0
  const stalled = new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{"choices":[')) },
    cancel() { cancelled = true },
  }), { headers: { "content-type": "application/json" } })
  const result = await engine.raceLanes({
    lanes: [lane("stalled-json"), lane("backup-json")], call, minFlush: 2,
    ...raceTiming, firstTokenMs: 100, maxParallel: 1, onToken(chunk) { visible += chunk },
    fetcher: async () => ++calls === 1 ? stalled : Response.json({ output_text: "Fresh result." }),
  })
  assert.equal(cancelled, true)
  assert.equal(stalled.body.locked, false)
  assert.equal(calls, 2)
  assert.equal(visible, "Fresh result.")
  assert.equal(result.content, visible)
})

await check("non-streaming MAX continuations preserve spaces and paragraphs at the saved prefix", async () => {
  const previous = "Первый абзац заканчивается"
  for (const tail of [" здесь.", "\n\nВторой абзац."]) {
    let visible = ""
    const result = await engine.runMalikMax({
      prompt: "Напиши небольшой рассказ.", systemPrompt: "Finish.", maxTokens: 2000,
      resumeFrom: previous, emitResumedPrefix: false, onToken(chunk) { visible += chunk },
    }, { lanes: [lane("json-resume")], fetcher: async () =>
      Response.json({ choices: [{ message: { content: tail }, finish_reason: "stop" }] }) })
    assert.equal(visible, tail)
    assert.equal(result.content, previous + tail)
    assert.equal(result.incomplete, undefined)
  }
})

await check("JSON answers keep only visible text parts, including after split UTF-8 bytes", async () => {
  const parts = [{ type: "reasoning", text: "draft" }, { thought: true, text: "hidden" },
    { type: "text", text: "Сәлем" }, { type: "output_text", text: " 🌍!" }]
  const payload = JSON.stringify({ choices: [{ message: { content: parts }, finish_reason: "stop" }] }, null, 2)
  const body = new ReadableStream({
    start(controller) {
      for (const byte of new TextEncoder().encode(payload)) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  let visible = ""
  const result = await engine.raceLanes({
    lanes: [lane("json-private-parts")], call, minFlush: 2, ...raceTiming,
    onToken(chunk) { visible += chunk },
    fetcher: async () => new Response(body, { headers: { "content-type": "application/json; charset=utf-8" } }),
  })
  assert.equal(visible, "Сәлем 🌍!")
  assert.equal(result.content, visible)
  assert.equal(result.finishReason, "stop")
})

await check("a JSON error envelope or malformed UTF-8 cannot win MAX with stale draft text", async () => {
  const draft = { choices: [{ message: { content: "Untrusted draft" }, finish_reason: "stop" }] }
  const badBytes = new TextEncoder().encode(JSON.stringify(draft))
  badBytes[badBytes.indexOf(85)] = 0xff
  for (const bad of [Response.json({ ...draft, error: { message: "failed" } }),
    new Response(badBytes, { headers: { "content-type": "application/json" } })]) {
    let visible = "", calls = 0
    const result = await engine.raceLanes({
      lanes: [lane("broken-json"), lane("replacement-json")], call, minFlush: 2, ...raceTiming,
      onToken(chunk) { visible += chunk },
      fetcher: async () => ++calls === 1 ? bad : Response.json({ result: { response: "Valid answer." } }),
    })
    assert.equal(visible, "Valid answer.")
    assert.equal(result.content, visible)
    assert.equal(calls, 2)
  }
})

await check("MAX stops oversized JSON before the document can supply a winning answer", async () => {
  const { MAX_CHAT_SSE_FRAME_CHARS } = await import("../lib/ai/chat-stream-contract.ts")
  const spaces = new Uint8Array(256 * 1024).fill(32)
  let chunks = Math.ceil(MAX_CHAT_SSE_FRAME_CHARS / spaces.length) + 1
  let cancelled = false, calls = 0
  const oversized = new Response(new ReadableStream({
    pull(controller) {
      if (chunks-- > 0) return controller.enqueue(spaces)
      controller.enqueue(new TextEncoder().encode('{"output_text":"Wrong answer."}'))
      controller.close()
    },
    cancel() { cancelled = true },
  }), { headers: { "content-type": "application/json" } })
  const result = await engine.raceLanes({
    lanes: [lane("oversized-json"), lane("small-json")], call, minFlush: 2, ...raceTiming,
    onToken() {}, fetcher: async () => ++calls === 1 ? oversized : Response.json({ output_text: "Retry succeeded." }),
  })
  assert.equal(cancelled, true)
  assert.equal(calls, 2)
  assert.equal(result.content, "Retry succeeded.")
})

await check("newline-delimited JSON is a stream, not one malformed JSON document", async () => {
  const lines = [openaiChunk("One "), openaiChunk("answer.", "stop")].map(line => line.slice(6))
  let visible = ""
  const result = await engine.raceLanes({
    lanes: [lane("ndjson")], call, minFlush: 2, ...raceTiming, onToken(chunk) { visible += chunk },
    fetcher: async () => new Response(lines.join("\n"), { headers: { "content-type": "application/x-ndjson" } }),
  })
  assert.equal(visible, "One answer.")
  assert.equal(result.content, visible)
  assert.equal(result.interrupted, false)
})

await check("MAX does not start a second draft for a literal Markdown marker in prose", async () => {
  const answer = "The marker ``` starts a block when placed at the beginning of a line."
  let calls = 0, visible = ""
  const result = await engine.runMalikMax({
    prompt: "Explain Markdown in a single sentence.", systemPrompt: "Be helpful.",
    onToken(chunk) { visible += chunk },
  }, { lanes: [lane("inline-fence")], fetcher: async () =>
    Response.json({ output_text: ++calls === 1 ? answer : "Unrequested second answer." }) })
  assert.equal(calls, 1)
  assert.equal(visible, answer)
  assert.equal(result.content, visible)
  assert.equal(result.incomplete, undefined)
})

await check("a real tilde fence is completed in the same MAX message after an early STOP", async () => {
  const first = "An example:\n~~~text\nFirst line."
  const tail = "\nSecond line.\n~~~"
  let calls = 0, visible = ""
  const result = await engine.runMalikMax({
    prompt: "Explain Markdown with an example.", systemPrompt: "Be helpful.",
    onToken(chunk) { visible += chunk },
  }, { lanes: [lane("tilde-fence")], fetcher: async () =>
    Response.json({ choices: [{ message: { content: ++calls === 1 ? first : tail }, finish_reason: "stop" }] }) })
  assert.equal(calls, 2)
  assert.equal(visible, first + tail)
  assert.equal(result.content, visible)
  assert.equal(result.incomplete, undefined)
})

await check("a finished provider stream releases its reader even when the connection stays open", async () => {
  const answer = "The provider finished the complete answer."
  const usage = { prompt_tokens: 7, completion_tokens: 4, total_tokens: 11 }
  const upstream = pendingProviderStream([
    openaiChunk(answer),
    openaiChunk("", "stop"),
    "data: " + JSON.stringify({ choices: [], usage }),
    "data: [DONE]",
  ])
  const result = await engine.raceLanes({
    lanes: [lane("finished-open-connection")], call, onToken: () => {}, minFlush: 2,
    fetcher: async () => upstream.response, ...raceTiming,
  })
  assert.equal(result.content, answer)
  assert.equal(result.interrupted, false)
  assert.deepEqual(result.usage, usage)
  assert.equal(upstream.wasCancelled(), true)
})

await check("hidden reasoning cannot keep a stalled visible answer open", async () => {
  const prefix = "This is the part that the reader already saw."
  const reasoning = 'data: {"choices":[{"delta":{"reasoning_content":"working"}}]}'
  const upstream = pendingProviderStream([openaiChunk(prefix)], reasoning)
  let visible = ""
  const result = await engine.raceLanes({
    lanes: [lane("reasoning-after-prefix")], call, onToken: (chunk) => { visible += chunk }, minFlush: 2,
    fetcher: async () => upstream.response, ...raceTiming, idleMs: 100,
  })
  assert.equal(visible, prefix)
  assert.equal(result.content, prefix)
  assert.equal(result.interrupted, true)
  assert.equal(upstream.wasCancelled(), true)
})

await check("the total deadline settles a provider that ignores the abort signal", async () => {
  const upstream = pendingProviderStream([openaiChunk("Beginning. ")], openaiChunk("More text. "))
  const result = await engine.raceLanes({
    lanes: [lane("still-writing-at-deadline")], call, onToken: () => {}, minFlush: 2,
    fetcher: async () => upstream.response, ...raceTiming, idleMs: 500, totalMs: 120,
  })
  assert.match(result.content, /^Beginning\./)
  assert.equal(result.interrupted, true)
  assert.equal(upstream.wasCancelled(), true)
})

await check("the first lane to write wins; a slower stronger lane is cancelled, not blamed", async () => {
  const slow = lane("slow-strong", { power: 95 })
  const fast = lane("fast-weaker", { power: 70 })
  let text = ""
  const result = await engine.raceLanes({ lanes: [slow, fast], call, onToken: (chunk) => { text += chunk }, minFlush: 8, fetcher: makeFetcher(), ...raceTiming })
  assert.equal(result.lane.id, fast.id)
  assert.match(text, /^Fast lane wins the race/)
  assert.equal(text, result.content)
  const status = await engine.maxLaneStatus().catch(() => [])
  assert.ok(Array.isArray(status))
})

await check("hidden reasoning cannot stall a short question: faster provider starts at first hedge", async () => {
  const thinker = lane("reasoning-only-primary")
  const backup = lane("fast-after-thinking")
  const start = Date.now()
  let backupStartedAt = -1
  const fetcher = async (url, init) => {
    const name = new URL(url).pathname.slice(1)
    if (name === "reasoning-only-primary") {
      const data = new TextEncoder().encode('data: {"choices":[{"delta":{"reasoning_content":"thinking silently"}}]}\\n\\n'.replace(/\\n/g, "\n"))
      const pending = new ReadableStream({
        start(controller) {
          controller.enqueue(data)
          init.signal.addEventListener("abort", () => {
            try { controller.error(new Error("aborted")) } catch {}
          }, { once: true })
        },
      })
      return new Response(pending, { headers: { "content-type": "text/event-stream" } })
    }
    if (name === "fast-after-thinking") backupStartedAt = Date.now() - start
    return makeFetcher()(url, init)
  }
  const result = await engine.raceLanes({
    lanes: [thinker, backup], call: { ...call, fastMode: true }, fetcher,
    onToken: () => {}, minFlush: 2, maxParallel: 2, ...raceTiming, hedgeMs: 200,
  })
  assert.equal(result.lane.id, backup.id)
  assert.ok(backupStartedAt >= 0 && backupStartedAt < 380,
    `backup was blocked by hidden thoughts for ${backupStartedAt}ms`)
})

await check("fast chat hedges at most two lanes without sacrificing a fast fallback", async () => {
  const log = []
  const slow = lane("slow-cap1")
  const fast = lane("fast-cap2")
  const unneeded = lane("fast-cap3")
  const answer = await engine.raceLanes({
    lanes: [slow, fast, unneeded],
    call,
    onToken: () => {},
    minFlush: 8,
    maxParallel: 2,
    fetcher: makeFetcher(log),
    ...raceTiming,
    hedgeMs: 80,
  })
  assert.equal(answer.lane.id, fast.id)
  assert.ok(log.some((item) => item.name === "slow-cap1"))
  assert.ok(log.some((item) => item.name === "fast-cap2"))
  assert.ok(!log.some((item) => item.name === "fast-cap3"), "third provider should not consume tokens")
})

await check("an unknown model is rested for an hour and the next lane answers at once", async () => {
  const missing = lane("missing-model", { power: 99 })
  const fast = lane("fast-backup")
  const started = Date.now()
  const result = await engine.raceLanes({ lanes: [missing, fast], call, onToken: () => {}, minFlush: 8, fetcher: makeFetcher(), ...raceTiming, hedgeMs: 5_000 })
  assert.equal(result.lane.id, fast.id)
  assert.ok(Date.now() - started < 2_000, "must not wait for the hedge timer after a hard failure")
  // Rested: a second race skips it without a request.
  const log = []
  await engine.raceLanes({ lanes: [missing, fast], call, onToken: () => {}, minFlush: 8, fetcher: makeFetcher(log), ...raceTiming })
  assert.ok(!log.some((item) => item.name === "missing-model"), "rested lane was called again")
})

await check("a rate-limited lane rests and another lane answers", async () => {
  const limited = lane("limited-lane", { power: 99 })
  const fast = lane("fast-after-limit")
  const result = await engine.raceLanes({ lanes: [limited, fast], call, onToken: () => {}, minFlush: 8, fetcher: makeFetcher(), ...raceTiming })
  assert.equal(result.lane.id, fast.id)
})

await check("<think> blocks never reach the chat, even split across chunks", async () => {
  let text = ""
  const result = await engine.raceLanes({ lanes: [lane("think-lane")], call, onToken: (chunk) => { text += chunk }, minFlush: 4, fetcher: makeFetcher(), ...raceTiming })
  assert.equal(text, "Visible answer only.")
  assert.equal(result.content, "Visible answer only.")
})

await check("a quota notice returned as text is not shown as an answer", async () => {
  let text = ""
  const result = await engine.raceLanes({ lanes: [lane("quota-lane", { power: 99 }), lane("fast-after-quota")], call, onToken: (chunk) => { text += chunk }, minFlush: 8, fetcher: makeFetcher(), ...raceTiming })
  assert.match(result.lane.id, /fast-after-quota/)
  assert.doesNotMatch(text, /topup/i)
})

await check("non-streaming JSON, Gemini and Claude streams are all read", async () => {
  for (const [name, protocol, expected] of [
    ["json-lane", "openai", "Plain JSON answer from a lane that does not stream."],
    ["gemini-lane", "google", "Gemini streamed this answer."],
    ["claude-lane", "anthropic", "Claude streamed this answer."],
  ]) {
    let text = ""
    await engine.raceLanes({ lanes: [lane(name, { protocol })], call, onToken: (chunk) => { text += chunk }, minFlush: 4, fetcher: makeFetcher(), ...raceTiming })
    assert.equal(text, expected, name)
  }
})

await check("a lane that never writes is dropped after its first-token time", async () => {
  const started = Date.now()
  const result = await engine.raceLanes({ lanes: [lane("silent-lane", { power: 99 }), lane("fast-after-silence")], call, onToken: () => {}, minFlush: 8, fetcher: makeFetcher(), ...raceTiming, hedgeMs: 60_000, firstTokenMs: 400 })
  assert.match(result.lane.id, /fast-after-silence/)
  assert.ok(Date.now() - started < 3_000)
})

await check("when every lane fails the error is clear and quick", async () => {
  await assert.rejects(
    engine.raceLanes({ lanes: [lane("missing-a"), lane("missing-b")], call, onToken: () => {}, minFlush: 8, fetcher: makeFetcher(), ...raceTiming }),
    (error) => error.code === "MAX_UPSTREAM_ACCESS" && /недоступ/.test(error.message),
  )
})

await check("an answer cut off mid-stream is finished by another lane without repeating", async () => {
  let text = ""
  const result = await engine.runMalikMax(
    { prompt: "Расскажи подробно историю интернета и его архитектуру", systemPrompt: "Be helpful.", maxTokens: 2_000, onToken: (chunk) => { text += chunk } },
    { fetcher: makeFetcher(), lanes: [lane("cut-lane", { power: 99 }), lane("finisher-lane")] },
  )
  assert.equal(text, result.content)
  assert.match(text, /^First half of a long answer/)
  assert.match(text, /answer is complete\.$/)
  assert.doesNotMatch(text, /Finisher original answer/)
  assert.equal(result.selectedModelId, "malik-max")
})

await check("an answer stopped by its output limit is continued to the end", async () => {
  let text = ""
  await engine.runMalikMax(
    { prompt: "Напиши очень длинный подробный рассказ о космосе", systemPrompt: "Be helpful.", maxTokens: 6_000, onToken: (chunk) => { text += chunk } },
    { fetcher: makeFetcher(), lanes: [lane("long-lane")] },
  )
  assert.match(text, /^Part one of a very long answer\./)
  assert.match(text, /Part two ends the answer\.$/)
})

await check("a continuation that restarts far back does not duplicate the answer", async () => {
  assert.ok(RESTART_REPEAT.length > 240, "the repeated part must be longer than the old 240-char seam")
  let text = ""
  const result = await engine.runMalikMax(
    { prompt: "Напиши длинный рассказ о том, как устроен интернет", systemPrompt: "Be helpful.", maxTokens: 6_000, onToken: (chunk) => { text += chunk } },
    { fetcher: makeFetcher(), lanes: [lane("restart-lane")] },
  )
  assert.equal(text, result.content, "what streamed is what was saved")
  assert.equal(text.split("Section two describes").length - 1, 1, "section two appears once")
  assert.equal(text.split("Section three explains").length - 1, 1, "section three appears once")
  assert.match(text, /^Section one introduces/)
  assert.match(text, /Section four closes the story with a clear ending\.$/)
  assert.equal(result.incomplete, undefined, "a finished answer is not marked incomplete")
})

await check("a divergent replay cannot mix an old draft into the saved answer", async () => {
  const shared = "Первый раздел описывает наблюдения, измеренные двумя независимыми способами. ".repeat(3)
  const previous = shared + "Второй раздел содержит уже проверенные вычисления.\n"
  const bad = shared + "Второй раздел: старую версию нужно заменить.\n"
  const good = "Третий раздел приводит итог и завершает ответ."
  for (const parts of [[bad], words(bad)]) {
    let calls = 0
    let visible = ""
    const fetcher = async () => {
      const chunks = ++calls === 1 ? parts : [good]
      return new Response(sse([...chunks.map(w => openaiChunk(w)), openaiChunk("", "stop")], { delay: 0 }), {
        headers: { "content-type": "text/event-stream" },
      })
    }
    const result = await engine.runMalikMax({
      prompt: "Напиши подробный отчёт.", systemPrompt: "Finish.", maxTokens: 4000,
      resumeFrom: previous, emitResumedPrefix: false, onToken: chunk => { visible += chunk },
    }, { fetcher, lanes: [lane("divergent-replay")] })
    assert.equal(visible, good, "do not stream any part of a divergent restart")
    assert.equal(result.content, previous + good)
    assert.equal(result.incomplete, undefined)
    assert.equal(calls, 2)
  }
})

await check("an answer that never gets past its length limit is marked incomplete", async () => {
  let text = ""
  const result = await engine.runMalikMax(
    { prompt: "Напиши очень длинный подробный рассказ о космосе", systemPrompt: "Be helpful.", maxTokens: 6_000, onToken: (chunk) => { text += chunk } },
    { fetcher: makeFetcher(), lanes: [lane("stuck-lane")] },
  )
  assert.ok(result.incomplete, "incomplete must be set")
  assert.equal(result.incomplete.reason, "stalled")
  assert.equal(text.split("Stuck answer fragment").length - 1, 1, "identical re-sends are dropped, not appended")
})

await check("a replay-only STOP cannot mark a cut-off answer complete", async () => {
  const previous = "An unfinished report section with significant evidence. "
  let calls = 0
  const fetcher = async (_url, init) => {
    calls++
    return new Response(sse([openaiChunk(previous), openaiChunk("", "stop")], { signal: init.signal }), { headers: { "content-type": "text/event-stream" } })
  }
  let streamed = ""
  const result = await engine.runMalikMax({ prompt: "Напиши длинный подробный отчёт", systemPrompt: "Finish.", maxTokens: 4000, resumeFrom: previous, emitResumedPrefix: false, onToken: chunk => { streamed += chunk } }, { fetcher, lanes: [lane("replay-stop")] })
  assert.equal(result.content, previous)
  assert.equal(streamed, "", "automatic resume never re-emits the saved prefix")
  assert.equal(result.incomplete?.reason, "stalled")
  assert.equal(calls, 2, "bounded no-progress attempts")
})

await check("a failed continuation is reported, not passed off as a finished answer", async () => {
  const result = await engine.runMalikMax(
    { prompt: "Напиши очень длинный подробный рассказ о космосе", systemPrompt: "Be helpful.", maxTokens: 6_000, onToken: () => {} },
    { fetcher: makeFetcher(), lanes: [lane("contfail-lane")] },
  )
  assert.match(result.content, /^The first part of an answer/)
  assert.ok(result.incomplete, "incomplete must be set")
  assert.equal(result.incomplete.reason, "continuation-failed")
})

await check("a complete answer carries no incomplete flag", async () => {
  const result = await engine.runMalikMax(
    { prompt: "Объясни, что такое DNS", systemPrompt: "Be helpful.", maxTokens: 4_000, onToken: () => {} },
    { fetcher: makeFetcher(), lanes: [lane("fast-complete")] },
  )
  assert.equal(result.incomplete, undefined)
})

await check("every key of every provider becomes a lane, strongest first", async () => {
  const saved = { ...process.env }
  Object.assign(process.env, {
    XKIRO_API_KEY_1: "x1", XKIRO_API_KEY_2: "x2", GROQ_API_KEY: "g", OPENAI_API_KEY: "o", ANTHROPIC_API_KEY: "a",
    GOOGLE_AI_POOL_API_KEY: "", GEMINI_API_KEY: "", GOOGLE_GENERATIVE_AI_API_KEY: "",
  })
  try {
    const lanes = await engine.buildMaxLanes({ prompt: "Расскажи о чёрных дырах", codeMode: false, fastMode: false, needsVision: false })
    const xkiro = lanes.filter((item) => item.provider === "xkiro" && item.providerModel === "qwen/qwen3.8-max:free")
    assert.deepEqual(xkiro.map((item) => item.id.split("#")[1]).sort(), ["1", "2"], "both xKiro keys must be lanes")
    assert.ok(lanes.some((item) => item.provider === "anthropic"), "Anthropic key must join MAX")
    assert.ok(lanes.some((item) => item.provider === "openai"), "OpenAI key must join MAX")
    assert.ok(lanes.some((item) => item.provider === "groq"), "Groq models must join MAX")
    assert.ok(!lanes.some((item) => item.def.access === "catalog"), "pay-as-you-go catalogue routes stay out of MAX")
    assert.ok(lanes[0].power >= 88, `the first lane should be a frontier model, got ${lanes[0].id}`)
    const vision = await engine.buildMaxLanes({ prompt: "что на фото", codeMode: false, fastMode: false, needsVision: true })
    assert.ok(vision.length && vision.every((item) => item.vision), "a photo only goes to lanes that can see")
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  }
})

await check("optional DSH DeepSeek gateway is opt-in, secure and testable", async () => {
  const saved = { ...process.env }
  const build = () => engine.buildMaxLanes({ prompt: "Explain DeepSeek", codeMode: false, fastMode: false, needsVision: false })
  try {
    Object.assign(process.env, {
      MALIK_DSH_GATEWAY_ENABLED: "false",
      MALIK_DSH_GATEWAY_BASE_URL: "https://bridge.example.test/v1",
      MALIK_DSH_GATEWAY_API_KEY: "unit-test-only",
      MALIK_DSH_GATEWAY_MODEL: "deepseek-v4.1-flash",
    })
    const disabled = await build()
    assert.ok(!disabled.some((item) => item.provider === "dsh-free-gateway"), "default-disabled gateway may never consume requests")
    process.env.MALIK_DSH_GATEWAY_ENABLED = "true"
    const enabled = await build()
    const bridge = enabled.find((item) => item.provider === "dsh-free-gateway")
    assert.ok(bridge, "configured opt-in bridge should join MalikLLM MAX")
    assert.equal(bridge.providerModel, "deepseek-v4.1-flash")
    assert.equal(bridge.direct.url, "https://bridge.example.test/v1/chat/completions")
    let captured = null
    const reply = await engine.raceLanes({
      lanes: [bridge], call, onToken: () => {}, minFlush: 1, ...raceTiming,
      fetcher: async (url, init) => {
        captured = { url, headers: init.headers, body: JSON.parse(init.body) }
        return makeFetcher()(new URL("/fast-bridge-test", url).href, init)
      },
    })
    assert.match(reply.content, /Fast lane wins/)
    assert.equal(captured.url, "https://bridge.example.test/v1/chat/completions")
    assert.equal(captured.headers.authorization, "Bearer unit-test-only")
    assert.equal(captured.body.model, "deepseek-v4.1-flash")
    assert.equal(captured.body.stream, true)
    process.env.MALIK_DSH_GATEWAY_BASE_URL = "http://public.example.test/v1"
    assert.ok(!(await build()).some((item) => item.provider === "dsh-free-gateway"), "remote HTTP must be refused")
    process.env.MALIK_DSH_GATEWAY_BASE_URL = "https://name:password@bridge.example.test/v1"
    assert.ok(!(await build()).some((item) => item.provider === "dsh-free-gateway"), "embedded credentials must be refused")
    process.env.MALIK_DSH_GATEWAY_BASE_URL = "https://bridge.example.test/v1"
    process.env.MALIK_DSH_GATEWAY_MODEL = ""
    assert.ok(!(await build()).some((item) => item.provider === "dsh-free-gateway"), "model ID must be verified and explicitly selected")
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  }
})

await check("streams are parsed line by line for all three protocols", () => {
  assert.equal(engine.parseStreamLine("openai", openaiChunk("hi")).text, "hi")
  assert.equal(engine.parseStreamLine("openai", 'data: {"choices":[{"delta":{"reasoning_content":"x"}}]}').activity, true)
  assert.equal(engine.parseStreamLine("openai", "data: [DONE]").terminal, true)
  assert.equal(engine.parseStreamLine("anthropic", 'data: {"type":"message_stop"}').terminal, true)
  assert.equal(engine.parseStreamLine("google", `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "a", thought: true }, { text: "b" }] }, finishReason: "MAX_TOKENS" }] })}`).text, "b")
  assert.equal(engine.parseStreamLine("anthropic", `data: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "max_tokens" } })}`).finishReason, "max_tokens")
})

await check("indexed alternatives and foreign completion chunks never reach the winning stream", async () => {
  const frame = (id, index, content) => "data: " + JSON.stringify({ id, object: "chat.completion.chunk", choices: [{ index, delta: { content } }] })
  const chunks = [
    frame("alternate-first", 1, "Чужое начало. "),
    frame("primary", 0, "Лёд плавает, "),
    frame("alternate", 1, "Другой ответ. "),
    frame("different-completion", 0, "Сброс ответа. "),
    frame("primary", 0, "потому что он легче воды того же объёма."),
    "data: [DONE]",
  ]
  let visible = ""
  const result = await engine.raceLanes({
    lanes: [lane("interleaved-openai")], call, onToken: chunk => { visible += chunk },
    minFlush: 3, fetcher: async () => new Response(sse(chunks), { headers: { "content-type": "text/event-stream" } }),
    ...raceTiming,
  })
  // A different primary completion ID is a protocol failure, not a clean
  // continuation. Indexed alternatives still never become visible.
  assert.equal(visible, "Лёд плавает, ")
  assert.equal(result.content, visible)
  assert.equal(result.interrupted, true)
  assert.equal(engine.parseStreamLine("google", 'data: {"candidates":[{"index":1,"content":{"parts":[{"text":"alternative"}]}}]}').text, "")
})

await check("the think filter keeps ordinary '<' in code", () => {
  const filter = new engine.ThinkFilter()
  const out = filter.push("if (a <") + filter.push(" b) return <table>") + filter.flush()
  assert.equal(out, "if (a < b) return <table>")
})

await check("continuations do not repeat the end of the answer", () => {
  assert.equal(engine.trimOverlap("the quick brown fox jumps over", "fox jumps over the lazy dog"), " the lazy dog")
  assert.equal(engine.trimOverlap("abc", "def"), "def")
})

await check("a structured stress-test answer is not considered finished before its last required section", () => {
  const prompt = [
    "Выполни все пункты.",
    "1. ЛОГИКА",
    "2. ТЕКСТ",
    "3. КОД",
    "4. DEBUG",
    "5. АРХИТЕКТУРА",
    "6. IMAGE",
    "7. VISION",
    "8. ФИНАЛ",
    "В самом конце выведи:",
    "TEST COMPLETE",
  ].join("\n")
  const partial = "1. ЛОГИКА\nготово\n\n2. ТЕКСТ\nготово\n\n3. КОД\nготово"
  assert.equal(engine.structuredAnswerNeedsMore(prompt, partial), true)
  const complete = [
    "1. ЛОГИКА", "готово",
    "2. ТЕКСТ", "готово",
    "3. КОД", "готово",
    "4. DEBUG", "готово",
    "5. АРХИТЕКТУРА", "готово",
    "6. IMAGE", "готово",
    "7. VISION", "готово",
    "8. ФИНАЛ", "TEST COMPLETE",
  ].join("\n")
  assert.equal(engine.structuredAnswerNeedsMore(prompt, complete), false)
})

await check("the strongest Google models a key can call are chosen, newest and Pro first", () => {
  const picked = engine.strongestGoogleModels([
    "gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.5-pro", "gemini-3-pro-preview", "gemini-3-flash-preview",
    "gemini-flash-lite-latest", "text-embedding-004", "gemini-2.5-flash-image", "gemini-2.5-flash-preview-tts", "imagen-4",
  ])
  assert.deepEqual(picked, ["gemini-3-pro-preview", "gemini-3-flash-preview", "gemini-2.5-pro", "gemini-2.5-flash"])
})

await check("lane power puts frontier models above small ones", () => {
  assert.ok(engine.lanePower("claude-sonnet-4-5") > engine.lanePower("gpt-oss-20b"))
  assert.ok(engine.lanePower("gemini-3.6-flash") > engine.lanePower("gemma-4-26b-a4b-it"))
  assert.ok(engine.lanePower("ZhipuAI/GLM-5.2") > engine.lanePower("@cf/meta/llama-3.1-8b-instruct-fast"))
})

{
  await check("an answer may be as long as the user asks, within the daily allowance", () => {
    assert.equal(god.answerBudget({ maxTokens: 900 }, "Напиши ответ примерно на 4000 токенов", 3_500), 4_600)
    assert.equal(god.answerBudget({ maxTokens: 900 }, "Напиши эссе на 2000 слов", 3_500), 3_600)
    assert.equal(god.answerBudget({ maxTokens: 900 }, "привет", 700), 900)
    assert.equal(god.answerBudget({ maxTokens: 900, maxTokensCap: 1_200 }, "на 4000 токенов", 3_500), 1_200)
  })
}

await check("a cancelled request stops every lane and blames none", async () => {
  const slow = lane("slow-cancel", { power: 95 })
  const silent = lane("silent-cancel", { power: 90 })
  const controller = new AbortController()
  setTimeout(() => controller.abort(), 120)
  const started = Date.now()
  await assert.rejects(
    engine.raceLanes({ lanes: [slow, silent], call, onToken: () => {}, minFlush: 8, fetcher: makeFetcher(), ...raceTiming, signal: controller.signal }),
    (error) => error.name === "AbortError",
  )
  assert.ok(Date.now() - started < 1_000, "stopped at once")
  const status = await engine.maxLaneStatus().catch(() => [])
  assert.equal(status.filter((row) => /cancel/.test(row.id) && row.restingMs > 0).length, 0)
  // An already-aborted signal never starts a lane.
  const log = []
  const done = new AbortController()
  done.abort()
  await assert.rejects(engine.raceLanes({ lanes: [lane("fast-never")], call, onToken: () => {}, minFlush: 8, fetcher: makeFetcher(log), ...raceTiming, signal: done.signal }))
  assert.equal(log.length, 0)
})

await check("retrieved programming excerpts do not turn an event question into a coding job", async () => {
  const log = []
  const result = await engine.runMalikMax({
    prompt: "Question: Дай спикеров Digital Bridge\nWeb sources:\n" + "Python JavaScript code examples. ".repeat(200),
    taskPrompt: "Дай спикеров Digital Bridge",
    systemPrompt: "Use the sources.",
    maxTokens: 8_000,
  }, { lanes: [lane("fast-event")], fetcher: makeFetcher(log) })
  assert.match(result.content, /Fast lane wins/)
  assert.equal(log[0].body.max_tokens, 1_500)
  assert.match(JSON.stringify(log[0].body.messages), /Python JavaScript/)
})

await check("short comparisons and step-by-step guides get room, while small talk stays lightweight", async () => {
  for (const [prompt, expected] of [
    ["Сравни iPhone 16 Pro Max и Samsung S24 Ultra", 4000],
    ["Как включить вибрацию на iPhone? Объясни пошагово", 4000],
    ["Привет, как дела?", 1500],
  ]) {
    const log = []
    await engine.runMalikMax({ prompt, systemPrompt: "Answer directly.", maxTokens: 4000 }, { lanes: [lane("fast-guide")], fetcher: makeFetcher(log) })
    assert.equal(log[0].body.max_tokens, expected)
    assert.equal(log.length, 1)
  }
})

await check("numbered reference excerpts never become extra user requirements", async () => {
  const log = []
  await engine.runMalikMax({
    prompt: "Question: Explain this event.\nReference excerpts:\n1) First article\n2) Second article\n3) Third article",
    taskPrompt: "Explain this event.", systemPrompt: "Use the sources.", maxTokens: 4000,
  }, {lanes:[lane("fast-sourced")],fetcher:makeFetcher(log)})
  assert.equal(log.length,1,"a complete sourced answer should not loop on the article list")
})

await check("long sourced briefs continue only the missing user sections", async () => {
  const taskPrompt = "Выполни все пункты:\n1) Обзор\n2) Сравнение\n3) Итог"
  const bodies = []
  const answer = await engine.runMalikMax({
    prompt: taskPrompt + "\nSource excerpts:\n10) An article numbered by its author",
    taskPrompt, systemPrompt: "Use the sources.", maxTokens: 4000,
  }, {lanes:[lane("sourced-brief")],fetcher:async (_url, init) => {
    bodies.push(JSON.parse(init.body))
    const text = bodies.length === 1 ? "1) Обзор готов.\n2) Сравнение готово.\n" : "3) Итог готов."
    return new Response(sse([openaiChunk(text),openaiChunk("","stop")]),{headers:{"content-type":"text/event-stream"}})
  }})
  assert.equal(bodies.length,2)
  const continuation = JSON.stringify(bodies[1].messages)
  assert.match(continuation,/STILL MISSING NUMBERED ITEMS: 3/)
  assert.doesNotMatch(continuation,/STILL MISSING NUMBERED ITEMS: 3, 10/)
  assert.match(answer.content,/3\) Итог готов/)
})

await check("a fast comparison stays responsive but is not told to be brief", async () => {
  const log = []
  await engine.runMalikMax({ prompt: "Сравни iPhone 16 Pro Max и Samsung S24 Ultra", systemPrompt: "Answer directly.", maxTokens: 4000 }, { lanes: [lane("fast-shape")], fetcher: makeFetcher(log) })
  const system = JSON.stringify(log[0].body.messages?.[0] ?? log[0].body.system ?? "")
  assert.match(system, /FAST CHAT MODE/)
  assert.match(system, /HEAD-TO-HEAD contract above in full/)
  assert.doesNotMatch(system, /Keep the final answer concise/)
  const small = []
  await engine.runMalikMax({ prompt: "привет, как дела?", systemPrompt: "Answer directly.", maxTokens: 4000 }, { lanes: [lane("fast-small")], fetcher: makeFetcher(small) })
  assert.match(JSON.stringify(small[0].body.messages?.[0] ?? small[0].body.system ?? ""), /Keep the final answer concise/)
})

await check("tiny finished fragments cannot win a deep multi-part answer", async () => {
  const calls = []
  const tiny = lane("tiny-fragment")
  const backup = lane("valid-backup")
  const fetcher = async (url, init) => {
    calls.push(new URL(url).pathname)
    if (url.includes("tiny-fragment")) return new Response(sse([openaiChunk("A"), openaiChunk("", "stop")], { delay: 1, signal: init.signal }), { headers: { "content-type": "text/event-stream" } })
    return new Response(sse([openaiChunk("This is a complete and useful answer to a complicated question."), openaiChunk("", "stop")], { delay: 1, signal: init.signal }), { headers: { "content-type": "text/event-stream" } })
  }
  const output = await engine.raceLanes({ lanes: [tiny, backup], call, onToken: () => {}, minFlush: 24, fetcher, ...raceTiming })
  assert.equal(output.lane.id, backup.id)
  assert.equal(calls.length, 2)
})

await check("billing-depleted Gemini keys rest for two hours instead of cycling 403 repeatedly", async () => {
  const exhausted = engine.classifyMaxProviderFailure(403, "Your prepayment credits are depleted. Please go to AI Studio.")
  assert.equal(exhausted.reason, "payment-required")
  assert.equal(exhausted.ms, 2 * 60 * 60 * 1000)
  assert.equal(engine.classifyMaxProviderFailure(403, "API key not allowed to use model").reason, "http-403")
  assert.equal(engine.classifyMaxProviderFailure(503, "high demand").reason, "http-503")
})
await check("MAX response uses finite wall times instead of hanging fourteen minutes", async () => {
  assert.equal(engine.maxResponseWallMs(true, false, false), 90000)
  assert.ok(engine.maxResponseWallMs(true, false, false) < 100000, "short chat stays below common proxy cutoffs")
  assert.equal(engine.maxResponseWallMs(false, true, true), 300000)
  assert.equal(engine.maxResponseWallMs(false, true, false), 240000)
  assert.equal(engine.maxResponseWallMs(false, false, true), 160000)
  assert.ok(engine.maxResponseWallMs(false, false, false) < 180000)
})


await check("high-demand 503 skips duplicate keys of the same model when a healthy alternative exists", async () => {
  const first = lane("overloaded-model-one", { power: 99 })
  const sibling = lane("overloaded-model-second", { power: 95 })
  sibling.providerModel = first.providerModel
  sibling.provider = first.provider
  const backup = lane("fast-other-model", { power: 70 })
  const requested = []
  const fetcher = async (url, init) => {
    const name = new URL(url).pathname.slice(1)
    requested.push(name)
    if (name.startsWith("overloaded-model")) return Response.json({
      error: { message: "This model is currently experiencing high demand. Please try again later." },
    }, { status: 503 })
    return makeFetcher()(url, init)
  }
  const output = await engine.raceLanes({
    lanes: [first, sibling, backup], call, minFlush: 8, onToken: () => {}, fetcher,
    ...raceTiming, hedgeMs: 4000,
  })
  assert.equal(output.lane.id, backup.id)
  assert.deepEqual(requested, ["overloaded-model-one", "fast-other-model"], "skip another key of overloaded model")
})
await check("without an alternate provider, a sibling key still gets a chance", async () => {
  const first = lane("overloaded-only-one", { power: 99 })
  const sibling = lane("fast-only-second", { power: 70 })
  sibling.provider = first.provider
  sibling.providerModel = first.providerModel
  const requested = []
  const fetcher = async (url, init) => {
    const name = new URL(url).pathname.slice(1)
    requested.push(name)
    if (name === "overloaded-only-one") return Response.json({ error: { message: "high demand" } }, { status: 503 })
    return makeFetcher()(url, init)
  }
  const result = await engine.raceLanes({
    lanes: [first, sibling], call, minFlush: 8, onToken: () => {}, fetcher,
    ...raceTiming, hedgeMs: 4000,
  })
  assert.equal(result.lane.id, sibling.id)
  assert.deepEqual(requested, ["overloaded-only-one", "fast-only-second"])
})

await check("MAX distinguishes provider quota exhaustion from overloaded lanes", async () => {
  assert.equal(engine.maxUnavailableFailure(["payment-required: depleted", "quota-message"]).code, "MAX_UPSTREAM_QUOTA")
  assert.equal(engine.maxUnavailableFailure(["http-403: permission denied"]).code, "MAX_UPSTREAM_ACCESS")
  assert.equal(engine.maxUnavailableFailure(["http-503: high demand"]).code, "MAX_ALL_LANES_BUSY")
  assert.equal(engine.maxUnavailableFailure([]).code, "MAX_ALL_LANES_BUSY")
})
await check("all resting depleted keys fail fast without repeating requests", async () => {
  const exhaustedLane = lane("prepaid-empty")
  const log = []
  const fetcher = async (url) => {
    log.push(url)
    return new Response(JSON.stringify({ error: { message: "Your prepayment credits are depleted." } }), {
      status: 403, headers: { "content-type": "application/json" },
    })
  }
  const options = { lanes: [exhaustedLane], call, onToken: () => {}, minFlush: 8, fetcher, ...raceTiming }
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(engine.raceLanes(options), (error) =>
      error.code === "MAX_UPSTREAM_QUOTA" && /API-провайдеров/.test(error.message))
  }
  assert.equal(log.length, 1, "exhausted provider stays rested on the next request")
})

/* -------- code continuations: one block, and «Продолжить» resumes in place */

const completion = await import(`${root}lib/ai/answer-completion.ts`)
const overlap = await import(`${root}lib/ai/continuation-overlap.ts`)
const GAME_HEAD = "Вот игра:\n\n```html filename=index.html\n<!DOCTYPE html>\n<html><body><canvas id=\"c\"></canvas>\n<script>\nconst S = { score: 0 };\nfunction update(dt) {\n  S.score += dt;\n"
const GAME_TAIL = "}\nfunction draw() { /* frame */ }\n</script>\n</body></html>\n```\n\nУправление: стрелки."

function codeLane(name, continuation) {
  const fetcher = async (url, init) => {
    const body = JSON.parse(init.body)
    const prompt = body.messages.at(-1).content
    const stream = (lines) => new Response(sse(lines, { signal: init.signal }), { status: 200, headers: { "content-type": "text/event-stream" } })
    if (/CURRENT ANSWER TAIL/.test(prompt)) {
      const checkpoint = JSON.parse(prompt.match(/CONTINUATION CHECKPOINT \(JSON string\): (.+)/u)[1])
      const value = typeof continuation === "function" ? continuation(checkpoint) : checkpoint + continuation
      return stream([...value.match(/[\s\S]{1,17}/g).map(piece => openaiChunk(piece)), openaiChunk("", "stop")])
    }
    return stream([...GAME_HEAD.match(/[\s\S]{1,17}/g).map((piece) => openaiChunk(piece)), openaiChunk("", "length")])
  }
  return { lanes: [lane(name)], fetcher }
}

await check("a code continuation that starts a new fenced draft is never appended", async () => {
  for (const reopen of ["```html\n", "\n```javascript\n", "Продолжение кода:\n```html filename=index.html\n"]) {
    let text = ""
    const { lanes, fetcher } = codeLane("reopen-lane", () => reopen + GAME_TAIL)
    const result = await engine.runMalikMax({ prompt: "Напиши игру на html и javascript", systemPrompt: "Write code.", maxTokens: 8_000, onToken: chunk => { text += chunk } }, { fetcher, lanes })
    assert.equal(text, GAME_HEAD, "only the first draft appears in the stream")
    assert.equal(result.content, GAME_HEAD, "only the first draft can be recovered")
    assert.equal(result.incomplete.reason, "continuation-failed")
  }
})

await check("a bare ``` at the start of a continuation is a real closing fence and is kept", () => {
  let out = ""
  const filter = overlap.createReopenedFenceFilter(true, (chunk) => { out += chunk })
  filter.push("``")
  filter.push("`\n\nГотово.")
  filter.end()
  assert.equal(out, "```\n\nГотово.")
  let code = ""
  const plain = overlap.createReopenedFenceFilter(true, (chunk) => { code += chunk })
  plain.push("      continue;\n    }\n")
  plain.end()
  assert.equal(code, "      continue;\n    }\n", "a code line with the word continue is code")
})

await check("«Продолжить» resumes the unfinished answer in place: one whole code block in one message", async () => {
  const unfinished = completion.withIncompleteNote(GAME_HEAD, { reason: "rounds", openFence: true })
  assert.match(unfinished, /блок кода не закрыт/)
  const messages = [
    { role: "user", content: "сгенерируй мне игру" },
    // As the chat stores it: fence lines without a filename carry CR (protectChatCodeFences).
    { role: "assistant", content: unfinished.replace(/```([a-zA-Z0-9_+-]*)[ \t]*\n/g, "```$1\r") },
    { role: "user", content: completion.CONTINUE_PROMPT.ru.text },
  ]
  assert.equal(completion.isContinueRequest(completion.CONTINUE_PROMPT.ru.text), true)
  assert.equal(completion.isContinueRequest("продолжи"), true)
  assert.equal(completion.isContinueRequest("Продолжай, пожалуйста"), true)
  assert.equal(completion.isContinueRequest("продолжи рассказ про драконов, но смешнее"), false)
  const resumable = completion.resumableAnswer(messages)
  assert.equal(resumable.request, "сгенерируй мне игру")
  const resumeFrom = completion.resumeText(resumable.answer)
  assert.equal(completion.hasOpenFence(resumeFrom), true, "the closing fence added for the note is taken off again")
  assert.doesNotMatch(resumeFrom, /Ответ не завершён/)
  let text = ""
  const { lanes, fetcher } = codeLane("resume-lane", GAME_TAIL)
  const result = await engine.runMalikMax({ prompt: resumable.request, taskPrompt: resumable.request, systemPrompt: "Finish.", maxTokens: 400, resumeFrom, onToken: (chunk) => { text += chunk } }, { fetcher, lanes })
  assert.equal(text, result.content)
  assert.ok(result.content.startsWith(GAME_HEAD.trimEnd().slice(0, 40)), "the earlier part is sent again first")
  assert.equal(result.incomplete, undefined, "only the new part counts against the budget")
  assert.equal(result.content.match(/^```/gmu).length, 2)
  assert.match(result.content, /<\/html>\n```/)
  // A finished answer is not resumable; neither is a plain new request.
  assert.equal(completion.resumableAnswer([{ role: "user", content: "привет" }, { role: "assistant", content: "Привет!" }, { role: "user", content: "продолжи" }]), null)
})


await check("elite-first queue excludes weaker routes until every elite fails", async () => {
  const weak = lane("fast-reserve", { power: 62 })
  const failed = lane("missing-elite", { power: 95 })
  const strong = lane("fast-elite", { power: 90 })
  assert.deepEqual(engine.splitMaxLanes([weak, strong, failed]).elite.map((l) => l.id), [strong.id, failed.id])
  const firstLog = []
  const answer = await engine.raceStrongFirst({
    lanes: [strong, weak], call, onToken: () => {},
    minFlush: 8, fetcher: makeFetcher(firstLog), ...raceTiming,
  })
  assert.equal(answer.lane.id, strong.id)
  assert.ok(!firstLog.some((item) => item.name === "fast-reserve"), "reserve must not race healthy elites")
  const fallbackLog = []
  const fallback = await engine.raceStrongFirst({
    lanes: [failed, weak], call, onToken: () => {},
    minFlush: 8, fetcher: makeFetcher(fallbackLog), ...raceTiming,
  })
  assert.equal(fallback.lane.id, weak.id)
  assert.deepEqual(fallbackLog.map((item) => item.name), ["missing-elite", "fast-reserve"])
})

await check("expert panel gets two independent reviews before synthesis, without streaming drafts", async () => {
  const first = lane("fast-panel-a", { power: 91 })
  const second = lane("fast-panel-b", { power: 88 })
  const weak = lane("fast-panel-weak", { power: 68 })
  const log = []
  const { createExecutionReporter } = await import('../lib/ai/chat-execution.ts')
  const activity = createExecutionReporter(() => {})
  const panel = await engine.runExpertPanel({
    lanes: [first, second, weak], call: { ...call, maxTokens: 3_000 },
    totalMs: 35_000, codeMode: false, fetcher: makeFetcher(log), activity,
  })
  assert.ok(panel, "healthy elite panel should synthesize")
  assert.ok(log.filter((item) => item.name === "fast-panel-a").length >= 2)
  assert.ok(log.some((item) => item.name === "fast-panel-b"))
  assert.ok(!log.some((item) => item.name === "fast-panel-weak"))
  assert.match(JSON.stringify(log.at(-1).body), /INTERNAL CROSS-MODEL REVIEWS/)
  const steps = activity.snapshot().steps
  assert.deepEqual(steps.map(step => [step.tool, step.state]), [['malik.review','completed'],['malik.synthesis','completed']])
  assert(steps.every(step => !step.output.includes('Ответ') && !step.output.includes('Independent assessment')))
  assert(steps.every(step => JSON.parse(step.output).externalVerification === false), 'model agreement is not external verification')
})

await check("elite power includes GPT-6 only when the real model is configured", () => {
  assert.equal(engine.lanePower("gpt-6-astra"), 97)
  assert.ok(engine.lanePower("glm-5.3") >= 86)
  assert.ok(engine.lanePower("qwen/qwen3.5-397b-a17b:free") >= 86)
})

await check('expert receipts close on fallback and cancellation without publishing internal drafts', async () => {
  const {createExecutionReporter}=await import('../lib/ai/chat-execution.ts')
  const failed=createExecutionReporter(()=>{})
  const fallback=await engine.runExpertPanel({lanes:[lane('missing-panel-one',{power:95}),lane('missing-panel-two',{power:92})],call:{...call,maxTokens:3000},totalMs:35000,codeMode:false,fetcher:makeFetcher([]),activity:failed})
  assert.equal(fallback,null);assert.deepEqual(failed.snapshot().steps.map(step=>step.state),['failed'])
  const controller=new AbortController(),cancelled=createExecutionReporter(()=>{})
  await assert.rejects(engine.runExpertPanel({lanes:[lane('cancel-panel-one',{power:95}),lane('cancel-panel-two',{power:92})],call:{...call,maxTokens:3000},totalMs:35000,codeMode:false,signal:controller.signal,activity:cancelled,fetcher:async()=>{controller.abort();throw new DOMException('stopped','AbortError')}}),{name:'AbortError'})
  assert.deepEqual(cancelled.snapshot().steps.map(step=>step.state),['cancelled'])
  const skipped=createExecutionReporter(()=>{})
  await engine.runExpertPanel({lanes:[lane('single-elite',{power:95})],call,totalMs:35000,codeMode:false,activity:skipped})
  assert.equal(skipped.snapshot().steps.length,0,'no phantom review stage when the panel is not run')
})

await check("conflicting provider completion IDs cannot silently finalize a mixed answer", async () => {
  const chunk = (id, text, finish = null) => "data: " + JSON.stringify({ object: "chat.completion.chunk", id, choices: [{ index: 0, delta: { content: text }, finish_reason: finish }] })
  const original = "Original answer prefix."
  const upstream = pendingProviderStream([
    chunk("chatcmpl-first", original),
    chunk("chatcmpl-first", "", "stop"),
    chunk("chatcmpl-second", "Foreign answer"),
    "data: [DONE]",
  ])
  let visible = ""
  const result = await engine.raceLanes({
    lanes: [lane("conflicting-completion")], call, onToken: chunk => { visible += chunk }, minFlush: 2,
    fetcher: async () => upstream.response, ...raceTiming,
  })
  assert.equal(visible, original)
  assert.equal(result.content, original)
  assert.equal(result.interrupted, true)
  assert.equal(upstream.wasCancelled(), true)
})

await check("MAX keeps a valid provider frame before a broken tail in the same read", async () => {
  const prefix = "The provider already delivered one valid frame."
  for (const terminal of [false, true]) {
    let cancelled = false, visible = ""
    const bytes = new TextEncoder().encode(openaiChunk(prefix) + "\n\n" + (terminal ? "data: [DONE]\n\n" : ""))
    const upstream = new Response(new ReadableStream({
      start(controller) { controller.enqueue(Uint8Array.from([...bytes, 0xc2, 0x20])) },
      cancel() { cancelled = true },
    }), { headers: { "content-type": "text/event-stream" } })
    const result = await engine.raceLanes({
      lanes: [lane("broken-packet-" + terminal)], call, onToken: chunk => { visible += chunk }, minFlush: 2,
      fetcher: async () => upstream, ...raceTiming,
    })
    assert.equal(visible, prefix)
    assert.equal(result.content, prefix)
    assert.equal(result.interrupted, !terminal)
    assert.equal(cancelled, true)
  }
})

await check("pre-cancelled MAX never starts a provider", async () => {
  const controller = new AbortController()
  controller.abort(new DOMException("Cancelled", "AbortError"))
  let calls = 0
  await assert.rejects(engine.runMalikMax({ prompt: "hello", systemPrompt: "Be helpful", signal: controller.signal }, {
    lanes: [lane("cancel-before-start")], fetcher: async () => { calls++; throw new Error("unexpected call") },
  }), { name: "AbortError" })
  assert.equal(calls, 0)
})

await check("malformed context limits revert to bounded defaults", async () => {
  const { boundedHistorySetting } = await import("../lib/server/malik-model-router.ts")
  assert.equal(boundedHistorySetting("invalid", 64, 12, 128), 64)
  assert.equal(boundedHistorySetting("Infinity", 64, 12, 128), 64)
  assert.equal(boundedHistorySetting("1", 64, 12, 128), 12)
  assert.equal(boundedHistorySetting("999", 64, 12, 128), 128)
  assert.equal(boundedHistorySetting("42.9", 64, 12, 128), 42)
})

await check("a late second draft after finish is interrupted, usage trailers are retained", async () => {
  const run = async (tail) => engine.raceLanes({
    lanes: [lane("completed")], call, onToken() {}, minFlush: 2, ...raceTiming,
    fetcher: async () => new Response(sse([openaiChunk("Answer.", "stop"), tail, "data: [DONE]"]), { headers: { "content-type": "text/event-stream" } }),
  })
  const replay = await run(openaiChunk("Answer."))
  assert.equal(replay.content, "Answer.")
  assert.equal(replay.interrupted, true)
  const trailer = await run('data: {"choices":[],"usage":{"completion_tokens":8}}')
  assert.equal(trailer.interrupted, false)
  assert.equal(trailer.usage.completion_tokens, 8)
  const parts = [{ type: "text", text: "private", thought: true }, { type: "text", text: "public" }]
  assert.equal(engine.parseStreamLine("openai", openaiChunk(parts)).text, "public")
})

await check("request size errors do not disable a healthy lane for another request", async () => {
  const first = lane("fast-after-context")
  const fallback = lane("fast-short-context")
  const options = { lanes: [first, fallback], call, minFlush: 2, onToken() {}, ...raceTiming }
  const answer = await engine.raceLanes({ ...options, fetcher: (url, init) =>
    url.endsWith("fast-after-context") ? Response.json({ error: "too large" }, { status: 413 }) : makeFetcher()(url, init) })
  assert.equal(answer.lane.id, fallback.id)
  const next = await engine.raceLanes({ ...options, lanes: [first], fetcher: makeFetcher() })
  assert.equal(next.lane.id, first.id)
})

await check("provider bodies cannot enter shared diagnostics and malformed retry hints stay finite", async () => {
  const { retryAfterMs, upstreamError } = await import("../lib/server/malik-model-router.ts")
  const route = lane("private-error")
  const logs = []
  const warn = console.warn
  try {
    console.warn = (...args) => logs.push(args.join(" "))
    await assert.rejects(engine.raceLanes({ lanes: [route], call, onToken() {}, minFlush: 2, ...raceTiming,
      fetcher: async () => Response.json({error:{message:"fixture-sensitive-body"}}, {status:503}) }))
  } finally { console.warn = warn }
  assert.equal(globalThis.__malikMaxCooldown.get(route.id).reason, "http-503")
  assert.equal(globalThis.__malikMaxStats.get(route.id).lastError, "http-503")
  assert.doesNotMatch(logs.join(" "), /fixture-sensitive-body/)
  assert.equal(retryAfterMs(new Response(), "try again in 1..5s"), 15000)
  assert.equal(retryAfterMs(new Response(), "try again in 0.8s"), 800)
  let cancelled = false
  const response = new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(16384).fill(65)) },
    cancel() { cancelled = true },
  }))
  assert.equal((await upstreamError(response)).length, 420)
  assert.equal(cancelled, true)
})

await check("cold fast requests share discovery without waiting, a vision request awaits the same lookup", async () => {
  const saved = { ...process.env }
  const original = globalThis.fetch
  let calls = 0, release
  const gate = new Promise(resolve => { release = resolve })
  try {
    for (const key of Object.keys(process.env)) if (/API_KEY/.test(key)) delete process.env[key]
    process.env.GEMINI_API_KEY = "fixture-discovery"
    process.env.GROQ_API_KEY = "fixture-fast"
    globalThis.fetch = async () => {
      calls++
      await gate
      return Response.json({ models: [{ name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] }] })
    }
    const fast = { prompt: "Hi", fastMode: true, codeMode: false, needsVision: false }
    const builds = Promise.all([engine.buildMaxLanes(fast), engine.buildMaxLanes(fast)])
    const vision = engine.buildMaxLanes({ ...fast, needsVision: true })
    const sentinel = Symbol()
    const result = await Promise.race([builds, new Promise(resolve => setImmediate(() => resolve(sentinel)))])
    assert.notEqual(result, sentinel)
    assert.ok(result.every(list => list.some(item => item.provider === "groq")))
    assert.equal(calls, 1)
    release()
    assert.ok((await vision).some(item => item.providerModel === "gemini-2.5-flash"))
    assert.equal(calls, 1)
  } finally {
    release()
    globalThis.fetch = original
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  }
})

await check("provider timeout and Stop remain effective after the response headers", async () => {
  const { createServer } = await import("node:http")
  const { providerFetch } = await import("../lib/ai/providers/base.ts")
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" })
    res.write("{")
    res.setTimeout(5000, () => res.end("}"))
  })
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve))
  try {
    const url = "http://127.0.0.1:" + server.address().port
    const controller = new AbortController()
    const body = await providerFetch(url, { signal: controller.signal }, 4000)
    controller.abort()
    await assert.rejects(body.json(), { name: "AbortError" })
    const stalled = await providerFetch(url, {}, 650)
    await assert.rejects(stalled.json(), error => ["TimeoutError", "AbortError"].includes(error.name))
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

console.log(`\n${count - failures}/${count} checks passed`)
if (failures) process.exit(1)

