import {
  BlobSource, BufferTarget, CanvasSource, EncodedPacketSink, EncodedVideoPacketSource, Input, MP4,
  Mp4OutputFormat, Output, Quality, WEBM, canEncodeVideo,
} from "mediabunny"
import { SceneFailure } from "./browser-renderer"
import { VIDEO_FPS, VIDEO_SIZES, type VideoMetadata, type VideoPlan, type VideoRenderer } from "./project"

const BITRATE = 6_000_000
const QUALITY = new Quality({ bitrate: BITRATE })
const AVC_OPTIONS = { fullCodecString: "avc1.420028", quality: QUALITY, latencyMode: "quality" as const }
const FRAME_TIME = 1 / VIDEO_FPS

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason)
    if (signal.aborted) stop()
    else signal.addEventListener("abort", stop, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop))
  })
}

async function encode({ canvas, plan, signal, next }: EncodeInput) {
  const target = new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target })
  const source = new CanvasSource(canvas, { codec: "avc", ...AVC_OPTIONS })
  output.addVideoTrack(source, { frameRate: VIDEO_FPS })
  // An authored audio mix can be added as a second track before output.start().
  try {
    await abortable(output.start(), signal)
    for (let i = 0; i < plan.totalFrames; i++) {
      await next(i)
      await abortable(source.add(i * FRAME_TIME, FRAME_TIME, { keyFrame: i % (VIDEO_FPS * 2) === 0 }), signal)
    }
    source.close()
    await abortable(output.finalize(), signal)
    return new Blob([target.buffer!], { type: "video/mp4" })
  } finally {
    if (output.state !== "finalized") void output.cancel().catch(() => {})
  }
}

type EncodeInput = { canvas: HTMLCanvasElement; plan: VideoPlan; signal: AbortSignal; next(index: number): Promise<void> }

async function remuxRecording(blob: Blob, total: number, signal: AbortSignal) {
  using input = new Input({ source: new BlobSource(blob), formats: [MP4, WEBM] })
  const track = await input.getPrimaryVideoTrack()
  const codec = await track?.getCodec()
  if (!track || !codec) throw new Error("export")
  const decoderConfig = await track.getDecoderConfig()
  if (!decoderConfig) throw new Error("export")
  const target = new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target })
  const source = new EncodedVideoPacketSource(codec)
  output.addVideoTrack(source, { frameRate: VIDEO_FPS })
  await output.start()
  try {
    const packets = []
    for await (const packet of new EncodedPacketSink(track).packets()) {
      signal.throwIfAborted()
      packets.push(packet)
    }
    if (packets.length !== total) throw new Error("frame-drop")
    const byTime = new Map([...packets].sort((a, b) => a.timestamp - b.timestamp).map((packet, index) => [packet, index]))
    for (const packet of packets) {
      signal.throwIfAborted()
      await source.add(packet.clone({ timestamp: byTime.get(packet)! * FRAME_TIME, duration: FRAME_TIME }), { decoderConfig })
    }
    source.close()
    await output.finalize()
    return new Blob([target.buffer!], { type: "video/mp4" })
  } finally {
    if (output.state !== "finalized") void output.cancel().catch(() => {})
  }
}

