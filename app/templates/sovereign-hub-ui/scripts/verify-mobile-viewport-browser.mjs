import assert from "node:assert/strict"
import { mkdir } from "node:fs/promises"
import { chromium, webkit, devices } from "playwright"

const origin = process.env.MALIK_QA_ORIGIN || "http://127.0.0.1:3000"
await mkdir("mobile-viewport-evidence", { recursive: true })
const cases = [
  { name: "webkit-large", engine: webkit, device: devices["iPhone 15 Pro Max"], width: 440, height: 956, open: 520 },
  { name: "webkit-small", engine: webkit, device: devices["iPhone SE"], width: 375, height: 667, open: 420 },
  { name: "chromium-android", engine: chromium, device: devices["Pixel 7"], width: 393, height: 851, open: 480 },
]
for (const scenario of cases) {
  const browser = await scenario.engine.launch({ headless: true })
  try {
    const context = await browser.newContext({ ...scenario.device, viewport: { width: scenario.width, height: scenario.height } })
    const page = await context.newPage()
    await page.goto(origin + "/guest", { waitUntil: "domcontentloaded", timeout: 90000 })
    const hero = page.locator(".thome-mobile-hero:visible").first()
    await hero.waitFor({ state: "visible", timeout: 45000 })
    const composer = page.locator(".thome-welcome:has(.thome-mobile-hero) > .thome-composer:visible").first()
    const field = composer.locator("textarea")
    await field.waitFor({ state: "visible" })
    await page.screenshot({ path: "mobile-viewport-evidence/" + scenario.name + "-before.png" })
    // Playwright cannot open the actual iOS system keyboard. Resize the real
    // browser while the real input is focused; this is an OSK geometry proxy.
    for (let i = 0; i < 20; i++) {
      await field.focus()
      await page.setViewportSize({ width: scenario.width, height: scenario.open })
      await page.waitForFunction(() => document.documentElement.dataset.malikKeyboard === "open")
      await field.fill("Mobile viewport QA " + i)
      const geometry = await page.evaluate(() => {
        const visible = (selector) => [...document.querySelectorAll(selector)].find(el => el.getBoundingClientRect().height > 0 && getComputedStyle(el).visibility !== "hidden")
        const measure = (el) => el ? el.getBoundingClientRect().toJSON() : null
        const hero = visible(".thome-mobile-hero")
        const composer = visible(".thome-welcome:has(.thome-mobile-hero) > .thome-composer")
        const poster = hero?.querySelector(".thome-mobile-poster")
        return { height: window.visualViewport?.height || innerHeight, top: window.visualViewport?.offsetTop || 0,
          main: measure(hero?.closest("main")), hero: measure(hero), composer: measure(composer),
          field: measure(composer?.querySelector("textarea")), cards: [...(hero?.querySelectorAll(".thome-mobile-card") || [])].map(measure),
          art: poster ? parseFloat(getComputedStyle(poster, "::before").height) : 0 }
      })
      for (const [key, rect] of Object.entries({main: geometry.main, hero: geometry.hero, composer: geometry.composer, field: geometry.field})) {
        assert.ok(rect && rect.height > 0, scenario.name + ": " + key + " collapsed")
      }
      assert.ok(geometry.art > 0, scenario.name + ": artwork collapsed")
      assert.equal(geometry.cards.length, 3)
      const bottom = geometry.top + geometry.height
      for (const rect of [...geometry.cards, geometry.field, geometry.composer]) {
        assert.ok(rect.height > 0 && rect.top >= geometry.top - 3 && rect.bottom <= bottom + 3, scenario.name + ": element outside visual viewport")
        assert.ok(rect.left >= -2 && rect.right <= scenario.width + 2, scenario.name + ": horizontal overflow")
      }
      assert.ok(bottom - geometry.composer.bottom <= 24, scenario.name + ": empty gap below composer")
      if (i === 0 || i === 19) await page.screenshot({ path: "mobile-viewport-evidence/" + scenario.name + "-open-" + i + ".png" })
      await field.fill("")
      await field.blur()
      await page.setViewportSize({ width: scenario.width, height: scenario.height })
      await page.waitForFunction(() => document.documentElement.dataset.malikKeyboard === "closed")
      assert.ok(await hero.isVisible())
    }
    await page.screenshot({ path: "mobile-viewport-evidence/" + scenario.name + "-after.png" })
    console.log("PASS " + scenario.name + ": 20 focused browser resize cycles (not native OSK)")
  } finally { await browser.close() }
}
