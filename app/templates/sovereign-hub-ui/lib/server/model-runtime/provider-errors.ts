// Provider error normalization and retry timing, preserving existing policy.
export async function upstreamError(response: Response) {
  const text = await response.text().catch(() => "")
  if (!text) return `HTTP ${response.status}`
  try {
    const payload = JSON.parse(text)
    return String(payload?.error?.message || payload?.message || text).slice(0, 420)
  } catch {
    return text.replace(/\s+/g, " ").trim().slice(0, 420)
  }
}

export function retryAfterMs(response: Response, detail: string) {
  const raw = response.headers.get("retry-after")?.trim() || ""
  if (raw) {
    const seconds = Number(raw)
    if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000)
    const date = Date.parse(raw)
    if (Number.isFinite(date)) return Math.max(0, date - Date.now())
  }
  const secondsMatch = detail.match(/try again in\s+([\d.]+)s\b/i)
  if (secondsMatch) return Math.ceil(Number(secondsMatch[1]) * 1000)
  const millisMatch = detail.match(/try again in\s+([\d.]+)ms\b/i)
  if (millisMatch) return Math.ceil(Number(millisMatch[1]))
  return 15_000
}