async function record({ canvas, plan, signal, next }: EncodeInput) {
  if (typeof MediaRecorder === "undefined") throw new Error("codec")
  const mimeType = ["video/mp4;codecs=avc1.420034", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8"].find(type => MediaRecorder.isTypeSupported(type))
  if (!mimeType) throw new Error("codec")
  // Feed frames directly where possible. Older engines can sample the canvas
  // on each requestFrame(). The original frame order is checked when remuxing.
  type TrackGenerator = MediaStreamTrack & { writable: WritableStream<VideoFrame> }
  const Generator = (globalThis as typeof globalThis & { MediaStreamTrackGenerator?: new (init: { kind: "video" }) => TrackGenerator }).MediaStreamTrackGenerator
  await next(0)
  let generator: TrackGenerator | undefined
  if (typeof VideoFrame !== "undefined" && Generator) {
    try { generator = new Generator({ kind: "video" }) } catch { /* use captureStream */ }
  }
  if (!generator && !canvas.captureStream) throw new Error("codec")
  const stream = generator ? new MediaStream([generator]) : canvas.captureStream(0)
  const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined
  const writer = generator?.writable.getWriter()
  const writeFrame = async (index: number) => {
    if (!writer) { track!.requestFrame(); return }
    const frame = new VideoFrame(canvas, { timestamp: Math.round(index * FRAME_TIME * 1_000_000) })
    try { await abortable(writer.write(frame), signal) } finally { frame.close() }
  }
  let recorder: MediaRecorder | undefined
  try {
    if (!writer && !track?.requestFrame) throw new Error("codec")
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: BITRATE })
    const chunks: Blob[] = []
    const capture = recorder
    const stopped = new Promise<Blob>((resolve, reject) => {
      capture.ondataavailable = ({ data }) => { if (data.size) chunks.push(data) }
      capture.onstop = () => resolve(new Blob(chunks, { type: capture.mimeType }))
      capture.onerror = () => reject(new Error("export"))
    })
    void stopped.catch(() => {})
    const started = new Promise<void>(resolve => { capture.onstart = () => resolve() })
    capture.start()
    await writeFrame(0)
    await abortable(Promise.race([started, stopped.then(() => { throw new Error("export") })]), AbortSignal.any([signal, AbortSignal.timeout(8000)]))
    for (let i = 0; i < plan.totalFrames; i++) {
      if (i > 0) { await next(i); await writeFrame(i) }
      await abortable(new Promise<void>(resolve => window.setTimeout(resolve, 1000 * FRAME_TIME * (writer ? 2 : 3))), signal)
    }
    capture.stop()
    const result = await abortable(stopped, AbortSignal.any([signal, AbortSignal.timeout(8000)]))
    return await remuxRecording(result, plan.totalFrames, signal)
  } finally {
    if (recorder && recorder.state !== "inactive") recorder.stop()
    if (writer) void writer.abort().catch(() => {})
    stream.getTracks().forEach(item => item.stop())
  }
}

export async function exportVideo(plan: VideoPlan, renderer: VideoRenderer, signal: AbortSignal, progress: (frame: number) => void) {
  const [width, height] = VIDEO_SIZES[plan.aspect]
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d", { alpha: false })
  if (!ctx) throw new Error("codec")
  const next = async (index: number) => {
    signal.throwIfAborted()
    const scene = plan.scenes.find(item => item.endFrame > index)!
    const { bitmap, textOutside } = await renderer.frame(scene, index)
    try {
      if (textOutside) throw new SceneFailure(scene.id, `Frame ${index} has text outside h.safe. Keep the full animation within the safe zone.`)
      ctx.drawImage(bitmap, 0, 0)
      progress(index + 1)
    } finally { bitmap.close() }
  }
  const webcodecs = typeof VideoEncoder !== "undefined" && await abortable(canEncodeVideo("avc", { width, height, frameRate: VIDEO_FPS, ...AVC_OPTIONS }), signal).catch(() => false)
  try {
    if (webcodecs) return await encode({ canvas, plan, signal, next })
    return await record({ canvas, plan, signal, next })
  } finally {
    canvas.width = canvas.height = 1
  }
}

function checkPlayback(blob: Blob, signal: AbortSignal) {
  const video = document.createElement("video")
  const url = URL.createObjectURL(blob)
  video.preload = "auto"
  video.muted = true
  video.playsInline = true
  const playable = new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve()
    video.onerror = () => reject(new Error("playback"))
    video.src = url
    video.load()
  })
  return abortable(playable, AbortSignal.any([signal, AbortSignal.timeout(12_000)])).finally(() => {
    video.onloadeddata = null
    video.onerror = null
    video.removeAttribute("src")
    video.load()
    URL.revokeObjectURL(url)
  })
}

export async function checkVideoExport(blob: Blob, plan: VideoPlan, signal: AbortSignal): Promise<VideoMetadata> {
  using input = new Input({ source: new BlobSource(blob), formats: [MP4] })
  const track = await input.getPrimaryVideoTrack()
  if (!track) throw new Error("metadata")
  const [width, height, stats, duration] = await abortable(Promise.all([
    track.getDisplayWidth(), track.getDisplayHeight(), track.computePacketStats(), input.computeDuration([track]),
  ]), signal)
  const [targetWidth, targetHeight] = VIDEO_SIZES[plan.aspect]
  if (width !== targetWidth || height !== targetHeight || stats.packetCount !== plan.totalFrames
    || Math.abs(stats.averagePacketRate - VIDEO_FPS) > 0.05 || Math.abs(duration - plan.totalFrames / VIDEO_FPS) > 0.035) {
    throw new Error("metadata")
  }
  await checkPlayback(blob, signal)
  return { width, height, fps: stats.averagePacketRate, duration }
}
