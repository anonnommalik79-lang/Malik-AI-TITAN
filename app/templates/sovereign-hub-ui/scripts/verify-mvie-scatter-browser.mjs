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
const url = "https://example.test/observations"
const source = { title:"Observations", url, readAt:"2026-12-03", snippet:"Observation A-7: Volume (L) = 10; Mass (kg) = 23. Observation B-4: Mass (kg) = 28.5; Volume (L) = 12." }
const block = {version:2,type:"chart",title:"Invalid causal title",dataKind:"sourced",chart:"scatter",xLabel:"Volume (L)",yLabel:"Mass (kg)",unit:"kg",sources:[{url,title:"Observations"}],scatter:[{name:"Invented",points:[{label:"A-7",x:10,y:23},{label:"B-4",x:12,y:28.5}]}]}
const format = block => "Verified results.\n\n```malik-visual\n" + JSON.stringify(block) + "\n```"
const response = format(block)
const declinedGeneric = "Verified results.\n\n```malik-ui\n" + JSON.stringify({v:1,blocks:[{type:"chart",title:"Hidden sample",labels:["A", "B"],series:[{name:"Quantity",values:[1,2]}],origin:"illustrative"},{type:"metric",label:"Retained reading",value:3}]}) + "\n```"
const mismatched = format({...block,scatter:[{name:"Invented",points:[{label:"A-7",x:10,y:28.5},{label:"B-4",x:12,y:23}]}]})
const bundle = await build({
  stdin: {
    resolveDir: app, loader: "tsx", contents: `
      import React from "react"
      import { createRoot } from "react-dom/client"
      import { MalikMarkdown } from "./components/sovereign/MalikMarkdown"
      const root = createRoot(document.getElementById("root"))
      window.renderMode = mode => root.render(<MalikMarkdown text={mode === "mismatch" ? ${JSON.stringify(mismatched)} : mode === "declined-generic" ? ${JSON.stringify(declinedGeneric)} : ${JSON.stringify(response)}} citations={mode === "unread" ? [{ ...${JSON.stringify(source)}, readAt:undefined }] : [${JSON.stringify(source)}]} allowImages={false} referencePhotos={false} visualContext={{ question: mode.startsWith("declined") ? "Do not create a chart; show the measured reading" : "Show a scatter plot from the study", messageId: "scatter-mobile" }} />)
      window.renderMode("verified")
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
  const card = page.locator('[data-malik-visual-engine="chart"]')
  const symbols = card.locator('.recharts-scatter-symbol')
  await card.getByText("Volume (L) ↔ Mass (kg)", {exact:true}).first().waitFor()
  await symbols.nth(1).waitFor()
  assert.equal(await symbols.count(),2)
  assert.equal(await card.getByText("Invalid causal title").count(), 0)
  assert.equal(await card.locator('a').first().getAttribute("href"), url)
  const summary = card.locator("summary").getByText("Данные точек", {exact:true})
  await summary.focus()
  await page.keyboard.press("Enter")
  const values = card.getByRole("table", {name:"Данные точек: Volume (L) ↔ Mass (kg)"})
  await values.waitFor()
  await values.getByRole("columnheader", {name:"Volume (L)"}).waitFor()
  assert.deepEqual(await values.getByRole("row").filter({hasText:"B-4"}).getByRole("cell").allTextContents(),
    ["Observations", "B-4", "12", "28.5"])
  for (const width of [320, 375, 390, 430, 768, 1440]) {
    await page.setViewportSize({width,height:820})
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true,String(width))
  }
  await values.waitFor()
  await page.keyboard.press("Space")
  await values.waitFor({state:"detached"})
  if (process.env.MVIE_SCATTER_QA_OUTPUT) {
    await mkdir(process.env.MVIE_SCATTER_QA_OUTPUT, {recursive:true})
    await page.setViewportSize({width:390,height:820})
    await summary.focus()
    await page.keyboard.press("Enter")
    await values.waitFor()
    await page.waitForTimeout(1800)
    await card.screenshot({path: resolve(process.env.MVIE_SCATTER_QA_OUTPUT,"mvie-scatter-mobile.png"),animations:"disabled"})
  }
  for (const mode of ["mismatch","unread"]) {
    await page.evaluate(mode => window.renderMode(mode),mode)
    await card.waitFor({state:"detached"})
    await page.getByText("Verified results.",{exact:true}).waitFor()
    assert.equal(await page.getByText("malik-visual",{exact:false}).count(),0)
    await page.evaluate(() => window.renderMode("verified"))
    await symbols.nth(1).waitFor()
  }
  await page.evaluate(() => window.renderMode("declined-legacy"))
  await card.waitFor({state:"detached"})
  await page.getByText("Verified results.",{exact:true}).waitFor()
  await page.evaluate(() => window.renderMode("declined-generic"))
  await page.getByText("Retained reading",{exact:true}).waitFor()
  assert.equal(await page.getByText("Hidden sample",{exact:true}).count(),0)
  assert.deepEqual(browserErrors,[])
  console.log("PASS real Markdown scatter; keyboard-only exact-value table at six widths; swapped, unread and opt-out charts are withheld without suppressing other data")

} finally {
  await browser?.close()
  server.close()
}
