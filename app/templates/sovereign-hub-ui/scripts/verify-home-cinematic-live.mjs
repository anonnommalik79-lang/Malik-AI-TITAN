// Real dashboard, local guest fixture; this test never submits a model request.
import assert from "node:assert/strict"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.MALIK_PLAYWRIGHT_PACKAGE || "playwright")
const base = process.env.MALIK_QA_BASE_URL || "http://127.0.0.1:3000"
const output = process.env.MALIK_TEST_SCREENSHOT_DIR
const browser = await chromium.launch({
  headless: true,
  ...(process.env.MALIK_QA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.MALIK_QA_CHROMIUM_EXECUTABLE } : {}),
})
if (output) await mkdir(output, { recursive: true })
const viewports = [[320, 568], [375, 667], [390, 844], [430, 932], [1440, 900]]
try {
  for (const [width, height] of viewports) {
    const mobile = width < 768
    const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile })
    try {
      await context.addCookies([{ name: "malik-guest", value: "1", url: base, httpOnly: true }])
      await context.route(/^https?:\/\/(?:[^/]+\.)?malikaiworld\.world\//, route => route.abort())
      const unexpectedPosts = []
      await context.route(/\/api\/(?:stream|ai\/video|media\/video)(?:[/?]|$)/, route => {
        if (route.request().method() !== "POST") return route.continue()
        unexpectedPosts.push(route.request().url())
        return route.abort()
      })
      const page = await context.newPage()
      const assertInstantHome = async () => {
        const styles = await page.locator(".thome-welcome > .thome-composer").evaluate(composer => {
          const style = getComputedStyle(composer)
          return { animation: style.animationName, opacity: style.opacity, transform: style.transform }
        })
        assert.deepEqual(styles, { animation: "none", opacity: "1", transform: "none" })
      }
      await page.goto(base + "/dashboard", { timeout: 120_000, waitUntil: "domcontentloaded" })
      await page.locator("html[data-malik-chat-home='1']").waitFor({ state: "attached", timeout: 60_000 })
      await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" })
      const poster = page.locator(".thome-mobile-poster")
      const editor = page.locator(".thome-welcome > .thome-composer textarea")
      await editor.waitFor({ timeout: 25_000 })
      if (!mobile) {
        assert.equal(await poster.isVisible(), false, "do not change the desktop design")
        assert.ok(await page.locator("[data-titan-desktop-hero]").isVisible())
        console.log(`PASS ${width}x${height}: desktop design retained`)
        continue
      }
      await poster.waitFor()
      const bounds = await page.evaluate(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect().toJSON()
        const hero = document.querySelector(".thome-mobile-poster")
        return {
          panel: rect(".thome-mobile-poster"), available: rect(".thome-mobile-poster-slot"),
          header: rect(".titan-topbar"), composer: rect(".thome-composer"),
          image: getComputedStyle(hero, "::before").backgroundImage,
          rootWidth: document.documentElement.scrollWidth, screenWidth: innerWidth,
          editorFont: parseFloat(getComputedStyle(document.querySelector(".thome-composer textarea")).fontSize),
        }
      })
      if (output) await page.screenshot({ path: path.join(output, `Malik-AI-${width}.png`) })
      assert.match(bounds.image, /malik-mobile-home-lunar-reference\.jpg/)
      assert.equal((await context.request.get(base + "/images/malik-mobile-home-lunar-reference.jpg")).status(), 200)
      const { panel, available, header, composer } = bounds
      assert.ok(Math.abs(panel.width / panel.height - 707 / 1042) < .005, "no stretching")
      assert.ok(panel.y >= header.bottom - 1 && panel.bottom <= composer.top + 1, "no overlap with native controls " + JSON.stringify(bounds))
      assert.ok(Math.abs(panel.x + panel.width / 2 - bounds.screenWidth / 2) <= 1, "horizontally centered")
      assert.ok(Math.abs(panel.y + panel.height / 2 - available.y - available.height / 2) <= 1, "vertically centered")
      assert.ok(bounds.rootWidth <= bounds.screenWidth + 1)
      assert.ok(composer.bottom <= height + 1 && bounds.editorFont >= 16)
      const action = name => poster.getByRole("button", { name })
      for (const name of [/MalikLLM/, /Malik Motion/, /FORGE IDE/]) {
        const box = await action(name).boundingBox()
        assert.ok(box && box.height >= 44 && box.width >= 44, "usable touch target")
      }
      await assertInstantHome()
      for (const [card, expected] of [
        [/MalikLLM/, /^Объясни, как работает искусственный интеллект/],
        [/Malik Motion/, /^Создай 8-секундное видео кодом в Malik Motion/],
        [/FORGE IDE/, /^Создай веб-приложение для списка задач/],
      ]) {
        await action(card).tap()
        assert.match(await editor.inputValue(), expected)
        assert.equal(await editor.evaluate(field => field === document.activeElement), true, "focus the mobile editor")
        assert.equal(await page.getByRole("button", { name: "Отправить запрос" }).isEnabled(), true)
        assert.equal(await poster.isVisible(), true, "don't navigate away from the composer")
      }
      await editor.fill("Пользователь может изменить готовый промпт")
      assert.equal(await editor.inputValue(), "Пользователь может изменить готовый промпт")
      if (width === 390) {
        await page.locator(".titan-topbar").getByRole("button", { name: "Новый чат", exact: true }).tap()
        await assertInstantHome()
        assert.equal(await poster.isVisible(), true)
        await page.reload({ waitUntil: "domcontentloaded" })
        await page.locator("html[data-malik-chat-home='1']").waitFor({ state: "attached" })
        await assertInstantHome()
        assert.equal(await poster.isVisible(), true)
      }
      assert.deepEqual(unexpectedPosts, [], "card taps must never send a prompt or start a render")
      console.log(`PASS ${width}x${height}: instant home and three editable prompts, no auto-send`)
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
}
