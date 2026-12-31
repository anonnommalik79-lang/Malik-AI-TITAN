"use client"

import { useLayoutEffect, type ReactNode } from "react"
import { requestPersistentGeneratedImageStorage, setGeneratedImageAccountScope } from "@/lib/media/client-generated-image-store"
import { setMalikMemoryAccountScope } from "@/lib/malik-context"
import { normalizeExecutionTrace, type ExecutionTrace } from "@/lib/ai/chat-execution"
import { mergeAccountChatStates } from "@/lib/ai/account-chat-state-merge"
import { accountChatRetryDelay, accountChatWriteConfirmed, shouldRetryAccountChatWrite } from "@/lib/ai/account-chat-sync-retry"
import { pollingChatResponse } from "@/lib/ai/chat-poll-transport"
import { CHAT_STOPPED_BY_USER } from "@/lib/ai/chat-stream-contract"

const DASHBOARD_STORAGE_KEY = "malik_dashboard_state_v3"
const ACCOUNT_PREFIX = `${DASHBOARD_STORAGE_KEY}:account:`
const UNCLAIMED_LEGACY = "unclaimed:existing-account-history"
const MIGRATION_MARKER = `${DASHBOARD_STORAGE_KEY}:account-migrated-v1`
const BACKGROUND_TURN_PREFIX = "malik_background_chat_turns_v1:"
const BACKGROUND_STREAM_PATH = "/api/stream/background"
const CHAT_STREAM_PATH = "/api/stream"
const ACCOUNT_CHAT_STATE_PATH = "/api/chat/state"
const ACCOUNT_CHAT_STATE_EVENT = "malik-dashboard-full-state-v1"
const ACCOUNT_REMOTE_SAVED_AT_PREFIX = "malik_dashboard_remote_saved_at_v1:"
// The dashboard retains one-second partials locally. Sending each to the
// cloud forces an entire previous account snapshot to be read for its merge.
const CLOUD_PARTIAL_INTERVAL_MS = 10_000

function streamingCheckpointKey(input: unknown): string | null {
  if (!input || typeof input !== "object") return null
  const state = input as Record<string, unknown>
  const last = Array.isArray(state.messages) ? state.messages.at(-1) : null
  if (typeof state.activeChatId !== "string" || !state.activeChatId ||
      last?.role !== "assistant" || last.isStreaming !== true || typeof last.id !== "string" || !last.id) return null
  // Real navigation, switching models, and explicit deletions are not a
  // continuation of the prior checkpoint, even if the assistant ID survives.
  return JSON.stringify([state.activeChatId, last.id, state.activeView, state.selectedModelId, state.deletedChatIds])
}

const MAX_PENDING_TURNS = 40
const RECOVERY_POLL_MS = 1600
const RECOVERY_OUTAGE_POLL_MS = 12_000
const RECOVERY_RATE_LIMIT_POLL_MS = 60_000
const MAX_RECOVERY_AGE_MS = 7 * 24 * 60 * 60 * 1000

type PendingBackgroundTurn = {
  turnId: string
  prompt: string
  chatId?: string
  assistantMessageId?: string
  createdAt: number
  pageId: string
  detached?: boolean
}

type BackgroundTurnResult = {
  status?: "pending" | "complete" | "failed"
  content?: string
  error?: string
  provider?: string
  model?: string
  completedAt?: string
  execution?: ExecutionTrace
  textOnly?: boolean
  selectedModelId?: string
  usedWeb?: boolean
  sources?: unknown[]
  factAudit?: unknown
}

type BackgroundRuntime = {
  pageId: string
  currentAccountKey: string
  baseFetch: typeof window.fetch
  rawGetItem: typeof Storage.prototype.getItem
  rawSetItem: typeof Storage.prototype.setItem
  rawRemoveItem: typeof Storage.prototype.removeItem
  originalAbort: typeof AbortController.prototype.abort
  patchedAbort: typeof AbortController.prototype.abort
  protectedChatSignals: WeakSet<AbortSignal>
  latestController: AbortController | null
  latestTurnId: string
  latestAccountKey: string
  reloadScheduled: boolean
  recoveryTimers: Map<string, number>
}

function cleanAccountId(value: string) {
  return encodeURIComponent(String(value || "guest").trim().toLowerCase() || "guest")
}

function requestPath(input: RequestInfo | URL) {
  try {
    const raw = typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url
    return new URL(raw, window.location.href).pathname
  } catch {
    return ""
  }
}

function requestUrl(input: RequestInfo | URL) {
  try {
    const raw = typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url
    return new URL(raw, window.location.href)
  } catch {
    return new URL(CHAT_STREAM_PATH, window.location.href)
  }
}

