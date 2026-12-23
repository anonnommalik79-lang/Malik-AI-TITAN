// How the chat feels after a message is sent, in the real app: streaming,
// following and not following the newest line, waiting / writing / done /
// error states, Stop, Regenerate and Copy, at 375, 768 and 1440 px.
//
// The app runs as it is (a dev or production server); only /api/stream is
// replaced inside the page by a scripted SSE stream with real pauses between
// chunks, shaped like the server's own events. No model, no backend change.
//   MALIK_QA_BASE_URL   the running app (default http://localhost:3017)
//   MALIK_QA_PLAYWRIGHT_PATH   path to playwright or playwright-core
//   MALIK_QA_CHROMIUM_EXECUTABLE   a Chromium binary (optional)
//   MALIK_QA_OUTPUT   a folder for screenshots (optional)
//   MALIK_QA_ONLY   run only checks whose name contains this text (optional)
//   MALIK_QA_WIDTHS   comma-separated widths (default 375,768,1440)
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import sharp from "sharp"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const playwright = require(process.env.MALIK_QA_PLAYWRIGHT_PATH || "playwright")
const BASE = (process.env.MALIK_QA_BASE_URL || "http://localhost:3017").replace(/\/$/, "")
const OUT = process.env.MALIK_QA_OUTPUT || ""
const ONLY = process.env.MALIK_QA_ONLY || ""
const TEST_FLASH_PHOTO = process.env.MALIK_QA_FLASH_PHOTO === "1"
if ((TEST_FLASH_PHOTO || process.env.MALIK_QA_TEXT_EXCERPT === "1") && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(BASE).hostname)) {
  throw new Error("The attachment fixtures must use a loopback dashboard.")
}

// ---- answers ---------------------------------------------------------------
const SHORT = "Привет! Это короткий ответ: он приходит словами, без скачков и мигания, а в конце остаётся целиком."
const words = (text) => text.match(/\S+\s*/g)
function longAnswer() {
  const parts = ["## Подробный разбор\n\nНиже — длинный ответ с заголовками, списками, таблицей и кодом, чтобы проверить, как чат держит большой поток.\n"]
  for (let section = 1; section <= 9; section += 1) {
    parts.push(`\n### Раздел ${section}\n\n`)
    parts.push(`Это абзац номер ${section}. Он достаточно длинный, чтобы занять несколько строк на телефоне и на компьютере, и содержит **жирный текст**, \`код в строке\` и обычные слова, которые приходят по одному.\n\n`)
    parts.push(`- Пункт ${section}.1 — первая мысль раздела\n- Пункт ${section}.2 — вторая мысль раздела\n- Пункт ${section}.3 — третья мысль раздела\n`)
    if (section === 3) parts.push("\n| Показатель | Значение | Комментарий |\n| --- | --- | --- |\n| Скорость | 120 мс | быстро |\n| Память | 48 МБ | норма |\n| Кадры | 60 FPS | плавно |\n| Ошибки | 0 | нет |\n")
    if (section === 6) parts.push("\n```ts filename=example.ts\nexport function sum(values: number[]) {\n  let total = 0\n  for (const value of values) total += value\n  return total\n}\n\nconsole.log(sum([1, 2, 3]))\n```\n")
  }
  parts.push("\nИтог: длинный ответ дописан до конца.")
  return parts.join("")
}
const LONG = longAnswer()
const REGENERATED = "Новый вариант ответа после перегенерации: другой текст, тот же вопрос."

// ---- the page --------------------------------------------------------------
/**
 * Replaces the chat stream with a scripted SSE stream; everything else goes to
 * the app. The app's own wrapper (AccountChatPersistence) still runs on top:
 * it turns POST /api/stream into POST /api/stream/background with a turn id,
 * and Stop cancels its controller and sends DELETE /api/stream/background/<id>.
 */
