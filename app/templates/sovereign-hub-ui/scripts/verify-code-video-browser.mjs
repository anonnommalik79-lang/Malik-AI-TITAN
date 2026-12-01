import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import { execFileSync } from "node:child_process"
import { resolve, join } from "node:path"
import { cases } from "./fixtures/code-video.mjs"

const base = process.env.MALIK_QA_BASE_URL ?? "http://127.0.0.1:3018"
const out = resolve(process.argv[2] || "audit-results/code-video")
const { chromium } = createRequire(import.meta.url)(process.env.MALIK_QA_PLAYWRIGHT_PATH || "playwright")
const browser = await chromium.launch({
  executablePath: process.env.MALIK_QA_CHROMIUM_EXECUTABLE,
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-dev-shm-usage"],
})

const output = []
let userNumber = 1

async function setup(phone = false, recorder = false) {
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    isMobile: phone, hasTouch: phone, acceptDownloads: true,
    extraHTTPHeaders: { "x-real-ip": `192.0.2.${userNumber++}` },
  })
  await context.addCookies([{ name: "malik-guest", value: "1", url: base }])
  await context.addInitScript(({ recorder }) => {
    if (recorder) Object.defineProperty(window, "VideoEncoder", { value: undefined })
    const hideBadge = () => {
      const style = document.createElement("style")
      style.textContent = "nextjs-portal{display:none!important}"
      document.documentElement.append(style)
    }
    if (document.documentElement) hideBadge()
    else document.addEventListener("DOMContentLoaded", hideBadge, { once: true })
  }, { recorder })
  const page = await context.newPage()
  const generation = []
  page.on("request", request => {
    if (request.method() !== "POST") return
    const path = new URL(request.url()).pathname
    if (/^\/api\/(?:code-video|stream|ai\/image|media\/|os\/flows)/.test(path)) generation.push(path)
  })
  page.on("response", async response => {
    if (new URL(response.url()).pathname === "/api/code-video" && !response.ok()) {
      console.error("Code-video HTTP", response.status(), await response.text().catch(() => ""))
    }
  })
  page.on("pageerror", error => console.error("Browser page error", error.message))
  if (process.env.MALIK_QA_LOG_CONSOLE === "1") page.on("console", msg => console.log(msg.type(), msg.text().slice(0, 200)))
  await page.goto(base + "/dashboard", { waitUntil: "domcontentloaded", timeout: 180_000 })
  const home = page.locator(".thome-composer textarea:visible").first()
  await home.waitFor({ timeout: 120_000 })
  return { context, page, home, generation }
}

async function send(page, field, message) {
  await field.fill(message)
  await field.press("Enter")
  const card = page.locator(".mcv-card").last()
  await card.waitFor({ timeout: 45_000 })
  return card
}

async function waitForVideo(card) {
  const video = card.locator("video")
  await video.or(card.getByRole("alert")).waitFor({ timeout: 180_000 })
  assert.equal(await card.getByRole("alert").count(), 0, await card.innerText())
  await video.evaluate(element => new Promise((resolve, reject) => {
    if (element.readyState >= 2) return resolve()
    element.addEventListener("loadeddata", resolve, { once: true })
    element.addEventListener("error", reject, { once: true })
    element.preload = "auto"
  }))
  return video
}

