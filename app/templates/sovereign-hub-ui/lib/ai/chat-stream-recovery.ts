import { requiresCodeDelivery } from "./code-engine/plan"
import { briefNeedsDeep } from "./brief-quality"
import { chatAnswerDeadline } from "./chat-deadline"
import { answerRevises } from "./answer-completion"
import { chatCompletionError, isChatStoppedByUser, ChatSseDecoder, ChatTextBuffer, parseChatSseFrame } from "./chat-stream-contract"
import { resolveConversationIntent } from "./conversation-intent"
import { usesMalikFlashBrowser } from "./malik-models"
import { flashGoogleIntent } from "./malik-flash-intent"
import { chatHttpErrorMessage } from "./errors"
import { detectScheduleIntent } from "./schedule-intent"

/** Recover a saved turn before repeating a read-only question. Never replay actions. */
type RecoveryOptions = {
  fetcher?: typeof fetch
  onRecovery?: () => void
  /** Pause between reads of the saved server turn after the live stream broke. */
  pollMs?: number
  /** How long a still-running server turn is awaited after the live stream broke. */
  recoveryMs?: number
  /** Ceiling for the first words while the server keeps proving it is alive. */
  firstTextMs?: number
  /** Silence limit: no byte at all from the server for this long means the connection is gone. */
  idleMs?: number
}

export type ChatStreamTimings = { firstTextMs: number; idleMs: number; recoveryMs: number; headersMs: number }

/**
 * How long the browser waits, and for what.
 *
 * The server sends a heartbeat every 15 seconds for as long as it is working,
 * so liveness is measured as silence - time since the last byte - rather than
 * as time to the first word. A large prompt can keep MalikLLM MAX thinking for
 * over a minute before it writes (its own first-token window is 75-150 s);
 * the old fixed 60-second first-text cutoff gave up on requests that were
 * alive and about to answer, then showed «Сервис ответа временно недоступен».
 *
 * `firstTextMs` is only a ceiling for a server that keeps beating but never
 * writes. For a text answer the server promises to finish by its hard
 * deadline (lib/ai/chat-deadline.ts, the slowest kind - code - assumed here),
 * so the server always finishes first and reports its real result.
 */
export function chatStreamTimings(body: Record<string, unknown>): ChatStreamTimings {
  if (usesMalikFlashBrowser(body.model) && !body.isProjectRequest && !body.isCodeRequest) {
    return { firstTextMs: 125_000, idleMs: 60_000, recoveryMs: 125_000, headersMs: 115_000 }
  }
  const retryable = canRetryChat(body)
  const prompt = String(body.originalQuestion || body.question || body.prompt || "")
  const largeBrief = briefNeedsDeep(prompt)
  // Silence detection remains unchanged, so a dead server still fails quickly.
  // A game says nothing until it is built and has run: wait past the server's game deadline.
  const game = /(?<!\p{L})(?:игр\p{L}*|game\p{L}*|ойын\p{L}*)(?!\p{L})/iu.test(prompt)
  const firstTextMs = retryable ? chatAnswerDeadline({ code: true, deep: largeBrief, game }).hardMs + 60_000 : 14 * 60_000
  return {
    firstTextMs,
    // Three missed heartbeats and then some; a large prompt gets more slack
    // for a server that is busy preparing it.
    idleMs: largeBrief ? 90_000 : 60_000,
    // After a broken connection the server keeps working (its stream is teed
    // into durable storage), so wait for that answer rather than duplicate it.
    recoveryMs: largeBrief ? 8 * 60_000 : 5 * 60_000,
    // Response headers come back as soon as the request is admitted.
    headersMs: retryable ? Math.min(firstTextMs, 120_000) : firstTextMs,
  }
}

