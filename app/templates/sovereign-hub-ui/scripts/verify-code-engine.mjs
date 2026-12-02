import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { test } from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader()
const { codeLanguage, languageCapabilities } = load("lib/server/code-engine/languages.ts")
const { extractCodeArtifacts } = load("lib/server/code-engine/artifacts.ts")
const { reviewCodeAnswer } = load("lib/server/code-engine/review.ts")
const { runChatCodeEngine } = load("lib/server/code-engine/chat.ts")
const { planIntelligenceTurn } = load("lib/ai/intelligence-engine.ts")
const { cleanModelText } = load("lib/ai/response-intelligence.ts")
const { checkedCodeContinuation, codeContinuationCheckpoint } = load("lib/ai/code-continuation.ts")
const { ChatTextBuffer, ChatSseDecoder, parseChatSseFrame } = load("lib/ai/chat-stream-contract.ts")
const { canRetryChat } = load("lib/ai/chat-stream-recovery.ts")

const files = {
  python: ["def add(x: int, y: int) -> int:\n    return x+y", "def broken(x)\n    return x"],
  javascript: ["export function f(x) { return x ** 2; }", "function broken( {"],
  typescript: ["export type T = { n: bigint };\nexport const v: T = {n: 1n};", "type Broken = { n: };"],
  jsx: ["export const View = () => <p lang='kk'>Сәлем</p>;", "const View = () => <p/><b/>;"],
  tsx: ["export const View = (p: {name: string}) => <p>{p.name}</p>;", "const View = (p: {name:}) => <p>{p.name}</p>;"],
  css: ["@media (width > 50em) { .card { color: var(--fg); } }", "body { color: red;"],
  json: ['{"рөл":"қолданушы","list":[1,true,null]}', '{"x":[1,]}'],
  html: ['<main lang="kk"><p>Сәлем</p></main>', '<a href="one" href="two">Duplicate</a>'],
  yaml: ['language: kk\nlist:\n  - 42', 'language: [kk, en'],
  xml: ['<?xml version="1.0"?><root xmlns:x="urn:test"><x:value/></root>', '<root><child></root>'],
}
const words = { ru: "Сохрани точный ответ", kk: "Қазақша түсіндірме", en: "Keep the exact implementation" }
const fence = (language, body, path = "", marker = "```") =>
  `${marker}${language}${path ? " filename=" + path : ""}\n${body}\n${marker}`
const draft = (content, extras = {}) => ({ content, provider: "fixture", ...extras })
const standard = { path: "standard", action: "generate", repair: true }
const verify = (content, extras = {}) => reviewCodeAnswer({ prompt: "Напиши код", plan: standard, answer: draft(content), ...extras })
const hash = value => createHash("sha256").update(value).digest("hex")

for (const [language, sources] of Object.entries(files)) {
  const adapter = codeLanguage(language)
  for (const [status, source] of [["pass", sources[0]], ["fail", sources[1]]]) {
    for (const marker of ["```", "````", "~~~~"]) {
      for (const lineEnding of ["\n", "\r\n", "\r"]) {
        for (const [locale, heading] of Object.entries(words)) {
          test(`${language} ${status}, ${marker}, newline ${JSON.stringify(lineEnding)}, ${locale}`, async () => {
            const path = `src/модуль.${adapter.extension}`
            const text = (heading + "\n\n" + fence(language, source, path, marker)).replaceAll("\n", lineEnding)
            const artifact = extractCodeArtifacts(cleanModelText(text)).files[0]
            assert.equal(artifact.path, path)
            assert.equal(artifact.source, source)
            assert.equal(artifact.sha256, hash(source))
            const receipt = (await verify(text)).codeVerification.files[0]
            assert.equal(receipt.syntax.status, status, JSON.stringify(receipt.syntax))
            assert.equal(receipt.sha256, artifact.sha256)
          })
        }
      }
    }
  }
}