async function collect(page, card, id, assertMetadata) {
  const video = await waitForVideo(card)
  await video.evaluate(async element => {
    element.muted = true
    await element.play()
    await new Promise(resolve => element.addEventListener("timeupdate", resolve, { once: true }))
    element.pause()
    if (element.currentTime === 0) throw new Error("The in-chat player did not advance.")
  })
  const folder = join(out, id)
  await mkdir(folder, { recursive: true })
  const download = page.waitForEvent("download")
  await card.getByRole("link", { name: "Скачать MP4" }).click()
  const file = join(folder, `${id}.mp4`)
  await (await download).saveAs(file)
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_streams", "-show_format", "-of", "json", file], { encoding: "utf8" }))
  const stream = probe.streams[0]
  const previews = await card.locator(".mcv-frame").evaluateAll(async nodes => Promise.all(nodes.map(async node => {
    const img = node.querySelector("img")
    await img.decode()
    const data = await fetch(node.href).then(response => response.blob())
    const base64 = await new Promise(resolve => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(",")[1])
      reader.readAsDataURL(data)
    })
    return { base64, width: img.naturalWidth, height: img.naturalHeight, timestamp: node.innerText }
  })))
  assert.ok(previews.length >= 3 && previews.length <= 4, "expected 3–4 full-size preview frames")
  for (const [i, preview] of previews.entries()) {
    assert.equal(preview.width, stream.width)
    assert.equal(preview.height, stream.height)
    await writeFile(join(folder, `frame-${i + 1}.png`), Buffer.from(preview.base64, "base64"))
  }
  await card.screenshot({ path: join(folder, "chat.png") })
  const metadata = { id, width: stream.width, height: stream.height, fps: stream.avg_frame_rate, seconds: Number(stream.duration),
    frames: Number(stream.nb_frames), codec: stream.codec_name, previewTimes: previews.map(item => item.timestamp) }
  assert.equal(probe.format.format_name.includes("mp4"), true)
  assert.equal(metadata.fps, "30/1")
  assertMetadata(metadata)
  console.log("PASS", JSON.stringify(metadata))
  return metadata
}

try {
  for (const item of cases) {
    if (process.env.MALIK_QA_VIDEO_CASE && item.id !== process.env.MALIK_QA_VIDEO_CASE) continue
    const { context, page, home, generation } = await setup(item.id === "malik-ai", process.env.MALIK_QA_FORCE_RECORDER === "1")
    try {
      if (item.id === "ton-618" || item.id === "malik-ai") {
        await page.locator(".thome-plus-button:visible").first().click()
        await page.getByRole("menuitemcheckbox", { name: /Видео кодом/ }).click()
        assert.match(await home.getAttribute("placeholder"), /видео/i)
      }
      const card = await send(page, home, item.prompt)
      output.push(await collect(page, card, item.id, itemData => {
        const [w, h] = item.aspect === "16:9" ? [1920, 1080] : item.aspect === "1:1" ? [1080, 1080] : [1080, 1920]
        assert.equal(itemData.width, w)
        assert.equal(itemData.height, h)
        assert.equal(itemData.seconds, item.seconds)
        assert.equal(itemData.frames, item.seconds * 30)
      }))
      assert.ok(generation.every(path => path === "/api/code-video"), generation.join(", "))
      assert.equal(generation.length, item.id === "football" ? 3 : 2, item.id)
      if (item.id === "ton-618" && !process.env.MALIK_QA_VIDEO_CASE) {
        // The answer and editable project survive a dashboard reload.
        await page.reload({ waitUntil: "domcontentloaded" })
        const original = page.locator(".mcv-card").last()
        await waitForVideo(original)
        const revisionPlan = page.waitForRequest(q => q.url().endsWith("/api/code-video") && q.postDataJSON()?.previous)
        const chatField = page.locator("[data-composer] textarea:visible").first()
        await chatField.fill("замени 2-ю сцену")
        await chatField.press("Enter")
        assert.ok((await revisionPlan).postDataJSON().previous.code.s1)
        const revised = page.locator(".mcv-card").nth(1)
        await waitForVideo(revised)
        assert.equal(await page.locator(".mcv-card video").count(), 2)
        console.log("PASS reload, saved project and targeted scene revision")
      }
      if (item.id === "malik-ai" && !process.env.MALIK_QA_VIDEO_CASE) {
        const chatField = page.locator("[data-composer] textarea:visible").first()
        await chatField.fill(item.prompt)
        await chatField.press("Enter")
        const pending = page.locator(".mcv-card").last()
        await pending.getByRole("button", { name: "Отменить", exact: true }).click()
        await pending.getByText("Рендер остановлен.").waitFor()
        assert.equal(await pending.locator("video").count(), 0)
        console.log("PASS mobile cancellation")
      }
    } finally { await context.close() }
  }
} finally {
  await browser.close()
  await mkdir(out, { recursive: true })
  await writeFile(join(out, "metadata.json"), JSON.stringify(output, null, 2) + "\n")
}
