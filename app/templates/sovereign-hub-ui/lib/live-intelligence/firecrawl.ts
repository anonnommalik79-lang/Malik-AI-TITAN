import type { MalikWebSource } from "../ai/web-research-types"
import type { FreshnessIntent } from "../ai/freshness-intent"
import { fetchResearchResponse } from "../malik-research/bounded-fetch"
import type { FetchedSource, SearchResult } from "../malik-research/types"
import { evidenceDate, safeEvidenceUrl, sanitizeEvidenceText } from "./evidence"
import { checkProviderResponse, pauseProvider, providerFreeApproved, recordProviderCall, reserveProviderCall } from "./provider-runtime"
import { searchTimeFilters } from "./search-time-filters"

export const firecrawlConfigured = () => Boolean(process.env.FIRECRAWL_API_KEY?.trim())

async function callFirecrawl<T>(operation: "search" | "scrape", body: Record<string, unknown>, signal: AbortSignal) {
  const key = process.env.FIRECRAWL_API_KEY?.trim()
  if (!key || !providerFreeApproved("firecrawl")) return undefined
  const response = checkProviderResponse(await fetchResearchResponse(`https://api.firecrawl.dev/v2/${operation}`, {
    method: "POST", redirect: "error", cache: "no-store", signal,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }, 5200, 384_000))
  const result: { success?: boolean; data?: T } = await response.json()
  if (result.success !== true) throw new Error("Firecrawl returned an unsuccessful response")
  return result.data
}

type Hit = { url?: string; title?: string; description?: string }
export async function searchFirecrawl(query: string, limit: number, signal: AbortSignal, intent: FreshnessIntent): Promise<MalikWebSource[]> {
  const data = await callFirecrawl<{ web?: Hit[] }>("search", {
    query, limit: Math.min(5, limit), sources: [{ type: "web" }], safe: true, timeout: 4800,
    ...(searchTimeFilters(intent).serper.tbs ? { tbs: searchTimeFilters(intent).serper.tbs } : {}),
  }, signal)
  return (Array.isArray(data?.web) ? data.web : []).flatMap(hit => {
    const url = safeEvidenceUrl(hit.url || "")
    return url ? [{ url, title: String(hit.title || new URL(url).hostname), domain: new URL(url).hostname, snippet: String(hit.description || ""), provider: "firecrawl" }] : []
  })
}

type Scrape = { markdown?: string; metadata?: { title?: string; sourceURL?: string; url?: string; statusCode?: number; publishedTime?: string; modifiedTime?: string; "article:published_time"?: string; "article:modified_time"?: string } }
export async function readFirecrawlPage(result: SearchResult, target: string, signal: AbortSignal): Promise<FetchedSource | null> {
  if (!safeEvidenceUrl(target)?.startsWith("https:") || !firecrawlConfigured() || !reserveProviderCall("firecrawl")) return null
  const start = Date.now()
  let outcome: "success" | "empty" | "failed" = "failed"
  try {
    const data = await callFirecrawl<Scrape>("scrape", { url: target, formats: ["markdown"], onlyMainContent: true, timeout: 4800, maxAge: 0, proxy: "basic", blockAds: true }, signal)
    const metadata = data?.metadata
    const url = safeEvidenceUrl(metadata?.url || metadata?.sourceURL || target)
    const text = sanitizeEvidenceText(typeof data?.markdown === "string" ? data.markdown : "", 18_000)
    if (!url || metadata?.statusCode && metadata.statusCode >= 400 || text.length < 220) {
      outcome = "empty"
      return null
    }
    const checkedAt = new Date().toISOString()
    outcome = "success"
    return { ...result, url, title: sanitizeEvidenceText(metadata?.title || result.title, 180), domain: new URL(url).hostname, text,
      reader: "firecrawl", readAt: checkedAt, checkedAt,
      publishedAt: evidenceDate(metadata?.publishedTime || metadata?.["article:published_time"]) || result.publishedAt,
      updatedAt: evidenceDate(metadata?.modifiedTime || metadata?.["article:modified_time"]),
    }
  } catch (error) {
    pauseProvider("firecrawl", error)
    return null
  } finally {
    recordProviderCall("firecrawl", outcome, Date.now() - start)
  }
}
