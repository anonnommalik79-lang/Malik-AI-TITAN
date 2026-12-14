"use client"

import type { MotionMode, MotionStage } from "@/lib/media/motion-pipeline"
import { isMotionCaptionUrl, type MotionCaptionUrls, type MotionFormat } from "@/lib/media/motion-quality"
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import dynamic from "next/dynamic"
import { createPortal } from "react-dom"
import { MalikMarkdown } from "./MalikMarkdown"
import { WorkDownloadMenu } from "./WorkDownloadMenu"
import { buildCanvasSrcDoc, createCanvasBlobUrl } from "@/lib/canvas-preview"
import { isChatArtifactCreationRequest } from "@/lib/ai/chat-artifact-skills"
import type { MalikResponseMetrics } from "@/lib/ai/token-telemetry"
import { stripAnswerPhotoHints } from "@/lib/ai/answer-photo-hints"
import { answerCardsToText } from "@/lib/ai/answer-cards"
import { answerQuizzesToText } from "@/lib/ai/answer-quiz"
import { oilReportBlocksToText } from "@/lib/work/petroleum/visual-report"
import { MalikTapGuide } from "./MalikTapGuide"
import { isScreenshotTutorial, readScreenshotTutorial, screenshotSource, splitScreenshotTutorial } from "@/lib/ai/screenshot-tutorial"
import type { SuperflowRef } from "./os/os-client"
import { AnswerDownloadButton, FollowUpChips, ReadAloudButton, UserMessageActions, VersionPager, useChatShortcuts, type FollowUpSendOptions } from "./chat-extras"
import "./chat-live.css"

// The live Superflow block loads only when a conversation has one.
const MalikScreenshotTutorial = dynamic(() => import("./MalikScreenshotTutorial"), { ssr: false, loading: () => null })
const SuperflowBlock = dynamic(() => import("./os/SuperflowBlock").then((mod) => mod.SuperflowBlock), { ssr: false, loading: () => null })
import {
  ArrowDown,
  BookOpen,
  Bot,
  Check,
  ChevronRight,
  Code,
  Copy,
  Download,
  MoreHorizontal,
  FilePlus2,
  FileSearch,
  FileCode2,
  FileText,
  FolderTree,
  Globe,
  Image as ImageIcon,
  Layers,
  Link as LinkIcon,
  Lightbulb,
  Mic,
  Plus,
  RefreshCw,
  Search,
  SendHorizontal,
  Square,
  Share,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Timer,
  TriangleAlert,
  Video,
  Volume2,
  X,
  Loader2,
} from "lucide-react"
import type { GenerationStatusType } from "./generation-status"
import type { AIPlan } from "@/lib/ai/types"
import type { MalikMessageResearch, MalikResearchStep, MalikWebSource } from "@/lib/ai/web-research-types"
import { summarizeSourceAccess } from "@/lib/ai/source-evidence"
import type { ChatAnswerVersion } from "@/lib/ai/chat-answer-version"
import { SourceEvidenceDetails } from "./SourceEvidenceDetails"
import { fixWrongKeyboardLayout } from "@/lib/ai/keyboard-layout"
import type { MalikFactAudit, MalikFactClaim } from "@/lib/ai/fact-audit"
import { worthFactAuditPanel } from "@/lib/ai/fact-audit"
import { ClaimLedgerPanel } from "./ClaimLedgerPanel"
import { DEFAULT_MALIK_MODEL_ID, getMalikModel, hasMalikProAccess, usesMalikFlashBrowser, type MalikModelId } from "@/lib/ai/malik-models"
import { clientFetchWithTimeout } from "@/lib/api-client"
import { MalikModelSelector } from "./MalikModelSelector"
import { PetroleumMentionMenu, usePetroleumMention } from "@/components/sovereign/composer-tools/PetroleumMention"
import { canUseUltra, loadResponseDepth, saveResponseDepth, type ChatSendOptions, type ResponseDepth } from "@/lib/ai/response-depth"
import { VoiceWaveIcon } from "@/components/voice/VoiceWaveIcon"
import { isExplicitImageEditRequest, isExplicitImageGenerationRequest } from "@/lib/ai/image-intent"
import { isDataSvgUrl, isImageLikeUrl, isRealVideoUrl, readInlineVideoResult } from "@/lib/media/media-url"
import { prepareChatUploadImage } from "@/lib/media/client-image-normalize"
import { CHAT_TEXT_EXCERPT_NOTICE, fitChatAttachmentText } from "@/lib/media/chat-text-excerpt"
import { isStoredGeneratedImageUrl, resolveGeneratedImageUrl } from "@/lib/media/client-generated-image-store"
import { queueMalikImageLineage } from "@/lib/media/image-history"
import { MALIK_IMAGE_EDITOR_REQUEST_EVENT, type MalikImageEditorRequest } from "@/lib/media/image-editor-events"
import { ImageGenerationMotion } from "./image-generation-motion"
import type { MalikActionPlan, MalikActionTarget } from "@/lib/ai/action-os"
import { ChatImageCreator } from "./ChatImageCreator"
import { ChatDrawingPad } from "./ChatDrawingPad"
import { ChatLibraryPicker } from "./ChatLibraryPicker"
import { ComposerToolMenu } from "./composer-tools/ComposerToolMenu"
import { ConnectorChip, ResearchChip } from "./composer-tools/ConnectorChip"
import { useChatFollow } from "./useChatFollow"
import { CONNECTOR_NAME, composerPlaceholder, splitPluginCommand, withConnector, type ComposerToolId, type ConnectorId } from "./composer-tools/model"
import { refreshConnectorStatus, rememberPendingConnector, useConnectorReturn } from "./composer-tools/useConnectorStatus"
import { getMalikPlugin } from "./features/plugin-registry"
import { prepareFolder } from "@/lib/uploads/folder-digest"
import { PREFILL_EVENT, takePrefillPrompt } from "@/lib/malik-context"
import { AnswerSheet } from "./answer-sheet/AnswerSheet"
import { ChatExecution, downloadChatFile } from "./ChatExecution"
import { MalikLiveActivity } from "./MalikLiveActivity"
import { chatAnswerNotice, stripIncompleteNote } from "@/lib/ai/answer-completion"
import { ChatBuildResult, ChatBuildSteps } from "./ChatBuild"
import { chatBuildFiles, chatBuildIsProse, chatBuildKind, chatBuildKindFromContent, chatBuildKindFromTrace, chatBuildPrimary } from "@/lib/ai/chat-build"
import { executionSources, type ExecutionTrace } from "@/lib/ai/chat-execution"
import { loadAnswerFeedback, nextAnswerMark, saveAnswerFeedback } from "@/lib/ai/answer-feedback-client"
import type { WorkspaceMode } from "@/lib/ai/work-mode"
import { openOs } from "./os/os-client"
import { openWorkCode } from "./work-code/open"
import { WorkStartPanel } from "./WorkStartPanel"
import { MalikChatHome, MalikChatControls } from "./MalikChatExperience"

export type { ChatSendOptions }

const cn = (...classes: (string | undefined | null | false)[]) => classes.filter(Boolean).join(" ")

const MALIK_CHATVIEW_SAFE_TEXT = ""
const MAX_CHAT_ATTACHMENTS = 12

function isChatViewBadText(value: string) {
  const text = String(value || "")
  const prose = text.replace(/```[\s\S]*?(?:```|$)/g, "")
  const commaCount = (prose.match(/,/g) || []).length
  // Spam means commas (or "per-" fragments) with almost no words between
  // them. A normal detailed answer has 25+ commas; an absolute limit made it
  // vanish — while streaming it even flipped back to the thinking indicator.
  const wordCount = (prose.match(/[\p{L}\p{N}]+/gu) || []).length
  const commaSpam = commaCount >= 25 && commaCount > wordCount * 0.6
  const perSpamCount = (prose.match(/\bper[-\w]*/gi) || []).length
  const perSpam = perSpamCount >= 5 && perSpamCount > wordCount * 0.2
  const badMarks = [
    "\u00D0", "\u00D1", "\u00E2",
    "\u0420\u045F", "\u0420\u0491", "\u0420\u0451", "\u0420\u00B0", "\u0420\u00B5", "\u0421\u0453", "\u0421\u201A", "\u0421\u0152",
    "\u0413\u0452", "\u0413\u2018", "\u0413\u045E"
  ]

  return (
    !text.trim() ||
    badMarks.some((mark) => text.includes(mark)) ||
    /CURRENT\s+(USER|TIME|DATE|YEAR|LANGUAGE|DOMAIN|CONTEXT):/i.test(text) ||
    /\[(SOVEREIGN_MALIK_AI_RUNTIME|CHAT_MODE|MALIK_SOVEREIGN_DASHBOARD_KERNEL_V2|MALIK_RESPONSE_DEPTH_[A-Z]+)\]/i.test(text) ||
    /Mode:\s*choose\s+(chat|code|canvas|Codex|media)\s+flow/i.test(text) ||
    /^\s*(START:|BEGIN:|END:)\s*$/i.test(text) ||
    /^[,;:]/.test(text.trim()) ||
    commaSpam ||
    perSpam
  )
}

function cleanChatViewText(value: string) {
  const text = String(value || "").trim()
  return isChatViewBadText(text) ? "" : text
}


interface Message {
  selectedSkillId?: "petroleum.analyze"
  generatedCode?: string
  id: string
  role: "user" | "assistant"
  content: string
  timestamp: Date
  isStreaming?: boolean
  username?: string
  modelId?: MalikModelId
  research?: MalikMessageResearch
  generatedMedia?: InlineMediaGeneration
  imageConfirmation?: ImageGenerationConfirmation
  actionPlan?: MalikActionPlan
  attachments?: ChatAttachment[]
  /** Latest server status while the answer is being prepared. */
  liveStatus?: string
  execution?: ExecutionTrace
  textOnly?: boolean
  /** A Superflow started by this turn. */
  superflow?: SuperflowRef
  /** How long the turn took before its first word, with the reported steps. */
  thought?: { ms: number; steps: string[] }
  /** Actual elapsed response time and provider-supplied token usage. */
  responseMetrics?: MalikResponseMetrics
  /** Earlier answers to the same question (regenerated in place). */
  versions?: ChatAnswerVersion[]
}

type ImageResolution = "1K" | "2K" | "4K"

function formatImageCreditCount(value: number) {
  const count = Math.max(0, Math.trunc(Number(value) || 0))
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return `${count} кредит`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} кредита`
  return `${count} кредитов`
}

function formatImageCreditBalance(value: number) {
  return value > 1_000_000 ? "∞ кредитов" : formatImageCreditCount(value)
}

type ImageGenerationConfirmation = {
  prompt: string
  status: "pending" | "confirmed" | "generating" | "cancelled"
  imageSize?: ImageResolution
}

type ImageCreditSnapshot = {
  remaining: number
  daily: number
  used: number
  costs: Record<ImageResolution, number>
  max4kPerDay: number
  used4k: number
  remaining4k: number
  resetAt?: string
}

export interface ChatAttachment {
  id: string
  name: string
  mime: string
  size: number
  kind: "image" | "video" | "audio" | "file" | "code" | "url"
  base64?: string
  text?: string
  textExcerpt?: boolean
  url?: string
  /** Cached first frame for an uploaded video; not the full video bytes. */
  posterUrl?: string
  durationSeconds?: number
  analysisFrames?: Array<{
    name: string
    mime: "image/jpeg"
    base64: string
    timestampSeconds: number
  }>
}

type InlineMediaGenerationStatus = "queued" | "thinking" | "generating" | "rendering" | "ready" | "failed"

export type InlineMediaGeneration = {
  id: string
  kind: "image" | "video"
  status: InlineMediaGenerationStatus
  prompt: string
  provider?: string
  progress?: number
  indeterminate?: boolean
  url?: string
  /** Provider-direct images exist only for the current browser session. */
  ephemeral?: boolean
  /** Inline copy of the finished image, used only when `url` cannot be loaded. */
  fallbackUrl?: string
  /** What Malik understood the request to be, shown while the picture renders. */
  understood?: string
  thumbnailUrl?: string
  motionStage?: MotionStage
  motionQueuePosition?: number
  motionMode?: MotionMode
  motionFormat?: MotionFormat
  motionCaptions?: MotionCaptionUrls
  /** Malik Montage: stage of the job, project for follow-up edits, honest notes and subtitle files. */
  montageStage?: string
  montageProjectId?: string
  montageNotes?: string[]
  montageCaptions?: { srt?: string; vtt?: string }
  jobId?: string
  statusUrl?: string
  error?: string
  createdAt?: string
}

interface ChatViewProps {
  workspaceMode?: WorkspaceMode
  messages: Message[]
  onSendMessage: (message: string, attachments?: ChatAttachment[], options?: ChatSendOptions) => void
  onImageConfirmation?: (messageId: string, prompt: string, action: "confirm" | "cancel" | "generate", imageSize?: ImageResolution) => void
  isLoading?: boolean
  /** True only while the current text stream has a live AbortController. */
  canStopGeneration?: boolean
  onStopGeneration?: () => void
  streamingText?: string
  currentUser?: string
  userPlan?: AIPlan
  selectedModelId?: MalikModelId
  onModelChange?: (modelId: MalikModelId) => void
  onOpenBilling?: () => void
  onOpenPlugins?: () => void
  onOpenProjects?: () => void
  onNewTask?: () => void
  onOpenCodex?: () => void
  onForceCanvas?: () => void
  onOpenVoice?: () => void
  onOpenActionTarget?: (target: MalikActionTarget) => void
  projectRequiresPro?: boolean
  projectName?: string
  projectDescription?: string
}

const MAX_BINARY_FILE_SIZE = 10 * 1024 * 1024
const MAX_VIDEO_FILE_SIZE = 150 * 1024 * 1024
const MAX_VIDEO_DURATION_SECONDS = 10
const VIDEO_ANALYSIS_FRAME_COUNT = 6
const VIDEO_ANALYSIS_LONG_EDGE = 640
const MAX_TEXT_FILE_SIZE = 12 * 1024 * 1024
const TEXT_UPLOAD_EXTENSIONS = new Set([
  "txt", "md", "mdx", "csv", "tsv", "json", "jsonl", "yaml", "yml", "xml", "html", "htm", "css",
  "js", "jsx", "ts", "tsx", "mjs", "cjs", "py", "java", "kt", "go", "rs", "rb", "php", "swift",
  "c", "h", "cpp", "hpp", "cs", "sql", "sh", "bash", "zsh", "ps1", "toml", "ini", "env", "log",
])
const CODE_UPLOAD_EXTENSIONS = new Set([
  "js", "jsx", "ts", "tsx", "mjs", "cjs", "py", "java", "kt", "go", "rs", "rb", "php", "swift",
  "c", "h", "cpp", "hpp", "cs", "sql", "sh", "bash", "zsh", "ps1", "html", "css",
])

function uploadExtension(name: string) {
  return name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || ""
}

function inferUploadMime(file: File) {
  if (file.type) return file.type
  const ext = uploadExtension(file.name)
  if (ext === "pdf") return "application/pdf"
  if (ext === "docx") return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  if (ext === "xlsx") return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  if (ext === "pptx") return "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  if (ext === "json") return "application/json"
  if (ext === "csv") return "text/csv"
  if (ext === "mp4" || ext === "m4v") return "video/mp4"
  if (ext === "mov") return "video/quicktime"
  if (ext === "webm") return "video/webm"
  if (TEXT_UPLOAD_EXTENSIONS.has(ext)) return "text/plain"
  return "application/octet-stream"
}

function waitForVideoEvent(
  video: HTMLVideoElement,
  eventName: "loadedmetadata" | "loadeddata" | "seeked",
  timeoutMs = 12_000,
) {
  return new Promise<void>((resolve, reject) => {
    let timer = 0
    const cleanup = () => {
      video.removeEventListener(eventName, onReady)
      video.removeEventListener("error", onError)
      if (timer) window.clearTimeout(timer)
    }
    const onReady = () => {
      cleanup()
      resolve()
    }
    const onError = () => {
      cleanup()
      reject(new Error("Не удалось прочитать видео. Попробуйте MP4/MOV до 10 секунд."))
    }
    video.addEventListener(eventName, onReady, { once: true })
    video.addEventListener("error", onError, { once: true })
    timer = window.setTimeout(() => {
      cleanup()
      reject(new Error("Видео читается слишком долго. Попробуйте более короткий ролик."))
    }, timeoutMs)
  })
}

async function captureVideoAnalysisFrames(file: File) {
  const objectUrl = URL.createObjectURL(file)
  const video = document.createElement("video")
  video.preload = "auto"
  video.muted = true
  video.playsInline = true
  video.src = objectUrl

  try {
    await waitForVideoEvent(video, "loadedmetadata")

    const duration = Number(video.duration)
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error("Не удалось определить длительность видео.")
    }
    if (duration > MAX_VIDEO_DURATION_SECONDS + 0.15) {
      throw new Error(
        `Видео должно быть не длиннее ${MAX_VIDEO_DURATION_SECONDS} секунд. Сейчас: ${duration.toFixed(1)} сек.`,
      )
    }

    if (video.readyState < 2) {
      await waitForVideoEvent(video, "loadeddata")
    }

    const sourceWidth = Math.max(1, video.videoWidth || 1)
    const sourceHeight = Math.max(1, video.videoHeight || 1)
    const scale = Math.min(1, VIDEO_ANALYSIS_LONG_EDGE / Math.max(sourceWidth, sourceHeight))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(2, Math.round(sourceWidth * scale))
    canvas.height = Math.max(2, Math.round(sourceHeight * scale))
    const context = canvas.getContext("2d", { alpha: false })
    if (!context) throw new Error("Браузер не смог подготовить кадры видео.")

    const frameCount = duration < 0.8 ? 4 : VIDEO_ANALYSIS_FRAME_COUNT
    const safeEnd = Math.max(0, duration - 0.03)
    const timestamps = Array.from(
      { length: frameCount },
      (_, index) => safeEnd * (index / (frameCount - 1)),
    )

    const frames: NonNullable<ChatAttachment["analysisFrames"]> = []
    for (let index = 0; index < timestamps.length; index += 1) {
      const timestamp = timestamps[index]
      if (timestamp > 0.015 || Math.abs(video.currentTime - timestamp) > 0.04) {
        const seeked = waitForVideoEvent(video, "seeked", 10_000)
        video.currentTime = Math.min(safeEnd, Math.max(0, timestamp))
        await seeked
      }

      context.drawImage(video, 0, 0, canvas.width, canvas.height)
      const dataUrl = canvas.toDataURL("image/jpeg", 0.72)
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] || "" : ""
      if (!base64) continue

      frames.push({
        name: `${file.name || "video"}-frame-${String(index + 1).padStart(2, "0")}.jpg`,
        mime: "image/jpeg",
        base64,
        timestampSeconds: Number(timestamp.toFixed(2)),
      })
    }

    if (frames.length < 2) {
      throw new Error("Не удалось извлечь достаточно кадров из видео.")
    }

    return {
      durationSeconds: Number(duration.toFixed(2)),
      frames,
    }
  } finally {
    video.pause()
    video.removeAttribute("src")
    video.load()
    URL.revokeObjectURL(objectUrl)
  }
}

async function fileToAttachment(file: File, preservePhoto = false): Promise<ChatAttachment> {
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
    const normalized = await prepareChatUploadImage(file, mime, preservePhoto)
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
    const { text, excerpted } = fitChatAttachmentText(await file.text())
    return {
      id: crypto.randomUUID(),
      name: file.name,
      mime,
      size: file.size,
      kind: CODE_UPLOAD_EXTENSIONS.has(ext) ? "code" : "file",
      text,
      textExcerpt: excerpted || undefined,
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


function attachmentFromSharedFile(file: any): ChatAttachment | null {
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


function detectGenerationStatusType(text: string): GenerationStatusType {
  const value = text.toLowerCase().trim()

  // COST GUARD:
  // Never auto-route normal chat to paid media generation.
  // Only explicit slash commands show media mode.
  if (value.startsWith("/image ") || value.startsWith("/photo ") || value.startsWith("/img ")) return "image"
  if (isExplicitImageGenerationRequest(text)) return "image"
  if (value.startsWith("/video ") || value.startsWith("/veo ")) return "video"
  if (value.startsWith("/file ") || value.startsWith("/document ")) return "file"
  if (value.startsWith("/codex ") || value.startsWith("/agent ")) return "codex"
  if (value.startsWith("/code ")) return "code"
  if (value.startsWith("/website ") || value.startsWith("/site ") || value.startsWith("/landing ")) return "website"

  return "text"
}

function attachmentPreviewSrc(item: ChatAttachment) {
  if (typeof item.url === "string" && /^(?:blob:|data:(?:image|video)\/|https?:\/\/|\/(?!\/))/i.test(item.url)) return item.url
  if (item.base64 && (item.kind === "image" || item.kind === "video")) {
    return `data:${item.mime || (item.kind === "image" ? "image/jpeg" : "video/mp4")};base64,${item.base64}`
  }
  return ""
}

function AttachmentPill({ item, onRemove }: { item: ChatAttachment; onRemove: () => void }) {
  const preview = attachmentPreviewSrc(item)
  if (item.kind === "image" || item.kind === "video") {
    return (
      <div className="malik-composer-attachment-preview group relative h-[76px] w-[76px] shrink-0 overflow-hidden rounded-[16px] border border-white/10 bg-black">
        {preview ? (item.kind === "image" ? (
          <img src={preview} alt={item.name || "Изображение"} className="h-full w-full object-cover" />
        ) : (
          <video src={preview} className="h-full w-full object-cover" muted playsInline preload="metadata" />
        )) : (
          <span className="grid h-full w-full place-items-center text-white/65" title={item.name}>
            {item.kind === "image" ? <ImageIcon className="h-6 w-6" /> : <Video className="h-6 w-6" />}
          </span>
        )}
        <button
          type="button"
          onClick={onRemove}
          className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full border border-white/15 bg-black/75 text-white shadow-lg backdrop-blur"
          aria-label="Убрать вложение"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    )
  }

  const Icon = item.kind === "audio" ? Volume2 : item.kind === "code" ? Code : item.kind === "url" ? LinkIcon : FileText
  return (
    <div className="group flex max-w-full items-center gap-2 rounded-xl border border-white/10 bg-white/[0.045] px-3 py-2 text-xs text-zinc-300">
      <Icon className="h-4 w-4 shrink-0 text-zinc-300" />
      <span className="truncate">{item.name || item.url}</span>
      <button type="button" onClick={onRemove} className="ml-1 rounded-md p-1 text-zinc-500 hover:bg-white/10 hover:text-white">
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

// Resolve short account-scoped browser media keys in the mounted card only.
// Revoke temporary object URLs when the card unmounts or changes reference.
function useStoredAttachmentUrl(reference?: string) {
  const [resolved, setResolved] = useState<{ key: string; url: string }>({ key: "", url: "" })
  useEffect(() => {
    if (!reference || !isStoredGeneratedImageUrl(reference)) return
    let active = true
    let objectUrl = ""
    void resolveGeneratedImageUrl(reference).then((url) => {
      if (!active) {
        if (url.startsWith("blob:")) URL.revokeObjectURL(url)
        return
      }
      objectUrl = url
      setResolved({ key: reference, url })
    }).catch(() => {
      if (active) setResolved({ key: reference, url: "" })
    })
    return () => {
      active = false
      if (objectUrl.startsWith("blob:")) URL.revokeObjectURL(objectUrl)
    }
  }, [reference])
  return isStoredGeneratedImageUrl(reference)
    ? (resolved.key === reference ? resolved.url : "")
    : reference || ""
}

function ScreenshotTutorialForAttachment({ item, answer, question }: { item: ChatAttachment; answer: string; question: string }) {
  const resolved = useStoredAttachmentUrl(item.url)
  const src = isStoredGeneratedImageUrl(item.url) ? resolved : attachmentPreviewSrc(item)
  const { marks } = readScreenshotTutorial(answer, question, item)
  if (!marks.length || !src || !/^(?:https:\/\/|\/(?!\/)|blob:|data:image\/(?:png|jpeg|webp);base64,)/iu.test(src)) return null
  const locale = /[әіңғүұқөһ]/iu.test(question) ? "kk" : /[а-яё]/iu.test(question) ? "ru" : "en"
  return <MalikScreenshotTutorial key={src} src={src} name={item.name} marks={marks} locale={locale} />
}

function UserAttachmentPreview({ item }: { item: ChatAttachment }) {
  const [previewFailed, setPreviewFailed] = useState(false)
  const resolvedSource = useStoredAttachmentUrl(item.url)
  const posterSrc = useStoredAttachmentUrl(item.posterUrl)
  const src = isStoredGeneratedImageUrl(item.url) ? resolvedSource : attachmentPreviewSrc(item)
  const isImage = item.kind === "image" || item.mime?.startsWith("image/")
  const isVideo = item.kind === "video" || item.mime?.startsWith("video/")
  useEffect(() => { setPreviewFailed(false) }, [src])
  const formatBytes = (bytes: number) => {
    if (!Number.isFinite(bytes) || bytes <= 0) return ""
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
    return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`
  }

  // Old missing URLs never convert a photo/video into a document pill.
  if (isImage) {
    return (
      <figure title={item.name} className="malik-user-attachment malik-user-attachment--image h-[152px] w-[152px] shrink-0 overflow-hidden rounded-[18px] border border-white/10 bg-black sm:h-[168px] sm:w-[168px]">
        {src && !previewFailed ? (
          <img src={src} alt={item.name || "Прикреплённое изображение"} className="block h-full w-full object-cover" loading="eager" onError={() => setPreviewFailed(true)} />
        ) : (
          <span className="grid h-full w-full place-items-center text-white/60" role="img" aria-label="Превью изображения недоступно"><ImageIcon className="h-7 w-7" /></span>
        )}
      </figure>
    )
  }

  if (isVideo) {
    return (
      <figure title={item.name} className="malik-user-attachment malik-user-attachment--video relative h-[152px] w-[152px] shrink-0 overflow-hidden rounded-[18px] border border-white/10 bg-black sm:h-[168px] sm:w-[168px]">
        {src && !previewFailed ? (
          <video src={src} poster={posterSrc || undefined} className="block h-full w-full bg-black object-cover" controls playsInline preload="metadata" onError={() => setPreviewFailed(true)} />
        ) : posterSrc ? (
          <>
            <img src={posterSrc} alt="Кадр прикреплённого видео" className="block h-full w-full object-cover" />
            <span className="pointer-events-none absolute inset-0 grid place-items-center text-white" aria-label="Превью видео"><span className="grid h-10 w-10 place-items-center rounded-full border border-white/50 bg-black/70"><Video className="h-5 w-5" /></span></span>
          </>
        ) : (
          <span className="grid h-full w-full place-items-center text-white/60" role="img" aria-label="Превью видео недоступно"><Video className="h-7 w-7" /></span>
        )}
      </figure>
    )
  }

  const Icon = item.kind === "audio" ? Volume2 : item.kind === "code" ? Code : FileText
  return (
    <div className="malik-user-attachment flex min-w-0 items-center gap-3 rounded-[16px] border border-white/10 bg-black/20 px-3 py-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/[0.08] text-zinc-300">
        <Icon className="h-4.5 w-4.5" />
      </span>
      <span className="min-w-0 flex-1">
        <strong className="block truncate text-xs font-medium text-zinc-100">{item.name || "Файл"}</strong>
        <small className="mt-0.5 block text-[10px] uppercase tracking-[0.08em] text-zinc-500">
          {(item.mime || item.kind).split("/").pop()} {formatBytes(item.size)}
        </small>
      </span>
    </div>
  )
}

