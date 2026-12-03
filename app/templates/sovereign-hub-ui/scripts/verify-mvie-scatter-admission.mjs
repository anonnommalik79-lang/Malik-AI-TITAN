import assert from "node:assert/strict"
import test from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"
const load = workTestLoader()
const { isScatterVisualRequest, selectVisualKinds, visualEngineContract } = load("lib/visual/intent.ts")
const { buildMalikResponseSystemPrompt } = load("lib/ai/response-intelligence.ts")
const { validateUi } = load("lib/generative-ui/validate.ts")

test("direct multilingual scatter requests keep the exact paired-observation contract", () => {
  for (const question of ["Построй диаграмму рассеяния по этому источнику", "Show a scatter plot of volume versus mass", "Нүктелік диаграмманы көрсет"]) {
    assert.equal(isScatterVisualRequest(question), true)
    assert.deepEqual(selectVisualKinds(question), ["chart"])
    assert.match(visualEngineContract(question), /one read cited source/u)
    const contract = buildMalikResponseSystemPrompt({ prompt: question, usedWeb: true })
    assert.match(contract, /PAIRED SCATTER/u)
    assert.doesNotMatch(contract, /MALIK GENERATIVE UI \(/u)
  }
  for (const question of ["Объясни, что такое диаграмма рассеяния", "Покажи диаграмму рассеяния, только текст", "Write Python to show a scatter plot"]) {
    assert.equal(isScatterVisualRequest(question), false)
  }
})

test("a sourced composition cannot use a categorical chart to bypass paired evidence", () => {
  const sources = [{ url: "https://example.test/observations", readAt: "2026-12-03", snippet: "1: 9; 2: 10" }]
  const chart = { type: "chart", kind: "scatter", labels: ["1", "2"], series: [{ name: "Y", values: [9, 10] }], origin: "sources" }
  assert.equal(validateUi({ v: 1, blocks: [chart] }, { sources }).doc.blocks[0].type, "callout")
  assert.equal(validateUi({ v: 1, blocks: [{ ...chart, kind: "line" }] }, { sources }).doc.blocks[0].type, "chart")
})
