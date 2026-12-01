/// <reference lib="webworker" />
// Serialized into a dedicated worker created inside the opaque iframe.
// Keep all dependencies inside the function. The only executable input to
// the document itself is this trusted bridge and the bundled Three build.
export function renderWorker() {
  const scope = self as unknown as DedicatedWorkerGlobalScope & { THREE?: any }
  const send = scope.postMessage.bind(scope)
  const NativeFunction = Function
  const blocked = () => { throw new Error("Use the supplied scene API and seeded helpers.") }
  for (const name of ["fetch", "XMLHttpRequest", "WebSocket", "WebTransport", "EventSource", "BroadcastChannel", "Worker", "SharedWorker", "importScripts", "indexedDB", "caches", "postMessage", "setTimeout", "setInterval", "requestAnimationFrame", "queueMicrotask"]) {
    Object.defineProperty(scope, name, { value: blocked })
  }
  // Three uses its own clock and random UUIDs internally. The scene API shadows
  // these globals for authored code, which must derive visible state from t.
  const math = Object.create(Math) as Math
  Object.defineProperty(math, "random", { value: blocked })
  Object.freeze(math)
  let draw: (t: number) => void
  let output: OffscreenCanvas
  let ctx: OffscreenCanvasRenderingContext2D
  let composition: OffscreenCanvasRenderingContext2D | undefined
  let threeCanvas: OffscreenCanvas | undefined
  let reset: () => void
  let textOutside = 0

  function init({ width, height, scene, code }: { width: number; height: number; scene: { startFrame: number; endFrame: number; engine: string }; code: string }) {
    const duration = (scene.endFrame - scene.startFrame) / 30
    output = new OffscreenCanvas(width, height)
    const base = new OffscreenCanvas(width, height)
    const layer = base.getContext("2d")
    const target = output.getContext("2d", { alpha: false })
    if (!layer || !target) throw new Error("OffscreenCanvas 2D is unavailable.")
    ctx = layer
    composition = target
    const vertical = height > width
    const safe = Object.freeze({
      left: Math.ceil(width * 0.06),
      right: Math.floor(width * (vertical ? 0.84 : 0.94)),
      top: Math.ceil(height * (vertical ? 0.10 : 0.06)),
      bottom: Math.floor(height * (vertical ? 0.79 : 0.94)),
    })
    const clamp = (x: number, min = 0, max = 1) => Math.max(min, Math.min(max, x))
    const seed = (value: number) => {
      let n = value >>> 0
      return () => {
        n = (n + 0x6d2b79f5) >>> 0
        let x = Math.imul(n ^ n >>> 15, n | 1)
        x ^= x + Math.imul(x ^ x >>> 7, x | 61)
        return ((x ^ x >>> 14) >>> 0) / 4294967296
      }
    }
    const trackText = (value: string, x: number, y: number, maxWidth?: number) => {
      const m = ctx.measureText(value)
      if (!m.width) return
      const scale = maxWidth ? Math.min(1, maxWidth / m.width) : 1
      const transform = ctx.getTransform()
      const xs = [x - m.actualBoundingBoxLeft * scale, x + m.actualBoundingBoxRight * scale]
      const ys = [y - m.actualBoundingBoxAscent, y + m.actualBoundingBoxDescent]
      const edges = xs.flatMap(px => ys.map(py => transform.transformPoint({ x: px, y: py })))
      if (edges.some(p => p.x < safe.left || p.x > safe.right || p.y < safe.top || p.y > safe.bottom)) textOutside++
    }
    for (const name of ["fillText", "strokeText"] as const) {
      const paint = ctx[name].bind(ctx)
      ctx[name] = (value: string, x: number, y: number, maxWidth?: number) => {
        if (ctx.globalAlpha > 0.02) trackText(String(value), x, y, maxWidth)
        if (maxWidth === undefined) paint(value, x, y)
        else paint(value, x, y, maxWidth)
      }
    }
    const noise = new Map<number, CanvasPattern>()
    const h = Object.freeze({
      safe, clamp, seed,
      mix: (a: number, b: number, t: number) => a + (b - a) * t,
      ease: (t: number) => { const x = clamp(t); return x * x * (3 - 2 * x) },
      spring: (t: number) => t <= 0 ? 0 : 1 - Math.exp(-6 * t) * Math.cos(11 * t),
      type: (value: string, progress: number) => Array.from(value).slice(0, Math.ceil(Array.from(value).length * clamp(progress))).join(""),
      particles: (count: number, value: number) => {
        const random = seed(value)
        return Array.from({ length: clamp(Math.floor(count), 0, 4000) }, () => ({ x: random(), y: random(), size: random(), phase: random() }))
      },
      text: (value: string, x: number, y: number, o: { size?: number; color?: string; align?: CanvasTextAlign; weight?: number; glow?: number; maxWidth?: number } = {}) => {
        ctx.save()
        ctx.font = `${o.weight ?? 700} ${o.size ?? 56}px sans-serif`
        ctx.textAlign = o.align ?? "center"
        ctx.textBaseline = "alphabetic"
        ctx.fillStyle = o.color ?? "#fff"
        ctx.shadowColor = o.color ?? "#fff"
        ctx.shadowBlur = o.glow ?? 0
        ctx.fillText(value, x, y, o.maxWidth)
        ctx.restore()
      },
      gradient: (x0: number, y0: number, x1: number, y1: number, stops: [number, string][]) => {
        const gradient = ctx.createLinearGradient(x0, y0, x1, y1)
        for (const [offset, color] of stops) gradient.addColorStop(offset, color)
        return gradient
      },
      grain: (value: number, opacity = 0.12) => {
        if (!noise.has(value) && noise.size < 8) {
          const random = seed(value)
          const tile = new OffscreenCanvas(128, 128)
          const tileCtx = tile.getContext("2d")!
          const pixels = tileCtx.createImageData(128, 128)
          for (let i = 0; i < pixels.data.length; i += 4) {
            const light = random() > 0.5 ? 255 : 0
            pixels.data.set([light, light, light, Math.floor(random() * 100)], i)
          }
          tileCtx.putImageData(pixels, 0, 0)
          const pattern = ctx.createPattern(tile, "repeat")
          if (pattern) noise.set(value, pattern)
        }
        const pattern = noise.get(value)
        if (!pattern) return
        ctx.save()
        ctx.resetTransform()
        ctx.globalAlpha = clamp(opacity)
        ctx.fillStyle = pattern
        ctx.fillRect(0, 0, width, height)
        ctx.restore()
      },
      vignette: (strength = 0.48) => {
        ctx.save()
        ctx.resetTransform()
        const radius = Math.hypot(width, height) / 2
        const shade = ctx.createRadialGradient(width / 2, height / 2, radius / 4, width / 2, height / 2, radius)
        shade.addColorStop(0, "transparent")
        shade.addColorStop(1, `rgba(0,0,0,${clamp(strength)})`)
        ctx.fillStyle = shade
        ctx.fillRect(0, 0, width, height)
        ctx.restore()
      },
      parallax: (x: number, offset: number, depth: number) => x + offset * depth,
      camera: (camera: { position: { set: (x: number, y: number, z: number) => void }; lookAt: (x: number, y: number, z: number) => void }, position: [number, number, number], target: [number, number, number]) => {
        camera.position.set(...position)
        camera.lookAt(...target)
      },
      transition: (kind: string, progress: number, target: string | OffscreenCanvas | ImageBitmap = "#000") => {
        const p = clamp(progress)
        const overlay = () => {
          if (typeof target === "string") {
            ctx.fillStyle = target
            ctx.fillRect(0, 0, width, height)
          } else ctx.drawImage(target, 0, 0, width, height)
        }
        ctx.save()
        ctx.resetTransform()
        if (kind === "wipe") {
          ctx.beginPath()
          ctx.rect(0, 0, width * p, height)
          ctx.clip()
        } else if (kind === "zoom-blur") {
          ctx.globalAlpha = Math.sin(Math.PI * p) * 0.55
          ctx.filter = `blur(${p * 16}px)`
          ctx.drawImage(base, -width * p * 0.07, -height * p * 0.07, width * (1 + p * 0.14), height * (1 + p * 0.14))
          ctx.filter = "none"
          ctx.globalAlpha = p
        } else ctx.globalAlpha = p
        overlay()
        ctx.restore()
      },
    })
    let renderer: any
    if (scene.engine === "three") {
      threeCanvas = new OffscreenCanvas(width, height)
      if (!scope.THREE || !threeCanvas.getContext("webgl2", { alpha: true, antialias: true, preserveDrawingBuffer: true })) {
        throw new Error("WebGL 2 is unavailable. Redraw this scene.")
      }
      renderer = new scope.THREE.WebGLRenderer({ canvas: threeCanvas, alpha: true, antialias: true, preserveDrawingBuffer: true })
      renderer.setSize(width, height, false)
    }
    const factory = new NativeFunction("api", "Math", "Date", "performance", "setTimeout", "requestAnimationFrame",
      '"use strict";\n' + code)
    draw = factory(Object.freeze({ ctx, width, height, duration, scene: Object.freeze(scene), h, THREE: renderer ? scope.THREE : undefined, renderer }), math, undefined, undefined, blocked, blocked)
    if (typeof draw !== "function") throw new Error("The scene must return a synchronous render(t).")
    reset = () => {
      ctx.resetTransform()
      ctx.clearRect(0, 0, width, height)
      ctx.globalCompositeOperation = "source-over"
      ctx.globalAlpha = 1
      if (renderer) renderer.clear()
    }
  }

  scope.addEventListener("message", event => {
    event.stopImmediatePropagation()
    const data = event.data
    try {
      if (data.type === "init") {
        init(data)
        send({ ready: true })
      } else {
        reset()
        textOutside = 0
        ctx.save()
        try {
          const result: unknown = draw(data.t)
          if (result && typeof (result as PromiseLike<unknown>).then === "function") throw new Error("render(t) must be synchronous.")
        } finally {
          ctx.restore()
        }
        composition!.fillStyle = "#000"
        composition!.fillRect(0, 0, output.width, output.height)
        if (threeCanvas) composition!.drawImage(threeCanvas, 0, 0)
        composition!.drawImage(ctx.canvas, 0, 0)
        const bitmap = output.transferToImageBitmap()
        send({ id: data.id, bitmap, textOutside }, [bitmap])
      }
    } catch (error) {
      send({ id: data.id, error: error instanceof Error ? error.message.slice(0, 300) : "Scene execution failed." })
    }
  })
}

