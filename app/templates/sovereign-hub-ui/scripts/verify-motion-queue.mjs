import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test from "node:test"
import { setImmediate as flush } from "node:timers/promises"
import { workTestLoader } from "./work-test-loader.mjs"

const input = { prompt: "orbit", duration: 6, scenes: [] }
const owner = userId => ({ userId, plan: "free" })

test("waiting jobs expire even when the worker is still busy; stale jobs do not consume capacity or quota", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] })
  const started = []
  let finish
  const queue = workTestLoader({
    "./motion-pipeline": {
      renderMotion: async (_input, user) => {
        started.push(user.userId)
        if (started.length === 1) await new Promise(resolve => { finish = resolve })
        return {}
      },
      saveMotionVideo: async () => ({ videoUrl: "/fixture" }),
    },
  })("lib/media/motion-queue.ts")
  t.after(() => { delete globalThis.malikMotionQueue; delete globalThis.malikMotionRenderBusy })
  const first = queue.submitMotionJob(input, owner("first")).job
  const overdue = queue.submitMotionJob(input, owner("second")).job
  t.mock.timers.tick(10_000)
  const later = queue.submitMotionJob(input, owner("third")).job
  const status = job => queue.publicMotionJob(queue.findMotionJob(job.id, job.owner.userId))
  assert.equal(queue.findMotionJob(overdue.id, "first"), undefined)
  assert.equal(queue.submitMotionJob(input, owner("fourth")).error, "BUSY")
  t.mock.timers.tick(129_999)
  assert.equal(status(later).queuePosition, 3)
  t.mock.timers.tick(1)
  assert.equal(status(later).queuePosition, 2)
  assert.equal(status(overdue).stage, "failed")
  assert.match(status(overdue).error, /очередь/iu)
  assert.equal(queue.submitMotionJob(input, owner("second"), overdue.id).job, overdue)
  const retry = queue.submitMotionJob(input, owner("second")).job
  assert.notEqual(retry.id, overdue.id)
  assert.equal(status(retry).queuePosition, 3)
  assert.equal(status(first).stage, "planning")
  t.mock.timers.tick(10_000)
  // No polling between the deadline and the next admission.
  const newest = queue.submitMotionJob(input, owner("fourth")).job
  assert.equal(status(newest).queuePosition, 3)
  queue.cancelMotionJob(newest)
  assert.equal(status(retry).queuePosition, 2)
  finish()
  await flush()
  assert.deepEqual(started, ["first", "second"])
  assert.equal(status(first).stage, "ready")
  assert.equal(status(retry).stage, "ready")
  assert.equal(status(overdue).stage, "failed")
  assert.equal(status(later).stage, "failed")
  assert.equal(status(newest).stage, "cancelled")
  assert.equal(queue.motionCooldown(owner("third")), false)
  assert.equal(queue.motionCooldown(owner("second")), true)
})

test("a worker killed by its time budget reports a timeout, not a user cancellation", async t => {
  const timer = new AbortController()
  t.mock.method(AbortSignal, "timeout", () => timer.signal)
  const { renderMotion, motionErrorMessage } = workTestLoader({
    "./motion-storyboard": {},
    "./motion-runtime": {
      motionRuntime: async () => ({}),
      motionMemoryIsLow: () => false,
      runMotion: async () => {
        timer.abort(new DOMException("elapsed", "TimeoutError"))
        throw new Error("Render cancelled")
      },
    },
    "@/lib/server/render-bandwidth": { renderResponseBudgetBytes: () => 900_000 },
  })("lib/media/motion-pipeline.ts")
  const manual = { ...input, prompt: "", scenes: [{ kind: "orbit", caption: "Earth" }] }
  await assert.rejects(renderMotion(manual, owner("manual"), new AbortController().signal, () => {}, true), error => {
    assert.equal(error.name, "TimeoutError")
    assert.match(motionErrorMessage(error), /не успел/u)
    return true
  })
  assert.doesNotMatch(motionErrorMessage(new Error("private diagnostic")), /private diagnostic/u)
})

const { requestMotionVideo, submitMotionWithRetry } = workTestLoader()("lib/media/motion-client.ts")