const planCases = [
  ["Привет", "fast", undefined], ["Сәлем", "fast", undefined], ["Hello", "fast", undefined],
  ["Explain Python decorators", "fast", "explain"], ["Объясни код на JavaScript", "fast", "explain"],
  ["Напиши короткую функцию на Python", "fast", "generate"],
  ["Напиши RSA код на Python", "standard", "generate"],
  ["Write a Rust implementation", "standard", "generate"],
  ["Python тілінде код жаз", "standard", "generate"],
  ["Напиши многофайловый проект на Python", "deep", "generate"],
  ["Run this Python code", "standard", "execute"],
  ["Исправь код и запусти его", "standard", "execute"],
  ["Напиши код и не запускай его", "standard", "generate"],
  ["Write JavaScript code without running it", "standard", "generate"],
  ["Напиши код с текстом «и запусти его»", "standard", "generate"],
]
for (const [prompt, path, action] of planCases) test(`route ${prompt}`, () => {
  const result = planIntelligenceTurn({ prompt })
  assert.equal(result.path, path)
  assert.equal(result.code?.action, action)
})

for (const [label, canonical] of Object.entries({ py: "python", nodejs: "javascript", "c++": "cpp", "c#": "csharp", rs: "rust", yml: "yaml", svg: "xml", rscript: "r", pwsh: "powershell", golang: "go", nextjs: "tsx" })) {
  test(`language alias ${label}`, () => assert.equal(codeLanguage(label).id, canonical))
}

for (const unsafe of ["../test.py", "a/../../x.py", "/tmp/code.py", "C:/code.py", "~/.token.py", "project/.env", ".git/config", "node_modules/pkg/main.py", "secrets/db.key"]) {
  test(`exclude unsafe artifact ${unsafe}`, () => {
    const result = extractCodeArtifacts(fence("python", "print(1)", unsafe))
    assert.equal(result.files.length, 0)
    assert.equal(result.limited, true)
  })
}