export function canRetryChat(body: unknown): boolean {
  if (!body || typeof body !== "object") return false
  const request = body as Record<string, unknown>
  if (request.isProjectRequest || request.forceCanvas || request.workspaceMode === "work") return false
  // Never launch duplicate provider work for attachments or real-world tools.
  if (Array.isArray(request.attachments) && request.attachments.length) return false
  if (request.actionPlan || request.toolCalls || request.superflow || request.isToolRequest) return false
  const prompt = String(request.originalQuestion || request.question || request.prompt || "")
  // The scheduler commits before its acknowledgement is sent. Losing that
  // stream is not permission to create the same task again.
  if (detectScheduleIntent(prompt)) return false
  // A generated file/image/site is a charged side effect too. Recover its
  // stable turn; never replay the provider because a connection was lost.
  if (requiresCodeDelivery(prompt) || resolveConversationIntent({ prompt }).target !== "text") return false
  return Boolean(prompt.trim()) && !/^\s*\//u.test(prompt)
    && !/(?:отправь|опубликуй|удали|купи|оплати|забронируй|разверни|deploy|publish|delete|purchase|book\s|send\s)/iu.test(prompt)
}

function abortError() { return new DOMException("Chat stopped", "AbortError") }
function isAbort(error: unknown, signal?: AbortSignal | null) {
  // The person's Stop is a cancellation, not a dropped line to recover from.
  return Boolean(signal?.aborted || (error as Error)?.name === "AbortError" || isChatStoppedByUser(error))
}
function wait(ms: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(abortError()) }
    const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve() }, ms)
    if (signal?.aborted) stop()
    else signal?.addEventListener("abort", stop, { once: true })
  })
}

class DeadlineError extends Error {
  constructor() { super("Chat transport deadline"); this.name = "DeadlineError" }
}

async function within<T>(promise: Promise<T>, ms: number, signal?: AbortSignal | null): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  let abort = () => {}
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError()), Math.max(1, ms))
    abort = () => reject(abortError())
    signal?.addEventListener("abort", abort, { once: true })
    if (signal?.aborted) abort()
  })
  try { return await Promise.race([promise, timeout]) }
  finally { clearTimeout(timer!); signal?.removeEventListener("abort", abort) }
}

/** What the person reads when an answer could not be delivered. Always a reason, never a shrug. */
export const CHAT_FAILURE_TEXT = {
  silent: "Связь с сервером прервалась, и ответ не удалось восстановить. Нажмите «Перегенерировать», чтобы повторить.",
  cut: "Соединение оборвалось до ответа, и восстановить его не удалось. Нажмите «Перегенерировать», чтобы повторить.",
  tooLong: "Модель так и не начала писать ответ. Попробуйте ещё раз или разделите запрос на части.",
  stuck: "Сервер слишком долго не отдаёт готовый ответ. Нажмите «Перегенерировать», чтобы повторить.",
  partial: "Ответ сохранён частично: соединение оборвалось, а продолжение получить не удалось.",
  noStream: "Сервер ответил без потока данных. Нажмите «Перегенерировать», чтобы повторить.",
}

function httpFailureText(status: number) {
  if (status === 401 || status === 403) return "Проверьте доступ к аккаунту."
  if (status === 429) return "Доступный лимит запросов исчерпан."
  if (status === 502 || status === 503 || status === 504) return `Сервер Malik AI сейчас перезапускается или перегружен (HTTP ${status}). Нажмите «Перегенерировать» через несколько секунд.`
  return `Сервер вернул ошибку HTTP ${status}. Нажмите «Перегенерировать», чтобы повторить.`
}

