import test from "node:test"
import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader()
const { compileFunctionVisual, functionVisualSuffix } = load("lib/generative-ui/function-visual.ts")
const { validateUi } = load("lib/generative-ui/validate.ts")
const { uiFencesToText } = load("lib/generative-ui/fallback.ts")
const { parsePartialUi } = load("lib/generative-ui/partial.ts")
const { evaluate } = load("lib/generative-ui/expr.ts")
const block = question => compileFunctionVisual(question)?.blocks.find(item => item.type === "chart")
const value = (chart, x, scope = {}) => {
  const node = chart.series[0].values[chart.labels.indexOf(String(x))]
  return node === null ? null : node && evaluate(node.expr, scope)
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
test("periodic plots never alias fast oscillations onto a flat line", () => {
  const highRate = "Plot y = sin(40*pi()*x) on [0,1]"
  assert.equal(evaluate("sin(40*pi()*x)", { x: 1/80 }), 1, "there is a peak between two sparse samples")
  assert.equal(compileFunctionVisual(highRate), null)
  assert.match(functionVisualSuffix(highRate, "Answer."), /narrower x interval/u)
  assert.doesNotMatch(functionVisualSuffix(highRate, "Answer."), /malik-ui/u)
  assert.equal(compileFunctionVisual("Plot y = sin(x*x) on [0,10]"), null, "unproved varying frequency is not drawn")
  assert.equal(compileFunctionVisual("Plot y = sin(2*x)^4 on [-10,10]"), null, "powers can introduce faster harmonics")
  const narrower = block("Plot y = sin(40*pi()*x) on [0,0.1]")
  const peak = Math.max(...narrower.series[0].values.map(item => Math.abs(evaluate(item.expr, {}))))
  assert.ok(peak >= 0.99)
})
test("moderate periodic curves use a denser bounded grid instead of clipping it", () => {
  const plot = block("Plot y = sin(2.3*x) on [-10,10]")
  assert.equal(plot.labels.length, 45)
  assert.equal(plot.labels[0], "-10")
  assert.equal(plot.labels.at(-1), "10")
  assert.ok(2.3 * (+plot.labels[1] - +plot.labels[0]) <= Math.PI / 3)
  assert.equal(block("Plot y=x*x").labels.length, 41)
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

test("explicit slider preserves initial value, bounds, grid and locally recalculates the same chart", () => {
  const doc = compileFunctionVisual("Построй график y=a*x^2 на [-4; 4]\nПолзунок a: 2 [0; 4] шаг 0.5")
  const plot = doc.blocks.find(item => item.type === "chart")
  assert.equal(doc.blocks[0].type, "control", "declare control before streaming the chart")
  assert.deepEqual(doc.state, { a: 2 })
  assert.deepEqual(doc.blocks[0], {
    type: "control", id: "explicit-function-parameter", bind: "a", kind: "slider",
    label: "Параметр a", min: 0, max: 4, step: 0.5
  })
  assert.equal(value(plot, 2, doc.state), 8)
  assert.equal(value(plot, 2, { a: 3.5 }), 14)
  assert.equal(value(plot, 2, { a: 200 }), 16, "stored numeric state cannot evaluate past the supplied range")
  assert.equal(value(plot, 2, { a: -200 }), 0)
  assert.equal(plot.series[0].values.length, 41)
  assert.ok(plot.series[0].values.every(item => item === null || typeof item.expr === "string"))
})
test("English and Kazakh slider declarations and decimal comma are supported", () => {
  const english = compileFunctionVisual("Plot y=2a*x+b on [-2,2]\nSlider a: 2 [0,4] step 0.5")
  assert.equal(english, null, "a second unbound parameter is never guessed")
  const single = compileFunctionVisual("Plot y=2a*x on [-2,2]\nSlider a: 2 [0,4] step 0.5")
  assert.equal(single.blocks[0].label, "Parameter a")
  assert.equal(value(single.blocks[1], 2, { a: 2.5 }), 10)
  const kk = compileFunctionVisual("График сал: y=a*x аралықта [-2; 2]\nЖүгірткі a: 2,5 [0; 4] қадам 0,5")
  assert.equal(value(kk.blocks[1], 2, kk.state), 5)
})
test("fixed rational poles stay gaps with slider changes; moving poles and root boundaries are refused", () => {
  const q = "Plot f(x)=a/(x-0.03) on [-2,2]\nSlider a: 1 [0,2] step 0.5"
  const doc = compileFunctionVisual(q)
  const plot = doc.blocks.find(item => item.type === "chart")
  gapAt(plot, 0.03)
  assert.ok(Math.abs(value(plot, 1, { a: 2 }) - 2 / 0.97) < 1e-12)
  for (const expression of ["1/(x-a)", "1/a", "x^a", "sqrt(x-a)", "log(a*x)", "pow(x,a)"]) {
    assert.equal(compileFunctionVisual(`Plot y=${expression}\nSlider a: 1 [0,2] step 0.5`), null, expression)
  }
})
test("partial UI sees the slider first; restored full document retains its scope and one chart", () => {
  const q = "Plot y=a*x on [-2,2]\nSlider a: 1 [0,2] step 0.5"
  const suffix = functionVisualSuffix(q, "Here is the graph.")
  const raw = suffix.split("\n").slice(3, -1).join("\n")
  const divider = raw.indexOf(',{"id":"explicit-function-plot"')
  assert.ok(divider > 0)
  const interim = parsePartialUi(raw.slice(0, divider))
  assert.equal(interim.doc.blocks.length, 1)
  assert.equal(interim.doc.blocks[0].kind, "slider")
  assert.equal(interim.doc.state.a, 1)
  const complete = parsePartialUi(raw).doc
  assert.deepEqual(complete.blocks.map(item => item.type), ["control", "chart"])
  assert.equal(value(complete.blocks[1], 2, { a: 2 }), 4)
  assert.equal(functionVisualSuffix(q, "Here is the graph." + suffix), "")
})
test("uncertain or unbounded slider information never becomes a guessed control", () => {
  for (const question of [
    "Plot y=a*x",
    "Plot y=x^2\nSlider a: 1 [0,2] step 0.5",
    "Plot y=a*x\nSlider a: 1 [0,2]",
    "Plot y=a*x\nSlider a: 1 [0,2] step -0.5",
    "Plot y=a*x\nSlider a: 1.1 [0,2] step 0.5",
    "Plot y=a*x\nSlider a: 1 [0,2] step 0.01",
    "Plot y=a*x\nSlider a: 5 [0,2] step 0.5",
    "Plot y=a*x\nSlider a: 1 [0,2] step 0.6",
    "Plot y=a*x\nSlider a: 1 [0,2] step 0.5\nSlider b: 1 [0,2] step 0.5",
    "Plot y=a^12+x\nSlider a: 1 [0,100] step 5",
    "Slider a: 1 [0,2] step 0.5\nPlot y=x^2",
    "Не рисуй график y=a*x\nПолзунок a: 1 [0;2] шаг 0.5",
  ]) assert.equal(compileFunctionVisual(question), null, question)
})

test("base-ten logarithm keeps its function name and domain in the final answer", () => {
  const q = "Построй график y=log10(x) на [0; 10]"
  const plot = block(q)
  assert.ok(plot, "log10 must not become log10 * (x)")
  assert.deepEqual([0, 1, 10].map(x => value(plot, x)), [null, 0, 1])
  assert.equal(plot.title, "y = log10(x)")
  assert.match(functionVisualSuffix(q, "Десятичный логарифм."), /```malik-ui/u)
  assert.equal(value(block("Plot y=2log10(x) on [0,10]"), 10), 2)
})
test("unambiguous products retain complete tokens, including exponents and parameter names", () => {
  for (const [formula, expected] of [["2 (x+1)", 6], ["x(x+1)", 6], ["(x+1)(x-1)", 3], ["(x+1)x", 6], ["1e2(x+1)", 300]]) {
    const plot = block(`Plot y=${formula} on [0,4]`)
    assert.ok(plot, formula)
    assert.equal(value(plot, 2), expected, formula)
  }
  const doc = compileFunctionVisual("Plot y=a(x+1) on [0,4]\nSlider a: 2 [0,4] step 1")
  assert.equal(value(doc.blocks[1], 2, { a: 3 }), 9)
  for (const formula of ["log20(x)", "foo10(x)", "xylophone(x)", "2 3x", "sinx", "2.1.2(x)"]) {
    assert.equal(block(`Plot y=${formula}`), undefined, `never guess an unknown identifier or broken number: ${formula}`)
  }
})
