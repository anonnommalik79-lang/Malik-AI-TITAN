import "server-only"
import { codeFences } from "@/lib/ai/code-fences"
import { instructionText } from "@/lib/ai/conversation-intent"
import { planIntelligenceTurn } from "@/lib/ai/intelligence-engine"
import { conversationHistorySource } from "@/lib/ai/conversation-history"
import { selectsMalikFlash } from "@/lib/ai/malik-models"
import type { ExecutionReporter } from "@/lib/ai/chat-execution"
import type { AnswerIncomplete } from "@/lib/ai/answer-completion"
import type { CodeVerification } from "./review"

type Draft = { content: string; provider: string; incomplete?: AnswerIncomplete; usage?: unknown; usedWeb?: boolean }
type Options<T extends Draft> = {
  prompt: string
  body: { attachments?: unknown[]; maxTokens?: unknown; model?: unknown; modelId?: unknown }
  maxTokens?: number
  authenticated?: boolean
  activity?: ExecutionReporter
  signal?: AbortSignal
  allowRepair?: boolean
  generate: (budget?: number, hold?: boolean) => Promise<T>
  fromSource?: (content: string) => T
  repair?: (input: { budget: number; prompt: string; signal: AbortSignal }) => Promise<T>
}

export async function runChatCodeEngine<T extends Draft>(input: Options<T>): Promise<T & { codeVerification?: CodeVerification }> {
  const { body, prompt, signal, activity } = input
  const { code: plan } = planIntelligenceTurn({ prompt, messages: conversationHistorySource(body), attachments: body.attachments, flash: selectsMalikFlash(body) })
  if (!plan || plan.action === "explain") return input.generate(input.maxTokens)
  const requested = Number(body.maxTokens)
  const explicitMax = Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : undefined
  const cap = Math.min(input.maxTokens ?? Infinity, explicitMax ?? Infinity)
  const reserve = input.allowRepair && input.repair && plan.repair && cap >= 1500 && Number.isFinite(cap) ? Math.floor(cap / 3) : 0
  const nextCap = reserve ? cap - reserve : input.maxTokens
  const lines = plan.action === "execute" ? prompt.replace(/\r\n?/g, "\n").split("\n") : []
  const promptFences = lines.length ? codeFences(prompt).filter(block => block.closed) : []
  const stdinBlock = promptFences.find(block => /^stdin$/iu.test(block.info))
  const inputBlocks = promptFences.filter(block => block !== stdinBlock && !/^stdin$/iu.test(block.info))
  const instructions = instructionText(prompt)
  const executeAsProvided = Boolean(input.fromSource && inputBlocks.length && plan.action === "execute")
    && /^(?:(?:please|пожалуйста)\s+)?(?:run|execute|запусти|выполни|іске\s+қос)(?!\p{L})/iu.test(instructions)
    && !/(?:fix|repair|patch|rewrite|исправь|почини|перепиши|түзет)(?!\p{L})/iu.test(instructions)
  const supplied = executeAsProvided ? inputBlocks.map(block => lines.slice(block.start, block.end + 1).join("\n")).join("\n\n") : undefined
  const draft = supplied ? input.fromSource!(supplied) : await input.generate(nextCap, reserve > 0 || plan.action === "execute")
  if (draft.incomplete || /safety|evidence-gate|unavailable|plugin|game-studio|document-export|^live-evidence$/.test(draft.provider)) return draft

  const { reviewCodeAnswer } = await import("./review")
  return reviewCodeAnswer({
    prompt, plan, answer: draft, signal, activity, authenticated: input.authenticated, stdin: stdinBlock?.source,
    repair: reserve && input.repair && !draft.usedWeb && !supplied ? async (answer, diagnostics, repairSignal) => {
      // Never truncate part of an existing source file just to fit a repair.
      if (answer.content.length > 24_000) return answer
      const repairPrompt = [
        "Fix only the reported syntax or project errors in the draft below. Return the complete corrected answer.",
        "Preserve the same language, requested behavior, files, filenames and untouched files. Keep the same fenced blocks. Do not claim execution or testing.",
        `Original request:\n${prompt}`,
        `Code verification diagnostics:\n${diagnostics.join("\n")}`,
        `Draft:\n${answer.content}`,
      ].join("\n\n")
      return input.repair!({ budget: reserve, prompt: repairPrompt, signal: repairSignal })
    } : undefined,
  })
}
