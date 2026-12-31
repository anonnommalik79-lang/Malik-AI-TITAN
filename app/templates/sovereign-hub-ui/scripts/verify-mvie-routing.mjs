import assert from "node:assert/strict"
import test from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader({})
const { routeUiLayout, plainVisualReason, visualPhotosAllowed, buildGenerativeUiContract, wantsVisualAnswer } = load("lib/generative-ui/router.ts")
const { compileUserDataChart, userDataVisualSuffix } = load("lib/generative-ui/user-data-visual.ts")
const { validateUi } = load("lib/generative-ui/validate.ts")
const topics = ["фотосинтез", "Аврора-241", "Python API", "индекс 2026", "Kazakhstan", "Orion"]
for (const label of topics) {
  for (const [description, prompt, layout] of [
    ["RU no visuals", `Сравни модели для ${label}, только текст`, "plain"],
    ["EN no visuals", `Compare ${label} with the baseline, plain text`, "plain"],
    ["KK no visuals", `${label} туралы тек мәтін`, "plain"],
    ["RU translated commands", `Переведи: “нарисуй блок-схему ${label}”`, "plain"],
    ["EN translated commands", `Translate: “create a diagram of ${label}”`, "plain"],
    ["KK translated commands", `Мәтінді аудар: “${label} сызбасын жаса”`, "plain"],
    ["RU screenshot navigation", `Куда нажать в ${label}, чтобы открыть настройки?`, "plain"],
    ["EN screenshot navigation", `Where should I click in ${label} to open settings?`, "plain"],
    ["KK screenshot navigation", `${label} ішінде қай жерді басу керек?`, "plain"],
    ["RU sourced diagram", `Привет, сделай блок-схему для ${label}`, "diagram"],
    ["EN sourced diagram", `Hello, draw a flowchart of ${label}`, "diagram"],
    ["KK sourced diagram", `${label} сызбасын жаса`, "diagram"],
  ]) {
    test(`${description}: ${label}`, () => {
      assert.equal(routeUiLayout(prompt).layout, layout)
      assert.equal(Boolean(buildGenerativeUiContract(prompt)), layout !== "plain")
      assert.equal(wantsVisualAnswer(prompt), layout !== "plain")
      if (layout === "plain") assert.equal(visualPhotosAllowed(prompt, false), false)
    })
  }
}

