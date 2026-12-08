/** Exercise the real Motion page with controlled render responses. */
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"

const deps = process.env.MALIK_BROWSER_QA_DEPS
const require = createRequire(deps ? resolve(deps, "package.json") : import.meta.url)
const { build } = require("esbuild")
const { chromium } = require(deps ? "playwright-core" : "playwright")
const app = resolve(import.meta.dirname, "..")
const fixture = await build({
  stdin: { resolveDir: app, loader: "tsx", contents: `
      import React from "react"
      import { createRoot } from "react-dom/client"
      import { flushSync } from "react-dom"
      import MotionPage from "./app/procedural-video/page"
      const root = createRoot(document.querySelector("#app"))
      window.unmountStudio = () => flushSync(() => root.unmount())
      root.render(<MotionPage />)
  ` },
  bundle: true, write: false, jsx: "automatic", tsconfig: resolve(app, "tsconfig.json"),
  define: { "process.env.NODE_ENV": '"production"' },
  ...(deps && { nodePaths: [resolve(deps, "node_modules")] }),
})
// A real MP4 can be supplied locally. The fallback validates only response
// handling and object URLs; it is not a decodable video or a playback test.
const bytes = process.env.MALIK_BROWSER_QA_MP4
  ? await readFile(process.env.MALIK_BROWSER_QA_MP4)
  : Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(1100)])
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }),
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
})
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 820 } })
  page.setDefaultTimeout(8000)
  await page.route("http://motion.test/", route => route.fulfill({ body: '<main id="app"></main>', contentType: "text/html" }))
  let call = 0
  let releaseFailure, releaseUnmount, markUnmountRequest
  const failure = new Promise(resolve => { releaseFailure = resolve })
  const unmount = new Promise(resolve => { releaseUnmount = resolve })
  const unmountRequest = new Promise(resolve => { markUnmountRequest = resolve })
  await page.route("http://motion.test/api/procedural-video", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { nativeHd: false } })
    const n = ++call
    const mp4 = (resolution, body) => route.fulfill({
      body, contentType: "video/mp4", headers: { "X-Motion-Resolution": resolution },
    })
    if (n === 1) return mp4("960x540", bytes)
    if (n === 2) {
      await failure
      return route.fulfill({ status: 503, json: { error: "Озвучка недоступна" } })
    }
    if (n === 3) return mp4("540x960", Buffer.alloc(1200))
    if (n === 4) return route.abort("failed")
    if (n === 5) return mp4("540x960", bytes)
    if (n === 6) {
      markUnmountRequest()
      await unmount
      return mp4("640x360", bytes).catch(() => {})
    }
    throw new Error("Unexpected extra render request")
  })
  await page.goto("http://motion.test/")
  await page.evaluate(() => {
    const original = window.fetch
    window.studioAborts = 0
    window.fetch = (url, options) => {
      if (url === "/api/procedural-video" && options?.method === "POST") {
        options.signal?.addEventListener("abort", () => { window.studioAborts++ }, { once: true })
      }
      return original(url, options)
    }
  })
  await page.addScriptTag({ content: fixture.outputFiles[0].text })
  const create = page.getByRole("button", { name: "Создать MP4" })
  const link = page.getByRole("link", { name: "Скачать MP4" })
  const alert = page.getByRole("alert")
  const blobSize = url => page.evaluate(async href => {
    try { return (await (await fetch(href)).blob()).size } catch { return 0 }
  }, url)

  await create.click()
  await page.getByText("Разрешение MP4: 960×540").waitFor()
  const previous = await link.getAttribute("href")
  assert.ok(previous?.startsWith("blob:"))
  assert.equal(await blobSize(previous), bytes.length)

  await create.click()
  const busy = page.getByRole("button", { name: /создаёт сцены/ })
  assert.equal(await busy.isDisabled(), true)
  assert.equal(await link.count(), 1, "keep the previous download visible while rendering")
  assert.equal(await link.getAttribute("href"), previous)
  assert.equal(await blobSize(previous), bytes.length)
  releaseFailure()
  await alert.getByText("Озвучка недоступна").waitFor()
  assert.equal(await link.getAttribute("href"), previous)

  await create.click()
  await alert.getByText("Сервер вернул повреждённый MP4").waitFor()
  assert.equal(await link.getAttribute("href"), previous)
  await create.click()
  await alert.waitFor()
  assert.equal(await link.getAttribute("href"), previous)
  assert.equal(await blobSize(previous), bytes.length)

  await create.click()
  await page.getByText("Разрешение MP4: 540×960").waitFor()
  const latest = await link.getAttribute("href")
  assert.ok(latest?.startsWith("blob:") && latest !== previous)
  assert.equal(await blobSize(latest), bytes.length)
  assert.equal(await blobSize(previous), 0)
  assert.equal(await alert.count(), 0)

  await create.click()
  await Promise.race([unmountRequest, new Promise((_, reject) => {
    setTimeout(() => reject(new Error("Unmount test: no pending POST reached the server")), 8000).unref()
  })])
  await page.evaluate(() => window.unmountStudio())
  assert.equal(await page.evaluate(() => window.studioAborts), 1)
  assert.equal(await blobSize(latest), 0)
  releaseUnmount()
  assert.equal(call, 6)
  console.log("PASS previous Motion export survives pending, 503, invalid body and network error; valid replacement and unmount revoke stale URLs")
} finally {
  await browser.close()
}
