import type { MalikWebSource } from "../ai/web-research-types"
import { classifyFreshness, publicSearchText, type FreshnessMode, type FreshnessIntent } from "../ai/freshness-intent"
import { ProviderHttpError, pauseProvider, providerCooldownMs, providerUsage, recordProviderCall, reserveProviderCall } from "./provider-runtime"
import { assessSources, currentEvidenceAvailable, currentNewsSources, isSocialEvidenceSource } from "./evidence"

export type LiveSearchProvider = { name: string; timeoutMs?: number; priority?: number | ((intent: FreshnessIntent) => number); budget?: string; run: (query: string, limit: number, signal: AbortSignal, intent: FreshnessIntent) => Promise<MalikWebSource[]> }
export type SearchAttempt = { provider: string; outcome: "success" | "empty" | "failed" | "circuit-open" | "budget-exhausted"; ms: number; status?: number }
export type LiveSearchResult = { sources: MalikWebSource[]; attempts: SearchAttempt[]; queries: number; calls: number; cacheHits: number; fallbackSuccesses: number; tookMs: number; cost: "provider-dependent" | "no-api-calls" }
const LIMITS = { fast: { queries: 2, calls: 4, results: 4, ms: 10_000 }, deep: { queries: 2, calls: 6, results: 6, ms: 14_000 }, max: { queries: 3, calls: 8, results: 8, ms: 18_000 } } as const

export class EvidenceSearchCache {
  private entries = new Map<string, { expires: number; sources: MalikWebSource[] }>()
  private readonly maxEntries: number
  constructor(maxEntries = 128) { this.maxEntries = maxEntries }
  get(key: string, now: number): MalikWebSource[] | null {
    const item = this.entries.get(key)
    if (!item || now >= item.expires) { this.entries.delete(key); return null }
    this.entries.delete(key); this.entries.set(key, item)
    return structuredClone(item.sources)
  }
  set(key: string, sources: MalikWebSource[], now: number, ttl: number) {
    if (!sources.length) return // Empty/failing attempts must not hide a recovered provider.
    this.entries.set(key, { expires: now + ttl, sources: structuredClone(sources.slice(0, 8)) })
    while (this.entries.size > this.maxEntries) this.entries.delete(this.entries.keys().next().value!)
  }
  get size() { return this.entries.size }
}

export class ProviderCircuits {
  private state = new Map<string, { failures: number; until: number }>()
  open(provider: string, now: number) { return (this.state.get(provider)?.until || 0) > now }
  record(provider: string, ok: boolean, now: number, cooldownMs = 0) {
    if (ok) { this.state.delete(provider); return }
    const failures = (this.state.get(provider)?.failures || 0) + 1
    this.state.set(provider, { failures, until: cooldownMs ? now + cooldownMs : failures >= 3 ? now + 60_000 : 0 })
    if (this.state.size > 32) this.state.delete(this.state.keys().next().value!)
  }
}
const cache = new EvidenceSearchCache()
const circuits = new ProviderCircuits()
let active = 0
const waiting: Array<() => void> = []
async function slot(signal: AbortSignal): Promise<() => void> {
  signal.throwIfAborted()
  if (active < 2) active++
  else await new Promise<void>((resolve, reject) => {
    const take = () => { signal.removeEventListener("abort", abort); resolve() }
    const abort = () => { const index = waiting.indexOf(take); if (index >= 0) waiting.splice(index, 1); reject(signal.reason) }
    waiting.push(take); signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) abort()
  })
  return () => { const next = waiting.shift(); if (next) next(); else active-- }
}