const dataVariants = [
  ["RU bar RUB-free", "Построй столбчатый график", "bar", ""],
  ["RU line tenge", "Построй линейный график", "line", "₸"],
  ["EN chart kilograms", "Create a chart", "bar", "kg"],
  ["EN line dollars", "Show a line chart", "line", "$"],
  ["EN pie percent", "Create a pie chart", "pie", "%"],
  ["KK graph tenge", "Диаграмма жаса", "bar", "KZT"],
]
const rows = [
  ["January", "February", 5, 10], ["Alpha", "Beta", 12.5, 8.25],
  ["January 2024", "February 2024", 0, 100], ["2021", "2022", 2, 7],
  ["Сұраныс", "Ұсыныс", 10.5, 22.75], ["Астана", "Алматы", 450, 123],
  ["Сектор A", "Сектор B", 7, 9],
]
for (const [description, directive, kind, unit] of dataVariants) for (const [a, b, x, y] of rows) {
  const suffixUnit = unit ? " " + unit : ""
  const left = `${a}: ${x}${suffixUnit}`, right = `${b}: ${y}${suffixUnit}`
  const input = `${directive}\n${left}\n${right}`
  test(`${description}: exact data ${a} and ${b}`, () => {
    const doc = compileUserDataChart(input)
    assert.ok(doc)
    // Category percentages that do not describe one whole must not be renormalized.
    const rawPercentComparison = kind === "pie" && unit === "%" && x + y !== 100
    assert.equal(doc.blocks[0].kind, rawPercentComparison ? "bar" : kind)
    if (rawPercentComparison) assert.match(doc.blocks[0].note, /100%/u)
    assert.deepEqual(doc.blocks[0].labels, [a, b])
    assert.deepEqual(doc.blocks[0].series[0].values, [x, y])
    assert.equal(validateUi(doc, { userText: input }).doc.blocks[0].origin, "user")
    const streamed = userDataVisualSuffix(input, "Answer")
    assert.match(streamed, /```malik-ui/u)
    assert.deepEqual(JSON.parse(streamed.split("\n")[3]), doc)
  })
  test(`${description}: duplicate label ${a}`, () => {
    assert.equal(compileUserDataChart(`${directive}\n${left}\n${a}: ${y}${suffixUnit}`), null)
  })
  test(`${description}: damaged data ${b}`, () => {
    assert.equal(compileUserDataChart(`${directive}\n${left}\n${b}: approximately ${y}${suffixUnit}`), null)
  })
}

for (const [i, [prompt, note]] of [
  ["Построй график\nA: 10 ₸\nB: 20 $", "mixed currencies"],
  ["Создай диаграмму\nA: 0\nB: 0", "zero quantities are not pie shares"],
  ["Create a line chart\n2024: 5\n2025: unknown", "missing value"],
  ["Draw a scatter plot\nA: 1\nB: 3", "unsupported axis syntax"],
  ["Нарисуй круговую диаграмму\nA: -2\nB: 3", "negative share"],
].entries()) {
  test(`chart refusal: ${note}`, () => assert.equal(compileUserDataChart(i === 1 ? prompt.replace("диаграмму", "круговую диаграмму") : prompt), null))
}
test("text constraints and separate photo constraints", () => {
  const prompt = "Построй график, без фото\nЯнварь: 120 ₸\nФевраль: 140 ₸"
  assert.equal(plainVisualReason(prompt), undefined)
  assert.equal(visualPhotosAllowed(prompt), false)
  assert.equal(visualPhotosAllowed("Show photos of Burj Khalifa", true), false)
  assert.equal(visualPhotosAllowed("Show photos of Burj Khalifa"), true)
  assert.ok(compileUserDataChart(prompt))
  assert.match(buildGenerativeUiContract(prompt), /excludes reference photography/)
})
test("no second composition or recovery inside unfinished code", () => {
  const input = "Show a line chart\nA: 10\nB: 20"
  assert.equal(userDataVisualSuffix(input, "Answer\n```ts\nconst x"), "")
  assert.equal(userDataVisualSuffix(input, "Answer\n```malik-ui\n{}\n```"), "")
  assert.equal(userDataVisualSuffix(input, ""), "")
})

test("actual Flash chat path streams and persists the same locally compiled composition", async () => {
  let saved, workerQuestion, workerCalls = 0
  const env = workTestLoader({
    "./malik-flash-history": {
      flashTurnInput: () => ({ chatId: "fixture", userMessageId: "q", assistantMessageId: "a" }),
      loadFlashHistory: async () => ({ messages: [], mediaCount: 0 }),
      enforceFlashMediaLimit() {},
      saveFlashTurn: async (_id, _turn, result) => { saved = result },
    },
    "./daily-text-token-quota": { estimateGeneratedTokens: text => text.length },
    "./malik-flash-image-worker": { validateFlashImage: () => { throw new Error("No upload expected") } },
    "./malik-flash-assets": { isFlashAssetId: () => false },
    "./malik-flash-browser-bridge": {
      FlashBrowserError: Error, requireMalikFlashBrowser() {},
      runMalikFlashBrowser: async input => {
        workerCalls += 1
        workerQuestion = input.question
        input.onText?.("Answer")
        return { content: "Answer", sources: [], provider: "test-fixture", model: "Flash" }
      },
    },
  })
  const { runFlashChat } = env("lib/server/malik-flash-chat.ts")
  const question = "Построй график\nАстана: 10 ₸\nАлматы: 20 ₸"
  const chunks = []
  const result = await runFlashChat({ question, body: {}, account: { authenticated: true, userId: "test-owner" }, onText: text => chunks.push(text) })
  assert.equal(workerCalls, 1)
  assert.equal(workerQuestion, question)
  assert.equal(chunks.join(""), result.content)
  assert.equal(saved.answer, result.content)
  assert.match(result.content, /"origin":"user"/u)
  const short = await runFlashChat({ question, body: {}, account: { authenticated: true, userId: "test-owner" }, maxOutputTokens: 6 })
  assert.equal(short.content, "Answer", "The optional composition cannot displace the main reply")
  assert.equal(saved.answer, short.content)
  const partialShares = await runFlashChat({ question: "Построй круговую диаграмму\nA: 20%\nB: 30%", body: {}, account: { authenticated: true, userId: "test-owner" } })
  assert.match(partialShares.content, /"kind":"bar"/u)
  assert.match(partialShares.content, /"values":\[20,30\]/u)
  assert.match(partialShares.content, /Сумма процентов не равна 100%/u)
  assert.equal(saved.answer, partialShares.content, "the repaired comparison is persisted, not the misleading input")
  const plotQuestion = "Plot y=1/x on [-2, 2]"
  const plotted = await runFlashChat({ question: plotQuestion, body: {}, account: { authenticated: true, userId: "test-owner" } })
  assert.equal(workerQuestion, plotQuestion)
  assert.match(plotted.content, /"origin":"computed"/u)
  assert.match(plotted.content, /null/u)
  assert.equal(saved.answer, plotted.content)
  const sliderQuestion = "Plot y = a*x^2 on [-2, 2]\nSlider a: 2 [0, 4] step 0.5"
  const slider = await runFlashChat({ question: sliderQuestion, body: {}, account: { authenticated: true, userId: "test-owner" } })
  assert.equal(workerQuestion, sliderQuestion)
  assert.match(slider.content, /"kind":"slider"/u)
  assert.match(slider.content, /"origin":"computed"/u)
  assert.equal(saved.answer, slider.content)
  const declined = await runFlashChat({ question: "Do not create a chart:\nAlpha: 1\nBeta: 2", body: {}, account: { authenticated: true, userId: "test-owner" } })
  assert.equal(declined.content, "Answer", "explicit opt-out must not gain a local chart during Flash completion")
  assert.equal(saved.answer, declined.content)
  const pendulum = await runFlashChat({ question: "Покажи симулятор простого маятника", body: {}, account: { authenticated: true, userId: "test-owner" } })
  assert.match(pendulum.content, /"model":"simple-pendulum"/u)
  assert.match(pendulum.content, /"dataKind":"example"/u)
  assert.equal(saved.answer, pendulum.content)
  const noOverride = await runFlashChat({ question: "Покажи симулятор простого маятника длиной два метра", body: {}, account: { authenticated: true, userId: "test-owner" } })
  assert.equal(noOverride.content, "Answer")
  assert.equal(workerCalls, 8, "Each original Flash turn uses only its single provider response")
})

test("real native MAX router returns one computed plot after ordinary provider prose", async () => {
  let modelCalls = 0
  const env = workTestLoader({
    "@/lib/server/context-fusion": { requestedFusionConnectors: () => [], collectMalikConnectedContext: async () => { throw new Error("Unexpected connector") } },
    "@/lib/server/science-context": { collectMalikScienceContext: async () => { throw new Error("Unexpected science network call") } },
    "@/lib/server/malik-model-router": {
      runStrictMalikModel: async (input) => {
        modelCalls += 1
        return { content: "У функции две ветви.", provider: "test-fixture", model: "MAX", selectedModelId: input.modelId, latencyMs: 0 }
      },
    },
  })
  const { malikGodAnswer } = env("lib/malik-god-router.ts")
  const question = "Построй график y=1/x на [-2; 2]"
  const result = await malikGodAnswer({ question, research: false }, { modelId: "malik-max" })
  assert.match(result.content, /^У функции две ветви/u)
  assert.match(result.content, /"origin":"computed"/u)
  assert.equal((result.content.match(/```malik-ui/g) || []).length, 1)
  assert.equal(result.selectedModelId, "malik-max")
  assert.equal(modelCalls, 1)
  const parameterQuestion = "Построй график y = a*x^2 на [-2; 2]\nПолзунок a: 2 [0; 4] шаг 0.5"
  const parameterResult = await malikGodAnswer({ question: parameterQuestion, research: false }, { modelId: "malik-max" })
  assert.match(parameterResult.content, /"kind":"slider"/u)
  assert.equal((parameterResult.content.match(/```malik-ui/g) || []).length, 1)
  assert.equal(modelCalls, 2)
})

test("explicit chart veto blocks the deterministic chart and model chart while keeping other requested output", () => {
  const { chartDeclinedByUser } = load("lib/generative-ui/presentation-policy.ts")
  const headings = [
    "Do not create a chart", "Please don't show me a chart", "Не создавай график",
    "Не показывай диаграмму", "Диаграмма жасама",
  ]
  for (const heading of headings) {
    const input = heading + ":\nAlpha: 1\nBeta: 2"
    assert.equal(chartDeclinedByUser(input), true, heading)
    assert.equal(compileUserDataChart(input), null, heading)
    const checked = validateUi({ v: 1, blocks:[{type:"chart",labels:["Alpha","Beta"],series:[{name:"Count",values:[1,2]}],origin:"user"}, {type:"metric",label:"Count",value:3}] },{userText:input})
    assert.deepEqual(checked.doc.blocks.map(block => block.type), ["metric"], heading)
  }
  assert.equal(chartDeclinedByUser('Explain the sentence "Do not create a chart"'), false)
  assert.equal(chartDeclinedByUser("> Do not create a chart\nCreate a chart"), false)
  assert.equal(chartDeclinedByUser("Don't create a pie chart; show a line chart"), false)
  assert.ok(compileUserDataChart("Create a chart, no photos:\nAlpha: 1\nBeta: 2"))
})

test("screenshot navigation overrides generic visual suggestions without fetching photos", () => {
  for (const prompt of ["Куда здесь жать? Покажи на фото", "Which button should I tap? Show a photo", "Қай түймені басамын? Суретін көрсет"]) {
    assert.equal(routeUiLayout(prompt, ["overview", "complex"]).layout, "plain")
    assert.equal(wantsVisualAnswer(prompt, ["overview", "complex"]), false)
    assert.equal(visualPhotosAllowed(prompt), false)
  }
  assert.equal(visualPhotosAllowed('Show photos of an exhibit titled “Where should I click?”'), true)
})
