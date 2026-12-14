import type { AIProviderHealth, AIProviderId, AITaskType } from "../types"

export function hasEnv(name: string) {
  try {
    return Boolean(process.env[name]?.trim())
  } catch {
    return false
  }
}

export async function providerFetch(
  input: string | URL,
  init: RequestInit = {},
  timeoutMs = Number(process.env.PROVIDER_TIMEOUT_MS || 30_000),
) {
  // fetch resolves at headers. The deadline and Stop must still reach a
  // streaming body, including while a caller is waiting on response.json().
  init.signal?.throwIfAborted()
  const ms = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.min(2_147_483_647, Math.ceil(timeoutMs)) : 30_000
  const deadline = AbortSignal.timeout(ms)
  const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline
  return fetch(input, { ...init, signal })
}

export function health(
  provider: AIProviderId,
  configured: boolean,
  supports: AITaskType[],
  models: string[],
  message = configured ? "configured" : "missing api key",
): AIProviderHealth {
  return { provider, configured, supports, models, message }
}

export function responseType(task?: AITaskType): "chat" | "code" | "image" | "video" | "file" {
  if (task === "image") return "image"
  if (task === "video") return "video"
  if (task === "file_analysis") return "file"
  if (task === "code" || task === "debug" || task === "project") return "code"
  return "chat"
}

