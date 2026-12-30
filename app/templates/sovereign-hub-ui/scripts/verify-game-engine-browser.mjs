// The three acceptance games in a real browser (Chromium with WebGL through
// Playwright): each page is built by the studio pipeline, served locally,
// started with its Play button and controlled with the keyboard and mouse.
// Not part of the Render build — it needs Chromium. The installed three.js is
// served at the CDN URL during the test so rendering and outages are repeatable.
//   MALIK_QA_PLAYWRIGHT_PATH   path to playwright or playwright-core
//   MALIK_QA_CHROMIUM_EXECUTABLE   a Chromium binary (optional)
import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { createRequire } from "node:module"
import config from "../next.config.mjs"
import { workTestLoader } from "./work-test-loader.mjs"
import { BATTLE_ROYALE, PLATFORMER_2D, PROMPT_A, PROMPT_B, PROMPT_C, RUNNER_3D } from "./game-acceptance-fixtures.mjs"

const require = createRequire(import.meta.url)
const playwright = require(process.env.MALIK_QA_PLAYWRIGHT_PATH || "playwright")
const load = workTestLoader()
const { buildGame } = load("lib/games/studio.ts")
const { smokeRunGame } = load("lib/games/smoke.ts")
const { LOGIC_START, LOGIC_END } = load("lib/games/author.ts")
const { THREE_CDN } = load("lib/games/runtime-3d.ts")
const { buildCanvasSrcDoc } = load("lib/canvas-preview.ts")
const three = fs.readFileSync(path.join(path.dirname(require.resolve("three")), "three.min.js"))
const csp = (await config.headers())[0].headers.find(({ key }) => key === "Content-Security-Policy").value
const shots = process.env.MALIK_QA_SHOTS || ""

async function page(prompt, fixture) {
  let calls = 0
  const result = await buildGame({ prompt, model: async () => (++calls === 1 ? "{}" : `${LOGIC_START}\n${fixture}\n${LOGIC_END}`), smoke: (plan, logic) => smokeRunGame(plan, logic, { budgetMs: 6000 }), polishUntil: Date.now() - 1 })
  assert.equal(result.ok, true, JSON.stringify(result.qa))
  return result.html
}

const pages = { "/a.html": await page(PROMPT_A, BATTLE_ROYALE), "/b.html": await page(PROMPT_B, RUNNER_3D), "/c.html": await page(PROMPT_C, PLATFORMER_2D) }
const quiz = await buildGame({ prompt: "сделай игру на учебу прогромирования", model: async () => null, smoke: (plan, logic) => smokeRunGame(plan, logic) })
assert.equal(quiz.qa.run.status, "pass", JSON.stringify(quiz.qa))
pages["/preview.html"] = '<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><iframe id="preview" sandbox="allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock" style="width:100vw;height:100vh;border:0"></iframe></body></html>'
const server = http.createServer((req, res) => {
  if (req.url === "/favicon.ico") { res.writeHead(204); res.end(); return }
  if (req.url === "/three.min.js" || req.url.startsWith("/fonts/")) {
    const script = req.url === "/three.min.js"
    res.writeHead(200, { "content-type": script ? "application/javascript" : "text/css", "access-control-allow-origin": "*" })
    res.end(script ? three : "")
    return
  }
  if (req.url === "/offline-three.js") {
    res.writeHead(200, { "content-type": "application/javascript", "access-control-allow-origin": "*" })
    res.end("/* The asset response did not provide the library. */")
    return
  }
  const html = pages[req.url]; res.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8", "content-security-policy": csp }); res.end(html || "")
})
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
const base = `http://127.0.0.1:${server.address().port}`
const browser = await playwright.chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"], ...(process.env.MALIK_QA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.MALIK_QA_CHROMIUM_EXECUTABLE } : {}) })
let failures = 0
async function check(name, run, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce", ...options.device })
  const tab = await context.newPage()
  await context.route("https://fonts.googleapis.com/**", (route) => route.fulfill({ contentType: "text/css", body: "", headers: { "access-control-allow-origin": "*" } }))
  await context.route(THREE_CDN, (route) =>
    route.fulfill({ contentType: "application/javascript", body: three, headers: { "access-control-allow-origin": "*" } }))
  const errors = []
  tab.on("pageerror", (error) => errors.push(String(error)))
  tab.on("console", (message) => {
    if (message.type() === "error" && !(options.noWebGL && /Error creating WebGL context/.test(message.text()))) {
      const source = message.location().url
      errors.push(/^https?:/.test(source) ? `${new URL(source).origin} ${message.text()}` : message.text())
    }
  })
  if (options.noWebGL) await tab.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return /webgl/.test(kind) ? null : original.call(this, kind, ...args)
    }
  })
  try {
    await run(tab)
    assert.deepEqual(errors, [], "no JavaScript errors in the page")
    console.log(`  ok  ${name}`)
  } catch (error) {
    failures++
    console.log(`  FAIL ${name}\n       ${String(error && error.message || error).split("\n").slice(0, 6).join("\n       ")}`)
  } finally {
    if (shots) await tab.screenshot({ path: path.join(shots, `${name.slice(0, 1).toLowerCase()}.png`) }).catch(() => {})
    await context.close()
  }
}
const play = async (tab) => {
  await tab.click("button[data-act=play]")
  await tab.waitForTimeout(1500)
}
const qa = (tab) => tab.evaluate(() => window.MalikGame.qa())