test("same file spelled with another case cannot replace the original", () => {
  const report = extractCodeArtifacts(fence("python", "print(1)", "src/main.py") + "\n" + fence("python", "print(2)", "src/Main.py"))
  assert.equal(report.limited, true)
  assert.deepEqual(report.files.map(item => item.source), ["print(1)"])
})
test("literal delimiters, trailing spaces and empty lines survive source cleanup", () => {
  const source = 'text = """\n<chat>   \n```\n\n\n\n# FAQ\n$$.\n"""  '
  const answer = "  Intro   \n\n" + fence("python", source, "main.py", "````") + "\n\nEnd"
  assert.equal(extractCodeArtifacts(cleanModelText(answer)).files[0].source, source)
})
test("incomplete source is not marked checked", async () => {
  assert.equal((await verify("```python\nprint(1)", { answer: draft("```python\nprint(1)", { incomplete: { reason: "time" } }) })).codeVerification, undefined)
})
test("unsupported Ruby check is explicitly unavailable", async () => {
  const result = await verify(fence("ruby", "puts 1"))
  assert.equal(result.codeVerification.files[0].syntax.status, "unavailable")
  assert.equal(languageCapabilities().find(item => item.id === "ruby").syntax, false)
})
test("parse success does not report a runtime pass", async () => {
  const result = await verify(fence("python", "raise RuntimeError('invalid at runtime')"))
  assert.equal(result.codeVerification.files[0].syntax.status, "pass")
  assert.equal(result.codeVerification.runtime, null)
})
test("repair accepts one corrected full answer and updates its hash", async () => {
  const valid = "function sum() { return 2; }"
  let calls = 0
  const result = await verify(fence("js", "function sum( {", "main.js"), { repair: async (_answer, errors, signal) => {
    assert.ok(!signal.aborted)
    assert.match(errors[0], /^main.js: L\d+/u)
    calls++
    return draft(fence("js", valid, "main.js"))
  } })
  assert.equal(calls, 1)
  assert.equal(result.codeVerification.repaired, true)
  assert.equal(result.codeVerification.files[0].sha256, hash(valid))
  assert.equal(extractCodeArtifacts(result.content).files[0].source, valid)
})
test("repair cannot replace a passing file or drop a source file", async () => {
  const first = fence("python", "print(42)", "ok.py")
  const second = fence("js", "function bad( {", "main.js")
  for (const attempted of [fence("js", "let x=0;", "main.js"), fence("python", "print(0)", "ok.py") + "\n" + fence("js", "let x=0;", "main.js")]) {
    const result = await verify(first + "\n" + second, { repair: async () => draft(attempted) })
    assert.equal(result.codeVerification.repaired, false)
    assert.equal(result.codeVerification.files[0].sha256, hash("print(42)"))
    assert.equal(result.codeVerification.files[1].syntax.status, "fail")
  }
})
test("repair stays inside the original output allowance and holds its draft", async () => {
  const calls = []
  const result = await runChatCodeEngine({
    prompt: "Напиши код Python",
    body: { maxTokens: 3000, model: "malik-max" },
    allowRepair: true,
    generate: async (budget, hold) => { calls.push({ budget, hold }); return draft(fence("py", "def total(x)\n  return x")) },
    repair: async ({ budget, prompt }) => {
      calls.push({ budget })
      assert.match(prompt, /Python syntax error/)
      return draft(fence("py", "def total(x):\n  return x"))
    },
  })
  assert.deepEqual(calls, [{ budget: 2000, hold: true }, { budget: 1000 }])
  assert.equal(result.codeVerification.repaired, true)
})
test("Flash checks output without reserving a second model call", async () => {
  const result = await runChatCodeEngine({
    prompt: "Напиши код на Python",
    body: { maxTokens: 3000, model: "malik-flash" },
    allowRepair: true,
    generate: async (budget, hold) => {
      assert.equal(budget, undefined)
      assert.equal(hold, false)
      return draft(fence("py", "print(42)"))
    },
    repair: async () => assert.fail("unexpected second call"),
  })
  assert.equal(result.codeVerification.path, "fast")
})
test("an explicit execution turn cannot be replayed by chat recovery", () => {
  assert.equal(canRetryChat({ prompt: "Run this Python code" }), false)
  assert.equal(canRetryChat({ prompt: "Explain how decorators work in Python" }), true)
})
test("runtime status is honest when authentication or runner is missing", async t => {
  const { MALIK_CODE_EXECUTION_URL: before } = process.env
  delete process.env.MALIK_CODE_EXECUTION_URL
  t.after(() => { if (before !== undefined) process.env.MALIK_CODE_EXECUTION_URL = before })
  const run = await verify(fence("python", "print(42)"), { plan: { ...standard, action: "execute" }, authenticated: true })
  assert.deepEqual(run.codeVerification.runtime, { status: "unavailable", reason: "RUNNER_NOT_CONFIGURED" })
})
test("runner receives the exact same source bytes as the checked artifact", async t => {
  const before = globalThis.fetch
  const url = process.env.MALIK_CODE_EXECUTION_URL
  const allowed = process.env.MALIK_CODE_EXECUTION_LANGUAGES
  process.env.MALIK_CODE_EXECUTION_URL = "https://sandbox.example.invalid/execute"
  process.env.MALIK_CODE_EXECUTION_LANGUAGES = "python"
  t.after(() => {
    globalThis.fetch = before
    if (url !== undefined) process.env.MALIK_CODE_EXECUTION_URL = url
    else delete process.env.MALIK_CODE_EXECUTION_URL
    if (allowed !== undefined) process.env.MALIK_CODE_EXECUTION_LANGUAGES = allowed
    else delete process.env.MALIK_CODE_EXECUTION_LANGUAGES
  })
  const source = "print('Қазақша')  "
  globalThis.fetch = async (_url, request) => {
    assert.equal(request.redirect, "error")
    const job = JSON.parse(request.body)
    assert.equal(job.code, source)
    assert.equal(job.limits.network, false)
    return Response.json({ ok: true, stdout: "Қазақша\n", stderr: "", exitCode: 0 })
  }
  const result = await verify(fence("python", source), { plan: { ...standard, action: "execute" }, authenticated: true })
  assert.equal(result.codeVerification.files[0].sha256, hash(source))
  assert.equal(result.codeVerification.runtime.status, "pass")
  assert.equal(result.codeVerification.runtime.result.stdout, "Қазақша\n")
  globalThis.fetch = async () => Response.json({})
  const bad = await verify(fence("python", source), { plan: { ...standard, action: "execute" }, authenticated: true })
  assert.equal(bad.codeVerification.runtime.status, "unavailable")
})

