export const VIDEO_EDITOR_MAX_INPUT = 12 * 1024 * 1024
export const VIDEO_EDITOR_MAX_CLIPS = 3
export const VIDEO_EDITOR_MAX_DURATION = 20
export const VIDEO_EDITOR_MAX_SOURCE_END = 180

export type VideoEditSpec = {
  clips: { start: number; end: number }[]
  layout: "portrait" | "landscape"
  mute: boolean
}

export function videoEditSpec(value: unknown): VideoEditSpec | null {
  if (!value || typeof value !== "object") return null
  const data = value as Partial<VideoEditSpec>
  if ((data.layout !== "portrait" && data.layout !== "landscape") ||
      typeof data.mute !== "boolean" || !Array.isArray(data.clips) ||
      data.clips.length < 1 || data.clips.length > VIDEO_EDITOR_MAX_CLIPS) return null
  const clips: VideoEditSpec["clips"] = []
  let total = 0
  for (const clip of data.clips) {
    if (!clip || !Number.isFinite(clip.start) || !Number.isFinite(clip.end) ||
        clip.start < 0 || clip.end > VIDEO_EDITOR_MAX_SOURCE_END ||
        clip.end - clip.start < 0.5) return null
    // Bound precision and keep just the editor's declared fields.
    const start = Math.round(clip.start * 1000) / 1000
    const end = Math.round(clip.end * 1000) / 1000
    total += Math.round((end - start) * 1000)
    clips.push({ start, end })
  }
  return total <= VIDEO_EDITOR_MAX_DURATION * 1000 ? { clips, layout: data.layout, mute: data.mute } : null
}
