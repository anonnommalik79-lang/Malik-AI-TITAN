import { after } from "next/server"
import { cookies } from "next/headers"
import { resolveRequestEntitlement } from "@/lib/server/request-entitlement"
import { z } from "zod"
import { POST as streamPOST } from "../route"
import { canUseLocalForegroundChat, canUseLocalGameChat, canUseLocalLiveChat } from "@/lib/server/live-chat-admission"
import { readChatBody } from "@/lib/server/request-safety"
import { normalizeExecutionTrace, upsertExecutionStep, type ExecutionTrace } from "@/lib/ai/chat-execution"
import { chatCompletionError, MAX_CHAT_RESULT_CHARS, ChatSseDecoder, ChatTextBuffer, parseChatSseFrame } from "@/lib/ai/chat-stream-contract"
import {
  completeBackgroundChatTurn,
  claimLocalWebsiteTurn,
  BackgroundStorageError,
  checkpointBackgroundChatTurn,
  failBackgroundChatTurn,
  normalizeBackgroundTurnId,
  startBackgroundChatTurn,
} from "@/lib/server/background-chat-turns"
import { registerRunningTurn, releaseRunningTurn, stopRunningTurn } from "@/lib/server/turn-cancellation"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Node's Request owns the controller for its dependent signal. A streaming
// handler may return its Response while only the abort listener is in use.
// Retaining just the signal is insufficient: keep the Request until the
// owned turn finishes, including when the browser disconnects.
const modelRequests = new WeakMap<AbortSignal, Request>()

