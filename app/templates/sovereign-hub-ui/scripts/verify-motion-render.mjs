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
const originalCwd = process.cwd()
const output = process.env.MALIK_MOTION_QA_OUTPUT ? resolve(process.env.MALIK_MOTION_QA_OUTPUT) : scratch
await mkdir(output, { recursive: true })
if (process.env.MALIK_MOTION_QA_RUNTIME) {
  const directoryLink = process.platform === "win32" ? "junction" : "dir"
  await symlink(resolve(process.env.MALIK_MOTION_QA_RUNTIME), join(scratch, ".malik-motion"), directoryLink)
  await symlink(resolve("scripts"), join(scratch, "scripts"), directoryLink)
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
const { acquireMotionSlot, motionHdMemoryIsLow } = await import("../lib/media/motion-runtime.ts")
const endpoint = "http://localhost/api/procedural-video"
const requestFor = (id, method = "GET") => new Request(endpoint + "?job=" + id, { method })
const motionPython = resolve(process.platform === "win32" ? ".malik-motion/Scripts/python.exe" : ".malik-motion/bin/python")
const cases = [
  ["ton-618", "Создай видео кодом про чёрную дыру TON 618 на 30 секунд", 30],
  ["magnetar", "Магнетар туралы 15 секундтық бейне код арқылы жаса", 15],
  ["football", "Create a procedural football animation lasting 8 seconds", 8],
  ["sine-wave", "Синус толқыны туралы 8 секундтық бейне код арқылы жаса", 8],
  ["aurora-ad", "Create a programmatic product promo video for «Aurora» in 8 seconds", 8],
  ["city-history", "Создай видео кодом про развитие цивилизации: первобытное поселение, древний город, средневековый замок, промышленная революция, современный мегаполис и футуристический город будущего, 30 секунд", 30],
  ["chat-code-brief", "Создай 10-секундное видео кодом про чёрную дыру TON 618.\n\nСамостоятельно напиши код, исполни его, проверь кадры и отрендери финальное видео.\n\nНе отправляй исходный код, инструкции или ZIP. Верни готовый MP4 с видеоплеером непосредственно в чате.", 10],
  ["native-hd", "Создай видео кодом про чёрную дыру TON 618 в 1080p", 6],
  ["origami-lighthouse", "Create a 9 seconds procedural video of an origami lighthouse rising through lilac clouds", 9],
  ["coffee-shorts", "Create a 9 seconds procedural Shorts video about brewing a cup of coffee", 9],
  ["paper-flight", "Create a 9 seconds procedural Shorts video about how a paper airplane glides", 9],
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
const originalAvailable = process.availableMemory
const originalConstraint = process.constrainedMemory
const MiB = 1024 * 1024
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

const shot = (caption, background, objects, extra = {}) => ({ caption, background, objects, ...extra })
const coffee = {audio:"pulse",scenes:[
  shot("Сначала зерно", "281521", [
    shape("glow",.52,.48,.84,.5,"CC724F"), shape("ellipse",.35,.49,.32,.28,"C07848",{rotation:-24,toY:.45}),
    shape("path",.35,.49,.18,.21,"492827",{points:[[.72,.04],[.38,.34],[.62,.59],[.31,.96]],toY:.45}),
    shape("ellipse",.69,.56,.28,.26,"A66446",{rotation:37,toX:.52}),
  ], {headline:"ОТ ЗЕРНА ДО ЧАШКИ",transition:"wipe",camera:{x:.47,y:.44,zoom:1.12}}),
  shot("Вода проходит через кофе", "321D12", [
    shape("polygon",.5,.48,.67,.36,"B97652",{points:[[0,0],[1,0],[.6,1],[.4,1]]}),
    shape("ellipse",.5,.325,.62,.095,"4F2923"),
    shape("path",.49,.275,.32,.16,"FFEAB0",{points:[[.1,0],[.32,.17],[.58,.5],[.63,1]],toX:.55}),
    shape("arrow",.77,.48,.22,.16,"FFD465",{rotation:87,toY:.59}),
  ], {transition:"fade"}),
  shot("Готово: тёплая чашка", "3E2825", [
    shape("ellipse",.5,.72,.86,.11,"BE8E73"),shape("rect",.49,.604,.49,.23,"EACAA0"),
    shape("ring",.72,.58,.2,.14,"EACAA0"),shape("ellipse",.49,.487,.49,.095,"4F2923"),
    shape("path",.48,.35,.21,.24,"FFE1C7",{points:[[.61,1],[.25,.72],[.33,.48],[.8,.24],[.45,.04]],toY:.31,opacity:.64}),
  ], {camera:{x:.52,y:.53,zoom:1.13}}),
]}
const flight = {audio:"bright",scenes:[
  shot("Сложенный лист становится крылом", "142D4B", [
    shape("polygon",.52,.48,.64,.31,"E1EEFA",{points:[[0,.06],[1,.45],[.27,1],[.36,.51]],toX:.67,toY:.42}),
    shape("path",.48,.48,.36,.22,"5A98CD",{points:[[.17,.08],[.47,.46],[.34,1]],toX:.63,toY:.42}),
    shape("glow",.59,.55,.92,.55,"3783C5"),
  ], {headline:"ПОЧЕМУ ЛЕТИТ БУМАГА?",transition:"wipe"}),
  shot("Поток проходит вдоль крыла", "11394C", [
    shape("polygon",.5,.48,.73,.26,"DBF4FF",{points:[[0,.63],[.61,.13],[1,.49],[.63,.7]],toY:.45}),
    shape("path",.51,.34,.87,.12,"7FE6FB",{points:[[0,.7],[.21,.65],[.46,.3],[.73,.26],[1,.65]],toY:.30}),
    shape("arrow",.49,.63,.52,.16,"7FE6FB",{toX:.67}),
  ], {transition:"fade"}),
  shot("Плавный спуск без двигателя", "202B56", [
    shape("orb",.78,.3,.18,.12,"FFBB5C"),
    shape("polygon",.35,.45,.45,.20,"F1F9FF",{points:[[0,.08],[1,.32],[.3,1],[.32,.5]],toX:.78,toY:.62}),
    shape("path",.45,.67,.69,.34,"7FA5E2",{points:[[0,.14],[.2,.25],[.43,.46],[.78,.69],[1,.8]],toX:.49}),
  ], {camera:{x:.63,y:.55,zoom:1.14}}),
]}

try {
  // Unavailable narration is a preflight decision, not a failed render or silent MP4.
  const voiceEnvNames = ["MALIK_MOTION_AZURE_KEY", "MALIK_MOTION_PIPER_DIR", "MALIK_MOTION_KOKORO_KK_DIR", "MALIK_MOTION_BUNDLED_RU"]
  const savedVoiceEnv = Object.fromEntries(voiceEnvNames.map(key => [key, process.env[key]]))
  try {
    voiceEnvNames.forEach(key => delete process.env[key])
    const missingVoiceId = randomUUID()
    const requests = [
      () => post("Видео кодом с озвучкой руского языка про Қазақстан", 8, missingVoiceId),
      () => api.POST(new Request(endpoint, { method: "POST", body: JSON.stringify({
        prompt: "Видео кодом с голосом на русском", duration: 8,
      }) })),
      () => api.POST(new Request(endpoint, { method: "POST", body: JSON.stringify({
        duration: 8, narration: { locale: "ru-RU" },
        scenes: [{ kind: "orbit", caption: "Луна", narration: "Лунная орбита." }],
      }) })),
    ]
    const beforeVoice = providerCalls.length
    for (const request of requests) {
      const rejected = await request()
      assert.equal(rejected.status, 503)
      const message = await rejected.json()
      assert.equal(message.code, "MOTION_VOICE_UNAVAILABLE")
      assert.match(message.error, /ru-RU/u)
      assert.equal(message.jobId, undefined)
    }
    assert.equal((await api.GET(requestFor(missingVoiceId))).status, 404)
    assert.equal(providerCalls.length, beforeVoice)
    assert.deepEqual((await (await api.GET(new Request(endpoint))).json()).configuredNarrationLocales, [])
    console.log("PASS missing voice is rejected before queues, providers and MP4 (chat, direct and manual)")
  } finally {
    for (const [key, value] of Object.entries(savedVoiceEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
  const duplicate = join(scratch, "duplicate.json")
  const title = shape("text", .5, .8, .6, .05, "FFFFFF", { text: "Original title" })
  const circle = shape("circle", .43, .45, .55, .3, "FFB677")
  const scene = { kind: "storyboard", background: "120921", caption: "Title", objects: [circle, title] }
  await writeFile(duplicate, JSON.stringify({
    duration: 8,
    scenes: [scene, { ...scene, caption: "Next title", objects: [circle, { ...title, text: "Next title" }] }],
  }))
  assert.throws(() => execFileSync(motionPython, [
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
  assert.throws(() => execFileSync(motionPython, [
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
  assert.throws(() => execFileSync(motionPython, [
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

  const memoryError = /Недостаточно свободной памяти для 1080p/
  process.constrainedMemory = () => 0
  process.availableMemory = () => 0
  assert.equal(motionHdMemoryIsLow(), false, "Host readings are not container limits")
  process.constrainedMemory = () => 512 * MiB
  for (const [available, blocked] of [[undefined, false], [-1, false], [0, true], [128 * MiB - 1, true], [128 * MiB, false]]) {
    process.availableMemory = () => available
    assert.equal(motionHdMemoryIsLow(), blocked, String(available))
  }
  process.availableMemory = () => 96 * MiB
  const initialCalls = providerCalls.length
  const direct = await api.POST(new Request(endpoint, {
    method: "POST", body: JSON.stringify({ prompt: hdPrompt, duration: 6 }),
  }))
  assert.equal(direct.status, 503)
  assert.match((await direct.json()).error, memoryError)
  const queued = await post(hdPrompt, 6)
  assert.equal(queued.status, 202)
  const blocked = await finish((await queued.json()).jobId)
  assert.equal(blocked.stage, "failed")
  assert.match(blocked.error, memoryError)
  assert.equal(blocked.videoUrl, undefined)
  assert.equal(providerCalls.length, initialCalls, "Low-memory HD must not contact planners")
  console.log("PASS low memory rejects direct and queued HD explicitly, before planning")

  process.availableMemory = () => 256 * MiB
  reply = () => {
    process.availableMemory = () => 96 * MiB
    return JSON.stringify(artwork)
  }
  const afterPlanning = await post(hdPrompt, 6)
  assert.equal(afterPlanning.status, 202)
  const stopped = await finish((await afterPlanning.json()).jobId)
  assert.equal(stopped.stage, "failed")
  assert.match(stopped.error, memoryError)
  assert.equal(stopped.previewUrl, undefined)
  assert.equal(stopped.videoUrl, undefined)
  reply = undefined
  console.log("PASS memory is rechecked after planning, before starting Skia")

  const results = []
  for (const [name, prompt, seconds] of cases) {
    const intent = resolveCodeVideo(prompt)
    assert.ok(intent, prompt)
    assert.equal(intent.duration, seconds)
    if (name === "coffee-shorts" || name === "paper-flight") {
      reply = body => {
        const wire = body.response_format?.json_schema?.schema?.properties?.scenes?.items?.properties
        assert.ok(wire?.headline && wire?.camera && wire?.objects?.items?.properties?.points)
        return JSON.stringify(name === "coffee-shorts" ? coffee : flight)
      }
    } else if (name === "origami-lighthouse") {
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
    if (name === "ton-618") {
      console.log("PASS standard render succeeds under the same constrained memory reading")
      process.constrainedMemory = originalConstraint
      process.availableMemory = originalAvailable
    }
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
      frames: Number(video.nb_frames), audio: Boolean(audio),
    })
    assert.ok(data.length <= 900_000)
    if (name === "coffee-shorts" || name === "paper-flight") {
      function sample(at) {
        const pixels = execFileSync("ffmpeg", ["-v", "error", "-ss", String(at), "-i", file, "-frames:v", "1",
          "-vf", "scale=72:128:flags=area,format=rgb24", "-f", "rawvideo", "-"])
        assert.equal(pixels.length, 72 * 128 * 3)
        return pixels
      }
      const opening = sample(1.4)
      let gold = 0
      for (let i = 0; i < 72 * 28 * 3; i += 3) if (opening[i] > 165 && opening[i + 1] > 132 && opening[i + 2] + 54 < opening[i + 1]) gold++
      assert.ok(gold > 14, `${name}: native gold headline should be visible in the top safe zone`)
      const art = [1.4, 4.5, 7.5].map(t => sample(t).subarray(72 * 35 * 3, 72 * 91 * 3))
      for (let i = 1; i < art.length; i++) for (const other of art.slice(0, i)) {
        const difference = art[i].reduce((total, v, p) => total + Math.abs(v - other[p]), 0) / other.length
        assert.ok(difference > 15, `${name}: compositions must differ independently of captions`)
      }
      console.log("PASS", name, "native opening typography and three distinct encoded scenes")
    }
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
  assert.equal((await post("Create a procedural animation at 60 FPS", 4)).status, 422)
  const silent = await (await post("Создай видео про TON 618 без звука и надписей, 16:9", 4)).json()
  const silentResult = await finish(silent.jobId)
  assert.equal(silentResult.stage, "ready", silentResult.error)
  assert.equal(silentResult.format.audio, false)
  assert.ok(silentResult.format.width > silentResult.format.height)
  const silentRequest = new Request("http://localhost" + silentResult.videoUrl)
  const silentId = silentResult.videoUrl.split("/").at(-1).split("?")[0]
  const silentDownload = await assets.GET(silentRequest, { params: Promise.resolve({ id: silentId }) })
  const silentOutput = join(output, "silent-landscape.mp4")
  await writeFile(silentOutput, Buffer.from(await silentDownload.arrayBuffer()))
  const silentStreams = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", silentOutput])).streams
  assert.deepEqual(silentStreams.map(stream => stream.codec_type), ["video"])
  console.log("PASS 16:9 landscape, exact frame count and absent audio track when requested")

  reply = () => JSON.stringify({ scenes: [
    shot("Sun on the water", "132C43", [], { world: { environment: "ocean", light: "dusk", framing: "close", seed: 55 } }),
  ], audio: "cinematic" })
  const coastal = await (await post("Create a photorealistic ocean sunset in 16:9", 4)).json()
  const coastResult = await finish(coastal.jobId)
  assert.equal(coastResult.stage, "ready", coastResult.error)
  assert.equal(coastResult.mode, "ai")
  assert.equal(coastResult.format.frames, 72)
  assert.ok(coastResult.format.width > coastResult.format.height)
  console.log("PASS realistic world from the real chat endpoint renders a verified MP4")
  reply = () => JSON.stringify(coffee)
  const flat = await (await post("Сделай фотореализм про TON 618", 4)).json()
  const rejected = await finish(flat.jobId)
  assert.equal(rejected.stage, "failed")
  assert.match(rejected.error, /детализированный сценарий/u)
  assert.ok(!rejected.videoUrl)
  console.log("PASS an explicit photorealism request cannot become a flat fallback MP4")

  // Reproduce the screenshot failure: a plausible 10s MP4 with an
  // opening title and a generic yellow orb, but no actual story.
  const plainIntro = {audio:"ambient",scenes:[shot("Кира Великий: начало","151414",[
    shape("orb",.5,.47,.26,.22,"F8C729",{toX:.59}),
    shape("particles",.5,.49,.55,.56,"DDC9A1",{count:26}),
  ])]}
  let titleAttempts = 0
  const cloak=(x,y,w,h,opts={})=>shape("polygon",x,y,w,h,"7E382F",{
    points:[[.38,0],[.7,.09],[.95,.76],[.79,.96],[.1,1],[.12,.76]],...opts,
  })
  const titleStory={audio:"cinematic",scenes:[
    shot("Кира входит в город","2C4249",[
      cloak(.38,.58,.15,.26,{toX:.57}),shape("ellipse",.38,.445,.071,.065,"DFC7A2",{toX:.57}),
    ],{world:{environment:"city",light:"dawn",framing:"wide",seed:289},transition:"cut"}),
    shot("Печать раскрывает путь","422A1C",[
      shape("rect",.52,.54,.70,.37,"8F785B",{material:"wood",toX:.47}),
      shape("ellipse",.56,.5,.28,.17,"B75E35",{material:"ceramic",spin:48,toX:.47}),
      shape("rect",.55,.5,.08,.055,"E4BE71",{material:"steel",spin:48,toX:.46}),
    ],{world:{environment:"studio",light:"studio",framing:"macro",seed:289},transition:"cut",cutSound:"breath"}),
    shot("Кира выбирает дорогу","9D694C",[
      cloak(.56,.52,.19,.29,{toX:.68,toY:.56}),shape("ellipse",.56,.36,.082,.074,"DFC7A2",{toX:.68,toY:.40}),
    ],{world:{environment:"alpine",light:"dusk",framing:"wide",seed:412},transition:"cut"}),
  ]}
  reply = body => {
    titleAttempts++
    if (titleAttempts === 2) assert.match(body.messages.at(-1).content,/brief:story-shots/)
    return JSON.stringify(titleAttempts === 1 ? plainIntro : titleStory)
  }
  const titled = await finish((await (await post("Кира Великий",10)).json()).jobId)
  assert.equal(titled.stage,"ready",titled.error)
  assert.equal(titled.mode,"ai")
  assert.equal(titled.format.frames,180)
  assert.equal(titleAttempts,2)
  const titledUrl=new URL(titled.videoUrl,"http://localhost")
  const titledAsset=await assets.GET(new Request(titledUrl),{params:Promise.resolve({id:titledUrl.pathname.split("/").at(-1)})})
  assert.equal(titledAsset.status,200)
  const titledFile=join(output,"short-title-three-scenes.mp4")
  await writeFile(titledFile,Buffer.from(await titledAsset.arrayBuffer()))
  const titledStills=[1.66,5,8.33].map(t=>execFileSync("ffmpeg",[
    "-v","error","-ss",String(t),"-i",titledFile,"-frames:v","1","-vf","crop=iw:ih*.68:0:ih*.14,scale=36:64,format=gray","-f","rawvideo","-",
  ]))
  for (let i=1;i<titledStills.length;i++) for(const older of titledStills.slice(0,i)){
    const difference=titledStills[i].reduce((sum,v,p)=>sum+Math.abs(v-older[p]),0)/older.length
    assert.ok(difference>9,"short title scenes must differ above the subtitle band")
  }
  reply = () => JSON.stringify(plainIntro)
  const badTitle = await finish((await (await post("Кира Великий: начало",10)).json()).jobId)
  assert.equal(badTitle.stage,"failed")
  assert.match(badTitle.error,/Черновой ролик не отправлен/u)
  assert.ok(!badTitle.videoUrl)
  console.log("PASS short title: repair orb to three distinct decoded scenes; unrepaired intro is never published")

  // Provider HTTP failures are fixtures, but queue, renderer, storage and
  // downloaded MP4 below are real. No TTS is requested or mocked.
  reply = undefined
  const watchPrompt = "/motion Создай фотореалистичный CGI-ролик механических наручных часов. Длительность 8 секунд, формат 16:9. Сделай три разных плана. Сначала покажи часы целиком в мягком студийном свете. Затем плавно приблизь камеру к циферблату, чтобы были видны фактура металла, деления и движение секундной стрелки. В финале покажи часы сбоку, чтобы свет скользил по стеклу и корпусу. Добавь тихую атмосферную музыку. Без диктора. Без надписей и логотипов. Покажи ход рендера и верни готовый MP4 с плеером и кнопкой скачивания прямо в чате."
  const watchIntent = resolveCodeVideo(watchPrompt)
  assert.ok(watchIntent)
  assert.equal(watchIntent.duration, 8)
  const watchStart = Date.now()
  const watchPost = await post(watchIntent.prompt, watchIntent.duration)
  assert.equal(watchPost.status, 202)
  const watchJob = await finish((await watchPost.json()).jobId)
  assert.equal(watchJob.stage, "ready", watchJob.error)
  assert.equal(watchJob.mode, "local")
  assert.equal(watchJob.narration, undefined)
  const watchUrl = new URL(watchJob.videoUrl, endpoint)
  const watchCtx = {params:Promise.resolve({id:watchUrl.pathname.split("/").at(-1)})}
  const watchDownload = await assets.GET(new Request(watchUrl), watchCtx)
  assert.equal(watchDownload.status, 200)
  const watchFile = join(output,"mechanical-watch.mp4")
  await writeFile(watchFile, Buffer.from(await watchDownload.arrayBuffer()))
  const watchStreams = JSON.parse(execFileSync("ffprobe", ["-v","error","-show_streams","-of","json",watchFile])).streams
  assert.equal(watchStreams[0].codec_name,"h264")
  assert.equal(+watchStreams[0].duration,8)
  assert.equal(watchStreams[0].width * 9,watchStreams[0].height * 16)
  assert.equal(+watchStreams[0].nb_frames,watchJob.format.frames)
  assert.equal(watchStreams[1].codec_name,"aac")
  assert.ok(Math.abs(+watchStreams[1].duration-8)<.1)
  execFileSync("ffmpeg",["-v","error","-xerror","-i",watchFile,"-f","null","-"])
  for (const [index,at] of [1.3,4,6.7].entries()) execFileSync("ffmpeg",["-y","-v","error","-ss",String(at),"-i",watchFile,"-frames:v","1",join(output,"watch-shot-"+(index+1)+".png")])
  globalThis.__malikTestUser = "another-user"
  assert.equal((await assets.GET(new Request(watchUrl),watchCtx)).status,404)
  globalThis.__malikTestUser = owner
  console.log("PASS detailed watch fallback through queue and owner-only MP4", { elapsedMs:Date.now()-watchStart,format:watchJob.format })
  const russian = process.env.MALIK_MOTION_QA_RUSSIAN === "1"
  if (russian || process.env.MALIK_MOTION_PIPER_DIR) {
    const capabilities = await api.GET(new Request(endpoint))
    assert.equal(capabilities.status, 200)
    assert.ok((await capabilities.json()).configuredNarrationLocales.includes(russian ? "ru-RU" : "en-US"))
    const lines = russian ? ["Модуль «Орёл» приближается к Луне.", "Нил Армстронг ступает на Луну."] : ["Gravity bends the path.", "The star rotates."]
    let narrationPlans = 0
    if (russian) {
      reply = body => {
        const correction = body.messages.at(-1).content.includes("brief:scenes.narration coverage")
        narrationPlans++
        assert.equal(correction, narrationPlans === 2)
        return JSON.stringify({ audio: "cinematic", scenes: [
        { caption: "Модуль «Орёл»", world: { environment:"lunar",light:"night",framing:"wide",seed:1969 },
          background: "0C111A", camera:{x:.47,y:.50,zoom:1.09}, transition:"cut", objects: [
            shape("shadow",.43,.746,.33,.09,"090A0B",{opacity:.28,endOpacity:.67,toX:.49}),
            shape("lunar_lander",.43,.37,.30,.45,"B48639",{toX:.49,toY:.548,endScale:1.07}),
            shape("particles",.48,.73,.35,.083,"D2C2A9",{count:25,opacity:.03,endOpacity:.40}),
          ], narration: lines[0] },
        { caption: "Первый шаг", world: { environment:"lunar",light:"night",framing:"close",seed:1969 },
          background:"111827", camera:{x:.55,y:.49,zoom:1.10}, objects:[
            shape("lunar_lander",.21,.52,.32,.49,"A77737",{opacity:.85}),
            shape("shadow",.49,.785,.20,.047,"090A0B",{opacity:.68,toX:.63}),
            shape("lunar_astronaut",.49,.56,.22,.52,"D7D8CD",{toX:.63,toY:.57}),
          ], narration: correction ? lines[1] : undefined },
        ] })
      }
    }
    if (russian && !savedVoiceEnv.MALIK_MOTION_PIPER_DIR && !savedVoiceEnv.MALIK_MOTION_AZURE_KEY) {
      const rejectedFemale = await post("Лунная экспедиция с русской озвучкой женским голосом", 8)
      assert.equal(rejectedFemale.status, 503)
      assert.match((await rejectedFemale.json()).error, /женский голос/u)
    }
    const voice = russian ? await post("Видео кодом: реалистичная высадка «Аполлона-11», 16:9, с озвучкой руского языка и музыкой.", 8)
      : await api.POST(new Request(endpoint, {
        method: "POST", body: JSON.stringify({
          duration: 8, aspect: "16:9", delivery: "chat-job", requestId: randomUUID(),
          narration: { locale: "en-US", voice: "female", captions: "cinematic" },
          scenes: [
            { kind: "orbit", caption: "An orbit", narration: lines[0] },
            { kind: "magnetar", caption: "A turning star", narration: lines[1] },
          ],
        }),
      }))
    assert.equal(voice.status, 202, voice.status === 202 ? undefined : await voice.text())
    const receipt = await finish((await voice.json()).jobId)
    assert.equal(receipt.stage, "ready", receipt.error)
    assert.equal(receipt.narration.provider, "piper")
    assert.equal(receipt.narration.locale, russian ? "ru-RU" : "en-US")
    if (russian) assert.equal(narrationPlans, 2, "repair the incomplete plan exactly once before rendering")
    reply = undefined
    assert.equal(receipt.format.audio, true)
    assert.equal(receipt.storage, "instance")
    for (const [format, mime] of [["srt", "application/x-subrip"], ["vtt", "text/vtt"], ["ass", "text/x-ssa"]]) {
      const url = receipt.captionUrls[format]
      const id = url.split("/").at(-1).split("?")[0]
      const request = new Request("http://localhost" + url)
      const ctx = { params: Promise.resolve({ id }) }
      const res = await assets.GET(request, ctx)
      assert.equal(res.headers.get("content-type"), mime)
      const captions = await res.text()
      assert.ok(lines.every(line => captions.includes(line)))
      globalThis.__malikTestUser = "another-user"
      assert.equal((await assets.GET(request, ctx)).status, 404)
      globalThis.__malikTestUser = owner
    }
    const voiceUrl = new URL(receipt.videoUrl, endpoint)
    const mp4 = await assets.GET(new Request(voiceUrl), { params: Promise.resolve({ id: voiceUrl.pathname.split("/").at(-1) }) })
    assert.equal(mp4.status, 200)
    const file = join(output, russian ? "lunar-russian-narration.mp4" : "english-narration.mp4")
    await writeFile(file, Buffer.from(await mp4.arrayBuffer()))
    execFileSync("ffmpeg", ["-v","error","-xerror","-i",file,"-f","null","-"])
    if (russian) {
      const samples = [1, 3, 5, 7]
      const frames = samples.map(at => execFileSync("ffmpeg", ["-v","error","-ss",String(at),"-i",file,
        "-frames:v","1","-vf","crop=iw:ih*.84:0:0,scale=80:45,format=gray","-f","rawvideo","-"]))
      const delta = (a,b) => a.reduce((sum,x,index) => sum + Math.abs(x-b[index]),0) / a.length
      assert.ok(frames.every(frame => frame.length === 80*45))
      assert.ok(delta(frames[0],frames[1]) > 1.5 && delta(frames[2],frames[3]) > 1.5, "both lunar shots move above the captions")
      assert.ok(delta(frames[1],frames[2]) > 4, "the lander and astronaut shots differ in the actual MP4")
      for (const [name, at] of [["descent",2],["first-step",6]]) {
        execFileSync("ffmpeg", ["-y","-v","error","-ss",String(at),"-i",file,"-frames:v","1",join(output,"lunar-"+name+".png")])
      }
      console.log("PASS rendered lunar subjects move within both shots and export distinct frames")
    }
    console.log("PASS real offline neural voice, queue, decoded MP4 and owner-only SRT/VTT/ASS downloads", receipt.narration)
  }
  await writeFile(join(output, "metrics.json"), JSON.stringify(results, null, 2) + "\n")
} finally {
  globalThis.fetch = original
  process.availableMemory = originalAvailable
  process.constrainedMemory = originalConstraint
  process.chdir(originalCwd)
  await rm(scratch, { recursive: true, force: true })
}
