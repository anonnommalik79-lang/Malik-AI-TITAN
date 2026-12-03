// Offline acceptance for the shipped calculator, real prompt path, and Markdown admission.
import assert from "node:assert/strict"
import { test } from "node:test"
import { createRequire } from "node:module"
import { readFileSync, existsSync, statSync } from "node:fs"
import path from "node:path"

const require = createRequire(import.meta.url)
const ts = require("typescript")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const cache = new Map()
function load(file) {
  const absolute = path.resolve(file)
  if (cache.has(absolute)) return cache.get(absolute).exports
  const box = { exports: {} }
  cache.set(absolute, box)
  const code = ts.transpileModule(readFileSync(absolute, "utf8"), {
    fileName: absolute, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText
  new Function("require", "module", "exports", code)(name => {
    if (name.endsWith(".css")) return {}
    if (!name.startsWith("@/") && !name.startsWith(".")) return require(name)
    const base = name.startsWith("@/") ? path.resolve(name.slice(2)) : path.resolve(path.dirname(absolute), name)
    const target = [base, base + ".ts", base + ".tsx", path.join(base, "index.ts")].find(file => existsSync(file) && statSync(file).isFile())
    if (!target) throw Error(`Cannot resolve ${name} from ${absolute}`)
    return load(target)
  }, box, box.exports)
  return box.exports
}
const { calculatorInputs, computeCalculator, smallAnglePendulum } = load("lib/visual/calculators.ts")
const { scienceCurve } = load("lib/visual/science-charts.ts")
const { parseVisualBlock } = load("lib/visual/schema.ts")
const { detectVisualFence, sniffPendingVisual } = load("lib/visual/detect.ts")
const { isPendulumSimulationRequest, selectVisualKinds, visualEngineContract, visualContractFor } = load("lib/visual/intent.ts")
const { MalikMarkdown } = load("components/sovereign/MalikMarkdown.tsx")
const { buildMalikResponseSystemPrompt } = load("lib/ai/response-intelligence.ts")

const model = "simple-pendulum"
const inputs = { lengthM: 1, gravity: Math.PI ** 2, angleDegrees: 10 }
const block = { version: 2, type: "calculator", title: "Маятник: учебный расчёт", dataKind: "example", model,
  inputs: Object.fromEntries(Object.entries(inputs).map(([key, value]) => [key, { value }])) }
const prompt = "Сделай интерактивную симуляцию простого маятника"
const fence = `Ответ.\n\n\`\`\`malik-visual\n${JSON.stringify(block)}\n\`\`\``
const render = question => renderToStaticMarkup(React.createElement(MalikMarkdown, {
  text: fence,
  allowImages: false,
  referencePhotos: false,
  visualContext: { question, messageId: "pendulum-check" },
}))

test("analytic period, frequency and velocity, plus no period claimed for stationary mass", () => {
  const result = computeCalculator(model, inputs)
  assert.equal(result.headline.value, 2)
  assert.equal(result.outputs.find(output => output.key === "frequency").value, 0.5)
  assert.ok(Math.abs(result.outputs.find(output => output.key === "maxTipSpeed").value - Math.PI ** 2 / 18) < 1e-12)
  assert.equal(computeCalculator(model, { ...inputs, lengthM: 4 }).headline.value, 4)
  assert.equal(computeCalculator(model, { ...inputs, gravity: inputs.gravity * 4 }).headline.value, 1)
  assert.equal(computeCalculator(model, { ...inputs, angleDegrees: 15 }).headline.value, 2)
  const stationary = computeCalculator(model, { ...inputs, angleDegrees: 0 })
  assert.equal(stationary.headline.value, null)
  assert.equal(stationary.outputs[0].value, null)
  assert.equal(stationary.outputs[1].value, 0)
  assert.match(result.assumptions.join(" "), /0–15°/)
})

test("curve shares the formula, returns signed angles and time in seconds, keeps distinct labels", () => {
  const graph = scienceCurve(model, inputs)
  const values = graph.data.series[0].values
  assert.equal(graph.xLabel, "Время (с)")
  assert.equal(graph.yLabel, "Угол отклонения (°)")
  assert.equal(graph.unit, "°")
  assert.deepEqual([values[0], values[5], values[10], values[15], values[20]], [10, -10, 10, -10, 10])
  assert.equal(graph.data.labels[10], "2.000")
  assert.equal(scienceCurve(model, { ...inputs, lengthM: 4 }).data.labels[20], "8.000")
  assert.ok(scienceCurve(model, { ...inputs, angleDegrees: 0 }).data.series[0].values.every(value => value === 0))
  const fastest = scienceCurve(model, { ...inputs, lengthM: 0.01, gravity: 100 })
  assert.equal(fastest.data.labels.length, new Set(fastest.data.labels).size)
})

test("invalid or units-mislabelled input, physical limits and labels", () => {
  assert.equal(parseVisualBlock(JSON.stringify(block)).ok, true)
  const at = value => parseVisualBlock(JSON.stringify({ ...block, ...value })).ok
  for (const overrides of [{ angleDegrees: { value: 16 } }, { gravity: { value: 0 } }, { lengthM: { value: 0 } },
    { lengthM: { value: 2, min: 3, max: 5 } }, { angleDegrees: { value: 10, max: 30 } }, { angleDegrees: { value: 15, min: 15 } }]) {
    assert.equal(at({ inputs: overrides }), false)
  }
  assert.equal(at({ scenarios: [{ label: "Слишком много", values: { angleDegrees: 45 } }] }), false)
  assert.equal(smallAnglePendulum({ ...inputs, lengthM: -1 }), null)
  assert.equal(scienceCurve(model, { ...inputs, angleDegrees: 45 }), null)
  assert.equal(calculatorInputs(model, { lengthM: { value: 100, label: "Длина (мм)" } })[0].label, "Длина нити (м)")
  assert.equal(calculatorInputs(model, { lengthM: { value: 100 } })[0].max, 100)
})

test("only clear matching intent receives the specific model contract (RU/KK/EN)", () => {
  for (const request of [prompt, "Построй график колебаний маятника", "Show an interactive simple pendulum simulator", "Маятниктің тербеліс графигін көрсет"]) {
    assert.equal(isPendulumSimulationRequest(request), true, request)
    assert.deepEqual(selectVisualKinds(request), ["calculator"], request)
    assert.match(visualEngineContract(request), /model simple-pendulum/)
    assert.match(visualContractFor(["calculator"], request), /model simple-pendulum/)
  }
  for (const request of ["Что такое маятник?", "Расскажи про маятник Фуко", "Сделай симулятор двойного маятника",
    "Сделай симулятор маятника, только текст", "Напиши код симулятора маятника на Python",
    'Объясни фразу «интерактивный калькулятор маятника»', "Simulate a compound pendulum", "Hello",
    "Сделай калькулятор прибыли", "Объясни маятник; промоделируй ипотеку", "Не моделируй маятник", "Что такое симулятор маятника?", "Do not simulate a pendulum"]) {
    assert.equal(isPendulumSimulationRequest(request), false, request)
    assert.doesNotMatch(visualEngineContract(request), /simple-pendulum/, request)
  }
  assert.match(JSON.stringify(buildMalikResponseSystemPrompt({ prompt })), /model simple-pendulum/)
})

test("actual Markdown shows calculator and analytical curve for an admitted request only", () => {
  assert.equal(detectVisualFence(JSON.stringify(block)).model, model)
  assert.equal(sniffPendingVisual('{"type":"calculator","model":"simple-pendulum"').model, model)
  const forPendulum = render(prompt)
  assert.match(forPendulum, /mv-science-plot/)
  assert.match(forPendulum, /Период малых колебаний/)
  assert.match(forPendulum, /Начальный угол/)
  assert.match(forPendulum, /Не экспериментальные измерения/)
  const unrelated = render("Переведи слово apple")
  assert.doesNotMatch(unrelated, /mv-science-plot|Учебный расчёт|simple-pendulum/i)
  assert.match(unrelated, /Ответ/)
})