// Every response is synthetic. Count POSTs separately: retrying a status read
// must never turn into another (possibly billable) render.
function runClient(t, replies) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] })
  const calls = [], updates = []
  const controller = new AbortController()
  let jobId
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const method = init.method || "GET"
    if (method === "POST") jobId = JSON.parse(init.body).requestId
    calls.push({ method, url, at: Date.now() })
    if (method === "DELETE") return new Response()
    const reply = replies.shift()
    if (reply === "offline") throw new Error("offline")
    if (reply === "truncated") return new Response("{", { status: method === "POST" ? 202 : 200 })
    if (reply instanceof Response) return reply
    if (typeof reply === "number") return new Response(null, { status: reply })
    const result = typeof reply === "string" ? { jobId, stage: reply } : { jobId, ...reply }
    if (reply === "ready") {
      result.videoUrl = "/api/media/asset/" + randomUUID() + "?file=motion.mp4"
      result.format = { fps: 12, frames: 72, quality: "standard", audio: false, width: 720, height: 1280 }
    }
    return Response.json(result, { status: method === "POST" ? 202 : 200 })
  })
  const outcome = requestMotionVideo({ ...input, signal: controller.signal, onUpdate: status => updates.push(status.stage) })
    .catch(error => error)
  const tick = async ms => { await flush(); t.mock.timers.tick(ms); await flush() }
  return { calls, updates, controller, outcome, tick, statusUrl: () => "/api/procedural-video?job=" + jobId }
}

for (const [lost, transient] of [["offline", 404], ["truncated", 503], ["offline", "truncated"]]) {
  test("recover original render after " + lost + " POST and " + transient + " status", async t => {
    const client = runClient(t, [lost, transient, "ready"])
    await client.tick(3_000)
    assert.equal((await client.outcome).format?.frames, 72)
    assert.deepEqual(client.calls.map(call => call.method), ["POST", "GET", "GET"])
    assert.ok(client.calls.slice(1).every(call => call.url === client.statusUrl()))
  })
}

test("a throttled status read honors Retry-After; no repeated stage or new render", async t => {
  const client = runClient(t, ["planning", new Response(null, { status: 429, headers: { "Retry-After": "7" } }), "ready"])
  await client.tick(2_000)
  await client.tick(6_999)
  assert.equal(client.calls.length, 2)
  await client.tick(1)
  assert.equal((await client.outcome).format?.frames, 72)
  assert.deepEqual(client.updates, ["planning"])
  assert.equal(client.calls.at(-1).at, 9_000)
  assert.deepEqual(client.calls.map(call => call.method), ["POST", "GET", "GET"])
})

test("a confirmed rejection preserves the server message without polling", async t => {
  const message = "Движок отключён."
  const client = runClient(t, [Response.json({ ok: false, error: message }, { status: 503 })])
  assert.equal((await client.outcome).message, message)
  assert.deepEqual(client.calls.map(call => call.method), ["POST"])
})

for (const status of [401, 404]) {
  test("a confirmed job stops on HTTP " + status + " without another read or resubmission", async t => {
    const client = runClient(t, ["queued", Response.json({ error: "недоступно" }, { status }), "ready"])
    await client.tick(2_000)
    assert.equal((await client.outcome).message, "недоступно")
    assert.deepEqual(client.calls.map(call => call.method), ["POST", "GET"])
  })
}

test("status polling stops after five malformed reads and explains the failure", async t => {
  const client = runClient(t, ["encoding", ...Array(5).fill("truncated"), "ready"])
  for (let i = 0; i < 5; i++) await client.tick(2_000)
  assert.match((await client.outcome).message, /прочитать статус/u)
  assert.deepEqual(client.updates, ["encoding"])
  assert.equal(client.calls.length, 6)
})

test("after waking past the polling deadline there is no late request", async t => {
  const client = runClient(t, ["encoding", "ready"])
  await client.tick(360_001)
  assert.match((await client.outcome).message, /вовремя/u)
  assert.equal(client.calls.length, 1)
})

test("interrupted admission has a finite recovery budget", async t => {
  const client = runClient(t, ["offline", 503, 502, 504, "ready"])
  for (let i = 0; i < 3; i++) await client.tick(3_000)
  assert.match((await client.outcome).message, /подтвердить запуск/u)
  assert.deepEqual(client.calls.map(call => call.method), ["POST", "GET", "GET", "GET"])
})