function incomingSignal(input: RequestInfo | URL, init?: RequestInit) {
  if (init?.signal) return init.signal
  return typeof Request !== "undefined" && input instanceof Request ? input.signal : undefined
}

function withClientTimeZone(init?: RequestInit) {
  if (!init || typeof init.body !== "string") return init
  try {
    const body = JSON.parse(init.body)
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
    body.metadata = { ...(body?.metadata && typeof body.metadata === "object" ? body.metadata : {}), timeZone }
    return { ...init, body: JSON.stringify(body) }
  } catch {
    return init
  }
}

function parsePendingRequest(init?: RequestInit): Pick<PendingBackgroundTurn, "prompt" | "chatId" | "assistantMessageId"> {
  if (typeof init?.body !== "string") return { prompt: "" }
  try {
    const body = JSON.parse(init.body)
    const validId = (id: unknown): id is string => typeof id === "string" && !!id.trim() && id.length <= 200
    // The dashboard already knows both IDs. Persist them before the request
    // leaves; inferring from the active tab races navigation and branching.
    if (validId(body?.chatId) && validId(body?.assistantMessageId)) {
      return { chatId: body.chatId, assistantMessageId: body.assistantMessageId, prompt: "" }
    }
    const prompt = body?.originalQuestion || body?.prompt || body?.message || body?.question
    // Don't turn an overlong question into a misleading prefix match.
    return { prompt: typeof prompt === "string" && prompt.length < 8000 ? prompt.trim() : "" }
  } catch {
    return { prompt: "" }
  }
}

function normalizedPrompt(value: unknown) {
  // Previous versions truncated to 8000 when queuing. A stored prefix isn't
  // enough evidence to attach a result, even if the open tab looks similar.
  if (typeof value !== "string" || value.length >= 8000) return ""
  return value.replace(/\s+/g, " ").trim().toLowerCase()
}

function scopedDashboardKey(accountKey: string) {
  return `${ACCOUNT_PREFIX}${accountKey}`
}

function pendingStorageKey(accountKey: string) {
  return `${BACKGROUND_TURN_PREFIX}${accountKey}`
}

function readPending(runtime: BackgroundRuntime, accountKey: string): PendingBackgroundTurn[] {
  try {
    const raw = runtime.rawGetItem.call(window.localStorage, pendingStorageKey(accountKey))
    const parsed = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return []
    const now = Date.now()
    return parsed
      .filter((item): item is PendingBackgroundTurn => Boolean(item && typeof item.turnId === "string" && typeof item.createdAt === "number"))
      .filter((item) => now - item.createdAt < MAX_RECOVERY_AGE_MS)
      .slice(-MAX_PENDING_TURNS)
  } catch {
    return []
  }
}

function writePending(runtime: BackgroundRuntime, accountKey: string, turns: PendingBackgroundTurn[]) {
  try {
    runtime.rawSetItem.call(
      window.localStorage,
      pendingStorageKey(accountKey),
      JSON.stringify(turns.slice(-MAX_PENDING_TURNS)),
    )
  } catch {
    // Dashboard history is still authoritative if the browser quota is full.
  }
}

function upsertPending(runtime: BackgroundRuntime, accountKey: string, turn: PendingBackgroundTurn) {
  const current = readPending(runtime, accountKey)
  const next = [...current.filter((item) => item.turnId !== turn.turnId), turn]
  writePending(runtime, accountKey, next)
}

function removePending(runtime: BackgroundRuntime, accountKey: string, turnId: string) {
  const next = readPending(runtime, accountKey).filter((item) => item.turnId !== turnId)
  writePending(runtime, accountKey, next)
}

function markAccountDetached(runtime: BackgroundRuntime, accountKey: string) {
  const current = readPending(runtime, accountKey)
  if (!current.length) return
  writePending(runtime, accountKey, current.map((item) => ({ ...item, detached: true })))
}

function findTurnLocation(runtime: BackgroundRuntime, accountKey: string, turn: PendingBackgroundTurn) {
  if (turn.chatId && turn.assistantMessageId) return turn

  try {
    const raw = runtime.rawGetItem.call(window.localStorage, scopedDashboardKey(accountKey))
    if (!raw) return turn
    const state = JSON.parse(raw)
    const chats = Array.isArray(state?.chats) ? state.chats : []
    const wanted = normalizedPrompt(turn.prompt)

    if (!wanted) return turn
    let match: { chatId: string; assistantMessageId: string } | null = null
    for (const chat of chats) {
      if (typeof chat?.id !== "string" || !chat.id || (turn.chatId && chat.id !== turn.chatId)) continue
      const messages = Array.isArray(chat?.messages) ? chat.messages : []
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        const assistant = messages[index]
        if (assistant?.role !== "assistant" || !assistant?.isStreaming || !assistant?.id) continue
        const previous = messages[index - 1]
        const previousPrompt = previous?.role === "user" ? normalizedPrompt(previous.content) : ""
        if (previousPrompt !== wanted || typeof assistant.id !== "string" ||
          (turn.assistantMessageId && assistant.id !== turn.assistantMessageId)) continue
        // Old queued turns lack IDs. Only an unambiguous full match can be
        // recovered: common follow-ups ("continue") can appear in many chats.
        if (match) return turn
        match = { chatId: chat.id, assistantMessageId: assistant.id }
      }
    }

    return match ? { ...turn, ...match } : turn
  } catch {
    return turn
  }
}

