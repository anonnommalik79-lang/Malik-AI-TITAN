import { canRetryChat } from "@/lib/ai/chat-stream-recovery"
import { resolveConversationIntent } from "@/lib/ai/conversation-intent"
import { layoutFixedChatBody } from "@/lib/ai/keyboard-layout"
import { detectScheduleIntent } from "@/lib/ai/schedule-intent"
import { skillChatRequest } from "@/lib/skills/chat-intent"
import { websiteIntent } from "@/lib/website/engine/intent"
import { websiteNeedsPackagedBuild } from "@/lib/website/chat-art-direction"
import { siteForgeTurn } from "@/lib/sites/forge/chat"
import { isSoftwareCreationRequest, isStructuredNonMediaRequest } from "@/lib/ai/artifact-intent"
import { explicitlyRequestsPackagedProject } from "@/lib/chat-code-routing"
import { selfBuildIntent } from "@/lib/selfbuild/intent"
import { gameStudioTurn } from "@/lib/games/chat"

/** Plain text can use local admission during a storage outage. */
export function canUseLocalLiveChat(body: Record<string, unknown>) {
  const original = String(body.originalQuestion || body.question || body.prompt || "")
  const normalized = layoutFixedChatBody(body, original) || body
  if (!canRetryChat(normalized) || body.media_b64 || body.isCodeRequest || skillChatRequest(normalized)) return false
  const prompt = String(normalized.originalQuestion || normalized.question || normalized.prompt || "")
  const intent = resolveConversationIntent({ prompt, messages: normalized.history || normalized.messages })
  // A text answer may need fresh web data («новости за неделю»). That research
  // is read-only, so it still streams live while durable storage is down - it
  // is only not resumable after the tab closes. For a text target
  // requiresTools means exactly that; anything that changes state (Work,
  // media, code, sites, schedules) stays durable-only.
  return intent.target === "text" && !detectScheduleIntent(prompt, "UTC")
}

/** New, self-contained website previews have no durable project dependency.
 * Never use this for a packaged build, an edit, publishing, uploads or Work. */
export function canUseLocalWebsiteChat(body: Record<string, unknown>) {
  const original = String(body.originalQuestion || body.question || body.prompt || "")
  const normalized = layoutFixedChatBody(body, original) || body
  const prompt = String(normalized.originalQuestion || normalized.question || normalized.prompt || "")
  if (normalized.workspaceMode === "work" || normalized.actionPlan || normalized.toolCalls || normalized.superflow || normalized.isToolRequest || normalized.media_b64 || skillChatRequest(normalized)) return false
  if (Array.isArray(normalized.attachments) && normalized.attachments.length) return false
  if (!prompt.trim() || /^\s*[/@]/u.test(prompt) || /(?:опубликуй|публикаци|разверни|отправь|удали|купи|оплати|забронируй|деплой|deploy|publish|delete|purchase|book\s|send\s)/iu.test(prompt)) return false
  if (websiteIntent(prompt) !== "create" || websiteNeedsPackagedBuild(prompt) || detectScheduleIntent(prompt, "UTC")) return false
  if (siteForgeTurn(prompt, { messages: normalized.history || normalized.messages })?.kind === "edit") return false
  const intent = resolveConversationIntent({ prompt, messages: normalized.history || normalized.messages })
  return !intent.clarification && ["text", "website", "code"].includes(intent.target) && (!intent.requirements.format || intent.requirements.format === "html")
}


/** Pasted educational/code exercises can return plain text without a durable job.
 * No files, external actions, execution tools, or Work are admitted here. */
export function canUseLocalInlineCodeChat(body: Record<string, unknown>) {
  const original = String(body.originalQuestion || body.question || body.prompt || "")
  const normalized = layoutFixedChatBody(body, original) || body
  const prompt = String(normalized.originalQuestion || normalized.question || normalized.prompt || "")
  if (normalized.workspaceMode === "work" || normalized.isProjectRequest || normalized.forceCanvas || normalized.actionPlan || normalized.toolCalls || normalized.superflow || normalized.isToolRequest || normalized.media_b64 || skillChatRequest(normalized)) return false
  if (Array.isArray(normalized.attachments) && normalized.attachments.length) return false
  if (/^\s*[/@]/u.test(prompt) || websiteIntent(prompt) || explicitlyRequestsPackagedProject(prompt) || selfBuildIntent(prompt) || detectScheduleIntent(prompt, "UTC")) return false
  if (/(?:опубликуй|разверни|отправь|удали|купи|оплати|забронируй|деплой|deploy|publish|delete|purchase|book\s|send\s)/iu.test(prompt)) return false
  const intent = resolveConversationIntent({ prompt, messages: normalized.history || normalized.messages })
  const inlineCode = intent.target === "code" && !isSoftwareCreationRequest(prompt) &&
    /(?:напиши|покажи|приведи|дай|исправь|write|show|fix|implement)\s+.{0,100}(?:код|функци|скрипт|пример|code|function|script|example)/iu.test(prompt) &&
    !/(?:запусти|выполни\s+код|сохрани|файл|репозитор|терминал|\b(?:execute|run|save|file|repository|terminal)\b)/iu.test(prompt)
  return (isStructuredNonMediaRequest(prompt) || inlineCode) && !intent.clarification && !intent.requiresFreshData &&
    !intent.requirements.format && ["text", "code"].includes(intent.target)
}

