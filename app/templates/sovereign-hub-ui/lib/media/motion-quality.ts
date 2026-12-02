export type MotionQuality = "standard" | "1080p"
export type MotionFormat = { quality: MotionQuality; width: number; height: number; fps: number }

// The portrait renderer cannot satisfy a landscape 1920×1080 request. The
// accepted freeform tokens denote 1080p portrait, not an implicit upscale.
export function requestsMotionHd(prompt: string) {
  return /\b1080\s*p\b|\bfull[\s-]+hd\b|\b1080\s*[x×х]\s*1920\b/iu.test(prompt)
}

export const MOTION_HD_MAX_SECONDS = 6
export const MOTION_HD_MIN_BUDGET = 850_000
