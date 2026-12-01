// Media result parsing and display state. Extracted from dashboard without changing behavior.
import type { InlineMediaGeneration } from "../chat-view"
type InlineMediaGenerationStatus = InlineMediaGeneration["status"]

export function extractInlineMediaUrl(payload: any, kind: "image" | "video"): string {
  if (!payload) return ""
  const direct =
    payload.url ||
    payload.mediaUrl ||
    payload.outputUrl ||
    payload.resultUrl ||
    payload.videoUrl ||
    payload.imageUrl ||
    payload?.asset?.url ||
    payload?.result?.url ||
    payload?.data?.url ||
    payload?.assets?.video ||
    payload?.assets?.image ||
    payload?.generation?.assets?.video ||
    payload?.generation?.assets?.image

  // Support data: URIs for fallback SVG previews
  if (typeof direct === "string" && (direct.startsWith("data:") || direct.startsWith("http") || direct.startsWith("/"))) return direct

  const outputs = payload.output || payload.outputs || payload.images || payload.videos || payload.files || payload?.data?.output || payload?.result?.outputs
  if (Array.isArray(outputs)) {
    const found = outputs.find((item) => typeof item === "string" && (item.startsWith("data:") || item.startsWith("http")))
      || outputs.find((item) => typeof item?.url === "string" && (item.url.startsWith("data:") || item.url.startsWith("http")))
      || outputs.find((item) => typeof item?.uri === "string" && (item.uri.startsWith("data:") || item.uri.startsWith("http")))
    if (typeof found === "string") return found
    if (found?.url) return found.url
    if (found?.uri) return found.uri
  }

  const scan = (value: any): string => {
    if (!value || typeof value !== "object") return ""
    for (const item of Object.values(value)) {
      if (typeof item === "string" && (item.startsWith("http") || item.startsWith("/")) && (kind === "video" ? /\.(mp4|webm|mov)(\?|$)/i.test(item) || /video|mp4|generation|storage/i.test(item) : /\.(png|jpg|jpeg|webp)(\?|$)/i.test(item) || /image|asset|generation|storage/i.test(item))) return item
      if (item && typeof item === "object") {
        const nested = scan(item)
        if (nested) return nested
      }
    }
    return ""
  }

  return scan(payload)
}


export function getInlineProvider(kind: "image" | "video"): string {
  if (kind === "video") {
    return "veo"
  }
  return "cloudflare"
}

export function pickInlineMediaStatus(payload: any, kind: "image" | "video", mediaUrl: string, isFallback: boolean): InlineMediaGenerationStatus {
  const raw = String(payload?.status || payload?.state || payload?.generationStatus || "").toLowerCase()

  if (raw === "failed" || raw === "error" || raw === "cancelled") return "failed"

  const hasJob =
    typeof payload?.jobId === "string" ||
    typeof payload?.id === "string" ||
    typeof payload?.operationName === "string" ||
    typeof payload?.operation === "string" ||
    typeof payload?.statusUrl === "string"

  const isVideo = kind === "video"
  const isRealVideo =
    typeof mediaUrl === "string" &&
    (/\\.(mp4|webm|mov|m4v)(\\?|#|$)/i.test(mediaUrl) || /^blob:/i.test(mediaUrl))

  if (isVideo && hasJob && !isRealVideo && !isFallback) return "rendering"
  if (raw === "queued" || raw === "processing" || raw === "rendering" || raw === "running" || raw === "submitted") return "rendering"

  if (mediaUrl) return "ready"
  if (hasJob) return "rendering"

  return "failed"
}

export function extractInlineMediaJobId(payload: any): string | undefined {
  const value =
    payload?.jobId ||
    payload?.id ||
    payload?.operationName ||
    payload?.operation ||
    payload?.providerJobId ||
    payload?.data?.jobId ||
    payload?.result?.jobId
  return typeof value === "string" && value.trim() ? value : undefined
}

export function extractInlineMediaStatusUrl(payload: any): string | undefined {
  const value =
    payload?.statusUrl ||
    payload?.pollUrl ||
    payload?.data?.statusUrl ||
    payload?.result?.statusUrl
  return typeof value === "string" && value.trim() ? value : undefined
}

export function buildInlineMediaAssistantText(media: InlineMediaGeneration): string {
  if (media.status === "ready") {
    return media.kind === "video"
      ? "🎬 Видео готово. Реальный результат доступен в прозрачной карточке чата."
      : "🖼️ Фото готово. Результат появился прямо в прозрачной карточке чата."
  }

  if (media.status === "failed") {
    return `⚠️ Генерация не завершилась: ${media.error || "провайдер не вернул результат."}`
  }

  if (media.kind === "video" && (media.status === "queued" || media.status === "rendering" || media.status === "generating")) {
    return "🎬 Видео запущено через Google Veo. Это long-running job: карточка сама дождётся готового результата."
  }

  return media.kind === "video"
    ? "🎬 Запускаю генерацию видео прямо в чате..."
    : "🖼️ Запускаю генерацию изображения прямо в чате..."
}


