// Real dashboard, local guest fixture. No model requests are sent.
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
  ...(browserType === playwright.chromium ? { args: ["--disable-gpu"] } : {}),
  ...(process.env.MALIK_QA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.MALIK_QA_CHROMIUM_EXECUTABLE } : {}),
})
if (output) await mkdir(output, { recursive: true })

const examples = [
  [/MalikLLM/, /^Объясни, как работает искусственный интеллект/],
  [/Malik Motion/, /^Создай 8-секундное видео кодом в Malik Motion/],
  [/FORGE IDE/, /^Создай веб-приложение для списка задач/],
]

const viewports = [[320, 568], [375, 667], [390, 844], [412, 915], [440, 956], [667, 375], [1440, 900]]
try {
  for (const [width, height] of viewports) {
    const mobile = width < 768
    const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, serviceWorkers: "block" })
    try {
      await context.addCookies([{ name: "malik-guest", value: "1", url: base, httpOnly: true }])
      // Test only the app under test. Model favicons and remote assets
      // must not make the layout test dependent on third-party services.
      const origin = new URL(base).origin
      await context.route("**/*", route => new URL(route.request().url()).origin === origin
        ? route.continue() : route.abort("blockedbyclient"))
      const unexpectedPosts = []
      await context.route(/\/api\/(?:stream|ai\/video|media\/video)(?:[/?]|$)/, route => {
        if (route.request().method() !== "POST") return route.fallback()
        unexpectedPosts.push(route.request().url())
        return route.abort()
      })
      const page = await context.newPage()
      await page.goto(base + "/dashboard", { timeout: 120_000, waitUntil: "domcontentloaded" })
      await page.locator("html[data-malik-chat-home='1']").waitFor({ state: "attached", timeout: 60_000 })
      await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" })

      const hero = page.locator(".thome-mobile-hero")
      const composer = page.locator(".thome-welcome > .thome-composer")
      const editor = composer.locator("textarea")
      await editor.waitFor()
      if (!mobile) {
        assert.equal(await hero.isVisible(), false, "the mobile hero must stay hidden on desktop")
        assert.ok(await page.locator("[data-titan-desktop-hero]").isVisible())
        const forge = page.locator('.titan-home-card[data-art="forge"]')
        const dialog = page.getByRole("dialog", { name: "FORGE IDE" })
        await editor.fill("Review my current file")
        await forge.click()
        await dialog.waitFor()
        await page.keyboard.press("Escape")
        await dialog.waitFor({ state: "hidden" })
        await forge.click()
        await dialog.getByRole("button", { name: "Открыть режим кода" }).click()
        await dialog.waitFor({ state: "hidden" })
        await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA")
        assert.equal(await editor.inputValue(), "Review my current file")
        assert.match(await editor.getAttribute("placeholder"), /вставьте код/)
        assert.deepEqual(unexpectedPosts, [])
        console.log(`PASS ${width}x${height}: desktop home`)
        continue
      }

      await page.locator("html[data-malik-mobile-viewport]").waitFor({ state: "attached" })
      assert.ok(await hero.getByRole("heading", { name: "Malik AI", exact: true }).isVisible())
      await composer.locator('textarea[placeholder="Что найти в интернете?"]').waitFor()
      const bounds = await page.evaluate(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect().toJSON()
        const composer = document.querySelector(".thome-welcome > .thome-composer")
        return {
          hero: rect(".thome-mobile-hero"), poster: rect(".thome-mobile-poster"), cards: rect(".thome-mobile-cards"),
          header: rect(".titan-topbar"), composer: composer.getBoundingClientRect().toJSON(),
          image: getComputedStyle(document.querySelector(".thome-mobile-poster"), "::before").backgroundImage,
          animation: getComputedStyle(composer).animationName, opacity: getComputedStyle(composer).opacity,
          editorFont: parseFloat(getComputedStyle(composer.querySelector("textarea")).fontSize),
          documentWidth: document.documentElement.scrollWidth,
        }
      })
      if (output) await page.screenshot({ path: path.join(output, `Malik-AI-${width}.png`) })
      assert.match(bounds.image, /malik-mobile-home-lunar-reference\.jpg/)
      assert.equal((await context.request.get(base + "/images/malik-mobile-home-lunar-reference.jpg")).status(), 200)
      assert.equal(bounds.animation, "none")
      assert.equal(bounds.opacity, "1")
      assert.ok(bounds.hero.y >= bounds.header.bottom - 1 && bounds.hero.bottom <= bounds.composer.top + 1)
      assert.ok(bounds.poster.y >= bounds.hero.y && bounds.poster.bottom <= bounds.composer.top + 1)
      assert.ok(bounds.cards.y >= bounds.poster.y && bounds.cards.bottom <= bounds.poster.bottom + 1)
      assert.ok(Math.abs(bounds.poster.x + bounds.poster.width / 2 - width / 2) < 1, "center the artwork")
      if (width < height) {
        assert.ok(Math.abs(bounds.poster.width / bounds.poster.height - 707 / 1042) < .005, "preserve the reference proportions")
        assert.ok(Math.abs(bounds.poster.y + bounds.poster.height / 2 - bounds.hero.y - bounds.hero.height / 2) < 1, "balance the artwork between the header and composer")
      }
      assert.ok(bounds.composer.bottom <= height - 6 && bounds.editorFont >= 16)
      assert.ok(bounds.documentWidth <= width + 1)
      for (const selector of [".thome-plus-button", ".malik-model-selector__trigger", ".thome-voice-entry"]) {
        const box = await composer.locator(selector).boundingBox()
        assert.ok(box.width >= 44 && box.height >= 44, `usable touch target for ${selector}`)
        assert.ok(box.y + box.height <= bounds.composer.bottom - 4, `${selector} must fit inside the composer`)
      }

      for (const [name, expected] of examples) {
        const action = hero.getByRole("button", { name })
        const box = await action.boundingBox()
        assert.ok(box && box.width >= 44 && box.height >= 44)
        await action.tap()
        assert.match(await editor.inputValue(), expected)
        assert.equal(await editor.evaluate(field => field === document.activeElement), true, "focus the editor")
        assert.equal(await page.getByRole("button", { name: "Отправить запрос" }).isEnabled(), true)
        assert.ok(Math.abs((await composer.boundingBox()).y - bounds.composer.y) < 1, "a preset must not move the composer")
      }
      const draft = "Пользователь может изменить готовый промпт"
      await editor.fill(draft)
      // A preset tapped with a custom draft shows feedback. Check this BEFORE
      // simulating the keyboard: a notice in the flex flow can move the poster
      // even on browsers where opening the keyboard doesn't resize the page.
      for (const [name, message] of [[/Malik Motion/, /очистите поле/], [/FORGE IDE/, /режим кода/]]) {
        await hero.getByRole("button", { name }).tap()
        assert.equal(await editor.inputValue(), draft)
        const hint = page.getByRole("status").filter({ hasText: message })
        await hint.waitFor({ state: "visible" })
        const poster = await hero.locator(".thome-mobile-poster").boundingBox()
        const current = await composer.boundingBox()
        for (const [box, initial] of [[poster, bounds.poster], [current, bounds.composer]]) {
          assert.ok(["x", "y", "width", "height"].every(key => Math.abs(box[key] - initial[key]) < 1.5),
            `a ${name} notice must not shift or resize the poster or composer`)
        }
        const status = await hint.boundingBox()
        assert.ok(status.y >= bounds.header.bottom && status.y + status.height <= bounds.cards.y,
          "the notice must not cover the header, shortcut targets or composer")
      }
      assert.match(await editor.getAttribute("placeholder"), /вставьте код/)

      const measureKeyboard = () => {
        const viewport = window.visualViewport
        const posterArt = getComputedStyle(document.querySelector(".thome-mobile-poster"), "::before")
        const select = sel => {
          const el = document.querySelector(sel)
          if (!el) return null
          const { top, bottom, width, height } = el.getBoundingClientRect()
          const { display, position, overflow, gridTemplateRows } = getComputedStyle(el)
          return { top, bottom, width, height, display, position, overflow, gridTemplateRows, scrollTop: el.scrollTop }
        }
        return {
          viewport: { height: viewport.height, offsetTop: viewport.offsetTop, pageTop: viewport.pageTop, scrollY },
          art: { width: parseFloat(posterArt.width), height: parseFloat(posterArt.height), background: posterArt.backgroundImage },
          root: select("#malik-root"), header: select(".titan-topbar"),
          row: select(".malik-main-column > div:has(> main .thome-mobile-hero)"), main: select("main"),
          hero: select(".thome-mobile-hero"), poster: select(".thome-mobile-poster"),
          cards: select(".thome-mobile-cards"), composer: select(".thome-welcome > .thome-composer"),
        }
      }
      if (width === 440) {
        // iOS can pan and resize only the visual viewport while 100dvh stays tall.
        await editor.blur()
        await editor.tap()
        assert.equal(await page.locator(".malik-field-ghost").count(), 0)
        assert.equal(await editor.evaluate(field => getComputedStyle(field).opacity), "1")
        assert.equal(await editor.evaluate(field => field === document.activeElement), true)
        const visible = { top: 300, height: 566 }
        // Sample intermediate iOS keyboard sizes and a change of keyboard
        // language while editing. No frame should place the input on the art.
        for (const frame of [{ top: 36, height: 882 }, { top: 140, height: 723 }, { top: 290, height: 603 }, visible]) {
          const geometry = await page.evaluate(async ({ top, height }) => {
            const viewport = window.visualViewport
            Object.defineProperties(viewport, {
              height: { configurable: true, value: height },
              offsetTop: { configurable: true, value: top },
              pageTop: { configurable: true, value: top },
            })
            viewport.dispatchEvent(new Event("resize"))
            viewport.dispatchEvent(new Event("scroll"))
            await new Promise(resolve => requestAnimationFrame(resolve))
            const box = sel => document.querySelector(sel).getBoundingClientRect()
            return {
              poster: box(".thome-mobile-poster").bottom,
              hero: box(".thome-mobile-hero").bottom,
              dock: box(".thome-welcome > .thome-composer").top,
              bottom: box(".thome-welcome > .thome-composer").bottom,
            }
          }, frame)
          assert.ok(geometry.hero <= geometry.dock + 1 && geometry.poster <= geometry.dock + 1 && geometry.bottom <= frame.top + frame.height)
        }
        await page.locator('html[data-malik-keyboard="open"]').waitFor({ state: "attached" })
        assert.equal(await page.evaluate(() => window.innerHeight), height)
        // The actual editor must stay inside the composer, including during a pan.
        await page.waitForFunction(({ top, height }) => {
          const composer = document.querySelector(".thome-welcome > .thome-composer")?.getBoundingClientRect()
          const field = document.querySelector(".thome-welcome > .thome-composer textarea")?.getBoundingClientRect()
          const gap = top + height - (composer?.bottom ?? 0)
          return composer && field && gap >= 6 && gap <= 24 && field.top >= composer.top && field.bottom <= composer.bottom &&
            !document.querySelector(".malik-field-ghost")
        }, visible, { timeout: 5000 }).catch(async error => {
          console.error("panned keyboard geometry", JSON.stringify(await page.evaluate(measureKeyboard)))
          throw error
        })
        const keyboardHome = await page.evaluate(measureKeyboard)
        console.log("panned keyboard geometry", JSON.stringify(keyboardHome))
        assert.ok(keyboardHome.art.width > 0 && keyboardHome.art.height > 0, "the lunar artwork must remain visible")
        assert.match(keyboardHome.art.background, /malik-mobile-home-lunar-reference\.jpg/)
        assert.ok(Math.abs(keyboardHome.header.top - visible.top - bounds.header.y) < 1.5)
        assert.ok(keyboardHome.hero.top >= keyboardHome.header.bottom - 1 && keyboardHome.hero.bottom <= keyboardHome.composer.top + 1)
        assert.ok(Math.abs(keyboardHome.poster.width - bounds.poster.width) < 1.5 && Math.abs(keyboardHome.poster.height - bounds.poster.height) < 1.5, "opening the keyboard must never shrink the original artwork")
        assert.ok(keyboardHome.poster.bottom <= keyboardHome.composer.top + 1, "poster must not sit behind input")
        assert.ok(keyboardHome.hero.overflow.includes("auto"), "the clipped artwork can be scrolled inside its own viewport")
        assert.ok(keyboardHome.cards.bottom <= keyboardHome.composer.top, "shortcuts must stay reachable")
        assert.ok(Math.abs(keyboardHome.poster.width / keyboardHome.poster.height - 707 / 1042) < .005)
        assert.ok(Math.abs(keyboardHome.art.width - keyboardHome.poster.width) <= 1, "the artwork fills the poster width")
        assert.ok(keyboardHome.composer.bottom <= visible.top + visible.height - 6, "the composer must stay above the keyboard")
        assert.ok(visible.top + visible.height - keyboardHome.composer.bottom <= 24, "no empty gap between composer and keyboard")
        assert.equal(await editor.evaluate(field => field === document.activeElement), true)
        await editor.fill("Ввожу запрос с открытой клавиатурой")
        if (output) await page.screenshot({
          path: path.join(output, "Malik-AI-440-keyboard.png"),
          clip: { x: 0, y: visible.top, width, height: visible.height },
        })
        // The entire unscaled poster remains available: scroll only its pane,
        // then return to the original bottom-aligned shortcut targets.
        await hero.evaluate(el => { el.scrollTop = -el.scrollHeight })
        await page.waitForFunction(() => {
          const pane = document.querySelector(".thome-mobile-hero")
          const art = document.querySelector(".thome-mobile-poster")
          return Math.abs(pane.getBoundingClientRect().top - art.getBoundingClientRect().top) <= 1.5
        })
        assert.equal(await editor.evaluate(field => field === document.activeElement), true)
        await hero.evaluate(el => { el.scrollTop = 0 })
        await page.waitForFunction(() => {
          const pane = document.querySelector(".thome-mobile-hero")
          const cards = document.querySelector(".thome-mobile-cards")
          return cards.getBoundingClientRect().bottom <= pane.getBoundingClientRect().bottom
        })
        await editor.blur()
        await page.evaluate(() => {
          const viewport = window.visualViewport
          delete viewport.height
          delete viewport.offsetTop
          delete viewport.pageTop
          viewport.dispatchEvent(new Event("resize"))
        })
        await page.locator('html[data-malik-keyboard="closed"]').waitFor({ state: "attached" })
        const restored = await hero.locator(".thome-mobile-poster").boundingBox()
        assert.ok(Math.abs(restored.height - bounds.poster.height) < 1 && Math.abs(restored.y - bounds.poster.y) < 1)
        assert.equal(await editor.inputValue(), "Ввожу запрос с открытой клавиатурой")
      }

      if (width === 390) {
        await page.setViewportSize({ width, height: height - 310 })
        await page.locator('html[data-malik-keyboard="open"]').waitFor({ state: "attached" })
        await page.waitForFunction(() => {
          const viewport = window.visualViewport
          const field = document.querySelector(".thome-welcome > .thome-composer")
          const gap = viewport.offsetTop + viewport.height - field.getBoundingClientRect().bottom
          return viewport.height <= 535 && gap >= 6 && gap <= 24
        }, undefined, { timeout: 5000 }).catch(async error => {
          console.error("resized keyboard geometry", JSON.stringify(await page.evaluate(measureKeyboard)))
          throw error
        })
        const openPoster = await page.evaluate(() => document.querySelector(".thome-mobile-poster").getBoundingClientRect().toJSON())
        const openCards = await page.evaluate(() => document.querySelector(".thome-mobile-cards").getBoundingClientRect().toJSON())
        const dock = await composer.boundingBox()
        const openHero = await hero.boundingBox()
        assert.ok(openHero.y >= bounds.header.bottom - 1 && openHero.y + openHero.height <= dock.y + 1 && openPoster.bottom <= dock.y + 1)
        assert.ok(Math.abs(openPoster.width - bounds.poster.width) < 1.5 && Math.abs(openPoster.height - bounds.poster.height) < 1.5)
        assert.ok(Math.abs(openPoster.width / openPoster.height - 707 / 1042) < .005)
        assert.ok(openCards.bottom <= dock.y && openCards.height >= 44)
        await editor.blur()
        await page.setViewportSize({ width, height })
        await page.locator('html[data-malik-keyboard="closed"]').waitFor({ state: "attached" })
        assert.equal(await hero.getByRole("button", { name: /Malik Motion/ }).isVisible(), true)

        const plus = composer.getByRole("button", { name: "Добавить в сообщение" })
        await plus.tap()
        assert.equal(await plus.getAttribute("aria-expanded"), "true")
        await page.locator("#malik-composer-tools").waitFor()
        await page.keyboard.press("Escape")
        await page.locator("#malik-composer-tools").waitFor({ state: "hidden" })
        assert.equal(await plus.getAttribute("aria-expanded"), "false")
        const model = composer.locator(".malik-model-selector__trigger")
        await model.tap()
        await page.getByRole("menu", { name: "AI models" }).waitFor()
        await page.keyboard.press("Escape")
        await page.getByRole("menu", { name: "AI models" }).waitFor({ state: "hidden" })

        await composer.locator('input[type="file"][accept]').setInputFiles({
          name: "заметка.txt", mimeType: "text/plain", buffer: Buffer.from("Тест мобильного вложения"),
        })
        const removeAttachment = composer.getByRole("button", { name: "Убрать заметка.txt" })
        await removeAttachment.waitFor()
        const withAttachment = await composer.boundingBox()
        assert.ok(withAttachment.y + withAttachment.height <= height - 6)
        await removeAttachment.tap()
        await removeAttachment.waitFor({ state: "hidden" })

        await page.locator(".titan-topbar").getByRole("button", { name: "Новый чат", exact: true }).tap()
        assert.ok(await hero.getByRole("heading", { name: "Malik AI", exact: true }).isVisible())
        await page.reload({ waitUntil: "domcontentloaded" })
        await hero.waitFor()
        assert.ok(await composer.getByRole("button", { name: "Открыть голосовой режим" }).isVisible())
      }
      if ([390, 412, 440].includes(width)) {
        const shortHeight = height - 310
        for (let cycle = 1; cycle <= 20; cycle++) {
          await editor.tap()
          await page.setViewportSize({ width, height: shortHeight })
          await page.locator('html[data-malik-keyboard="open"]').waitFor({ state: "attached" })
          await page.waitForFunction(({ closed }) => {
            const composer = document.querySelector(".thome-welcome > .thome-composer")?.getBoundingClientRect()
            const poster = document.querySelector(".thome-mobile-poster")?.getBoundingClientRect()
            const header = document.querySelector(".titan-topbar")?.getBoundingClientRect()
            const cards = [...document.querySelectorAll(".thome-mobile-card")].map(el => el.getBoundingClientRect())
            const bottom = window.visualViewport?.height ?? window.innerHeight
            const near = (a, b) => Math.abs(a - b) < 1.5
            return composer && poster && header && cards.length === 3 &&
              near(header.top, closed.header.y) && near(header.height, closed.header.height) &&
              document.querySelector(".thome-mobile-hero").getBoundingClientRect().top >= header.bottom - 1 &&
              document.querySelector(".thome-mobile-hero").getBoundingClientRect().bottom <= composer.top + 1 &&
              poster.bottom <= composer.top + 1 && near(poster.width, closed.poster.width) && near(poster.height, closed.poster.height) &&
              Math.abs(poster.width / poster.height - 707 / 1042) < .005 &&
              cards.every(c => c.width >= 44 && c.height >= 44 && c.bottom <= composer.top &&
                document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2)?.closest(".thome-mobile-card")) &&
              [...document.querySelectorAll(".thome-mobile-card-detail")].every(detail => getComputedStyle(detail).display === "none") &&
              composer.height > 0 && composer.bottom <= bottom && bottom - composer.bottom <= 24
          }, { closed: bounds }, { timeout: 5000 }).catch(async error => {
            console.error(`cycle ${cycle} keyboard geometry`, JSON.stringify(await page.evaluate(measureKeyboard)))
            throw error
          })
          await editor.fill(`Keyboard cycle ${cycle}`)
          assert.equal(await editor.inputValue(), `Keyboard cycle ${cycle}`)
          if (output && cycle === 20) await page.screenshot({ path: path.join(output, `Malik-AI-${width}-cycle20-open.png`) })
          await editor.blur()
          await page.setViewportSize({ width, height })
          await page.locator('html[data-malik-keyboard="closed"]').waitFor({ state: "attached" })
          await page.waitForFunction(({ y, h }) => {
            const poster = document.querySelector(".thome-mobile-poster")?.getBoundingClientRect()
            return poster && Math.abs(poster.y - y) < 2 && Math.abs(poster.height - h) < 2
          }, { y: bounds.poster.y, h: bounds.poster.height }, { timeout: 5000 })
        }
        if (output) await page.screenshot({ path: path.join(output, `Malik-AI-${width}-cycle20-restored.png`) })
        console.log(`PASS ${width}x${height}: 20 keyboard viewport cycles`)
      }
      assert.deepEqual(unexpectedPosts, [], "card taps prepare a draft without sending or starting a render")
      console.log(`PASS ${width}x${height}: mobile layout, touch targets and editable presets`)
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
}
