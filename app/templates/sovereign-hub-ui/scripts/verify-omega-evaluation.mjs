import assert from "node:assert/strict"
import { test } from "node:test"
import { releaseSuiteNames, outcomeOf, releaseReport, benchmarkCorpus } from "./omega-evaluation.mjs"

test("suite manifest accepts only existing unique npm test commands", () => {
  const scripts = { "test:release-core": "npm run test:a && npm run test:b", "test:a": "node a.mjs", "test:b": "node b.mjs" }
  assert.deepEqual(releaseSuiteNames(scripts), ["test:a", "test:b"])
  for (const raw of ["", "npm run test:missing", "npm run test:a && npm run test:a", "npm run test:release-core", "npm run test:a; echo ok"]) {
    assert.throws(() => releaseSuiteNames({ ...scripts, "test:release-core": raw }))
  }
})
test("timeout, launch error and signal do not count as pass", () => {
  assert.equal(outcomeOf({ status: 0 }), "pass")
  assert.equal(outcomeOf({ status: 1 }), "fail")
  assert.equal(outcomeOf({ status: null, error: { code: "ETIMEDOUT" }, signal: "SIGKILL" }), "timeout")
  assert.equal(outcomeOf({ status: null, error: { code: "ENOENT" } }), "error")
  assert.equal(outcomeOf({ status: null, signal: "SIGTERM" }), "interrupted")
  assert.equal(outcomeOf(null), "not_run")
})
test("missing suite prevents PASS and duplicate receipt is rejected", () => {
  const expected = ["test:a", "test:b"], one = { name: "test:a", result: { status: 0 }, durationMs: 12.1 }
  const report = releaseReport(expected, [one], "a".repeat(40))
  assert.equal(report.verdict, "fail")
  assert.equal(report.passed, 1)
  assert.equal(report.failures[0].outcome, "not_run")
  assert.equal(report.suites[0].durationMs, 12)
  assert.equal(releaseReport(expected, [one, { ...one, name: "test:b" }]).verdict, "pass")
  assert.throws(() => releaseReport(expected, [one, one]), /UNEXPECTED_SUITE_RESULT/)
  assert.throws(() => releaseReport(expected, [{ ...one, name: "test:extra" }]))
})
test("benchmark denominator is the actual unique corpus, not a magic number", () => {
  assert.equal(benchmarkCorpus(["hello"], ["today", "latest"]).length, 3)
  assert.throws(() => benchmarkCorpus(["Hello"], [" hello "]), /DUPLICATE/)
  assert.throws(() => benchmarkCorpus([], ["today"]), /EMPTY/)
  assert.throws(() => benchmarkCorpus(["hello"], [" "]), /INVALID/)
})
