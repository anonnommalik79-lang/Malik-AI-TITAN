/** Bounded MCP response parsing, independent of credentials and network. */
export type McpEnvelope = { jsonrpc: "2.0"; id: string; result?: unknown; error?: unknown }

export function matchMcpEnvelope(value: unknown, expectedId: string): McpEnvelope | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (row.jsonrpc !== "2.0" || row.id !== expectedId) return null
  const result = Object.hasOwn(row, "result"), error = Object.hasOwn(row, "error")
  if (result === error) throw new Error("MCP_INVALID_ENVELOPE")
  return row as McpEnvelope
}

export function mcpToolResult(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("MCP_INVALID_TOOL_RESULT")
  if ((value as Record<string, unknown>).isError === true) throw new Error("MCP_TOOL_FAILED")
  return value
}

export async function readMcpEnvelope(response: Response, expectedId: string, signal: AbortSignal, maxBytes = 512 * 1024): Promise<McpEnvelope> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error("MCP_EMPTY_RESPONSE")
  const sse = /text\/event-stream/i.test(response.headers.get("content-type") || "")
  const decoder = new TextDecoder("utf-8", { fatal: true })
  let raw = "", bytes = 0
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener("abort", cancel, { once: true })
  try {
    signal.throwIfAborted()
    while (true) {
      const { value, done } = await reader.read()
      signal.throwIfAborted()
      bytes += value?.byteLength || 0
      if (bytes > maxBytes) throw new Error("MCP_RESPONSE_TOO_LARGE")
      raw += decoder.decode(value, { stream: !done })
      if (sse) {
        const frames = raw.split(/\r?\n\r?\n/)
        raw = frames.pop() || ""
        if (done && raw.trim()) frames.push(raw)
        for (const frame of frames) {
          const data = frame.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).replace(/^ /, "")).join("\n")
          if (!data || data === "[DONE]") continue
          const matched = matchMcpEnvelope(JSON.parse(data), expectedId)
          if (matched) return matched
        }
      }
      if (done) break
    }
    if (!sse) {
      const matched = matchMcpEnvelope(JSON.parse(raw), expectedId)
      if (matched) return matched
    }
    throw new Error("MCP_RESPONSE_ID_MISMATCH")
  } finally {
    signal.removeEventListener("abort", cancel)
    cancel()
    reader.releaseLock()
  }
}