function installFakeStream() {
  const realFetch = window.fetch.bind(window)
  const qa = window.__qa = { queue: [], requests: 0, aborted: 0, stops: 0, restored: {}, recoveryReads: 0 }
  window.fetch = (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    const method = String(init.method || (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase()
    if (/\/api\/stream\/background\/[^/?]+/.test(url)) {
      if (method === "DELETE") qa.stops += 1
      const saved = qa.restored[new URL(url, location.href).pathname.split("/").at(-1)]
      if (method === "GET" && saved) { qa.recoveryReads++; return Promise.resolve(Response.json({ turn: saved })) }
      return Promise.resolve(new Response(null, { status: method === "DELETE" ? 204 : 404 }))
    }
    if (!/\/api\/stream(?:\/background)?(?:\?|$)/.test(url) || method !== "POST") return realFetch(input, init)
    qa.requests += 1
    qa.lastRequest = JSON.parse(String(init.body || "{}"))
    const plan = qa.queue.shift() || { chunks: ["Ответ."] }
    let flashAttachments
    if (plan.screenshot) {
      const file = qa.lastRequest.attachments?.find(item => item.name?.startsWith("qa-screenshot"))
      if (!file?.id) return Promise.reject(new Error("Missing original screenshot attachment ID"))
      const fence = String.fromCharCode(96).repeat(3)
      const mark = { label: "Settings", box: [.1, .15, .4, .12] }
      plan.chunks.push("\n\n" + fence + "malik-screenshot\n" +
        JSON.stringify({ version: 1, attachmentId: file.id, marks: [mark] }) + "\n" + fence)
      flashAttachments = [{ id: file.id, name: file.name, kind: "image", mime: file.mime, size: file.size, url: "/api/chat/flash-image/qa-fixture" }]
    }
    const signal = init.signal
    const encoder = new TextEncoder()
    const traceId = `qa-${qa.requests}`
    const startedAt = Date.now()
    if (plan.restore) qa.restored[traceId] = { status: "complete", content: plan.restore, tookMs: 1 }
    const stream = new ReadableStream({
      async start(controller) {
        const send = (event, data) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
        // A real fetch aborted with a reason errors its body with that very reason.
        const reason = () => signal?.reason ?? new DOMException("The operation was aborted.", "AbortError")
        const wait = (ms) => new Promise((resolve, reject) => {
          if (signal?.aborted) { reject(reason()); return }
          const timer = setTimeout(resolve, ms)
          signal?.addEventListener("abort", () => { clearTimeout(timer); reject(reason()) }, { once: true })
        })
        const step = (id, title, state, kind = "status") => ({ id: `${traceId}:${id}`, title, kind, state, startedAt, ...(state === "running" ? {} : { endedAt: Date.now() }) })
        try {
          send("activity", { type: "activity", traceId, startedAt, step: step(1, "Обработка запроса", "running") })
          send("status", { type: "status", text: "Malik AI принял запрос" })
          send("progress", { type: "progress", phase: "thinking", text: "Думает…" })
          for (const source of plan.sources || []) send("progress", { type: "progress", kind: "source", text: "Найден источник", source })
          await wait(plan.thinkMs ?? 500)
          send("activity", { type: "activity", traceId, startedAt, step: step(2, "Ответ поступает в чат", "completed") })
          send("progress", { type: "progress", phase: "writing", text: "Пишет ответ…" })
          for (const chunk of plan.chunks) {
            send("content", { type: "content", content: chunk, contentMode: "delta" })
            if (plan.everyMs !== 0) await wait(plan.everyMs ?? 25)
          }
          if (plan.error) {
            send("error", { type: "error", message: plan.error })
            controller.close()
            return
          }
          if (plan.cut) { controller.close(); return }
          const endedAt = Date.now()
          send("done", { type: "done", ...(flashAttachments ? { flashAttachments } : {}), tookMs: endedAt - startedAt, ...(plan.sources?.length ? { sources: plan.sources, usedWeb: true } : {}), execution: { version: 1, id: traceId, startedAt, endedAt, state: "completed", steps: [{ ...step(1, "Обработка запроса", "completed"), endedAt }, step(2, "Ответ поступает в чат", "completed")] } })
          controller.close()
        } catch (error) {
          qa.aborted += 1
          try { controller.error(error) } catch { /* already closed */ }
        }
      },
    })
    return Promise.resolve(new Response(stream, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8", ...(plan.restore ? { "x-malik-background-turn-id": traceId } : {}) } }))
  }

  // The answer's own text: photo captions, galleries and editorial section
  // numbers («01 /») are decoration that comes and goes with the pictures.
  const DECOR = "figure, .malik-editorial__media, .malik-editorial__num, .malik-editorial__slash, .malik-editorial__source, .malik-editorial__chips, [data-malik-photo-caption], [data-malik-photo-header], [data-malik-photo-lineup], [data-malik-photo-hints], .malik-editorial-eyebrow"
  window.__qaAnswerLength = (md) => {
    if (!md) return 0
    let length = md.textContent.length
    for (const node of md.querySelectorAll(DECOR)) if (!node.parentElement?.closest(DECOR)) length -= node.textContent.length
    return length
  }
  window.__qaAnswerText = () => {
    const rows = document.querySelectorAll('[data-malik-message="assistant"]')
    const md = rows[rows.length - 1]?.querySelector(".malik-md")
    if (!md) return ""
    const copy = md.cloneNode(true)
    copy.querySelectorAll(DECOR).forEach((node) => node.remove())
    document.body.appendChild(copy)
    copy.style.cssText = "position:absolute;left:-99999px;top:0;width:800px"
    const text = copy.innerText
    copy.remove()
    return text
  }

  // Per-frame samples of the newest answer and the thread while it streams.
  window.__qaSampler = {
    samples: [], longTasks: [], running: false,
    start() {
      this.samples = []; this.longTasks = []; this.running = true
      try {
        this.observer = new PerformanceObserver((list) => { for (const entry of list.getEntries()) this.longTasks.push(Math.round(entry.duration)) })
        this.observer.observe({ type: "longtask", buffered: false })
      } catch { /* longtask is Chromium-only */ }
      // Measured after the frame is painted (a task after the rendering step),
      // so a correction made by a ResizeObserver in the same frame counts as seen.
      const tick = () => setTimeout(() => this.sample(performance.now()), 0)
      this.sample = (now) => {
        if (!this.running) return
        const thread = document.querySelector("[data-message-list]")
        const rows = document.querySelectorAll('[data-malik-message="assistant"]')
        const row = rows[rows.length - 1]
        const card = row?.querySelector(".malik-message-card")
        this.samples.push({
          t: Math.round(now),
          length: card ? window.__qaAnswerLength(card.querySelector(".malik-md")) : 0,
          top: thread ? Math.round(thread.scrollTop) : 0,
          away: thread ? Math.round(thread.scrollHeight - thread.scrollTop - thread.clientHeight) : 0,
          height: thread ? thread.scrollHeight : 0,
        })
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    },
    stop() { this.running = false; this.observer?.disconnect(); return { samples: this.samples, longTasks: this.longTasks } },
  }
}

// ---- helpers ---------------------------------------------------------------
const browser = await playwright.chromium.launch({ headless: true, ...(process.env.MALIK_QA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.MALIK_QA_CHROMIUM_EXECUTABLE } : {}) })
let failures = 0
const report = []

async function openChat(width, height) {
  const mobile = width < 768
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: mobile, isMobile: mobile, permissions: ["clipboard-read", "clipboard-write"] })
  await context.addInitScript(installFakeStream)
  if (process.env.MALIK_QA_DEBUG) await context.addInitScript(() => {
    // Debug: every SSE frame any reader in the page decodes, with the time.
    const decode = TextDecoder.prototype.decode
    window.__qaFrames = []
    TextDecoder.prototype.decode = function (...args) {
      const text = decode.apply(this, args)
      if (/event: (?:content|error|done|progress)/.test(text)) window.__qaFrames.push(`${Math.round(performance.now())} ${text.replace(/\s+/g, " ").slice(0, 160)}`)
      return text
    }
  })
  const page = await context.newPage()
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  // The local app only: a production build sends guests on to the public
  // domain, so the test sets the guest cookie itself and blocks that domain.
  await context.route(/^https?:\/\/(?:[^/]+\.)?malikaiworld\.world\//, (route) => route.abort())
  await context.addCookies([{ name: "malik-guest", value: "1", url: BASE }])
  await page.goto(`${BASE}/dashboard`, { waitUntil: "domcontentloaded", timeout: 180_000 })
  if (new URL(page.url()).origin !== new URL(BASE).origin) throw new Error(`left the local app for ${page.url()}`)
  await page.waitForSelector("textarea", { timeout: 120_000 })
  await page.waitForTimeout(1200)
  return { context, page, errors }
}

async function send(page, text, plan) {
  await page.evaluate((next) => window.__qa.queue.push(next), plan)
  // The start screen has its own composer; the thread has the docked one.
  const box = page.locator("textarea:visible").first()
  await box.click()
  await box.fill(text)
  await page.keyboard.press("Enter")
}

const assistant = (page) => page.locator('[data-malik-message="assistant"]').last()
const stopButton = (page) => page.locator('button[aria-label="Остановить генерацию"]')

async function answerAction(page, inlineName, compactName = inlineName) {
  const row = assistant(page)
  const inline = row.getByRole("button", { name: inlineName, exact: true })
  if (await inline.isVisible()) return inline
  const trigger = row.getByRole("button", { name: "Другие действия с ответом", exact: true })
  await trigger.scrollIntoViewIfNeeded()
  await trigger.click()
  return page.getByRole("group", { name: "Другие действия с ответом", exact: true })
    .getByRole("button", { name: compactName, exact: true })
}

async function offeredRegeneration(page) {
  const action = await answerAction(page, "Перегенерировать ответ", "Перегенерировать")
  await action.waitFor()
  if (await action.evaluate(el => Boolean(el.closest(".malik-answer-more-popover")))) {
    await page.keyboard.press("Escape")
  }
}

async function regenerate(page) {
  await (await answerAction(page, "Перегенерировать ответ", "Перегенерировать")).click()
}

async function waitIdle(page, timeout = 60_000) {
  await page.waitForFunction(() => !document.querySelector('button[aria-label="Остановить генерацию"]'), null, { timeout })
  await page.waitForTimeout(400)
}
async function shot(page, name) {
  if (!OUT) return
  fs.mkdirSync(OUT, { recursive: true })
  await page.screenshot({ path: path.join(OUT, `${name}.png`) })
}

/** Text never shrinks or blanks while it streams: no flicker, no vanished fragments. */
function steadyGrowth(samples) {
  const lengths = samples.map((sample) => sample.length)
  const first = lengths.findIndex((length) => length > 0)
  let shrinks = 0, blanks = 0, steps = 0
  for (let index = Math.max(1, first + 1); index < lengths.length; index += 1) {
    if (lengths[index] === 0) blanks += 1
    else if (lengths[index] < lengths[index - 1]) shrinks += 1
    else if (lengths[index] > lengths[index - 1]) steps += 1
  }
  return { shrinks, blanks, steps, first }
}

async function check(name, width, run) {
  if (ONLY && !name.includes(ONLY)) return
  const height = width < 768 ? 812 : width < 1200 ? 1024 : 900
  const { context, page, errors } = await openChat(width, height)
  try {
    const notes = await run(page) || ""
    assert.deepEqual(errors, [], "no errors in the page")
    console.log(`  ok  ${name} @${width}${notes ? `  (${notes})` : ""}`)
    report.push({ name, width, ok: true, notes })
  } catch (error) {
    failures += 1
    const message = String(error && error.message || error).split("\n").slice(0, 6).join("\n       ")
    console.log(`  FAIL ${name} @${width}\n       ${message}`)
    report.push({ name, width, ok: false, notes: message })
    await shot(page, `fail-${width}-${name.replace(/[^\p{L}\p{N}]+/gu, "-")}`).catch(() => {})
  } finally {
    await context.close()
  }
}

// ---- checks ----------------------------------------------------------------
const WIDTHS = (process.env.MALIK_QA_WIDTHS || "375,768,1440").split(",").map(Number)

for (const width of WIDTHS) {
  await check("main screen as it is", width, async (page) => {
    await shot(page, `home-${width}`)
  })

  await check("a short answer streams word by word, then stands complete", width, async (page) => {
    await send(page, "Скажи привет", { chunks: words(SHORT), everyMs: 45, thinkMs: 700 })
    // Waiting: a real indicator and the Stop button, before any text.
    await page.waitForSelector('[data-malik-message="assistant"]', { timeout: 10_000 })
    assert.equal(await stopButton(page).count(), 1, "Stop is offered while the answer is prepared")
    await page.evaluate(() => window.__qaSampler.start())
    await page.waitForFunction(() => {
      const rows = document.querySelectorAll('[data-malik-message="assistant"]')
      return (rows[rows.length - 1]?.querySelector(".malik-md")?.textContent || "").length > 0
    }, null, { timeout: 15_000 })
    await waitIdle(page)
    const { samples } = await page.evaluate(() => window.__qaSampler.stop())
    if (process.env.MALIK_QA_DEBUG) console.log("DEBUG short", JSON.stringify(samples.map((s) => `${s.t}:${s.length}`)), "longtasks", JSON.stringify((await page.evaluate(() => window.__qaSampler.longTasks))))
    const growth = steadyGrowth(samples)
    assert.equal(growth.blanks, 0, `the answer blanked ${growth.blanks} times while streaming`)
    assert.equal(growth.shrinks, 0, `the answer shrank ${growth.shrinks} times while streaming`)
    assert.ok(growth.steps >= 4, `the text grew in ${growth.steps} steps (streamed, not dropped in at once)`)
    const text = await assistant(page).locator(".malik-md").innerText()
    assert.ok(text.replace(/\s+/g, " ").includes(SHORT.replace(/\s+/g, " ").trim()), "the whole answer stays")
    assert.equal(await stopButton(page).count(), 0, "Stop leaves when the answer is done")
    assert.ok(await assistant(page).locator('button[aria-label="Копировать ответ"]').count() >= 1, "Copy is offered")
    await offeredRegeneration(page)
    await shot(page, `short-${width}`)
    return `${growth.steps} growth steps`
  })

  await check("a long answer with a table and code follows the bottom without lag", width, async (page) => {
    const chunks = words(LONG)
    await send(page, "Дай длинный разбор", { chunks, everyMs: 12, thinkMs: 300 })
    await page.waitForSelector('[data-malik-message="assistant"]', { timeout: 10_000 })
    await page.evaluate(() => window.__qaSampler.start())
    await waitIdle(page, 120_000)
    const { samples, longTasks } = await page.evaluate(() => window.__qaSampler.stop())
    if (process.env.MALIK_QA_DEBUG) console.log("DEBUG shrinks", JSON.stringify(samples.map((sample, index) => index && sample.length && sample.length < samples[index - 1].length ? { index, of: samples.length, from: samples[index - 1].length, to: sample.length, t: sample.t } : null).filter(Boolean)), "end", samples.at(-1)?.t)
    const growth = steadyGrowth(samples)
    assert.equal(growth.blanks, 0, `blank frames: ${growth.blanks}`)
    assert.equal(growth.shrinks, 0, `the text shrank ${growth.shrinks} times`)
    const streaming = samples.slice(Math.max(0, growth.first))
    // Following may lag one frame when a block lands or the glide after a
    // send is still moving; what a person sees as falling behind is a run.
    let run = 0, longestRun = 0
    for (const sample of streaming) { run = sample.away > 160 ? run + 1 : 0; longestRun = Math.max(longestRun, run) }
    const behind = longestRun
    if (process.env.MALIK_QA_DEBUG) console.log("DEBUG shrink", JSON.stringify(streaming.map((sample, index) => index && sample.length < streaming[index - 1].length ? { index, of: streaming.length, from: streaming[index - 1].length, to: sample.length } : null).filter(Boolean)))
    if (process.env.MALIK_QA_DEBUG) console.log("DEBUG behind", JSON.stringify(streaming.map((sample, index) => sample.away > 160 ? { index, of: streaming.length, away: sample.away, length: sample.length, height: sample.height } : null).filter(Boolean)), "final length", streaming.at(-1)?.length)
    if (process.env.MALIK_QA_DEBUG) console.log("DEBUG long behind", JSON.stringify(streaming.map((sample, index) => sample.away > 160 ? { index, of: streaming.length, ...sample } : null).filter(Boolean)), "tasks", JSON.stringify(longTasks))
    assert.ok(behind <= 2, `the newest line stayed out of view ${behind} frames in a row (max ${Math.max(...streaming.map((s) => s.away))}px)`)
    const gaps = streaming.slice(1).map((sample, index) => sample.t - streaming[index].t)
    const slow = gaps.filter((gap) => gap > 100).length
    const worstTask = longTasks.length ? Math.max(...longTasks) : 0
    assert.ok(worstTask < 250, `the longest main-thread task was ${worstTask} ms`)
    assert.ok(slow <= Math.max(3, gaps.length * 0.03), `${slow} of ${gaps.length} frames took over 100 ms`)
    const card = assistant(page)
    assert.ok(await card.locator("table").count() >= 1, "the table is rendered")
    assert.ok(await card.locator("pre").count() >= 1, "the code block is rendered")
    // What a person can see or pan: the answer itself past the thread's edge,
    // or the page scrolling sideways. (The thread clips its own overflow.)
    const overflow = await page.evaluate(() => {
      const thread = document.querySelector("[data-message-list]").getBoundingClientRect()
      const md = [...document.querySelectorAll('[data-malik-message="assistant"] .malik-md')].pop()
      return Math.max(0, Math.round(md.getBoundingClientRect().right - thread.right), document.documentElement.scrollWidth - window.innerWidth)
    })
    if (process.env.MALIK_QA_DEBUG && overflow > 1) console.log("DEBUG wide", JSON.stringify(await page.evaluate(() => {
      const t = document.querySelector("[data-message-list]"), edge = t.getBoundingClientRect().right
      return [...t.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > edge + 1 && !el.closest("pre, table, .malik-md-table-scroll"))
        .slice(0, 8).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} right=${Math.round(el.getBoundingClientRect().right)} edge=${Math.round(edge)}`)
    })))
    assert.ok(overflow <= 1, `the answer or the page goes ${overflow}px past the screen`)
    assert.match(await card.locator(".malik-md").innerText(), /Итог: длинный ответ дописан до конца\./)
    await shot(page, `long-${width}`)
    return `${streaming.length} frames, ${slow} over 100 ms, longest task ${worstTask} ms`
  })

  await check("reading above: the stream does not pull the page down", width, async (page) => {
    await send(page, "Первый вопрос", { chunks: words(LONG), everyMs: 4, thinkMs: 200 })
    await waitIdle(page, 120_000)
    await send(page, "Второй длинный вопрос", { chunks: words(LONG), everyMs: 20, thinkMs: 300 })
    await page.waitForFunction(() => {
      const rows = document.querySelectorAll('[data-malik-message="assistant"]')
      return rows.length >= 2 && (rows[rows.length - 1].querySelector(".malik-md")?.textContent || "").length > 400
    }, null, { timeout: 30_000 })
    // The person scrolls up to read the first answer.
    const thread = page.locator("[data-message-list]")
    const box = await thread.boundingBox()
    if (width < 768) await page.evaluate(() => document.querySelector("[data-message-list]").scrollBy(0, -900))
    else { await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.wheel(0, -900) }
    await page.waitForTimeout(500)
    const held = await page.evaluate(() => document.querySelector("[data-message-list]").scrollTop)
    await page.evaluate(() => window.__qaSampler.start())
    await page.waitForTimeout(2500)
    const { samples } = await page.evaluate(() => window.__qaSampler.stop())
    const moved = samples.filter((sample) => Math.abs(sample.top - held) > 1)
    assert.equal(moved.length, 0, `the page moved by itself in ${moved.length} frames (to ${moved[0]?.top} from ${held})`)
    assert.ok(samples.at(-1).height > samples[0].height, "the answer kept streaming below")
    // The round arrow brings the reader back and following resumes.
    const jump = page.locator('button[aria-label="Прокрутить к последнему сообщению"]')
    await jump.waitFor({ timeout: 3000 })
    // The arrow slides in and out as the reader moves; press it where it is.
    await jump.evaluate((button) => button.click())
    await page.waitForTimeout(900)
    const away = await page.evaluate(() => { const t = document.querySelector("[data-message-list]"); return t.scrollHeight - t.scrollTop - t.clientHeight })
    assert.ok(away < 160, `after the arrow the newest line is in view (${away}px away)`)
    await waitIdle(page, 120_000)
    return `held at ${held}px for ${samples.length} frames`
  })

  await check("Stop keeps what was written and ends the answer cleanly", width, async (page) => {
    await send(page, "Пиши долго", { chunks: words(LONG), everyMs: 30, thinkMs: 300 })
    await page.waitForFunction(() => {
      const rows = document.querySelectorAll('[data-malik-message="assistant"]')
      return (rows[rows.length - 1]?.querySelector(".malik-md")?.textContent || "").length > 300
    }, null, { timeout: 30_000 })
    if (process.env.MALIK_QA_DEBUG) await page.evaluate(() => window.__qaSampler.start())
    // What the person sees at the press: every word of it must stay.
    const seen = await page.evaluate(() => window.__qaAnswerText())
    await stopButton(page).click()
    await waitIdle(page, 20_000)
    if (process.env.MALIK_QA_DEBUG) console.log("DEBUG stop", JSON.stringify((await page.evaluate(() => window.__qaSampler.stop())).samples.map((s) => s.length)))
    if (process.env.MALIK_QA_DEBUG) console.log("DEBUG text", JSON.stringify((await assistant(page).innerText()).slice(-400)))
    if (process.env.MALIK_QA_DEBUG) console.log("DEBUG qa", JSON.stringify(await page.evaluate(() => ({ requests: window.__qa.requests, aborted: window.__qa.aborted, stops: window.__qa.stops, frames: window.__qaFrames.length }))))
    if (process.env.MALIK_QA_DEBUG) console.log("DEBUG frames\n" + (await page.evaluate(() => window.__qaFrames.slice(-24).join("\n"))))
    const atStop = (await page.evaluate(() => window.__qaAnswerText())).length
    await page.waitForTimeout(1200)
    const after = await page.evaluate(() => window.__qaAnswerText())
    assert.equal(after.length, atStop, "nothing more arrives after Stop")
    const flat = (text) => text.replace(/\s+/g, " ").trim()
    if (process.env.MALIK_QA_DEBUG) console.log("DEBUG seen ", JSON.stringify(flat(seen)), "\nDEBUG after", JSON.stringify(flat(after)))
    // A finished long answer gains its contents list on top, so the text seen is
    // looked for inside the kept answer (its last word may still have been typing).
    assert.ok(flat(after).includes(flat(seen).slice(0, -12)), `every word seen before Stop stays (saw ${seen.length}, kept ${after.length})`)
    assert.match(await assistant(page).innerText(), /Остановлено/, "the answer says it was stopped")
    assert.equal(await page.evaluate(() => window.__qa.aborted), 1, "the request itself was cancelled")
    assert.equal(await page.evaluate(() => window.__qa.stops), 1, "the server is told to stop the turn")
    await offeredRegeneration(page)
    await shot(page, `stopped-${width}`)
  })

  await check("turn: Stop before the first word", width, async (page) => {
    await send(page, "Подготовь краткий ответ", { chunks: ["Поздний ответ."], thinkMs: 6_000 })
    await assistant(page).locator('[data-malik-live-activity="thinking"]').waitFor({ timeout: 10_000 })
    assert.equal(await assistant(page).locator('.malik-message-actions').count(), 0, "actions wait for the end")
    await stopButton(page).click()
    await waitIdle(page)
    const row = assistant(page)
    assert.equal(await row.getAttribute("data-malik-response-state"), "stopped")
    assert.equal(await row.locator(".malik-md").count(), 0, "an empty turn does not render a fake answer")
    assert.equal(await row.locator('[data-malik-answer-notice="stopped"]').count(), 1, "Stop has a visible status")
    assert.equal(await row.getByRole("button", { name: "Копировать ответ" }).count(), 0, "nothing to copy")
    await offeredRegeneration(page)
    assert.deepEqual(await page.evaluate(() => [window.__qa.requests, window.__qa.stops, window.__qa.aborted]), [1, 1, 1])
  })

  await check("turn: Stop in code keeps only the visible text, with an optional continuation", width, async (page) => {
    const prefix = "Начало примера.\n\n```js\nconst visible = 1;"
    await send(page, "Покажи короткий пример на JavaScript", { chunks: [prefix, "\nconst late = 2;\n```"], everyMs: 60_000, thinkMs: 350 })
    const row = assistant(page)
    await row.locator(".malik-md pre").getByText("visible", { exact: false }).first().waitFor({ timeout: 12_000 })
    await stopButton(page).click()
    await waitIdle(page)
    assert.match(await row.locator('[data-malik-answer-notice="stopped"]').innerText(), /Остановлено пользователем/)
    assert.doesNotMatch(await row.locator(".malik-md pre").innerText(), /Остановлено|const late/, "status and late chunks stay out of the code")
    assert.equal(await row.locator(".malik-execution__limitations").count(), 0, "a manual Stop isn't shown as an error")
    await row.getByRole("button", { name: "Копировать ответ" }).click()
    // Windows uses CRLF for native clipboard text.
    const lineFeeds = (text) => text.replace(/\r\n|\r/g, "\n")
    assert.equal(lineFeeds(await page.evaluate(() => navigator.clipboard.readText())), prefix)
    await page.evaluate(() => window.__qa.queue.push({ chunks: ["Продолжение примера."], everyMs: 0, thinkMs: 350 }))
    await row.getByRole("button", { name: "Продолжить", exact: true }).click()
    await page.waitForFunction(() => window.__qa.requests === 2)
    const history = await page.evaluate(() => window.__qa.lastRequest.history)
    const resumed = history.filter((message) => message.role === "assistant").at(-1)
    assert.equal(lineFeeds(resumed?.content || ""), prefix + "\n\n_Остановлено пользователем._", "explicit continuation preserves the server's resume marker")
    await waitIdle(page)
  })

  await check("turn: one ready payload is shown once in compact chat", width, async (page) => {
    await send(page, "Ответь кратко", { chunks: [SHORT], everyMs: 0, thinkMs: 750 })
    const row = assistant(page)
    await row.locator('[data-malik-live-activity="thinking"]').waitFor({ timeout: 10_000 })
    await page.evaluate(() => window.__qaSampler.start())
    await row.locator(".malik-md").waitFor({ timeout: 12_000 })
    await waitIdle(page)
    const { samples } = await page.evaluate(() => window.__qaSampler.stop())
    const lengths = new Set(samples.map((sample) => sample.length).filter((length) => length > 0))
    assert.equal(lengths.size, 1, "a complete payload is not retyped after done")
    assert.match(await row.locator(".malik-md").innerText(), /Привет/)
    assert.equal(await row.locator("[data-malik-live-activity], [data-malik-response-stages]").count(), 0, "ordinary completed reply has no waiting animation")
    assert.equal(await row.getAttribute("data-malik-compact-answer"), "1")
    assert.equal(await row.locator(".malik-execution__summary").count(), 0, "compact chat does not add a journal")
  })

  await check("Work: the execution journal is available on demand", width, async (page) => {
    await page.goto(`${BASE}/dashboard?feature=work`, { waitUntil: "domcontentloaded" })
    await page.locator("textarea:visible").first().waitFor()
    await send(page, "Ответь кратко", { chunks: [SHORT] })
    const row = assistant(page)
    await row.locator(".malik-md").waitFor({ timeout: 12000 })
    await waitIdle(page)
    const journal = row.locator(".malik-execution__summary")
    assert.equal(await journal.getAttribute("aria-expanded"), "false")
    await journal.click()
    assert.equal(await journal.getAttribute("aria-expanded"), "true", "real execution journal is available on demand")
  })

  await check("turn: both clipboard methods denied do not report a successful copy", width, async (page) => {
    await send(page, "Ответь кратко", { chunks: [SHORT], everyMs: 0, thinkMs: 350 })
    const row = assistant(page)
    await row.locator(".malik-md").waitFor({ timeout: 10_000 })
    await waitIdle(page)
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined })
      document.execCommand = () => false
    })
    await row.getByRole("button", { name: "Копировать ответ" }).click()
    await row.getByRole("status").filter({ hasText: "Не удалось скопировать." }).waitFor({ timeout: 8000 })
    assert.equal(await row.locator(".malik-copy-action.is-copied").count(), 0)
  })

  await check("Regenerate answers again in place; Copy copies the answer", width, async (page) => {
    await send(page, "Скажи привет", { chunks: words(SHORT), everyMs: 10, thinkMs: 200 })
    await waitIdle(page)
    await assistant(page).hover().catch(() => {})
    await assistant(page).locator('button[aria-label="Копировать ответ"]').first().click()
    const copied = await page.evaluate(() => navigator.clipboard.readText())
    assert.ok(copied.replace(/\s+/g, " ").includes("короткий ответ"), `copied: ${copied.slice(0, 80)}`)
    await page.evaluate((next) => window.__qa.queue.push(next), { chunks: words(REGENERATED), everyMs: 30, thinkMs: 300 })
    const rowsBefore = await page.locator('[data-malik-message="assistant"]').count()
    await regenerate(page)
    await page.waitForFunction(() => !!document.querySelector('button[aria-label="Остановить генерацию"]'), null, { timeout: 10_000 })
    await waitIdle(page)
    assert.equal(await page.locator('[data-malik-message="assistant"]').count(), rowsBefore, "the answer is replaced in place, not appended")
    assert.match(await assistant(page).locator(".malik-md").innerText(), /Новый вариант ответа/)
    assert.equal(await page.evaluate(() => window.__qa.requests), 2)
    await shot(page, `regenerated-${width}`)
  })

  await check("MVIE graph nodes operate with the keyboard", width, async (page) => {
    await page.route("**/api/chat/reference-images?*", route => route.fulfill({ json: { images: [] } }))
    const block = { version: 2, type: "graph", title: "Приём и проверка запроса", dataKind: "example",
      nodes: [{ id: "input", label: "Входные данные", kind: "input", detail: "Сообщение пользователя" }, { id: "verify", label: "Проверка", kind: "process", detail: "Проверяем формат" }],
      edges: [{ from: "input", to: "verify", label: "передача" }] }
    await send(page, "Объясни процесс обработки запроса. Нужна схема, без фото.", { chunks: ["Схема обработки.\n\n" + "```malik-visual\n" + JSON.stringify(block) + "\n```"] })
    const graph = assistant(page).locator('[data-malik-visual-engine="graph"]')
    const input = graph.locator('.mv-node[aria-label^="Входные данные"]')
    const verify = graph.locator('.mv-node[aria-label^="Проверка"]')
    await input.waitFor()
    await waitIdle(page)
    await input.press("Enter")
    await graph.getByText("Сообщение пользователя", { exact: true }).waitFor()
    assert.equal(await input.getAttribute("aria-pressed"), "true")
    await input.press("Space")
    assert.equal(await input.getAttribute("aria-pressed"), "false", "the second keyboard activation collapses the node")
    assert.equal(await graph.locator(".mv-graph__detail").count(), 0)
    await input.press("Space")
    await graph.getByRole("button", { name: /→ Проверка/ }).press("Enter")
    assert.equal(await verify.getAttribute("aria-pressed"), "true")
    assert.equal(await verify.evaluate(node => node === document.activeElement), true, "following a link moves keyboard focus to its node")
    assert.match(await graph.ariaSnapshot(), /button.*Проверка/u)
    await verify.press("Enter")
    assert.equal(await verify.getAttribute("aria-pressed"), "false")
    assert.equal(await page.evaluate(() => window.__qa.requests), 1, "using the graph never calls the model")
    await shot(page, `graph-keyboard-${width}`)
  })

  await check("MVIE calculators keep inputs and labels separate", width, async (page) => {
    let photoLookups = 0
    await page.route("**/api/chat/reference-images?*", route => {
      photoLookups += 1
      return route.fulfill({ json: { images: [] } })
    })
    const block = { version: 2, type: "calculator", title: "Тестовый расчёт подписки", dataKind: "example", model: "saas", currency: "USD",
      inputs: { users: { value: 650, min: 0, max: 1500, step: 10 }, price: { value: 17, min: 1, max: 50 }, fixedCosts: { value: 1120, min: 0, max: 3000 }, variableCost: { value: 1.8, min: 0, max: 10, step: 0.1 } } }
    const answer = "Демонстрационный расчёт.\n\n" + "```malik-visual\n" + JSON.stringify(block) + "\n```"
    const cards = page.locator('[data-malik-visual-engine="calculator"]')
    const result = index => cards.nth(index).locator('[data-output="mrr"]')
    const exact = index => cards.nth(index).locator("input.mv-slider__value").nth(1)
    await send(page, "Покажи пример калькулятора выручки для сервиса А", { chunks: [answer] })
    await result(0).filter({ hasText: /^\$11,050$/u }).waitFor()
    await waitIdle(page)
    await send(page, "Покажи отдельный пример калькулятора выручки для сервиса Б", { chunks: [answer] })
    await result(1).filter({ hasText: /^\$11,050$/u }).waitFor()
    await waitIdle(page)
    const labels = await cards.evaluateAll(items => items.map(card => {
      const label = card.querySelector(".mv-slider__label")
      const range = card.querySelector("input.mv-range")
      return { target: range?.id, matches: Boolean(range && label?.control === range) }
    }))
    assert.equal(new Set(labels.map(label => label.target)).size, 2, "slider IDs must be unique across answers")
    assert.ok(labels.every(label => label.matches), "each label must address its own slider")
    await exact(1).click()
    await exact(1).fill("20")
    await exact(1).press("Enter")
    await result(1).filter({ hasText: /^\$13,000$/u }).waitFor()
    for (const value of ["", "oops", "2oops5"]) {
      await exact(1).click()
      await exact(1).fill(value)
      await exact(1).press("Enter")
      assert.equal(await result(1).innerText(), "$13,000", "invalid input must leave the last valid price unchanged")
    }
    assert.equal(await result(0).innerText(), "$11,050", "another answer must not inherit the edited value")
    assert.equal(await page.evaluate(() => window.__qa.requests), 2, "calculator edits must not call the model")
    await page.reload({ waitUntil: "domcontentloaded" })
    await result(1).filter({ hasText: /^\$13,000$/u }).waitFor({ timeout: 30_000 })
    assert.equal(await result(0).innerText(), "$11,050")
    assert.equal(await page.evaluate(() => window.__qa.requests), 0, "reload must not call the model")
    assert.equal(photoLookups, 0, "requesting a calculator must not look up stock photos")
    await shot(page, `calculator-isolation-reload-${width}`)
  })

  await check("MVIE older calculators never share editable state", width, async (page) => {
    await page.route("**/api/chat/reference-images?*", route => route.fulfill({ json: { images: [] } }))
    const block = { version: 2, type: "calculator", title: "Пример расчёта выручки", dataKind: "example", model: "saas", currency: "USD",
      inputs: { users: { value: 650, min: 0, max: 1500, step: 10 }, price: { value: 17, min: 1, max: 50 } } }
    const oldAnswer = "Исходная версия.\n\n" + "```malik-visual\n" + JSON.stringify(block) + "\n```"
    const cards = page.locator('[data-malik-visual-engine="calculator"]')
    for (const company of ["А", "Б"]) {
      await send(page, "Покажи пример калькулятора для сервиса " + company, { chunks: [oldAnswer] })
      await assistant(page).getByText("Исходная версия.", { exact: true }).waitFor()
      await waitIdle(page)
      await page.evaluate(plan => window.__qa.queue.push(plan), { chunks: ["Новая версия без калькулятора."] })
      await regenerate(page)
      await assistant(page).getByText("Новая версия без калькулятора.", { exact: true }).waitFor()
      await waitIdle(page)
      await (await answerAction(page, "Предыдущая версия")).click()
      await assistant(page).locator('[data-output="mrr"]').filter({ hasText: /^\$11,050$/u }).waitFor()
    }
    assert.equal(await cards.count(), 2)
    const price = cards.nth(1).locator("input.mv-slider__value").nth(1)
    await price.click()
    await price.fill("20")
    await price.press("Enter")
    await cards.nth(1).locator('[data-output="mrr"]').filter({ hasText: /^\$13,000$/u }).waitFor()
    assert.equal(await cards.nth(0).locator('[data-output="mrr"]').innerText(), "$11,050", "identical older answers must not share calculator state")
    assert.equal(await page.evaluate(() => window.__qa.requests), 4, "only explicit chat and regeneration call the model")
    await shot(page, `older-calculator-isolation-${width}`)
  })

  await check("MVIE independent tabs and filter fields expose distinct accessible targets", width, async (page) => {
    const tabGroup = (prefix) => ({
      type: "tabs",
      tabs: ["Overview", "Details"].map(label => ({ label: prefix + " " + label, items: [{ type: "text", text: prefix + " panel " + label }] })),
    })
    const table = (caption) => ({ type: "table", caption, filterable: true,
      columns: [{ key: "value", label: "Value" }], rows: [["alpha"], ["beta"]], origin: "illustrative" })
    const flow = () => ({ type: "flow", nodes: [{ id: "a", label: "Start" }, { id: "b", label: "End" }], edges: [{ from: "a", to: "b" }] })
    const blocks = [tabGroup("First"), tabGroup("Second"), table("A"), table("B"), flow(), flow()]
    const fence = String.fromCharCode(96).repeat(3)
    await send(page, "Create an interactive example with tabs and two filterable tables using illustrative values.",
      { chunks: ["Interactive example.\n\n" + fence + "malik-ui\n" + JSON.stringify({ v: 1, blocks }) + "\n" + fence] })
    const row = assistant(page)
    const tabs = row.getByRole("tab", { name: /First|Second/u })
    await tabs.last().waitFor()
    assert.equal(await tabs.count(), 4)
    const ids = await tabs.evaluateAll(nodes => nodes.map(node => node.id))
    assert.equal(new Set(ids).size, 4, "two tab groups in one answer must not share tab IDs")
    assert.equal(await tabs.evaluateAll(nodes => nodes.every(node => {
      const panel = document.getElementById(node.getAttribute("aria-controls"))
      return Boolean(panel && panel.getAttribute("aria-labelledby") === node.id && panel.hidden === (node.getAttribute("aria-selected") !== "true"))
    })), true, "each active and inactive tab must point to its own panel")
    const first = row.getByRole("tab", { name: "First Overview" })
    const second = row.getByRole("tab", { name: "Second Overview" })
    await second.focus()
    await page.keyboard.press("ArrowRight")
    await row.getByRole("tab", { name: "Second Details", selected: true }).waitFor()
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Second Details")
    assert.equal(await first.getAttribute("aria-selected"), "true")
    assert.equal(await row.getByRole("tabpanel", { name: "First Overview" }).innerText(), "First panel Overview")
    assert.equal(await row.getByRole("tabpanel", { name: "Second Details" }).innerText(), "Second panel Details")
    const fields = row.getByRole("searchbox")
    assert.equal(await fields.count(), 2)
    assert.equal(new Set(await fields.evaluateAll(nodes => nodes.map(node => node.id))).size, 2)
    await row.getByRole("searchbox", { name: "Поиск в таблице «B»" }).fill("beta")
    assert.equal(await row.getByRole("region", { name: "A" }).locator("tbody tr").count(), 2)
    assert.equal(await row.getByRole("region", { name: "B" }).locator("tbody tr").count(), 1)
    const markers = await row.locator(".mgu-flow marker").evaluateAll(nodes => nodes.map(node => node.id))
    assert.equal(markers.length, 4)
    assert.equal(new Set(markers).size, 4, "each diagram must reference its own arrow markers")
    assert.equal(await page.evaluate(() => window.__qa.requests), 1)
    await shot(page, "mvie-distinct-tabs-" + width)
  })

  await check("Olympus: sources, chart gaps, flow and sortable table survive reload", width, async (page) => {
    const sources = [
      { title: "Monthly report", url: "https://example.org/actual-table", domain: "example.org", snippet: "Jan: 12 units. Mar: 30 units.", publishedAt: "2026-01-12", checkedAt: "2026-01-13", readAt: "2026-01-13" },
      { title: "Only a search result", url: "https://example.net/archive", domain: "example.net", snippet: "An ordinary search excerpt.", checkedAt: "2026-01-13" },
    ]
    const blocks = [
      { type: "chart", kind: "line", title: "Помесячно", origin: "sources", sourceRefs: [1], labels: ["Jan", "Feb", "Mar"], series: [{ name: "Продажи", values: [12, null, 30] }] },
      { type: "flow", nodes: [{ id: "raw", label: "Данные" }, { id: "chart", label: "График" }], edges: [{ from: "raw", to: "chart" }] },
      { type: "table", columns: [{ key: "m", label: "Месяц" }, { key: "s", label: "Продажи" }], rows: [["Mar", 30], ["Jan", 12]], sortable: true },
    ]
    const answer = `По отчёту [1]. [Выдуманный путь](https://example.org/invented).\n\n\`\`\`malik-ui\n${JSON.stringify({ v: 1, blocks })}\n\`\`\``
    await send(page, "Покажи динамику продаж, таблицу и схему обработки", { chunks: [answer], sources })
    await assistant(page).locator(".mgu-chart .recharts-wrapper").waitFor({ timeout: 30_000 })
    const row = assistant(page)
    assert.match(await row.locator(".mgu-chart").getAttribute("aria-label"), /Feb — —/u)
    assert.equal(await row.locator('a[href="https://example.org/invented"]').count(), 0)
    assert.equal(await row.locator(".mgu-flow svg path.mgu-flow__edge").count(), 1)
    const sort = row.getByRole("button", { name: "Сортировать по «Продажи»" })
    await sort.click()
    await row.locator('th[aria-sort="descending"]').waitFor()
    assert.match(await row.locator(".mgu-table tbody tr").first().innerText(), /Mar/u)
    await sort.click()
    await row.locator('th[aria-sort="ascending"]').waitFor()
    assert.match(await row.locator(".mgu-table tbody tr").first().innerText(), /Jan/u)
    await row.getByRole("button", { name: "Открыть 2 источников" }).click()
    const drawer = page.getByRole("dialog", { name: "Источники" })
    assert.match(await drawer.locator("header p").innerText(), /2 найдено · 1 прочитано/u)
    await drawer.locator('[data-source-access="read"] summary').click()
    assert.match(await drawer.locator('details[open] blockquote').innerText(), /Mar: 30/u)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await shot(page, `olympus-evidence-${width}`)

    await waitIdle(page)
    await page.reload({ waitUntil: "domcontentloaded" })
    await row.locator(".mgu-chart .recharts-wrapper").waitFor({ timeout: 30_000 })
    assert.equal(await row.locator(".mgu-chart").count(), 1)
    assert.match(await row.locator(".mgu-chart").getAttribute("aria-label"), /Feb — —/u)
    assert.equal(await row.locator(".mgu-flow svg path.mgu-flow__edge").count(), 1)
    assert.equal(await row.locator('a[href="https://example.org/invented"]').count(), 0)
    assert.doesNotMatch(await row.innerText(), /```malik-ui|"sourceRefs"/u)
    const restoredSort = row.getByRole("button", { name: "Сортировать по «Продажи»" })
    await restoredSort.click()
    if (await row.locator('th[aria-sort="ascending"]').count()) await restoredSort.click()
    await row.locator('th[aria-sort="descending"]').waitFor()
    assert.match(await row.locator(".mgu-table tbody tr").first().innerText(), /Mar[\s\S]*30/u)
    await restoredSort.click()
    await row.locator('th[aria-sort="ascending"]').waitFor()
    assert.match(await row.locator(".mgu-table tbody tr").first().innerText(), /Jan[\s\S]*12/u)
    await row.getByRole("button", { name: "Открыть 2 источников" }).click()
    assert.match(await drawer.locator("header p").innerText(), /2 найдено · 1 прочитано/u)
    await drawer.locator('[data-source-access="read"] summary').click()
    assert.match(await drawer.locator('details[open] blockquote').innerText(), /Mar: 30/u)
    assert.equal(await page.evaluate(() => window.__qa.requests), 0, "reload must not regenerate the response")
    await shot(page, `olympus-evidence-reload-${width}`)
  })

  await check("Olympus: verified image loads even if its external thumbnail fails", width, async (page) => {
    await page.route("https://thumb.wikimedia.org/**", (route) => route.abort())
    const doc = { v: 1, blocks: [{ type: "image", aspect: "portrait", image: { query: "Elon Musk", alt: "Портрет Илона Маска" } }] }
    await send(page, "Добавь портрет к справке", { chunks: [`Портрет из открытого источника.\n\n\`\`\`malik-ui\n${JSON.stringify(doc)}\n\`\`\``] })
    const photo = assistant(page).locator('.mgu-photo img[src="/reference-photos/elon-musk.jpg"]')
    await photo.scrollIntoViewIfNeeded({ timeout: 25_000 })
    await page.waitForFunction(() => document.querySelector('.mgu-photo img[src="/reference-photos/elon-musk.jpg"]')?.naturalWidth > 0)
    assert.match(await assistant(page).locator(".mgu-photo__credit").getAttribute("href"), /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/u)
  })

  await check("Olympus: regenerated answer evidence survives reload", width, async (page) => {
    const source = suffix => ({ title: `История ${suffix}`, domain: `${suffix}.example`, url: `https://${suffix}.example/report`, snippet: `История ${suffix}.` })
    await send(page, "Расскажи о городском парке", { chunks: ["Первый ответ [1]."], sources: [source("first")] })
    await waitIdle(page)
    await page.evaluate(plan => window.__qa.queue.push(plan), { chunks: ["Второй ответ [1]."], sources: [source("second")] })
    await regenerate(page)
    await assistant(page).getByText(/Второй ответ/u).waitFor()
    await (await answerAction(page, "Предыдущая версия")).click()
    assert.equal(await assistant(page).locator('.malik-md a[href="https://first.example/report"]').count(), 1)
    assert.equal(await assistant(page).locator('.malik-md a[href="https://second.example/report"]').count(), 0)
    await page.waitForFunction(() => Object.keys(localStorage).some(key => localStorage.getItem(key)?.includes("Второй ответ")))
    await page.waitForFunction(() => sessionStorage.getItem("malik-dashboard-open-chat"))
    await page.reload({ waitUntil: "domcontentloaded" })
    await assistant(page).getByText(/Второй ответ/u).waitFor()
    await (await answerAction(page, "Предыдущая версия")).click()
    await assistant(page).locator('.malik-md a[href="https://first.example/report"]').waitFor()
    await shot(page, `olympus-versions-${width}`)
  })

  await check("Olympus: editing makes a new branch and preserves the original", width, async (page) => {
    await send(page, "Начальная формулировка", { chunks: ["Исходный ответ."] })
    const oldQuestion = page.locator('[data-malik-message="user"]').last()
    await waitIdle(page)
    await oldQuestion.hover()
    await oldQuestion.getByRole("button", { name: "Изменить сообщение и создать ветку" }).click()
    await send(page, "Формулировка в новой ветке", { chunks: ["Ответ в новой ветке."] })
    await assistant(page).getByText("Ответ в новой ветке.").waitFor()
    assert.equal(await page.locator('[data-malik-message="user"]').count(), 1)
    await page.waitForFunction(() => Object.keys(localStorage).some(key => {
      const value = localStorage.getItem(key) || ""
      return value.includes("Исходный ответ.") && value.includes("Ответ в новой ветке.")
    }))
  })

  await check("Olympus: interrupted stream restores the same turn without a second POST", width, async (page) => {
    await send(page, "Объясни, как устроен словарь", { chunks: ["Начало примера. "], cut: true, restore: "Начало примера. Восстановленное завершение." })
    await assistant(page).getByText(/Восстановленное завершение/u).waitFor()
    assert.deepEqual(await page.evaluate(() => [window.__qa.requests, window.__qa.recoveryReads]), [1, 1])
    assert.equal(await page.locator('[data-malik-message="assistant"]').count(), 1)
  })

  await check("MVIE screenshot marks survive zoom and chat reload", width, async (page) => {
    await send(page, "Привет", { chunks: ["Привет."] })
    await assistant(page).getByText("Привет.", { exact: true }).waitFor()
    await waitIdle(page)
    const screenshot = await sharp(Buffer.from('<svg width="400" height="600" xmlns="http://www.w3.org/2000/svg"><rect width="400" height="600" fill="white"/><rect x="40" y="90" width="160" height="72" fill="navy"/><text x="55" y="128" fill="white">Settings</text></svg>')).png().toBuffer()
    await page.route("**/api/chat/flash-image/qa-fixture", route => route.fulfill({ contentType: "image/png", body: screenshot }))
    await page.locator('input[type="file"][multiple]').last().setInputFiles({ name: "qa-screenshot.png", mimeType: "image/png", buffer: screenshot })
    await page.locator(".malik-composer-attachment-preview img").waitFor()
    await send(page, "Куда здесь жать?", { chunks: ["Нажмите Settings."], screenshot: true })
    await assistant(page).getByText("Нажмите Settings.", { exact: true }).waitFor()
    const figure = assistant(page).locator("[data-malik-screenshot-tutorial]")
    const mark = figure.locator('[data-malik-screenshot-box="1"]')
    const assertAligned = async () => {
      // Read both rectangles in one layout to avoid comparing different frames
      // of the desktop/mobile answer-entry animation.
      const original = figure.locator("img").first()
      await original.evaluate(image => image.decode())
      const bounds = await figure.evaluate(parent => {
        const box = parent.querySelector('[data-malik-screenshot-box="1"]')?.getBoundingClientRect()
        const image = parent.querySelector("img")
        const rect = image?.getBoundingClientRect()
        return box && rect ? {
          dx: box.x - rect.x, dy: box.y - rect.y, width: rect.width, height: rect.height,
          markWidth: box.width, markHeight: box.height,
          naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
          pageWidth: document.documentElement.scrollWidth, viewportWidth: document.documentElement.clientWidth,
        } : null
      })
      assert.ok(bounds)
      assert.deepEqual([bounds.naturalWidth, bounds.naturalHeight], [400, 600], "original screenshot decoded")
      assert.ok(bounds.pageWidth <= bounds.viewportWidth + 1, "screenshot must not cause page-level horizontal scrolling")
      assert.ok(Math.abs(bounds.dx - .1 * bounds.width) < 1, JSON.stringify(bounds))
      assert.ok(Math.abs(bounds.dy - .15 * bounds.height) < 1, JSON.stringify(bounds))
      assert.ok(Math.abs(bounds.markWidth - .4 * bounds.width) < 1, JSON.stringify(bounds))
      assert.ok(Math.abs(bounds.markHeight - .12 * bounds.height) < 1, JSON.stringify(bounds))
    }
    await mark.waitFor()
    await assertAligned()
    await figure.getByRole("button", { name: "Увеличить", exact: true }).click()
    await figure.getByRole("button", { name: "Уменьшить", exact: true }).waitFor()
    await assertAligned()
    await waitIdle(page)
    await page.reload({ waitUntil: "domcontentloaded" })
    await mark.waitFor({ timeout: 20000 })
    await assertAligned()
    assert.equal(await figure.getByRole("button", { name: "1. Settings", exact: true }).count(), 1)
    assert.equal(await page.evaluate(() => window.__qa.requests), 0, "reload must not resubmit the question")
    assert.doesNotMatch(await assistant(page).innerText(), /malik-screenshot|attachmentId/)
    await shot(page, `screenshot-reload-${width}`)
  })

  if (TEST_FLASH_PHOTO) await check("OMEGA Flash photo keeps original PNG and JPEG in both composers", width, async (page) => {
    await page.locator(".thome-welcome .malik-model-selector__trigger:visible").first().click()
    await page.getByRole("menuitemradio", { name: /MalikLLM Flash/ }).click()
    const orig = sharp({ create: { width: 64, height: 48, channels: 3, background: "#1675b2" } })
    const png = await orig.clone().png().toBuffer()
    const jpg = await orig.clone().jpeg({ quality: 70 }).withMetadata({ orientation: 3 }).toBuffer()
    for (const [surface, files] of [
      [".thome-welcome", [{ name: "omega-original.png", mimeType: "image/png", buffer: png }, { name: "omega-home.jpg", mimeType: "image/jpeg", buffer: jpg }]],
      [".malik-active-chat-shell", [{ name: "omega-original.jpg", mimeType: "image/jpeg", buffer: jpg }, { name: "omega-thread.png", mimeType: "image/png", buffer: png }]],
    ]) {
      await page.locator(surface + ' input[type="file"][multiple]').last().setInputFiles(files)
      for (const file of files) await page.getByRole("img", { name: new RegExp(file.name.split(".")[0]) }).first().waitFor()
      const answer = surface === ".thome-welcome" ? "В первом изображении основной цвет синий." : "Во вложениях следующего сообщения основной цвет синий."
      await send(page, "Назови основной цвет приложенного изображения", { chunks: [answer] })
      await assistant(page).getByText(answer, { exact: true }).waitFor()
      await waitIdle(page)
      const request = await page.evaluate(() => window.__qa.lastRequest)
      assert.equal(request.model, "malik-flash", "fixture must exercise the Flash browser lane")
      for (const file of files) {
        const sent = request.attachments?.find(attachment => attachment.name === file.name)
        assert.ok(sent, `${surface}: missing original ${file.name}`)
        assert.equal(sent.mime, file.mimeType)
        assert.equal(sent.size, file.buffer.length)
        assert.deepEqual(Buffer.from(sent.base64, "base64"), file.buffer, `${surface}: original bytes must be unchanged`)
      }
    }
    assert.equal(await page.evaluate(() => window.__qa.requests), 2)
  })

  if (process.env.MALIK_QA_TEXT_EXCERPT === "1") await check("OMEGA oversized text keeps the beginning, end and a notice in both composers", width, async (page) => {
    const bookendBytes = Buffer.from("ЗАГОЛОВОК-OMEGA\n" + "т".repeat(650_000) + "\nКОНЕЦ-OMEGA-702")
    for (const [surface, name, answer] of [
      [".thome-welcome", "omega-long-home.txt", "Начальный файл получен."],
      [".malik-active-chat-shell", "omega-long-thread.txt", "Следующее вложение получено."],
    ]) {
      await page.locator(surface + ' input[type="file"][multiple]').last().setInputFiles({ name, mimeType: "text/plain", buffer: bookendBytes })
      await page.getByText(name, { exact: true }).first().waitFor()
      const hasNotice = await page.getByText(/В длинных файлах сохранены начало и конец/).first().isVisible()
      await send(page, "Какой маркер в конце приложенного файла?", { chunks: [answer] })
      await assistant(page).getByText(answer, { exact: true }).waitFor()
      await waitIdle(page)
      const item = await page.evaluate(fileName => window.__qa.lastRequest.attachments?.find(file => file.name === fileName), name)
      assert.ok(item?.text?.includes("ЗАГОЛОВОК-OMEGA"), `${surface}: keep the first section`)
      assert.ok(item.text.endsWith("КОНЕЦ-OMEGA-702"), `${surface}: preserve the actual end, not just a prefix`)
      assert.match(item.text, /середина файла не включена/)
      assert.match(item.text, /Ограничение вложения/)
      assert.ok(item.text.length <= 600_000, "request budget stays bounded")
      assert.equal(hasNotice, true, "the user can see that the file is partial before sending")
    }
    await page.waitForFunction(() => {
      const raw = localStorage.getItem("malik_dashboard_state_v3")
      const parsed = raw ? JSON.parse(raw) : {}
      const saved = parsed.chats?.flatMap(chat => chat.messages || []).flatMap(message => message.attachments || [])
        .find(attachment => attachment.name === "omega-long-thread.txt")
      return saved?.text?.endsWith("КОНЕЦ-OMEGA-702") && saved.text.length <= 180_000
    })
  })

  await check("Olympus: file selection submits the actual attachment", width, async (page) => {
    await send(page, "Начнём работу с текстом", { chunks: ["Текстовый ответ."] })
    await waitIdle(page)
    await page.locator('input[type="file"][multiple]').last().setInputFiles({ name: "olympus-note.txt", mimeType: "text/plain", buffer: Buffer.from("куб и призма") })
    await page.getByText("olympus-note.txt", { exact: true }).first().waitFor()
    await send(page, "Кратко перескажи приложенный файл", { chunks: ["В тексте упомянуты куб и призма."] })
    await assistant(page).getByText(/куб и призма/u).waitFor()
    const sent = await page.evaluate(() => window.__qa.lastRequest.attachments)
    const note = sent?.find(item => item.name === "olympus-note.txt")
    assert.ok(note && /куб и призма/u.test(JSON.stringify(note)), "the request must contain the file contents")
  })

  await check("an error is said plainly, with no pretend thinking left behind", width, async (page) => {
    await send(page, "Сломай ответ", { chunks: words("Начало ответа"), everyMs: 30, thinkMs: 300, error: "Сервис моделей временно недоступен." })
    await waitIdle(page)
    const text = await assistant(page).innerText()
    assert.match(text, /Начало ответа/u, "keep the partial reply")
    assert.match(await assistant(page).locator('[data-malik-answer-notice="interrupted"]').innerText(), /неполным/u)
    await offeredRegeneration(page)
    assert.equal(await page.locator(".malik-live-activity, .malik-thinking-line").count(), 0, "no thinking indicator stays after the error")
    assert.equal(await stopButton(page).count(), 0)
    await shot(page, `error-${width}`)
  })
}

await browser.close()
if (!report.length) {
  console.error("No browser scenarios executed; check MALIK_QA_WIDTHS and MALIK_QA_ONLY.")
  failures += 1
}
if (OUT) {
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 2))
}
console.log(failures ? `\n${failures} chat check(s) failed` : "\nall chat streaming checks passed")
process.exit(failures ? 1 : 0)