export async function fetchRecoverableChat(input: RequestInfo | URL, init: RequestInit, options: RecoveryOptions = {}): Promise<Response> {
  const fetcher = options.fetcher || fetch
  const signal = init.signal
  let body: Record<string, unknown> = {}
  try { body = JSON.parse(String(init.body || "{}")) } catch {}
  const flash = usesMalikFlashBrowser(body.model)
  const directedGoogle = (body.model || body.modelId) === "malik-flash" &&
    Boolean(flashGoogleIntent(String(body.originalQuestion || body.question || body.prompt || body.message || "")))
  const retryable = !flash && !directedGoogle && canRetryChat(body)
  const defaults = chatStreamTimings(body)
  const firstTextMs = options.firstTextMs ?? defaults.firstTextMs
  const idleMs = options.idleMs ?? defaults.idleMs
  const recoveryMs = options.recoveryMs ?? defaults.recoveryMs
  const headersMs = options.firstTextMs ?? defaults.headersMs
  const pollMs = options.pollMs ?? 1500
  let response: Response
  const admission = fetcher(input, init)
  try { response = await within(admission, headersMs, signal) }
  catch (error) {
    // Missing headers do NOT prove that the server never admitted the turn.
    // AccountChatPersistence already recorded its UUID before the POST. A
    // second POST here would allocate a new UUID and race/charge the same task.
    // Drain no abandoned body, but let the existing background job persist.
    void admission.then((late) => late.body?.cancel()).catch(() => {})
    if (isAbort(error, signal)) throw error
    if (error instanceof DeadlineError) throw new Error("Сервер не подтвердил запрос вовремя. Запрос не отправлен повторно; проверьте сохранённый ответ в истории.", { cause: error })
    throw error
  }
  const backendFailure = async (candidate: Response) => {
    if (candidate.ok || !candidate.headers.get("content-type")?.includes("application/json")) return ""
    const raw = await within(candidate.clone().text(), headersMs, signal)
    const payload = JSON.parse(raw) as { ok?: boolean; code?: unknown; error?: unknown } | null
    if (payload?.ok !== false || ![payload.code, payload.error].some(code => typeof code === "string" && /^[A-Z][A-Z0-9_]+$/u.test(code))) return ""
    return chatHttpErrorMessage(candidate.status, raw, "application/json")
  }
  // A structured rejection is the server's decision. Preserve the public
  // reason without treating it as a proxy outage or spending a second turn.
  if ([502, 503, 504].includes(response.status) && await backendFailure(response).catch(() => "")) return response
  // Permission and quota failures are terminal; never retry or disguise them.
  if ((flash || directedGoogle) && !response.ok) return response
  if (!response.ok && ![502, 503, 504].includes(response.status)) return response
  if (!response.headers.get("content-type")?.includes("text/event-stream") && response.ok) return response
  const encoder = new TextEncoder()
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let cancelled = false
  let content = ""
  let completed = false
  let finalError = ""
  let permanentFailure: Record<string, unknown> | undefined
  const frame = (name: string, payload: Record<string, unknown>) => encoder.encode(`event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`)
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (bytes: Uint8Array) => { if (!cancelled) controller.enqueue(bytes) }
      const status = (text: string, extra: Record<string, unknown> = {}) => emit(frame("progress", { type: "progress", phase: "recovering", text, ...extra }))
      try {
        if (body.chatRecovery) status("Продолжаю ответ…", { textOnly: true })
        for (let attempt = 0; attempt < 2; attempt++) {
          const decoder = new ChatSseDecoder()
          const textBuffer = new ChatTextBuffer()
          const began = Date.now()
          let lastByteAt = began
          let terminal = false
          let serverError = false
          // The message must describe the latest failure, not an earlier one.
          finalError = ""
          const consume = (block: string) => {
            const event = parseChatSseFrame(block)
            if (!event) { emit(encoder.encode(block + "\n\n")); return }
            const { type, payload } = event
            if (type === "error" || (type === "done" && chatCompletionError(payload))) {
              finalError = chatCompletionError(payload) || String(payload.message || payload.error || "") || CHAT_FAILURE_TEXT.cut
              if (payload.retryable === false) {
                // A server decision (e.g. reattach the PDF) is not a transport
                // interruption. Preserve its public reason even after partial text.
                permanentFailure = {
                  type: "error", message: finalError, retryable: false,
                  ...(typeof payload.code === "string" ? { code: payload.code } : {}),
                  ...(payload.execution ? { execution: payload.execution } : {}),
                }
              }
              serverError = true
              terminal = true
              return
            }
            if (type === "content" || type === "delta") {
              if (!textBuffer.apply(payload)) return
              content = textBuffer.content
            }
            if (type === "done") {
              try {
                content = textBuffer.complete(payload)
              } catch (error) {
                finalError = error instanceof Error ? error.message : CHAT_FAILURE_TEXT.cut
                serverError = true
                terminal = true
                return
              }
              if (typeof payload.content === "string" && !payload.finalContent) {
                emit(frame("content", { type: "content", content, contentMode: "snapshot" }))
              }
              completed = true
              terminal = true
              if (attempt || body.chatRecovery) { emit(frame("done", { ...payload, textOnly: true })); return }
            }
            emit(encoder.encode(block + "\n\n"))
          }
          try {
            if (!response.ok) { finalError = httpFailureText(response.status); throw new Error(`Chat service HTTP ${response.status}`) }
            if (!response.body) { finalError = CHAT_FAILURE_TEXT.noStream; throw new Error("Chat service returned no stream") }
            reader = response.body.getReader()
            while (!terminal && !cancelled) {
              const now = Date.now()
              const silenceLeft = idleMs - (now - lastByteAt)
              const firstTextLeft = content ? Number.POSITIVE_INFINITY : firstTextMs - (now - began)
              const remaining = Math.min(silenceLeft, firstTextLeft)
              if (remaining <= 0) throw new DeadlineError()
              let read: ReadableStreamReadResult<Uint8Array>
              try { read = await within(reader.read(), remaining, signal) }
              catch (error) {
                if (error instanceof DeadlineError) {
                  // Name the actual failure: a server that stopped talking, or
                  // one that kept beating for many minutes without one word.
                  finalError = !content && Date.now() - began >= firstTextMs ? CHAT_FAILURE_TEXT.tooLong : CHAT_FAILURE_TEXT.silent
                }
                throw error
              }
              const { value, done } = read
              // Heartbeats, statuses and steps all prove the server is working.
              if (value?.length) lastByteAt = Date.now()
              for (const block of decoder.frames(value, done)) { consume(block); if (terminal) break }
              if (done) break
            }
            // A stream that ends without `done` or `error` was cut on the way.
            if (!terminal && !cancelled) finalError = CHAT_FAILURE_TEXT.cut
          } catch (error) {
            if (isAbort(error, signal)) throw error
            finalError ||= CHAT_FAILURE_TEXT.cut
          } finally { void reader?.cancel().catch(() => {}); reader = undefined }
          if (completed || cancelled || permanentFailure) break

          // A disconnected client must reuse the server's work, including an
          // answer already partly streamed - the server keeps generating after
          // the browser drops (its stream is teed into durable storage). Wait
          // for that turn for as long as it is still running; starting a
          // duplicate request would only race it.
          const turnId = response.headers.get("x-malik-background-turn-id")
          let turnSettled = !turnId
          if (turnId && !serverError) {
            options.onRecovery?.()
            status("Связь прервалась — ответ ещё готовится на сервере, жду его…")
            const deadline = Date.now() + recoveryMs
            let lastNotice = Date.now()
            while (Date.now() < deadline && !cancelled) {
              if (signal?.aborted) throw abortError()
              try {
                const budget = Math.max(1, Math.min(10_000, deadline - Date.now()))
                const saved = await within(fetcher(`/api/stream/background/${encodeURIComponent(turnId)}`, { cache: "no-store", signal }), budget, signal)
                // Permissions and rate limits are terminal: no hot polling, and
                // never a replay that would bypass them.
                if ([401, 403, 404, 429].includes(saved.status)) {
                  finalError = saved.status === 429
                    ? "Лимит запросов при восстановлении ответа исчерпан. Автоматический опрос остановлен."
                    : saved.status === 404
                      ? "Сохранённый запрос не найден или недоступен этому аккаунту. Новый запрос автоматически не запускался."
                      : "Сессия истекла или доступ запрещён. Войдите снова, чтобы открыть сохранённый ответ."
                  turnSettled = true
                  break
                }
                const payload = saved.ok ? await within(saved.json(), budget, signal) : null
                const turn = payload?.turn
                if (turn?.status === "complete" && turn.content) {
                  const answer = String(turn.content)
                  // Dashboard recognises cumulative content, avoiding duplicates.
                  // A saved answer the server finalised (a «⚠️» check before it,
                  // a status line after it) no longer starts with what streamed:
                  // it arrives as the final text. Any other answer is refused.
                  const rewritten = Boolean(content) && !answer.startsWith(content)
                  if (rewritten && !answerRevises(content, answer)) throw new Error("Recovered answer does not match streamed prefix")
                  if (!rewritten) emit(frame("content", { type: "content", content: answer, contentMode: "snapshot" }))
                  content = answer
                  emit(frame("done", { type: "done", ...turn, usedWeb: Boolean(turn.usedWeb), sources: turn.sources || [], execution: turn.execution, textOnly: Boolean(turn.textOnly), ...(rewritten ? { finalContent: answer } : {}) }))
                  completed = true
                  turnSettled = true
                  break
                }
                if (turn?.status === "failed") {
                  // Keep whatever the server wrote before it failed.
                  const partial = String(turn.content || "")
                  if (partial.length > content.length && (!content || partial.startsWith(content))) {
                    emit(frame("content", { type: "content", content: partial, contentMode: "snapshot" }))
                    content = partial
                  }
                  if (turn.error) finalError = String(turn.error)
                  turnSettled = true
                  break
                }
              } catch (error) {
                if (isAbort(error, signal)) throw error
                if (error instanceof Error && /does not match/.test(error.message)) { turnSettled = true; break }
              }
              if (Date.now() - lastNotice > 20_000) {
                lastNotice = Date.now()
                status("Ответ ещё готовится на сервере…")
              }
              await wait(Math.max(1, Math.min(pollMs, deadline - Date.now())), signal)
            }
            if (!completed && !turnSettled) finalError = CHAT_FAILURE_TEXT.stuck
          }
          // Once the server identifies a job, only that job may finish it.
          // A pending, inaccessible or temporarily offline saved turn is not
          // permission to launch another provider request or consume quota.
          // Only a request the server never registered is repeated, once.
          if (completed || cancelled || turnId || content || !retryable || attempt || body.chatRecovery || response.headers.get("x-malik-chat-durability") === "live-only") break
          options.onRecovery?.()
          status("Продолжаю ответ…", { textOnly: true })
          try {
            response = await within(fetcher(input, { ...init, body: JSON.stringify({ ...body, chatRecovery: true }) }), headersMs, signal)
            const failure = await backendFailure(response).catch(() => "")
            if (failure) { finalError = failure; break }
          } catch (error) {
            if (isAbort(error, signal)) throw error
            finalError = CHAT_FAILURE_TEXT.silent
            break
          }
          if ([401, 403, 429].includes(response.status)) { finalError = httpFailureText(response.status); break }
        }
        if (!completed && !cancelled) {
          // A missing receipt does not prove that the scheduler failed to write.
          const unconfirmedTask = !permanentFailure && !content && finalError === CHAT_FAILURE_TEXT.cut
            && detectScheduleIntent(String(body.originalQuestion || body.question || body.prompt || ""))
          const message = unconfirmedTask ? "Подтверждение создания задачи не получено. Перед повтором проверьте список задач."
            : content ? CHAT_FAILURE_TEXT.partial : finalError || CHAT_FAILURE_TEXT.cut
          emit(frame("error", permanentFailure ?? { type: "error", message }))
        }
        if (!cancelled) controller.close()
      } catch (error) { if (!cancelled) controller.error(error) }
    },
    cancel() { cancelled = true; void reader?.cancel().catch(() => {}) },
  })
  const headers = new Headers(response.headers)
  headers.set("content-type", "text/event-stream; charset=utf-8")
  headers.delete("content-length")
  return new Response(stream, { status: 200, headers })
}
