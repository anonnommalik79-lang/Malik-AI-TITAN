import test from "node:test"
import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"

const { validateUi } = workTestLoader()("lib/generative-ui/validate.ts")
const source = (snippet, id = 1) => ({ url: `https://example.org/report-${id}`, readAt: "2024-01-01", snippet })
const bar = (labels, values, extra = {}) => ({ type: "chart", kind: "bar", labels, series: [{ name: "Revenue", values }], origin: "user", ...extra })
const validate = (chart, options) => validateUi({ blocks: [{ type: "text", text: "Summary remains readable." }, chart] }, options)
const kind = (chart, options) => validate(chart, options).doc?.blocks[1]?.type
const cited = (labels, values, extra = {}) => bar(labels, values, { origin: "sources", ...extra })

test("values cannot swap categories even when all numbers are present", () => {
  assert.equal(kind(bar(["Январь", "Февраль"], [25, 12]), { userText: "Январь: 12; Февраль: 25" }), "callout")
  assert.equal(kind(bar(["Январь", "Февраль"], [12, 25]), { userText: "Построй график: Январь — 12, Февраль — 25" }), "chart")
})
test("evidence snippets bind month, number and supplied unit", () => {
  const sources = [source("Jan: 12 kg. Mar: 30 kg.")]
  assert.equal(kind(cited(["Jan", "Feb", "Mar"], [12, null, 30], { unit: "kg" }), { sources }), "chart")
  assert.equal(kind(cited(["Jan", "Feb", "Mar"], [30, null, 12], { unit: "kg" }), { sources }), "callout")
  assert.equal(kind(cited(["Jan", "Mar"], [12, 30], { unit: "USD" }), { sources }), "callout")
})
test("wrong names or bare values are not a series", () => {
  const sources = [source("Inputs from 2025: 17 28. Target: 60.")]
  assert.equal(kind(cited(["Ali", "Den"], [17, 28]), { sources }), "callout")
  assert.equal(kind(cited(["2024", "2025"], [17, 28]), { sources: [source("2024: 28; 2025: 17")] }), "callout")
})
test("sales and expenses are verified independently in a markdown table", () => {
  const chart = bar(["Q1", "Q2"], [], { unit: "KZT", series: [{ name: "Sales", values: [1200, 2100] }, { name: "Expenses", values: [600, 1200] }] })
  const userText = "| Quarter | Sales (KZT) | Expenses (KZT) |\n| --- | --- | --- |\n| Q1 | 1 200 | 600 |\n| Q2 | 2 100 | 1 200 |"
  assert.equal(kind(chart, { userText }), "chart")
  assert.equal(kind({ ...chart, series: [chart.series[0], { ...chart.series[1], values: [1200, 600] }] }, { userText }), "callout")
  assert.equal(kind(chart, { userText: "Q1: 1200 KZT; Q2: 2100 KZT; other: 600 KZT" }), "callout")
})
test("localized percent and currency values pass only with compatible units", () => {
  assert.equal(kind(bar(["Қаңтар", "Ақпан"], [1.5, 2], { format: "percent" }), { userText: "Қаңтар: 1,5%; Ақпан: 2 пайыз" }), "chart")
  assert.equal(kind(bar(["Қаңтар", "Ақпан"], [1.5, 2], { format: "percent" }), { userText: "Қаңтар: 1,5 теңге; Ақпан: 2 теңге" }), "callout")
  assert.equal(kind(bar(["A"], [45], { unit: "USD" }), { userText: "A: $45" }), "chart")
  assert.equal(kind(bar(["A"], [45]), { userText: "A: 45 million" }), "callout")
  assert.equal(kind(bar(["A"], [45], { unit: "USD" }), { userText: "A: 45 million USD" }), "callout")
})
test("conflicting evidence and list item ordering do not validate a claim", () => {
  assert.equal(kind(cited(["Jan"], [45]), { sources: [source("Jan: 45"), source("Jan: 67", 2)] }), "callout")
  assert.equal(kind(cited(["Jan"], [45], { sourceRefs: [1] }), { sources: [source("Jan: 45"), source("Jan: 67", 2)] }), "chart")
  assert.equal(kind(bar(["A"], [45]), { userText: "A: 45\nA: 67" }), "callout")
  assert.equal(kind(bar(["A"], [45]), { userText: "45. A: 67" }), "callout")
})
test("invalid explicit references never fall back to a different citation", () => {
  assert.equal(kind(cited(["Jan"], [45], { sourceRefs: [99] }), { sources: [source("Jan: 45")] }), "callout")
  const result = validate(cited(["Jan", "Feb"], [45, 55]), { sources: [source("Jan: 45"), source("Feb: 55", 2)] })
  assert.deepEqual(result.doc.blocks[1].sourceRefs, [1, 2])
})
test("unverified chart is isolated while surrounding content survives", () => {
  const { doc } = validate(bar(["Q1"], [91]), { userText: "Not supplied" })
  assert.equal(doc.blocks[0].text, "Summary remains readable.")
  assert.equal(doc.blocks[1].type, "callout")
  assert.equal(kind(bar(["Q1"], [91], { origin: "illustrative" })), "chart")
})
test("computed literal series need independently supplied labeled results", () => {
  const chart = bar(["Q1"], [91], { origin: "computed" })
  assert.equal(kind(chart, { trustedCalculationText: "Q1: 91" }), "chart")
  assert.equal(kind(chart, { trustedCalculationText: "Q2: 91" }), "callout")
})

test("evidence from read pages is required, and missing user context never shows made-up values", () => {
  assert.equal(kind(cited(["А"], [7]), { sources: [{ url: "https://example.org/search", snippet: "А: 7", checkedAt: "2024-01-01" }] }), "callout")
  assert.equal(kind(cited(["А"], [7], { sourceRefs: "1" }), { sources: [source("А: 7")] }), "callout")
  assert.equal(kind(bar(["А"], [7])), "callout")
  assert.equal(kind(bar(["Stage 1"], [7], { unit: "m" }), { userText: "Stage 1: 7 m" }), "chart")
  assert.equal(kind(bar(["Stage 1"], [7]), { userText: "Stage 1: 7 m" }), "callout")
})
test("Flash-shaped KZT records are unchanged when validated for display", () => {
  const userText = "Построй столбчатый график\nЯнварь: 120 ₸\nФевраль: 140 ₸"
  assert.equal(kind(bar(["Январь", "Февраль"], [120, 140], { unit: "₸" }), { userText }), "chart")
})

test("slash-separated assigned observations retain kg while series separators stay scoped", () => {
  assert.equal(kind(bar(["A", "B"], [10, 20], { unit: "кг" }), { userText: "A: 10 kg / B: 20 кг" }), "chart")
  assert.equal(kind(bar(["A", "B"], [10, 20], { unit: "kg" }), { userText: "A: 10 g / B: 20 г" }), "callout")
  const chart = bar(["A"], [], { unit: "kg", series: [{ name: "Actual", values: [10] }, { name: "Forecast", values: [20] }] })
  assert.equal(kind(chart, { userText: "A / Actual: 10 kg; A / Forecast: 20 кг" }), "chart")
})
