/**
 * How the chat card decides whether a URL is a finished media file or a
 * progress endpoint.
 *
 * This lived inline in chat-view.tsx and carried the bug behind the endless
 * photo animation: it rejected every URL containing `/api/`. The production
 * Flask backend always returns finished photos as `/api/storage/photos/<file>`,
 * so a completed generation was never recognised as an image — the card kept
 * looping its sketch animation and a reload replayed it from the start.
 */

/** Progress endpoints. A status report, never the picture itself. */
export function isJobStatusUrl(url: string) {
  if (isFlashImageUrl(url)) return false
  const value = String(url || "").toLowerCase()
  return (
    value.includes("/status") ||
    value.includes("status?") ||
    /\/api\/ai\/job\//.test(value) ||
    /\/api\/generate\//.test(value)
  )
}

/**
 * Routes whose whole job is to hand back ONE finished media file:
 * `/api/media/asset/<id>` (Node) and `/api/storage/photos/<file>` (Flask).
 */
export function isMediaFileRoute(url: string) {
  return /(^|\/)api\/(media\/asset|storage\/(photos|images|videos))\/[^/]+/i.test(String(url || "")) || isFlashImageUrl(url)
}

export function isFlashImageUrl(url?: string) {
  return typeof url === "string" && /^\/api\/chat\/flash-image\/[a-z0-9._:%-]{1,450}\/[0-9a-f]{32}$/iu.test(url)
}

export function isDataSvgUrl(url?: string) {
  return typeof url === "string" && url.startsWith("data:image/svg+xml")
}

export function isImageLikeUrl(url?: string) {
  if (!url || typeof url !== "string") return false
  if (isDataSvgUrl(url)) return true
  if (url.startsWith("data:image/")) return true
  if (url.startsWith("malik-image://")) return true
  if (!/^https?:\/\//i.test(url) && !url.startsWith("/")) return false
  if (isJobStatusUrl(url)) return false
  if (isMediaFileRoute(url)) return true
  const value = url.toLowerCase()
  if (value.includes("/api/")) return false
  return /\.(png|jpg|jpeg|webp|gif|svg)(\?|#|$)/i.test(url) || /image|thumbnail|poster|preview|asset/i.test(url)
}

export function isRealVideoUrl(url?: string) {
  if (!url || typeof url !== "string") return false
  if (isJobStatusUrl(url)) return false
  if (url.startsWith("blob:")) return true
  if (!/^https?:\/\//i.test(url) && !url.startsWith("/")) return false
  return /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(url) || /output\.mp4|\.mp4\?|\.webm\?|rendered-video/i.test(url)
}

type InlineVideoPayload = {
  ok?: unknown; status?: unknown; publicError?: unknown; error?: unknown; message?: unknown
  videoUrl?: unknown; url?: unknown; outputUrl?: unknown; resultUrl?: unknown; mediaUrl?: unknown
  asset?: { url?: unknown }; result?: { url?: unknown }; assets?: { video?: unknown }
}

/** Trust typed output fields, not arbitrary URLs in prompts, posters, or status data. */
export function readInlineVideoResult(payload?: InlineVideoPayload | null) {
  const status = String(payload?.status || "").toLowerCase()
  if (payload?.ok === false || /^(?:failed|error|cancelled|canceled)$/.test(status)) {
    const detail = [payload?.publicError, payload?.error, payload?.message]
      .find((value): value is string => typeof value === "string" && !!value.trim())
    return { url: "", error: detail || "Не удалось создать видео." }
  }
  const url = [payload?.videoUrl, payload?.url, payload?.outputUrl, payload?.resultUrl, payload?.mediaUrl,
    payload?.asset?.url, payload?.result?.url, payload?.assets?.video]
    .find((value): value is string => typeof value === "string" && isRealVideoUrl(value)) || ""
  return {
    url,
    error: !url && /^(?:ready|completed|succeeded)$/.test(status)
      ? "Генератор завершил задачу, но не вернул ссылку на видео." : undefined,
  }
}
