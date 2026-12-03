import { strict as assert } from "node:assert"
import test from "node:test"
import { assertGuestMaxSmoke } from "./verify-production-chat-smoke.mjs"

const nonce = "MALIKQA0123456789AB"
const encode = (content) => Buffer.from(content)
const sse = (type, payload = {}) => `event: ${type}\r\ndata: ${JSON.stringify({ type, ...payload })}\r\n\r\n`
const delta = (content) => sse("content", { content, contentMode: "delta" })
const done = (overrides = {}) => sse("done", { provider: "groq", selectedModelId: "malik-max", incomplete: null, ...overrides })
const reply = delta(nonce)

test("accepts exact streamed token and server completion", () =>
  assertGuestMaxSmoke(encode(": heartbeat\r\n\r\n" + delta(nonce.slice(0, 5)) + delta(nonce.slice(5)) + done()), nonce))
test("uses the completion's authoritative text", () =>
  assertGuestMaxSmoke(encode(delta("different stream prefix") + done({ finalContent: nonce })), nonce))

for (const [name, value, error] of [
  ["login HTML or non-SSE body", "<html>Login</html>", /without completion/],
  ["server error in HTTP 200", sse("error", { error: "PROVIDER_FAILED" }), /reported failure/],
  ["failure inside done", reply + done({ success: false }), /reported failure/],
  ["truncated stream", reply, /without completion/],
  ["bad frame after valid prefix", reply + "data: {broken\r\n\r\n" + done(), /Invalid SSE data/],
  ["wrong route", reply + done({ selectedModelId: "malik-flash" }), /Unexpected selected/],
  ["incomplete output", reply + done({ incomplete: { reason: "timeout" } }), /incomplete/],
  ["model fallback", reply + done({ modelFallback: { used: true } }), /fallback/],
  ["local reply", reply + done({ provider: "local-smart" }), /model provider/],
  ["unrelated or duplicated token", reply + reply + done(), /expected verification token/],
  ["duplicate terminal event", reply + done() + done(), /after completion/],
]) test(`rejects ${name}`, () => assert.throws(() => assertGuestMaxSmoke(encode(value), nonce), error))
