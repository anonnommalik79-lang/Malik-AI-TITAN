export type MotionQuality = "standard" | "1080p"
export type MotionFormat = { quality: MotionQuality; width: number; height: number; fps: number; frames: number; audio: boolean }

export function requestsMotionHd(prompt: string) {
  return /\b1080\s*p\b|\bfull[\s-]+hd\b|\b(?:1080\s*[x×х]\s*1920|1920\s*[x×х]\s*1080)\b/iu.test(prompt)
}

export const MOTION_HD_MAX_SECONDS = 6
export const MOTION_HD_MIN_BUDGET = 850_000
export const MOTION_CAPTION_MIME = { srt: "application/x-subrip", vtt: "text/vtt", ass: "text/x-ssa" } as const
export type MotionCaptionFormat = keyof typeof MOTION_CAPTION_MIME
export type MotionCaptionUrls = Partial<Record<MotionCaptionFormat, string>>

export function isMotionCaptionUrl(value: unknown, format: MotionCaptionFormat): value is string {
  return typeof value === "string" && /^\/api\/media\/asset\/[a-f0-9-]{36}\?file=motion\.(?:srt|vtt|ass)$/iu.test(value) && value.endsWith("." + format)
}

export function motionNarrationLabel(locale: unknown): string | undefined {
  switch (locale) {
    case "ru-RU": return "Русская озвучка"
    case "kk-KZ": return "Казахская озвучка"
    case "en-US":
    case "en-GB": return "Английская озвучка"
  }
}
