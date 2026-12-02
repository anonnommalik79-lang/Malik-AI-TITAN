/**
 * Local end-to-end smoke. Uses the production route, queue, providers and FFmpeg
 * with test-only account entitlement and provider HTTP fixtures.
 * Run with npm run test:motion-render after installing the Skia runtime.
 */
import assert from "node:assert/strict"
import { randomUUID, createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { register } from "node:module"

process.env.TS_RESOLVE_STUBS = JSON.stringify({
  "@/lib/server/request-entitlement": "./scripts/stubs/switchable-entitlement.mjs",
  "server-only": "./scripts/stubs/server-only.mjs",
})
register(new URL("./ts-resolve-hooks.mjs", import.meta.url), import.meta.url)
const scratch = await mkdtemp(join(tmpdir(), "malik-motion-qa-"))
const output = process.env.MALIK_MOTION_QA_OUTPUT ? resolve(process.env.MALIK_MOTION_QA_OUTPUT) : scratch
await mkdir(output, { recursive: true })
if (process.env.MALIK_MOTION_QA_RUNTIME) {
  await symlink(resolve(process.env.MALIK_MOTION_QA_RUNTIME), join(scratch, ".malik-motion"), "dir")
  await symlink(resolve("scripts"), join(scratch, "scripts"), "dir")
  process.chdir(scratch)
}
process.env.MALIK_MEDIA_DATA_DIR = join(scratch, "assets")
process.env.MALIK_RENDER_BANDWIDTH_GUARD = "1"
process.env.MALIK_RENDER_MAX_RESPONSE_BYTES = "900000"
process.env.MALIK_MOTION_HD = "1"
globalThis.__malikTestPlan = "owner"
process.env.MALIK_OWNER_EMAIL = "motion-qa@example.invalid"
const owner = process.env.MALIK_OWNER_EMAIL
globalThis.__malikTestUser = owner

const { resolveCodeVideo } = await import("../lib/ai/code-video-intent.ts")
const api = await import("../app/api/procedural-video/route.ts")
const assets = await import("../app/api/media/asset/[id]/route.ts")
const { acquireMotionSlot } = await import("../lib/media/motion-runtime.ts")
const endpoint = "http://localhost/api/procedural-video"
const requestFor = (id, method = "GET") => new Request(endpoint + "?job=" + id, { method })
const cases = [
  ["ton-618", "Создай видео кодом про чёрную дыру TON 618 на 30 секунд", 30],
  ["magnetar", "Магнетар туралы 15 секундтық бейне код арқылы жаса", 15],
  ["football", "Create a procedural football animation lasting 8 seconds", 8],
  ["sine-wave", "Синус толқыны туралы 8 секундтық бейне код арқылы жаса", 8],
  ["aurora-ad", "Create a programmatic product promo video for «Aurora» in 8 seconds", 8],
  ["city-history", "Создай видео кодом про развитие цивилизации: первобытное поселение, древний город, средневековый замок, промышленная революция, современный мегаполис и футуристический город будущего, 30 секунд", 30],
  ["native-hd", "Создай видео кодом про чёрную дыру TON 618 в 1080p", 6],
  ["origami-lighthouse", "Create a 9 seconds procedural video of an origami lighthouse rising through lilac clouds", 9],
]

function post(prompt, duration, requestId = randomUUID(), quality) {
  return api.POST(new Request(endpoint, {
    method: "POST",
    body: JSON.stringify({ prompt, duration, requestId, delivery: "chat-job", quality }),
  }))
}

async function finish(id) {
  const until = Date.now() + 60_000
  while (Date.now() < until) {
    const res = await api.GET(requestFor(id))
    assert.equal(res.status, 200)
    const job = await res.json()
    if (["ready", "failed", "cancelled"].includes(job.stage)) return job
    await pause(220)
  }
  assert.fail("Motion job timed out")
}

const original = globalThis.fetch
const providerCalls = []
const providers = {
  "api.cerebras.ai": "CEREBRAS_API_KEY",
  "api.groq.com": "GROQ_API_KEY",
  "generativelanguage.googleapis.com": "GEMINI_API_KEY",
  "api.mistral.ai": "MISTRAL_API_KEY",
  "aihubmix.com": "AIHUBMIX_API_KEY",
  "api-inference.modelscope.cn": "MODELSCOPE_API_KEY",
  "openrouter.ai": "OPENROUTER_API_KEY",
}
let reply
for (const name of Object.values(providers)) process.env[name] = "motion-test-fixture"
globalThis.fetch = async (input, init) => {
  const url = new URL(input)
  assert.ok(url.hostname in providers, "No upstream network access in this test")
  providerCalls.push(url.hostname)
  const body = JSON.parse(init.body)
  if (url.hostname === "api.groq.com" && reply) {
    if (body.response_format) {
      assert.equal(body.response_format.type, "json_schema")
      assert.equal(body.response_format.json_schema.strict, true)
    }
    assert.equal(body.max_completion_tokens, 5500)
    assert.match(body.messages[0].content, /vertical 2D/)
    const content = reply(body)
    return Response.json({ choices: [{ message: { content } }] })
  }
  return Response.json({ error: { message: "fixture provider unavailable" } }, { status: 503 })
}

const shape = (type, x, y, w, h, color, extra = {}) => ({ type, x, y, w, h, color, ...extra })
const artwork = {
  audio: "ambient",
  scenes: [{
    caption: "Origami lighthouse",
    background: "191237",
    camera: { x: .54, y: .42, zoom: 1.12 },
    objects: [
      shape("particles", .5, .49, .98, .75, "E1BFFF", { count: 52 }),
      shape("glow", .5, .37, .91, .35, "B498FF", { opacity: .74 }),
      shape("orb", .71, .27, .22, .18, "C398FF", { orbit: .08 }),
      shape("polygon", .5, .55, .36, .39, "E9DDFE", {
        toY: .44, points: [[0, 1], [.24, .13], [.5, 0], [.72, .13], [1, 1]],
      }),
      shape("polygon", .525, .55, .18, .39, "7C4DAB", {
        toY: .44, points: [[0, 0], [1, 1], [0, .9]],
      }),
      shape("wave", .5, .79, .88, .06, "E2BAFF"),
      shape("text", .5, .89, .88, .043, "FFEDFF", { text: "Lighthouse in lilac", endOpacity: .7 }),
      shape("starfield", .5, .5, 1, 1, "DDD1FF", { count: 55, opacity: .45 }),
      shape("ribbon", .49, .26, .74, .16, "D9AEFF", { opacity: .5 }),
      shape("spiral", .5, .2, .52, .12, "F2ADFF", { opacity: .6 }),
      shape("wireframe", .29, .27, .65, .48, "C49CFF", { opacity: .5 }),
      shape("flare", .72, .24, .59, .16, "E7DEFF", { opacity: .7 }),
      shape("grid", .5, .56, .84, .75, "78549E", { count: 24, opacity: .33 }),
      shape("orbits", .54, .47, .42, .23, "C9C7FA", { opacity: .5 }),
      shape("bars", .51, .73, .25, .14, "CFB8F5", { count: 8, opacity: .55 }),
    ],
  }],
}

try {
  const duplicate = join(scratch, "duplicate.json")
  const title = shape("text", .5, .8, .6, .05, "FFFFFF", { text: "Original title" })
  const circle = shape("circle", .43, .45, .55, .3, "FFB677")
  const scene = { kind: "storyboard", background: "120921", caption: "Title", objects: [circle, title] }
  await writeFile(duplicate, JSON.stringify({
    duration: 8,
    scenes: [scene, { ...scene, caption: "Next title", objects: [circle, { ...title, text: "Next title" }] }],
  }))
  assert.throws(() => execFileSync(resolve(".malik-motion/bin/python"), [
    resolve("scripts/procedural-video/render.py"), duplicate, join(scratch, "duplicate.mp4"),
  ], { stdio: ["ignore", "pipe", "pipe"] }),
  error => /shot 2 repeats the previous composition/.test(String(error.stderr)))
  console.log("PASS visual QA rejects an unchanged picture with a different title")

  const release = acquireMotionSlot()
  assert.ok(release)
  const waitingResponse = await post("TON 618", 4)
  const waiting = await waitingResponse.json()
  assert.equal(waiting.stage, "queued")
  assert.equal((await (await post("TON 618", 4)).json()).jobId, waiting.jobId)
  globalThis.__malikTestUser = "another-user"
  assert.equal((await api.GET(requestFor(waiting.jobId))).status, 404)
  assert.equal((await api.DELETE(requestFor(waiting.jobId, "DELETE"))).status, 404)
  globalThis.__malikTestUser = owner
  assert.equal((await (await api.DELETE(requestFor(waiting.jobId, "DELETE"))).json()).stage, "cancelled")
  release()
  console.log("PASS queue waits behind CPU lock, deduplicates, isolates owners and cancels")

  const staticArt = join(scratch, "static-art.json")
  await writeFile(staticArt, JSON.stringify({
    duration: 4,
    scenes: [{ ...scene, objects: [circle, { ...title, toX: .8 }] }],
  }))
  assert.throws(() => execFileSync(resolve(".malik-motion/bin/python"), [
    resolve("scripts/procedural-video/render.py"), staticArt, join(scratch, "static-art.mp4"),
  ], { stdio: ["ignore", "pipe", "pipe"] }),
  error => /no visible artwork motion/.test(String(error.stderr)))
  console.log("PASS visual QA rejects a still image even when its text moves")

  const mostlyStill = join(scratch, "mostly-still.json")
  await writeFile(mostlyStill, JSON.stringify({
    duration: 4,
    scenes: [
      { ...scene, weight: 8 },
      { ...scene, weight: 1, background: "132551", objects: [{ ...circle, x: .2, toX: .8 }, title] },
    ],
  }))
  assert.throws(() => execFileSync(resolve(".malik-motion/bin/python"), [
    resolve("scripts/procedural-video/render.py"), mostlyStill, join(scratch, "mostly-still.mp4"),
  ], { stdio: ["ignore", "pipe", "pipe"] }),
  error => /no visible artwork motion across enough of the timeline/.test(String(error.stderr)))
  console.log("PASS a brief moving scene cannot conceal a mostly static video")

  const hdPrompt = "Создай видео кодом про TON 618 в 1080p"
  const tooLong = resolveCodeVideo("Create a procedural video about TON 618 in 1080p, 30s")
  assert.equal(tooLong.duration, 30)
  assert.equal((await post(tooLong.prompt, tooLong.duration)).status, 400)
  assert.equal((await post(hdPrompt, 6, undefined, "4k")).status, 400)
  process.env.MALIK_MOTION_HD = "0"
  assert.equal((await post(hdPrompt, 6)).status, 503)
  process.env.MALIK_MOTION_HD = "1"
  process.env.MALIK_RENDER_MAX_RESPONSE_BYTES = "500000"
  assert.equal((await post(hdPrompt, 6)).status, 503)
  process.env.MALIK_RENDER_MAX_RESPONSE_BYTES = "900000"
  console.log("PASS HD fails explicitly for unsupported duration, quality, disabled capacity and undersized budget")

  const results = []
  for (const [name, prompt, seconds] of cases) {
    const intent = resolveCodeVideo(prompt)
    assert.ok(intent, prompt)
    assert.equal(intent.duration, seconds)
    if (name === "origami-lighthouse") {
      // First request intentionally produces a valid but invisible composition.
      // Real frame QA fails it. The second response also needs syntax repair.
      reply = body => {
        if (!body.messages.at(-1).content.includes("visually blank")) {
          return JSON.stringify({ scenes: [{
            caption: "Invisible frames", background: "000000",
            objects: [shape("rect", .5, .5, .2, .2, "000000"), shape("circle", .5, .5, .2, .2, "000000")],
          }] })
        }
        return JSON.stringify(artwork).replace(/}$/, ",}")
      }
    }

    const response = await post(intent.prompt, intent.duration)
    assert.equal(response.status, 202, name)
    const job = await finish((await response.json()).jobId)
    assert.equal(job.stage, "ready", JSON.stringify(job))
    assert.equal(job.mode, reply ? "ai" : "local")
    assert.ok(job.previewUrl)
    const assetId = new URL(job.videoUrl, endpoint).pathname.split("/").at(-1)
    const request = new Request(new URL(job.videoUrl, endpoint))
    const ctx = { params: Promise.resolve({ id: assetId }) }
    const head = await assets.HEAD(request, ctx)
    assert.equal(head.headers.get("content-type"), "video/mp4")
    const range = await assets.GET(new Request(request, { headers: { Range: "bytes=0-31" } }), ctx)
    assert.equal(range.status, 206)
    assert.equal((await range.arrayBuffer()).byteLength, 32)
    const download = await assets.GET(request, ctx)
    assert.equal(download.status, 200, "Full MP4 must fit the Render bandwidth guard")
    const data = Buffer.from(await download.arrayBuffer())
    assert.equal(data.length, job.bytes)
    const file = join(output, name + ".mp4")
    await writeFile(file, data)
    const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", file]))
    const [video, audio] = probe.streams
    assert.deepEqual(job.format, {
      quality: name === "native-hd" ? "1080p" : "standard",
      width: video.width, height: video.height, fps: Number(video.r_frame_rate.split("/")[0]),
    })
    assert.ok(data.length <= 900_000)
    if (name === "native-hd") {
      assert.equal(video.width, 1080)
      assert.equal(video.height, 1920)
      assert.equal(video.r_frame_rate, "15/1")
      assert.equal(+video.nb_frames, 90)
      console.log("PASS request → queue → asset → decoded native 1080×1920, 90 frames")
    }
    if (name === "ton-618" || name === "city-history") {
      assert.equal(+video.nb_frames, 360)
      const shotFrames = Array.from({ length: 6 }, (_, shot) => execFileSync("ffmpeg", [
        "-v", "error", "-ss", String(shot * 5 + 2.5), "-i", file, "-frames:v", "1",
        "-vf", "crop=iw:ih*0.74:0:0,scale=48:64,format=gray", "-f", "rawvideo", "-",
      ]))
      for (let i = 0; i < shotFrames.length; i++) {
        for (const earlier of shotFrames.slice(0, i)) {
          const frame = shotFrames[i]
          const difference = frame.reduce((sum, value, index) => sum + Math.abs(value - earlier[index]), 0) / frame.length
          assert.ok(difference > (name === "ton-618" ? 7 : 4), `${name} shot ${i + 1} is too similar to an earlier shot`)
        }
      }
      console.log("PASS", name, "has six visibly distinct compositions above the title area")
    }
    if (["magnetar", "football", "sine-wave", "aurora-ad"].includes(name)) {
      const shots = Array.from({ length: 3 }, (_, shot) => execFileSync("ffmpeg", [
        "-v", "error", "-ss", String((shot + .5) * seconds / 3), "-i", file,
        "-frames:v", "1", "-vf", "crop=iw:ih*0.74:0:0,scale=48:64,format=gray",
        "-f", "rawvideo", "-",
      ]))
      for (let i = 1; i < shots.length; i++) {
        for (const earlier of shots.slice(0, i)) {
          const difference = shots[i].reduce((sum, value, index) => sum + Math.abs(value - earlier[index]), 0) / earlier.length
          assert.ok(difference > 3, name + ": repeated composition in shot " + (i + 1))
        }
      }
      console.log("PASS", name, "distinct visual shots")
    }
    assert.equal(video.codec_name, "h264")
    assert.equal(audio.codec_name, "aac")
    assert.equal(+video.duration, seconds)
    assert.equal(+audio.duration, seconds)
    const samples = execFileSync("ffmpeg", ["-v", "error", "-xerror", "-i", file, "-map", "0:a:0", "-f", "s16le", "-"], { maxBuffer: 2_000_000 })
    assert.ok(samples.some(byte => byte !== 0), "Audio must have nonzero samples")
    const sha256 = createHash("sha256").update(data).digest("hex")
    results.push({ name, seconds, mode: job.mode, frames: Number(video.nb_frames), bytes: data.length, format: job.format, sha256 })
    console.log("PASS", results.at(-1))
  }
  assert.equal(new Set(providerCalls).size, 7)
  assert.equal(new Set(results.map(result => result.sha256)).size, cases.length)
  await writeFile(join(output, "metrics.json"), JSON.stringify(results, null, 2) + "\n")
} finally {
  globalThis.fetch = original
  await rm(scratch, { recursive: true, force: true })
}
