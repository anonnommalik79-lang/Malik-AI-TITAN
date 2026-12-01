import assert from "node:assert/strict"
import { test } from "node:test"
import { withinChatDeadline } from "../lib/ai/chat-deadline.ts"

const never = () => new Promise(() => {})
const limits = { rescueAtMs: 25, rescueMs: 35, hardMs: 120 }
const start = (overrides = {}, main = never(), deadline = limits) => {
  let stopped = 0, rescues = 0
  const run = { wrote: () => false, stop: () => { stopped++ }, rescue: async () => { rescues++; return "rescue" }, partial: reason => "partial:" + reason, ...overrides }
  return { promise: withinChatDeadline(main, deadline, Date.now(), run), stats: () => ({ stopped, rescues }) }
}
test("success does not start rescue", async () => {
  const run = start({}, Promise.resolve("answer"))
  assert.equal(await run.promise, "answer")
  assert.deepEqual(run.stats(), { stopped: 0, rescues: 0 })
})
test("silence transfers ownership once", async () => {
  const run = start()
  assert.equal(await run.promise, "rescue")
  assert.deepEqual(run.stats(), { stopped: 1, rescues: 1 })
})
test("visible output is retained on hard timeout", async () => {
  const run = start({ wrote: () => true })
  assert.equal(await run.promise, "partial:time")
  assert.deepEqual(run.stats(), { stopped: 1, rescues: 0 })
})
test("explicit stop wins over an uncooperative provider", async () => {
  const controller = new AbortController()
  const run = start({ signal: controller.signal })
  controller.abort(new DOMException("Stopped", "AbortError"))
  await assert.rejects(run.promise, { name: "AbortError" })
  assert.deepEqual(run.stats(), { stopped: 1, rescues: 0 })
})
test("rescue itself has a hard bound and aborts its signal", async () => {
  let observed
  const run = start({ rescue: signal => { observed = signal; return never() } })
  await assert.rejects(run.promise, { name: "TimeoutError" })
  assert.equal(observed.aborted, true)
})
test("rescue timeout retains already published text", async () => {
  let visible = false
  const run = start({ wrote: () => visible, rescue: () => { visible = true; return never() } })
  assert.equal(await run.promise, "partial:time")
})
test("quota errors are never routed around", async () => {
  const run = start({}, Promise.reject(Object.assign(new Error("quota"), { status: 429 })))
  await assert.rejects(run.promise, /quota/)
  assert.deepEqual(run.stats(), { stopped: 0, rescues: 0 })
})
test("abort during rescue stops the request and never retries", async () => {
  const controller = new AbortController()
  let observed
  const run = start({ signal: controller.signal, rescue: signal => { observed = signal; controller.abort(new DOMException("Stopped", "AbortError")); return never() } })
  await assert.rejects(run.promise, { name: "AbortError" })
  assert.equal(observed.aborted, true)
})
