// Real Markdown entry point. Install esbuild and Playwright into MALIK_BROWSER_QA_DEPS
// when not present in the project; set CHROMIUM_PATH for an existing Chromium.
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { mkdir } from "node:fs/promises"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { workTestLoader } from "./work-test-loader.mjs"

const require = createRequire(import.meta.url)
const app = resolve(import.meta.dirname, "..")
const qaModules = process.env.MALIK_BROWSER_QA_DEPS ? resolve(process.env.MALIK_BROWSER_QA_DEPS, "node_modules") : undefined
const dependency = name => require(qaModules ? require.resolve(name, { paths: [qaModules, app] }) : name)
const { build } = dependency("esbuild")
const { chromium } = dependency("playwright")
const items = ["Проверить исходные данные", "Собрать прототип", "Проверить на телефоне", "Сверить результат"]
const controls = items.map((label, index) => ({ type: "control", kind: "toggle", bind: `t${index}`, label }))
const card = { type: "card", title: "План разработки", items: controls }
const raw = doc => "```malik-ui\n" + JSON.stringify(doc) + "\n```"
const state = Object.fromEntries(controls.map(item => [item.bind, false]))
const typed = raw({ v: 1, blocks: [card, { type: "text", text: { expr: 't0 ? "Данные готовы" : "Данные не проверены"' } }], state })
const simulation = raw({ v: 1, blocks: [card], state })
const repeated = raw({ v: 1, blocks: [{ ...card, items: [controls[0], { ...controls[0], label: "Дублирующий переключатель" }] }], state })

