import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { register } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"

process.env.TS_RESOLVE_STUBS = JSON.stringify({
  "@/lib/server/request-entitlement": "./scripts/stubs/switchable-entitlement.mjs",
  "server-only": "./scripts/stubs/server-only.mjs",
})
register(new URL("./ts-resolve-hooks.mjs", import.meta.url), import.meta.url)
const { POST } = await import("../app/api/media/video/edit/route.ts")
const dir = await mkdtemp(join(tmpdir(), "video-editor-qa-"))
const target = "http://localhost/api/media/video/edit"
const ffargs = ["-nostdin", "-hide_banner", "-loglevel", "error"]
const ffmpeg = (...args) => execFileSync("ffmpeg", [...ffargs, ...args])
const spec = { clips: [{ start: 0.5, end: 1.5 }, { start: 0, end: 1 }], mute: false, layout: "portrait" }

function request(options, files, headers) {
  const body = new FormData()
  body.set("spec", JSON.stringify(options))
  files.forEach((file, i) => body.append("clips", new Blob([file], { type: "video/mp4" }), `clip-${i}.mp4`))
  return new Request(target, { method: "POST", body, headers })
}

try {
  const red = join(dir, "red.mp4")
  const blue = join(dir, "blue.mp4")
  ffmpeg("-f", "lavfi", "-i", "color=red:size=320x240:rate=24", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
    "-t", "2", "-threads", "1", "-c:v", "libx264", "-c:a", "aac", red)
  ffmpeg("-f", "lavfi", "-i", "color=blue:size=240x320:rate=24", "-t", "2", "-threads", "1", "-c:v", "libx264", blue)
  const files = [await readFile(red), await readFile(blue)]
  globalThis.__malikTestUser = "guest"
  assert.equal((await POST(request(spec, files))).status, 401)
  globalThis.__malikTestUser = "editor-qa@example.invalid"
  globalThis.__malikTestPlan = "owner"
  assert.equal((await POST(request(spec, files, { "sec-fetch-site": "cross-site" }))).status, 403)
  const huge = await POST(request(spec, files, { "content-length": String(13 * 1024 * 1024) }))
  assert.equal(huge.status, 413)
  assert.equal((await POST(request({ ...spec, clips: [{ start: 0, end: 30 }] }, [files[0]]))).status, 400)
  assert.equal((await POST(request(spec, [Buffer.alloc(30), files[1]]))).status, 415)
  const invalidEnd = await POST(request({ ...spec, clips: [{ start: 0, end: 3 }] }, [files[0]]))
  assert.equal(invalidEnd.status, 422)
  assert.equal((await invalidEnd.json()).code, "VIDEO_EDIT_RANGE")

  for (const options of [spec, { ...spec, mute: true, layout: "landscape" }]) {
    // Supply blue first. Confirm the returned frames really changed order.
    const response = await POST(request(options, files.slice().reverse()))
    if (!response.ok) assert.fail(`HTTP ${response.status}: ${await response.text()}`)
    assert.equal(response.headers.get("content-type"), "video/mp4")
    assert.equal(response.headers.get("cache-control"), "private, no-store")
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.ok(bytes.length <= 900000)
    const output = join(dir, "edited.mp4")
    await (await import("node:fs/promises")).writeFile(output, bytes)
    const metadata = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", output]))
    const video = metadata.streams.find(s => s.codec_type === "video")
    assert.equal(video.codec_name, "h264")
    assert.deepEqual(options.layout === "portrait" ? [540, 960] : [960, 540], [video.width, video.height])
    assert.equal(Number(video.nb_frames), 48)
    assert.ok(Math.abs(Number(metadata.format.duration) - 2) < .15)
    assert.equal(metadata.streams.some(s => s.codec_type === "audio"), !options.mute)
    const pixel = time => ffmpeg("-ss", time, "-i", output, "-vf", "crop=16:16:(iw-16)/2:(ih-16)/2,scale=1:1", "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-")
    const first = pixel("0.4")
    const second = pixel("1.5")
    assert.ok(first[2] - first[0] > 100, "the first clip must actually be blue")
    assert.ok(second[0] - second[2] > 100, "the second clip must actually be red")
  }
  console.log("PASS upload API, exact cut, order, portrait/landscape, silence and AAC, output budget and access controls (real FFmpeg)")
} finally {
  await rm(dir, { recursive: true, force: true })
}
