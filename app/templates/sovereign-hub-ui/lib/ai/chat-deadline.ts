/**
 * How long one chat answer may take, end to end.
 *
 * Every step of the full pipeline (search, expert review, synthesis) has its
 * own limit, but nothing bounded the whole: a question once kept the server
 * busy for eleven minutes without a single word and ended in «Сервер слишком
 * долго не отдаёт готовый ответ». These are the server's promises for a text
 * answer; the browser derives its waits from them, so the server always
 * speaks first.
 *
 * - `rescueAtMs`: no word by then means the full pipeline is stuck. It is
 *   stopped, and one direct model call answers from the evidence already found.
 * - `rescueMs`: the most that direct answer may take.
 * - `hardMs`: an answer still being written by then is delivered as it
 *   stands, with «Продолжить» under it, instead of being lost.
 */
export type ChatAnswerDeadline = { rescueAtMs: number; rescueMs: number; hardMs: number }

export function chatAnswerDeadline(kind: { code: boolean; deep: boolean; site?: boolean; game?: boolean }): ChatAnswerDeadline {
  // The MAX engine's own wall clock for this kind of request
  // (maxResponseWallMs), plus room for search and planning before it starts.
  const engineMs = kind.code ? (kind.deep ? 300_000 : 240_000) : kind.deep ? 160_000 : 115_000
  // A game is built, run, repaired and polished before its first word reaches
  // the chat: silence is normal there, and a text rescue would replace a game.
  const rescueAtMs = kind.game ? 14 * 60_000 : engineMs + 50_000
  const rescueMs = 75_000
  // A website streams its first draft early, then may get an upgrade pass:
  // that second pass needs room before the answer is closed as written. An
  // answer still being written is carried on by the next model (route-impl
  // continueUnfinished); a whole program needs several such rounds.
  const carryOn = kind.code ? 420_000 : 120_000
  return { rescueAtMs, rescueMs, hardMs: rescueAtMs + rescueMs + 45_000 + carryOn + (kind.site ? 150_000 : 0) }
}

type Settled<T> = { done: true; value: T } | { done: false }

/** Resolve promptly on cancellation even when a provider ignores AbortSignal.
 * Both promise outcomes are observed and every timer/listener is released.
 */
function settleBy<T>(promise: Promise<T>, at: number, signal?: AbortSignal): Promise<Settled<T>> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let settled = false
    const finish = (complete: () => void) => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener("abort", abort)
      complete()
    }
    const abort = () => finish(() => reject(signal?.reason ?? new DOMException("Cancelled", "AbortError")))
    promise.then(value => finish(() => resolve({ done: true, value })), error => finish(() => reject(error)))
    if (signal?.aborted) { abort(); return }
    signal?.addEventListener("abort", abort, { once: true })
    timer = setTimeout(() => finish(() => resolve({ done: false })), Math.max(0, at - Date.now()))
  })
}

function rescuableFailure(error: unknown) {
  if ((error as Error)?.name === "AbortError") return false
  const message = typeof error === "string" ? error : (error as Error)?.message
  if (message === "Остановлено пользователем." || message === "Malik AI stopped by user") return false
  const status = Number((error as { status?: unknown })?.status)
  return !Number.isFinite(status) || status >= 500
}

/** A single owner can publish an answer. Rescue is permitted only before
 * visible output, never after cancellation or an authorization/quota failure.
 */
export async function withinChatDeadline<T>(main: Promise<T>, deadline: ChatAnswerDeadline, startedAt: number, run: {
  wrote: () => boolean
  signal?: AbortSignal
  stop: () => void
  rescue: (signal: AbortSignal) => Promise<T>
  partial: (reason: "time" | "interrupted") => T
}): Promise<T> {
  let stopped = false
  const stop = () => { if (!stopped) { stopped = true; run.stop() } }
  const checkCancelled = () => { if (run.signal?.aborted) { stop(); run.signal.throwIfAborted() } }
  const rescue = async (): Promise<T> => {
    checkCancelled()
    const controller = new AbortController()
    const signal = run.signal ? AbortSignal.any([run.signal, controller.signal]) : controller.signal
    try {
      const at = Math.min(startedAt + deadline.hardMs, Date.now() + deadline.rescueMs)
      if (at <= Date.now()) throw new DOMException("Chat rescue deadline exceeded", "TimeoutError")
      const result = await settleBy(Promise.resolve().then(() => { signal.throwIfAborted(); return run.rescue(signal) }), at, signal)
      checkCancelled()
      if (result.done) return result.value
      throw new DOMException("Chat rescue deadline exceeded", "TimeoutError")
    } catch (error) {
      checkCancelled()
      if (rescuableFailure(error) && run.wrote()) return run.partial((error as Error)?.name === "TimeoutError" ? "time" : "interrupted")
      throw error
    } finally {
      controller.abort()
    }
  }
  const recover = (error: unknown) => {
    checkCancelled()
    stop()
    if (!rescuableFailure(error)) throw error
    return run.wrote() ? run.partial("interrupted") : rescue()
  }
  let first: Settled<T>
  try { first = await settleBy(main, startedAt + deadline.rescueAtMs, run.signal) }
  catch (error) { return recover(error) }
  checkCancelled()
  if (first.done) return first.value
  if (!run.wrote()) { stop(); return rescue() }

  let second: Settled<T>
  try { second = await settleBy(main, startedAt + deadline.hardMs, run.signal) }
  catch (error) { return recover(error) }
  checkCancelled()
  if (second.done) return second.value
  stop()
  return run.partial("time")
}
