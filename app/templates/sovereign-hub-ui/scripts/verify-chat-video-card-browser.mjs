/** React + Chromium fixture: renders the real card with controlled media metadata. */
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"

const require = createRequire(process.env.MALIK_BROWSER_QA_DEPS
  ? resolve(process.env.MALIK_BROWSER_QA_DEPS, "package.json") : import.meta.url)
const { build } = require("esbuild")
const { chromium } = require(process.env.MALIK_BROWSER_QA_DEPS ? "playwright-core" : "playwright")
const app = resolve(import.meta.dirname, "..")
const view = await readFile(resolve(app, "components/sovereign/chat-view.tsx"), "utf8")
const start = view.indexOf("function isProcessingStatus(")
const end = view.indexOf("function isWorldResearchPrompt(", start)
assert.ok(start > 0 && end > start)
const fixture = await build({
  stdin: {
    resolveDir: app, loader: "tsx", contents: `
      import React, { useEffect, useState } from "react"
      import { createRoot } from "react-dom/client"
      import { flushSync } from "react-dom"
      import { isRealVideoUrl, isImageLikeUrl, isDataSvgUrl } from "./lib/media/media-url"
      import { isMotionCaptionUrl, motionNarrationLabel } from "./lib/media/motion-quality"
      const Check = () => null, X = Check, Video = Check, Download = Check, Share = Check, Loader2 = Check
      const ImageGenerationMotion = Check
      const cn = (...parts) => parts.join(" ")
      ${view.slice(start, end)}
      const root = createRoot(document.querySelector("#app"))
      window.setMedia = media => flushSync(() => root.render(<GeminiMediaGenerationCard media={media}/>))
    `,
  },
  bundle: true, write: false, define: { "process.env.NODE_ENV": '"production"' },
  ...(process.env.MALIK_BROWSER_QA_DEPS && { nodePaths: [resolve(process.env.MALIK_BROWSER_QA_DEPS, "node_modules")] }),
})
const browser = await chromium.launch({
  headless: true, ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }),
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
})
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 820 } })
  const sample = process.env.MALIK_BROWSER_QA_MP4 ? await readFile(process.env.MALIK_BROWSER_QA_MP4) : ""
  await page.route("http://motion.test/", route => route.fulfill({ body: '<main id="app"></main>', contentType: "text/html" }))
  await page.route("http://motion.test/rendered.mp4", route => route.fulfill({ body: sample, status: 200, contentType: "video/mp4" }))
  await page.goto("http://motion.test/")
  await page.addScriptTag({ content: fixture.outputFiles[0].text })

  await page.evaluate(() => window.setMedia({ id: "missing", kind: "video", provider: "Malik Motion", status: "ready" }))
  assert.match(await page.getByRole("alert").textContent(), /не вернул ссылку на видео/)
  assert.equal(await page.locator("[data-malik-video-motion]").getAttribute("aria-busy"), "false")

  for (const variant of [
    { id: "music", motionFormat: { audio: true } },
    { id: "missing-track", motionFormat: { audio: false }, motionNarrationLocale: "ru-RU" },
    { id: "unknown-locale", motionFormat: { audio: true }, motionNarrationLocale: "unknown" },
  ]) {
    await page.evaluate(media => window.setMedia({
      kind: "video", provider: "Malik Motion", status: "ready", url: "/rendered.mp4", ...media,
    }), variant)
    assert.equal(await page.getByText(/озвучка/).count(), 0)
  }

  await page.evaluate(() => window.setMedia({
    id: "available", kind: "video", provider: "Malik Motion", status: "ready", url: "/rendered.mp4",
    motionFormat: { fps: 15, audio: true }, motionNarrationLocale: "ru-RU", motionCaptions: {
      vtt: "/api/media/asset/321dc618-8f08-4eb4-8565-a4dafb1ae555?file=motion.vtt",
      ass: "https://elsewhere.example/motion.ass",
    },
  }))
  if (!sample) await page.locator("video").evaluate(video => {
    for (const [field, value] of Object.entries({ videoWidth: 1080, videoHeight: 1920, duration: 6 })) {
      Object.defineProperty(video, field, { value, configurable: true })
    }
    video.dispatchEvent(new Event("loadedmetadata"))
  })
  await page.getByText("1080×1920", { exact: true }).waitFor()
  assert.equal(await page.getByText("1920p", { exact: true }).count(), 0)
  assert.equal(await page.getByText("15 FPS", { exact: true }).count(), 1)
  assert.equal(await page.getByText("Malik Motion · Русская озвучка", { exact: true }).count(), 1)
  assert.equal(await page.getByRole("link", { name: "Скачать субтитры VTT" }).getAttribute("download"), "malik-motion.vtt")
  assert.equal(await page.getByRole("link", { name: "Скачать субтитры ASS" }).count(), 0)
  if (sample) {
    await page.locator("video").evaluate(video => { video.muted = true; return video.play() })
    await page.waitForFunction(() => document.querySelector("video").currentTime >= .1, undefined, { timeout: 8000 })
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  assert.equal(await page.getByRole("link", { name: "Скачать субтитры VTT" }).isVisible(), true)
  console.log("PASS missing final MP4 is terminal; portrait metadata displays pixel dimensions and only confirmed narration gets a language badge")
} finally {
  await browser.close()
}