function scheduleTurnLocationCapture(runtime: BackgroundRuntime, accountKey: string, turnId: string) {
  const delays = [0, 60, 180, 500, 1200, 2500]
  for (const delay of delays) {
    window.setTimeout(() => {
      const current = readPending(runtime, accountKey).find((item) => item.turnId === turnId)
      if (!current || (current.chatId && current.assistantMessageId)) return
      const mapped = findTurnLocation(runtime, accountKey, current)
      if (mapped.chatId && mapped.assistantMessageId) upsertPending(runtime, accountKey, mapped)
    }, delay)
  }
}

function patchRecoveredTurn(
  runtime: BackgroundRuntime,
  accountKey: string,
  turn: PendingBackgroundTurn,
  result: BackgroundTurnResult,
) {
  const mapped = findTurnLocation(runtime, accountKey, turn)
  if (!mapped.chatId || !mapped.assistantMessageId) return false

  try {
    const key = scopedDashboardKey(accountKey)
    const raw = runtime.rawGetItem.call(window.localStorage, key)
    if (!raw) return false
    const state = JSON.parse(raw)
    const partial = String(result.content || "").trim()
    const content = result.status === "complete"
      ? partial
      : partial
        ? `${partial}\n\n> Ответ прервался и может быть неполным. ${String(result.error || "").trim()}`
        : String(result.error || "Malik AI не смог завершить фоновый ответ.").trim()
    if (!content) return false

    if (Array.isArray(state?.deletedChatIds) && state.deletedChatIds.includes(mapped.chatId)) return "obsolete"
    const targetChat = Array.isArray(state?.chats) ? state.chats.find((chat: any) => chat?.id === mapped.chatId) : null
    const target = Array.isArray(targetChat?.messages)
      ? targetChat.messages.find((message: any) => message?.id === mapped.assistantMessageId && message.role === "assistant")
      : null
    if (!target) return false // The dashboard may not have saved its first snapshot yet.
    // Regenerate intentionally reuses the message ID and gives the new
    // answer a fresh timestamp. Never overwrite this newer generation.
    if (Date.parse(String(target.timestamp || "")) > turn.createdAt) return "obsolete"

    const patchMessage = (message: any) => message?.role === "assistant" && message.id === mapped.assistantMessageId
      ? {
          ...message,
          content,
          isStreaming: false,
          backgroundRecovered: true,
          textOnly: result.textOnly === true,
          execution: normalizeExecutionTrace(result.execution, true) || message.execution,
          ...(result.selectedModelId || result.model ? { modelId: result.selectedModelId || result.model } : {}),
          ...(result.usedWeb || Array.isArray(result.sources) && result.sources.length ? {
            research: {
              ...message.research,
              status: "done",
              usedWeb: result.usedWeb === true || message.research?.usedWeb === true,
              steps: message.research?.steps || [],
              sources: Array.isArray(result.sources) ? result.sources.slice(0, 12) : message.research?.sources || [],
              startedAt: message.research?.startedAt || Date.now(),
              webSourceCount: Array.isArray(result.sources) ? result.sources.length : message.research?.webSourceCount || 0,
              factAudit: result.factAudit ?? message.research?.factAudit ?? null,
            },
          } : {}),
        }
      : message

    if (Array.isArray(state?.chats)) {
      state.chats = state.chats.map((chat: any) => chat?.id === mapped.chatId
        ? { ...chat, messages: Array.isArray(chat.messages) ? chat.messages.map(patchMessage) : chat.messages }
        : chat)
    }
    if (state.activeChatId === mapped.chatId && Array.isArray(state.messages)) {
      state.messages = state.messages.map(patchMessage)
    }

    const serialized = JSON.stringify(state)
    runtime.rawSetItem.call(window.localStorage, key, serialized)
    // The quota guard preserves the old snapshot instead of throwing.
    return runtime.rawGetItem.call(window.localStorage, key) === serialized
  } catch {
    return false
  }
}

/**
 * A turn that finished on this page needs no recovery: forget it as soon as
 * its final event arrives. Left pending, the next visit would patch the saved
 * copy over the chat and reload the page - over an answer the person may have
 * stopped, regenerated or edited since.
 */
