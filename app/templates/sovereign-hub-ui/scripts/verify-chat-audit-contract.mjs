// Production audit wrapper with auth/storage fixtures. Does not prove live
// WorkOS access or cloud persistence and never writes production user data.
import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"

const writes = []
let authenticated = true
// Exercise the real stream contract and founder-inference receipt (including
// token-telemetry); only authentication and persistence are synthetic.
const { withFounderRequestAudit } = workTestLoader({
  "@/lib/server/request-entitlement": {
    resolveRequestEntitlement: async () => ({ authenticated, userId: authenticated ? "account-a" : "guest" }),
  },
  "@/lib/server/founder-message-log": {
    MAX_FOUNDER_TEXT_CHARS: 256_000,
    appendFounderMessage: async value => { writes.push(value); return true },
  },
})("lib/server/founder-request-audit.ts")
const event = (type, payload) => `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`
let checks = 0
async function run(label, wire, verify, options = {}) {
  writes.length = 0
  const response = await withFounderRequestAudit(async () => new Response(options.body || wire, {
    headers: { "content-type": "text/event-stream" },
  }))(new Request("http://localhost/api/stream", {
    method: "POST",
    body: JSON.stringify({ prompt: "Explain a test", userId: "forged-other-account", ...options.requestBody }),
  }))
  const received = await response.text()
  if (!options.body) assert.equal(received, wire, "telemetry must preserve the original response byte-for-byte")
  await verify(writes.at(-1), received)
  checks++
  console.log(`PASS ${label}`)
}