export function frameBridge(sources: { worker: string; three: string }) {
  let port: MessagePort | undefined
  let worker: Worker | undefined
  let active = 0
  let ready = false
  let waiting: { id: number; t: number } | undefined

  const stop = () => {
    worker?.terminate()
    worker = undefined
    waiting = undefined
    ready = false
  }
  const load = (data: { version: number; engine: string; code: string; width: number; height: number; scene: unknown }) => {
    stop()
    active = data.version
    const script = new Blob([data.engine === "three" ? sources.three : "", "\n", sources.worker], { type: "text/javascript" })
    const url = URL.createObjectURL(script)
    const session = new Worker(url)
    URL.revokeObjectURL(url)
    worker = session
    session.onmessage = ({ data: value }) => {
      if (worker !== session) { value.bitmap?.close(); return }
      if (value.ready) {
        ready = true
        if (waiting) session.postMessage({ type: "frame", ...waiting })
      } else {
        const id = waiting?.id
        if (!id) { value.bitmap?.close(); return }
        waiting = undefined
        if (value.bitmap instanceof ImageBitmap) port?.postMessage({ id, bitmap: value.bitmap, textOutside: value.textOutside }, [value.bitmap])
        else port?.postMessage({ id, error: value.error ?? "Scene execution failed." })
      }
    }
    session.onerror = () => {
      if (worker !== session) return
      port?.postMessage({ id: waiting?.id, error: "The scene worker could not start." })
      stop()
    }
    session.postMessage({ type: "init", width: data.width, height: data.height, code: data.code, scene: data.scene })
  }
  window.addEventListener("message", event => {
    if (port || event.source !== window.parent || event.data?.type !== "malik-code-video" || event.ports.length !== 1) return
    port = event.ports[0]
    port.onmessage = ({ data }) => {
      if (data.type === "render") {
        waiting = { id: data.id, t: data.t }
        if (data.version !== active || !worker) {
          // Queue the first frame while the isolated worker initializes.
          try { load(data); waiting = { id: data.id, t: data.t } } catch {
            port?.postMessage({ id: data.id, error: "Browser sandbox unavailable." })
          }
        } else if (ready) worker.postMessage({ type: "frame", ...waiting })
      } else if (data.type === "stop") stop()
    }
    port.postMessage({ ready: true })
  })
}
