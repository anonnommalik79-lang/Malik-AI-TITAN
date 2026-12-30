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

function request(options, files, headers, mime = "video/mp4") {
  const body = new FormData()
  body.set("spec", JSON.stringify(options))
  files.forEach((file, i) => body.append("clips", new Blob([file], { type: mime }), `clip-${i}.${mime === "video/webm" ? "webm" : "mp4"}`))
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
  // Browser recorders commonly finish a live WebM without a duration or seek index.
  // This is a complete two-second file, not a fixture with a faked header.
  const recording = ffmpeg("-f", "lavfi", "-i", "color=red:size=160x120:rate=24:duration=1",
    "-f", "lavfi", "-i", "color=blue:size=160x120:rate=24:duration=1",
    "-f", "lavfi", "-i", "sine=frequency=640:sample_rate=48000:duration=2",
    "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-map", "2:a", "-c:a", "libopus",
    "-threads", "1", "-c:v", "libvpx", "-live", "1", "-f", "webm", "pipe:1")
  const source = join(dir, "browser-recording.webm")
  const { writeFile } = await import("node:fs/promises")
  await writeFile(source, recording)
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_format", "-of", "json", source]))
  assert.equal(probe.format.duration, undefined)
  const cut = { clips: [{ start: 1.25, end: 1.75 }], mute: false, layout: "landscape" }
  const streamed = await POST(request(cut, [recording], undefined, "video/webm"))
  if (!streamed.ok) assert.fail(`Durationless WebM cut returned HTTP ${streamed.status}: ${await streamed.text()}`)
  const output = join(dir, "browser-cut.mp4")
  await writeFile(output, Buffer.from(await streamed.arrayBuffer()))
  const stream = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0",
    "-show_streams", "-of", "json", output])).streams[0]
  assert.equal(stream.codec_name, "h264")
  assert.equal(Number(stream.nb_frames), 12)
  const sample = ffmpeg("-ss", "0.2", "-i", output, "-vf", "crop=16:16:(iw-16)/2:(ih-16)/2,scale=1:1",
    "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-")
  assert.ok(sample[2] - sample[0] > 100, "trim must start in the blue second, not the red first second")
  const pcm = ffmpeg("-i", output, "-map", "0:a:0", "-ac", "1", "-ar", "8000", "-f", "s16le", "-")
  assert.ok(pcm.length >= 7000 && pcm.some(b => b !== 0), "recorded audio must survive the trim")
  const overrun = await POST(request({ ...cut, clips: [{ start: 0, end: 3 }] }, [recording], undefined, "video/webm"))
  assert.equal(overrun.status, 422)
  assert.equal((await overrun.json()).code, "VIDEO_EDIT_RANGE")
  // A classic anamorphic recording has a different display and storage ratio.
  // Measure the actual picture edges after decoding, not just the MP4 dimensions.
  const failures = []
  for (const [sar, layout, width, height, contentW, contentH] of [
    ["2/1", "landscape", 960, 540, 960, 360],
    ["1/2", "portrait", 540, 960, 540, 810],
  ]) {
    const anamorphic = join(dir, `anamorphic-${layout}.mp4`)
    ffmpeg("-f", "lavfi", "-i", "color=white:size=160x120:rate=24:duration=1", "-vf", `setsar=${sar}`,
      "-threads", "1", "-c:v", "libx264", anamorphic)
    const result = await POST(request({ clips: [{ start: 0, end: 1 }], layout, mute: true }, [await readFile(anamorphic)]))
    assert.equal(result.status, 200)
    const product = join(dir, `picture-${layout}.mp4`)
    await writeFile(product, Buffer.from(await result.arrayBuffer()))
    const mono = ffmpeg("-i", product, "-frames:v", "1", "-pix_fmt", "gray", "-f", "rawvideo", "-")
    assert.equal(mono.length, width * height)
    const row = mono.subarray((height >> 1) * width, ((height >> 1) + 1) * width)
    const occupiedW = row.filter(luma => luma > 128).length
    let occupiedH = 0
    for (let y = 0; y < height; y++) if (mono[y * width + (width >> 1)] > 128) occupiedH++
    // Centering on 4:2:0 chroma boundaries can move an edge by two pixels.
    if (Math.abs(occupiedW - contentW) > 2 || Math.abs(occupiedH - contentH) > 2)
      failures.push(`SAR ${sar} in ${layout}: wanted ${contentW}x${contentH} picture, got ${occupiedW}x${occupiedH}`)
  }
  // Exactly 500 ms in the public millisecond contract; binary float subtraction gives 0.49999999999999994.
  const fractional = { ...spec, clips: [{ start: 0.07, end: 0.57 }] }
  const halfSecond = await POST(request(fractional, [files[0]]))
  if (!halfSecond.ok) failures.push(`500ms cut returned HTTP ${halfSecond.status}: ${await halfSecond.text()}`)
  else {
    const shortCut = join(dir, "half-second.mp4")
    await writeFile(shortCut, Buffer.from(await halfSecond.arrayBuffer()))
    const frames = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=nb_frames",
      "-of", "csv=p=0", shortCut], { encoding: "utf8" }).trim()
    assert.equal(Number(frames), 12)
  }
  const tooShort = await POST(request({ ...fractional, clips: [{ start: 0.07, end: 0.569 }] }, [files[0]]))
  assert.equal(tooShort.status, 400)
  assert.deepEqual(failures, [])
  console.log("PASS upload API, exact cut, order, portrait/landscape, silence and AAC, output budget, access controls, durationless WebM seek/audio/EOF guard, anamorphic picture geometry, exact 500ms cut and 499ms rejection (real FFmpeg)")
} finally {
  await rm(dir, { recursive: true, force: true })
}