function forgetWhenFinished(response: Response, onFinished: () => void) {
  if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) return response
  const decoder = new TextDecoder()
  let carry = ""
  let finished = false
  const watch = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (!finished) {
        const text = carry + decoder.decode(chunk, { stream: true })
        if (/(?:^|\n)event:\s*done\s*(?:\r?\n|$)/.test(text)) {
          finished = true
          onFinished()
        }
        carry = text.slice(-32)
      }
      controller.enqueue(chunk)
    },
  })
  return new Response(response.body.pipeThrough(watch), { status: response.status, statusText: response.statusText, headers: response.headers })
}

/**
 * Automatic recovery may legitimately refresh the dashboard once after restoring
 * a chat. Session storage survives a reload, so a persistent cloud/local merge
 * disagreement cannot trigger an infinite browser refresh loop.
 *
 * Fail closed when session storage is unavailable: keeping the existing screen
 * is safer than repeatedly refreshing it.
 */
function claimAutomaticWorkspaceReload(accountKey: string) {
  try {
    const key = `malik_workspace_auto_reload_v1:${accountKey}`
    if (window.sessionStorage.getItem(key) === "1") return false
    window.sessionStorage.setItem(key, "1")
    return true
  } catch {
    return false
  }
}

function scheduleRecoveryReload(runtime: BackgroundRuntime, accountKey: string) {
  if (runtime.reloadScheduled) return
  if (!/\/(?:dashboard|compute)(?:\/|$)/.test(window.location.pathname)) return
  if (!claimAutomaticWorkspaceReload(accountKey)) return
  runtime.reloadScheduled = true
  window.setTimeout(() => window.location.reload(), 650)
}

function pollDetachedTurn(runtime: BackgroundRuntime, accountKey: string, turnId: string) {
  const timerKey = `${accountKey}:${turnId}`
  if (runtime.recoveryTimers.has(timerKey)) return
  // The backend result is final even if the dashboard has not saved its
  // local target yet. Retry local attachment only; don't fetch it every 12s.
  let terminal: BackgroundTurnResult | undefined
  let localRetries = 0

  const poll = async () => {
    runtime.recoveryTimers.delete(timerKey)
    if (runtime.currentAccountKey !== accountKey) return
    const pending = readPending(runtime, accountKey).find((item) => item.turnId === turnId)
    if (!pending || (!pending.detached && pending.pageId === runtime.pageId)) return

    const retryLater = (delayMs = RECOVERY_POLL_MS) => {
      if (Date.now() - pending.createdAt >= MAX_RECOVERY_AGE_MS) return
      const id = window.setTimeout(poll, delayMs)
      runtime.recoveryTimers.set(timerKey, id)
    }

    try {
      let result = terminal
      if (!result) {
        const response = await runtime.baseFetch(`${BACKGROUND_STREAM_PATH}/${encodeURIComponent(turnId)}`, {
          method: "GET",
          cache: "no-store",
          headers: { Accept: "application/json" },
        })
        if (response.status === 404) {
          // Newly created turns can briefly be absent. Do not retry forever
          // for inaccessible or permanently missing records.
          if (Date.now() - pending.createdAt < 30_000) retryLater()
          return
        }
        if (response.status === 429) {
          retryLater(RECOVERY_RATE_LIMIT_POLL_MS)
          return
        }
        if (response.status >= 500) {
          // Keep the pending turn on temporary outages; avoid hot polling.
          retryLater(RECOVERY_OUTAGE_POLL_MS)
          return
        }
        if (!response.ok) return // 401/403: authentication failures are terminal.
        const payload = await response.json().catch(() => null) as { turn?: BackgroundTurnResult } | null
        result = payload?.turn
        if (!result) {
          retryLater(RECOVERY_OUTAGE_POLL_MS)
          return
        }
        if (result.status === "pending") {
          retryLater()
          return
        }
      }
      if (runtime.currentAccountKey !== accountKey) return
      if (result.status === "complete" || result.status === "failed") {
        terminal = result
        const patched = patchRecoveredTurn(runtime, accountKey, pending, result)
        if (!patched) {
          // The dashboard usually writes within a second. Leave an unresolved
          // legacy turn queued for the next visit instead of polling all week.
          if (localRetries++ < 3) retryLater(RECOVERY_OUTAGE_POLL_MS)
          return
        }
        removePending(runtime, accountKey, turnId)
        if (patched === true) scheduleRecoveryReload(runtime, accountKey)
      }
    } catch {
      retryLater(RECOVERY_OUTAGE_POLL_MS)
    }
  }

  const id = window.setTimeout(poll, 120)
  runtime.recoveryTimers.set(timerKey, id)
}

