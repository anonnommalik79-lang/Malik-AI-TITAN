// Browser attachment conversion, extracted without behavior changes.
import type { ChatAttachment } from "../chat-view"
import { normalizeClientImage } from "@/lib/media/client-image-normalize"
import { inferUploadMime, uploadExtension, TEXT_UPLOAD_EXTENSIONS, CODE_UPLOAD_EXTENSIONS } from "./attachment-mime"
import { captureVideoAnalysisFrames } from "./attachment-video"

const MAX_BINARY_FILE_SIZE = 10 * 1024 * 1024
const MAX_VIDEO_FILE_SIZE = 150 * 1024 * 1024
const MAX_TEXT_FILE_SIZE = 12 * 1024 * 1024
const MAX_INLINE_TEXT_CHARS = 600_000

export async function fileToAttachment(file: File, preservePhoto = false): Promise<ChatAttachment> {
  const mime = inferUploadMime(file)
  const ext = uploadExtension(file.name)
  const textLike = mime.startsWith("text/") || mime === "application/json" || TEXT_UPLOAD_EXTENSIONS.has(ext)

  if (mime.startsWith("video/")) {
    if (file.size > MAX_VIDEO_FILE_SIZE) {
      throw new Error(`Видео слишком большое: ${file.name}. Для анализа до 10 секунд лимит файла 150MB.`)
    }
    const analyzed = await captureVideoAnalysisFrames(file)
    return {
      id: crypto.randomUUID(),
      name: file.name,
      mime,
      size: file.size,
      kind: "video",
      url: URL.createObjectURL(file),
      durationSeconds: analyzed.durationSeconds,
      analysisFrames: analyzed.frames,
    }
  }

  if (mime.startsWith("image/")) {
    if (preservePhoto) {
      if (!/^image\/(?:png|jpeg|webp)$/u.test(mime) || !file.size || file.size > 5 * 1024 * 1024) {
        throw new Error("Flash принимает оригиналы PNG, JPEG и WebP до 5 МБ.")
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = reject
        reader.readAsDataURL(file)
      })
      return { id: crypto.randomUUID(), kind: "image", name: file.name, mime, size: file.size,
        base64: dataUrl.slice(dataUrl.indexOf(",") + 1), url: URL.createObjectURL(file) }
    }
    const normalized = await normalizeClientImage(file)
    return {
      id: crypto.randomUUID(),
      name: normalized.name,
      mime: normalized.mime,
      size: normalized.size,
      kind: "image",
      base64: normalized.base64,
      url: normalized.previewUrl,
    }
  }

  if (textLike) {
    if (file.size > MAX_TEXT_FILE_SIZE) {
      throw new Error(`Файл слишком большой: ${file.name}. Лимит 12MB для текстового файла.`)
    }
    const text = (await file.text()).slice(0, MAX_INLINE_TEXT_CHARS)
    return {
      id: crypto.randomUUID(),
      name: file.name,
      mime,
      size: file.size,
      kind: CODE_UPLOAD_EXTENSIONS.has(ext) ? "code" : "file",
      text,
    }
  }

  if (file.size > MAX_BINARY_FILE_SIZE) {
    throw new Error(`Файл слишком большой: ${file.name}. Лимит 10MB для бинарного вложения в чат.`)
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ""))
    reader.onerror = () => reject(new Error("Не удалось прочитать файл"))
    reader.readAsDataURL(file)
  })
  const base64 = dataUrl.includes(",") ? dataUrl.split(",").pop() || "" : dataUrl
  const kind: ChatAttachment["kind"] = mime.startsWith("image/")
    ? "image"
    : mime.startsWith("audio/")
      ? "audio"
      : "file"
  return {
    id: crypto.randomUUID(),
    name: file.name,
    mime,
    size: file.size,
    kind,
    base64,
    url: kind === "image" ? URL.createObjectURL(file) : undefined,
  }
}


export function attachmentFromSharedFile(file: any): ChatAttachment | null {
  const base64 = String(file?.base64 || "")
  const mime = String(file?.mime || "application/octet-stream")
  if (!base64 || (!mime.startsWith("image/") && !mime.startsWith("video/") && mime !== "application/pdf")) return null
  try {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    const blob = new Blob([bytes], { type: mime })
    const kind: ChatAttachment["kind"] = mime.startsWith("image/") ? "image" : mime.startsWith("video/") ? "video" : "file"
    return {
      id: crypto.randomUUID(),
      name: String(file?.name || "shared-media"),
      mime,
      size: Number(file?.size || blob.size),
      kind,
      base64,
      url: kind === "image" || kind === "video" ? URL.createObjectURL(blob) : undefined,
    }
  } catch {
    return null
  }
}


