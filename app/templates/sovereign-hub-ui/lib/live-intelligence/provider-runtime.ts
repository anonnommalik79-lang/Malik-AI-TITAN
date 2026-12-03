/** Server-side admission is independent of whether a credential exists. */
const freeAccountRequired = new Set(["serper", "brave", "tavily", "exa", "firecrawl", "google-gemini-search", "jina-keyed", "groq-browser-search"])
const defaultDaily: Record<string, number> = {
  serper: 30, brave: 30, tavily: 25, exa: 15, firecrawl: 8, "google-gemini-search": 15, "jina-keyed": 15, "groq-browser-search": 10,
  gdelt: 50, "google-news": 240, "bing-rss": 180, parallel: 80, jina: 80, searxng: 120, duckduckgo: 80, wikipedia: 180,
}

type Usage = { day: string; calls: number; matches: number; empty: number; failed: number; tookMs: number; lastSuccessAt?: string }
const usage = new Map<string, Usage>()
const cooldowns = new Map<string, number>()

export class ProviderHttpError extends Error {
  readonly retryMs: number
  readonly status: number
  constructor(status: number, retryAfter?: string | null) {
    super(`Search provider HTTP ${status}`)
    this.status = status
    const seconds = Number(retryAfter)
    this.retryMs = retryAfter && Number.isFinite(seconds) ? Math.max(0, seconds * 1000)
      : Math.max(0, Date.parse(retryAfter || "") - Date.now()) || 0
  }
}

export function checkProviderResponse(response: Response) {
  if (!response.ok) throw new ProviderHttpError(response.status, response.headers.get("retry-after"))
  return response
}

export function providerFreeApproved(name: string) {
  if (name === "tavily" && process.env.TAVILY_FREE_API_KEY?.trim()) return true
  if (name === "exa" && process.env.EXA_FREE_API_KEY?.trim()) return true
  return !freeAccountRequired.has(name) || (process.env.MALIK_SEARCH_FREE_PROVIDERS || "").split(",").some(item => item.trim() === name)
}

function dailyLimit(name: string) {
  const defaultLimit = defaultDaily[name] ?? 120
  const configured = process.env["MALIK_SEARCH_DAILY_" + name.replace(/-/g, "_").toUpperCase()]?.trim()
  return configured && /^\d+$/u.test(configured) ? Math.min(defaultLimit, Number(configured)) : defaultLimit
}

function currentUsage(name: string) {
  const day = new Date().toISOString().slice(0, 10)
  const existing = usage.get(name)
  if (existing?.day === day) return existing
  const fresh: Usage = { day, calls: 0, matches: 0, empty: 0, failed: 0, tookMs: 0, lastSuccessAt: existing?.lastSuccessAt }
  usage.set(name, fresh)
  if (usage.size > 64) usage.delete(usage.keys().next().value!)
  return fresh
}

export function providerCooldownMs(name: string) { return Math.max(0, (cooldowns.get(name) || 0) - Date.now()) }

export function pauseProvider(name: string, error: unknown) {
  if (!(error instanceof ProviderHttpError)) return
  const duration = error.status === 429 ? Math.min(3_600_000, Math.max(error.retryMs, 30_000))
    : [401, 402, 403].includes(error.status) ? 15 * 60_000 : 0
  if (duration) cooldowns.set(name, Date.now() + duration)
}

export function reserveProviderCall(name: string) {
  if (!providerFreeApproved(name) || providerCooldownMs(name)) return false
  const bucket = currentUsage(name)
  if (bucket.calls >= dailyLimit(name)) return false
  bucket.calls++
  return true
}

export function recordProviderCall(name: string, outcome: "success" | "empty" | "failed", ms: number) {
  const bucket = currentUsage(name)
  bucket.tookMs += ms
  if (outcome === "success") {
    bucket.matches++
    bucket.lastSuccessAt = new Date().toISOString()
  } else bucket[outcome]++
}

export function providerUsage(name: string) {
  const day = new Date().toISOString().slice(0, 10)
  const bucket = usage.get(name)
  const daily = bucket?.day === day ? bucket : { calls: 0, matches: 0, empty: 0, failed: 0, tookMs: 0, lastSuccessAt: bucket?.lastSuccessAt }
  return { limit: dailyLimit(name), cooldownMs: providerCooldownMs(name), ...daily }
}
