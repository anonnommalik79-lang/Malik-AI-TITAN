import test from "node:test"
import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader()
const { parseVisualBlock } = load("lib/visual/schema.ts")
const { verifyLegacyVisualEvidence } = load("lib/visual/evidence.ts")
const { stripHtml } = load("lib/malik-research/utils.ts")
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

const scatter = (extra = {}) => ({
  ...chart(["placeholder"], [0]), labels: undefined, series: undefined, chart: "scatter", xLabel: "Volume (L)", yLabel: "Mass (kg)", unit: "kg",
  scatter: [{ name: "Invented patient group", points: [{ label: "A-7", x: 10, y: 23 }, { label: "B-4", x: 12, y: 28.5 }] }],
  title: "This proves causation", note: "Exact outcome invented by model", ...extra,
})
const pairedRows = "| Observation | Volume (L) | Mass (kg) |\n| --- | --- | --- |\n| A-7 | 10 | 23 |\n| B-4 | 12 | 28.5 |"
const explicitObservations = "The next records use the same protocol. Observation A-7: Volume (L) = 10; Mass (kg) = 23. Observation B-4: Mass (kg) = 28.5; Volume (L) = 12."
test("sourced scatter admits exact ordered axis values on the same labeled read-page observation", () => {
  for (const text of [pairedRows, explicitObservations]) {
    const result = checked(scatter(), [source(text)])
    assert.equal(result.ok, true, text)
    assert.equal(result.block.title, "Volume (L) ↔ Mass (kg)")
    assert.equal(result.block.scatter[0].name, "Observations")
    assert.equal(result.block.note, undefined)
    assert.deepEqual(result.block.sources, [{ url, title: "Квартальный отчёт" }])
  }
})
test("scattered coordinates cannot be re-paired from rows, independent claims, or flattened tables", () => {
  const points = scatter().scatter[0].points
  const swapped = scatter({ scatter: [{ name: "Pair", points: points.map((point, at) => ({ ...point, y: points[1 - at].y })) }] })
  assert.equal(checked(swapped, [source(pairedRows)]).ok, false)
  assert.equal(checked(scatter(), [source("A-7 volume (L): 10. B-4 volume (L): 12. A-7 mass (kg): 23. B-4 mass (kg): 28.5.")]).ok, false)
  assert.equal(checked(scatter(), [source(pairedRows.replace(/\n/g, " "))]).ok, false)
  assert.equal(checked(scatter(), [source("Observation Volume (L) Mass (kg) A-7 10 23 B-4 12 28.5")]).ok, false)
})
test("axes require meaningful names and known units, and same-looking SI prefixes cannot be substituted", () => {
  for (const block of [
    scatter({ xLabel: "Volume", yLabel: "Mass (kg)" }),
    scatter({ xLabel: "Volume (L)", yLabel: "Mass (g)", unit: "g" }),
    scatter({ xLabel: "Volume (L)", yLabel: "Weight (kg)" }),
    scatter({ xLabel: "Volume (L)", yLabel: "Mass (kg)", unit: "g" }),
  ]) assert.equal(checked(block, [source(pairedRows)]).ok, false)
  const madeUp = scatter({ xLabel: "Volume (foo)" })
  assert.equal(checked(madeUp, [source(pairedRows.replace(/\(L\)/g, "(foo)"))]).ok, false)
  const power = scatter({ xLabel: "Power (kW)" })
  assert.equal(checked(power, [source(pairedRows.replace(/Volume \(L\)/g, "Power (MW)"))]).ok, false)
})
test("unread and conflicting observations never validate and bubble remains unsupported", () => {
  assert.equal(checked(scatter(), [source(pairedRows, { readAt: undefined, checkedAt: "2024-01-01" })]).ok, false)
  assert.equal(checked(scatter(), [source(pairedRows + "\n| A-7 | 10 | 90 |")]).ok, false)
  assert.equal(checked(scatter({ chart: "bubble" }), [source(pairedRows)]).ok, false)
  const point = scatter().scatter[0].points[0]
  assert.equal(checked(scatter({ scatter: [{ name: "Pairs", points: [{ ...point, size: 42 }] }] }), [source(pairedRows)]).ok, false)
  assert.equal(checked(scatter({ scatter: [{ name: "Pairs", points: [{ x: 10, y: 23 }] }] }), [source(pairedRows)]).ok, false)
})
test("rows are not spliced across source reports, but authorized unit aliases are accepted", () => {
  const url2 = "https://example.org/another-study"
  const block = scatter({ yLabel: "Mass (кг)", sources: [{ url, title: "One" }, { url: url2, title: "Two" }] })
  const [first, second] = explicitObservations.split(". Observation B-4:")
  const specimens = [source(first + "."), source("Observation B-4:" + second, { url: url2 })]
  assert.equal(checked(block, specimens).ok, false)
  assert.equal(checked(block, [source(pairedRows)]).ok, true)
})

test("the real page reader preserves explicit prose pairs but not HTML row boundaries", () => {
  const article = "<article><p>The protocol describes the measurements below.</p>" +
    "<p>Observation A-7: Volume (L) = 10; Mass (kg) = 23.</p>" +
    "<p>Observation B-4: Volume (L) = 12; Mass (kg) = 28.5.</p></article>"
  assert.equal(checked(scatter(), [source(stripHtml(article))]).ok, true)
  const table = "<table><tr><th>Observation</th><th>Volume (L)</th><th>Mass (kg)</th></tr>" +
    "<tr><td>A-7</td><td>10</td><td>23</td></tr><tr><td>B-4</td><td>12</td><td>28.5</td></tr></table>"
  assert.equal(checked(scatter(), [source(stripHtml(table))]).ok, false)
  assert.equal(checked(scatter(), [source("Hypothetical data. " + explicitObservations)]).ok, false)
})
