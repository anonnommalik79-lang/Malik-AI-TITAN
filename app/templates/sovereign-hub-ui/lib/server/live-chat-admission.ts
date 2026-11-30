import { canRetryChat } from "@/lib/ai/chat-stream-recovery"
import { resolveConversationIntent } from "@/lib/ai/conversation-intent"
import { layoutFixedChatBody } from "@/lib/ai/keyboard-layout"
import { detectScheduleIntent } from "@/lib/ai/schedule-intent"
import { skillChatRequest } from "@/lib/skills/chat-intent"
import { websiteIntent } from "@/lib/website/engine/intent"
import { websiteNeedsPackagedBuild } from "@/lib/website/chat-art-direction"
import { siteForgeTurn } from "@/lib/sites/forge/chat"

/** During a storage outage, only live text chat may use local admission. */
export function canUseLocalLiveChat(body: Record<string, unknown>) {
  const original = String(body.originalQuestion || body.question || body.prompt || "")
  const normalized = layoutFixedChatBody(body, original) || body
  if (!canRetryChat(normalized) || body.media_b64 || body.isCodeRequest || skillChatRequest(normalized)) return false
  const prompt = String(normalized.originalQuestion || normalized.question || normalized.prompt || "")
  const intent = resolveConversationIntent({ prompt, messages: normalized.history || normalized.messages })
  return intent.target === "text" && !intent.requiresTools && !detectScheduleIntent(prompt, "UTC")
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
