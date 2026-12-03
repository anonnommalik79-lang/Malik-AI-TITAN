// Real dashboard, local guest fixture; this test never submits a model request.
import assert from "node:assert/strict"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const playwright = require(process.env.MALIK_PLAYWRIGHT_PACKAGE || "playwright")
const browserType = process.env.MALIK_QA_BROWSER_ENGINE === "webkit" ? playwright.webkit : playwright.chromium
const base = process.env.MALIK_QA_BASE_URL || "http://127.0.0.1:3000"
const output = process.env.MALIK_TEST_SCREENSHOT_DIR
const browser = await browserType.launch({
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
      if (mobile) {
        await page.addInitScript(() => {
          window.posterEntryFrames = []
          const capture = () => {
            const poster = document.querySelector(".thome-mobile-poster")
            const bounds = poster?.getBoundingClientRect()
            if (bounds?.width && bounds.height) {
              const style = getComputedStyle(poster)
              window.posterEntryFrames.push({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, opacity: style.opacity, transform: style.transform })
            }
            if (window.posterEntryFrames.length < 8) requestAnimationFrame(capture)
          }
          requestAnimationFrame(capture)
        })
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
      assert.ok(Math.abs(panel.y + panel.height / 2 - available.y - available.height / 2) <= 1, "vertically centered " + JSON.stringify({ panel, available }))
      assert.ok(bounds.rootWidth <= bounds.screenWidth + 1)
      assert.ok(composer.bottom <= height + 1 && bounds.editorFont >= 16)
      const action = name => poster.getByRole("button", { name })
      for (const name of [/MalikLLM/, /Malik Motion/, /FORGE IDE/]) {
        const box = await action(name).boundingBox()
        assert.ok(box && box.height >= 44 && box.width >= 44, "usable touch target")
      }
      const assertEntryFrames = async () => {
        await page.waitForFunction(() => window.posterEntryFrames.length >= 8)
        const frames = await page.evaluate(() => window.posterEntryFrames)
        const current = await poster.boundingBox()
        for (const frame of frames) {
          assert.equal(frame.opacity, "1")
          assert.equal(frame.transform, "none")
          assert.ok(Math.abs(frame.width - current.width) < 1 && Math.abs(frame.height - current.height) < 1, "no tiny first frame")
          assert.ok(Math.abs(frame.x - current.x) < 2 && Math.abs(frame.y - current.y) < 2, "no entrance slide")
        }
      }
      await assertEntryFrames()
      await assertInstantHome()
      const assertStablePoster = async () => {
        const state = await poster.evaluate(panel => {
          const slot = panel.parentElement
          const width = panel.getBoundingClientRect().width
          // Model an incomplete flex layout during viewport/overlay changes.
          slot.style.flex = "0 0 120px"
          const provisionalWidth = panel.getBoundingClientRect().width
          slot.style.removeProperty("flex")
          const restoredWidth = panel.getBoundingClientRect().width
          const style = getComputedStyle(panel)
          return { width, provisionalWidth, restoredWidth, animation: style.animationName, transform: style.transform, transition: style.transitionDuration }
        })
        assert.ok(Math.abs(state.width - state.provisionalWidth) < 1, "the poster cannot zoom with a provisional slot height")
        assert.ok(Math.abs(state.width - state.restoredWidth) < 1, "the poster cannot snap back after layout")
        assert.deepEqual([state.animation, state.transform, state.transition], ["none", "none", "0s"])
      }
      await assertStablePoster()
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
        // Wait a frame to cover textarea layout after the controlled draft update.
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
        const afterTap = await poster.boundingBox()
        for (const dimension of ["x", "y", "width", "height"]) {
          assert.ok(Math.abs(afterTap[dimension] - panel[dimension]) < 1, "a preset must not move or rescale the poster: " + dimension)
        }
      }
      await editor.fill("Пользователь может изменить готовый промпт")
      assert.equal(await editor.inputValue(), "Пользователь может изменить готовый промпт")
      if (width === 390) {
        await page.locator(".titan-topbar").getByRole("button", { name: "Новый чат", exact: true }).tap()
        await assertInstantHome()
        await assertStablePoster()
        assert.equal(await poster.isVisible(), true)
        await page.reload({ waitUntil: "domcontentloaded" })
        await page.locator("html[data-malik-chat-home='1']").waitFor({ state: "attached" })
        await assertEntryFrames()
        await assertInstantHome()
        await assertStablePoster()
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