/** A read-only request using bytes/text already included in the chat POST.
 * This is admission to one foreground response, NOT permission to replay it,
 * create a durable artifact, use an external service action or bypass quotas.
 */
export function canUseLocalAttachmentChat(body: Record<string, unknown>) {
  const original = String(body.originalQuestion || body.question || body.prompt || body.message || "")
  const normalized = layoutFixedChatBody(body, original) || body
  const prompt = String(normalized.originalQuestion || normalized.question || normalized.prompt || normalized.message || "")
  if (normalized.workspaceMode === "work" || normalized.isProjectRequest || normalized.forceCanvas ||
      normalized.actionPlan || normalized.toolCalls || normalized.superflow || normalized.isToolRequest ||
      normalized.media_b64 || normalized.selectedSkillId || skillChatRequest(normalized)) return false
  const attachments = normalized.attachments
  if (!Array.isArray(attachments) || !attachments.length || attachments.length > 12) return false
  if (!prompt.trim() || /^\s*[/@]/u.test(prompt) || detectScheduleIntent(prompt, "UTC")) return false
  // Read-only intent must be explicit. Do not use this for media generation,
  // edits, export requests, agent actions, uploads by URL, or project builds.
  if (!/(?:что\s+(?:на|в)\s+|проанализ|анализ|разбер|расскаж|объясн|опиш|опис|прочит|читай|перевед|перевод|извлек|извлеч|распознай|распозна|сравни|суммир|кратк|ответь|реши|посчитай|транскриб|расшифру|расшифров|\b(?:analy[sz]e|describe|read|summari[sz]e|extract|translate|transcribe|explain|compare|what|identify|calculate|solve)\b|талда|түсіндір|сипатта|оқы|аудар|суретте|есепте)/iu.test(prompt)) return false
  if (/(?:опубликуй|отправь|удали|купи|оплати|забронируй|разверни|сохрани\s+в|создай\s+(?:файл|проект|презентац|сайт)|сгенерируй|нарисуй|смонтируй|отредактируй|\b(?:deploy|publish|delete|purchase|book|send|upload|generate|render|export)\b)/iu.test(prompt)) return false
  if (websiteIntent(prompt) === "create" || explicitlyRequestsPackagedProject(prompt) || selfBuildIntent(prompt)) return false
  if (!attachments.every(item => {
    if (!item || typeof item !== "object") return false
    const a = item as Record<string, unknown>
    const mime = typeof a.mime === "string" ? a.mime.toLowerCase() : ""
    const name = typeof a.name === "string" ? a.name : ""
    const kind = typeof a.kind === "string" ? a.kind : ""
    const url = typeof a.url === "string" ? a.url : ""
    if (url && !/^(?:data:|blob:)/i.test(url)) return false
    if (kind === "url" || kind === "folder") return false
    if (!/^(?:image\/|audio\/|video\/|text\/|application\/(?:pdf|json|xml|vnd\.openxmlformats-officedocument\.))/i.test(mime) &&
        !/\.(?:pdf|png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav|m4a|ogg|flac|txt|md|csv|json|docx|xlsx|pptx|py|js|ts|html|css|log)$/i.test(name) &&
        !["image", "video", "audio", "document"].includes(kind)) return false
    return (typeof a.base64 === "string" && Boolean(a.base64.trim())) ||
      (typeof a.text === "string" && Boolean(a.text.trim())) || /^data:[^;,]+;base64,[A-Za-z0-9+/=\s]+$/i.test(url)
  })) return false
  const intent = resolveConversationIntent({ prompt, messages: normalized.history || normalized.messages, attachments })
  return intent.target === "text" && intent.action !== "stop" && intent.action !== "export" && !intent.clarification
}

/** A new self-contained game can be streamed while turn storage is unavailable. */
export function canUseLocalGameChat(body: Record<string, unknown>) {
  const original = String(body.originalQuestion || body.question || body.prompt || "")
  const normalized = layoutFixedChatBody(body, original) || body
  const prompt = String(normalized.originalQuestion || normalized.question || normalized.prompt || "")
  if (normalized.workspaceMode === "work" || normalized.actionPlan || normalized.toolCalls || normalized.superflow
      || normalized.isToolRequest || normalized.media_b64 || normalized.selectedSkillId || skillChatRequest(normalized)) return false
  if (/^\s*[/@]/u.test(prompt) || /(?:опубликуй|выложи|разверни|отправь|удали|купи|оплати|забронируй|деплой|github|git\s+push|deploy|publish|delete|purchase|book\s|send\s)/iu.test(prompt)) return false
  if (explicitlyRequestsPackagedProject(prompt) || selfBuildIntent(prompt) || detectScheduleIntent(prompt, "UTC")) return false
  return gameStudioTurn(prompt, {
    messages: normalized.messages || normalized.history,
    attachments: normalized.attachments,
  })?.kind === "new"
}

/** Shared server policy for authenticated, foreground-only answers. */
export function canUseLocalForegroundChat(body: Record<string, unknown>) {
  return canUseLocalLiveChat(body) || canUseLocalWebsiteChat(body) ||
    canUseLocalInlineCodeChat(body) || canUseLocalAttachmentChat(body) || canUseLocalGameChat(body)
}
