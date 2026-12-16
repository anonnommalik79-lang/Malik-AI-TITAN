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