function resumeDetachedTurns(runtime: BackgroundRuntime, accountKey: string) {
  for (const turn of readPending(runtime, accountKey)) {
    if (turn.detached || turn.pageId !== runtime.pageId) pollDetachedTurn(runtime, accountKey, turn.turnId)
  }
}

function installBackgroundRuntime(
  accountKey: string,
  rawGetItem: typeof Storage.prototype.getItem,
  rawSetItem: typeof Storage.prototype.setItem,
  rawRemoveItem: typeof Storage.prototype.removeItem,
) {
  const globalWindow = window as Window & { __malikBackgroundChatRuntimeV1?: BackgroundRuntime }
  const existing = globalWindow.__malikBackgroundChatRuntimeV1
  if (existing) {
    existing.currentAccountKey = accountKey
    resumeDetachedTurns(existing, accountKey)
    return existing
  }

  const originalAbort = AbortController.prototype.abort
  const runtime: BackgroundRuntime = {
    pageId: crypto.randomUUID(),
    currentAccountKey: accountKey,
    baseFetch: window.fetch.bind(window),
    rawGetItem,
    rawSetItem,
    rawRemoveItem,
    originalAbort,
    patchedAbort: originalAbort,
    protectedChatSignals: new WeakSet<AbortSignal>(),
    latestController: null,
    latestTurnId: "",
    latestAccountKey: "",
    reloadScheduled: false,
    recoveryTimers: new Map<string, number>(),
  }

  runtime.patchedAbort = function patchedMalikAbort(this: AbortController, reason?: any) {
    if (runtime.protectedChatSignals.has(this.signal)) {
      // Automatic turn replacement, section switches and runtime cleanup are
      // not allowed to kill an answer. Explicit Stop uses runtime.originalAbort
      // on the network controller below and remains the only cancellation path.
      return
    }
    return runtime.originalAbort.call(this, reason)
  }
  AbortController.prototype.abort = runtime.patchedAbort

  const backgroundFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (requestPath(input) !== CHAT_STREAM_PATH) return runtime.baseFetch(input, init)

    const nextInit = withClientTimeZone(init)
    const malikTurnSignal = incomingSignal(input, nextInit)
    if (malikTurnSignal) runtime.protectedChatSignals.add(malikTurnSignal)

    const turnId = crypto.randomUUID()
    const accountAtStart = runtime.currentAccountKey || "guest"
    const controller = new AbortController()
    runtime.latestController = controller
    runtime.latestTurnId = turnId
    runtime.latestAccountKey = accountAtStart

    const pending: PendingBackgroundTurn = {
      turnId,
      ...parsePendingRequest(nextInit),
      createdAt: Date.now(),
      pageId: runtime.pageId,
    }
    upsertPending(runtime, accountAtStart, pending)
    if (!pending.chatId || !pending.assistantMessageId) scheduleTurnLocationCapture(runtime, accountAtStart, turnId)

    const target = requestUrl(input)
    target.pathname = BACKGROUND_STREAM_PATH
    const headers = new Headers(typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined)
    if (nextInit?.headers) new Headers(nextInit.headers).forEach((value, key) => headers.set(key, value))
    headers.set("x-malik-background-turn-id", turnId)
    if (accountAtStart !== "guest" && new URLSearchParams(window.location.search).get("connection") === "poll") {
      headers.set("Prefer", "respond-async")
      headers.set("Accept", "application/json")
    }

    let response: Response
    if (typeof Request !== "undefined" && input instanceof Request) {
      const rewritten = new Request(target.href, input)
      response = await runtime.baseFetch(rewritten, { ...(nextInit || {}), headers, signal: controller.signal })
    } else {
      response = await runtime.baseFetch(target.href, { ...(nextInit || {}), headers, signal: controller.signal })
    }
    if (response.headers.get("x-malik-chat-durability") === "live-only") {
      removePending(runtime, accountAtStart, turnId)
      return response
    }
    return forgetWhenFinished(
      pollingChatResponse(response, { fetcher: runtime.baseFetch, signal: controller.signal }),
      () => removePending(runtime, accountAtStart, turnId),
    )
  }) as typeof window.fetch

  window.fetch = backgroundFetch

  const onExplicitStop = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null
    // Both Stop buttons: the turn runtime's and the chat composer's own.
    if (!target?.closest(".malik-runtime-stop, [data-malik-stop]")) return
    const controller = runtime.latestController
    const turnId = runtime.latestTurnId
    const accountAtStart = runtime.latestAccountKey
    runtime.latestController = null
    runtime.latestTurnId = ""
    runtime.latestAccountKey = ""
    if (turnId && accountAtStart) removePending(runtime, accountAtStart, turnId)
    // Stop the model on the server too, not only this page's copy of the
    // stream; keepalive lets the request finish even as the page moves on.
    if (turnId) {
      void runtime.baseFetch(`${BACKGROUND_STREAM_PATH}/${encodeURIComponent(turnId)}`, {
        method: "DELETE",
        cache: "no-store",
        keepalive: true,
      }).catch(() => {})
    }
    if (controller && !controller.signal.aborted) {
      try { runtime.originalAbort.call(controller, CHAT_STOPPED_BY_USER) } catch {}
    }
  }
  window.addEventListener("click", onExplicitStop, true)

  globalWindow.__malikBackgroundChatRuntimeV1 = runtime
  resumeDetachedTurns(runtime, accountKey)
  return runtime
}

