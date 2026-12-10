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

/** During a storage outage, only live text chat may use local admission. */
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
  if (!isStructuredNonMediaRequest(prompt) || /^\s*[/@]/u.test(prompt) || websiteIntent(prompt) || explicitlyRequestsPackagedProject(prompt) || selfBuildIntent(prompt) || detectScheduleIntent(prompt, "UTC")) return false
  if (/(?:опубликуй|разверни|отправь|удали|купи|оплати|забронируй|деплой|deploy|publish|delete|purchase|book\s|send\s)/iu.test(prompt)) return false
  const intent = resolveConversationIntent({ prompt, messages: normalized.history || normalized.messages })
  return !intent.clarification && !intent.requiresFreshData && !intent.requirements.format && ["text", "code"].includes(intent.target)
}


/** New browser games are returned as a single HTML preview, not as saved
 * projects. Allow them in the open chat during a storage outage. Edits,
 * packaged builds, uploads and actions still need durable admission. */
export function canUseLocalBrowserGameChat(body: Record<string, unknown>) {
  if ((body.workspaceMode != null && body.workspaceMode !== "chat") || body.selectedSkillId || body.actionPlan || body.toolCalls ||
      body.superflow || body.isToolRequest || body.media_b64 || (Array.isArray(body.attachments) && body.attachments.length)) return false
  const original = String(body.originalQuestion || body.prompt || body.message || body.question || "")
  const normalized = layoutFixedChatBody(body, original) || body
  const prompt = String(normalized.originalQuestion || normalized.prompt || normalized.message || normalized.question || "").trim()
  if (!isSoftwareCreationRequest(prompt) || /^[/@]/u.test(prompt) || explicitlyRequestsPackagedProject(prompt) ||
      selfBuildIntent(prompt) || detectScheduleIntent(prompt, "UTC")) return false
  if (/(?:опублик|разверн|отправ|удал|покуп|купи|оплат|заброни|деплой|репозитори|github|сервер|deploy|publish|delete|purchase|book\s|send\s|package|archive|upload|server|жарияла|жібер|жүкте)/iu.test(prompt)) return false
  const intent = resolveConversationIntent({ prompt, messages: normalized.messages || normalized.history })
  return !intent.clarification && !intent.requiresFreshData && ["text", "code"].includes(intent.target) &&
    (!intent.requirements.format || intent.requirements.format === "html") &&
    gameStudioTurn(prompt, { messages: normalized.messages || normalized.history })?.kind === "new"
}
