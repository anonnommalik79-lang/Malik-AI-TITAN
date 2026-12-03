import assert from "node:assert/strict"
import fs from "node:fs"
import { createRequire } from "node:module"
import sharp from "sharp"
import { reactQaBundle, reactQaRuntime } from "./qa-react-bundle.mjs"
const require = createRequire(import.meta.url)
const {chromium} = require(process.env.MALIK_QA_PLAYWRIGHT_PATH || "playwright")
const {modules,bundle} = reactQaBundle()
const entry = bundle("components/sovereign/MalikScreenshotTutorial.tsx")
const css = fs.readFileSync("components/sovereign/screenshot-tutorial.css","utf8")
const png = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="620"><rect width="400" height="620" fill="#232629"/><rect x="40" y="111" width="132" height="43" rx="5" fill="#f5f5f5"/><rect x="65" y="380" width="160" height="62" rx="5" fill="#888"/></svg>')).png().toBuffer()
const src = "data:image/png;base64,"+png.toString("base64")
const props = { src, name: "Synthetic screenshot", locale: "en", marks: [{label:"A long label for a real control that has to wrap on a narrow phone",box:[.1,.18,.33,.07]},{label:"Save",box:[.163,.613,.4,.1]}] }
const js=reactQaRuntime(modules)+`;const root=require("react-dom/client").createRoot(document.getElementById("root"));const Tutorial=require(${JSON.stringify(entry)}).default;window.render=(p)=>root.render(React.createElement(Tutorial,{...p,key:p.src}));render(${JSON.stringify(props)});`
const browser=await chromium.launch({headless:true,executablePath:process.env.MALIK_QA_CHROMIUM_PATH||undefined,args:["--no-sandbox"]})
try {
  for(const width of [320,375,390,430,768,1440]){
    const page=await browser.newPage({viewport:{width,height:840}})
    await page.setContent('<style>body{box-sizing:border-box;margin:0;padding:10px;background:#111;color:#f4f4f4;font:16px system-ui}main{max-width:800px;margin:auto}'+css+'</style><main id="root"></main>')
    await page.addScriptTag({content:js})
    const mark=page.locator("[data-malik-screenshot-box='1']")
    await mark.waitFor()
    const image=page.getByRole("img",{name:props.name})
    assert.equal(await image.getAttribute("src"),src)
    const checkAligned = async () => {
      const m=await mark.boundingBox(), i=await image.boundingBox()
      for(const [actual,expected] of [[m.x-i.x,i.width*.1],[m.y-i.y,i.height*.18],[m.width,i.width*.33],[m.height,i.height*.07]]){
        assert.ok(Math.abs(actual-expected)<1,`viewport=${width}, actual=${actual}, expected=${expected}`)
      }
      const metrics=await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth])
      assert.equal(metrics[0],metrics[1],"page must not horizontally overflow")
    }
    await checkAligned()
    await page.getByRole("button",{name:"Zoom in"}).click()
    await page.getByRole("button",{name:"Zoom out"}).waitFor()
    await checkAligned()
    await page.getByRole("button",{name:"2. Save"}).click()
    assert.equal(await page.getByRole("button",{name:"2. Save"}).getAttribute("aria-pressed"),"true")
    if(width===390 && process.env.MALIK_SCREENSHOT_PROOF) await page.screenshot({path:process.env.MALIK_SCREENSHOT_PROOF,fullPage:true})
    await page.evaluate(p=>window.render({...p,src:"data:image/png;base64,AAAA"}),props)
    await page.locator("[data-malik-screenshot-tutorial]").waitFor({state:"detached"})
    assert.equal(await page.locator("[data-malik-screenshot-box]").count(),0)
    await page.close()
    console.log("PASS",width,"original raster, verified box geometry before/after zoom, working controls and corrupt-image fallback")
  }
} finally { await browser.close() }