test("cancelling during recovery stops retries and targets only the original render", async t => {
  const client = runClient(t, ["offline", 503, "ready"])
  await flush()
  client.controller.abort()
  await client.tick(10_000)
  assert.equal((await client.outcome).name, "AbortError")
  assert.deepEqual(client.calls.map(call => call.method), ["POST", "GET", "DELETE"])
  assert.equal(client.calls.at(-1).url, client.statusUrl())
})

for (const invalid of [{ jobId: randomUUID(), stage: "ready" }, "unknown-stage"]) {
  test("a foreign or invalid status never reaches the chat: " + (invalid.stage || invalid), async t => {
    const client = runClient(t, ["rendering", invalid, "ready"])
    await client.tick(2_000)
    await client.tick(2_000)
    assert.match((await client.outcome).message || "", /неверный статус/u)
    assert.deepEqual(client.updates, ["rendering"])
    assert.equal(client.calls.length, 2)
  })
}

test("a suspended tab does not submit after the busy retry deadline", async () => {
  let now = 0, posts = 0
  await assert.rejects(submitMotionWithRetry({
    submit: async () => ++posts === 1 ? Response.json({ code: "MOTION_BUSY" }, { status: 429 }) : Response.json({}),
    onSubmit() {}, onWaiting() {}, now: () => now, pause: async () => { now += 151_000 },
  }), /занят/u)
  assert.equal(posts, 1)
})

test("deduplicated HTTP render can be recovered with either request ID after lost POST", async t => {
  let userId = "motion-owner", finish, renders = 0
  const runtime = {
    acquireMotionSlot: () => () => {},
    motionRuntime: async () => ({}),
    readMotionBody: async request => request.json(),
  }
  const pipeline = {
    motionQualityIssue: () => null,
    motionErrorMessage: () => "fixture failure",
    renderMotion: async () => {
      renders++
      return await new Promise(resolve => { finish = resolve })
    },
    saveMotionVideo: async () => ({ videoUrl: "/api/media/asset/" + randomUUID() + "?file=motion.mp4" }),
  }
  t.after(() => { delete globalThis.malikMotionQueue; delete globalThis.malikMotionRenderBusy })
  const route = workTestLoader({
    "@/lib/media/request": { resolveMediaUser: async () => ({ authenticated: true, userId, plan: "free" }) },
    "@/lib/media/motion-runtime": runtime, "./motion-runtime": runtime,
    "@/lib/media/motion-pipeline": pipeline, "./motion-pipeline": pipeline,
    "@/lib/media/motion-voice": { configuredMotionVoiceLocales: async () => [] },
    "@/lib/media/asset-store": { isValidMediaAssetId: id => typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id) },
  })("app/api/procedural-video/route.ts")
  const first = randomUUID(), second = randomUUID(), third = randomUUID()
  const endpoint = "http://localhost/api/procedural-video"
  const post = (id, prompt = "orbit") => route.POST(new Request(endpoint, {
    method: "POST", body: JSON.stringify({ requestId: id, prompt, duration: 6, delivery: "chat-job" }),
  }))
  const get = id => route.GET(new Request(endpoint + "?job=" + id))
  const cancel = id => route.DELETE(new Request(endpoint + "?job=" + id, { method: "DELETE" }))
  assert.equal((await post(first)).status, 202)
  assert.equal((await post(second)).status, 202) // The response is lost before the client receives it.
  const recovered = await get(second)
  assert.equal(recovered.status, 200, "a duplicate accepted request must remain pollable by its original request ID")
  assert.equal((await recovered.json()).jobId, second)
  assert.equal((await (await post(second)).json()).jobId, second)
  assert.equal((await post(second, "different prompt")).status, 409)
  userId = "another-account"
  assert.equal((await get(second)).status, 404)
  assert.equal((await cancel(second)).status, 404)
  assert.equal((await post(second)).status, 409)
  userId = "motion-owner"
  for (let n = 0; n < 7; n++) assert.equal((await post(randomUUID())).status, 202)
  assert.equal((await post(third)).status, 429, "bounded alias storage must not create endless entries")
  assert.equal((await get(first)).status, 200)
  assert.equal(renders, 1)
  finish({ data: new Uint8Array([1]), format: { fps: 12, frames: 72 } })
  await flush()
  const a = await (await get(first)).json(), b = await (await get(second)).json()
  assert.equal(a.stage, "ready")
  assert.equal(b.stage, "ready")
  assert.equal(b.jobId, second)
  assert.equal(a.videoUrl, b.videoUrl)
  assert.equal((await (await cancel(second)).json()).jobId, second)
  assert.equal(renders, 1)
})