for (const [label, source] of [["rsa", "d = pow(e, -1, (q - "], ["JS", "const strongIdent"], ["Unicode", "құпия = '🧑‍"], ["indent", "def k():\n    "], ["LaTeX", "proof = '$\\\\frac{1}{2}$'\n"]]) {
  for (const split of [1, 5, 29]) for (const ending of ["\n", "\r\n", "\r"]) {
    test(`${label} SSE checkpoint and isolated replay, ${split} bytes, ${JSON.stringify(ending)}`, () => {
      const first = "```python\na = 1\n" + source
      const suffix = "\n# аяқталды 🚀\n```"
      const checkpoint = codeContinuationCheckpoint(first)
      assert.ok(first.endsWith(checkpoint))
      assert.equal(checkedCodeContinuation(first, checkpoint + suffix), suffix)
      assert.equal(checkedCodeContinuation(first, "Unrelated code"), null)
      const buffer = new ChatTextBuffer(), decoder = new ChatSseDecoder(), encoder = new TextEncoder()
      const a = { type: "content", generationId: "gen", streamId: "wire", sequence: 3, offset: 0, contentMode: "delta", content: first }
      const b = { ...a, sequence: 7, offset: first.length, content: suffix }
      const done = { type: "done", generationId: "gen", streamId: "wire", sequence: 9 }
      const bytes = encoder.encode([a, a, b, done].map(item => [`event: ${item.type}`, "data: " + JSON.stringify(item), "", ""].join(ending)).join(""))
      const consume = frame => {
        const event = parseChatSseFrame(frame)
        if (event.type === "done") buffer.complete(event.payload)
        else buffer.apply(event.payload)
      }
      for (let i = 0; i < bytes.length; i += split) decoder.push(bytes.slice(i, i + split)).forEach(consume)
      decoder.push(undefined, true).forEach(consume)
      assert.equal(buffer.content, first + suffix)
    })
  }
}

test("a stale generation, wire or event sequence cannot append at the correct offset", () => {
  const buffer = new ChatTextBuffer()
  const a = { generationId: "gen", streamId: "wire", sequence: 3, offset: 0, contentMode: "delta", content: "abc" }
  assert.equal(buffer.apply(a), true)
  const b = { ...a, sequence: 4, offset: 3, content: "def" }
  assert.throws(() => buffer.apply({ ...b, generationId: "old" }), /generation mismatch/u)
  assert.throws(() => buffer.apply({ ...b, streamId: "wrong" }), /stream identity mismatch/u)
  assert.throws(() => buffer.apply({ ...b, sequence: 3 }), /event sequence/u)
  assert.equal(buffer.content, "abc")
  assert.equal(buffer.apply(b), true)
  assert.equal(buffer.complete({ generationId: "gen", streamId: "wire", sequence: 9 }), "abcdef")
})

test("deep project verification reuses the Work analyzer for unresolved imports", async () => {
  const answer = [fence("json", '{"name":"fixture","type":"module"}', "package.json"),
    fence("js", 'import data from "./absent.js";\nconsole.log(data);', "main.js")].join("\n\n")
  const result = await verify(answer, { plan: { ...standard, path: "deep" } })
  assert.ok(result.codeVerification.project.errors > 0)
  assert.ok(result.codeVerification.project.findings.some(item => item.code === "IMPORT_NOT_FOUND" && item.path === "main.js"))
})

