// Provider error classification and cooldown policy; extracted unchanged.
export const QUOTA_TEXT = /accounts that have not been recharged|increase the free quota|topup|payment required|prepayment credits? (?:are )?depleted|quota exceeded|insufficient (?:balance|credits?|quota)|exceeded your current quota|rate limit reached|you have reached|upgrade your plan/i

export function classifyMaxProviderFailure(status: number, detail: string) {
  // Some providers return billing exhaustion as HTTP 403 instead of 402.
  // Rest the key long enough to avoid burning time on hopeless retries.
  if (status === 402 || QUOTA_TEXT.test(detail)) return { ms: 2 * 60 * 60 * 1000, reason: "payment-required" }
  if (status === 401 || status === 403) return { ms: 30 * 60 * 1000, reason: `http-${status}` }
  if (status === 404 || /model.{0,40}(?:not found|does not exist|not supported|unknown)|no such model|invalid model/i.test(detail)) return { ms: 60 * 60 * 1000, reason: "model-not-found" }
  if (status === 429) return { ms: 60_000, reason: "rate-limit" }
  if (status === 400 || status === 413 || status === 422) return { ms: 5 * 60 * 1000, reason: `http-${status}` }
  return { ms: 20_000, reason: `http-${status}` }
}

export function abortError() {
  const error = new Error("MalikLLM MAX: запрос отменён.")
  error.name = "AbortError"
  return error
}

/** Never disguise exhausted upstream credits as user quota or busy providers. */
export function maxUnavailableFailure(reasons: string[]): { code: string; message: string } {
  const observed = reasons.map((reason) => String(reason || "")).filter(Boolean)
  if (observed.length && observed.every((reason) => /payment-required|quota-message/iu.test(reason))) {
    return {
      code: "MAX_UPSTREAM_QUOTA",
      message: "MalikLLM MAX: лимиты подключённых API-провайдеров исчерпаны. Попробуйте позже или проверьте баланс ключей.",
    }
  }
  if (observed.length && observed.every((reason) => /http-401|http-403|model-not-found|payment-required|quota-message/iu.test(reason))) {
    return {
      code: "MAX_UPSTREAM_ACCESS",
      message: "MalikLLM MAX: подключённые ключи или модели сейчас недоступны. Проверьте права доступа и настройки провайдеров.",
    }
  }
  return {
    code: "MAX_ALL_LANES_BUSY",
    message: "MalikLLM MAX: доступные модели сейчас не ответили. Повторите запрос позже.",
  }
}

