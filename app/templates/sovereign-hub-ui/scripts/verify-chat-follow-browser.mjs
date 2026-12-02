/** Real Chromium + React fixture for the same follow hook mounted by ChatView.
 * CHROMIUM_PATH may override Playwright's bundled browser executable. */
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"

const require = createRequire(import.meta.url)
const { build } = require("esbuild")
const { chromium } = require("playwright")
const app = resolve(import.meta.dirname, "..")
const fixture = await build({
  stdin: { resolveDir: app, loader: "jsx", contents: `
    import React, { useState } from "react"
    import { createRoot } from "react-dom/client"
    import { flushSync } from "react-dom"
    import { useChatFollow } from "./components/sovereign/useChatFollow"
    function Fixture() {
      const [user, setUser] = useState(1)
      const [height, setHeight] = useState(1600)
      const { threadRef, showJumpButton, jumpToNewest } = useChatFollow(String(user), false)
      window.addTurn = (whileLayoutSettles) => {
        flushSync(() => { setUser(n => n + 1); setHeight(n => n + 700) })
        whileLayoutSettles?.(threadRef.current)
      }
      window.grow = () => flushSync(() => setHeight(n => n + 100))
      return <><div id="thread" tabIndex="0" ref={threadRef} style={{ overflow: "auto", height: 310, overflowAnchor: "none" }}>
        <div className="malik-message-list" style={{ height }}>
          <div style={{ position: "sticky", top: 0 }}><input id="table-control" type="range"/></div>
        </div>
      </div><button id="newest" hidden={!showJumpButton} onClick={jumpToNewest}>Newest</button></>
    }
    window.scrollCalls = []
    const native = Element.prototype.scrollTo
    Element.prototype.scrollTo = function(options) {
      if (this.id === "thread") window.scrollCalls.push(options)
      return native.call(this, options)
    }
    flushSync(() => createRoot(document.getElementById("app")).render(<Fixture/>))
  ` },
  bundle: true, write: false, define: { "process.env.NODE_ENV": '"production"' },
  ...(process.env.MALIK_BROWSER_QA_DEPS && { nodePaths: [resolve(process.env.MALIK_BROWSER_QA_DEPS, "node_modules")] }),
})
const browser = await chromium.launch({
  headless: true, ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }),
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
})
try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 820 } })
    await page.setContent('<main id="app"></main>')
    await page.addScriptTag({ content: fixture.outputFiles[0].text })
    const bottom = () => page.evaluate(() => {
      const t = document.querySelector("#thread")
      return t.scrollHeight - t.clientHeight - t.scrollTop
    })
    await page.waitForFunction(() => document.querySelector("#thread").scrollTop > 1000)
    const initial = await page.locator("#thread").evaluate(t => t.scrollTop)
    await page.evaluate(() => {
      window.scrollCalls.length = 0
      window.addTurn(t => t.dispatchEvent(new WheelEvent("wheel", { deltaY: -32, bubbles: true })))
    })
    await page.waitForTimeout(720)
    assert.equal(await page.locator("#thread").evaluate(t => t.scrollTop), initial, "A user's scroll intent must cancel the scheduled jump")
    assert.ok(await bottom() > 650)
    assert.equal(await page.evaluate(() => window.scrollCalls.filter(c => c.behavior === "smooth").length), 0)

    await page.locator("#newest").click()
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => window.grow())
      await page.waitForTimeout(60)
    }
    await page.waitForFunction(() => {
      const t = document.querySelector("#thread")
      return t.scrollHeight - t.clientHeight - t.scrollTop <= 6
    })
    assert.equal(await page.evaluate(() => window.scrollCalls.filter(c => c.behavior === "smooth").length), 1, "Streaming growth should not restart the glide")

    await page.evaluate(() => {
      const tableControl = document.querySelector("#table-control")
      tableControl.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }))
      tableControl.dispatchEvent(new WheelEvent("wheel", { deltaX: 25, deltaY: -5, bubbles: true }))
      window.grow()
    })
    await page.waitForTimeout(90)
    assert.ok(await bottom() <= 6, "A nested table control must not stop vertical follow")

    await page.close()
    console.log(`PASS ${width}px: input cancels pending follow, one glide per jump, nested controls and sideways gestures stay local`)
  }
} finally {
  await browser.close()
}