test("cancel by alias stops the original task and expired aliases release identifiers", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] })
  let finish, renders = 0
  const queue = workTestLoader({
    "./motion-runtime": { acquireMotionSlot: () => () => {} },
    "./motion-pipeline": {
      renderMotion: async () => { renders++; await new Promise(resolve => { finish = resolve }); return {} },
      saveMotionVideo: async () => { throw new Error("cancelled work must never be stored") },
    },
  })("lib/media/motion-queue.ts")
  t.after(() => { delete globalThis.malikMotionQueue; delete globalThis.malikMotionRenderBusy })
  const a = randomUUID(), b = randomUUID()
  const original = queue.submitMotionJob(input, owner("first"), a).job
  assert.equal(queue.submitMotionJob(input, owner("first"), b).job, original)
  const found = queue.findMotionJob(b, "first")
  assert.equal(found, original)
  assert.equal(queue.findMotionJob(b, "second"), undefined)
  queue.cancelMotionJob(found)
  finish()
  await flush()
  assert.equal(queue.publicMotionJob(found, b).stage, "cancelled")
  assert.equal(queue.publicMotionJob(original, b).jobId, b)
  assert.equal(queue.motionCooldown(owner("first")), false)
  assert.equal(renders, 1)
  t.mock.timers.tick(15 * 60_000 + 1)
  assert.equal(queue.findMotionJob(b, "first"), undefined)
  assert.equal(queue.findMotionJob(a, "first"), undefined)
  const next = queue.submitMotionJob(input, owner("second"), b).job
  assert.equal(next.id, b)
  queue.cancelMotionJob(next)
  finish()
  await flush()
})

test("a voice-only correction preserves the Motion job and resolves installed voices before queueing", async () => {
  let locales = []
  const queued = []
  const route = workTestLoader({
    "@/lib/media/request": { resolveMediaUser: async () => ({ authenticated: true, userId: "owner", plan: "free" }) },
    "@/lib/media/motion-runtime": { motionRuntime: async () => ({}), readMotionBody: req => req.json() },
    "@/lib/media/motion-pipeline": { motionQualityIssue: () => null },
    "@/lib/media/motion-queue": { submitMotionJob: job => { queued.push(job); return { job } }, publicMotionJob: job => job },
    "@/lib/media/motion-voice": { configuredMotionVoiceLocales: async () => locales },
    "@/lib/media/asset-store": { isValidMediaAssetId: () => true },
  })("app/api/procedural-video/route.ts")
  const { resolveCodeVideo } = workTestLoader({})("lib/ai/code-video-intent.ts")
  const prompt = "Создай видео кодом об истории Казахстана с озвучкой, 16:9, 12 секунд"
  const history = [{ role: "user", content: prompt }, { role: "assistant", content: "Озвучка ru-RU недоступна.",
    generatedMedia: { kind: "video", provider: "Malik Motion", status: "failed", prompt } }]
  const post = change => route.POST(new Request("http://localhost/api/procedural-video", {
    method: "POST", body: JSON.stringify({ ...resolveCodeVideo(change, history), requestId: randomUUID(), delivery: "chat-job" }),
  }))
  const any = "Ок озвучка какая доступна и том делай"
  const empty = await post(any)
  assert.equal(empty.status, 503)
  assert.match((await empty.json()).error, /без озвучки/iu)
  assert.equal(queued.length, 0)
  locales = ["kk-KZ", "en-US"]
  assert.equal((await post("Ещё раз")).status, 422)
  assert.equal(queued.length, 0)
  assert.equal((await post(any)).status, 202)
  assert.equal(queued[0].narration.locale, "kk-KZ")
  assert.equal(queued[0].duration, 12)
  assert.equal(queued[0].aspect, "16:9")
  assert.ok(queued[0].prompt.startsWith(prompt))
  assert.equal((await post("С озвучкой на английском")).status, 202)
  assert.equal(queued[1].narration.locale, "en-US")
  locales.push("ru-RU")
  assert.equal((await post(any)).status, 202)
  assert.equal(queued[2].narration.locale, "ru-RU")
  locales = []
  assert.equal((await post("Без озвучки")).status, 202)
  assert.equal(queued[3].narration, undefined)
})

