import { resolveConversationIntent } from "./conversation-intent"
import { resolveDomainPlan } from "./domain-intelligence"
import { conversationFocus } from "./conversation-focus"
import { classifyFreshness, requireEvidence } from "./freshness-intent"
import { planCodeTurn } from "./code-engine/plan"
import { isFastChatRequest } from "./request-kind"

/** Shared read-only admission plan for streaming and JSON chat. Tool lanes
 * remain responsible for their own execution, limits and receipts. */
export function planIntelligenceTurn(input: {
  prompt: string
  messages?: unknown
  domainMessages?: unknown
  attachments?: unknown
  flash?: boolean
}) {
  const { prompt, messages, attachments } = input
  const intent = resolveConversationIntent({ prompt, messages, attachments })
  const domain = resolveDomainPlan({ prompt, messages: input.domainMessages ?? messages, attachments, intent })
  const files = Array.isArray(attachments) ? attachments : undefined
  const code = planCodeTurn({ prompt, intent, attachments: files, flash: input.flash })
  const path = code?.path ?? (isFastChatRequest(prompt, files) && !intent.requiresTools && domain.evidence.web !== "required" ? "fast" : "standard")
  return { intent, domain, code, path, json: intent.target === "text" && intent.requirements.presentation === "json" }
}

export function planIntelligenceEvidence(input: {
  prompt: string
  messages?: unknown
  domain: ReturnType<typeof planIntelligenceTurn>["domain"]
  timeZone?: unknown
  now?: Date
}) {
  const { prompt, messages, domain } = input
  const focus = domain.context.followUp
    ? conversationFocus(prompt, messages)
    : { followUp: false, anchor: "", searchText: prompt, shapeText: prompt }
  const freshness = requireEvidence(
    classifyFreshness(focus.searchText, input.now ?? new Date(), input.timeZone),
    domain.evidence.safetySensitive && domain.evidence.web === "required",
  )
  return { focus, freshness }
}
