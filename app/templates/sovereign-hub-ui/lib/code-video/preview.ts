import { SceneFailure } from "./browser-renderer"
import type { VideoPlan, VideoPreview, VideoRenderer } from "./project"

export type PreviewIssue = { id: string; issue: string }

export async function inspectVideoPreviews(plan: VideoPlan, renderer: VideoRenderer, signal: AbortSignal, onChecking: () => void, onPreview: (value: VideoPreview) => void) {
  const small = new OffscreenCanvas(64, 64).getContext("2d", { willReadFrequently: true })!
  const issues: PreviewIssue[] = []
  const groups = new Map<number, { score: number; frame: number; bitmap: ImageBitmap }>()
  const slots = plan.scenes.length === 3 ? 3 : 4
  let checked = false
  try {
    for (const [ordinal, scene] of plan.scenes.entries()) {
      signal.throwIfAborted()
      const count = scene.endFrame - scene.startFrame
      const samples = [...new Set([0.24, 0.48, 0.72].map(x => scene.startFrame + Math.floor(count * x)).concat(scene.previewFrame))].sort((a, b) => a - b)
      let stableSample: Uint8ClampedArray | undefined
      for (const frame of [...samples, samples[0]]) {
        try {
          const { bitmap, textOutside } = await renderer.frame(scene, frame)
          let keep = false
          try {
            if (!checked) { checked = true; onChecking() }
            small.drawImage(bitmap, 0, 0, 64, 64)
            const pixels = small.getImageData(0, 0, 64, 64).data
            const repeating = frame === samples[0] && stableSample
            if (repeating && pixels.some((v, i) => Math.abs(v - repeating[i]) > 2)) {
              issues.push({ id: scene.id, issue: "The same timestamp changed between renders. Assign all visible state directly from t." })
            }
            if (repeating) continue
            if (frame === samples[0]) stableSample = pixels
            let lo = 255, hi = 0, detail = 0, previous = 0
            for (let i = 0; i < pixels.length; i += 4) {
              const light = pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722
              lo = Math.min(lo, light)
              hi = Math.max(hi, light)
              if (i % (64 * 4)) detail += Math.abs(light - previous)
              if (i >= 64 * 4) {
                const j = i - 64 * 4
                detail += Math.abs(light - (pixels[j] * 0.2126 + pixels[j + 1] * 0.7152 + pixels[j + 2] * 0.0722))
              }
              previous = light
            }
            if (hi < 13 || hi - lo < 9) issues.push({ id: scene.id, issue: `Frame ${frame} is black or uniform. Draw a clear subject and backdrop at this time.` })
            if (textOutside) issues.push({ id: scene.id, issue: `Frame ${frame} has ${textOutside} text element(s) outside the safe region. Move or fit them inside h.safe.` })
            const slot = plan.scenes.length >= 3
              ? Math.floor(ordinal * slots / plan.scenes.length)
              : Math.min(slots - 1, Math.floor(frame * slots / plan.totalFrames))
            const score = detail * (frame === scene.previewFrame ? 1.08 : 1)
            const old = groups.get(slot)
            if (!old || old.score < score) {
              old?.bitmap.close()
              groups.set(slot, { score, frame, bitmap })
              keep = true
            }
          } finally { if (!keep) bitmap.close() }
        } catch (error) {
          if (!(error instanceof SceneFailure)) throw error
          issues.push({ id: scene.id, issue: error.message })
          break
        }
      }
    }
    // Very short or unequal scene ranges can leave a bucket empty. Add
    // actual frames at distinct timeline positions to complete the gallery.
    if (!issues.length && groups.size < slots) {
      const used = new Set([...groups.values()].map(value => value.frame))
      for (let ordinal = 1; groups.size < slots && ordinal < plan.totalFrames; ordinal++) {
        const frame = Math.floor(ordinal * plan.totalFrames / (slots + 1)) % plan.totalFrames
        if (used.has(frame)) continue
        const scene = plan.scenes.find(item => item.endFrame > frame)!
        const rendered = await renderer.frame(scene, frame)
        if (rendered.textOutside) issues.push({ id: scene.id, issue: `Frame ${frame} has text outside h.safe.` })
        groups.set(slots + ordinal, { score: 0, frame, bitmap: rendered.bitmap })
        used.add(frame)
      }
    }
    const pending = [...groups.values()].sort((a, b) => a.frame - b.frame)
    for (const { bitmap, frame } of pending) {
      signal.throwIfAborted()
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0)
      const image = await canvas.convertToBlob({ type: "image/png" })
      onPreview({ frame, image })
    }
    return [...new Map(issues.map(issue => [issue.id + issue.issue.replace(/^Frame \d+/u, "Frame"), issue])).values()].slice(0, 16)
  } finally {
    for (const item of groups.values()) item.bitmap.close()
  }
}