function cloneResponse(response: Response, body: BodyInit | null) {
  const headers = new Headers(response.headers)
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

function parseSseFrame(frame: string, textBuffer: ChatTextBuffer, state: { content: string; error: string; done: boolean; provider: string; model: string; execution?: ExecutionTrace; responseMetadata?: Record<string, unknown> }) {
  const event = parseChatSseFrame(frame)
  if (!event || state.done || state.error) return
  const { type, payload } = event
  if (type === "activity" && typeof payload.traceId === "string") {
    state.execution = upsertExecutionStep(state.execution || { version: 1, id: payload.traceId, startedAt: Number(payload.startedAt) || Date.now(), state: "running", steps: [] }, payload.step)
  }
  if (payload.execution) state.execution = normalizeExecutionTrace(payload.execution) || state.execution
  if ((type === "content" || type === "delta") && typeof (payload.content ?? payload.text) === "string") {
    textBuffer.apply(payload)
    state.content = textBuffer.content
  }
  if (type === "error") state.error = String(payload.message || payload.error || "Background chat failed")
  if (type === "done") {
    state.error ||= chatCompletionError(payload)
    if (!state.error) state.content = textBuffer.complete(payload)
    state.done = true
    state.provider = String(payload.provider || state.provider || "")
    state.model = String(payload.model || payload.selectedModelId || state.model || "")
    state.responseMetadata = {
      usedWeb: payload.usedWeb === true,
      sources: Array.isArray(payload.sources) ? payload.sources.slice(0, 32) : [],
      textOnly: payload.textOnly === true,
      factAudit: payload.factAudit ?? null,
      incomplete: payload.incomplete && typeof payload.incomplete === "object" ? payload.incomplete : null,
      selectedModelId: typeof payload.selectedModelId === "string" ? payload.selectedModelId : undefined,
      codeVerification: payload.codeVerification && typeof payload.codeVerification === "object" ? payload.codeVerification : undefined,
      artifactDelivery: payload.artifactDelivery && typeof payload.artifactDelivery === "object" ? payload.artifactDelivery : undefined,
      mediaAction: payload.mediaAction && typeof payload.mediaAction === "object" ? payload.mediaAction : undefined,
    }
  }
}

async function persistStreamResult(turnId: string, response: Response, stop?: AbortSignal) {
  const state: { content: string; error: string; done: boolean; provider: string; model: string; execution?: ExecutionTrace; responseMetadata?: Record<string, unknown> } = { content: "", error: "", done: false, provider: "", model: "" }
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  // The owner's Stop: stop reading, which (with the browser's copy already
  // cancelled) cancels the model stream; what was written is kept.
  const onStop = () => { void reader?.cancel("Остановлено пользователем.").catch(() => {}) }
  stop?.addEventListener("abort", onStop, { once: true })
  try {
    const contentType = response.headers.get("content-type") || ""
    if (!response.body) {
      await failBackgroundChatTurn(turnId, `Background stream returned ${response.status} without a body`)
      return
    }

    if (!contentType.includes("text/event-stream")) {
      const text = await response.text()
      if (text.length > MAX_CHAT_RESULT_CHARS) throw new Error("Background answer exceeds the safe size limit")
      if (response.ok && text.trim()) {
        await completeBackgroundChatTurn(turnId, { content: text })
      } else {
        await failBackgroundChatTurn(turnId, text || `Background stream returned ${response.status}`)
      }
      return
    }

    reader = response.body.getReader()
    const decoder = new ChatSseDecoder()
    const textBuffer = new ChatTextBuffer()
    let checkpointAt = Date.now()

    while (true) {
      const { value, done } = await reader.read()
      for (const frame of decoder.frames(value, done)) {
        parseSseFrame(frame, textBuffer, state)
        if (state.done || state.error) break
      }
      if (!state.done && Date.now() - checkpointAt >= 15_000) {
        checkpointAt = Date.now()
        await checkpointBackgroundChatTurn(turnId, { content: state.content, execution: state.execution })
      }
      if (done || state.done || state.error) break
    }

    if (stop?.aborted && !state.done) {
      await failBackgroundChatTurn(turnId, "Остановлено пользователем.", state.execution, state.content)
      return
    }
    if (state.error) {
      await failBackgroundChatTurn(turnId, state.error, state.execution, state.content)
      return
    }
    // A closed SSE body without the server's final done event is an interrupted
    // turn, even if it delivered text: never report a partial answer as complete.
    if (!response.ok || !state.done || !state.content.trim()) {
      const reason = !state.done
        ? "Соединение прервалось до подтверждения завершения ответа."
        : `Background chat finished without content (HTTP ${response.status})`
      await failBackgroundChatTurn(turnId, reason, state.execution, state.content)
      return
    }
    const codeArtifact = state.responseMetadata?.codeVerification
      ? (await import("@/lib/server/code-engine/artifacts")).verifiedCodeArtifact(state.content, state.responseMetadata.codeVerification) : undefined
    await completeBackgroundChatTurn(turnId, {
      content: state.content, codeArtifact,
      provider: state.provider,
      model: state.model,
      execution: state.execution,
      responseMetadata: state.responseMetadata,
    })
  } catch (error) {
    // reader.read() can throw after many valid chunks. Preserve those chunks
    // just as we do for an orderly EOF without done; never replace them with an error-only turn.
    await failBackgroundChatTurn(turnId, stop?.aborted ? "Остановлено пользователем." : error, state.execution, state.content)
  } finally {
    stop?.removeEventListener("abort", onStop)
    if (reader) { void reader.cancel().catch(() => {}); reader.releaseLock() }
  }
}

export async function POST(request: Request) {
  const parsed = z.string().uuid().safeParse(request.headers.get("x-malik-background-turn-id"))
  const turnId = parsed.success ? normalizeBackgroundTurnId(parsed.data) : ""
  if (!turnId) {
    return Response.json({ ok: false, error: "INVALID_BACKGROUND_TURN_ID" }, {
      status: 400,
      headers: { "cache-control": "no-store" },
    })
  }

  const entitlement = await resolveRequestEntitlement(request)
  const asynchronous = (request.headers.get("prefer") || "").split(",").some((value) => value.trim().toLowerCase() === "respond-async")
  // The polling endpoint is account-private. Do not accept anonymous jobs
  // whose results the caller could never read, or weaken ownership checks.
  if (asynchronous && !entitlement.authenticated) {
    return Response.json({ ok: false, error: "Войдите в аккаунт для совместимого режима подключения." }, {
      status: 401, headers: { "cache-control": "private, no-store" },
    })
  }
  let started
  try { started = await startBackgroundChatTurn(turnId, entitlement.userId) }
  catch (error) {
    if (error instanceof BackgroundStorageError && error.beforeClaim && !request.signal.aborted) {
      const body = await readChatBody(request).catch(() => null)
      const liveSse = (request.headers.get("accept") || "").includes("text/event-stream")
      let admitted = false
      if (body && asynchronous) {
        admitted = entitlement.authenticated && canUseLocalGameChat(body)
      } else if (body && liveSse) {
        if (entitlement.authenticated) admitted = canUseLocalForegroundChat(body)
        else if (canUseLocalGameChat(body)) {
          // The inner Compute handler must also admit the guest and reserve quota.
          admitted = (await cookies()).get("malik-guest")?.value === "1"
        } else admitted = canUseLocalLiveChat(body)
      }
      if (body && admitted) {
        request.signal.throwIfAborted()
        if (!claimLocalWebsiteTurn(turnId)) return Response.json({ ok: false, error: "BACKGROUND_TURN_ALREADY_CLAIMED" }, { status: 409, headers: { "cache-control": "private, no-store" } })
        if (asynchronous) {
          const headers = new Headers(request.headers)
          headers.set("accept", "text/event-stream")
          headers.delete("prefer")
          headers.delete("content-length")
          // Games can reconnect to foreground streaming with the bounded,
          // already parsed upload and the original cancellation signal.
          request = new Request(request.url, { method: "POST", headers, body: JSON.stringify(body), signal: request.signal })
        }
        const response = await streamPOST(request)
        const headers = new Headers(response.headers)
        headers.set("x-malik-chat-durability", "live-only")
        console.info("[MALIK_BACKGROUND] foreground answer admitted before durable claim")
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
      }
    }
    return Response.json({ ok: false, error: "BACKGROUND_STORAGE_UNAVAILABLE", message: "Не удалось надёжно сохранить задачу. Повторите позже; генерация ещё не запущена." }, { status: 503, headers: { "cache-control": "private, no-store", "retry-after": "5" } })
  }
  if (!started) return Response.json({ ok: false, error: "Этот запрос уже существует. Начните новый." }, { status: 409, headers: { "cache-control": "private, no-store" } })

  // Closing the tab must not stop the answer, but the owner's Stop must:
  // the model call listens to the request's own signal and to this one.
  const stop = registerRunningTurn(turnId, entitlement.userId)
  let renewing = false
  const heartbeat = setInterval(() => {
    if (renewing) return
    renewing = true
    void checkpointBackgroundChatTurn(turnId, {}).then(turn => {
      if (turn?.status === "failed") stopRunningTurn(turnId, entitlement.userId)
    }).catch(() => { console.warn("[MALIK_BACKGROUND] checkpoint temporarily unavailable") }).finally(() => { renewing = false })
  }, 20_000)
  const release = () => {
    clearInterval(heartbeat)
    modelRequests.delete(stop)
    releaseRunningTurn(turnId)
  }
  let response: Response
  try {
    const headers = new Headers(request.headers)
    if (asynchronous) headers.set("accept", "text/event-stream")
    // A transport disconnect is not a user cancellation. The account-private
    // DELETE endpoint owns cancellation, while the persistence branch drains.
    request = new Request(request, { headers, signal: stop })
    modelRequests.set(stop, request)
    response = await streamPOST(request)
  } catch (error) {
    release()
    await failBackgroundChatTurn(turnId, stop.aborted ? "Остановлено пользователем." : error)
    throw error
  }

  if (asynchronous && response.ok && response.headers.get("content-type")?.includes("text/event-stream") && response.body) {
    // Only short JSON responses cross the network. Model SSE is consumed on
    // the server, so a buffering school/office proxy cannot hold the answer.
    const persistence = persistStreamResult(turnId, response, stop).finally(release)
    after(async () => { await persistence })
    return Response.json({ ok: true, turnId, status: "pending" }, {
      status: 202,
      headers: {
        "cache-control": "private, no-store",
        "preference-applied": "respond-async",
        "x-malik-background-turn-id": turnId,
      },
    })
  }

  if (!response.body) {
    const persistence = persistStreamResult(turnId, response.clone(), stop).finally(release)
    after(async () => { await persistence })
    const headers = new Headers(response.headers)
    headers.set("x-malik-background-turn-id", turnId)
    return new Response(null, { status: response.status, statusText: response.statusText, headers })
  }

  // One branch stays attached to the user's live SSE stream. The second starts
  // draining immediately and is also registered with Next `after()`, so closing
  // the tab or changing routes cannot orphan the model task before persistence.
  const [clientBody, persistenceBody] = response.body.tee()
  const persistenceResponse = cloneResponse(response, persistenceBody)
  const persistence = persistStreamResult(turnId, persistenceResponse, stop).finally(release)
  after(async () => { await persistence })

  const headers = new Headers(response.headers)
  headers.set("x-malik-background-turn-id", turnId)
  return new Response(clientBody, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
