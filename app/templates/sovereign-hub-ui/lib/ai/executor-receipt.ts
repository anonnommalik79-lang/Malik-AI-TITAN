/** Shared bounded transport for isolated executor receipts.
 * No generated code or external service is executed by this module.
 */
export async function readExecutorReceipt(response: Response, signal: AbortSignal, maxBytes: number): Promise<unknown> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error("INVALID_EXECUTOR_LIMIT")
  const reader = response.body?.getReader()
  if (!reader) throw new Error("INVALID_EXECUTOR_RECEIPT")
  const decoder = new TextDecoder("utf-8", { fatal: true })
  let bytes = 0, raw = ""
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener("abort", cancel, { once: true })
  try {
    signal.throwIfAborted()
    const declared = Number(response.headers.get("content-length"))
    if (declared > maxBytes) throw new Error("EXECUTOR_OUTPUT_LIMIT")
    for (;;) {
      const item = await reader.read()
      signal.throwIfAborted()
      bytes += item.value?.byteLength || 0
      if (bytes > maxBytes) throw new Error("EXECUTOR_OUTPUT_LIMIT")
      raw += decoder.decode(item.value, { stream: !item.done })
      if (item.done) break
    }
    signal.throwIfAborted()
    return JSON.parse(raw)
  } finally {
    signal.removeEventListener("abort", cancel)
    cancel()
    reader.releaseLock()
  }
}

/** Polling an existing run must never accept another run's receipt, even
 * when both happen to be executing the same source hash. */
export function executorReceiptMatches(value: unknown, hash: string, expectedId?: string): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return row.sourceHash === hash && typeof row.id === "string" && /^[\w-]{1,100}$/.test(row.id)
    && (expectedId === undefined || row.id === expectedId)
    && (row.isolation === "microvm" || row.isolation === "container-unprivileged")
    && ["queued", "running", "completed", "failed"].includes(String(row.status))
}
