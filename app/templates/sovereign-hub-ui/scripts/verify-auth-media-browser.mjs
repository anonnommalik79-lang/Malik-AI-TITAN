// Run with a local Malik /auth page (e.g. a local Next.js server).
// No login, account credentials or external service are used.
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.MALIK_QA_PLAYWRIGHT_PATH || "playwright")
const target = new URL(process.env.MALIK_QA_AUTH_URL || "http://127.0.0.1:3000/auth")
assert(["localhost", "127.0.0.1", "[::1]"].includes(target.hostname), "Use a local fixture")
const browser = await chromium.launch({
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
  ...(process.env.MALIK_QA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.MALIK_QA_CHROMIUM_EXECUTABLE } : {}),
})
try {
  for (const width of [390, 1440]) {
    for (const reduced of [false, true]) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: reduced ? "reduce" : "no-preference" })
      try {
        const videos = new Set()
        await ctx.route("**/*", (route) => {
          const url = new URL(route.request().url())
          if (url.origin !== target.origin) return route.abort()
          if (url.pathname.startsWith("/videos/")) videos.add(url.pathname)
          // No navigation; keep the original mounted state for a controlled
          // persisted-pageshow event as a browser would send on BFCache restore.
          if (url.pathname === "/guest") return route.fulfill({ status: 204 })
          return route.continue()
        })
        const page = await ctx.newPage()
        await page.goto(target.href, { waitUntil: "load" })
        await page.locator(".mda-video").waitFor({ state: "attached" })
        const mobile = width < 981
        const visible = mobile ? ".mmr-video" : ".mda-video"
        const hidden = mobile ? ".mda-video" : ".mmr-video"
        if (!reduced) await page.waitForFunction((sel) => !document.querySelector(sel)?.paused, visible)
        assert.equal(await page.locator(hidden).evaluate(video => video.paused), true)
        if (reduced) {
          assert.equal(await page.locator(visible).evaluate(video => video.paused), true)
          assert.equal(videos.size, 0, "Reduced motion should fetch neither video")
        } else {
          assert(videos.size > 0)
          assert([...videos].every(file => mobile === file.includes("-mobile.")), "Only the visible screen should fetch video")
        }
        if (!mobile && !reduced) {
          const guest = page.locator(".mda-guest")
          await guest.click({ noWaitAfter: true })
          assert.equal(await guest.isDisabled(), true)
          await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })))
          await page.waitForFunction(() => !document.querySelector(".mda-guest")?.disabled)
        }
        console.log("PASS", width, reduced ? "reduced motion" : "motion", [...videos])
      } finally { await ctx.close() }
    }
  }
} finally { await browser.close() }