/**
 * Gives every WorkOS account its own chat snapshot without changing the huge
 * dashboard state machine. Dashboard still reads/writes its legacy key, but the
 * Storage methods transparently route that key to the active account key.
 *
 * Text turns also get a durable background id. Starting another chat never
 * aborts an existing answer; leaving the workspace marks unfinished turns for
 * recovery, and the next visit patches the finished answer into the exact chat.
 */
export function AccountChatPersistence({ accountId, children }: { accountId: string; children: ReactNode }) {
  useLayoutEffect(() => {
    if (typeof window === "undefined" || typeof Storage === "undefined") return

    const storage = window.localStorage
    const proto = Storage.prototype
    const previousGetItem = proto.getItem
    const previousSetItem = proto.setItem
    const previousRemoveItem = proto.removeItem
    const scopedAccountKey = cleanAccountId(accountId)
    const scopedKey = scopedDashboardKey(scopedAccountKey)
    setMalikMemoryAccountScope(accountId)
    setGeneratedImageAccountScope(accountId)
    void requestPersistentGeneratedImageStorage()
    const backgroundRuntime = installBackgroundRuntime(scopedAccountKey, previousGetItem, previousSetItem, previousRemoveItem)
    backgroundRuntime.currentAccountKey = scopedAccountKey

    // A guarded setItem can return without writing. Keep the only legacy copy
    // until its new owner-scoped key has been read back, byte for byte.
    let pendingMigration = false
    const ownedLegacy = () => pendingMigration && previousGetItem.call(storage, MIGRATION_MARKER) === scopedKey
      ? previousGetItem.call(storage, DASHBOARD_STORAGE_KEY) : null
    const clearLegacy = (original: string) => {
      if (ownedLegacy() === original) previousRemoveItem.call(storage, DASHBOARD_STORAGE_KEY)
      pendingMigration = false
    }
    try {
      const scoped = previousGetItem.call(storage, scopedKey)
      const legacy = previousGetItem.call(storage, DASHBOARD_STORAGE_KEY)
      if (legacy !== null) {
        if (!previousGetItem.call(storage, MIGRATION_MARKER)) {
          // An already-upgraded browser may contain an orphan from another
          // account. Preserve it for recovery; never guess who owns it.
          let ambiguous = false
          if (scoped !== legacy) {
            for (let i = 0; i < storage.length; i++) {
              if (storage.key(i)?.startsWith(ACCOUNT_PREFIX)) { ambiguous = true; break }
            }
          }
          previousSetItem.call(storage, MIGRATION_MARKER, ambiguous ? UNCLAIMED_LEGACY : scopedKey)
        }
        pendingMigration = (scoped === null || scoped === legacy) && previousGetItem.call(storage, MIGRATION_MARKER) === scopedKey
        if (pendingMigration) {
          if (scoped === null) previousSetItem.call(storage, scopedKey, legacy)
          if (previousGetItem.call(storage, scopedKey) === legacy) clearLegacy(legacy)
        }
      }
    } catch (error) {
      console.warn("[ACCOUNT CHAT PERSISTENCE] migration skipped", error)
    }

    const routedGetItem = function (this: Storage, key: string): string | null {
      if (this === storage && key === DASHBOARD_STORAGE_KEY) {
        return previousGetItem.call(this, scopedKey) ?? ownedLegacy()
      }
      return previousGetItem.call(this, key)
    }

    const routedSetItem = function (this: Storage, key: string, value: string): void {
      if (this === storage && key === DASHBOARD_STORAGE_KEY) {
        const legacy = ownedLegacy()
        previousSetItem.call(this, scopedKey, value)
        if (legacy !== null) {
          const stored = previousGetItem.call(this, scopedKey)
          if (stored === value) clearLegacy(legacy)
          // The two copies may not fit together. If this account only has
          // the legacy copy, allow edits in place until migration can finish.
          else if (stored === null && ownedLegacy() === legacy) previousSetItem.call(this, DASHBOARD_STORAGE_KEY, value)
        }
        return
      }
      previousSetItem.call(this, key, value)
    }

    const routedRemoveItem = function (this: Storage, key: string): void {
      if (this === storage && key === DASHBOARD_STORAGE_KEY) {
        const legacy = ownedLegacy()
        previousRemoveItem.call(this, scopedKey)
        if (legacy !== null) clearLegacy(legacy)
        return
      }
      previousRemoveItem.call(this, key)
    }

    proto.getItem = routedGetItem
    proto.setItem = routedSetItem
    proto.removeItem = routedRemoveItem
    resumeDetachedTurns(backgroundRuntime, scopedAccountKey)

    return () => {
      setMalikMemoryAccountScope("")
      markAccountDetached(backgroundRuntime, scopedAccountKey)
      if (proto.getItem === routedGetItem) proto.getItem = previousGetItem
      if (proto.setItem === routedSetItem) proto.setItem = previousSetItem
      if (proto.removeItem === routedRemoveItem) proto.removeItem = previousRemoveItem
    }
  }, [accountId])

  useLayoutEffect(() => {
    if (typeof window === "undefined") return

    const accountKey = cleanAccountId(accountId)
    const savedAtKey = `${ACCOUNT_REMOTE_SAVED_AT_PREFIX}${accountKey}`
    let disposed = false
    let remoteReady = false
    // A visitor has no cloud history: never ask the server (it answers 401).
    let remoteConfigured = accountKey !== "guest"
    let pendingRaw = ""
    let timer = 0
    let writeRevision = 0
    let retryCount = 0
    let writeNotBefore = 0
    let lastPartialKey: string | null = null
    let nextPartialAt = 0
    let hydrationFailures = 0
    let hydrationTimer = 0
    let inFlight = Promise.resolve()
    const parseTime = (value: unknown) => {
      const parsed = Date.parse(String(value || ""))
      return Number.isFinite(parsed) ? parsed : 0
    }

    const pushSnapshot = (raw: string, delayMs = 850) => {
      if (!raw || !remoteReady || !remoteConfigured || disposed) return
      pendingRaw = raw
      const sentRevision = ++writeRevision
      if (timer) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = 0
        const nextRaw = pendingRaw
        pendingRaw = ""
        if (!nextRaw || disposed) return

        // Writes are sequenced; a superseded draft must never overwrite a
        // newer local snapshot even when its request was already queued.
        inFlight = inFlight.catch(() => {}).then(async () => {
          if (sentRevision !== writeRevision || disposed) return
          // A queued edit can outlive the request ahead of it. Respect the
          // deadline established by that request, even if this timer ran first.
          if (Date.now() < writeNotBefore) {
            pushSnapshot(nextRaw)
            return
          }
          let state: unknown
          try { state = JSON.parse(nextRaw) } catch { return }
          const partialKey = streamingCheckpointKey(state)
          if (partialKey !== null && partialKey === lastPartialKey && Date.now() < nextPartialAt) {
            // Keep a trailing timer for a stream that stalls. Newer events
            // replace it; a final answer or another turn bypasses this gate.
            pushSnapshot(nextRaw, nextPartialAt - Date.now())
            return
          }
          const response = await fetch(ACCOUNT_CHAT_STATE_PATH, {
            method: "PUT",
            credentials: "same-origin",
            cache: "no-store",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ state }),
          }).catch(() => null)

          // Authentication or oversized state needs explicit user action,
          // not infinite writes. A configured:false response means there is
          // no durable cloud bucket, so retain only the browser fallback.
          if (response?.status === 401 || response?.status === 403 || response?.status === 413) {
            if (response.status === 413) console.warn("[MALIK_CHAT_SYNC] snapshot too large for cloud history")
            return
          }
          const payload = response?.ok ? await response.json().catch(() => null) : null
          if (disposed) return
          if (payload?.configured === false) {
            remoteConfigured = false
            console.warn("[MALIK_CHAT_SYNC] account cloud storage is not configured; local history is retained")
            return
          }
          if (!accountChatWriteConfirmed(payload)) {
            // Never acknowledge stored:false (e.g. temporary R2 outage).
            // A newer snapshot already queued locally always wins.
            // Backoff belongs to the unavailable store, not to a particular
            // snapshot. A fresh one-second streaming autosave is newer data,
            // not evidence that the store has recovered.
            retryCount += 1
            const delay = accountChatRetryDelay(retryCount)
            writeNotBefore = Date.now() + delay
            if (retryCount === 3) console.warn("[MALIK_CHAT_SYNC] cloud write unavailable; local history is retained")
            if (shouldRetryAccountChatWrite(sentRevision, writeRevision, disposed)) {
              pushSnapshot(nextRaw, delay)
            }
            return
          }
          lastPartialKey = partialKey
          nextPartialAt = partialKey === null ? 0 : Date.now() + CLOUD_PARTIAL_INTERVAL_MS
          retryCount = 0
          writeNotBefore = 0
          if (typeof payload.savedAt === "string") {
            try { window.localStorage.setItem(savedAtKey, payload.savedAt) } catch {}
          }
          // The last request may have been in flight while a newer edit arrived.
          if (pendingRaw && !disposed) pushSnapshot(pendingRaw)
        })
      }, writeNotBefore > Date.now() ? writeNotBefore - Date.now() : delayMs)
    }

    const onFullSnapshot = (event: Event) => {
      const raw = (event as CustomEvent<string>).detail
      if (typeof raw !== "string" || !raw) return
      pendingRaw = raw
      if (!remoteReady) return
      // savedAtKey is the last *confirmed cloud* revision, not a local edit.
      // Setting it before R2 acknowledged storage hid newer device history.
      pushSnapshot(raw)
    }

    window.addEventListener(ACCOUNT_CHAT_STATE_EVENT, onFullSnapshot)

    // Never overwrite unknown cloud history after a failed GET. A transient
    // storage outage is not proof the remote history is empty.
    const hydrateCloud = async (): Promise<void> => {
      if (disposed) return
      try {
        const response = await fetch(ACCOUNT_CHAT_STATE_PATH, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          headers: { Accept: "application/json" },
        })
        if (response.status === 401 || response.status === 403) {
          remoteConfigured = false
          return
        }
        if (!response.ok) throw new Error("CHAT_HISTORY_CLOUD_READ_FAILED")
        const payload = await response.json()
        if (disposed) return // an earlier account's GET must not hydrate the current account
        if (payload?.ok !== true) throw new Error("CHAT_HISTORY_CLOUD_READ_INVALID")

        remoteConfigured = payload?.configured !== false
        if (!remoteConfigured && !disposed) console.warn("[MALIK_CHAT_SYNC] account cloud storage is not configured; local history is retained")
        const remoteState = payload?.state && typeof payload.state === "object" ? payload.state : null
        const remoteSavedAt = parseTime(payload?.savedAt)
        const localSavedAt = parseTime(window.localStorage.getItem(savedAtKey))
        const localRaw = window.localStorage.getItem(DASHBOARD_STORAGE_KEY) || ""
        const remoteRaw = remoteState ? JSON.stringify(remoteState) : ""
        const localState = (() => {
          try { return JSON.parse(pendingRaw || localRaw) } catch { return null }
        })()
        // Never exchange one device's history for the other's. Merge both,
        // including chat deletion tombstones, before refreshing the dashboard.
        const mergedRaw = remoteState || localState
          ? JSON.stringify(mergeAccountChatStates(remoteState, localState))
          : ""

        hydrationFailures = 0
        remoteReady = true
        const cloudIsNewer = Boolean(remoteRaw && remoteSavedAt > localSavedAt)
        const needsWrite = Boolean(mergedRaw && mergedRaw !== localRaw)
        if (needsWrite) window.localStorage.setItem(DASHBOARD_STORAGE_KEY, mergedRaw)
        const storedLocally = !needsWrite || window.localStorage.getItem(DASHBOARD_STORAGE_KEY) === mergedRaw
        if (cloudIsNewer && storedLocally) {
          try { window.localStorage.setItem(savedAtKey, String(payload.savedAt)) } catch {}
        }
        if (needsWrite && storedLocally) {
          if (cloudIsNewer) pendingRaw = ""
          if (claimAutomaticWorkspaceReload(accountKey)) {
            window.location.reload()
            return
          }
        }
        // Even if local quota is exhausted, the in-memory merge includes
        // both devices. Never replace it with an older pending snapshot.
        const candidate = mergedRaw || pendingRaw || localRaw
        if (candidate && candidate !== remoteRaw) pushSnapshot(candidate)
      } catch {
        // Keep local state intact while remote freshness is unknown. Retry
        // with a bounded delay and no recurring task when the component unmounts.
        if (!disposed) {
          hydrationFailures += 1
          if (hydrationFailures === 3) console.warn("[MALIK_CHAT_SYNC] cloud read unavailable; local history is retained")
          hydrationTimer = window.setTimeout(() => {
            hydrationTimer = 0
            void hydrateCloud()
          }, accountChatRetryDelay(hydrationFailures))
        }
      }
    }
    if (remoteConfigured) void hydrateCloud()

    return () => {
      disposed = true
      if (timer) window.clearTimeout(timer)
      if (hydrationTimer) window.clearTimeout(hydrationTimer)
      window.removeEventListener(ACCOUNT_CHAT_STATE_EVENT, onFullSnapshot)
    }
  }, [accountId])

  return <>{children}</>
}

export default AccountChatPersistence
