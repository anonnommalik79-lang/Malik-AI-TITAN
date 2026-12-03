import test from "node:test"
import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader()
const { parseVisualBlock } = load("lib/visual/schema.ts")
const { verifyLegacyVisualEvidence } = load("lib/visual/evidence.ts")
const url = "https://example.org/reports/quarter"
const source = (snippet, extra = {}) => ({ url, title: "Квартальный отчёт", readAt: "2024-01-01", snippet, ...extra })
const chart = (labels, values, extra = {}) => ({ version: 2, type: "chart", title: "Series", chart: "line", labels, series: [{ name: "Sales", values }], unit: "KZT", dataKind: "sourced", sources: [{ url, title: "Model-authored title" }], ...extra })
const raw = (block) => parseVisualBlock(JSON.stringify(block))
function checked(block, sources) {
  const parsed = raw(block)
  return parsed.ok ? verifyLegacyVisualEvidence(parsed.block, sources) : parsed
}

test("legacy sourced chart binds each point and uses the real title and URL", () => {
  const sources = [source("Jan: 45 ₸; Feb: 90 KZT")]
  const match = checked(chart(["Jan", "Feb"], [45, 90]), sources)
  assert.equal(match.ok, true)
  assert.deepEqual(match.block.sources, [{ url, title: "Квартальный отчёт" }])
  const swapped = checked(chart(["Jan", "Feb"], [90, 45]), sources)
  assert.equal(swapped.ok, false)
  assert.equal(swapped.reason, "unverified-numbers")
})
test("legacy source-backed charts cannot use unrelated pages or only search receipts", () => {
  assert.equal(checked(chart(["A"], [45]), [source("A: 45 ₸", { url: "https://example.org/reports/other" })]).ok, false)
  assert.equal(checked(chart(["A"], [45]), [source("A: 45 ₸", { readAt: undefined, checkedAt: "2024-01-01" })]).ok, false)
  const demo = checked(chart(["A"], [45], { dataKind: "example" }), [])
  assert.equal(demo.ok, true)
  assert.equal(demo.block.dataKind, "example")
  assert.equal(demo.block.sources, undefined)
})
test("dashboard verifies numeric metrics, percent deltas, and embedded series", () => {
  const block = { ...chart(["A"], [45]), type: "dashboard", periods: [{
    label: "Now", metrics: [{ label: "Availability", value: 95, format: "percent", delta: 8 }],
    chart: { labels: ["Aug"], series: [{ name: "Requests", values: [250] }] }
  }] }
  assert.equal(checked(block, [source("Availability: 95%. Availability / delta: 8%. Aug: 250.")]).ok, true)
  assert.equal(checked(block, [source("Availability: 95%. Another metric: 8%. Aug: 250.")]).ok, false)
  assert.equal(checked(block, [source("Availability: 95%. Availability / delta: 8%. Sep: 250.")]).ok, false)
})
test("legacy period claims stay scoped to the data period", () => {
  const block = { ...chart(["A"], [45]), periods: [
    { label: "2024", labels: ["Jan"], series: [{ name: "Sales", values: [45] }] },
    { label: "2025", labels: ["Jan"], series: [{ name: "Sales", values: [90] }] },
  ] }
  assert.equal(checked(block, [source("Jan / 2024: 45 ₸; Jan / 2025: 90 ₸")]).ok, true)
  assert.equal(checked(block, [source("Jan / 2024: 90 ₸; Jan / 2025: 45 ₸")]).ok, false)
})
test("legacy chart shape does not fabricate a datum or missing percentage", () => {
  assert.equal(raw(chart(["A", "B"], [null, null])).ok, false)
  const donut = chart(["A", "B"], [50, 50], { chart: "donut", unit: "%", dataKind: "example" })
  assert.equal(raw(donut).ok, true)
  assert.equal(raw({ ...donut, series: [{ name: "s", values: [75, 50] }] }).ok, false)
  assert.equal(raw({ ...donut, series: [{ name: "s", values: [100, null] }] }).ok, false)
  assert.equal(raw({ ...donut, series: [{ name: "s", values: [51, 48.8] }] }).ok, true)
})
test("no source-backed scatter claims from unpaired numbers; deterministic attachment charts still work", () => {
  const block = { ...chart(["A"], [45]), chart: "scatter", scatter: [{ name: "Pair", points: [{ x: 11, y: 23 }] }] }
  assert.equal(checked(block, [source("x: 11; y: 23")]).ok, false)
  const result = checked({ ...block, dataKind: "user" }, [])
  assert.equal(result.ok, true)
  assert.equal(result.block.dataKind, "user")
})