const bundle = await build({
  stdin: {
    resolveDir: app, loader: "tsx", contents: `
      import React from "react"
      import { createRoot } from "react-dom/client"
      import { MalikMarkdown } from "./components/sovereign/MalikMarkdown"
      const root = createRoot(document.getElementById("root"))
      window.qaRender = entries => root.render(entries.map(([text, question, messageId], index) =>
        <article key={index} data-turn={index}>
          <MalikMarkdown text={text} allowImages={false} referencePhotos={false} visualContext={{ question, messageId }} />
        </article>))
    `,
  },
  bundle: true, write: false, outfile: "fixture.js", jsx: "automatic", jsxDev: false,
  define: { "process.env.NODE_ENV": '"production"' }, ...(qaModules ? { nodePaths: [qaModules] } : {}),
})
const js = bundle.outputFiles.find(file => file.path.endsWith(".js")).text
const css = bundle.outputFiles.find(file => file.path.endsWith(".css"))?.text || ""
const server = createServer((req, res) => {
  if (req.url === "/fixture.js") { res.setHeader("Content-Type", "application/javascript"); return res.end(js) }
  if (req.url === "/fixture.css") { res.setHeader("Content-Type", "text/css"); return res.end(css) }
  res.setHeader("Content-Type", "text/html; charset=utf-8")
  res.end('<!doctype html><html lang="ru"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><body style="margin:0;background:#000;font-family:system-ui,sans-serif"><main id="root" style="max-width:760px;padding:12px;margin:auto"></main><script src="/fixture.js"></script>')
})
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
let browser
try {
  browser = await chromium.launch({
    headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  })
  const page = await browser.newPage({ viewport: { width: 320, height: 720 }, permissions: ["clipboard-read", "clipboard-write"] })
  const browserErrors = []
  page.on("pageerror", error => browserErrors.push(error.message))
  const url = `http://127.0.0.1:${server.address().port}/`
  const question = "Сделай интерактивный чек-лист разработки на неделю"
  const turn = index => page.locator(`[data-turn="${index}"]`)
  const render = async entries => {
    await page.evaluate(data => window.qaRender(data), entries)
    await turn(0).waitFor()
  }
  await page.goto(url)
  await render([[typed, question, "msg-a"], [typed, question, "msg-b"], [simulation, "Сделай интерактивный калькулятор", "msg-c"], [repeated, question, "msg-d"]])
  const check = turn(0).getByRole("checkbox", { name: items[0] })
  const progress = turn(0).getByRole("progressbar")
  await check.waitFor()
  assert.equal(await progress.getAttribute("aria-valuenow"), "0")
  await check.focus()
  await page.keyboard.press("Space")
  assert.equal(await check.isChecked(), true)
  await turn(0).getByText("Данные готовы", { exact: true }).waitFor()
  assert.equal(await progress.getAttribute("aria-valuenow"), "1")
  assert.equal(await turn(1).getByRole("checkbox", { name: items[0] }).isChecked(), false)
  assert.equal(await turn(2).getByRole("switch").count(), 4)
  assert.equal(await turn(3).getByRole("switch").count(), 2)
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), ["malik-visual-v1:ui:msg-a:b0"])
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("Проверить")), false)

  await page.reload()
  await render([[typed, question, "msg-a"], [typed, question, "msg-b"]])
  await turn(0).getByText("Данные готовы", { exact: true }).waitFor()
  assert.equal(await check.isChecked(), true)
  assert.equal(await progress.getAttribute("aria-valuenow"), "1")
  assert.equal(await turn(1).getByRole("checkbox", { name: items[0] }).isChecked(), false)
  await turn(0).getByText(items[1], { exact: true }).click()
  assert.equal(await progress.getAttribute("aria-valuenow"), "2")
  for (const width of [320, 375, 390, 430, 768, 1440]) {
    await page.setViewportSize({ width, height: 820 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `page exceeds ${width}px`)
    const row = turn(0).getByText(items[0], { exact: true }).locator("xpath=ancestor::label")
    assert.ok((await row.boundingBox()).height >= 44, `target is too small at ${width}px`)
  }
  if (process.env.MVIE_CHECKLIST_QA_OUTPUT) {
    await mkdir(process.env.MVIE_CHECKLIST_QA_OUTPUT, { recursive: true })
    await page.setViewportSize({ width: 390, height: 820 })
    await turn(0).screenshot({ path: resolve(process.env.MVIE_CHECKLIST_QA_OUTPUT, "mvie-checklist-mobile.png") })
  }
  await turn(0).getByRole("button", { name: "Копировать чек-лист" }).click()
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  assert.ok(copied.includes(`- [x] ${items[0]}`) && copied.includes(`- [x] ${items[1]}`) && copied.includes(`- [ ] ${items[2]}`))
  const live = turn(0).getByRole("status")
  await turn(0).getByRole("button", { name: "Скопировано" }).waitFor()
  assert.equal(await live.textContent(), "Скопировано")
  assert.equal(await live.evaluate(node => getComputedStyle(node).clipPath), "inset(50%)")
  await render([[typed, question], [typed, question]])
  assert.equal(await check.isChecked(), false)
  await check.focus()
  await page.keyboard.press("Space")
  assert.equal(await check.isChecked(), true)
  assert.equal(await turn(1).getByRole("checkbox", { name: items[0] }).isChecked(), false)
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), ["malik-visual-v1:ui:msg-a:b0"])
  const { functionVisualSuffix } = workTestLoader()("lib/generative-ui/function-visual.ts")
  const plotQuestion = "Построй график y=1/x на [-2; 2]"
  const explanation = "Функция определена при x ≠ 0."
  await render([[explanation + functionVisualSuffix(plotQuestion, explanation), plotQuestion, "plot-turn"]])
  const chart = turn(0).locator("figure.mgu-chart")
  await chart.waitFor()
  const curve = chart.locator("path.recharts-line-curve")
  await curve.waitFor()
  assert.equal((await curve.getAttribute("d")).match(/M/g).length, 2, "The rendered line must not cross the pole")
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 820 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `graph exceeds ${width}px`)
  }
  if (process.env.MVIE_CHECKLIST_QA_OUTPUT) {
    await page.setViewportSize({ width: 390, height: 820 })
    await page.mouse.move(0, 0)
    await page.waitForTimeout(1700) // Capture the finished Recharts entrance animation, not a clipped frame.
    await chart.screenshot({ path: resolve(process.env.MVIE_CHECKLIST_QA_OUTPUT, "mvie-function-real-gap.png") })
  }
  console.log("PASS real chat Markdown → computed 1/x graph; DOM path has two branches and a gap across zero")
  const logQuestion = "Построй график y=log10(x) на [0; 10]"
  await render([["Десятичный логарифм." + functionVisualSuffix(logQuestion, "Десятичный логарифм."), logQuestion, "log10-turn"]])
  const logChart = turn(0).getByRole("figure", { name: /y = log10\(x\)/ })
  await logChart.waitFor()
  const label = await logChart.getAttribute("aria-label")
  assert.match(label, /(?:^|; )1 — 0;/)
  assert.match(label, /(?:^|; )10 — 1$/)
  assert.match(label, /: 0 — —;/)
  await logChart.locator("path.recharts-line-curve").waitFor()
  console.log("PASS real chat Markdown → log10(x) has a curve with log10(1)=0 and log10(10)=1")
  const d1 = { type: "text", id: "position:text:1", text: "Первый блок" }
  const d2 = { type: "text", id: "position:text:1", text: "Второй блок" }
  const duplicate = raw({ v: 1, blocks: [d1, d2] })
  await render([[duplicate, "Визуальное объяснение", "duplicate-turn"]])
  await turn(0).getByText("Второй блок", { exact: true }).waitFor()
  assert.equal(await turn(0).getByText("Первый блок", { exact: true }).count(), 1)
  const replacements = raw({ v: 1, blocks: [d1, { ...d2, text: "Уточнённый второй блок" }] })
  await render([[replacements, "Визуальное объяснение", "duplicate-turn"]])
  await turn(0).getByText("Уточнённый второй блок", { exact: true }).waitFor()
  assert.equal(await turn(0).getByText("Второй блок", { exact: true }).count(), 0)
  assert.equal(await turn(0).getByText("Первый блок", { exact: true }).count(), 1)
  console.log("PASS repeated model IDs cannot alias adjacent rendered blocks")
  const controlQuestion = "Сделай интерактивный калькулятор"
  const scopeDemo = raw({ v: 1, state: { a: 2, scale: 10 }, blocks: [
    { type: "control", kind: "slider", bind: "a", label: "Коэффициент", min: 0, max: 4, step: 1 },
    { type: "metric", label: "Итог", value: { expr: "a * scale" } },
  ] })
  await page.evaluate(() => localStorage.setItem("malik-visual-v1:ui:scope-turn:b0", JSON.stringify({ state: { a: 999, scale: 0 } })))
  await page.reload()
  await render([[scopeDemo, controlQuestion, "scope-turn"]])
  const coefficient = turn(0).getByRole("slider", { name: "Коэффициент" })
  await coefficient.waitFor()
  assert.equal(await coefficient.inputValue(), "2")
  await turn(0).locator(".mgu-metric").getByText("20", { exact: true }).waitFor()
  await coefficient.focus()
  await page.keyboard.press("ArrowRight")
  await turn(0).locator(".mgu-metric").getByText("30", { exact: true }).waitFor()
  await page.reload()
  await render([[scopeDemo, controlQuestion, "scope-turn"]])
  await turn(0).locator(".mgu-metric").getByText("30", { exact: true }).waitFor()
  assert.equal(await coefficient.inputValue(), "3")
  console.log("PASS stale/out-of-range state cannot alter a simulation; allowed coefficient updates and reloads")
  const parameterRequest = "Построй график y = a*x^2 на [-2; 2]\nПолзунок a: 2 [0; 4] шаг 0.5"
  const parameterAnswer = "Коэффициент a меняет крутизну параболы."
  const parameterText = parameterAnswer + functionVisualSuffix(parameterRequest, parameterAnswer)
  await render([[parameterText, parameterRequest, "plot-with-slider"]])
  const localParameter = turn(0).getByRole("slider", { name: "Параметр a" })
  const localPlot = turn(0).locator("figure.mgu-chart")
  await localParameter.waitFor()
  assert.equal(await localParameter.inputValue(), "2")
  assert.match(await localPlot.getAttribute("aria-label"), /(?:^|; )2 — 8$/)
  await localParameter.focus()
  await page.keyboard.press("ArrowRight")
  await page.waitForFunction(() => /(?:^|; )2 — 10$/.test(document.querySelector("figure.mgu-chart")?.getAttribute("aria-label") || ""))
  assert.equal(await localParameter.inputValue(), "2.5")
  await page.reload()
  await render([[parameterText, parameterRequest, "plot-with-slider"]])
  await page.waitForFunction(() => /(?:^|; )2 — 10$/.test(document.querySelector("figure.mgu-chart")?.getAttribute("aria-label") || ""))
  assert.equal(await localParameter.inputValue(), "2.5")
  if (process.env.MVIE_CHECKLIST_QA_OUTPUT) {
    await page.setViewportSize({ width: 390, height: 820 })
    await page.mouse.move(0, 0)
    await page.waitForTimeout(1700)
    await turn(0).screenshot({ path: resolve(process.env.MVIE_CHECKLIST_QA_OUTPUT, "mvie-interactive-coefficient.png") })
  }
  console.log("PASS real coefficient slider changes a computed graph and persists after reload")
  const { coordinateMapAnswer } = workTestLoader()("lib/generative-ui/coordinate-map-visual.ts")
  const mapQuestion = "Построй карту по координатам:\nТочка А: 43.2389, 76.8897\nТочка Б: 51.1694, 71.4491\nТочка В: 42.3170, 69.5900"
  await render([[coordinateMapAnswer(mapQuestion), mapQuestion, "coordinate-map-turn"]])
  const map = turn(0).locator("figure.mgu-coordinate-map")
  await map.waitFor()
  assert.equal(await map.locator("[data-coordinate-marker]").count(), 3)
  assert.match(await map.getByRole("list", { name: "Точки на карте" }).textContent(), /43.2389, 76.8897/)
  const point = map.getByRole("button", { name: /Точка А/ })
  await point.click()
  assert.equal(await point.getAttribute("aria-pressed"), "true")
  assert.equal(await map.locator("[data-coordinate-marker='1']").evaluate(node => node.classList.contains("is-active")), true)
  await map.getByRole("button", { name: "Увеличить карту" }).click()
  await map.getByText("2×", { exact: true }).waitFor()
  await map.getByRole("button", { name: "Показать все точки" }).click()
  assert.equal(await map.locator("[data-coordinate-marker]").count(), 3)
  for (const width of [320, 375, 390, 430, 768, 1440]) {
    await page.setViewportSize({ width, height: 820 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `map exceeds ${width}px`)
  }
  if (process.env.MVIE_CHECKLIST_QA_OUTPUT) {
    await page.setViewportSize({ width: 390, height: 820 })
    await map.screenshot({ path: resolve(process.env.MVIE_CHECKLIST_QA_OUTPUT, "mvie-coordinate-map-mobile.png") })
  }
  console.log("PASS local coordinate map renders user-provided points, selection, zoom and fit at six widths")
  assert.deepEqual(browserErrors, [])
  console.log("PASS real chat Markdown → checklist; reactive sibling; keyboard and full-row touch; restore and isolation; unsupported controls unchanged; 320/375/390/430/768/1440")
} finally {
  await browser?.close()
  server.close()
}