async function preview(tab, html) {
  await tab.goto(`${base}/preview.html`)
  // In some Chromium versions sandboxed srcdoc requests escape Playwright's
  // context routes. Serve the same test assets from our loopback server.
  const local = html.replaceAll(THREE_CDN, base + "/three.min.js")
    .replaceAll("https://fonts.googleapis.com/", base + "/fonts/")
  await tab.evaluate((src) => {
    const frame = document.getElementById("preview")
    window.gameEvents = []
    window.addEventListener("message", (event) => {
      if (event.source === frame.contentWindow) window.gameEvents.push(event.data)
    })
    frame.srcdoc = src
  }, buildCanvasSrcDoc(local))
  return tab.frameLocator("#preview")
}

await check("A — 3D battle royale renders, moves, shoots and runs its bots", async (tab) => {
  await tab.goto(`${base}/a.html`, { waitUntil: "load" })
  await tab.waitForFunction(() => window.THREE && window.MalikGame && window.MalikGame.qa, null, { timeout: 30000 })
  await play(tab)
  const first = await qa(tab)
  assert.equal(first.state, "playing")
  assert.ok(first.drawCalls > 20 && first.triangles > 5000, `rendered ${first.drawCalls} draw calls, ${first.triangles} triangles`)
  assert.ok(first.bots >= 12 && first.meshes > 100, `${first.bots} bots, ${first.meshes} meshes`)
  await tab.mouse.move(640, 360)
  await tab.keyboard.down("KeyW")
  await tab.waitForFunction(({ x, z }) => {
    const now = window.MalikGame.qa().player
    return Math.hypot(now.x - x, now.z - z) > 2
  }, first.player, { timeout: 10000 })
  await tab.keyboard.up("KeyW")
  await tab.mouse.down()
  await tab.waitForFunction((shots) => window.MalikGame.qa().shots > shots, first.shots, { timeout: 10000 })
  await tab.mouse.up()
  const second = await qa(tab)
  const moved = Math.hypot(second.player.x - first.player.x, second.player.z - first.player.z)
  assert.ok(moved > 2, `the hero walked ${moved.toFixed(1)} m`)
  assert.ok(second.shots > first.shots, `fired ${second.shots - first.shots} shots`)
  assert.ok(second.frames > first.frames + 5, `the loop keeps running (${second.frames - first.frames} frames on software WebGL)`)
  const hud = await tab.evaluate(() => ({ health: !document.getElementById("hud-health").hidden, ammo: document.getElementById("hud-ammo").textContent, alive: document.getElementById("hud-alive").textContent, map: !document.getElementById("hud-map").hidden }))
  assert.ok(hud.health && /\d+ \/ \d+/.test(hud.ammo) && /\d/.test(hud.alive) && hud.map, JSON.stringify(hud))
})

