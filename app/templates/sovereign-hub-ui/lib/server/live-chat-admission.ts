import { canRetryChat } from "@/lib/ai/chat-stream-recovery"
import { resolveConversationIntent } from "@/lib/ai/conversation-intent"
import { layoutFixedChatBody } from "@/lib/ai/keyboard-layout"
import { detectScheduleIntent } from "@/lib/ai/schedule-intent"
import { skillChatRequest } from "@/lib/skills/chat-intent"

/** During a storage outage, only live text chat may use local admission. */
export function canUseLocalLiveChat(body: Record<string, unknown>) {
  const original = String(body.originalQuestion || body.question || body.prompt || "")
  const normalized = layoutFixedChatBody(body, original) || body
  if (!canRetryChat(normalized) || body.media_b64 || body.isCodeRequest || skillChatRequest(normalized)) return false
  const prompt = String(normalized.originalQuestion || normalized.question || normalized.prompt || "")
  const intent = resolveConversationIntent({ prompt, messages: normalized.history || normalized.messages })
  return intent.target === "text" && !intent.requiresTools && !detectScheduleIntent(prompt, "UTC")
}
