// Real chart paths + downloaded files; all observations are local test data.
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { readFile } from "node:fs/promises"

const app = resolve(import.meta.dirname, "..")
const require = createRequire(resolve(app, "package.json"))
const qa = process.env.MALIK_BROWSER_QA_DEPS
const dep = name => require(require.resolve(name, { paths: qa ? [qa, app] : [app] }))
const { build } = dep("esbuild")
const { chromium } = dep("playwright")
const bundle = await build({
  stdin: { resolveDir: app, loader: "tsx", contents: `
    import React from "react"
    import { createRoot } from "react-dom/client"
    import { VisualChart } from "./components/sovereign/visual-engine/VisualChart"
    import { VisualDashboard } from "./components/sovereign/visual-engine/VisualDashboard"
    import "./components/sovereign/visual-engine/visual-engine.css"
    const root = createRoot(document.getElementById("root"))
    const labels = ["Mon","Tue","Wed","Thu","Fri"]
    const series = [{name:"Sensor",values:[-2,0,null,4,5]}, {name:"Reference",values:[1,2,3,4,5]}]
    const scatter = [{name:"S-1",points:[{label:"A,1",x:-1,y:0,size:2.5},{label:"B",x:2,y:3,size:0},{x:3,y:4}]}]
    window.show = mode => {
      const base = {version:2, dataKind:"example", title:"Local QA"}
      const props = {key:mode,storeKey:mode,persist:false}
      const seriesData = {chart:mode,labels,series}
      root.render(mode === "dashboard"
        ? <VisualDashboard {...props} block={{...base,type:"dashboard",periods:[{label:"Period",metrics:[{label:"Metric",value:1}],chart:{...seriesData,chart:"line"}}]}}/>
        : <VisualChart {...props} block={{...base,type:"chart",...(mode === "bubble" || mode === "scatter" ? {chart:mode, xLabel:"X", yLabel:"Y", scatter} : seriesData)}}/>)
    }
  `},
  bundle:true, write:false, outfile:"fixture.js", jsx:"automatic",
  define:{"process.env.NODE_ENV":'"production"'},
})
const server = createServer((req,res) => {
  const ext = req.url.endsWith(".js") ? ".js" : req.url.endsWith(".css") ? ".css" : null
  res.setHeader("Content-Type",ext === ".js" ? "text/javascript" : ext === ".css" ? "text/css" : "text/html;charset=utf-8")
  res.end(ext ? bundle.outputFiles.find(file=>file.path.endsWith(ext)).contents
    : '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><main id="root"></main><script src="/fixture.js"></script>')
})
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
let browser
try {
  browser = await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {}),args:["--no-sandbox","--disable-dev-shm-usage"]})
  const page = await browser.newPage({viewport:{width:390,height:844},reducedMotion:"reduce"})
  page.setDefaultTimeout(9000)
  const errors = []
  page.on("pageerror", error=>errors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.address().port}`)
  // A separate move command is required after a missing measurement. A real
  // numeric zero stays connected; a fully measured reference has no break.
  for (const mode of ["line","area","dashboard"]) {
    await page.evaluate(mode=>window.show(mode),mode)
    const curves = page.locator(mode === "area" ? ".recharts-area-curve" : ".recharts-line-curve")
    await curves.nth(1).waitFor()
    const runs = await curves.evaluateAll(paths=>paths.map(path=>(path.getAttribute("d").match(/M/g)||[]).length))
    assert.deepEqual(runs,[2,1],mode+": missing observations must split ONLY the sparse series")
    console.log("PASS",mode,"SVG subpaths",runs)
  }
  for (const mode of ["bubble","scatter"]) {
    await page.evaluate(mode=>window.show(mode),mode)
    await page.getByRole("button",{name:"Экспорт"}).click()
    const [download] = await Promise.all([page.waitForEvent("download"),page.getByRole("menuitem",{name:/CSV/}).click()])
    const lines = (await readFile(await download.path(),"utf8")).replace(/^\uFEFF/,"").trimEnd().split(/\r?\n/)
    const tail = mode === "bubble" ? [",size",",2.5",",0",","] : ["","","",""]
    assert.deepEqual(lines,["series,X,Y,label",'S-1,-1,0,"A,1"',"S-1,2,3,B","S-1,3,4,"].map((v,i)=>v+tail[i]),mode+" export must retain observations and shape")
    console.log("PASS",mode,"CSV header and",lines.length-1,"exact observations")
  }
  assert.deepEqual(errors,[])
} finally {
  try { await browser?.close() } finally { server.close() }
}
