// Local browser fixture with the real Markdown entry point. esbuild and Playwright
// may come from the optional MALIK_BROWSER_QA_DEPS harness; no model/API calls.
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { mkdir } from "node:fs/promises"
import { createRequire } from "node:module"
import { resolve } from "node:path"

const require = createRequire(import.meta.url)
const app = resolve(import.meta.dirname, "..")
const qaModules = process.env.MALIK_BROWSER_QA_DEPS ? resolve(process.env.MALIK_BROWSER_QA_DEPS, "node_modules") : undefined
const dependency = name => require(qaModules ? require.resolve(name, { paths: [qaModules, app] }) : name)
const { build } = dependency("esbuild")
const { chromium } = dependency("playwright")
const block = {
  version: 2, type: "calculator", title: "Простой маятник", dataKind: "example", model: "simple-pendulum",
  inputs: { lengthM: { value: 1 }, gravity: { value: Math.PI ** 2 }, angleDegrees: { value: 10 } },
}
const response = "Ответ.\n\n```malik-visual\n" + JSON.stringify(block) + "\n```"
const bundle = await build({
  stdin: {
    resolveDir: app, loader: "tsx", contents: `
      import React from "react"
      import { createRoot } from "react-dom/client"
      import { MalikMarkdown } from "./components/sovereign/MalikMarkdown"
      const root = createRoot(document.getElementById("root"))
      window.renderPrompt = question => root.render(<MalikMarkdown text={${JSON.stringify(response)}} allowImages={false} referencePhotos={false} visualContext={{ question, messageId: "pendulum-sample" }} />)
      window.renderPrompt("Сделай интерактивный симулятор простого маятника")
    `,
  },
  bundle: true, write: false, outfile: "fixture.js", jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' }, ...(qaModules ? { nodePaths: [qaModules] } : {}),
})
const asset = extension => bundle.outputFiles.find(file => file.path.endsWith(extension)).text
const server = createServer((req, res) => {
  if (req.url === "/fixture.js") { res.setHeader("Content-Type", "application/javascript"); return res.end(asset(".js")) }
  if (req.url === "/fixture.css") { res.setHeader("Content-Type", "text/css"); return res.end(asset(".css")) }
  res.setHeader("Content-Type", "text/html; charset=utf-8")
  res.end('<!doctype html><html lang="ru"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><body style="margin:0;background:#000;color:#fff;font:15px system-ui"><main id="root" style="max-width:730px;padding:8px;margin:auto"></main><script src="/fixture.js"></script>')
})
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
let browser
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ["--no-sandbox", "--disable-dev-shm-usage"] })
  const page = await browser.newPage({ viewport: { width: 320, height: 820 }, reducedMotion: "reduce" })
  const browserErrors = []
  page.on("pageerror", error => browserErrors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  const card = page.locator('[data-malik-visual-engine="calculator"]')
  const plot = card.locator(".mv-science-plot")
  const period = card.locator(".mv-hero__value")
  const endTick = value => plot.locator(".recharts-xAxis .recharts-cartesian-axis-tick-value").getByText(value, { exact: true })
  await plot.locator(".recharts-line-curve").first().waitFor()
  await endTick("4.000").waitFor()
  assert.equal(await period.textContent(), "2")
  const length = card.getByRole("textbox", { name: "Длина нити (м): точное значение" })
  await length.fill("4")
  await length.press("Enter")
  await endTick("8.000").waitFor()
  assert.equal(await period.textContent(), "4")
  const angle = card.getByRole("textbox", { name: "Начальный угол (°): точное значение" })
  await angle.fill("0")
  await angle.press("Enter")
  assert.match(await period.textContent(), /При 0° нет колебаний/)
  await card.getByRole("button", { name: "Сбросить к исходным значениям" }).click()
  await endTick("4.000").waitFor()
  assert.equal(await period.textContent(), "2")
  for (const width of [320, 375, 390, 430, 768, 1440]) {
    await page.setViewportSize({ width, height: 820 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, String(width))
  }
  if (process.env.MVIE_PENDULUM_QA_OUTPUT) {
    await mkdir(process.env.MVIE_PENDULUM_QA_OUTPUT, { recursive: true })
    await page.setViewportSize({ width: 390, height: 820 })
    await page.mouse.move(0, 0)
    await page.waitForTimeout(1700) // Capture the completed curve, not the entrance animation.
    await card.screenshot({ path: resolve(process.env.MVIE_PENDULUM_QA_OUTPUT, "mvie-pendulum-mobile.png") })
  }
  await page.evaluate(() => window.renderPrompt("Объясни, что такое маятник"))
  await card.waitFor({ state: "detached" })
  assert.deepEqual(browserErrors, [])
  console.log("PASS real Markdown pendulum; live period, time axis, zero-angle, reset; non-simulation blocked; 320/375/390/430/768/1440")
} finally {
  await browser?.close()
  server.close()
}