test("chat deep path repairs a broken project import without rewriting healthy files", async () => {
  const pkg = fence("json", '{"name":"fixture","type":"module"}', "package.json")
  const helper = fence("js", "export default 42;", "helper.js")
  const main = spec => fence("js", `import data from "${spec}";\nconsole.log(data);`, "main.js")
  const original = [pkg, main("./absent.js"), helper].join("\n\n")
  const corrected = [pkg, main("./helper.js"), helper].join("\n\n")
  const calls = []
  const result = await runChatCodeEngine({
    prompt: "Напиши многофайловый проект на JavaScript с полным кодом и package.json.",
    body: { maxTokens: 3000, model: "malik-max" },
    allowRepair: true,
    generate: async (budget, hold) => { calls.push({ budget, hold }); return draft(original) },
    repair: async ({ budget, prompt }) => {
      calls.push({ budget })
      assert.match(prompt, /main\.js: L1 IMPORT_NOT_FOUND/)
      return draft(corrected)
    },
  })
  assert.deepEqual(calls, [{ budget: 2000, hold: true }, { budget: 1000 }])
  assert.equal(result.content, corrected)
  assert.equal(result.codeVerification.project.errors, 0)
  assert.equal(result.codeVerification.repaired, true)
})

test("project repair rejects a still-broken import or collateral edits and reports build unverified", async () => {
  const pkg = fence("json", '{"type":"module"}', "package.json")
  const helper = fence("js", "export default 42;", "helper.js")
  const main = spec => fence("js", `import data from "${spec}";\nconsole.log(data);`, "main.js")
  const original = [pkg, main("./absent.js"), helper].join("\n\n")
  for (const attempted of [
    [pkg, main("./missing.js"), helper].join("\n\n"),
    [pkg, main("./helper.js"), fence("js", "export default 0;", "helper.js")].join("\n\n"),
  ]) {
    const result = await verify(original, {
      plan: { ...standard, path: "deep" },
      repair: async () => draft(attempted),
    })
    assert.equal(result.codeVerification.repaired, false)
    assert.equal(result.codeVerification.project.errors, 1)
    assert.match(result.content, /Сборка не подтверждена/)
    assert.equal(result.codeVerification.files[2].sha256, hash("export default 42;"))
  }
})

test("explicit run uses the supplied source and stdin without model rewriting", async t => {
  const before = globalThis.fetch
  const envBefore = Object.fromEntries(["MALIK_CODE_EXECUTION_URL", "MALIK_CODE_EXECUTION_LANGUAGES"].map(key => [key, process.env[key]]))
  process.env.MALIK_CODE_EXECUTION_URL = "https://sandbox.example.invalid/execute"
  process.env.MALIK_CODE_EXECUTION_LANGUAGES = "python"
  t.after(() => {
    globalThis.fetch = before
    for (const [key, value] of Object.entries(envBefore)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const source = "print(input().upper())"
  const program = fence("python", source, "main.py")
  globalThis.fetch = async (_url, request) => {
    const input = JSON.parse(request.body)
    assert.equal(input.code, source)
    assert.equal(input.stdin, "сәлем")
    return Response.json({ ok: true, stdout: "СӘЛЕМ\n", stderr: "", exitCode: 0 })
  }
  const answer = await runChatCodeEngine({
    prompt: "Run the Python code below\n\n" + program + "\n\n" + fence("stdin", "сәлем"),
    body: {}, authenticated: true,
    fromSource: draft,
    generate: async () => assert.fail("supplied code must not be regenerated"),
  })
  assert.equal(answer.content, program)
  assert.equal(answer.codeVerification.runtime.result.stdout, "СӘЛЕМ\n")
})

test("background code archive is built only from the exact terminal source", async () => {
  const content = fence("python", "print(42)  ", "src/main.py")
  const answer = await verify(content)
  const { verifiedCodeArtifact, matchesCodeArtifact } = load("lib/server/code-engine/artifacts.ts")
  const saved = verifiedCodeArtifact(content, answer.codeVerification)
  assert.ok(matchesCodeArtifact(saved))
  assert.equal(verifiedCodeArtifact(content.replace("42", "41"), answer.codeVerification), undefined)
  saved.files[0].source += "\nprint(0)"
  assert.equal(matchesCodeArtifact(saved), false)
})
