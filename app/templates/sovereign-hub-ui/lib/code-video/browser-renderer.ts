import { VIDEO_FPS, VIDEO_SIZES, type VideoProject, type VideoRenderer, type VideoScene } from "./project"

export class SceneFailure extends Error {
  constructor(readonly sceneId: string, message: string) { super(message) }
}

export function createBrowserRenderer(project: VideoProject, signal: AbortSignal): VideoRenderer {
  const [width, height] = VIDEO_SIZES[project.plan.aspect]
  const iframe = document.createElement("iframe")
  iframe.sandbox.add("allow-scripts")
  iframe.referrerPolicy = "no-referrer"
  iframe.hidden = true
  iframe.setAttribute("aria-hidden", "true")
  iframe.src = "/api/code-video/sandbox" + (project.plan.scenes.some(scene => scene.engine === "three") ? "?webgl=1" : "")
  const channel = new MessageChannel()
  let sequence = 0
  let version = 0
  let active: string | undefined
  let closed = false
  let pending: { id: number; complete: (data: any) => void } | undefined
  let finishLoading: (ready: boolean) => void
  const handshake = new Promise<boolean>(resolve => { finishLoading = resolve })
  const startup = window.setTimeout(() => finishLoading(false), 10_000)
  const close = () => {
    if (closed) return
    closed = true
    clearTimeout(startup)
    finishLoading(false)
    pending?.complete({ error: "Rendering stopped." })
    channel.port1.postMessage({ type: "stop" })
    channel.port1.close()
    channel.port2.close()
    iframe.remove()
    signal.removeEventListener("abort", close)
  }
  channel.port1.onmessage = ({ data }) => {
    if (data.ready) { clearTimeout(startup); finishLoading(true); return }
    if (pending?.id === data.id) pending?.complete(data)
    else data.bitmap?.close()
  }
  iframe.onload = () => iframe.contentWindow?.postMessage({ type: "malik-code-video" }, "*", [channel.port2])
  signal.addEventListener("abort", close, { once: true })
  if (signal.aborted) close()
  else document.body.append(iframe)

  return {
    close,
    async frame(scene: VideoScene, index: number) {
      const ready = await handshake
      signal.throwIfAborted()
      if (!ready || closed) throw new Error("sandbox")
      if (pending) throw new Error("sandbox")
      const first = active !== scene.id
      if (first) { active = scene.id; version++ }
      const id = ++sequence
      return new Promise((resolve, reject) => {
        const complete = (data: { bitmap?: ImageBitmap; textOutside?: number; error?: string }) => {
          clearTimeout(timeout)
          pending = undefined
          if (signal.aborted) { data.bitmap?.close(); reject(signal.reason); return }
          if (!data.bitmap) {
            active = undefined
            channel.port1.postMessage({ type: "stop" })
            reject(new SceneFailure(scene.id, data.error || "The scene returned no frame."))
            return
          }
          resolve({ bitmap: data.bitmap, textOutside: data.textOutside || 0 })
        }
        const timeout = window.setTimeout(() => complete({ error: "Frame exceeded the browser time limit. Reduce scene complexity or remove a loop." }), first ? 6000 : 2500)
        pending = { id, complete }
        channel.port1.postMessage({
          type: "render", id, version, t: (index - scene.startFrame) / VIDEO_FPS,
          ...(first ? { scene, engine: scene.engine, width, height, code: project.code[scene.id] } : {}),
        })
      })
    },
  }
}
