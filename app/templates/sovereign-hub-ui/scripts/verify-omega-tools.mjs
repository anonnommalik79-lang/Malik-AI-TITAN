import assert from "node:assert/strict"
import { test } from "node:test"
import { matchMcpEnvelope, readMcpEnvelope, mcpToolResult } from "../lib/ai/mcp-wire.ts"
import { createExecutionReporter, executionSources, upsertExecutionStep } from "../lib/ai/chat-execution.ts"

const response = (value) => Response.json(value)
const good = { jsonrpc: "2.0", id: "expected", result: { content: [] } }
test("RPC must match request identity and valid envelope", async () => {
  assert.equal(matchMcpEnvelope({ ...good, id: "foreign" }, "expected"), null)
  await assert.rejects(readMcpEnvelope(response({ ...good, id: "foreign" }), "expected", new AbortController().signal), /ID_MISMATCH/)
  assert.throws(() => matchMcpEnvelope({ ...good, error: {} }, "expected"), /INVALID_ENVELOPE/)
  assert.deepEqual(await readMcpEnvelope(response(good), "expected", new AbortController().signal), good)
})
test("MCP stream skips notifications and foreign replies, then cancels the reader", async () => {
  let cancelled = false
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(encoder.encode('data: {"jsonrpc":"2.0","method":"notifications/progress"}\n\ndata: ' + JSON.stringify({ ...good, id: "foreign" }) + '\n\ndata: ' + JSON.stringify(good) + '\n\n')) },
    cancel() { cancelled = true },
  })
  assert.deepEqual(await readMcpEnvelope(new Response(stream, { headers: { "content-type": "text/event-stream" } }), "expected", new AbortController().signal), good)
  assert.equal(cancelled, true)
})
test("oversized replies and provider tool errors cannot become success", async () => {
  await assert.rejects(readMcpEnvelope(response(good), "expected", new AbortController().signal, 10), /TOO_LARGE/)
  assert.throws(() => mcpToolResult({ isError: true, content: [] }), /TOOL_FAILED/)
  assert.throws(() => mcpToolResult(null), /INVALID_TOOL_RESULT/)
})
test("cancelled reader settles and releases the body", async () => {
  const controller = new AbortController()
  let cancelled = false
  const stream = new ReadableStream({ cancel() { cancelled = true } })
  const pending = readMcpEnvelope(new Response(stream), "expected", controller.signal)
  controller.abort(new DOMException("Stop", "AbortError"))
  await assert.rejects(pending, { name: "AbortError" })
  assert.equal(cancelled, true)
})
test("failed or cancelled receipts cannot later become successful", () => {
  const reporter = createExecutionReporter(() => {})
  const id = reporter.start("Read", "read", "read", undefined, "https://example.test/failed")
  reporter.finish(id, undefined, "failed", "error")
  reporter.finish(id, "late result", "completed")
  const trace = reporter.snapshot()
  assert.equal(trace.steps[0].state, "failed")
  assert.equal(upsertExecutionStep(trace, { ...trace.steps[0], state: "completed" }).steps[0].state, "failed")
  assert.deepEqual(executionSources(trace), [])
  const second = reporter.start("Search", "search")
  reporter.settle("cancelled")
  reporter.finish(second, { sources: [{ url: "https://example.test/late" }] })
  assert.deepEqual(executionSources(reporter.snapshot()), [])
})
