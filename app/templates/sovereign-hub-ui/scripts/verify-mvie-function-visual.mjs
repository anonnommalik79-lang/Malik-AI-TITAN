import test from "node:test"
import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader()
const { compileFunctionVisual, functionVisualSuffix } = load("lib/generative-ui/function-visual.ts")
const { validateUi } = load("lib/generative-ui/validate.ts")
const { uiFencesToText } = load("lib/generative-ui/fallback.ts")
const { parsePartialUi } = load("lib/generative-ui/partial.ts")
const { evaluate } = load("lib/generative-ui/expr.ts")
const block = question => compileFunctionVisual(question)?.blocks[0]
const value = (chart, x) => {
  const node = chart.series[0].values[chart.labels.indexOf(String(x))]
  return node === null ? null : node && evaluate(node.expr, {})
}
const gapAt = (chart, x) => {
  const right = chart.labels.findIndex(label => +label >= x)
  assert.ok(right >= 0)
  const leaves = chart.series[0].values
  if (+chart.labels[right] === x) assert.equal(leaves[right], null)
  else assert.ok(leaves[right - 1] === null || leaves[right] === null, `No gap at x=${x}`)
}

test("Russian function with explicit bounds gives exact values and a labeled viewing interval", () => {
  const plot = block("Построй график функции y = x² - 4 на [-4; 4]")
  assert.notEqual(plot, undefined)
  assert.equal(plot.kind, "line")
  assert.equal(plot.origin, "computed")
  assert.equal(plot.labels.length, 41)
  assert.equal(plot.labels[0], "-4")
  assert.equal(plot.labels.at(-1), "4")
  assert.deepEqual([-4, -2, 0, 2, 4].map(x => value(plot, x)), [12, 0, -4, 0, 12])
  assert.match(plot.note, /не вся область определения/u)
})
test("English and Kazakh directives are handled without a model", () => {
  const english = block("Plot f(x) = 2x + 3 on [-2, 2]")
  assert.equal(value(english, -2), -1)
  assert.equal(value(english, 2), 7)
  assert.match(english.note, /not the full domain/u)
  const kazakh = block("f(x) = x^3 графигін сал")
  assert.equal(value(kazakh, 2), 8)
  assert.match(kazakh.note, /толық анықталу облысы емес/u)
  const ranged = block("График сал: y = x + 1 аралықта [-2,5; 2,5]")
  assert.equal(value(ranged, 2.5), 3.5)
})
test("rational poles are gaps at samples and between adjacent samples", () => {
  const centered = block("Plot y = 1/x on [-2, 2]")
  gapAt(centered, 0)
  assert.equal(value(centered, -1), -1)
  assert.equal(value(centered, 1), 1)
  const shifted = block("Plot y = 1/(x-0.043) on [-2, 2]")
  gapAt(shifted, 0.043)
  const factored = block("Plot y = 1/((x-0.043)*(x+0.234)^2) on [-2, 2]")
  gapAt(factored, 0.043)
  gapAt(factored, -0.234)
  assert.ok(factored.series[0].values.some(item => item !== null))
})
test("canceled denominator factors still produce a hole", () => {
  const hole = block("Plot y = (x-1)/(x-1) on [0, 2]")
  gapAt(hole, 1)
  assert.equal(value(hole, 0.5), 1)
  assert.equal(value(hole, 1.5), 1)
})
test("undefined real ranges do not add zeros or interpolation through negative roots", () => {
  const root = block("Покажи график y=sqrt(x) на [-4; 4]")
  assert.equal(value(root, -1), null)
  assert.equal(value(root, 0), 0)
  assert.equal(value(root, 4), 2)
  const log = block("Plot y=log(x) on [-1, 1]")
  assert.equal(value(log, 0), null)
  assert.equal(value(log, 1), 0)
})
test("unsupported discontinuities, missing ranges and non-arithmetic requests stay as prose", () => {
  for (const question of [
    "Plot y = tan(x)", "Plot y=1/(x^2-2)", "Plot y = floor(x)", "Plot y=x^(1/2)", "Plot y=x^-1",
    "Plot y=sin(x+a)", "Plot y=x%2", "Plot y=x on [2, -2]", "Plot y=x on [0, 0.00000001]", "Plot y=x on [-20000, 20000]",
    "Plot y=1/0", "Plot y = sqrt(x) on [-4, -1]", "Plot y=x on [bad]", "Plot y=x on (0, 1)",
    "Напиши Python code to plot y = x^2", "Write a program to plot y=x", "Do not execute. Plot y=x", "Cancel graph. Plot y=x", "Do not plot y=x^2. Show text only", "Построй график y=x^2, только текст",
    "Please translate 'plot y = x^2'", "Что такое y = x^2?", "Сравни продажи", "Привет",
    "> Plot y=x^2", "```text\nPlot y=x^2\n```",
  ]) assert.equal(compileFunctionVisual(question), null, question)
})
test("chart remains validated and gap-safe on JSON copy and stream finalization", () => {
  const q = "Plot f(x)=1/(x-1) on [0, 2]"
  const m = compileFunctionVisual(q)
  assert.ok(m.blocks[0].series[0].values.every(item => item === null || typeof item.expr === "string"))
  assert.equal(validateUi(m).doc.blocks[0].type, "chart")
  const restored = parsePartialUi(JSON.stringify(m)).doc.blocks[0]
  assert.equal(restored.origin, "computed")
  assert.equal(value(restored, 1), null)
  assert.match(uiFencesToText("Answer" + functionVisualSuffix(q, "Answer")), /y = 1\/\(x-1\)/u)
})
test("an open fence or a visual already present prevents duplicate or broken Markdown", () => {
  const q = "Plot f(x)=x*x"
  for (const answer of ["", "Already ```malik-ui", "Text\n```js\nlet a = 1", "Text\n~~~~\ncode\n~~~", "Text\n````\na\n```"]) {
    assert.equal(functionVisualSuffix(q, answer), "", answer)
  }
  assert.match(functionVisualSuffix(q, "Explanation\n```js\na\n```"), /\n```malik-ui\n\{/u)
})
