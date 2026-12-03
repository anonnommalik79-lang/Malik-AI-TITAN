// Local browser fixture with the real Markdown entry point. esbuild and Playwright
// may come from the optional MALIK_BROWSER_QA_DEPS harness; no model/API calls.
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { resolve } from "node:path"

const require = createRequire(import.meta.url)
const app = resolve(import.meta.dirname, "..")
const qaModules = process.env.MALIK_BROWSER_QA_DEPS ? resolve(process.env.MALIK_BROWSER_QA_DEPS, "node_modules") : undefined
const dependency = name => require(qaModules ? require.resolve(name, { paths: [qaModules, app] }) : name)
const { build } = dependency("esbuild")
const { chromium } = dependency("playwright")
const periods = [
  {label:"2025",labels:["Jan","Feb"],series:[{name:"North",values:[10,20]},{name:"South",values:[11,21]}]},
  {label:"2026",labels:["Jan","Feb"],series:[{name:"Retail",values:[44,46]},{name:"Wholesale",values:[55,59]}]},
  {label:"2027",labels:["Jan","Feb"],series:[{name:"North",values:[30,32]}]},
]
const block = {version:2,type:"chart",title:"Chart visibility QA",dataKind:"example",chart:"line",periods}
const dashboard = {version:2,type:"dashboard",title:"Dashboard visibility QA",dataKind:"example",
  periods:periods.map(({label,...seriesData})=>({label,metrics:[{label:"Total",value:1}],chart:{chart:"line",...seriesData}}))}
const fixture = block => "Illustrative data.\n\n```malik-visual\n"+JSON.stringify(block)+"\n```"
const bundle = await build({
  stdin: {
    resolveDir: app, loader: "tsx", contents: `
      import React from "react"
      import { createRoot } from "react-dom/client"
      import { MalikMarkdown } from "./components/sovereign/MalikMarkdown"
      const root = createRoot(document.getElementById("root"))
      root.render(<MalikMarkdown text={location.search ? ${JSON.stringify(fixture(dashboard))} : ${JSON.stringify(fixture(block))}} allowImages={false} referencePhotos={false} visualContext={{ question: location.search.includes("no-chart") ? "Show a dashboard with illustrative data. Do not create a chart." : location.search ? "Show a dashboard with illustrative data" : "Show a line chart with illustrative data", messageId: location.search ? "qa-dashboard-periods" : "qa-chart-periods" }} />)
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
  page.setDefaultTimeout(6500)
  const browserErrors = []
  page.on("pageerror", error => browserErrors.push(error.message))
  for (const type of ["chart", "dashboard"]) {
    await page.goto(`http://127.0.0.1:${server.address().port}/${type === "dashboard" ? "?dashboard" : ""}`)
    const card = page.locator(`[data-malik-visual-engine="${type}"]`)
    const legend = name => card.getByRole("button", {name, exact:true})
    const tab = name => card.getByRole("tab", {name, exact:true})
    const hidden = async name => (await legend(name).getAttribute("aria-pressed")) === "false"
    for (const width of [320, 375, 390, 430, 768, 1440]) {
      await page.setViewportSize({width,height:820})
      await tab("2025").focus()
      await page.keyboard.press("ArrowRight")
      assert.equal(await tab("2026").getAttribute("aria-selected"), "true", "ArrowRight must switch the period")
      assert.equal(await tab("2026").evaluate(el => document.activeElement === el), true)
      await page.keyboard.press("End")
      assert.equal(await tab("2027").getAttribute("aria-selected"), "true")
      await page.keyboard.press("ArrowRight")
      assert.equal(await tab("2025").getAttribute("aria-selected"), "true", "arrow navigation wraps")
      await page.keyboard.press("ArrowLeft")
      assert.equal(await tab("2027").getAttribute("aria-selected"), "true")
      await page.keyboard.press("Home")
      assert.equal(await tab("2025").getAttribute("aria-selected"), "true")
      assert.equal(await card.getByRole("tabpanel", {name:"2025"}).count(), 1)
      const panel = card.getByRole("tabpanel", {name:"2025"})
      assert.equal(await panel.getAttribute("id"), await tab("2025").getAttribute("aria-controls"))
      assert.equal(await card.locator('[role="tab"][tabindex="0"]').count(), 1)
      await page.keyboard.press("Tab")
      assert.equal(await panel.evaluate(el => document.activeElement === el), true)
    }
    await legend("North").click()
    assert.equal(await hidden("North"), true, "First period can hide North")
    await tab("2026").click()
    await legend("Retail").click()
    assert.equal(await hidden("Retail"), true, "Hidden series from 2025 must not block toggling a 2026 series")
    await legend("Wholesale").click()
    assert.equal(await hidden("Wholesale"), false, "An action may not hide the last visible series")
    await tab("2027").click()
    assert.equal(await hidden("North"), false, "A shared series name must not blank a single-series period")
    await tab("2025").click()
    assert.equal(await hidden("North"), true, "The previous period retains its filter")
    await page.reload()
    await legend("North").waitFor()
    await page.waitForFunction(() => [...document.querySelectorAll(".mv-legend button")].some(node => node.textContent === "North" && node.getAttribute("aria-pressed") === "false"))
    await tab("2026").click()
    assert.equal(await hidden("Retail"), true, "The second period retains its filter after reload")
  }
  await page.goto(`http://127.0.0.1:${server.address().port}/?no-chart`)
  const metricDashboard = page.locator('[data-malik-visual-engine="dashboard"]')
  for (const width of [320, 375, 390, 430, 768, 1440]) {
    await page.setViewportSize({width,height:820})
    for (const period of ["2025", "2026", "2027"]) {
      await metricDashboard.getByRole("tab", {name: period, exact:true}).click()
      await metricDashboard.getByRole("listitem").filter({hasText:"Total"}).waitFor()
      assert.equal(await metricDashboard.locator(".mv-section, .mv-well, .mv-legend").count(), 0, "Explicit opt-out must hide charts in every dashboard period")
    }
  }
  await page.reload()
  await metricDashboard.getByRole("tabpanel", {name:"2027"}).waitFor()
  assert.equal(await metricDashboard.locator(".mv-section, .mv-well, .mv-legend").count(), 0, "Opt-out still applies after reload")
  assert.deepEqual(browserErrors,[])
  console.log("PASS six viewport widths: period keyboard, focus, legend scopes, last-visible guards, reload and nested chart opt-out in real Markdown")

} finally {
  await browser?.close()
  server.close()
}
