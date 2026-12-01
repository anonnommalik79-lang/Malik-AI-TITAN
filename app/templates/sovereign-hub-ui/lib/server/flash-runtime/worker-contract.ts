// Flash worker response validation, shared by chat and image callers.
import { FlashBrowserError } from "./worker-errors"

const FLASH_ORIGIN = "google-ai-mode-browser"
export type FlashBrowserSource = { url: string; title: string; domain: string; provider: typeof FLASH_ORIGIN }
type FlashTiming = { queueMs?: number; browserPreparationMs?: number; submitMs?: number; firstContentMs?: number; completedMs?: number }
export type FlashBrowserAnswer = {
  content: string
  provider: typeof FLASH_ORIGIN
  model: "Google AI Mode"
  selectedModelId: "malik-flash"
  usedWeb: boolean
  sources: FlashBrowserSource[]
  attempts: []
  flashTiming: FlashTiming
}

export function flashSources(input: unknown): FlashBrowserSource[] {
  if (!Array.isArray(input)) return []
  const sources = new Map<string, FlashBrowserSource>()
  for (const entry of input) {
    if (!entry || typeof entry.url !== "string" || entry.url.length > 2048) continue
    try {
      const url = new URL(entry.url)
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) continue
      url.hash = ""
      if (!sources.has(url.href)) sources.set(url.href, {
        url: url.href,
        title: typeof entry.title === "string" ? entry.title.slice(0, 160) : url.hostname,
        domain: url.hostname,
        provider: FLASH_ORIGIN,
      })
      if (sources.size >= 16) break
    } catch { /* malformed citation */ }
  }
  return [...sources.values()]
}

export function readFlashTiming(input: unknown): FlashTiming {
  const timing: FlashTiming = {}
  if (!input || typeof input !== "object") return timing
  const data = input as Record<string, unknown>
  for (const key of ["queueMs", "browserPreparationMs", "submitMs", "firstContentMs", "completedMs"] as const) {
    const value = data[key]
    if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 180_000) timing[key] = Math.round(value)
  }
  return timing
}

export function readFlashWorkerAnswer(payload: Record<string, unknown>, hasImages = false): FlashBrowserAnswer {
  if (payload.origin !== FLASH_ORIGIN || payload.complete !== true || payload.kind !== "chat") {
    throw new FlashBrowserError("FLASH_INCOMPLETE", "Google AI Mode не подтвердил завершение ответа.")
  }
  if (hasImages && payload.imagesProcessed !== true) {
    throw new FlashBrowserError("FLASH_IMAGE_UNVERIFIED", "Google AI Mode не подтвердил обработку фотографии.")
  }
  if (typeof payload.answer !== "string" || !payload.answer.trim() || payload.answer.length > 200_000) {
    throw new FlashBrowserError("FLASH_EMPTY_OR_TOO_LARGE", "Не удалось получить полный ответ Google AI Mode.")
  }
  const sources = flashSources(payload.sources)
  return {
    content: payload.answer,
    provider: FLASH_ORIGIN,
    model: "Google AI Mode",
    selectedModelId: "malik-flash",
    usedWeb: sources.length > 0,
    sources,
    attempts: [],
    flashTiming: readFlashTiming(payload.timing),
  }
}