await run("header-only types and multiline CRLF preserve the real answer", 'event: content\r\ndata: {"content":\r\ndata: "Әлем 🌍"}\r\n\r\nevent: done\r\ndata: {"ok":true}\r\n\r\n', result => {
  assert.equal(result.status, "success")
  assert.equal(result.assistantText, "Әлем 🌍")
  assert.equal(result.userId, "account-a", "never trust body-supplied identity")
})
await run("snapshots are not duplicated", event("content", { content: "First", contentMode: "snapshot" }) + event("content", { content: "First second", contentMode: "snapshot" }) + event("done", { ok: true }), result => {
  assert.equal(result.assistantText, "First second")
})
await run("final completion snapshot includes the tail", event("content", { content: "First", contentMode: "delta" }) + event("done", { ok: true, content: "First final tail" }), result => {
  assert.equal(result.assistantText, "First final tail")
})
await run("failed completion is not success; partial content is retained", event("content", { content: "Partial", contentMode: "delta" }) + event("done", { ok: false, error: { message: "Upstream unavailable" } }), result => {
  assert.equal(result.status, "failed")
  assert.equal(result.assistantText, "Partial")
  assert.equal(result.errorMessage, "Upstream unavailable")
})
await run("empty completion is not recorded as a successful answer", event("done", { ok: true }), result => {
  assert.equal(result.status, "failed")
  assert.equal(result.errorCode, "EMPTY_ANSWER")
})
await run("audit parsing cannot interrupt the user's original response", event("content", { content: "First", contentMode: "snapshot" }) + event("content", { content: "Divergent", contentMode: "snapshot" }) + event("done", { ok: true }), result => {
  assert.equal(result.status, "failed")
  assert.equal(result.errorCode, "AUDIT_STREAM_PARSE")
  assert.equal(result.assistantText, "First")
})
const largeAnswer = "x".repeat(300_000)
const largeWire = event("content", { content: largeAnswer, contentMode: "delta" }) + event("done", { ok: true })
let cursor = 0
await run("split large frames are bounded without silently dropping audit content", largeWire, result => {
  assert.equal(result.status, "success")
  assert.equal(result.assistantText, "x".repeat(256_000))
  assert.equal(result.textTruncated, true)
}, { body: new ReadableStream({ pull(controller) {
  if (cursor < largeWire.length) { controller.enqueue(new TextEncoder().encode(largeWire.slice(cursor, cursor + 80_000))); cursor += 80_000 }
  else controller.close()
} }) })
await run("secret redaction remains active", event("content", { content: "password=private123 sk-proj-abcdefghijklmno", contentMode: "delta" }) + event("done", { ok: true }), result => {
  assert.doesNotMatch(result.assistantText, /private123|abcdefghijklmno/)
  assert.match(result.assistantText, /REDACTED/)
})
await run("authoritative finalContent replaces an earlier draft", event("content", { content: "Unverified draft", contentMode: "delta" }) + event("done", { ok: true, content: "Discarded stale snapshot", finalContent: "Verified answer", selectedModelId: "selected-model" }), result => {
  assert.equal(result.assistantText, "Verified answer")
  assert.equal(result.model, "", "unknown actual provider model must stay unknown")
  assert.equal(result.inference?.selectedModelId, "selected-model")
})
await run("Flash updates the same founder entry after streaming its answer", event("done", {
  content: "Flash answer", provider: "local-smart", model: "local-quick-reply", selectedModelId: "malik-flash",
}), result => {
  assert.equal(writes.length, 2)
  assert.equal(writes[0].status, "pending")
  assert.equal(writes[0].id, result.id)
  assert.equal(result.userId, "account-a")
  assert.equal(result.userText, "Flash question")
  assert.equal(result.assistantText, "Flash answer")
  assert.equal(result.provider, "local-smart")
  assert.equal(result.model, "local-quick-reply")
  assert.equal(result.status, "success")
}, { requestBody: { originalQuestion: "Flash question", model: "malik-flash" } })
await run("actual model and reported usage remain distinct from selected model", event("done", {
  content: "Verified answer", provider: "munito", model: "google/gemma-4-12b", selectedModelId: "malik-turbo",
  usage: { prompt_tokens: 20, completion_tokens: 12, total_tokens: 32 },
  execution: { id: "fixture-generation", steps: [
    { tool: "turbo.chat", state: "completed", output: JSON.stringify({ provider: "munito", model: "google/gemma-4-12b", usage: { total_tokens: 32 }, privateReasoning: "do-not-retain" }) },
  ] },
}), result => {
  assert.equal(result.model, "google/gemma-4-12b")
  assert.equal(result.inference.requestedModelId, "malik-turbo")
  assert.equal(result.inference.selectedModelId, "malik-turbo")
  assert.equal(result.inference.usage.totalTokens, 32)
  assert.equal(result.inference.specialists[0].usage.totalTokens, 32)
  assert.doesNotMatch(JSON.stringify(result.inference), /do-not-retain/)
}, { requestBody: { model: "malik-turbo" } })
const crWire = (event("content", { content: "Әлем 🌍", contentMode: "delta" }) + event("done", { ok: true })).replaceAll("\n", "\r")
await run("bare CR frame delimiters match the chat stream contract", crWire, result => {
  assert.equal(result.status, "success")
  assert.equal(result.assistantText, "Әлем 🌍")
})
const goodPrefix = event("content", { content: "Valid prefix", contentMode: "delta" })
const malformedTail = new Uint8Array([...new TextEncoder().encode(goodPrefix), 0xff, 0x0a])
await run("malformed UTF-8 in the audit cannot erase prefix or alter stream", "", (result, received) => {
  assert.equal(result.status, "failed")
  assert.equal(result.errorCode, "AUDIT_STREAM_PARSE")
  assert.equal(result.assistantText, "Valid prefix")
  assert.equal(received, new TextDecoder().decode(malformedTail))
}, { body: new ReadableStream({ start(controller) { controller.enqueue(malformedTail); controller.close() } }) })
authenticated = false
await run("unauthenticated Flash traffic is never logged against an account", event("done", { content: "Guest answer" }), () => assert.equal(writes.length, 0), {
  requestBody: { model: "malik-flash" },
})
console.log(`${checks}/${checks} audit-contract checks passed; auth/storage fixtures only`)
