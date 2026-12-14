import type { UploadValidationResult, UploadedFile, UploadedFileKind } from "./types"

const MB = 1024 * 1024
function maxBytes(setting: string | undefined, fallback: number) {
  const value = Number(setting)
  return Math.floor((Number.isFinite(value) && value > 0 ? Math.min(64, value) : fallback) * MB)
}
const DEFAULT_MAX_IMAGE_BYTES = maxBytes(process.env.MALIK_MAX_IMAGE_MB || process.env.MAX_UPLOAD_IMAGE_MB, 10)
const DEFAULT_MAX_VIDEO_BYTES = maxBytes(process.env.MAX_UPLOAD_VIDEO_MB, 50)
const DEFAULT_MAX_DOC_BYTES = maxBytes(process.env.MALIK_MAX_DOCUMENT_MB || process.env.MAX_UPLOAD_DOC_MB, 12)

const ALLOWED_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/webm",
  "audio/mp4",
  "audio/ogg",
  "audio/aac",
  "text/plain",
  "text/csv",
  "text/markdown",
  "text/html",
  "text/css",
  "application/json",
  "application/xml",
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
])

export const uploadLimits = {
  maxImageMb: DEFAULT_MAX_IMAGE_BYTES / MB,
  maxVideoMb: DEFAULT_MAX_VIDEO_BYTES / MB,
  maxDocumentMb: DEFAULT_MAX_DOC_BYTES / MB,
  maxFiles: 12,
  maxBatchMb: 64,
  supported: [...ALLOWED_MIME],
}

function detectKind(mime: string): UploadedFileKind {
  if (mime.startsWith("image/")) return "image"
  if (mime.startsWith("video/")) return "video"
  if (mime.startsWith("audio/")) return "audio"
  if (mime.startsWith("text/") || mime === "application/json" || mime === "application/xml") return "text"
  if (mime === "application/pdf" || mime.includes("officedocument")) return "document"
  return "unknown"
}

function maxBytesForKind(kind: UploadedFileKind): number {
  if (kind === "image") return DEFAULT_MAX_IMAGE_BYTES
  if (kind === "video") return DEFAULT_MAX_VIDEO_BYTES
  return DEFAULT_MAX_DOC_BYTES
}

// Inspect only the prefix, not a second full copy of a potentially large video.
// This checks container signatures, not whether a decoder can play the file.
function matchesContainer(mime: string, payload: string) {
  const head = Buffer.from(payload.slice(0, 64), "base64").toString("latin1")
  switch (mime) {
    case "image/png": return head.startsWith("\x89PNG\r\n\x1a\n")
    case "image/jpeg": return head.startsWith("\xff\xd8\xff")
    case "image/gif": return /^GIF8[79]a/.test(head)
    case "image/webp": return head.startsWith("RIFF") && head.slice(8, 12) === "WEBP"
    case "application/pdf": return head.startsWith("%PDF-")
    case "audio/ogg": return head.startsWith("OggS")
    case "audio/wav":
    case "audio/x-wav": return /^(RIFF|RF64)/.test(head) && head.slice(8, 12) === "WAVE"
    case "audio/mp3":
    case "audio/mpeg":
    case "audio/aac": return head.startsWith("ID3") || /^\xff[\xe0-\xff]/.test(head)
    case "audio/webm":
    case "video/webm": return head.startsWith("\x1a\x45\xdf\xa3")
    case "audio/mp4":
    case "video/mp4":
    case "video/quicktime": return /^(ftyp|moov|mdat|wide|free)$/.test(head.slice(4, 8))
    default: return !mime.includes("officedocument") || head.startsWith("PK\x03\x04")
  }
}

export function validateUploadFile(file: { name: string; mime: string; size: number; base64?: string; text?: string }): UploadValidationResult {
  const mime = (file.mime || "application/octet-stream").split(";")[0].trim().toLowerCase()
  if (!ALLOWED_MIME.has(mime)) {
    return { ok: false, error: `Unsupported file type: ${mime}`, code: "UNSUPPORTED_MIME" }
  }
  const kind = detectKind(mime)
  const max = maxBytesForKind(kind)
  if (!Number.isSafeInteger(file.size) || file.size < 0) {
    return { ok: false, error: "Invalid file size.", code: "INVALID_SIZE" }
  }
  let payload = file.base64
  let bytes = 0
  if (payload !== undefined) {
    if (/^data:/i.test(payload)) {
      const prefix = /^data:([^;,]+)(?:;charset=[^;,]+)?;base64,/i.exec(payload.slice(0, 256))
      if (!prefix || prefix[1].toLowerCase() !== mime) {
        return { ok: false, error: "Data URL type does not match the file.", code: "MIME_MISMATCH" }
      }
      payload = payload.slice(prefix[0].length)
    }
    if (/[\r\n]/.test(payload)) payload = payload.replace(/[\r\n]/g, "")
    const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0
    const chars = payload.length - padding
    if (!chars || chars % 4 === 1 || (padding && payload.length % 4) || /[^A-Za-z0-9+/]/.test(payload.slice(0, chars))) {
      return { ok: false, error: "Invalid base64 payload.", code: "INVALID_BASE64" }
    }
    bytes = Math.floor(chars * 3 / 4)
    if (!matchesContainer(mime, payload)) {
      return { ok: false, error: "File header does not match the declared type.", code: "MIME_MISMATCH" }
    }
  }
  const textBytes = file.text ? Buffer.byteLength(file.text, "utf8") : 0
  if (Math.max(file.size, bytes, textBytes) > max) {
    return { ok: false, error: `File too large. Max ${Math.round(max / (1024 * 1024))}MB for ${kind}.`, code: "FILE_TOO_LARGE" }
  }
  const uploaded: UploadedFile = {
    id: crypto.randomUUID(),
    name: file.name,
    mime,
    size: bytes || textBytes || file.size,
    kind,
    base64: payload,
    text: file.text,
  }
  return { ok: true, file: uploaded }
}

export function toAIAttachments(files: UploadedFile[]) {
  return files.map((file) => ({
    id: file.id,
    name: file.name,
    mime: file.mime,
    size: file.size,
    kind: file.kind === "document" ? "file" : file.kind === "text" ? "file" : file.kind,
    base64: file.base64,
    text: file.text,
    url: file.url,
  }))
}