export async function runLiveSearch(input: {
  prompt: string; queries: string[]; providers: LiveSearchProvider[]; mode?: FreshnessMode; signal?: AbortSignal
  intent?: FreshnessIntent
  rank?: (sources: MalikWebSource[]) => MalikWebSource[]
  collectAcrossQueries?: boolean
  isUsefulLead?: (sources: MalikWebSource[]) => boolean
  now?: () => number; cache?: EvidenceSearchCache; circuits?: ProviderCircuits
  onQuery?: (query: string) => void
  reformulate?: (query: string, leads: MalikWebSource[]) => string
  verify?: (leads: MalikWebSource[], signal: AbortSignal) => Promise<MalikWebSource[]>
  sufficient?: (evidence: MalikWebSource[]) => boolean
  bypassCache?: boolean
  maxCalls?: number
}): Promise<LiveSearchResult> {
  const clock = input.now || Date.now, started = clock()
  const intent = input.intent || classifyFreshness(input.prompt, new Date(started))
  const limits = LIMITS[input.mode || "fast"]
  const deadline = AbortSignal.any([AbortSignal.timeout(input.verify ? 21_000 : limits.ms), ...(input.signal ? [input.signal] : [])])
  const result: LiveSearchResult = { sources: [], attempts: [], queries: 0, calls: 0, cacheHits: 0, fallbackSuccesses: 0, tookMs: 0, cost: "no-api-calls" }
  const memo = input.cache || cache, breaker = input.circuits || circuits
  input.signal?.throwIfAborted()
  if (intent.reason === "user-opt-out" || !publicSearchText(input.prompt)) return result
  const maxCalls = Math.min(input.maxCalls ?? limits.calls, limits.calls)
  const queries = [...new Set(input.queries.map(publicSearchText).filter(Boolean))].slice(0, limits.queries)
  const take = (sources: MalikWebSource[]) => assessSources(input.prompt, input.rank ? input.rank(sources) : sources, intent)
  const fastRetry = limits === LIMITS.fast && queries.length > 1
  const ordered = [...new Map(input.providers.map(provider => [provider.name, provider])).values()]
  const score = (provider: LiveSearchProvider) => {
    if (provider.priority === undefined) return 0
    const base = typeof provider.priority === "function" ? provider.priority(intent) : provider.priority || 0
    const metric = providerUsage(provider.budget || provider.name)
    if (!metric.calls) return base
    return base + 5 * metric.matches / metric.calls - 7 * metric.failed / metric.calls - Math.min(3, metric.tookMs / metric.calls / 1200)
  }
  ordered.sort((a, b) => score(b) - score(a))
  const evidence = new Map<string, MalikWebSource>()
  const discovered = new Map<string, MalikWebSource>()
  for (const [index, planned] of queries.entries()) {
    const revised = index > 0 && input.reformulate ? publicSearchText(input.reformulate(planned, [...discovered.values()])) : ""
    const query = revised || planned
    if (deadline.aborted || result.calls >= maxCalls) break
    const reserveAlternate = fastRetry && index === 0
    const queryDeadline = reserveAlternate && !input.verify ? AbortSignal.any([deadline, AbortSignal.timeout(4800)]) : deadline
    const callLimit = reserveAlternate ? Math.min(2, maxCalls) : maxCalls
    const year = intent.localDate.slice(0, 4)
    const seeksThisYear = intent.lastOccurrence && query.split(/\s+/u).includes(year)
    const hasSearchLead = (sources: MalikWebSource[]) => intent.lastOccurrence
      ? sources.some(source => !isSocialEvidenceSource(source) && source.occurrence && (!seeksThisYear || source.occurrence.end.startsWith(year)))
      : currentEvidenceAvailable(sources, intent) && (!input.isUsefulLead || input.isUsefulLead(sources))
    result.queries++; input.onQuery?.(query)
    // Bucket/window prevents yesterday's cache from crossing local midnight.
    const key = JSON.stringify([query, input.mode || "fast", intent.category, intent.localDate, intent.window?.label, intent.lastOccurrence?.subject, Boolean(input.verify), input.providers.map((p) => p.name)])
    const hit = input.bypassCache || intent.recheck || intent.ttlMs <= 0 ? null : memo.get(key, clock())
    if (hit && (input.sufficient ? input.sufficient(take(hit)) : !intent.needsSearch || hasSearchLead(take(hit)))) {
      result.cacheHits++; result.sources.push(...hit)
      if ((input.verify || fastRetry) && !input.collectAcrossQueries) break
      continue
    }
    let attempted = 0, successes = 0
    const confirmed: MalikWebSource[] = []
    const desiredProviders = input.mode === "max" ? 3 : input.mode === "deep" ? 2 : 1
    const previous = new Map(result.attempts.map(attempt => [attempt.provider, attempt.outcome]))
    const previousPriority = { success: 0, empty: 2, failed: 3, "circuit-open": 3, "budget-exhausted": 3 }
    const retryPriority = (provider: LiveSearchProvider) => {
      const outcome = previous.get(provider.name)
      return outcome ? previousPriority[outcome] : 1
    }
    const providers = fastRetry && index > 0 ? [...ordered].sort((a, b) => retryPriority(a) - retryPriority(b)) : ordered
    for (const provider of providers) {
      if (queryDeadline.aborted || result.calls >= callLimit) break
      if (breaker.open(provider.name, clock()) || providerCooldownMs(provider.budget || provider.name)) { result.attempts.push({ provider: provider.name, outcome: "circuit-open", ms: 0 }); continue }
      const before = clock()
      let release: (() => void) | undefined
      try {
        release = await slot(queryDeadline)
        queryDeadline.throwIfAborted()
        if (!reserveProviderCall(provider.budget || provider.name)) {
          result.attempts.push({ provider: provider.name, outcome: "budget-exhausted", ms: 0 })
          continue
        }
        result.calls++; attempted++
        const attemptSignal = AbortSignal.any([queryDeadline, AbortSignal.timeout(Math.max(1, Math.min(6000, provider.timeoutMs || 3500)))])
        // The adapter must cancel fetches; this race also bounds a faulty adapter.
        let abort: () => void = () => {}
        const cancelled = new Promise<never>((_, reject) => { abort = () => reject(attemptSignal.reason); attemptSignal.addEventListener("abort", abort, { once: true }); if (attemptSignal.aborted) abort() })
        let raw: MalikWebSource[]
        try { raw = await Promise.race([provider.run(query, limits.results, attemptSignal, intent), cancelled]) }
        finally { attemptSignal.removeEventListener("abort", abort) }
        deadline.throwIfAborted()
        const leads = take(raw)
        if (input.reformulate) for (const source of leads) discovered.set(source.url, source)
        breaker.record(provider.name, true, clock())
        recordProviderCall(provider.budget || provider.name, leads.length ? "success" : "empty", clock() - before)
        const matching = leads.length > 0 && (input.verify || intent.category === "STATIC" || !intent.needsSearch || hasSearchLead(leads))
        result.attempts.push({ provider: provider.name, outcome: matching ? "success" : "empty", ms: clock() - before })
        release()
        release = undefined
        if (!leads.length) continue
        const found = input.verify ? await input.verify(leads, queryDeadline) : leads
        const usable = found.length > 0 && (intent.category === "STATIC" || !intent.needsSearch || hasSearchLead(found))
        if (input.verify) {
          for (const source of found) evidence.set(source.url, source)
          const supported = input.sufficient?.(take([...evidence.values()])) ?? usable
          if (supported) {
            if (attempted > 1 || index > 0) result.fallbackSuccesses++
            confirmed.push(...evidence.values())
            break
          }
        } else if (usable) {
          if (!successes && (attempted > 1 || fastRetry && index > 0)) result.fallbackSuccesses++
          confirmed.push(...found); successes++
          if (successes >= desiredProviders) break
          continue
        }
        result.sources.push(...found)
      } catch (error) {
        // Verification runs after releasing the network slot. Its failures
        // never open a circuit for a search provider that answered normally.
        if (release && !queryDeadline.aborted) {
          const status = error instanceof ProviderHttpError ? error.status : undefined
          pauseProvider(provider.budget || provider.name, error)
          breaker.record(provider.name, false, clock())
          recordProviderCall(provider.budget || provider.name, "failed", clock() - before)
          result.attempts.push({ provider: provider.name, outcome: "failed", ms: clock() - before, ...(status ? { status } : {}) })
        } else if (release) {
          result.attempts.push({ provider: provider.name, outcome: "failed", ms: clock() - before })
        }
      } finally { release?.() }
    }
    if (confirmed.length && !input.bypassCache && !intent.recheck && intent.ttlMs > 0) memo.set(key, take(confirmed), clock(), intent.ttlMs)
    result.sources.push(...confirmed)
    if ((input.verify || fastRetry) && confirmed.length && !input.collectAcrossQueries) break
  }
  if (input.signal?.aborted) input.signal.throwIfAborted()
  result.sources = currentNewsSources(input.prompt, take(input.verify ? [...evidence.values(), ...result.sources] : result.sources), intent).slice(0, limits.results)
  result.tookMs = clock() - started
  result.cost = result.calls ? "provider-dependent" : "no-api-calls"
  return result
}