function UserAttachmentGallery({ items }: { items: ChatAttachment[] }) {
  if (!items.length) return null
  return (
    <div className="mb-2.5 flex max-w-full flex-wrap gap-2" aria-label="Прикреплённые файлы">
      {items.map((item) => <UserAttachmentPreview key={item.id} item={item} />)}
    </div>
  )
}

// Shared with the media pipeline and unit-tested there: a finished file must be
// told apart from a job/status endpoint. See lib/media/media-url.ts.

function isProcessingStatus(status: InlineMediaGenerationStatus) {
  return status === "queued" || status === "thinking" || status === "generating" || status === "rendering"
}

function GeminiMediaGenerationCard({ media }: { media: InlineMediaGeneration }) {
  const isVideo = media.kind === "video"
  const [liveMedia, setLiveMedia] = useState(media)
  const [pollHint, setPollHint] = useState<string>("")
  // A finished file the player cannot open is not hidden behind a black box.
  const [playFailed, setPlayFailed] = useState(false)
  const [metadata, setMetadata] = useState<{ duration: number; width: number; height: number } | null>(null)
  const [linkCopied, setLinkCopied] = useState(false)
  const [posterFailed, setPosterFailed] = useState(false)
  useEffect(() => { setMetadata(null); setPlayFailed(false); setLinkCopied(false); setPosterFailed(false) }, [media.id, media.url, media.thumbnailUrl])

  useEffect(() => {
    setLiveMedia(media)
  }, [media])

  const statusUrl = liveMedia.statusUrl || (liveMedia.jobId ? `/api/generate/video/status?provider=aws-bedrock-nova-reel&jobId=${encodeURIComponent(liveMedia.jobId)}` : "")

  useEffect(() => {
    const hasFinalVideo = isRealVideoUrl(liveMedia.url || liveMedia.thumbnailUrl)
    const shouldPoll = isProcessingStatus(liveMedia.status) || (liveMedia.status === "ready" && !hasFinalVideo)
    if (!isVideo || !statusUrl || !shouldPoll) return

    let cancelled = false
    let tries = 0
    let timer: number | undefined

    const poll = async () => {
      try {
        tries += 1
        const response = await fetch(statusUrl, { cache: "no-store" })
        const payload = await response.json().catch(() => ({}))
        if (cancelled) return

        const result = readInlineVideoResult(payload)
        if (payload?.status === "ready" && result.url) {
          const nextUrl = result.url
          setLiveMedia((previous) => ({
            ...previous,
            status: "ready",
            progress: 100,
            url: nextUrl,
            thumbnailUrl: typeof payload.thumbnailUrl === "string" ? payload.thumbnailUrl : previous.thumbnailUrl,
            provider: payload.engine || previous.provider,
          }))
          return
        }

        if (result.error) {
          setLiveMedia((previous) => ({
            ...previous,
            status: "failed",
            progress: 100,
            error: result.error,
          }))
          return
        }

        const nextStatus = String(payload?.status || "").toLowerCase(); if (nextStatus === "queued" || nextStatus === "thinking" || nextStatus === "generating" || nextStatus === "rendering") { setLiveMedia((previous) => ({ ...previous, status: nextStatus as InlineMediaGenerationStatus, progress: undefined, indeterminate: true })) }; setPollHint("Видео ещё рендерится. Malik AI проверяет статус автоматически.")
      } catch {
        if (!cancelled) setPollHint("Статус видео проверяется. Провайдер может отвечать с задержкой.")
      }

      if (!cancelled && tries < 120) {
        timer = window.setTimeout(poll, 5000)
      }
    }

    timer = window.setTimeout(poll, 1800)
    return () => {
      cancelled = true
      if (timer) window.clearTimeout(timer)
    }
  }, [isVideo, liveMedia.status, liveMedia.url, liveMedia.thumbnailUrl, statusUrl])

  const url = liveMedia.url || liveMedia.thumbnailUrl || ""
  const realVideo = isVideo && liveMedia.status === "ready" && isRealVideoUrl(url)
  // A "ready" receipt without a playable file or any way to retrieve one
  // cannot advance. Do not leave the user watching an infinite job spinner.
  const missingVideo = isVideo && liveMedia.status === "ready" && !realVideo && !statusUrl
  const isFailed = liveMedia.status === "failed" || missingVideo
  const previewImage = Boolean(url) && !isVideo && (isDataSvgUrl(url) || isImageLikeUrl(url))

  // Photo generation has its own clean, no-glass experience. The moving photo
  // field stays alive until the browser has actually loaded the final image;
  // only then does the generated photo fade in and the animation disappear.
  if (!isVideo) {
    return (
      <ImageGenerationMotion
        prompt={liveMedia.prompt}
        resultUrl={previewImage ? url : undefined}
        fallbackUrl={isImageLikeUrl(liveMedia.fallbackUrl) ? liveMedia.fallbackUrl : undefined}
        // The card now follows the job's real lifecycle: a job that finished
        // without a file, or that never finishes at all, ends the animation
        // instead of looping the sketch forever.
        status={liveMedia.status}
        startedAt={liveMedia.createdAt}
        provider={liveMedia.provider}
        understood={liveMedia.understood}
        ephemeral={liveMedia.ephemeral}
        failed={isFailed}
        error={liveMedia.error}
        indeterminate={liveMedia.indeterminate}
      />
    )
  }


  const motion = liveMedia.provider === "Malik Motion"
  const waiting = liveMedia.status === "queued"
  const planning = liveMedia.status === "thinking"
  const generating = liveMedia.status === "generating"
  const pending = !realVideo && !isFailed
  const stopped = isFailed && /остановлено пользователем/i.test(liveMedia.error || "")
  const title = realVideo ? "Видео готово" : stopped ? "Генерация остановлена" : isFailed ? "Не удалось создать видео" : waiting ? "Ожидаю свободный рендер" : planning ? "Подготовка видео" : "Создание видео"
  const steps = ["Запрос принят", "Подготовка видео", "Рендер", "Готовый видеофайл"]
  const active = realVideo ? steps.length : waiting ? 0 : planning || generating ? 1 : 2
  const motionStages: Partial<Record<MotionStage, string>> = {
    queued: liveMedia.motionQueuePosition ? `Место в очереди на рендер — ${liveMedia.motionQueuePosition}` : "Ожидаю свободный рендер",
    planning: "Готовлю сценарий",
    scenes: "Собираю раскадровку",
    narrating: "Синтезирую дикторскую озвучку",
    executing: "Исполняю программу анимации",
    rendering: "Рендерю кадры",
    composing: "Свожу звук и субтитры",
    encoding: "Собираю MP4",
    verifying: "Проверяю видео и звук",
    repairing: "Исправляю сцены после проверки",
  }
  const montage = liveMedia.provider === "Malik Montage"
  const montageSteps = [["script", "Сценарий"], ["frames", "Кадры"], ["voice", "Голос"], ["montage", "Монтаж"], ["verify", "Проверка"]] as const
  const montageHeadings: Record<string, string> = {
    queued: "Ожидаю свободный рендер", script: "Пишу сценарий и монтажный лист", frames: "Готовлю кадры",
    voice: "Записываю голос", montage: "Монтирую сцены", verify: "Проверяю видео и звук",
  }
  const montageIndex = Math.max(0, montageSteps.findIndex(([id]) => id === liveMedia.montageStage))
  const heading = montage && pending ? montageHeadings[liveMedia.montageStage || "queued"] ?? title : motion && pending ? motionStages[liveMedia.motionStage ?? "queued"] ?? title : title
  const poster = !posterFailed && isImageLikeUrl(liveMedia.thumbnailUrl) ? liveMedia.thumbnailUrl : undefined
  const seconds = metadata && Number.isFinite(metadata.duration) ? Math.floor(metadata.duration) : null
  const duration = seconds === null ? "" : Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0")
  const shareVideo = async () => {
    try {
      const absolute = new URL(url, window.location.href).href
      if (navigator.share) {
        await navigator.share({ title: "Видео Malik AI", url: absolute })
      } else {
        await navigator.clipboard.writeText(absolute)
        setLinkCopied(true)
      }
    } catch { /* User may cancel sharing or deny clipboard permission. */ }
  }

  return (
    <section data-malik-video-motion="1" data-video-state={realVideo ? "ready" : isFailed ? "failed" : liveMedia.status}
      aria-label="Генерация видео" aria-busy={pending}
      className="malik-video-card w-full min-w-0 max-w-[720px] bg-black text-white">
      <div className="malik-video-card__heading mb-3 flex min-w-0 items-center gap-2.5 bg-black">
        <span className="malik-video-card__mark grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/15 bg-black">
          {realVideo ? <Check className="h-4 w-4" /> : isFailed ? <X className="h-4 w-4" /> : <Video className="h-4 w-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <p role="status" className="text-sm font-semibold leading-5">{heading}</p>
          <p className="truncate text-xs text-zinc-400">{liveMedia.provider || "Malik AI"}{motion && liveMedia.motionMode === "local" ? " · локальный сценарий" : ""}</p>
        </div>
      </div>

      {isFailed ? (
        <div role="alert" className="rounded-2xl border border-white/10 bg-[#111111] px-4 py-3 text-sm leading-6 text-zinc-300">
          {liveMedia.error || (missingVideo ? "Генератор завершил задачу, но не вернул ссылку на видео." : "Генератор не вернул видеофайл.")}
        </div>
      ) : realVideo ? (
        <>
          <div className="malik-video-card__player relative overflow-hidden rounded-2xl border border-white/10 bg-black">
            <video key={url} src={url} poster={poster} controls playsInline preload="metadata"
              onError={() => setPlayFailed(true)}
              onLoadedMetadata={(event) => {
                setPlayFailed(false)
                setMetadata({
                  duration: event.currentTarget.duration,
                  width: event.currentTarget.videoWidth,
                  height: event.currentTarget.videoHeight,
                })
              }}
              className="block max-h-[65dvh] min-h-[110px] w-full bg-black object-contain" />
            {!playFailed && <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-center gap-1.5 text-[11px] text-white">
              <span className="rounded-md bg-black/75 px-2 py-1">{/\.mp4(?:[?#]|$)/i.test(url) ? "MP4" : /\.webm(?:[?#]|$)/i.test(url) ? "WEBM" : "Видео"}</span>
              {metadata && metadata.width > 0 && metadata.height > 0 && <span className="rounded-md bg-black/75 px-2 py-1">{metadata.width}×{metadata.height}</span>}
              {motion && liveMedia.motionFormat?.fps ? <span className="rounded-md bg-black/75 px-2 py-1">{liveMedia.motionFormat.fps} FPS</span> : null}
              {duration && <span className="ml-auto rounded-md bg-black/75 px-2 py-1 tabular-nums">{duration}</span>}
            </div>}
          </div>
          {playFailed && <p role="alert" className="mt-2 text-sm text-zinc-400">Плеер не смог открыть файл. <a href={url} target="_blank" rel="noopener noreferrer" className="underline">Открыть видео отдельно</a>.</p>}
          <div className="malik-video-card__actions mt-3 flex flex-wrap items-center gap-2 bg-black">
            <a href={url} download={motion ? "malik-motion.mp4" : montage ? "malik-montage.mp4" : undefined} target="_blank" rel="noopener noreferrer" className="malik-video-card__download inline-flex min-h-10 items-center gap-2 rounded-xl bg-white px-3.5 text-xs font-semibold text-black">
              <Download className="h-4 w-4" /> Скачать
            </a>
            <button type="button" onClick={() => void shareVideo()} className="malik-video-card__share inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/15 bg-black px-3.5 text-xs font-medium text-zinc-100">
              {linkCopied ? <Check className="h-4 w-4" /> : <Share className="h-4 w-4" />} {linkCopied ? "Ссылка скопирована" : "Поделиться"}
            </button>
            {motion ? (["srt", "vtt", "ass"] as const).map(kind => {
              const href = liveMedia.motionCaptions?.[kind]
              return isMotionCaptionUrl(href, kind) ? (
                <a key={kind} href={href} download={"malik-motion." + kind} aria-label={"Скачать субтитры " + kind.toUpperCase()}
                  className="inline-flex min-h-10 items-center rounded-xl border border-white/15 px-3 text-xs text-zinc-100">{kind.toUpperCase()}</a>
              ) : null
            }) : null}
            {montage ? (["srt", "vtt"] as const).map(kind => {
              const href = liveMedia.montageCaptions?.[kind]
              return href ? (
                <a key={kind} href={href} download={"malik-montage." + kind} aria-label={"Скачать субтитры " + kind.toUpperCase()}
                  className="inline-flex min-h-10 items-center rounded-xl border border-white/15 px-3 text-xs text-zinc-100">{kind.toUpperCase()}</a>
              ) : null
            }) : null}
          </div>
          {montage ? (
            <div className="malik-montage-notes mt-2 space-y-1 text-xs leading-5 text-zinc-400">
              {(liveMedia.montageNotes || []).map(note => <p key={note}>{note}</p>)}
              <p>Можно править фразой: «сделай короче», «поменяй музыку», «убери субтитры», «третью сцену замени», «добавь мой логотип».</p>
            </div>
          ) : null}
        </>
      ) : montage ? (
        <div data-malik-montage-progress="1" className="overflow-hidden rounded-2xl border border-white/10 bg-black">
          {poster ? <img src={poster} alt="Кадр будущего ролика" onError={() => setPosterFailed(true)} className="block max-h-[36dvh] w-full object-contain" /> : null}
          <div className="space-y-3 p-3.5">
            <div role="progressbar" aria-label="Монтаж ролика" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(liveMedia.progress || 0)} className="h-1 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-white transition-[width] duration-500" style={{ width: `${Math.max(3, Math.min(100, liveMedia.progress || 0))}%` }} />
            </div>
            <ol className="flex items-start" aria-label="Этапы монтажа">
              {montageSteps.map(([id, label], index) => (
                <li key={id} className="relative flex min-w-0 flex-1 flex-col items-center gap-1.5 text-center">
                  {index > 0 && <div className={cn("absolute right-1/2 top-[11px] h-px w-full", index <= montageIndex ? "bg-zinc-400" : "bg-white/10")} />}
                  <span aria-current={index === montageIndex ? "step" : undefined} className={cn("relative z-10 grid h-6 w-6 place-items-center rounded-full border text-[10px] tabular-nums", index < montageIndex ? "border-white bg-white text-black" : index === montageIndex ? "border-white bg-black text-white" : "border-zinc-700 bg-black text-zinc-500")}>
                    {index < montageIndex ? <Check className="h-3 w-3" /> : index + 1}
                  </span>
                  <span className={cn("px-1 text-[10px] leading-4 sm:text-xs", index <= montageIndex ? "text-zinc-100" : "text-zinc-500")}>{label}</span>
                </li>
              ))}
            </ol>
            <p className="text-xs leading-5 text-zinc-400">{waiting ? "Ожидаю свободный слот рендера." : `Готово ${Math.round(liveMedia.progress || 0)}%. Ролик появится здесь, можно продолжать переписку.`}</p>
          </div>
        </div>
      ) : motion ? (
        poster ? (
          <img src={poster} alt="Кадр из анимации" onError={() => setPosterFailed(true)}
            className="block max-h-[36dvh] w-full rounded-2xl border border-white/10 bg-black object-contain" />
        ) : null
      ) : (
        <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#111111]">
          {poster ? (
            <img src={poster} alt="Кадр будущего видео" onError={() => setPosterFailed(true)} className="block aspect-video w-full object-cover" />
          ) : (
            <div className="malik-video-preview relative flex aspect-[2.5/1] min-h-[94px] items-center justify-center overflow-hidden border-b border-white/10 bg-[#0b0b0b]" aria-hidden="true">
              <div className="malik-video-orbit" />
              <div className="relative flex flex-col items-center gap-2 text-zinc-300">
                <Video className="h-6 w-6" />
                <span className="text-[10px] font-medium tracking-[0.14em]">MALIK MOTION</span>
              </div>
            </div>
          )}
          <div className="space-y-4 p-3.5 sm:p-4">
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{waiting ? "В очереди" : "Генерация видео…"}</span>
                <Loader2 className="malik-video-spinner h-4 w-4 shrink-0 text-zinc-300" aria-hidden="true" />
              </div>
              <div role="progressbar" aria-label="Видео создаётся, точный процент неизвестен" className="h-1 overflow-hidden rounded-full bg-white/10">
                <div className="malik-video-indeterminate h-full w-1/3 rounded-full bg-zinc-200" />
              </div>
            </div>
            <div className="flex items-start" aria-label="Этапы создания видео">
              {steps.map((step, index) => (
                <div key={step} className="relative flex min-w-0 flex-1 flex-col items-center gap-1.5 text-center">
                  {index > 0 && <div className={cn("absolute right-1/2 top-[11px] h-px w-full", index <= active ? "bg-zinc-500" : "bg-white/10")} />}
                  <span aria-current={index === active ? "step" : undefined} className={cn("relative z-10 grid h-6 w-6 place-items-center rounded-full border text-[10px] tabular-nums", index < active ? "border-zinc-200 bg-zinc-200 text-black" : index === active ? "border-zinc-300 bg-[#171717] text-white" : "border-zinc-700 bg-[#111111] text-zinc-500")}>
                    {index < active ? <Check className="h-3 w-3" /> : index + 1}
                  </span>
                  <span className={cn("px-1 text-[10px] leading-4 sm:text-xs", index <= active ? "text-zinc-200" : "text-zinc-500")}>{step}</span>
                </div>
              ))}
            </div>
            <div className="rounded-xl border border-white/10 bg-black/25 px-3 py-2.5 text-xs leading-5 text-zinc-400">
              {waiting ? "Ожидаю доступный слот рендера." : pollHint || "Генератор обрабатывает запрос. Результат появится здесь."}
            </div>
          </div>
        </div>
      )}
      <style jsx>{`
        .malik-video-orbit { position: absolute; width: 150px; height: 150px; border: 1px solid #303030; border-radius: 50%; border-top-color: #bcbcbc; border-right-color: #606060; animation: malik-video-spin 3s linear infinite; opacity: .65; }
        .malik-video-spinner { animation: malik-video-spin 1.3s linear infinite; }
        .malik-video-indeterminate { animation: malik-video-sweep 2s ease-in-out infinite; }
        @keyframes malik-video-spin { to { transform: rotate(360deg); } }
        @keyframes malik-video-sweep { 0% { transform: translateX(-105%); } 100% { transform: translateX(405%); } }
        @media (prefers-reduced-motion: reduce) { .malik-video-orbit, .malik-video-spinner, .malik-video-indeterminate { animation: none; } }
      `}</style>
    </section>
  )
}

function isWorldResearchPrompt(text: string) {
  const value = String(text || "").toLowerCase().trim()
  if (!value) return false

  if (/^(привет|салам|сәлем|hi|hello|hey|йо|ку|здарова|ассалаумағалейкум|assalamu|как дела|қалайсың)[\s.!?]*$/i.test(value)) return false
  if (value.length < 8) return false

  const explicitSearch =
    /(search|google|browse|web|source|sources|link|links|wikipedia|wiki|latest|current|today|now|news|deadline|event|hackathon|competition|official source|check online)/i.test(value) ||
    /(найди|поищи|загугли|гугл|интернет|открыт|источник|источники|ссылк|википед|свеж|актуальн|сейчас|сегодня|новост|дедлайн|мероприят|хакатон|конкурс|соревн|официальн|проверь онлайн|проверь в сети)/i.test(value)

  if (explicitSearch) return true

  const publicFact =
    /(president|ceo|minister|price|schedule|release date|version|law|rules|ranking|rating|weather|exchange rate|stock|crypto)/i.test(value) ||
    /(президент|министр|цена|расписание|релиз|версия|закон|правил|рейтинг|погода|курс валют|акция|крипто)/i.test(value)

  const yearSignal = /\b202[5-9]\b/.test(value)
  return publicFact || (yearSignal && /(who|what|when|where|кто|что|когда|где|какой|какая|какие|қашан|қайда)/i.test(value))
}

function sourceIconUrl(domain: string) {
  const cleanDomain = String(domain || "").replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0]
  return `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(`https://${cleanDomain}`)}&sz=64`
}

function SourceIcon({ source, className = "" }: { source: Pick<MalikWebSource, "domain" | "title">; className?: string }) {
  const [fallbackStep, setFallbackStep] = useState(0)
  const cleanDomain = (source.domain || "").replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0]
  const letter = (cleanDomain || source.title || "S").charAt(0).toUpperCase()
  const candidates = [
    sourceIconUrl(cleanDomain),
    cleanDomain ? `https://${cleanDomain}/favicon.ico` : "",
  ].filter(Boolean)
  return (
    <span className={cn("malik-source-icon", className)} aria-hidden="true">
      {fallbackStep >= candidates.length
        ? letter
        : <img src={candidates[fallbackStep]} alt="" onError={() => setFallbackStep((step) => step + 1)} />}
    </span>
  )
}

/** Live search results, separate from the existing thinking animation. */
function LiveThinkingSource({ source, index }: { source: { url: string; domain: string; title: string }; index: number }) {
  const ref = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    const node = ref.current
    if (!node?.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const motion = node.animate(
      [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "translateY(0)" }],
      { duration: 300, delay: Math.min(index, 4) * 65, easing: "cubic-bezier(.2,.75,.25,1)", fill: "backwards" },
    )
    return () => motion.cancel()
    // A stable domain key mounts a row once; later receipts must not replay it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return <a ref={ref} href={source.url} target="_blank" rel="noopener noreferrer" title={source.title}
    className="flex min-w-0 items-center gap-2.5 text-left text-[13px] text-neutral-400 no-underline hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2"
    style={{ width: "fit-content", maxWidth: "100%", minHeight: 26 }}>
    <SourceIcon source={source} />
    <span className="min-w-0 truncate">{source.domain}</span>
  </a>
}

function LiveThinkingSources({ trace, research }: { trace?: ExecutionTrace; research?: MalikMessageResearch }) {
  const sources = executionSources(trace || { version: 1, id: "live", startedAt: 0, state: "running", steps: [] }, research?.sources || [])
  const unique = new Map<string, { url: string; domain: string; title: string }>()
  for (const source of sources) {
    const domain = source.domain
    if (domain && !unique.has(domain)) unique.set(domain, { url: source.url, domain, title: source.title || domain })
  }
  const rows = [...unique.values()]
  const searching = research?.status === "searching" || research?.status === "reading" ||
    Boolean(trace?.steps.some(step => (step.kind === "search" || step.kind === "read") && step.state === "running"))
  if (!rows.length && !searching) return null
  return <div data-malik-live-thinking-sources="" aria-label="Источники текущего запроса"
    className="flex min-w-0 flex-col items-start gap-1 text-left"
    style={{ marginTop: -6, marginBottom: 14, maxWidth: "100%" }}>
    {rows.slice(0, 5).map((source, index) => <LiveThinkingSource key={source.domain} source={source} index={index} />)}
    {rows.length > 5 ? <span className="text-xs text-neutral-500">Ещё {rows.length - 5} сайтов</span> : null}
    {searching ? <span className="text-xs text-neutral-500" role="status">{rows.length ? "Поиск и анализ источников…" : "Ищу источники…"}</span> : null}
  </div>
}

function sourceDisplayName(source: MalikWebSource) {
  const domain = String(source.domain || "")
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    .toLowerCase()

  const known: Record<string, string> = {
    "wikipedia.org": "Wikipedia",
    "en.wikipedia.org": "Wikipedia",
    "britannica.com": "Britannica",
    "millercenter.org": "Miller Center",
    "whitehousehistory.org": "White House Historical Association",
    "ballotpedia.org": "Ballotpedia",
    "bing.com": "Bing",
    "www2.bing.com": "Bing",
    "rewards.bing.com": "Microsoft Rewards",
    "github.com": "GitHub",
    "google.com": "Google",
    "youtube.com": "YouTube",
  }
  if (known[domain]) return known[domain]

  const parts = domain.split(".").filter(Boolean)
  const root = parts.length > 1 ? parts[parts.length - 2] : parts[0] || "Источник"
  return root
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}

/** «chfdyb ...» typed on the wrong layout is read as the Russian it was meant to be. */
function readableQuestion(text: string) {
  return fixWrongKeyboardLayout(text)?.text || text
}

function cleanResearchDisplayText(value: string, research?: MalikMessageResearch) {
  const text = cleanChatViewText(value)
  if (!research?.sources.length || !text) return text

  const markers = [...text.matchAll(/(?:^|\n)(?:#{1,3}\s*)?(?:sources|источники)\s*:?\s*/gim)]
  const marker = markers.at(-1)
  if (!marker || marker.index == null) return text

  const appendix = text.slice(marker.index)
  const isTrailingAppendix = marker.index > text.length * 0.45 || /https?:\/\/|\[[^\]]+\]\(/i.test(appendix)
  return isTrailingAppendix ? text.slice(0, marker.index).trim() : text
}

function ActivityIcon({ step }: { step: MalikResearchStep }) {
  if (step.domain) return <SourceIcon source={{ domain: step.domain, title: step.title || step.domain }} />
  if (step.kind === "search" || step.kind === "source") return <Search className="h-[13px] w-[13px]" />
  if (step.kind === "reading") return <BookOpen className="h-[13px] w-[13px]" />
  if (step.kind === "done") return <Check className="h-[13px] w-[13px]" />
  return <Lightbulb className="h-[13px] w-[13px]" />
}

function VideoAnalysisPulse({ compact = false }: { compact?: boolean }) {
  const stages = [
    "Разбираю сцены",
    "Сопоставляю движение",
    "Проверяю камеру и свет",
    "Ищу детали и артефакты",
    "Сверяю вывод",
  ] as const
  const [stage, setStage] = useState(0)

  useEffect(() => {
    const timer = window.setInterval(() => setStage((value) => (value + 1) % stages.length), 1350)
    return () => window.clearInterval(timer)
  }, [stages.length])

  if (compact) {
    return (
      <div className="malik-video-analysis-pulse mt-4 flex items-center gap-3 rounded-[16px] border border-white/[0.09] bg-[#080808] px-3.5 py-3" aria-live="polite">
        <span className="relative grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[0.04]">
          <Video className="h-4 w-4 text-white" />
          <span className="absolute inset-[-3px] rounded-full border border-white/10 animate-ping" />
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block text-[12px] font-semibold text-white">Malik Vision</strong>
          <span className="block truncate text-[11px] text-zinc-500">{stages[stage]}…</span>
        </span>
        <span className="flex shrink-0 gap-1" aria-hidden="true">
          {stages.map((_, index) => (
            <i
              key={index}
              className={cn(
                "h-1.5 w-4 rounded-full transition-all duration-500",
                index < stage ? "bg-white/45" : index === stage ? "bg-white" : "bg-white/10",
              )}
            />
          ))}
        </span>
      </div>
    )
  }

  return (
    <section className="malik-video-analysis-pulse w-full max-w-[620px] overflow-hidden rounded-[20px] border border-white/[0.09] bg-[#080808] p-4" aria-live="polite" aria-label="Глубокий анализ видео">
      <div className="flex items-center gap-3">
        <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[0.04]">
          <Video className="h-5 w-5 text-white" />
          <span className="absolute inset-[-4px] rounded-full border border-white/10 animate-ping" />
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block text-[13px] font-semibold text-white">Malik Vision · глубокий анализ</strong>
          <span className="mt-0.5 block text-[11px] text-zinc-500">{stages[stage]}…</span>
        </span>
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-zinc-400" />
      </div>

      <div className="mt-4 grid grid-cols-5 gap-1.5" aria-hidden="true">
        {stages.map((label, index) => (
          <div key={label} className="min-w-0">
            <div className={cn(
              "h-1.5 overflow-hidden rounded-full bg-white/[0.07] transition-all duration-500",
              index === stage && "bg-white/[0.16]",
            )}>
              <span className={cn(
                "block h-full origin-left rounded-full bg-white transition-transform duration-700",
                index < stage ? "scale-x-100 opacity-45" : index === stage ? "scale-x-100 opacity-100 animate-pulse" : "scale-x-0 opacity-0",
              )} />
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex h-12 items-end gap-1 overflow-hidden rounded-[12px] border border-white/[0.06] bg-black px-2.5 py-2" aria-hidden="true">
        {Array.from({ length: 22 }).map((_, index) => {
          const active = index % stages.length === stage
          return (
            <span
              key={index}
              className={cn(
                "w-full rounded-full bg-white/[0.12] transition-all duration-500",
                active ? "h-8 bg-white/65 animate-pulse" : index % 3 === 0 ? "h-5" : index % 2 === 0 ? "h-3" : "h-4",
              )}
            />
          )
        })}
      </div>
    </section>
  )
}

function ThinkingBubble({
  generationType,
  query = "",
  research,
  videoAnalysis = false,
  liveStatus = "",
}: {
  generationType: GenerationStatusType
  query?: string
  research?: MalikMessageResearch
  videoAnalysis?: boolean
  /** Latest server status ("Думает…", "Пишет ответ…"); plain chat shows it without a timer. */
  liveStatus?: string
}) {
  const [elapsed, setElapsed] = useState(0)
  const isResearch = Boolean(research?.usedWeb || research?.steps.length || isWorldResearchPrompt(query))
  const steps = research?.steps || []
  const visibleSources = research?.sources.slice(0, 6) || []

  // Elapsed time is measured, not animated — the row at the end reports how long
  // the turn actually took. Only a web research timeline has that row; plain
  // chat never shows a timer. The bubble exists only while its answer streams,
  // so the interval dies with it the moment the first text arrives.
  useEffect(() => {
    if (!isResearch) return
    const startedAt = research?.startedAt || Date.now()
    const timer = window.setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [isResearch, query, research?.startedAt])

  const labelMap: Record<GenerationStatusType, string> = {
    text: "Думаю",
    image: "Готовлю визуал",
    video: "Собираю видео",
    file: "Читаю файлы",
    code: "Планирую код",
    website: "Собираю интерфейс",
    codex: "Планирую файлы",
  }

  if (!isResearch) {
    if (videoAnalysis) return <VideoAnalysisPulse />
    // Plain chat: a label and one live status line — no step list, no timer.
    // MalikSearchMotion reads data-malik-status to render its animated widget.
    return (
      <p className="malik-thinking-line" aria-live="polite" data-malik-status={liveStatus || undefined}>
        {labelMap[generationType] || labelMap.text}
        <span className="malik-thinking-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        {liveStatus ? <span className="malik-thinking-status">{liveStatus}</span> : null}
      </p>
    )
  }

  return (
    <div className="malik-activity" aria-live="polite">
      {visibleSources.length ? (
        <div className="malik-live-source-icons" aria-label={`Найдено источников: ${visibleSources.length}`}>
          {visibleSources.map((source) => <SourceIcon key={source.url} source={source} />)}
          <span>Проверяю открытые источники</span>
        </div>
      ) : null}
      {(steps.length ? steps : [{ id: "search-start", kind: "search", text: "Ищу по открытому вебу", at: Date.now() } as MalikResearchStep]).slice(-7).map((row, index, rows) => (
        <div key={row.id} className={cn("malik-activity-row", index === rows.length - 1 && "is-current")}>
          <span className="malik-activity-icon" aria-hidden="true">
            <ActivityIcon step={row} />
          </span>
          <span className="malik-activity-text">{row.text}</span>
          {index === rows.length - 1 && research?.status !== "done" ? (
            <span className="malik-thinking-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          ) : null}
        </div>
      ))}
      <div className="malik-activity-row is-meta">
        <span className="malik-activity-icon" aria-hidden="true">
          <Timer className="h-[13px] w-[13px]" />
        </span>
        <span className="malik-activity-text">Работа {elapsed}s</span>
      </div>
    </div>
  )
}

function SourceDrawer({ research, onClose }: { research: MalikMessageResearch; onClose: () => void }) {
  const visibleSteps = research.steps
    .filter((step, index, list) => list.findIndex((candidate) =>
      candidate.kind === step.kind && candidate.domain === step.domain && candidate.text === step.text
    ) === index)
    .slice(-12)

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    document.addEventListener("keydown", closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener("keydown", closeOnEscape)
    }
  }, [onClose])

  return createPortal(
    <div className="malik-sources-drawer-layer">
      <button type="button" aria-label="Закрыть источники" className="malik-sources-drawer-backdrop" onClick={onClose} />
      <aside className="malik-sources-drawer" role="dialog" aria-modal="true" aria-label="Источники">
        <header className="malik-sources-drawer__header">
          <div>
            <h2>Источники</h2>
            <p>{research.sources.length} найдено · {summarizeSourceAccess(research.sources).read} прочитано{research.tookMs ? ` · ${(research.tookMs / 1000).toFixed(1)}с` : ""}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Закрыть"><X className="h-5 w-5" /></button>
        </header>

        <div className="malik-sources-drawer__scroll">
          {visibleSteps.length ? (
            <section className="malik-sources-drawer__section" aria-label="Ход поиска">
              <h3>Ход поиска</h3>
              <div className="malik-sources-drawer__activity">
                {visibleSteps.map((step) => (
                  <div key={step.id} className="malik-sources-drawer__activity-row">
                    <span><ActivityIcon step={step} /></span>
                    <div>
                      <strong>{step.text}</strong>
                      {step.domain ? <small>{step.domain}</small> : null}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section className="malik-sources-drawer__section" aria-label="Найденные источники">
            <h3>Найденные источники</h3>
            <div className="malik-sources-drawer__links">
              {research.sources.map((source, index) => (
                <SourceEvidenceDetails key={source.url} source={source} index={index} icon={<SourceIcon source={source} />} />
              ))}
            </div>
          </section>
        </div>
      </aside>
    </div>,
    document.body,
  )
}

function SourceDeck({ research }: { research: MalikMessageResearch }) {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const sources = research.sources
  if (!sources.length) return null

  const distinctSources = sources.filter((source, index, list) =>
    list.findIndex((candidate) => candidate.domain === source.domain) === index
  )
  const uniqueIconSources = distinctSources.slice(0, 2)

  return (
    <section className="malik-source-inline" aria-label="Источники ответа">
      <button type="button" onClick={() => setDrawerOpen(true)} className="malik-source-pill malik-source-compact" aria-label={`Открыть ${sources.length} источников`} aria-haspopup="dialog" aria-expanded={drawerOpen}>
        <span className="malik-source-pill__icons" data-preserve-brand-color="true">
          {uniqueIconSources.map((source) => <SourceIcon key={source.url} source={source} />)}
        </span>
        <span className="malik-source-compact__label">Sources</span>
      </button>
      {drawerOpen ? <SourceDrawer research={research} onClose={() => setDrawerOpen(false)} /> : null}
    </section>
  )
}

type FactRecheck = {
  state: "loading" | "done" | "error"
  verdict?: "supported" | "missing"
  summary?: string
  sources?: MalikWebSource[]
}

function SourceChips({ items }: { items: MalikWebSource[] }) {
  if (!items.length) return null
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      {items.slice(0, 4).map((source, index) => (
        <a
          key={`${source.url}-${index}`}
          href={source.url}
          target="_blank"
          rel="noreferrer"
          className="rounded-md border border-white/10 px-1.5 py-px text-[10.5px] text-zinc-400 transition hover:border-white/25 hover:text-white"
        >
          {sourceDisplayName(source)}
        </a>
      ))}
    </span>
  )
}

/**
 * One checked figure, and the button that checks it properly.
 *
 * The first verdict can only say whether the figure was on the pages that
 * happened to be open. That is a weak "no": those pages were fetched for the
 * whole question, not for this number. So a figure that failed — or one that
 * was never checked at all, because the answer was written without a search —
 * carries a button that goes and looks for that number specifically. It either
 * clears the flag, which a warning-only feature could never do, or fails to
 * find it on pages fetched to find it, which is a much harder result.
 */
function FactClaimRow({
  claim,
  sources,
  repeatsSentence = false,
  recheck,
  onRecheck,
}: {
  claim: MalikFactClaim
  sources: MalikWebSource[]
  repeatsSentence?: boolean
  recheck?: FactRecheck
  onRecheck?: (claim: MalikFactClaim) => void
}) {
  const verdict = recheck?.state === "done" && recheck.verdict ? recheck.verdict : claim.verdict
  const supported = verdict === "supported"
  const unchecked = verdict === "unchecked"
  const chips = claim.sourceIndexes.map((index) => sources[index - 1]).filter(Boolean) as MalikWebSource[]
  const canRecheck = Boolean(onRecheck) && claim.kind === "figure" && (verdict === "missing" || verdict === "unchecked")

  return (
    <li className="flex gap-2.5 rounded-xl px-2 py-1.5">
      {/* No colour anywhere in this panel. What a figure needs is told by
          contrast instead: a solid white marker is a problem, a faint one is
          a confirmation, an outlined one has not been looked at. That reads
          the same on a grayscale screen, for a colour-blind reader, and in a
          printed screenshot. */}
      <span
        className={cn(
          "mt-[3px] grid h-[17px] w-[17px] shrink-0 place-items-center rounded-full text-[10px] font-bold leading-none",
          supported && "bg-white/10 text-zinc-400",
          unchecked && "border border-white/25 text-zinc-500",
          !supported && !unchecked && "bg-white text-black",
        )}
        aria-hidden="true"
      >
        {supported ? "✓" : unchecked ? "?" : "!"}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[12.5px] leading-5">
          <strong className={cn("font-semibold", supported || unchecked ? "text-zinc-300" : "text-white")}>{claim.value}</strong>
          {claim.sentence && !repeatsSentence ? <span className="text-zinc-500"> — {claim.sentence}</span> : null}
        </span>

        {/* Two figures out of one sentence say the same thing twice, so the
            second one shows only the number. */}
        {claim.note && !repeatsSentence && !recheck ? (
          <small className="mt-0.5 block text-[11px] leading-4 text-zinc-600">{claim.note}</small>
        ) : null}

        {recheck?.state === "done" && recheck.summary ? (
          <small className="mt-0.5 block text-[11px] leading-4 text-zinc-500">{recheck.summary}</small>
        ) : null}
        {recheck?.state === "error" ? (
          <small className="mt-0.5 block text-[11px] leading-4 text-zinc-600">{recheck.summary || "Проверка не прошла."}</small>
        ) : null}

        {recheck?.sources?.length ? <SourceChips items={recheck.sources} /> : chips.length ? <SourceChips items={chips} /> : null}

        {canRecheck ? (
          <button
            type="button"
            onClick={() => onRecheck?.(claim)}
            disabled={recheck?.state === "loading"}
            className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-white/30 hover:text-white disabled:cursor-wait disabled:text-zinc-500"
          >
            {recheck?.state === "loading" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Search className="h-3 w-3" />}
            {recheck?.state === "loading" ? "Ищу это число…" : "Проверить это число"}
          </button>
        ) : null}
      </span>
    </li>
  )
}

/**
 * The answer's own figures, checked against the pages it was written from.
 *
 * Two rules decide what this looks like. Anything that failed is visible
 * without a click, because a reader who has to open a panel to learn that a
 * number is unverified will not open it. And a clean answer says so in one
 * quiet line, because a badge that only ever appears when something is wrong
 * teaches people to skim past it when it is right.
 */
function FactAuditPanel({
  audit,
  sources,
  question = "",
  answer = "",
}: {
  audit: MalikFactAudit
  sources: MalikWebSource[]
  question?: string
  answer?: string
}) {
  const [open, setOpen] = useState(false)
  const [checks, setChecks] = useState<Record<string, FactRecheck>>({})
  const [liveAudit, setLiveAudit] = useState<MalikFactAudit | null>(null)
  const [liveSources, setLiveSources] = useState<MalikWebSource[] | null>(null)
  const [checkingAll, setCheckingAll] = useState(false)
  const [answerError, setAnswerError] = useState("")

  const shown = liveAudit || audit
  const shownSources = liveSources || sources
  const flagged = shown.status === "flagged"
  const unchecked = shown.status === "unchecked"

  const problems = shown.claims.filter((claim) => claim.verdict !== "supported")
  const confirmed = shown.claims.filter((claim) => claim.verdict === "supported")
  const rows = open ? [...problems, ...confirmed] : problems.slice(0, 2)
  const hidden = problems.length + confirmed.length - rows.length

  const resolved = shown.claims.filter((claim) => checks[claim.id]?.state === "done")
  const cleared = resolved.filter((claim) => checks[claim.id]?.verdict === "supported").length
  const recheckNote = resolved.length
    ? `Перепроверено отдельно: ${resolved.length} · подтвердилось ${cleared}`
    : ""

  const verify = async (payload: Record<string, string>) => {
    const response = await clientFetchWithTimeout("/api/ai/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question, ...payload }),
    }, 45_000)
    const data = await response.json().catch(() => null)
    if (!response.ok || !data?.ok) throw new Error(String(data?.error || "Проверка не прошла."))
    return data
  }

  const recheckClaim = async (claim: MalikFactClaim) => {
    setChecks((current) => ({ ...current, [claim.id]: { state: "loading" } }))
    try {
      const data = await verify({ claim: claim.value, sentence: claim.sentence || "" })
      setChecks((current) => ({
        ...current,
        [claim.id]: { state: "done", verdict: data.verdict, summary: data.summary, sources: (data.sources || []).slice(0, 3) },
      }))
    } catch (error) {
      setChecks((current) => ({
        ...current,
        [claim.id]: { state: "error", summary: error instanceof Error ? error.message : "Проверка не прошла." },
      }))
    }
  }

  const checkWholeAnswer = async () => {
    setCheckingAll(true)
    setAnswerError("")
    try {
      const data = await verify({ answer })
      if (data.audit) {
        setLiveAudit(data.audit as MalikFactAudit)
        setLiveSources((data.sources || []) as MalikWebSource[])
        setOpen(true)
      } else {
        setAnswerError("В открытых источниках не нашлось страниц по этому вопросу.")
      }
    } catch (error) {
      setAnswerError(error instanceof Error ? error.message : "Проверка не прошла.")
    } finally {
      setCheckingAll(false)
    }
  }

  return (
    <section
      data-malik-fact-audit={shown.status}
      data-preserve-brand-color="true"
      className={cn(
        // Pure black, like the page behind it. #0b0b0c was a grey card laid on
        // a black screen; the border alone says where the panel starts.
        "malik-fact-audit mt-3 w-full max-w-[680px] overflow-hidden rounded-2xl border bg-black text-left",
        flagged ? "border-white/25" : "border-white/10",
      )}
      aria-label="Проверка фактов по источникам"
    >
      <div className="flex items-center gap-2.5 px-3.5 py-2.5">
        <span
          className={cn(
            "grid h-6 w-6 shrink-0 place-items-center rounded-lg",
            flagged ? "bg-white text-black" : unchecked ? "border border-white/20 text-zinc-400" : "bg-white/10 text-zinc-300",
          )}
          aria-hidden="true"
        >
          {flagged ? <TriangleAlert className="h-3.5 w-3.5" /> : unchecked ? <Search className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
        </span>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="-my-2 min-w-0 flex-1 py-2 text-left"
        >
          <strong className={cn("block text-[12.5px] font-semibold", flagged ? "text-white" : "text-zinc-300")}>
            {shown.ledger ? "Реестр проверок утверждений" : flagged ? "Проверка фактов: есть что перепроверить" : unchecked ? "Факты не проверены" : "Проверка фактов пройдена"}
          </strong>
          {/* The count is the whole message, so on a phone it wraps rather
              than getting cut off mid-word. */}
          <small className="mt-px block text-[11px] leading-4 text-zinc-500">{answerError || shown.summary}</small>
          {/* The header keeps the verdict the server reached; what the reader
              found by re-checking is reported next to it rather than quietly
              rewritten into it. */}
          {recheckNote ? <small className="mt-px block text-[11px] leading-4 text-zinc-600">{recheckNote}</small> : null}
        </button>

        {/* An answer written without a search has never been compared with
            anything. Saying that is honest but useless on its own, so the way
            to fix it sits right next to the sentence that reports it. */}
        {unchecked && answer && (!shown.ledger || shown.ledger.claims.some(claim => claim.origin === "external-fact")) ? (
          <button
            type="button"
            onClick={checkWholeAnswer}
            disabled={checkingAll}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:border-white/35 hover:text-white disabled:cursor-wait disabled:text-zinc-500"
          >
            {checkingAll ? <Loader2 className="h-3 w-3 animate-spin" /> : <ShieldCheck className="h-3 w-3" />}
            {checkingAll ? "Проверяю…" : "Проверить"}
          </button>
        ) : null}

        <button type="button" onClick={() => setOpen((value) => !value)} aria-label={open ? "Свернуть" : "Развернуть"} className="shrink-0">
          <ChevronRight className={cn("h-4 w-4 text-zinc-600 transition-transform", open && "rotate-90")} />
        </button>
      </div>

      {open && shown.ledger ? <ClaimLedgerPanel ledger={shown.ledger} /> : null}
      {rows.length ? (
        <ul className="border-t border-white/[0.06] px-2 py-2">
          {rows.map((claim, index) => (
            <FactClaimRow
              key={claim.id}
              claim={claim}
              sources={shownSources}
              repeatsSentence={index > 0 && Boolean(claim.sentence) && rows[index - 1].sentence === claim.sentence}
              recheck={checks[claim.id]}
              onRecheck={question ? recheckClaim : undefined}
            />
          ))}
          {!open && hidden > 0 ? (
            <li>
              <button
                type="button"
                onClick={() => setOpen(true)}
                className="w-full rounded-lg px-2 pb-0.5 pt-1 text-left text-[11px] text-zinc-500 transition hover:text-zinc-300"
              >
                Показать ещё {hidden} — и подтверждённые факты
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  )
}

function MalikActionPlanCard({ plan, onOpenTarget }: { plan: MalikActionPlan; onOpenTarget?: (target: MalikActionTarget) => void }) {
  const [expanded, setExpanded] = useState(plan.status === "running")
  const completed = plan.steps.filter((step) => step.status === "done").length
  const statusLabel = plan.status === "running"
    ? "Выполняется"
    : plan.status === "awaiting-confirmation"
      ? "Ждёт подтверждения"
      : plan.status === "failed"
        ? "Остановлено"
        : plan.status === "completed"
          ? "Завершено"
          : "Готово к продолжению"

  return (
    <section className="mb-4 w-full max-w-[680px] overflow-hidden rounded-2xl border border-white/10 bg-[#090909] text-left shadow-[0_20px_70px_rgba(0,0,0,.28)]" aria-label="План Malik Action OS">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-white/[0.035]"
        aria-expanded={expanded}
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-white text-black">
          {plan.status === "running" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-[13px] font-semibold text-white">{plan.title}</strong>
          <small className="block truncate text-[11px] text-zinc-500">{completed}/{plan.steps.length} выполнено · {statusLabel}</small>
        </span>
        <ChevronRight className={cn("h-4 w-4 shrink-0 text-zinc-600 transition-transform", expanded && "rotate-90")} />
      </button>

      {expanded ? (
        <div className="border-t border-white/[0.07] px-4 py-3">
          <div className="space-y-1.5">
            {plan.steps.map((step, index) => (
              <div key={step.id} className="group flex min-h-10 items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-white/[0.025]">
                <span className={cn(
                  "grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[10px] font-semibold",
                  step.status === "done" && "border-white bg-white text-black",
                  step.status === "running" && "border-white/30 bg-white/[0.08] text-white",
                  step.status === "ready" && "border-white/20 bg-transparent text-zinc-300",
                  step.status === "blocked" && "border-red-400/25 bg-red-400/[0.06] text-red-300",
                  step.status === "queued" && "border-white/10 bg-transparent text-zinc-600",
                )}>
                  {step.status === "done" ? <Check className="h-3.5 w-3.5" /> : step.status === "running" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <strong className="block text-xs font-medium text-zinc-200">{step.title}</strong>
                  <small className="line-clamp-1 block text-[10px] leading-4 text-zinc-600">{step.detail}</small>
                </span>
                {step.target && step.status === "ready" ? (
                  <button
                    type="button"
                    onClick={() => onOpenTarget?.(step.target!)}
                    className="shrink-0 rounded-lg border border-white/10 px-2.5 py-1.5 text-[10px] font-semibold text-zinc-300 transition hover:bg-white hover:text-black"
                  >
                    Открыть
                  </button>
                ) : null}
              </div>
            ))}
          </div>

          {plan.receipt ? (
            <div className="mt-3 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5">
              <div className="flex items-center justify-between gap-3 text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                <span>Action receipt</span>
                <span>Внешних действий: {plan.receipt.externalActionsPerformed}</span>
              </div>
              <p className="mt-1.5 text-[11px] leading-4 text-zinc-400">{plan.receipt.note}</p>
            </div>
          ) : plan.requiresConfirmation ? (
            <p className="mt-3 text-[11px] leading-4 text-zinc-500">Платные и внешние действия не запускаются без вашего подтверждения.</p>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

function InlineGeneratedPreview({ code }: { code: string }) {
  const [revision, setRevision] = useState(0)
  const previewable = /<!doctype html|<html[\s>]|<(?:main|section|div|body)[\s>]|export\s+default\s+(?:function|class)|\breturn\s*\(\s*</i.test(code)
  const srcDoc = useMemo(() => previewable ? buildCanvasSrcDoc(code) : "", [code, previewable])
  if (!srcDoc) return null
  const openTab = () => {
    const url = createCanvasBlobUrl(srcDoc)
    window.open(url, "_blank", "noopener,noreferrer")
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
  return (
    <section className="mt-5 w-full min-w-0 overflow-hidden rounded-2xl border border-white/15 bg-black" aria-label="Автоматический предпросмотр проекта">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3 py-2.5 text-xs text-white/80 sm:px-4">
        <span className="font-semibold">Готовый проект · Live Preview</span>
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => setRevision((value) => value + 1)} aria-label="Обновить предпросмотр" className="text-white/70 hover:text-white">Обновить</button>
          <button type="button" onClick={openTab} className="text-white/70 hover:text-white">Открыть ↗</button>
        </div>
      </div>
      <iframe key={revision} title="Результат Malik AI" srcDoc={srcDoc} sandbox="allow-scripts allow-forms" loading="eager" className="block h-[430px] w-full border-0 bg-white sm:h-[520px]" />
    </section>
  )
}

/**
 * A sent message as the person wrote it. One that went to a connection
 * («/plugin github …») shows the connection as a small label, not the
 * command; copying and editing still use the full text.
 */
function UserMessageText({ text }: { text: string }) {
  const command = splitPluginCommand(text)
  if (!command) return <>{text}</>
  const name = getMalikPlugin(command.plugin)?.name || command.plugin
  return <><span className="mct-sent-chip" data-preserve-brand-color="true">{name}</span>{command.rest}</>
}

/** Overflow actions stay outside the clipped chat column and fit mobile screens. */
function AnswerMoreMenu({ text, onRegenerate, onOpenSheet, index, total, onChange }: {
  text: string
  onRegenerate?: () => void
  onOpenSheet?: () => void
  index: number
  total: number
  onChange: (index: number) => void
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<React.CSSProperties | null>(null)
  const close = useCallback((restoreFocus = false) => {
    setPosition(null)
    if (restoreFocus) trigger.current?.focus()
  }, [])
  useEffect(() => {
    if (!position) return
    panel.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus()
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !trigger.current?.contains(event.target)) close()
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); close(true) }
    }
    const scroll = (event: Event) => {
      if (!(event.target instanceof Node) || !panel.current?.contains(event.target)) close()
    }
    const resize = () => close()
    document.addEventListener("pointerdown", outside)
    document.addEventListener("keydown", key)
    window.addEventListener("scroll", scroll, true)
    window.addEventListener("resize", resize)
    return () => {
      document.removeEventListener("pointerdown", outside)
      document.removeEventListener("keydown", key)
      window.removeEventListener("scroll", scroll, true)
      window.removeEventListener("resize", resize)
    }
  }, [position, close])
  const toggle = () => {
    if (position) { close(true); return }
    const rect = trigger.current?.getBoundingClientRect()
    if (!rect) return
    const width = Math.min(224, window.innerWidth - 16)
    const below = window.innerHeight - rect.bottom - 14
    const above = rect.top - 14
    const upward = below < 210 && above > below
    setPosition({
      width, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      maxHeight: Math.max(48, upward ? above : below),
      ...(upward ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
    })
  }
  const act = (action: () => void) => { close(true); action() }
  return <>
    <button ref={trigger} type="button" className="malik-answer-more-trigger" title="Ещё" aria-label="Другие действия с ответом" aria-expanded={Boolean(position)} onClick={toggle}>
      <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
    </button>
    {position ? createPortal(
      <div ref={panel} className="malik-answer-more-popover" role="group" aria-label="Другие действия с ответом" style={position}>
        {onRegenerate ? <button type="button" onClick={() => act(onRegenerate)}><RefreshCw size={16} aria-hidden="true" />Перегенерировать</button> : null}
        {text ? <button type="button" onClick={() => act(() => downloadChatFile("malik-ai-answer.md", text.trim() + "\n", "text/markdown;charset=utf-8"))}><Download size={16} aria-hidden="true" />Скачать ответ</button> : null}
        {onOpenSheet ? <button type="button" onClick={() => act(onOpenSheet)}><FileText size={16} aria-hidden="true" />Открыть лист / PDF</button> : null}
        {total > 1 ? <div className="malik-answer-more-versions"><span>Версии ответа</span><VersionPager index={index} total={total} onChange={next => { close(true); onChange(next) }} /></div> : null}
      </div>, document.body
    ) : null}
  </>
}

function MessageBubble({
  message,
  workspaceMode = "chat",
  onCopy,
  copied,
  generationType = "text",
  thinkingQuery = "",
  onRegenerate,
  onShare,
  onFeedback,
  feedback,
  onImageConfirmation,
  imageCredits,
  onOpenActionTarget,
  videoAnalysis = false,
  question = "",
  previousQuestion = "",
  previousAnswer = "",
  questionHasAttachment = false,
  questionAttachments,
  onEditPrompt,
  onFollowUp,
  showFollowUps = false,
  onOpenSheet,
  isLatest = false,
  freshTurn = false,
}: {
  message: Message
  workspaceMode?: WorkspaceMode
  onCopy: (id: string, text: string) => void
  /** Open this answer on its own page (the answer sheet). */
  onOpenSheet?: (id: string, version?: ChatAnswerVersion) => void
  copied: boolean
  /** The user turn this answer replies to — what a re-check searches for. */
  question?: string
  previousQuestion?: string
  previousAnswer?: string
  questionHasAttachment?: boolean
  questionAttachments?: ChatAttachment[]
  generationType?: GenerationStatusType

  thinkingQuery?: string
  onRegenerate?: (id: string) => void
  onShare?: (text: string) => void
  onFeedback?: (id: string, value: "up" | "down") => void
  /** Puts a message back in the composer to edit and send again. */
  onEditPrompt?: (id: string, text: string) => void
  /** Sends a follow-up ("Подробнее", "Короче" …). */
  onFollowUp?: (text: string, options?: FollowUpSendOptions) => void
  /** Only under the newest finished answer. */
  showFollowUps?: boolean
  feedback?: "up" | "down" | null
  onImageConfirmation?: (messageId: string, prompt: string, action: "confirm" | "cancel" | "generate", imageSize?: ImageResolution) => void
  imageCredits?: ImageCreditSnapshot | null
  onOpenActionTarget?: (target: MalikActionTarget) => void
  videoAnalysis?: boolean
  /** The newest row of the thread — the only one that may still be live. */
  isLatest?: boolean
  /** Part of the turn that was just sent (entry animation). */
  freshTurn?: boolean
}) {
  const isUser = message.role === "user"
  // Only the newest answer can be in progress. An older row that still says
  // isStreaming is a leftover placeholder (an interrupted or duplicated turn);
  // it must never keep a thinking indicator or a timer alive above the thread.
  const streaming = Boolean(message.isStreaming) && isLatest
  const isThinking = Boolean(streaming && !message.content && !message.generatedMedia)
  // Regenerated answers: the newest is shown; earlier ones can be paged back to.
  const versionTotal = !isUser && !streaming && message.versions?.length ? message.versions.length + 1 : 1
  const revision = message.timestamp.getTime()
  const [cursor, setCursor] = useState<{ index: number; revision: number } | null>(null)
  const shownVersion = cursor?.revision === revision ? Math.min(cursor.index, versionTotal - 1) : versionTotal - 1
  const olderVersion = versionTotal > 1 && shownVersion < versionTotal - 1 ? message.versions![shownVersion] : null
  const videoMedia = message.generatedMedia?.kind === "video" ? message.generatedMedia : undefined
  const videoHasFile = isRealVideoUrl(videoMedia?.url || videoMedia?.thumbnailUrl)
  const videoFailed = videoMedia?.status === "failed" || (videoMedia?.status === "ready" &&
    !videoHasFile && !videoMedia.statusUrl && !videoMedia.jobId)
  const videoWaiting = videoMedia && !videoHasFile && !videoFailed && videoMedia.status !== "ready"
  const terminalMismatch = message.execution?.state === "completed" && (videoFailed || videoWaiting)
  const correctedState = videoFailed ? "failed" as const : "running" as const
  const visibleExecution = terminalMismatch && message.execution ? {
    ...message.execution, state: correctedState,
    steps: message.execution.steps.map(step => step.tool === "video.generate" && step.state === "completed"
      ? { ...step, state: correctedState, output: undefined, error: videoFailed ? videoMedia?.error || "Генератор не вернул видеофайл." : undefined }
      : step),
  } : message.execution
  const visibleResearch = olderVersion ? olderVersion.research : message.research
  const visibleMetrics = olderVersion ? olderVersion.responseMetrics : message.responseMetrics
  const visibleModelId = olderVersion ? olderVersion.modelId : message.modelId
  const rawAnswer = olderVersion?.content ?? message.content
  const isTextAnswer = !isUser && !message.generatedMedia && !message.imageConfirmation && !message.superflow
  const compactTurn = isTextAnswer && workspaceMode === "chat" && !videoAnalysis
  const notice = !streaming && isTextAnswer ? chatAnswerNotice(rawAnswer) : null
  const answerText = notice ? stripIncompleteNote(rawAnswer) : rawAnswer
  const tutorialQuestion = isScreenshotTutorial(question)
  const originalScreenshot = screenshotSource(question, questionAttachments)
  const displayContent = isUser ? answerText : cleanResearchDisplayText(
    answerText.includes("malik-screenshot") ? splitScreenshotTutorial(answerText).text : answerText, visibleResearch)
  const responseModel = !isUser && visibleModelId ? getMalikModel(visibleModelId) : null
  // The answer actions read the settled text and keep UI notices separate.
  const actionContent = useMemo(() => !isUser && !streaming
    ? stripAnswerPhotoHints(oilReportBlocksToText(answerQuizzesToText(answerCardsToText(displayContent, { sources: visibleResearch?.sources, userText: question || undefined }))))
    : "", [displayContent, isUser, question, streaming, visibleResearch?.sources])
  const hasActionContent = Boolean(actionContent.trim())
  // A site, game or app being built: its steps instead of code on screen,
  // then the result card and the Live Preview beside the chat.
  const [builtLive] = useState(streaming)
  const buildKind = !isUser && !olderVersion && !message.generatedMedia && !message.imageConfirmation && !message.superflow
    ? chatBuildKind(question) || chatBuildKindFromTrace(message.execution) || (!streaming ? chatBuildKindFromContent(displayContent) : null)
    : null
  const buildFiles = useMemo(() => buildKind && !streaming ? chatBuildFiles(displayContent) : [], [buildKind, streaming, displayContent])
  const buildPrimary = chatBuildPrimary(buildFiles)
  const buildLive = Boolean(buildKind) && streaming && !chatBuildIsProse(displayContent)
  const buildDone = Boolean(buildKind && buildPrimary) && !streaming && !["failed", "interrupted", "cancelled"].includes(message.execution?.state || "")
  if (!isUser && message.isStreaming && !streaming && !displayContent && !message.generatedMedia && !message.imageConfirmation) {
    return null
  }
  const writingLive = !isUser && streaming && Boolean(displayContent) && !message.generatedMedia && !message.imageConfirmation
  const answerState = isTextAnswer
    ? (streaming ? writingLive ? "streaming" : "waiting" : notice?.kind ?? message.execution?.state ?? "completed")
    : undefined
  return (
    <div
      data-malik-message={message.role}
      data-malik-text-turn={isTextAnswer ? "" : undefined}
      data-malik-compact-answer={compactTurn ? "1" : undefined}
      data-malik-response-state={answerState}
      data-malik-stopped={notice?.kind === "stopped" ? "1" : undefined}
      className={cn(
        "malik-message-row flex w-full gap-3 sm:gap-4",
        isUser ? "malik-message-row-user justify-end" : "malik-message-row-assistant justify-start",
        freshTurn && "malik-live-enter",
        writingLive && "malik-live-writing",
      )}
    >
      {/* Keep the text column aligned across waiting, streaming and completion. */}
      {!isUser && streaming && !compactTurn && (
        <div className="malik-ai-avatar is-working flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/10 bg-black">
          <svg viewBox="0 0 44 44" className="h-full w-full" aria-hidden="true"><rect width="44" height="44" rx="12" fill="white" /><path d="M9 29 L22 15 L22 29 Z" fill="#03040a" /><path d="M24 15 H38 L24 29 Z" fill="#03040a" /></svg>
        </div>
      )}
      <div className={cn("malik-message-stack min-w-0 overflow-hidden", isUser ? "order-first max-w-[92%] sm:max-w-[80%]" : "w-full")}>
        <div className={cn(
          "malik-message-card break-words text-[15px] leading-7 sm:text-[15.5px]",
          message.generatedMedia || message.imageConfirmation || isThinking
            ? "bg-transparent p-0"
            : isUser
              ? "malik-message-card-user whitespace-pre-wrap rounded-2xl border border-white/10 bg-white/[0.07] px-4 py-3 text-white sm:px-5 sm:py-4"
              // No whitespace-pre-wrap on the assistant side any more: its reply
              // is rendered as structured blocks, and pre-wrap would add the
              // source newlines on top of the spacing those blocks already have.
              : "malik-message-card-assistant text-[#e9e3d6]",
        )}>
          {responseModel && !compactTurn && !message.generatedMedia && !message.imageConfirmation ? (
            <div className="malik-response-model" aria-label={`Ответ модели ${responseModel.label}`}>
              <span className="malik-response-model__mark" aria-hidden="true">
                <svg viewBox="0 0 44 44"><path d="M9 29 L22 15 L22 29 Z" fill="currentColor" /><path d="M24 15 H38 L24 29 Z" fill="currentColor" /></svg>
              </span>
              <span>{responseModel.label}</span>
            </div>
          ) : null}
          {!isUser && message.actionPlan ? <MalikActionPlanCard plan={message.actionPlan} onOpenTarget={onOpenActionTarget} /> : null}
          {compactTurn && streaming && !displayContent && !buildLive ? <><MalikLiveActivity /><LiveThinkingSources key={message.id} trace={visibleExecution} research={visibleResearch} /></> : null}
          {!isUser && !compactTurn && !buildLive && !buildDone ? <ChatExecution key={`${message.id}:${shownVersion}`} trace={olderVersion ? undefined : visibleExecution} legacyThought={olderVersion ? undefined : message.thought} live={streaming} sources={olderVersion ? [] : message.research?.sources} compact={compactTurn} workMode={workspaceMode === "work"} writing={Boolean(displayContent)} browserTask={olderVersion ? "" : question} latest={isLatest} stages={!olderVersion && !message.generatedMedia && !message.imageConfirmation && !message.superflow && !videoAnalysis} /> : null}
          {isUser && message.attachments?.length ? <UserAttachmentGallery items={message.attachments} /> : null}
          {!isUser && message.superflow ? (
            <SuperflowBlock messageId={message.id} reference={message.superflow} />
          ) : message.generatedMedia ? (
            <GeminiMediaGenerationCard media={message.generatedMedia} />
          ) : message.imageConfirmation ? (
            <section className="malik-image-credit-confirmation w-full max-w-[560px] rounded-[1.4rem] border border-white/20 bg-black p-4 shadow-[0_18px_60px_rgba(0,0,0,.72)] sm:p-5" aria-label="Подтверждение генерации изображения">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-black"><ImageIcon className="h-5 w-5" /></span>
                <div className="min-w-0">
                  <h3 className="font-semibold text-white">Создать изображение?</h3>
                  <p className="mt-1 line-clamp-3 text-sm leading-5 text-white/70">{message.imageConfirmation.prompt}</p>
                </div>
              </div>
              {message.imageConfirmation.status === "pending" ? (
                <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto]">
                  <button
                    type="button"
                    onClick={() => onImageConfirmation?.(message.id, message.imageConfirmation!.prompt, "confirm")}
                    className="min-h-11 rounded-xl bg-white px-4 text-sm font-semibold text-black transition hover:bg-zinc-200"
                  >
                    Да, создать изображение
                  </button>
                  <button
                    type="button"
                    onClick={() => onImageConfirmation?.(message.id, message.imageConfirmation!.prompt, "cancel")}
                    className="min-h-11 rounded-xl border border-white/10 px-5 text-sm font-medium text-zinc-300 transition hover:bg-white/[0.06] hover:text-white"
                  >
                    Отмена
                  </button>
                </div>
              ) : message.imageConfirmation.status === "confirmed" ? (
                <div className="mt-4">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <span className="text-xs font-semibold uppercase tracking-[0.12em] text-white/65">Качество</span>
                    <span className="text-xs font-semibold text-white">
                      Фото-кредиты: {imageCredits ? formatImageCreditBalance(imageCredits.remaining) : "…"}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(["1K", "2K", "4K"] as const).map((size) => {
                      const cost = imageCredits?.costs?.[size] ?? (size === "1K" ? 1 : size === "2K" ? 2 : 5)
                      const blockedByCredits = imageCredits ? imageCredits.remaining < cost : false
                      const blocked4k = size === "4K" && imageCredits ? imageCredits.remaining4k <= 0 : false
                      const disabled = blockedByCredits || blocked4k
                      return (
                        <button
                          key={size}
                          type="button"
                          disabled={disabled}
                          onClick={() => onImageConfirmation?.(message.id, message.imageConfirmation!.prompt, "generate", size)}
                          className={cn(
                            "min-h-12 rounded-xl border px-3 text-sm font-semibold transition",
                            disabled
                              ? "cursor-not-allowed border-white/10 bg-black text-white/30"
                              : "border-white/20 bg-[#090909] text-white hover:border-white/40 hover:bg-[#111111]",
                          )}
                          title={blocked4k ? "Лимит 4K на сегодня исчерпан" : blockedByCredits ? "Недостаточно фото-кредитов" : undefined}
                        >
                          <span className="block">{size}</span>
                          <span className="mt-0.5 block text-[10px] font-semibold text-white/65">{formatImageCreditCount(cost)}</span>
                        </button>
                      )
                    })}
                  </div>
                  {imageCredits ? (
                    <p className="mt-2 text-[11px] font-medium text-white/55">
                      Доступно {formatImageCreditBalance(imageCredits.remaining)} из {formatImageCreditBalance(imageCredits.daily)} · 4K: {imageCredits.remaining4k > 1_000_000 ? "∞" : imageCredits.remaining4k} осталось
                    </p>
                  ) : null}
                </div>
              ) : message.imageConfirmation.status === "generating" ? (
                <p className="mt-4 text-sm font-medium text-zinc-400">
                  Запускаю {message.imageConfirmation.imageSize || "выбранное"} качество…
                </p>
              ) : (
                <p className="mt-4 text-sm font-medium text-zinc-400">Генерация отменена.</p>
              )}
            </section>
          ) : buildLive && buildKind ? (
            <ChatBuildSteps kind={buildKind} question={question} trace={message.execution} live content={displayContent} />
          ) : displayContent
            ? (
              isUser
                ? <UserMessageText text={displayContent} />
                : (
                  <>
                    {buildDone && buildKind && buildPrimary ? <>
                      <ChatBuildSteps kind={buildKind} question={question} trace={message.execution} live={false} content="" tookMs={message.responseMetrics?.tookMs} />
                      <ChatBuildResult messageId={message.id} kind={buildKind} question={question} files={buildFiles} primary={buildPrimary} autoOpen={builtLive && isLatest && !notice}
                        warnings={buildFiles.some((file) => !file.closed) || Boolean(notice) || /⚠️|❌/u.test(displayContent)} />
                    </> : null}
                    {/* While streaming, `malik-streaming` gives the growing
                        answer its caret and lets only newly added blocks
                        fade in (chat-live.css). It is dropped when done. */}
                    <MalikMarkdown text={displayContent} allowImages={false} referencePhotos={!message.textOnly} autoPreview={!streaming && !olderVersion && !message.textOnly && !notice && !buildDone && isChatArtifactCreationRequest(question)} collapseCode={buildDone} className={cn(writingLive && "malik-streaming", freshTurn && isTextAnswer && "malik-answer-enter")} citations={visibleResearch?.sources}
                      visualContext={!message.textOnly && !olderVersion && !message.generatedMedia && !message.imageConfirmation && !message.superflow
                        && !["failed", "interrupted", "cancelled"].includes(message.execution?.state || "")
                        ? { question, messageId: message.id, previousQuestion, previousAnswer, hasAttachment: questionHasAttachment, isLatest, streaming } : undefined} />
                    {!streaming && !olderVersion && message.generatedCode ? <InlineGeneratedPreview code={message.generatedCode} /> : null}
                    {streaming && videoAnalysis ? <VideoAnalysisPulse compact /> : null}
                  </>
                )
            )
            : (streaming
              ? message.execution || compactTurn ? null : <ThinkingBubble generationType={generationType} query={thinkingQuery} research={message.research} videoAnalysis={videoAnalysis} liveStatus={message.liveStatus} />
              : "")}
          {notice ? <p className="malik-answer-notice" data-malik-answer-notice={notice.kind} role="status">{notice.label}</p> : null}
          {/* Grounded UI how-to: interactive arrow navigator only after the answer is complete. */}
          {isTextAnswer && !message.textOnly && !streaming && !notice && !olderVersion && Boolean(displayContent) ? (
            originalScreenshot ? <ScreenshotTutorialForAttachment item={originalScreenshot} question={question} answer={answerText} />
              : tutorialQuestion ? null : <MalikTapGuide question={question} answer={displayContent} />
          ) : null}
          {/* The verdict on the text above comes before the reading list it was
              written from. */}
          {!isUser && !compactTurn && !streaming && visibleResearch?.factAudit && worthFactAuditPanel(visibleResearch.factAudit, displayContent) ? (
            <FactAuditPanel
              audit={visibleResearch.factAudit}
              sources={visibleResearch.sources}
              question={question}
              answer={displayContent}
            />
          ) : null}
          {!isUser && !streaming && visibleResearch?.sources.length ? (
            <SourceDeck key={`${revision}:${shownVersion}`} research={visibleResearch} />
          ) : null}
        </div>
        {!isUser && message.content && !streaming && !message.imageConfirmation && (
          <div role="group" aria-label="Действия с ответом" className={cn("malik-message-actions mt-2 flex min-w-0 flex-wrap items-center gap-2 text-zinc-500", Boolean(visibleResearch?.sources.length) && "is-research", isLatest && "is-latest")}>
            {hasActionContent ? (
              <button
                type="button"
                title={copied ? "Скопировано" : "Копировать"}
                aria-label="Копировать ответ"
                onClick={() => onCopy(message.id, actionContent)}
                className={cn("malik-copy-action inline-flex items-center rounded-md p-1 hover:bg-white/10 hover:text-white", copied && "is-copied")}
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? <span className="sr-only" role="status">Скопировано</span> : null}
              </button>
            ) : null}
            {compactTurn ? <>
              {hasActionContent ? <>
              <button type="button" title="Полезно" aria-label="Полезный ответ" aria-pressed={feedback === "up"} onClick={() => onFeedback?.(message.id, "up")} className={cn("malik-feedback-action rounded-md p-1 hover:bg-white/10 hover:text-white", feedback === "up" && "is-active")}><ThumbsUp className="h-4 w-4" /></button>
              <button type="button" title="Не полезно" aria-label="Неполезный ответ" aria-pressed={feedback === "down"} onClick={() => onFeedback?.(message.id, "down")} className={cn("malik-feedback-action rounded-md p-1 hover:bg-white/10 hover:text-white", feedback === "down" && "is-active")}><ThumbsDown className="h-4 w-4" /></button>
                <ReadAloudButton id={message.id} text={actionContent} />
                <button type="button" title="Поделиться" aria-label="Поделиться ответом" onClick={() => onShare?.(actionContent)} className="rounded-md p-1 hover:bg-white/10 hover:text-white"><Share className="h-4 w-4" /></button>
              </> : null}
              <AnswerMoreMenu text={actionContent} onRegenerate={onRegenerate ? () => onRegenerate(message.id) : undefined}
                onOpenSheet={onOpenSheet && hasActionContent && displayContent.trim() ? () => onOpenSheet(message.id, olderVersion ?? undefined) : undefined}
                index={shownVersion} total={versionTotal} onChange={index => setCursor({ index, revision })} />
            </> : <>
            <VersionPager index={shownVersion} total={versionTotal} onChange={index => setCursor({ index, revision })} />
            {hasActionContent ? <>
              <ReadAloudButton id={message.id} text={actionContent} />
              {workspaceMode === "work" ? <WorkDownloadMenu markdown={actionContent} /> : <AnswerDownloadButton text={actionContent} />}
            </> : null}
            <button type="button" title="Перегенерировать" aria-label="Перегенерировать ответ" onClick={() => onRegenerate?.(message.id)} className="rounded-md p-1 hover:bg-white/10 hover:text-white"><RefreshCw className="h-4 w-4" /></button>
            {hasActionContent ? <>
              <button type="button" title="Полезно" aria-label="Полезный ответ" aria-pressed={feedback === "up"} onClick={() => onFeedback?.(message.id, "up")} className={cn("malik-feedback-action rounded-md p-1 hover:bg-white/10 hover:text-white", feedback === "up" && "is-active")}><ThumbsUp className="h-4 w-4" /></button>
              <button type="button" title="Не полезно" aria-label="Неполезный ответ" aria-pressed={feedback === "down"} onClick={() => onFeedback?.(message.id, "down")} className={cn("malik-feedback-action rounded-md p-1 hover:bg-white/10 hover:text-white", feedback === "down" && "is-active")}><ThumbsDown className="h-4 w-4" /></button>
              <button type="button" title="Поделиться" aria-label="Поделиться ответом" onClick={() => onShare?.(actionContent)} className="rounded-md p-1 hover:bg-white/10 hover:text-white"><Share className="h-4 w-4" /></button>
              {onOpenSheet && displayContent.trim() ? (
                <button type="button" title="Открыть на листе" aria-label="Открыть ответ на листе с экспортом PDF" onClick={() => onOpenSheet(message.id, olderVersion ?? undefined)} className="malik-open-sheet inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[12.5px] font-medium hover:bg-white/10 hover:text-white">
                  <FileText className="h-4 w-4" />
                  {!compactTurn ? <span>Лист / PDF</span> : null}
                </button>
              ) : null}
            </> : null}
            </>}
          </div>
        )}
        {/* Compact, inspectable completion statistics, directly below the answer.
            No token number is shown unless the provider reported it. */}
        {!isUser && !compactTurn && !streaming && Boolean(displayContent) && !message.imageConfirmation && visibleMetrics ? (
          <details className="malik-response-telemetry mt-2 w-fit max-w-full rounded-lg border border-white/[0.09] bg-white/[0.025] px-3 py-1.5 text-xs text-zinc-400 open:bg-white/[0.045]">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[12px] transition hover:text-zinc-200 [&::-webkit-details-marker]:hidden" aria-label="Статистика ответа MALIK AI">
              <Timer size={12} aria-hidden="true" />
              <span className="tabular-nums">{(visibleMetrics.tookMs / 1000).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} с</span>
              {visibleMetrics.usage ? <>
                <span aria-hidden="true" className="text-zinc-600">·</span>
                <span className="tabular-nums">{visibleMetrics.usage.totalTokens.toLocaleString("ru-RU")} токенов</span>
              </> : null}
              <ChevronRight size={12} className="ml-0.5 opacity-60" aria-hidden="true" />
            </summary>
            <div className="mt-2 border-t border-white/10 pt-2 text-[11px] leading-5 text-zinc-400">
              {visibleMetrics.usage ? (
                <>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
                    {visibleMetrics.usage.inputTokens !== undefined ? <span>Вход: {visibleMetrics.usage.inputTokens.toLocaleString("ru-RU")}</span> : null}
                    {visibleMetrics.usage.outputTokens !== undefined ? <span>Выход: {visibleMetrics.usage.outputTokens.toLocaleString("ru-RU")}</span> : null}
                    {visibleMetrics.usage.unattributedTokens !== undefined ? <span title="Часть общего расхода провайдером не отнесена к входу или выходу">Не распределено: {visibleMetrics.usage.unattributedTokens.toLocaleString("ru-RU")}</span> : null}
                    <span>Всего: {visibleMetrics.usage.totalTokens.toLocaleString("ru-RU")}</span>
                  </div>
                  <p className="mt-1 text-zinc-500">Данные из ответа провайдера. «Не распределено» — разница между общим расходом и суммой входа/выхода; точная причина не всегда известна. Внутренние вызовы без квитанций могут не учитываться.</p>
                </>
              ) : (
                <p>Провайдер не прислал точный расход токенов — MALIK AI не подменяет его приблизительным числом.</p>
              )}
              {visibleMetrics.modelFallback ? (
                <p className="mt-1 text-amber-300/90" aria-label="Использована резервная модель">
                  Выбрана {visibleMetrics.modelFallback.requestedModelId}; ответила резервная модель {visibleMetrics.modelFallback.actualModel} ({visibleMetrics.modelFallback.actualProvider}).
                </p>
              ) : null}
              <p className="mt-1 text-zinc-500">Время ответа: {visibleMetrics.tookMs.toLocaleString("ru-RU")} мс.</p>
            </div>
          </details>
        ) : null}
        {!isUser && (!compactTurn || Boolean(notice)) && showFollowUps && onFollowUp && displayContent.trim() && (notice || message.execution?.state !== "failed")
          ? <FollowUpChips onSend={onFollowUp} question={question} answer={notice ? rawAnswer : displayContent} hasAttachment={questionHasAttachment} onlyContinue={Boolean(notice)} /> : null}
        {isUser && message.content ? <UserMessageActions id={message.id} text={message.content} onEdit={onEditPrompt} /> : null}
      </div>
      {/* No initials disc beside the user's own turn either — the bubble and
          its right alignment already say who wrote it. */}
    </div>
  )
}

// A live answer updates `messages` many times a second. Memoising the row
// keeps every settled message (and its Markdown parse) out of those renders:
// only the row whose message object changed re-renders.
const MemoMessageBubble = React.memo(MessageBubble)

/** Distance (px) from the bottom of the thread at which the reader counts as "at the newest line". */
/** Scrolled further up than this, the round "to the newest" button appears. */

export function ChatView({ messages, workspaceMode = "chat", onSendMessage, onImageConfirmation, isLoading, canStopGeneration = false, onStopGeneration, currentUser = "User", userPlan = "free", selectedModelId = DEFAULT_MALIK_MODEL_ID, onModelChange, onOpenBilling, onOpenPlugins, onOpenProjects, onNewTask, onOpenCodex, onForceCanvas, onOpenVoice, onOpenActionTarget, projectRequiresPro = false, projectName, projectDescription }: ChatViewProps) {
  // One short pulse after the complete answer lands. Passing a number (rather
  // than a pattern) deliberately keeps this to a single haptic event.
  const wasLoading = useRef(false)
  useEffect(() => {
    if (wasLoading.current && !isLoading && document.visibilityState === "visible") {
      try {
        navigator.vibrate?.(20)
      } catch {
        /* unsupported or blocked */
      }
    }
    wasLoading.current = Boolean(isLoading)
  }, [isLoading])

  const [prompt, setPrompt] = useState("")
  const [lastSubmittedPrompt, setLastSubmittedPrompt] = useState("")
  const [effectivePlan, setEffectivePlan] = useState<AIPlan>(userPlan)
  const [responseDepth, setResponseDepth] = useState<ResponseDepth>(() => loadResponseDepth(userPlan))
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [feedbackMap, setFeedbackMap] = useState<Record<string, "up" | "down">>({})
  // The answer sheet: one answer on its own page, opened from «Лист / PDF».
  const [sheet, setSheet] = useState<{ id: string; auto: boolean; version?: ChatAnswerVersion } | null>(null)
  const [imageCredits, setImageCredits] = useState<ImageCreditSnapshot | null>(null)
  const [showAttachMenu, setShowAttachMenu] = useState(false)
  const [imageCreatorOpen, setImageCreatorOpen] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [drawingOpen, setDrawingOpen] = useState(false)
  /** GitHub or Gmail: the next messages go to that connection until the chip is removed. */
  const [connector, setConnector] = useState<ConnectorId | null>(null)
  /** A neutral note under the composer (what a folder upload added), not an error. */
  const [composerNotice, setComposerNotice] = useState("")
  const [researchMode, setResearchMode] = useState<"off" | "web" | "deep">("off")
  const [editSourceId, setEditSourceId] = useState<string | null>(null)
  const [queuedTurn, setQueuedTurn] = useState<{
    id: string
    message: string
    display: string
    attachments: ChatAttachment[]
    options: ChatSendOptions
  } | null>(null)
  const queueDispatchRef = useRef(false)

  useEffect(() => {
    folderInputRef.current?.setAttribute("webkitdirectory", "")
    folderInputRef.current?.setAttribute("directory", "")
  }, [])
  useEffect(() => {
    let cancelled = false

    const refreshImageCredits = async () => {
      try {
        const response = await fetch("/api/ai/image/credits", { cache: "no-store", credentials: "same-origin" })
        const payload = await response.json().catch(() => null)
        if (!cancelled && response.ok && payload?.ok) {
          setImageCredits({
            remaining: Number(payload.remaining || 0),
            daily: Number(payload.daily || 0),
            used: Number(payload.used || 0),
            costs: {
              "1K": Number(payload?.costs?.["1K"] ?? 1),
              "2K": Number(payload?.costs?.["2K"] ?? 2),
              "4K": Number(payload?.costs?.["4K"] ?? 5),
            },
            max4kPerDay: Number(payload.max4kPerDay || 0),
            used4k: Number(payload.used4k || 0),
            remaining4k: Number(payload.remaining4k || 0),
            resetAt: typeof payload.resetAt === "string" ? payload.resetAt : undefined,
          })
        }
      } catch {
        // Credits stay server-authoritative; a temporary badge refresh failure
        // must never break the chat itself.
      }
    }

    const refresh = () => { void refreshImageCredits() }
    const onVisibility = () => { if (document.visibilityState === "visible") refresh() }

    refresh()
    window.addEventListener("malik-image-credits-changed", refresh)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      cancelled = true
      window.removeEventListener("malik-image-credits-changed", refresh)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [])

  const [dragActive, setDragActive] = useState(false)
  const [attachments, setAttachments] = useState<ChatAttachment[]>([])
  const [codeModalOpen, setCodeModalOpen] = useState(false)
  const [codeText, setCodeText] = useState("")
  const [urlModalOpen, setUrlModalOpen] = useState(false)
  const [urlText, setUrlText] = useState("")
  const [localError, setLocalError] = useState<string | null>(null)
  const [isRecording, setIsRecording] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const petroleumMention = usePetroleumMention(prompt, setPrompt, textareaRef)
  // Keep the topic label tied to the conversation, never to an unsubmitted @ selection.
  // Stored user text preserves the explicit mention when a chat is reopened.
  const petroleumDiscussion = useMemo(
    () => messages.some((message) => message.role === "user" && (
      message.selectedSkillId === "petroleum.analyze"
      || /(?:^|\s)@Malik Oil AI(?=\s|$)/i.test(message.content)
    )),
    [messages],
  )
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const allInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)
  const attachButtonRef = useRef<HTMLButtonElement>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)

  useEffect(() => {
    const fill = (event: Event) => {
      const text = (event as CustomEvent<string>).detail
      if (typeof text !== "string" || !text.trim()) return
      setPrompt(text)
      window.setTimeout(() => {
        textareaRef.current?.focus()
        textareaRef.current?.setSelectionRange(text.length, text.length)
      }, 0)
    }

    const pending = takePrefillPrompt()
    if (pending) fill(new CustomEvent(PREFILL_EVENT, { detail: pending }))

    window.addEventListener(PREFILL_EVENT, fill)
    return () => window.removeEventListener(PREFILL_EVENT, fill)
  }, [])
  const chunksRef = useRef<Blob[]>([])

  const attachmentFromEditorSource = async (rawSource: string): Promise<ChatAttachment> => {
    const source = String(rawSource || "").trim()
    if (!source) throw new Error("Исходное изображение не найдено.")

    const masterMarker = source.lastIndexOf("#malik-master=")
    let sourceReference = source
    if (masterMarker >= 0) {
      try {
        sourceReference = decodeURIComponent(source.slice(masterMarker + "#malik-master=".length)) || source.slice(0, masterMarker)
      } catch {
        sourceReference = source.slice(0, masterMarker)
      }
    }

    const resolved = await resolveGeneratedImageUrl(sourceReference)
    let blob: Blob | null = null

    try {
      const response = await fetch(resolved, { cache: "force-cache", credentials: "same-origin" })
      if (response.ok) blob = await response.blob()
    } catch {
      blob = null
    }

    if ((!blob || !blob.type.startsWith("image/")) && /^https?:\/\//i.test(resolved)) {
      const imported = await fetch("/api/attachments/import-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ url: resolved }),
      })
      const payload = await imported.json().catch(() => ({}))
      if (imported.ok && payload?.ok && payload?.file?.base64) {
        const binary = atob(String(payload.file.base64))
        const bytes = new Uint8Array(binary.length)
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
        blob = new Blob([bytes], { type: String(payload.file.mime || "image/png") })
      }
    }

    if (!blob || !blob.size || !blob.type.startsWith("image/")) {
      throw new Error("Не удалось подготовить исходное изображение для редактирования.")
    }

    const extension = blob.type.includes("png") ? "png" : blob.type.includes("webp") ? "webp" : "jpg"
    const file = new File([blob], `malik-editor-source-${Date.now()}.${extension}`, { type: blob.type })
    return fileToAttachment(file, usesMalikFlashBrowser(selectedModelId))
  }

  useEffect(() => {
    const onEditorRequest = (event: Event) => {
      const detail = (event as CustomEvent<MalikImageEditorRequest>).detail
      if (!detail?.sourceSrc || !detail?.prompt) return
      if (isLoading) {
        setLocalError("Дождитесь завершения текущей генерации.")
        return
      }

      void (async () => {
        try {
          setLocalError(null)
          const sourceId = usesMalikFlashBrowser(selectedModelId)
            ? /^\/api\/chat\/flash-image\/[^/]+\/([0-9a-f]{32})$/u.exec(detail.sourceSrc)?.[1]
            : undefined
          const sourceAttachment = sourceId ? undefined : await attachmentFromEditorSource(detail.sourceSrc)
          const selection = detail.selection
          const selectedRegionInstruction = selection
            ? [
                "",
                "IMPORTANT EDIT REGION:",
                `Edit only the user-selected region: left ${selection.left.toFixed(1)}%, top ${selection.top.toFixed(1)}%, width ${selection.width.toFixed(1)}%, height ${selection.height.toFixed(1)}%.`,
                "Preserve everything outside that selected region as closely as possible: identity, composition, colors, geometry, text, lighting and background.",
              ].join("\n")
            : ""

          const prompt = `${detail.prompt.trim()}${selectedRegionInstruction}`
          queueMalikImageLineage(detail.sourceSrc, detail.mode)
          setLastSubmittedPrompt(prompt)
          try { window.localStorage.setItem(`malik_${workspaceMode}_last_user_prompt`, prompt) } catch {}

          onSendMessage(`/image ${prompt}`, sourceAttachment ? [sourceAttachment] : [], {
            responseDepth,
            imageSize: detail.imageSize || "1K",
            imageAspectRatio: detail.imageAspectRatio,
            flashSourceId: sourceId,
          })
        } catch (error) {
          setLocalError(error instanceof Error ? error.message : "Не удалось открыть изображение в редакторе.")
        }
      })()
    }

    window.addEventListener(MALIK_IMAGE_EDITOR_REQUEST_EVENT, onEditorRequest)
    return () => window.removeEventListener(MALIK_IMAGE_EDITOR_REQUEST_EVENT, onEditorRequest)
  }, [isLoading, onSendMessage, responseDepth, selectedModelId])

  // ---- Following the newest line ------------------------------------------
  // The thread sticks to the bottom only while the reader is already there.
  // Any upward move by the person (wheel, touch drag, keys, scrollbar) stops
  // the following at once, so a streaming answer never yanks them back down
  // while they read something above; reaching the bottom again, sending a
  // message or pressing the round arrow button turns it back on.
  //
  // Only the thread element scrolls (never scrollIntoView: that can also pan
  // Safari's document while the keyboard is up). The target is the real
  // maximum scrollTop, which ChatTurnScrollRuntime deliberately leaves alone —
  // it only swallows the legacy "jump to scrollHeight on every token" shape.
  // The Work start screen: an empty task in Work mode.
  const workHome = workspaceMode === "work" && messages.length === 0
  // The artwork belongs to the whole main column - behind the Чат/Работа
  // switch too - which lives outside this view, so the flag is set on <html>.
  useEffect(() => {
    const root = document.documentElement
    if (workHome) root.dataset.malikWorkHome = "1"
    else delete root.dataset.malikWorkHome
    return () => { delete root.dataset.malikWorkHome }
  }, [workHome])
  const lastUserMessageId = useMemo(() => messages.findLast((message) => message.role === "user")?.id, [messages])
  const { threadRef, showJumpButton, jumpToNewest, resizeThread } = useChatFollow(lastUserMessageId, workHome)

  // On some layouts (phones) the composer floats over the bottom of the
  // thread. The thread then reserves exactly that much room at its end, so
  // the last lines and the answer's actions are never hidden under it.
  useEffect(() => {
    const thread = threadRef.current
    const dock = thread?.parentElement?.querySelector<HTMLElement>(".malik-composer-dock")
    if (!thread || !dock) return
    const measure = () => {
      const overlap = Math.max(0, Math.round(thread.getBoundingClientRect().bottom - dock.getBoundingClientRect().top))
      thread.style.setProperty("--malik-dock-overlap", `${overlap}px`)
      resizeThread()
    }
    measure()
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null
    observer?.observe(dock)
    observer?.observe(thread)
    window.addEventListener("resize", measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [resizeThread, threadRef])
  useEffect(() => {
    setEffectivePlan(userPlan)
    if (!currentUser || currentUser === "User") return
    clientFetchWithTimeout(`/api/ai/usage?userId=${encodeURIComponent(currentUser)}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => {
        const plan = data?.plan
        if (plan === "pro" || plan === "ultra" || plan === "owner") setEffectivePlan(plan)
      })
      .catch(() => {})
  }, [currentUser, userPlan])

  useEffect(() => {
    const loaded = loadResponseDepth(effectivePlan)
    setResponseDepth(loaded === "ultra" && !canUseUltra(effectivePlan) ? "deep" : loaded)
  }, [effectivePlan])

  useEffect(() => {
    const current = new URL(window.location.href)
    const token = current.searchParams.get("shareTarget")
    if (!token) return
    let cancelled = false

    fetch(`/api/attachments/share-target?token=${encodeURIComponent(token)}`, {
      cache: "no-store",
      credentials: "same-origin",
    })
      .then(async (response) => ({ response, payload: await response.json().catch(() => ({})) }))
      .then(({ response, payload }) => {
        if (cancelled || !response.ok || !payload?.ok) return
        const imported = (Array.isArray(payload.files) ? payload.files : [])
          .map(attachmentFromSharedFile)
          .filter((item: ChatAttachment | null): item is ChatAttachment => Boolean(item))
        if (imported.length) setAttachments((previous) => [...previous, ...imported].slice(0, MAX_CHAT_ATTACHMENTS))
        const sharedText = [payload.text, payload.url].map((value) => String(value || "").trim()).filter(Boolean).join("\n")
        if (sharedText) setPrompt((previous) => previous.trim() ? previous : sharedText)
      })
      .finally(() => {
        if (cancelled) return
        current.searchParams.delete("shareTarget")
        window.history.replaceState(window.history.state, "", current.pathname + current.search + current.hash)
      })

    return () => { cancelled = true }
  }, [])
  useEffect(() => {
    if (!textareaRef.current) return
    const priority = window.matchMedia("(max-width: 767px)").matches ? "important" : ""
    textareaRef.current.style.setProperty("height", "auto", priority)
    textareaRef.current.style.setProperty("height", `${Math.min(textareaRef.current.scrollHeight, 160)}px`, priority)
  }, [prompt])
  const closeToolMenu = useCallback(() => setShowAttachMenu(false), [])
  useEffect(() => {
    if (!composerNotice) return
    const timer = window.setTimeout(() => setComposerNotice(""), 14_000)
    return () => window.clearTimeout(timer)
  }, [composerNotice])


  const lastUserPrompt = useMemo(() => lastSubmittedPrompt || [...messages].reverse().find((message) => message.role === "user")?.content || prompt, [lastSubmittedPrompt, messages, prompt])

  const activeGenerationType = useMemo(() => {
    const lastUserMessage = [...messages].reverse().find((message) => message.role === "user")
    const lastAttachments = lastUserMessage?.attachments || []
    if (lastAttachments.some((item) => item.kind === "video" || item.mime?.startsWith("video/"))) return "video"
    if (lastAttachments.some((item) => item.kind === "image" || item.mime?.startsWith("image/"))) return "image"
    if (lastAttachments.some((item) => ["file", "code"].includes(item.kind))) return "file"
    return detectGenerationStatusType(lastUserMessage?.content || prompt)
  }, [messages, prompt])

  const activeVideoAnalysis = useMemo(() => {
    const lastUserMessage = [...messages].reverse().find((message) => message.role === "user")
    return Boolean(lastUserMessage?.attachments?.some((item) => item.kind === "video" || item.mime?.startsWith("video/")))
  }, [messages])

  const handleFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return
    setLocalError(null)
    const room = Math.max(0, MAX_CHAT_ATTACHMENTS - attachments.length)
    if (!room) {
      setLocalError(`Можно прикрепить максимум ${MAX_CHAT_ATTACHMENTS} файлов.`)
      return
    }
    const parsed: ChatAttachment[] = []
    let firstError = ""
    for (const file of Array.from(files).slice(0, room)) {
      try {
        parsed.push(await fileToAttachment(file, usesMalikFlashBrowser(selectedModelId)))
      } catch (error) {
        if (!firstError) firstError = error instanceof Error ? error.message : "Ошибка файла"
      }
    }
    if (parsed.length) setAttachments((previous) => [...previous, ...parsed].slice(0, MAX_CHAT_ATTACHMENTS))
    if (files.length > room && !firstError) firstError = `Можно прикрепить максимум ${MAX_CHAT_ATTACHMENTS} файлов.`
    setLocalError(firstError || null)
    setShowAttachMenu(false)
  }

  const importRemoteMedia = async (rawUrl: string) => {
    const url = rawUrl.trim()
    if (!/^https?:\/\//i.test(url)) return false
    try {
      const response = await fetch("/api/attachments/import-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ url }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || !payload?.ok || !payload?.file?.base64) {
        throw new Error(payload?.error || "Не удалось загрузить медиа по ссылке")
      }

      const binary = atob(String(payload.file.base64))
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
      const mime = String(payload.file.mime || "application/octet-stream")
      const blob = new Blob([bytes], { type: mime })
      const attachment: ChatAttachment = {
        id: crypto.randomUUID(),
        name: String(payload.file.name || "shared-media"),
        mime,
        size: Number(payload.file.size || blob.size),
        kind: mime.startsWith("image/") ? "image" : mime.startsWith("video/") ? "video" : "file",
        base64: String(payload.file.base64),
        url: URL.createObjectURL(blob),
      }
      setAttachments((previous) => [...previous, attachment].slice(0, MAX_CHAT_ATTACHMENTS))
      setLocalError(null)
      return true
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : "Не удалось импортировать медиа")
      return false
    }
  }

  const externalUrlFromTransfer = (transfer: DataTransfer | null) => {
    if (!transfer) return ""
    const uri = transfer.getData("text/uri-list").split(/\r?\n/).find((line) => line && !line.startsWith("#")) || ""
    if (/^https?:\/\//i.test(uri.trim())) return uri.trim()
    const html = transfer.getData("text/html")
    const srcMatch = html.match(/<img[^>]+src=["']([^"']+)["']/i)
    if (srcMatch?.[1] && /^https?:\/\//i.test(srcMatch[1])) return srcMatch[1]
    const text = transfer.getData("text/plain").trim()
    return /^https?:\/\/\S+$/i.test(text) ? text : ""
  }

  const handleComposerPaste = async (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files || [])
    if (files.length) {
      event.preventDefault()
      await handleFiles(files)
      return
    }
    const url = externalUrlFromTransfer(event.clipboardData)
    if (url) {
      event.preventDefault()
      await importRemoteMedia(url)
    }
  }

  const handleComposerDrop = async (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault()
    event.stopPropagation()
    setDragActive(false)
    const files = Array.from(event.dataTransfer.files || [])
    if (files.length) {
      await handleFiles(files)
      return
    }
    const url = externalUrlFromTransfer(event.dataTransfer)
    if (url) await importRemoteMedia(url)
  }

  const removeComposerAttachment = (id: string) => {
    setAttachments((previous) => {
      const target = previous.find((item) => item.id === id)
      if (target?.url?.startsWith("blob:")) URL.revokeObjectURL(target.url)
      return previous.filter((item) => item.id !== id)
    })
  }

  const addCodeAttachment = () => {
    if (!codeText.trim()) return
    const attachment: ChatAttachment = { id: crypto.randomUUID(), name: "Вставленный код", mime: "text/plain", size: codeText.length, kind: "code", text: codeText }
    setAttachments((previous) => [...previous, attachment].slice(0, MAX_CHAT_ATTACHMENTS))
    setCodeText("")
    setCodeModalOpen(false)
    setShowAttachMenu(false)
  }

  const addUrlAttachment = () => {
    const clean = urlText.trim()
    if (!clean) return
    const attachment: ChatAttachment = { id: crypto.randomUUID(), name: clean, mime: "text/uri-list", size: clean.length, kind: "url", url: clean }
    setAttachments((previous) => [...previous, attachment].slice(0, MAX_CHAT_ATTACHMENTS))
    setUrlText("")
    setUrlModalOpen(false)
    setShowAttachMenu(false)
  }

  const handleGuardedSubmit = () => {
    // iOS may update the native textarea after dictation/autofill before React
    // commits onChange. Never make the visible draft silently unsendable.
    const rawText = (textareaRef.current?.value || prompt).trim()
    if (!rawText && attachments.length === 0) return
    if (projectRequiresPro && !hasMalikProAccess(userPlan)) { onOpenBilling?.(); return }

    // The message is sent exactly as the user wrote it. Media generation is gated
    // by the slash-command check in the dashboard and by the server-side cost
    // guard; prefixing every prompt with a "TEXT ONLY" instruction used to leak
    // into chat titles and history, and the words "image/photo/video" inside
    // that instruction were themselves matching the old media detector.
    const outgoing = rawText || "Проанализируй вложения"
    const hasImageAttachment = attachments.some((item) => item.kind === "image")
    const imageEditRequest = hasImageAttachment && isExplicitImageEditRequest(outgoing, true)
    // Hard routing guard: an uploaded-image edit must never fall through to the
    // text model. The slash command is internal; dashboard strips it from the
    // visible user message and uses the uploaded pixels as the edit reference.
    // A chosen connection (GitHub, Gmail) answers through the plugin runtime.
    const routedOutgoing = connector
      ? withConnector(outgoing, connector)
      : imageEditRequest && !/^\s*\/(?:image|img|photo|foto|фото|картинка)\b/iu.test(outgoing)
        ? `/image ${outgoing}`
        : outgoing
    const sendOptions: ChatSendOptions = {
      selectedSkillId: petroleumMention.skillId,
      workspaceMode,
      responseDepth: researchMode === "deep" ? "deep" : responseDepth,
      research: researchMode !== "off" ? true : undefined,
      branchFromMessageId: editSourceId || undefined,
    }

    setLocalError(null)
    try { window.localStorage.setItem(`malik_${workspaceMode}_last_user_prompt`, outgoing) } catch {}
    setLastSubmittedPrompt(outgoing)

    if (isLoading) {
      if (queuedTurn) {
        setLocalError("В очереди уже есть следующий запрос. Отмените его или дождитесь запуска.")
        return
      }
      setQueuedTurn({
        id: crypto.randomUUID(),
        message: routedOutgoing,
        display: outgoing,
        attachments: [...attachments],
        options: { ...sendOptions, queueDispatch: true },
      })
    } else {
      try {
        // Keep the draft visible when a synchronous handoff fails.
        onSendMessage(routedOutgoing, attachments, sendOptions)
      } catch (error) {
        setPrompt(rawText)
        setLocalError(error instanceof Error ? error.message : "Не удалось отправить. Попробуйте снова.")
        return
      }
    }

    setPrompt("")
    setAttachments([])
    setEditSourceId(null)
    setResearchMode("off")
    setShowAttachMenu(false)
    setComposerNotice("")
  }

  // One real queued follow-up: while Malik is writing, Enter stores the next
  // turn instead of rejecting it. It launches as soon as the current stream
  // settles (including after the user presses Stop).
  useEffect(() => {
    if (isLoading) {
      queueDispatchRef.current = false
      return
    }
    if (!queuedTurn || queueDispatchRef.current) return
    queueDispatchRef.current = true
    const next = queuedTurn
    let dispatched = false
    const timer = window.setTimeout(() => {
      dispatched = true
      try {
        // A queued turn remains recoverable until the handoff succeeds.
        // Clearing it before calling the dashboard silently lost a question
        // whenever that handler threw synchronously.
        onSendMessage(next.message, next.attachments, next.options)
        setQueuedTurn((current) => current?.id === next.id ? null : current)
      } catch (error) {
        // Restore the failed question and files for an explicit retry. Never
        // auto-loop a failed request or claim it was sent successfully.
        setQueuedTurn((current) => current?.id === next.id ? null : current)
        setPrompt((current) => current.trim() ? current : next.display)
        setAttachments((current) => current.length ? current : next.attachments)
        setEditSourceId(next.options.branchFromMessageId || null)
        if (next.options.research) setResearchMode("web")
        setLocalError(error instanceof Error ? error.message : "Не удалось отправить запрос из очереди. Он восстановлен в поле ввода.")
      } finally {
        queueDispatchRef.current = false
      }
    }, 0)
    // StrictMode, an unmount, or a changed queue must not dispatch a stale
    // request after the person navigated away from this conversation.
    return () => {
      window.clearTimeout(timer)
      if (!dispatched) queueDispatchRef.current = false
    }
  }, [isLoading, onSendMessage, queuedTurn])

  // The row callbacks below are stable (useCallback + a ref to the latest
  // values), so the memoised rows are not re-rendered by every streamed chunk.
  const copyResetTimerRef = useRef(0)
  useEffect(() => () => window.clearTimeout(copyResetTimerRef.current), [])
  const handleCopy = useCallback(async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      window.clearTimeout(copyResetTimerRef.current)
      copyResetTimerRef.current = window.setTimeout(() => setCopiedId(null), 1600)
    } catch {
      const message = "Копирование недоступно. Выделите текст и скопируйте его вручную."
      setLocalError(message)
      window.setTimeout(() => setLocalError((current) => current === message ? null : current), 2200)
    }
  }, [])

  const regenerateContextRef = useRef({ messages, onSendMessage, responseDepth })
  useEffect(() => {
    regenerateContextRef.current = { messages, onSendMessage, responseDepth }
  }, [messages, onSendMessage, responseDepth])
  const handleRegenerate = useCallback((messageId: string) => {
    const { messages: current, onSendMessage: send, responseDepth: depth } = regenerateContextRef.current
    const index = current.findIndex((item) => item.id === messageId)
    if (index <= 0) return
    for (let i = index - 1; i >= 0; i -= 1) {
      if (current[i].role === "user" && current[i].content.trim()) {
        // The newest answer is regenerated in place, keeping the old one as a
        // version; an older answer is asked again below, as before.
        const latest = index === current.length - 1
        send(current[i].content, [], latest ? { responseDepth: depth, regenerateMessageId: messageId } : { responseDepth: depth })
        return
      }
    }
  }, [])

  // Editing a historical turn is not destructive: dashboard forks the chat at
  // the exact message when the edited prompt is sent.
  const handleEditPrompt = useCallback((messageId: string, text: string) => {
    setEditSourceId(messageId || null)
    setPrompt(text)
    window.setTimeout(() => {
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(text.length, text.length)
    }, 0)
  }, [])

  const restoreLastPrompt = useCallback((text: string) => {
    setEditSourceId(null)
    setPrompt(text)
    window.setTimeout(() => {
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(text.length, text.length)
    }, 0)
  }, [])

  const handleFollowUp = useCallback((text: string, options?: FollowUpSendOptions) => {
    const { onSendMessage: send, responseDepth: depth } = regenerateContextRef.current
    send(text, [], { responseDepth: depth, research: options?.research === true ? true : undefined })
  }, [])

  const promptValueRef = useRef("")
  promptValueRef.current = prompt
  const focusComposer = useCallback(() => textareaRef.current?.focus(), [])
  const composerEmpty = useCallback(() => !promptValueRef.current.trim(), [])
  const notifyShortcut = useCallback((text: string) => {
    setLocalError(text)
    window.setTimeout(() => setLocalError(null), 1600)
  }, [])
  useChatShortcuts({ messages, focusComposer, composerEmpty, restoreLastPrompt, notify: notifyShortcut })

  // Every answer is written in the chat. A document request used to open the
  // sheet by itself, which covered the chat with an empty white page while
  // the model was still thinking; the sheet now opens only from «Лист / PDF».
  const lastMessage = messages[messages.length - 1]
  // The turn being answered right now: its two rows get the entry animation.
  const liveTurn = Boolean(lastMessage && lastMessage.role === "assistant" && lastMessage.isStreaming)

  const closeSheet = React.useCallback(() => setSheet(null), [])

  const sheetIndex = sheet ? messages.findIndex((item) => item.id === sheet.id) : -1
  const sheetMessage = sheetIndex >= 0 ? messages[sheetIndex] : null
  const sheetAnswer = sheet?.version || sheetMessage
  const sheetRequest = sheetMessage
    ? messages.slice(0, sheetIndex).reverse().find((item) => item.role === "user")?.content || ""
    : ""

  const handleShare = useCallback(async (text: string) => {
    const payload = text.trim()
    if (!payload) return
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: "Malik AI", text: payload.slice(0, 500) })
        return
      }
      await navigator.clipboard?.writeText(payload)
      setLocalError("Ответ скопирован — можно вставить куда угодно.")
      window.setTimeout(() => setLocalError(null), 1800)
    } catch {
      setLocalError("Не удалось поделиться ответом.")
      window.setTimeout(() => setLocalError(null), 1800)
    }
  }, [])

  // 👍/👎 are saved to the account and restored on load; the same button again clears the mark.
  const feedbackMapRef = useRef(feedbackMap)
  feedbackMapRef.current = feedbackMap
  const messagesForFeedbackRef = useRef(messages)
  messagesForFeedbackRef.current = messages
  useEffect(() => {
    let alive = true
    void loadAnswerFeedback().then((marks) => {
      if (alive && Object.keys(marks).length) setFeedbackMap((previous) => ({ ...marks, ...previous }))
    })
    return () => { alive = false }
  }, [])
  const handleFeedback = useCallback((messageId: string, value: "up" | "down") => {
    const next = nextAnswerMark(feedbackMapRef.current[messageId], value)
    setFeedbackMap((previous) => {
      const updated = { ...previous }
      if (next) updated[messageId] = next
      else delete updated[messageId]
      return updated
    })
    const modelId = messagesForFeedbackRef.current.find((message) => message.id === messageId)?.modelId
    void saveAnswerFeedback(messageId, next, modelId)
  }, [])

  const openSheetFor = useCallback((id: string, version?: ChatAnswerVersion) => setSheet({ id, auto: false, version }), [])

  const handleQuickAction = (prefix: string) => {
    setPrompt((previous) => previous ? `${prefix}: ${previous}` : prefix)
    setShowAttachMenu(false)
    textareaRef.current?.focus()
  }

  const toggleRecording = async () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop()
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      chunksRef.current = []
      const recorder = new MediaRecorder(stream)
      mediaRecorderRef.current = recorder
      recorder.ondataavailable = (event) => { if (event.data.size) chunksRef.current.push(event.data) }
      recorder.onstop = async () => {
        setIsRecording(false)
        stream.getTracks().forEach((track) => track.stop())
        const blob = new Blob(chunksRef.current, { type: "audio/webm" })
        const file = new File([blob], `voice-${Date.now()}.webm`, { type: "audio/webm" })
        const attachment = await fileToAttachment(file)
        setAttachments((previous) => [...previous, attachment].slice(0, MAX_CHAT_ATTACHMENTS))
      }
      recorder.start()
      setIsRecording(true)
    } catch {
      setLocalError("Микрофон недоступен. Разрешите доступ в браузере.")
    }
  }

  const focusComposerWith = (value: string) => {
    if (!prompt.trim()) setPrompt(value)
    window.setTimeout(() => {
      textareaRef.current?.focus()
      const length = (prompt.trim() ? prompt : value).length
      textareaRef.current?.setSelectionRange(length, length)
    }, 0)
  }

  /** Focus the field with the caret after the draft, once the menu has closed. */
  const focusComposerEnd = () => {
    window.setTimeout(() => {
      const field = textareaRef.current
      if (!field) return
      field.focus()
      const end = field.value.length
      field.setSelectionRange(end, end)
    }, 0)
  }

  /** Official OAuth; on return the connection's chip switches on by itself. */
  const connectAccount = (id: ConnectorId) => {
    rememberPendingConnector(id)
    const current = new URL(window.location.href)
    const returnTo = `${current.pathname}${current.search}${current.hash}` || "/dashboard"
    window.location.assign(`/api/plugins/connect?id=${encodeURIComponent(id)}&return_to=${encodeURIComponent(returnTo)}`)
  }

  const chooseTool = (id: ComposerToolId) => {
    setLocalError(null)
    if (id === "upload") { allInputRef.current?.click(); return }
    if (id === "folder") { folderInputRef.current?.click(); return }
    if (id === "library") { setLibraryOpen(true); return }
    if (id === "draw") { setDrawingOpen(true); return }
    if (id === "image") { setImageCreatorOpen(true); return }
    if (id === "montage") {
      // Malik Montage: prefix the draft and ask for the photos/videos to cut.
      setPrompt((current) => /^\/montage\b/iu.test(current.trim()) ? current : `/montage ${current}`.trimEnd() + " ")
      allInputRef.current?.click()
      return
    }
    if (id === "video-edit") { window.open("/video-editor", "_blank", "noopener,noreferrer"); return }
    if (id === "web" || id === "deep") {
      // A mode for the next answer, switched in place: the draft stays.
      setResearchMode((current) => current === id ? "off" : id)
      focusComposerEnd()
      return
    }
    if (connector === id) { setConnector(null); focusComposerEnd(); return }
    void refreshConnectorStatus().then((status) => {
      const state = status[id].state
      if (state === "connected") { setConnector(id); focusComposerEnd() }
      else if (state === "sign_in") window.location.assign("/sign-in")
      else if (state !== "unavailable") connectAccount(id)
    })
  }

  useConnectorReturn((id, ok) => {
    if (!ok) { setLocalError(`Не удалось подключить ${CONNECTOR_NAME[id]}. Попробуйте ещё раз.`); return }
    setConnector(id)
    setComposerNotice(`${CONNECTOR_NAME[id]} подключён. Следующее сообщение уйдёт в ${CONNECTOR_NAME[id]}.`)
    focusComposerEnd()
  })

  const handleFolder = async (files: File[]) => {
    if (!files.length) return
    setLocalError(null)
    setComposerNotice("Разбираю папку…")
    const prepared = await prepareFolder(files, Math.max(0, MAX_CHAT_ATTACHMENTS - attachments.length))
    if (prepared.error) { setComposerNotice(""); setLocalError(prepared.error); return }
    const added: ChatAttachment[] = []
    if (prepared.document) {
      added.push({ id: crypto.randomUUID(), name: prepared.document.name, mime: "text/markdown", size: prepared.document.size, kind: "file", text: prepared.document.text })
    }
    let failed = 0
    for (const file of prepared.media) {
      try { added.push(await fileToAttachment(file, usesMalikFlashBrowser(selectedModelId))) } catch { failed += 1 }
    }
    setAttachments((previous) => [...previous, ...added].slice(0, MAX_CHAT_ATTACHMENTS))
    setComposerNotice(prepared.notice + (failed ? ` Не прочитались: ${failed}.` : ""))
  }

  return (
    <div data-malik-chat-fullwidth="1" data-workspace-mode={workspaceMode} data-work-home={workHome ? "1" : undefined} className="malik-chat-fullwidth relative z-[2] flex h-full min-h-0 w-full max-w-none flex-1 flex-col overflow-hidden bg-transparent text-white">
      <style>{`
        /* One clean source control and a light, compact answer toolbar. */
        #malik-root .malik-chat-fullwidth .malik-message-row .malik-source-inline {
          display: flex !important; align-items: flex-start !important; width: fit-content !important;
          margin: 10px 0 0 !important; padding: 0 !important; border: 0 !important;
          background: transparent !important; box-shadow: none !important;
        }
        #malik-root .malik-chat-fullwidth .malik-message-row .malik-source-compact {
          box-sizing: border-box !important; display: inline-flex !important;
          flex-direction: row !important; align-items: center !important; justify-content: center !important;
          gap: 7px !important; width: fit-content !important; min-width: 0 !important; max-width: 100% !important;
          height: 30px !important; min-height: 30px !important; max-height: 30px !important;
          aspect-ratio: auto !important; flex: 0 0 auto !important;
          padding: 0 9px !important; margin: 0 !important; border: 1px solid #e5e5e5 !important;
          border-radius: 999px !important; background: #000 !important; background-image: none !important;
          box-shadow: none !important; filter: none !important; -webkit-filter: none !important;
          color: #fff !important; font-size: 11px !important; font-weight: 600 !important; line-height: 14px !important; white-space: nowrap !important;
        }
        #malik-root .malik-chat-fullwidth .malik-message-row .malik-source-compact:hover { background: #151515 !important; }
        #malik-root .malik-chat-fullwidth .malik-message-row .malik-source-compact:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
        #malik-root .malik-chat-fullwidth .malik-message-row .malik-source-compact__label {
          display: inline-flex !important; align-items: center !important;
          padding-left: 7px !important; border-left: 1px solid #777 !important; color: #fff !important;
          height: 14px !important; line-height: 14px !important;
        }
        #malik-root .malik-chat-fullwidth .malik-message-row .malik-source-compact .malik-source-pill__icons {
          display: inline-flex !important; align-items: center !important; height: 18px !important; flex: 0 0 auto !important;
          filter: none !important; -webkit-filter: none !important;
        }
        #malik-root .malik-chat-fullwidth .malik-message-row .malik-source-compact .malik-source-icon {
          width: 18px !important; height: 18px !important; min-width: 18px !important; min-height: 18px !important;
          max-width: 18px !important; max-height: 18px !important; flex: 0 0 18px !important;
          border-radius: 50% !important; border: 1px solid #fff !important; background: #fff !important;
          color: #111 !important; box-shadow: 0 0 0 1px #000 !important; filter: none !important; -webkit-filter: none !important;
        }
        #malik-root .malik-chat-fullwidth .malik-message-row .malik-source-compact .malik-source-icon + .malik-source-icon { margin-left: -5px !important; }
        #malik-root .malik-chat-fullwidth .malik-message-row .malik-source-compact .malik-source-icon img {
          width: 13px !important; height: 13px !important; object-fit: contain !important;
          filter: none !important; -webkit-filter: none !important; opacity: 1 !important;
        }
        #malik-root .malik-chat-fullwidth [data-malik-compact-answer="1"] .malik-message-actions {
          gap: 8px !important; margin-top: 8px !important; width: 100% !important; flex-wrap: nowrap !important;
          justify-content: flex-start !important; align-items: center !important;
        }
        #malik-root .malik-chat-fullwidth [data-malik-compact-answer="1"] .malik-message-actions button {
          display: inline-grid !important; place-items: center !important;
          width: 30px !important; height: 30px !important; min-width: 30px !important; min-height: 30px !important;
          padding: 0 !important; border: 0 !important; border-radius: 6px !important;
          background: transparent !important; box-shadow: none !important; color: #a1a1aa !important;
        }
        #malik-root .malik-chat-fullwidth [data-malik-compact-answer="1"] .malik-message-actions button:hover,
        #malik-root .malik-chat-fullwidth [data-malik-compact-answer="1"] .malik-message-actions button[aria-pressed="true"] {
          background: #222 !important; color: #fff !important;
        }
        #malik-root .malik-chat-fullwidth [data-malik-compact-answer="1"] .malik-message-actions button svg {
          width: 19px !important; height: 19px !important; flex-shrink: 0 !important;
        }
        .malik-answer-more-popover {
          position: fixed; z-index: 2147483000; box-sizing: border-box; overflow: auto;
          padding: 5px; border: 1px solid #333; border-radius: 12px;
          background: #181818; color: #eee; box-shadow: 0 8px 30px #0009;
          font-size: 14px; line-height: 20px;
        }
        .malik-answer-more-popover > button {
          display: flex; align-items: center; gap: 10px; width: 100%; min-height: 40px;
          text-align: left; padding: 8px 10px; border: 0; border-radius: 7px;
          background: transparent; color: inherit; cursor: pointer;
        }
        .malik-answer-more-popover button:hover, .malik-answer-more-popover button:focus-visible { background: #303030; outline: none; }
        .malik-answer-more-popover svg { flex: 0 0 auto; }
        .malik-answer-more-versions {
          border-top: 1px solid #333; padding: 8px 10px;
          display: flex; justify-content: space-between; align-items: center; gap: 8px;
          color: #aaa; font-size: 12px;
        }
        .malik-answer-more-versions .malik-versions { display: inline-flex; align-items: center; gap: 5px; }
        .malik-answer-more-versions button { min-width: 24px; min-height: 26px; border-radius: 5px; }
        .malik-answer-more-versions button:disabled { opacity: .3; }
        @media (min-width: 1024px) {
          .malik-dashboard-shell main > section {
            flex: 1 1 100% !important;
            width: 100% !important;
            max-width: 100% !important;
            border-right: 0 !important;
          }
          .malik-dashboard-shell main > aside {
            display: none !important;
          }
        }
      `}</style>
      {/* No gradient wash, 44px grid or horizon glow behind the thread. Three
          stacked decorative layers are what made the surface read as panels
          with seams instead of one continuous background. */}

      {imageCreatorOpen ? (
        <ChatImageCreator
          attachments={attachments}
          credits={imageCredits}
          plan={effectivePlan}
          onAddImage={() => imageInputRef.current?.click()}
          onAddFiles={(files) => void handleFiles(files)}
          onRemoveAttachment={removeComposerAttachment}
          onClose={() => setImageCreatorOpen(false)}
        />
      ) : null}


      {workspaceMode === "work" ? <nav className="malik-work-tools" aria-label="Инструменты работы">
        {onNewTask ? <button type="button" onClick={onNewTask} disabled={Boolean(isLoading)}><Plus size={15} />Новая задача</button> : null}
        <button type="button" onClick={() => openOs("tasks")}><Check size={15} />Задачи</button>
        <button type="button" onClick={() => openOs("library")}><BookOpen size={15} />Результаты</button>
        <button type="button" onClick={() => setLibraryOpen(true)}><FileSearch size={15} />Мои файлы</button>
        <button type="button" onClick={openWorkCode} data-work-code-open=""><FileCode2 size={15} />Код и превью</button>
        {onOpenProjects ? <button type="button" onClick={onOpenProjects}><FolderTree size={15} />Проекты</button> : null}
        <button type="button" onClick={() => openOs("plugins")}><Layers size={15} />Плагины</button>
        <button type="button" onClick={() => { setResearchMode("deep"); focusComposerEnd() }}><Globe size={15} />Исследование</button>
      </nav> : null}

      {petroleumDiscussion ? (
        <h2
          data-petroleum-topic-title
          className="pointer-events-none relative z-10 w-full shrink-0 px-4 pb-1 pt-2 text-center text-[12px] font-semibold tracking-[0.045em] text-white sm:text-[13px]"
          style={{background:"transparent",border:"none",boxShadow:"none"}}
        >
          Обсуждение нефти
        </h2>
      ) : null}

      <div ref={threadRef} data-message-list className="malik-chat-scroll relative z-10 min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pb-44 pt-6 md:px-8 md:pb-48 lg:px-10">
        <div className="malik-message-list mx-auto flex w-full max-w-[768px] flex-col gap-8 sm:gap-10">
          {messages.length === 0 ? (
            workspaceMode === "work" ? <WorkStartPanel onChoose={(value, research) => {
              setPrompt(value)
              if (research) setResearchMode("deep")
              textareaRef.current?.focus()
            }} /> : projectName ? (
              <div className="mx-auto mt-12 w-full max-w-2xl px-2 text-center sm:mt-20">
                <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-amber-300/20 bg-amber-300/[0.08] text-amber-200 shadow-[inset_0_1px_0_rgba(255,255,255,.08)]">
                  <FolderTree className="h-6 w-6" />
                </div>
                <h2 className="mt-5 text-2xl font-semibold tracking-[-0.025em] text-white">Начните работу над «{projectName}»</h2>
                <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-zinc-500">{projectDescription || "Инструкции и выбранная Malik-модель уже привязаны к этому проекту."}</p>
                <div className="mt-7 grid gap-2 text-left sm:grid-cols-2">
                  {[
                    "Составь план проекта по шагам",
                    "Предложи production-ready архитектуру",
                    "Определи риски и следующие действия",
                    "Начни реализацию основной функции",
                  ].map((suggestion) => (
                    <button key={suggestion} type="button" onClick={() => handleQuickAction(suggestion)} className="rounded-xl border border-white/[0.08] bg-white/[0.025] px-4 py-3 text-xs leading-5 text-zinc-400 transition hover:border-white/[0.15] hover:bg-white/[0.05] hover:text-white">
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <MalikChatHome onQuickAction={handleQuickAction} />
            )
          ) : (
            <>
              <div className="malik-date-chip">Сегодня</div>
              {messages.map((message, index) => (
                <MemoMessageBubble
                  key={message.id}
                  message={message}
                  workspaceMode={workspaceMode}
                  isLatest={index === messages.length - 1}
                  freshTurn={liveTurn && index >= messages.length - 2}
                  // The question this answer replies to. A re-check searches
                  // for the flagged figure inside its own subject, not on its
                  // own — "200 тысяч" alone returns a dictionary.
                  question={
                    message.role === "assistant"
                      ? readableQuestion(messages.slice(0, index).reverse().find((item) => item.role === "user")?.content || "")
                      : ""
                  }
                  previousQuestion={message.role === "assistant" ? readableQuestion(messages.slice(0, index).filter((item) => item.role === "user").at(-2)?.content || "") : ""}
                  previousAnswer={message.role === "assistant" ? messages.slice(0, index).filter((item) => item.role === "assistant").at(-1)?.content || "" : ""}
                  questionHasAttachment={message.role === "assistant" && Boolean(messages.slice(0, index).reverse().find((item) => item.role === "user")?.attachments?.length)}
                  questionAttachments={message.role === "assistant" ? messages.slice(0, index).reverse().find((item) => item.role === "user")?.attachments : undefined}
                  onCopy={handleCopy}
                  copied={copiedId === message.id}
                  generationType={activeGenerationType}
                  thinkingQuery={lastUserPrompt}
                  onRegenerate={handleRegenerate}
                  onShare={handleShare}
                  onFeedback={handleFeedback}
                  feedback={feedbackMap[message.id] ?? null}
                  onImageConfirmation={onImageConfirmation}
                  imageCredits={imageCredits}
                  onOpenActionTarget={onOpenActionTarget}
                  videoAnalysis={activeVideoAnalysis}
                  onOpenSheet={openSheetFor}
                  onEditPrompt={handleEditPrompt}
                  onFollowUp={handleFollowUp}
                  showFollowUps={
                    index === messages.length - 1
                    && message.role === "assistant"
                    && !message.isStreaming
                    && !isLoading
                    && Boolean(message.content.trim())
                    && !message.generatedMedia
                    && !message.imageConfirmation
                    && !message.superflow
                    // The row can still offer a continuation if a partial answer exists.
                  }
                />
              ))}
            </>
          )}
          <div ref={messagesEndRef} />
        </div>
      </div>

      <div data-composer className="malik-composer-dock relative z-20 w-full shrink-0 bg-transparent px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3 md:px-8 md:pb-6 lg:px-10">
        {/* Round "to the newest message" button. It lives in the dock (always
            positioned on every layout) and floats just above it, centred on
            the thread; it only shows once the reader is well above the end. */}
        <button
          type="button"
          className="malik-jump-bottom"
          data-visible={showJumpButton && messages.length > 0 ? "1" : "0"}
          onClick={jumpToNewest}
          aria-label="Прокрутить к последнему сообщению"
          title="К последнему сообщению"
          aria-hidden={!(showJumpButton && messages.length > 0)}
          tabIndex={showJumpButton && messages.length > 0 ? 0 : -1}
        >
          <ArrowDown aria-hidden="true" />
        </button>
        <div
          className={cn("malik-composer-panel chat-composer relative mx-auto w-full max-w-[768px] rounded-[1.55rem] border border-white/10 bg-[#111112] p-3 transition sm:p-4", dragActive && "ring-2 ring-white/35")}
          onDragEnter={(event) => { event.preventDefault(); setDragActive(true) }}
          onDragOver={(event) => { event.preventDefault(); setDragActive(true) }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragActive(false)
          }}
          onDrop={handleComposerDrop}
        >
          {localError && <div className="mb-3 rounded-xl border border-white/20 bg-white/[0.06] p-2 text-xs font-semibold text-zinc-100" role="alert">{localError}</div>}
          {composerNotice ? (
            <div className="mct-notice mb-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2" role="status" data-composer-notice>
              <span className="min-w-0 flex-1">{composerNotice}</span>
              <button type="button" onClick={() => setComposerNotice("")} className="rounded-md p-0.5 text-zinc-500 hover:bg-white/10 hover:text-white" aria-label="Скрыть сообщение"><X className="h-3.5 w-3.5" /></button>
            </div>
          ) : null}
          {attachments.some(item => item.textExcerpt) ? <p className="mb-2 px-2 text-xs text-zinc-300" role="status">{CHAT_TEXT_EXCERPT_NOTICE}</p> : null}
          {researchMode !== "off" ? (
            <ResearchChip mode={researchMode} onClear={() => { setResearchMode("off"); focusComposerEnd() }} className="mct-phone-only mb-2" />
          ) : null}
          {connector ? (
            <div className="mb-2">
              <ConnectorChip connector={connector} showSuggestions={!prompt.trim()} onClear={() => { setConnector(null); focusComposerEnd() }} onSuggestion={(text) => { setPrompt(text); focusComposerEnd() }} />
            </div>
          ) : null}
          {editSourceId ? (
            <div className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.045] px-3 py-2 text-[11px] text-zinc-300">
              <span><strong className="text-white">Новая ветка</strong> · измените сообщение и отправьте — исходный чат сохранится.</span>
              <button type="button" onClick={() => setEditSourceId(null)} className="rounded-md p-1 text-zinc-500 hover:bg-white/10 hover:text-white" aria-label="Отменить создание ветки"><X className="h-3.5 w-3.5" /></button>
            </div>
          ) : null}
          {queuedTurn ? (
            <div className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/70 px-3 py-2 text-[11px] text-zinc-400">
              <span className="min-w-0 truncate"><strong className="text-white">В очереди:</strong> {queuedTurn.display}</span>
              <button type="button" onClick={() => setQueuedTurn(null)} className="rounded-md p-1 text-zinc-500 hover:bg-white/10 hover:text-white" aria-label="Убрать запрос из очереди"><X className="h-3.5 w-3.5" /></button>
            </div>
          ) : null}
          {attachments.length > 0 && <div className="malik-composer-attachments mb-3 flex max-w-full flex-wrap gap-2">{attachments.map((attachment) => <AttachmentPill key={attachment.id} item={attachment} onRemove={() => removeComposerAttachment(attachment.id)} />)}</div>}
          {dragActive ? <div className="pointer-events-none absolute inset-2 z-40 grid place-items-center rounded-[20px] border border-dashed border-white/30 bg-black/70 text-sm font-medium text-white">Отпустите фото, видео или файл</div> : null}
          <PetroleumMentionMenu mention={petroleumMention} />
          <div className="malik-inline-composer">
            <button ref={attachButtonRef} type="button" onClick={() => setShowAttachMenu((value) => !value)} className={cn("malik-inline-action", showAttachMenu && "is-active")} aria-label="Добавить" aria-haspopup="menu" aria-expanded={showAttachMenu} aria-controls="malik-composer-tools">
              <Plus className="h-5 w-5" />
            </button>
            <textarea
              ref={textareaRef}
              value={prompt}
              onChange={(event) => setPrompt(event.currentTarget.value)}
              onInput={(event) => setPrompt(event.currentTarget.value)}
              onCompositionEnd={(event) => setPrompt(event.currentTarget.value)}
              onPaste={handleComposerPaste}
              onKeyDown={(event) => {
                if (petroleumMention.onKeyDown(event)) return
                // Backspace in an empty field removes the connection chip, as in ChatGPT.
                if (event.key === "Backspace" && connector && !event.currentTarget.value) { setConnector(null); return }
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault()
                  if (event.nativeEvent.isComposing) return
                  handleGuardedSubmit()
                }
              }}
              placeholder={composerPlaceholder(workspaceMode === "work" ? "Опиши задачу и нужный результат…" : "Чем я могу помочь сегодня?", researchMode, connector)}
              className="malik-composer-textarea"
            />
            <div className="malik-inline-composer__right">
              <MalikModelSelector
                selectedModelId={selectedModelId}
                plan={effectivePlan}
                onSelect={onModelChange || (() => {})}
                onOpenBilling={onOpenBilling}
                placement="top"
              />
              <span className="malik-inline-action-swap">
                {isLoading ? (
                  canStopGeneration ? (
                    <button
                      type="button"
                      onClick={onStopGeneration}
                      className="malik-inline-send"
                      data-malik-stop=""
                      aria-label="Остановить генерацию"
                      title="Остановить генерацию"
                    >
                      <Square className="h-[15px] w-[15px] fill-current" />
                    </button>
                  ) : (
                    <button type="button" disabled className="malik-inline-send" aria-label="Malik AI отвечает">
                      <Loader2 className="h-5 w-5 animate-spin" />
                    </button>
                  )
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={onOpenVoice}
                      className={cn("malik-voice-entry", prompt.trim() && "is-hidden")}
                      aria-label="Открыть голосовой режим"
                      aria-hidden={Boolean(prompt.trim())}
                      tabIndex={prompt.trim() ? -1 : 0}
                    >
                      <VoiceWaveIcon />
                    </button>
                    <button
                      type="button"
                      onClick={handleGuardedSubmit}
                      disabled={!prompt.trim() && attachments.length === 0}
                      className={cn("malik-inline-send", !prompt.trim() && attachments.length === 0 && "is-hidden")}
                      aria-label="Отправить"
                      aria-hidden={!prompt.trim() && attachments.length === 0}
                      tabIndex={prompt.trim() || attachments.length ? 0 : -1}
                    >
                      <SendHorizontal className="h-5 w-5" />
                    </button>
                  </>
                )}
              </span>
            </div>
          </div>
          <div className="malik-composer-context-row">
            <MalikChatControls
              plan={effectivePlan}
              depth={responseDepth}
              research={researchMode}
              onDepthChange={(next) => { setResponseDepth(next); saveResponseDepth(next) }}
              onResearchChange={(next) => setResearchMode(next)}
              onUpgrade={onOpenBilling}
            />
            <span>
              {workspaceMode === "work"
                ? "Фото · Видео · Файл · Документ · Сайт · Код · Анализ · Презентация"
                : <>Фото · {imageCredits ? (imageCredits.remaining > 1_000_000 ? "∞" : imageCredits.remaining) : "…"} кр. · Enter — отправить · Shift + Enter — новая строка</>}
            </span>
          </div>
          <ComposerToolMenu open={showAttachMenu} anchor={attachButtonRef.current} research={researchMode} connector={connector} onSelect={chooseTool} onClose={closeToolMenu} />
        </div>
        <p className="mt-2 hidden text-center text-xs text-zinc-600 sm:block">Malik AI может ошибаться. Проверяйте важную информацию.</p>
      </div>

      <input ref={imageInputRef} type="file" accept="image/*" multiple className="hidden" onChange={(event) => { const input = event.currentTarget; const files = input.files ? Array.from(input.files) : []; input.value = ""; void handleFiles(files) }} />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        // The whole folder is read; the digest decides what is worth sending.
        onChange={(event) => { const input = event.currentTarget; const files = input.files ? Array.from(input.files) : []; input.value = ""; void handleFolder(files) }}
      />
      <input
        ref={allInputRef}
        type="file"
        multiple
        accept="image/*,video/*,audio/*,.pdf,.docx,.xlsx,.pptx,.txt,.md,.mdx,.csv,.tsv,.json,.jsonl,.yaml,.yml,.xml,.html,.htm,.css,.js,.jsx,.ts,.tsx,.mjs,.cjs,.py,.java,.kt,.go,.rs,.rb,.php,.swift,.c,.h,.cpp,.hpp,.cs,.sql,.sh,.bash,.zsh,.ps1,.toml,.ini,.log"
        className="hidden"
        onChange={(event) => { const input = event.currentTarget; const files = input.files ? Array.from(input.files) : []; input.value = ""; void handleFiles(files) }}
      />

      <ChatLibraryPicker
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        maxSelect={Math.max(1, MAX_CHAT_ATTACHMENTS - attachments.length)}
        onSelect={async (url) => {
          const ok = await importRemoteMedia(url)
          if (!ok) throw new Error("Не удалось прикрепить файл из библиотеки")
        }}
      />
      <ChatDrawingPad
        open={drawingOpen}
        onClose={() => setDrawingOpen(false)}
        onAttach={async (file) => handleFiles([file])}
      />

      {codeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-[#1F2937] bg-[#0a0a0a] p-5">
            <h3 className="mb-3 font-black">Вставить код</h3>
            <textarea value={codeText} onChange={(event) => setCodeText(event.target.value)} className="h-72 w-full rounded-xl border border-[#1F2937] bg-black p-4 font-mono text-sm outline-none" />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setCodeModalOpen(false)} className="rounded-xl border border-[#1F2937] px-4 py-2">Отмена</button>
              <button type="button" onClick={addCodeAttachment} className="rounded-xl bg-white px-4 py-2 font-bold text-black">Добавить</button>
            </div>
          </div>
        </div>
      )}

      {urlModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-xl rounded-2xl border border-[#1F2937] bg-[#0a0a0a] p-5">
            <h3 className="mb-3 font-black">Добавить URL</h3>
            <input value={urlText} onChange={(event) => setUrlText(event.target.value)} placeholder="https://..." className="w-full rounded-xl border border-[#1F2937] bg-black p-4 outline-none" />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setUrlModalOpen(false)} className="rounded-xl border border-[#1F2937] px-4 py-2">Отмена</button>
              <button type="button" onClick={addUrlAttachment} className="rounded-xl bg-white px-4 py-2 font-bold text-black">Добавить</button>
            </div>
          </div>
        </div>
      )}

      {sheet && sheetMessage && sheetAnswer ? (
        <AnswerSheet
          key={sheet.id}
          content={stripAnswerPhotoHints(answerCardsToText(cleanResearchDisplayText(sheetAnswer.content.includes("malik-screenshot") ? splitScreenshotTutorial(sheetAnswer.content).text : sheetAnswer.content, sheetAnswer.research), { sources: sheetAnswer.research?.sources, userText: sheetRequest || undefined }))}
          streaming={Boolean(sheetMessage.isStreaming)}
          request={sheetRequest}
          auto={sheet.auto}
          onClose={closeSheet}
        />
      ) : null}
    </div>
  )
}

export default ChatView
