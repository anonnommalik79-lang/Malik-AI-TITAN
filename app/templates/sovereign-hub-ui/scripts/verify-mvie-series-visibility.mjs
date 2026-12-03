import assert from "node:assert/strict"
import test from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"
const { resolveHiddenSeries, toggleHiddenSeries } = workTestLoader()("lib/visual/series-visibility.ts")

test("irrelevant or duplicated persisted filters do not disable chart interactions", () => {
  assert.deepEqual(resolveHiddenSeries(["Retail", "Wholesale"], ["North", "North"]), [])
  assert.deepEqual(toggleHiddenSeries(["Retail", "Wholesale"], ["North", "North"], "Retail"), ["Retail"])
})
test("a stale all-hidden selection recovers all data, even for a single-series period", () => {
  assert.deepEqual(resolveHiddenSeries(["North", "South"], ["North", "South", "Other"]), [])
  assert.deepEqual(resolveHiddenSeries(["North"], ["North"]), [])
  assert.deepEqual(resolveHiddenSeries([], ["North"]), [])
})
test("the last visible series cannot disappear and a hidden series can be restored", () => {
  assert.equal(toggleHiddenSeries(["Retail", "Wholesale"], ["Retail"], "Wholesale"), null)
  assert.equal(toggleHiddenSeries(["Retail"], [], "Unknown"), null)
  assert.equal(toggleHiddenSeries(["Retail"], [], "Retail"), null)
  assert.deepEqual(toggleHiddenSeries(["Retail", "Wholesale"], ["Retail"], "Retail"), [])
})
