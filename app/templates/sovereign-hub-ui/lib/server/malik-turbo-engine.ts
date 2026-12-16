import "server-only"
import { ChatSseDecoder, ThinkFilter, sseFrameData, MAX_CHAT_RESULT_CHARS } from "@/lib/ai/chat-stream-contract"
import { isCodeRequest, isFastChatRequest } from "@/lib/ai/request-kind"
import { normalizeProviderTokenUsage } from "@/lib/ai/token-telemetry"
import { assessAnswerCompletion } from "@/lib/ai/answer-completion"
import { turboScientificEvidence } from "@/lib/ai/turbo-science"
import type { ExecutionReporter } from "@/lib/ai/chat-execution"
import type { MalikModelId } from "@/lib/ai/malik-models"
import type { HistoryMessage, MalikAttachment, ProviderMessage, StrictMalikResult } from "./malik-model-router"

export const TURBO_LANES = {
  chat: { provider: "munito", model: "google/gemma-4-12b", cap: 6000, context: 32768, effort: "none", daily: 4000000, timeout: 20000 },
  code: { provider: "munito", model: "qwen/qwen4-35b-a3b", cap: 20000, context: 256000, effort: "xhigh", daily: 4000000, timeout: 90000 },
  vision: { provider: "munito", model: "thinkingmachines/inkling-2-mini", cap: 7500, context: 256000, effort: "max", daily: 4000000, timeout: 90000 },
  science: { provider: "munito", model: "deepseek-ai/deepseek-v4.1-flash-1017", cap: 60000, context: 256000, effort: "max", daily: 2000000, timeout: 110000 },
  expert: { provider: "fortytwo", model: "deepseek/deepseek-v4.1-flash-1017:free", cap: 16000, context: 128000, effort: "max", daily: 4000000, timeout: 150000 },
} as const
export type TurboLane = keyof typeof TURBO_LANES
type PrivateLane = Exclude<TurboLane, "expert">
export type TurboInput = {
  modelId: MalikModelId
  prompt: string
  taskPrompt?: string
  systemPrompt: string
  history?: HistoryMessage[]
  attachments?: MalikAttachment[]
  maxTokens?: number
  reasoningEffort?: "low" | "medium" | "high"
  turboLane?: PrivateLane
  activity?: ExecutionReporter
  signal?: AbortSignal
  onToken?: (chunk: string) => void
}
type Usage = { prompt_tokens: number; completion_tokens: number; total_tokens: number }
type LaneResult = { content: string; finish: string; model: string; usage?: Usage }
type Build = (lane: PrivateLane, input: TurboInput) => ProviderMessage[]
export class TurboError extends Error {
  constructor(public code: string, message: string, public status = 503) { super(message); this.name = "TurboError" }
}
const state = { day: "", used: new Map<TurboLane, number>(), active: new Map<TurboLane, number>(), cooldown: new Map<TurboLane, number>() }
function day() {
  const today = new Date().toISOString().slice(0, 10)
  if (state.day !== today) { state.day = today; state.used.clear() }
}
function reserve(lane: TurboLane, tokens: number) {
  day()
  if ((state.cooldown.get(lane) || 0) > Date.now()) throw new TurboError("TURBO_COOLDOWN", "Движок временно недоступен.", 429)
  if ((state.active.get(lane) || 0) >= 2) throw new TurboError("TURBO_BUSY", "Движок занят.", 429)
  const used = state.used.get(lane) || 0
  if (used + tokens > TURBO_LANES[lane].daily) throw new TurboError("TURBO_QUOTA", "Лимит движка исчерпан.", 429)
  const reservedDay = state.day
  state.used.set(lane, used + tokens)
  state.active.set(lane, (state.active.get(lane) || 0) + 1)
  return (actual?: number) => {
    day()
    if (state.day === reservedDay && typeof actual === "number" && Number.isFinite(actual) && actual >= 0) state.used.set(lane, Math.max(0, (state.used.get(lane) || 0) - tokens + actual))
    state.active.set(lane, Math.max(0, (state.active.get(lane) || 1) - 1))
  }
}
export function classifyTurbo(input: Pick<TurboInput, "prompt" | "taskPrompt" | "attachments" | "turboLane">): PrivateLane {
  const p = input.taskPrompt || input.prompt
  if (input.attachments?.some(a => a.kind === "image" || a.mime?.startsWith("image/"))) return "vision"
  if (input.turboLane) return input.turboLane
  if (isCodeRequest(p)) return "code"
  if (/\b(?:integral|equation|physics|chemistry|derivative|proof|mathematics|calculate|reasoning)\b|интеграл|уравнен|производн|физик|хими|математ|вычисл|рассчита|орбит|астроном|докажи|логическ|аналитик|исследован|стратеги|есеп|теңдеу|туынды|дәлелде/iu.test(p)) return "science"
  return isFastChatRequest(p) || p.length < 450 ? "chat" : "science"
}
function usageOf(u: unknown): Usage | undefined {
  const usage = normalizeProviderTokenUsage(u)
  if (!usage || usage.inputTokens === undefined || usage.outputTokens === undefined) return undefined
  return { prompt_tokens: usage.inputTokens, completion_tokens: usage.outputTokens, total_tokens: usage.totalTokens }
}
function cooldown(lane: TurboLane, status: number, headers: Headers) {
  const raw = headers.get("retry-after")
  const sec = raw === null ? NaN : Number(raw)
  const date = raw ? Date.parse(raw) - Date.now() : NaN
  const ms = Number.isFinite(sec) ? sec * 1000 : Number.isFinite(date) ? date : status === 429 ? 60000 : status === 401 || status === 403 ? 300000 : 15000
  state.cooldown.set(lane, Date.now() + Math.max(1000, Math.min(300000, ms)))
}
async function callLane(lane: TurboLane, messages: ProviderMessage[], budget: number, signal: AbortSignal | undefined, emit: ((s: string) => void) | undefined, fetcher: typeof fetch, effort: TurboInput["reasoningEffort"] = "medium", activity?: ExecutionReporter): Promise<LaneResult> {
  const cfg = TURBO_LANES[lane]
  const key = process.env[cfg.provider === "munito" ? "MUNITO_API_KEY" : "FORTYTWO_API_KEY"]?.trim()
  if (!key) throw new TurboError("TURBO_KEY_MISSING", "API движка не настроен.")
  signal?.throwIfAborted()
  const estimate = Math.max(1, Math.ceil(JSON.stringify(messages).length / 2))
  const max_tokens = Math.floor(Math.min(budget, cfg.cap, cfg.context - estimate))
  if (max_tokens < 1) throw new TurboError("TURBO_BUDGET", "Недостаточно токенов.", 429)
  const release = reserve(lane, estimate + max_tokens)
  const controller = new AbortController()
  const abort = () => controller.abort(signal?.reason)
  signal?.addEventListener("abort", abort, { once: true })
  if (signal?.aborted) abort()
  const timer = setTimeout(() => controller.abort(), cfg.timeout)
  const stream = !!emit
  const level = lane === "chat" ? "none" : effort === "high" ? cfg.effort : effort === "low" ? "low" : "high"
  const step = activity?.start("Специалист Turbo: " + lane, "model", "turbo." + lane, { maxTokens: max_tokens, effort: level })
  let retries = 0
  let actual: Usage | undefined
  let content = "", finish = "", model: string = cfg.model
  const filter = new ThinkFilter()
  const append = (chunk: string) => {
    const clean = filter.push(chunk)
    if (!clean) return
    if (content.length + clean.length > MAX_CHAT_RESULT_CHARS) throw new TurboError("TURBO_SIZE", "Ответ слишком велик.")
    content += clean
    emit?.(clean)
  }
  try {
    const endpoint = cfg.provider === "munito" ? "https://api.munito.ai/inference/v1/chat/completions" : "https://api.fortytwo.network/v1/chat/completions"
    const send = (baseline: boolean) => fetcher(endpoint, {
      method: "POST", signal: controller.signal, redirect: "error",
      headers: { authorization: "Bearer " + key, "content-type": "application/json", ...(cfg.provider === "munito" ? {"munito-service-tier":"flex"} : {}) },
      body: JSON.stringify({ model: cfg.model, messages,
        max_tokens: baseline ? Math.min(max_tokens, 8192) : max_tokens,
        stream: baseline ? false : stream,
        ...(!baseline && cfg.provider === "munito" ? { reasoning_effort: level, ...(stream ? {stream_options:{include_usage:true}} : {}) } : {}),
      }),
    })
    let response = await send(false)
    // Optional parameters/large budgets can fail even when the base API works.
    // Retry once only before any visible text, with the previously smoke-tested JSON contract.
    if ([400, 422, 503].includes(response.status)) {
      const waitHeader = response.headers.get("retry-after")
      const waitMs = waitHeader == null ? 0 : /^\d+(?:\.\d+)?$/.test(waitHeader) ? Number(waitHeader) * 1000 : Math.max(0, Date.parse(waitHeader) - Date.now())
      // Long retry windows must switch lanes instead of tying up the whole chat.
      if (waitHeader && (!Number.isFinite(waitMs) || waitMs > 2000)) {
        cooldown(lane, response.status, response.headers)
        await response.body?.cancel().catch(() => {})
        throw new TurboError("TURBO_UPSTREAM", "Движок временно занят.", response.status)
      }
      if (response.status === 503) await new Promise<void>((resolve, reject) => {
        const stop = () => { clearTimeout(delay); controller.signal.removeEventListener("abort", stop); reject(controller.signal.reason) }
        const delay = setTimeout(() => { controller.signal.removeEventListener("abort", stop); resolve() }, Math.max(waitMs || 0, 250 + Math.random() * 250))
        controller.signal.addEventListener("abort", stop, { once: true })
        if (controller.signal.aborted) stop()
      })
      retries++
      console.warn("[TURBO] baseline retry", JSON.stringify({lane, provider:cfg.provider, model:cfg.model, status:response.status}))
      await response.body?.cancel().catch(() => {})
      signal?.throwIfAborted()
      response = await send(true)
    }
    if (!response.ok) {
      cooldown(lane, response.status, response.headers)
      console.warn("[TURBO] upstream failure", JSON.stringify({lane, provider:cfg.provider, model:cfg.model, status:response.status}))
      await response.body?.cancel().catch(() => {})
      throw new TurboError("TURBO_UPSTREAM", "Движок недоступен (HTTP " + response.status + ").", response.status)
    }
    if (response.headers.get("content-type")?.includes("text/event-stream")) {
      const reader = response.body?.getReader()
      if (!reader) throw new TurboError("TURBO_EMPTY", "Пустой поток.")
      const decoder = new ChatSseDecoder()
      try {
        while (true) {
          const part = await reader.read()
          for (const frame of decoder.frames(part.value, part.done)) {
            const data = sseFrameData(frame)
            if (!data || data === "[DONE]") continue
            const payload = JSON.parse(data)
            if (payload.error) throw new TurboError("TURBO_STREAM_ERROR", "Ошибка потока провайдера.")
            if (typeof payload.model === "string") model = payload.model
            if (payload.usage) actual = usageOf(payload.usage)
            const c = payload.choices?.[0]
            if (typeof c?.delta?.content === "string") append(c.delta.content)
            if (typeof c?.finish_reason === "string") finish = c.finish_reason
          }
          if (part.done) break
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
    } else {
      const payload = await response.json()
      if (payload.error) throw new TurboError("TURBO_UPSTREAM", "Ошибка ответа провайдера.")
      if (typeof payload.model === "string") model = payload.model
      const c = payload.choices?.[0]
      if (typeof c?.message?.content === "string") append(c.message.content)
      finish = c?.finish_reason || ""
      if (payload.usage) actual = usageOf(payload.usage)
    }
    const tail = filter.flush()
    if (tail) { content += tail; emit?.(tail) }
    signal?.throwIfAborted()
    if (!content.trim()) throw new TurboError("TURBO_EMPTY", "Движок не вернул ответ.")
    console.info("[TURBO] lane completed", JSON.stringify({lane, provider:cfg.provider, model, finish, usage:actual ?? null}))
    activity?.finish(step, { provider: cfg.provider, model, finish, retries, usage: actual ?? null })
    return { content, finish, model, usage: actual }
  } catch (error) {
    const code = error instanceof TurboError ? error.code : "TURBO_NETWORK_OR_TIMEOUT"
    activity?.finish(step, { provider: cfg.provider, model, retries, code, ...(error instanceof TurboError ? { status: error.status } : {}) }, signal?.aborted ? "cancelled" : "failed", code)
    // Preserve an already delivered prefix; do not replace it with a new answer.
    if (!signal?.aborted && emit && content.trim()) return { content, finish: "interrupted", model, usage: actual }
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", abort)
    release(actual?.total_tokens)
  }
}
const sumUsage = (a?: Usage, b?: Usage): Usage | undefined => a && b ? ({ prompt_tokens:a.prompt_tokens+b.prompt_tokens, completion_tokens:a.completion_tokens+b.completion_tokens, total_tokens:a.total_tokens+b.total_tokens }) : undefined
export async function runMalikTurbo(input: TurboInput, build: Build, fetcher: typeof fetch = fetch): Promise<StrictMalikResult> {
  const started = Date.now()
  const primary = classifyTurbo(input)
  const requested = Number(input.maxTokens)
  const budget = Math.max(1, Math.min(60000, Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : primary === "chat" ? 4000 : 12000))
  const evidence = primary === "science" ? turboScientificEvidence(input.taskPrompt || input.prompt) : undefined
  if (evidence) {
    const receipt = input.activity?.start("Орбитальная механика: проверенные вычисления", "code", "turbo.physics")
    input.activity?.finish(receipt, { verified: true, method: "Newtonian two-body calculation; conditional circular initial orbit" })
    input = { ...input, systemPrompt: input.systemPrompt + "\n\n" + evidence }
  }
  const deadline = AbortSignal.timeout(primary === "chat" ? 28000 : 155000)
  const turnSignal = input.signal ? AbortSignal.any([input.signal, deadline]) : deadline
  // Fortytwo free terms permit training use. Never forward user inputs, drafts,
  // history, attachments or retrieved context to that provider by default.
  // It remains an isolated, opt-in public benchmark lane until privacy consent is wired.
  const candidates: PrivateLane[] = primary === "vision" ? ["vision", "science"] : primary === "code" ? ["code", "science"] : primary === "science" ? ["science", "code"] : ["chat", "code"]
  let last: unknown
  for (const lane of candidates) {
    input.signal?.throwIfAborted()
    if (deadline.aborted) break
    let wrote = false
    try {
      const messages = build(lane, input)
      // Code/game/site pipelines already run dedicated verification. Do not rewrite their structured output.
      const deep = primary === "science" && input.reasoningEffort !== "low" && lane === primary && budget >= 2400 && !input.turboLane
      const draftBudget = deep ? Math.floor(budget * 0.65) : budget
      const answer = await callLane(lane, messages, draftBudget, turnSignal, deep || !input.onToken ? undefined : (s) => { wrote = true; input.onToken?.(s) }, fetcher, input.reasoningEffort, input.activity)
      let final = answer
      let finalLane: PrivateLane = lane
      let usage = answer.usage
      if (deep && answer.finish === "stop") {
        // Review only when requested depth allows it. Critic is advisory, not proof.
        try {
          const reviewLane = lane === "code" ? "science" : "code"
          const review = await callLane(reviewLane, [...messages, {role:"assistant",content:answer.content}, {role:"user",content:"Independently verify the preceding draft against the original task. Return a corrected, complete final answer only. Do not invent tests or evidence."}], budget - draftBudget, turnSignal, undefined, fetcher, "medium", input.activity)
          usage = sumUsage(usage, review.usage)
          if (review.finish === "stop" && !assessAnswerCompletion(review.content, {interrupted:false, finishReason:review.finish}) && review.content.length >= answer.content.length * 0.65) { final = review; finalLane = reviewLane }
        } catch { input.signal?.throwIfAborted() }
      }
      if (deep) input.onToken?.(final.content)
      const incomplete = assessAnswerCompletion(final.content, { interrupted: final.finish !== "stop" && final.finish !== "length", finishReason: final.finish })
      return { content:final.content, provider:TURBO_LANES[finalLane].provider, model:final.model, selectedModelId:input.modelId, latencyMs:Date.now()-started, usage,
        ...(incomplete ? { incomplete } : {}) }
    } catch (error) {
      input.signal?.throwIfAborted()
      console.warn("[TURBO] lane failed", JSON.stringify({lane, provider:TURBO_LANES[lane].provider, model:TURBO_LANES[lane].model, code:error instanceof TurboError ? error.code : "NETWORK_OR_TIMEOUT"}))
      if (wrote) throw new TurboError("TURBO_PARTIAL", "Поток ответа прерван; повторный поток не запускается.")
      last = error
      if (error instanceof TurboError && [401, 403, 402].includes(error.status)) break
    }
  }
  throw last instanceof TurboError ? last : new TurboError("TURBO_UNAVAILABLE", "Все подходящие движки Turbo недоступны.")
}
