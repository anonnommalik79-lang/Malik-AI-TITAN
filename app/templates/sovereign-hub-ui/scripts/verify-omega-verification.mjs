import assert from "node:assert/strict"
import { test } from "node:test"
import { readExecutorReceipt, executorReceiptMatches } from "../lib/ai/executor-receipt.ts"
import { assertNoProjectPathConflicts } from "../lib/ai/project-path-conflicts.ts"
import { buildPassport, readPassport } from "../lib/proof/passport.ts"

test("receipt identity binds source and existing job", () => {
  const receipt = { id: "job-a", sourceHash: "hash", status: "completed", isolation: "microvm" }
  assert.equal(executorReceiptMatches(receipt, "hash", "job-a"), true)
  assert.equal(executorReceiptMatches(receipt, "hash", "job-b"), false)
  assert.equal(executorReceiptMatches(receipt, "other", "job-a"), false)
  assert.equal(executorReceiptMatches({ ...receipt, isolation: "process" }, "hash"), false)
})
test("receipt body has strict bounds and UTF-8 validation", async () => {
  const signal = new AbortController().signal
  assert.deepEqual(await readExecutorReceipt(Response.json({ ok: true }), signal, 100), { ok: true })
  await assert.rejects(readExecutorReceipt(new Response("x".repeat(101)), signal, 100), /OUTPUT_LIMIT/)
  await assert.rejects(readExecutorReceipt(new Response(Uint8Array.of(0xff)), signal, 100))
})
test("stalled receipt body cancels and settles on abort", async () => {
  const controller = new AbortController()
  let cancelled = false
  const response = new Response(new ReadableStream({ cancel() { cancelled = true } }))
  const pending = readExecutorReceipt(response, controller.signal, 100)
  controller.abort(new DOMException("Stop", "AbortError"))
  await assert.rejects(pending, { name: "AbortError" })
  assert.equal(cancelled, true)
})
test("file paths cannot alias or collide with parent directories", () => {
  assert.doesNotThrow(() => assertNoProjectPathConflicts(["src/app.js", "src/data.json"]))
  assert.throws(() => assertNoProjectPathConflicts(["Readme.md", "README.md"]), /PATH_COLLISION/)
  assert.throws(() => assertNoProjectPathConflicts(["café.txt", "cafe\u0301.txt"]), /PATH_COLLISION/)
  assert.throws(() => assertNoProjectPathConflicts(["src", "SRC/main.js"]), /FILE_DIRECTORY_COLLISION/)
  assert.throws(() => assertNoProjectPathConflicts(["PROOF_PASSPORT.json", "proof_passport.json/other.txt"]), /FILE_DIRECTORY_COLLISION/)
})
test("receipt capacity cannot hide required failure or imply full success", () => {
  const checks = Array.from({ length: 41 }, (_, i) => ({ id: String(i), kind: "unit", label: String(i), status: "pass", required: true, details: [] }))
  const input = { projectId: "x", kind: "project", title: "X", checks }
  assert.equal(buildPassport(input).status, "PARTIAL")
  checks[40].status = "fail"
  const receipt = buildPassport(input)
  assert.equal(receipt.status, "FAIL")
  assert.equal(receipt.checks.length, 40)
  assert.equal(readPassport(receipt).status, "FAIL")
})