test("a required unconfigured narrator cannot spend a storyboard call; silent stories still plan", async t => {
  // Force only local configuration checks; never contact speech or model providers.
  const keys = ["MALIK_MOTION_AZURE_TIER", "MALIK_MOTION_PIPER_DIR", "MALIK_MOTION_KOKORO_KK_DIR"]
  const saved = keys.map(key => process.env[key])
  keys.forEach(key => delete process.env[key])
  t.after(() => keys.forEach((key, i) => {
    if (saved[i] === undefined) delete process.env[key]
    else process.env[key] = saved[i]
  }))
  let plans = 0
  const controller = new AbortController()
  const { renderMotion } = workTestLoader({
    "./motion-runtime": { motionRuntime: async () => ({}), motionMemoryIsLow: () => false },
    "./motion-storyboard": { planMotion: async (_prompt, _duration, _id, _plan, _signal, _repair, brief) => {
      plans++
      if (!brief.narration) controller.abort()
      return { scenes: [{ kind: "orbit", caption: "Луна", narration: "Луна движется по орбите." }] }
    } },
    "@/lib/server/render-bandwidth": { renderResponseBudgetBytes: () => 900_000 },
  })("lib/media/motion-pipeline.ts")
  const render = prompt => renderMotion({ ...input, prompt }, owner("offline"), controller.signal, () => {}, true)
  await assert.rejects(render("Видео про Луну с озвучкой на русском"), /недоступна/u)
  assert.equal(plans, 0, "do not spend a plan on an impossible mandatory voice")
  await assert.rejects(render("Видео про Луну без озвучки"), { name: "AbortError" })
  assert.equal(plans, 1, "text-only or explicitly unvoiced requests bypass voice readiness")
})

test("a registered locale without its requested voice cannot queue a Motion job", async () => {
  const queued = []
  const cancelled = new AbortController()
  let stopDuringProbe = false
  const route = workTestLoader({
    "@/lib/media/request": { resolveMediaUser: async () => ({ authenticated: true, userId: "owner", plan: "free" }) },
    "@/lib/media/motion-runtime": { motionRuntime: async () => ({}), readMotionBody: req => req.json() },
    "@/lib/media/motion-pipeline": { motionQualityIssue: () => null },
    "@/lib/media/motion-queue": { submitMotionJob: job => { queued.push(job); return { job } }, publicMotionJob: job => job },
    "@/lib/media/motion-voice": { configuredMotionVoiceLocales: async (voice = "auto") => {
      if (stopDuringProbe) cancelled.abort()
      return voice === "female" ? [] : ["ru-RU"]
    } },
    "@/lib/media/asset-store": { isValidMediaAssetId: () => true },
  })("app/api/procedural-video/route.ts")
  const { withVoiceRevision } = workTestLoader()("lib/media/motion-brief.ts")
  const prompt = "Сделай видео с русской озвучкой, женским голосом"
  const post = prompt => route.POST(new Request("http://localhost/api/procedural-video", {
    method: "POST", signal: cancelled.signal, body: JSON.stringify({ prompt, duration: 6, requestId: randomUUID(), delivery: "chat-job" }),
  }))
  const refused = await post(prompt)
  assert.equal(refused.status, 422, "registered locale alone does not imply exact voice is available")
  assert.match((await refused.json()).error, /голос/u)
  assert.equal(queued.length, 0)
  assert.equal((await post(prompt.replace("женским", "мужским"))).status, 202)
  assert.equal(queued[0].narration.voice, "male")
  // This is the owner's explicit instruction to use any available speech.
  assert.equal((await post(withVoiceRevision(prompt, "Используй любую доступную озвучку"))).status, 202)
  assert.equal(queued[1].narration.voice, "auto")
  assert.equal(queued[1].narration.locale, "ru-RU")
  stopDuringProbe = true
  assert.equal((await post(prompt.replace("женским", "мужским"))).status, 499)
  assert.equal(queued.length, 2, "an abort during speech preflight must not admit a job")
})