await check("B — 3D endless runner renders, switches lanes and scores", async (tab) => {
  await tab.goto(`${base}/b.html`, { waitUntil: "load" })
  await tab.waitForFunction(() => window.THREE && window.MalikGame && window.MalikGame.qa, null, { timeout: 30000 })
  await play(tab)
  const waitForLane = (min, max) => tab.waitForFunction(([left, right]) => {
    const runner = window.MalikGame.core.api.scene.children.find((object) => object.userData?.limbs)
    return runner?.position.x >= left && runner.position.x <= right
  }, [min, max], { timeout: 10000 })
  const first = await qa(tab)
  assert.ok(first.drawCalls > 10, `rendered ${first.drawCalls} draw calls`)
  await tab.keyboard.press("ArrowLeft")
  await waitForLane(-6, -2)
  await tab.keyboard.press("ArrowRight")
  await waitForLane(-.9, .9)
  await tab.keyboard.press("ArrowRight")
  await waitForLane(2, 6)
  const later = await qa(tab)
  assert.ok(later.score > 0 || later.state === "over", `score ${later.score}, state ${later.state}`)
})

await check("C — 2D platformer draws, runs and jumps", async (tab) => {
  await tab.goto(`${base}/c.html`, { waitUntil: "load" })
  await play(tab)
  const pixels = () => tab.evaluate(() => { const c = document.getElementById("game"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let h = 0, distinct = new Set(); for (let i = 0; i < d.length; i += 97) { h = (h * 31 + d[i]) | 0; distinct.add(d[i] >> 4) } return { h, distinct: distinct.size } })
  const before = await pixels()
  assert.ok(before.distinct > 4, "the canvas is drawn, not blank")
  await tab.keyboard.down("ArrowRight"); await tab.keyboard.press("ArrowUp"); await tab.waitForTimeout(1200); await tab.keyboard.up("ArrowRight")
  const after = await pixels()
  assert.notEqual(after.h, before.h, "the picture changes as the hero runs")
})

await check("D — a phone can answer, read the feedback, finish and restart a programming quiz", async (tab) => {
  const frame = await preview(tab, quiz.html)
  await frame.locator("[data-act=play]").tap()
  const box = await frame.locator("#game").boundingBox()
  const tap = (x, y) => tab.touchscreen.tap(box.x + box.width * x / 700, box.y + box.height * y / 790)
  const status = (value) => frame.locator("#hud-status").filter({ hasText: value }).waitFor({ state: "visible", timeout: 4500 })
  await tap(220, 383)
  await status("Верно")
  assert.equal(await frame.locator("#hud-score").textContent(), "10")
  await tap(220, 735)
  await status("2 / 6")
  await tap(220, 383)
  await status("Разбор ответа")
  assert.equal(await frame.locator("#hud-score").textContent(), "10")
  for (let index = 3; index <= 6; index++) {
    await tap(220, 735)
    await status(`${index} / 6`)
    await tap(220, 310)
    await frame.locator("#hud-status").filter({ hasText: /Верно|Разбор ответа/ }).waitFor({ state: "visible" })
  }
  await tap(220, 735)
  await frame.locator("[data-act=restart]").tap()
  await status("1 / 6")
  assert.equal(await frame.locator("#hud-score").textContent(), "0")
}, { device: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } })

async function checkCompatible(tab, html = pages["/b.html"]) {
  const frame = await preview(tab, html)
  if (html.includes(THREE_CDN)) {
    const game = tab.frames().find(item => item.parentFrame() === tab.mainFrame())
    assert.ok(game)
    await game.waitForFunction(() => typeof window.THREE?.WebGLRenderer === "function", null, { timeout: 10000 })
  }
  const compatible = frame.frameLocator("iframe[title]")
  const playButton = compatible.locator("[data-act=play]")
  await playButton.waitFor({ state: "visible", timeout: 20000 })
  const button = await playButton.boundingBox()
  assert.ok(button && button.width > 10)
  await tab.mouse.click(button.x + button.width / 2, button.y + button.height / 2)
  await tab.waitForFunction(() => window.gameEvents.some((event) => event.type === "malik-game-ready" && event.compatibility === true))
  const canvas = compatible.locator("#game")
  assert.ok((await canvas.boundingBox()).height > 100)
  await tab.keyboard.down("ArrowRight")
  await tab.waitForTimeout(350)
  await tab.keyboard.up("ArrowRight")
  assert.ok(await compatible.locator("#hud").isVisible())
}
await check("E — the real preview runs the compatible game when the CDN yields no library", async (tab) => {
  const withoutThree = pages["/b.html"].replace(THREE_CDN, `${base}/offline-three.js`)
  assert.notEqual(withoutThree, pages["/b.html"])
  await checkCompatible(tab, withoutThree)
})
await check("F — the real preview runs the compatible game with WebGL unavailable", checkCompatible, { noWebGL: true })

// Use native keystrokes on the generated pages (not an artificial click).
for (const [label, path, engine] of [["G", "/c.html", "2D"], ["H", "/b.html", "3D"]]) {
  await check(label + " — keyboard players can start, pause, resume and return to the menu in " + engine, async tab => {
    await tab.goto(base + path)
    const button = name => tab.locator('#ui [data-act="' + name + '"]')
    const pressButton = async (name, key) => {
      const control = button(name)
      await control.waitFor({ state: "visible", timeout: 10000 })
      await control.focus()
      await tab.keyboard.press(key)
    }
    const state = () => tab.evaluate(() => (window.MalikGame.core || window.__malikGame.core).api.state)
    await pressButton("play", "Enter")
    assert.equal(await state(), "playing", "Enter activates the focused Play button")
    await tab.keyboard.press("KeyP")
    assert.equal(await state(), "paused")
    await pressButton("resume", "Space")
    assert.equal(await state(), "playing", "Space activates the focused Resume button")
    await tab.keyboard.down("KeyP")
    try {
      await tab.keyboard.down("KeyP") // Playwright marks repeat keydown with repeat=true.
      assert.equal(await state(), "paused", "holding P must not unpause the game")
    } finally { await tab.keyboard.up("KeyP") }
    await pressButton("menu", "Enter")
    assert.equal(await state(), "menu", "the selected Menu action is not a generic restart")
  })
}

await check("I — a running 3D preview loses its WebGL context and the 2D replacement is playable", async tab => {
  const outer = await preview(tab, pages["/b.html"])
  const playControl = outer.locator("[data-act=play]")
  await playControl.click()
  const game = tab.frames().find(f => f.parentFrame() === tab.mainFrame())
  await game.waitForFunction(() => window.MalikGame?.qa?.().state === "playing")
  await game.evaluate(() => {
    const canvas = document.querySelector("#view canvas")
    const ctx = canvas.getContext("webgl2") || canvas.getContext("webgl")
    const ext = ctx?.getExtension("WEBGL_lose_context")
    if (!ext) throw new Error("Context-loss test is not supported by this browser")
    ext.loseContext()
  })
  const replacement = outer.frameLocator("iframe[title]")
  await replacement.locator("[data-act=play]").click()
  await tab.waitForFunction(() => window.gameEvents.some(event => event.type === "malik-game-ready" && event.compatibility))
  assert.ok(await replacement.locator("#hud").isVisible())
})

await browser.close()
server.close()
console.log(failures ? `\n${failures} browser check(s) failed` : "\nall browser game checks passed")
process.exit(failures ? 1 : 0)
