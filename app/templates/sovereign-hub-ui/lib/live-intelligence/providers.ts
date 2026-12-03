import type { MalikWebSource as SourceItem } from "../ai/web-research-types"
import { classifyFreshness, type FreshnessIntent } from "../ai/freshness-intent"
import { decodeHtml, cleanTitle, domainOf, stripHtml } from "../malik-research/utils"
import { fetchResearchResponse } from "../malik-research/bounded-fetch"
import { parallelSearchEnabled, searchExa, searchParallel, searchTavily } from "../malik-research/free-web"
import { flashGoogleSearchEnabled, searchGoogleGrounding, FLASH_GOOGLE_SEARCH_PROVIDER } from "../server/malik-flash-google-search"
import { safeEvidenceUrl, sanitizeEvidenceText } from "./evidence"
import { checkProviderResponse, providerFreeApproved, providerUsage } from "./provider-runtime"
import { firecrawlConfigured, searchFirecrawl } from "./firecrawl"
import { searchNewsFeed } from "./news-search"
import { searchTimeFilters } from "./search-time-filters"
import type { LiveSearchProvider } from "./search-engine"

function env(key: string) { return process.env[key]?.trim() }
const getDomain = domainOf
const cleanInlineText = (text: string) => sanitizeEvidenceText(stripHtml(text), 2400)
async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 7000, signal?: AbortSignal) {
  return checkProviderResponse(await fetchResearchResponse(url, { ...init, signal: signal || init.signal,
    redirect: "error", cache: "no-store", headers: { "user-agent": "MalikAI-Search/1.0", ...init.headers },
  }, ms, 600_000))
}
function normalizeSource(item: Partial<SourceItem>, provider: string): SourceItem | null {
  const url = String(item.url || "").trim()
  if (!safeEvidenceUrl(url) || url.includes("duckduckgo.com/y.js")) return null
  return {
    title: cleanInlineText(item.title || url).slice(0, 180),
    url,
    domain: getDomain(url),
    snippet: cleanInlineText(item.snippet || "").slice(0, 650),
    ...(item.publishedAt ? { publishedAt: cleanInlineText(item.publishedAt).slice(0, 80) } : {}),
    ...(item.indexedAt ? { indexedAt: item.indexedAt } : {}),
    provider,
  }
}

function uniqueSources(items: SourceItem[], limit: number) {
  const seen = new Set<string>()
  const out: SourceItem[] = []

  for (const item of items) {
    const key = item.url.split("#")[0].replace(/\/$/, "")
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
    if (out.length >= limit) break
  }

  return out
}

async function searchSerper(query: string, limit: number, signal?: AbortSignal, intent = classifyFreshness(query)): Promise<SourceItem[]> {
  const key = env("SERPER_API_KEY")
  if (!key) return []

  const res = await fetchWithTimeout(
    "https://google.serper.dev/search",
    {
      method: "POST",
      headers: { "X-API-KEY": key, "Content-Type": "application/json" },
      body: JSON.stringify({ q: query, num: Math.min(intent.reason === "latest-match" ? 10 : limit, 10), gl: intent.country || (intent.language === "en" ? "us" : "kz"), hl: intent.language, ...searchTimeFilters(intent).serper }),
    },
    7000, signal
  )

  const data: any = await res.json().catch(() => null)
  const organic = Array.isArray(data?.organic) ? data.organic : []

  return uniqueSources(
    organic
      .map((x: any) => normalizeSource({ title: x.title, url: x.link, snippet: x.snippet, publishedAt: x.date }, "serper"))
      .filter(Boolean) as SourceItem[],
    intent.reason === "latest-match" ? 10 : limit
  )
}

async function searchBrave(query: string, limit: number, signal?: AbortSignal, intent = classifyFreshness(query)): Promise<SourceItem[]> {
  const key = env("BRAVE_SEARCH_API_KEY")
  if (!key) return []

  const url = new URL("https://api.search.brave.com/res/v1/web/search")
  url.searchParams.set("q", query)
  url.searchParams.set("count", String(Math.min(limit, 10)))
  if (intent.country) url.searchParams.set("country", intent.country.toUpperCase())
  if (intent.language !== "kk") url.searchParams.set("search_lang", intent.language)
  const freshness = searchTimeFilters(intent).brave
  if (freshness) url.searchParams.set("freshness", freshness)

  const res = await fetchWithTimeout(url.toString(), { headers: { "X-Subscription-Token": key, accept: "application/json" } }, 8000, signal)

  const data: any = await res.json().catch(() => null)
  const results = Array.isArray(data?.web?.results) ? data.web.results : []

  return uniqueSources(
    results
      // Web page age can mean crawl/modified time; it is not a publication date.
      .map((x: any) => normalizeSource({ title: x.title, url: x.url, snippet: x.description }, "brave"))
      .filter(Boolean) as SourceItem[],
    limit
  )
}

function decodeSearchText(value: string) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, " ")
    .trim()
}

async function searchBingRss(query: string, limit: number, signal?: AbortSignal, intent = classifyFreshness(query)): Promise<SourceItem[]> {
  const url = new URL("https://www.bing.com/search")
  url.searchParams.set("format", "rss")
  url.searchParams.set("q", query)
  const window = intent.window
  if (window) url.searchParams.set("q", `${query} after:${window.from.slice(0, 10)} before:${new Date(Date.parse(window.to) + 86400000).toISOString().slice(0, 10)}`)
  url.searchParams.set("count", String(Math.min(limit, 10)))
  const res = await fetchWithTimeout(url.toString(), {}, 9000, signal)
  const xml = await res.text()
  const items = Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/gi))
  return uniqueSources(items.map((match) => {
    const block = match[1]
    const title = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || ""
    const link = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || ""
    const snippet = block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || ""
    return normalizeSource({
      title: decodeSearchText(title),
      url: decodeSearchText(link),
      snippet: decodeSearchText(snippet),
      publishedAt: decodeSearchText(block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || ""),
    }, "bing-rss")
  }).filter(Boolean) as SourceItem[], limit)
}

async function searchWikipedia(query: string, limit: number, signal?: AbortSignal): Promise<SourceItem[]> {
  const language = classifyFreshness(query).language
  const base = `https://${language}.wikipedia.org/w/api.php`
  const url = new URL(base)
  url.searchParams.set("action", "query")
  url.searchParams.set("list", "search")
  url.searchParams.set("srsearch", query)
  url.searchParams.set("srlimit", String(Math.min(limit, 8)))
  url.searchParams.set("format", "json")
  url.searchParams.set("origin", "*")
  const res = await fetchWithTimeout(url.toString(), {}, 8000, signal)
  const data: any = await res.json().catch(() => null)
  const results = Array.isArray(data?.query?.search) ? data.query.search : []
  return uniqueSources(results.map((item: any) => normalizeSource({
    title: item.title,
    url: `https://${language}.wikipedia.org/wiki/${encodeURIComponent(String(item.title || "").replace(/ /g, "_"))}`,
    snippet: decodeSearchText(String(item.snippet || "")),
  }, "wikipedia" )).filter(Boolean) as SourceItem[], limit)
}

function gdeltIndexDate(value: unknown) {
  if (typeof value !== "string") return undefined
  return value.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/u, "$1-$2-$3T$4:$5:$6Z")
}

async function searchGdelt(query: string, limit: number, signal?: AbortSignal): Promise<SourceItem[]> {
  const url = new URL("https://api.gdeltproject.org/api/v2/doc/doc")
  url.searchParams.set("query", query)
  url.searchParams.set("mode", "artlist")
  url.searchParams.set("format", "json")
  url.searchParams.set("maxrecords", "10")
  url.searchParams.set("sort", "datedesc")
  const res = await fetchWithTimeout(url.toString(), {}, 9000, signal)
  const data: any = await res.json().catch(() => null)
  const articles = Array.isArray(data?.articles) ? data.articles : []
  return uniqueSources(articles.map((item: any) => normalizeSource({
    title: item.title,
    url: item.url,
    domain: item.domain,
    snippet: "",
    indexedAt: gdeltIndexDate(item.seendate),
  } as SourceItem, "gdelt")).filter(Boolean) as SourceItem[], limit)
}

function parseJina(text: string, limit: number) {
  const blocks = text.split(/\n(?=Title:\s)/g).map((x) => x.trim()).filter(Boolean)
  const out: SourceItem[] = []

  for (const block of blocks) {
    const title = block.match(/^Title:\s*(.+)$/im)?.[1]?.trim()
    const url = block.match(/^URL Source:\s*(https?:\/\/\S+)/im)?.[1]?.trim() || block.match(/(https?:\/\/[^\s)]+)/i)?.[1]?.trim()
    if (!title || !url) continue
    const snippet = block
      .replace(/^Title:.*$/gim, "")
      .replace(/^URL Source:.*$/gim, "")
      .replace(/^Markdown Content:.*$/gim, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 650)

    const item = normalizeSource({ title, url, snippet }, "jina")
    if (item) out.push(item)
    if (out.length >= limit) break
  }

  return out
}

async function searchJina(query: string, limit: number, signal?: AbortSignal, key?: string): Promise<SourceItem[]> {
  if (env("JINA_SEARCH_DISABLED") === "true") return []

  const base = (key ? "https://s.jina.ai" : env("JINA_SEARCH_URL") || "https://s.jina.ai/").replace(/\/+$/, "")
  const res = await fetchWithTimeout(`${base}/${encodeURIComponent(query)}`, { headers: {
    Accept: "text/plain, text/markdown", ...(key ? { Authorization: `Bearer ${key}` } : {}),
  } }, 8000, signal)

  return uniqueSources(parseJina(await res.text(), limit), limit)
}

function collectGroqSources(message: any, limit: number): SourceItem[] {
  const found: SourceItem[] = []
  const add = (value: any, provider = "groq-browser-search") => {
    if (!value) return
    if (typeof value === "string") {
      found.push(...parseJina(value, limit))
      const markdownLinks = Array.from(value.matchAll(/\[([^\]]{2,180})\]\((https?:\/\/[^\s)]+)\)/g))
      for (const match of markdownLinks) {
        const source = normalizeSource({ title: match[1], url: match[2] }, provider)
        if (source) found.push(source)
      }
      const looseUrls = value.match(/https?:\/\/[^\s<>"')\]]+/g) || []
      for (const rawUrl of looseUrls) {
        const url = rawUrl.replace(/[.,;:!?]+$/, "")
        const source = normalizeSource({ title: getDomain(url), url }, provider)
        if (source) found.push(source)
      }
      return
    }
    if (Array.isArray(value)) {
      value.forEach((item) => add(item, provider))
      return
    }
    if (typeof value !== "object") return

    const url = value.url || value.link || value.href || value.source_url
    if (url) {
      const source = normalizeSource({
        title: value.title || value.name || value.source || url,
        url,
        snippet: value.snippet || value.content || value.text || value.description,
        publishedAt: value.publishedAt || value.published_at || value.date,
      } as SourceItem, provider)
      if (source) found.push(source)
    }

    for (const key of ["search_results", "results", "citations", "sources", "output"]) {
      if (value[key] && value[key] !== value) add(value[key], provider)
    }
  }

  add(message?.executed_tools)
  add(message?.citations)
  // Only upstream tool results and citation metadata supply search leads.
  return uniqueSources(found, limit)
}

async function searchGroqBrowser(query: string, limit: number, signal?: AbortSignal): Promise<SourceItem[]> {
  const key = env("GROQ_API_KEY")
  if (!key) return []

  const baseUrl = (env("GROQ_BASE_URL") || "https://api.groq.com/openai/v1").replace(/\/+$/, "")
  const res = await fetchWithTimeout(
    `${baseUrl}/chat/completions`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        model: "openai/gpt-oss-20b",
        messages: [{
          role: "user",
          content: `Search the public web for this request and collect reliable primary sources. Do not answer from memory. Query: ${query}`,
        }],
        tools: [{ type: "browser_search" }],
        max_tokens: 700,
        temperature: 0.1,
      }),
    },
    Math.min(5000, Number(process.env.MALIK_WEB_SEARCH_TIMEOUT_MS || 5000)), signal
  )

  const data: any = await res.json().catch(() => null)
  return collectGroqSources(data?.choices?.[0]?.message, limit)
}

function unwrapDuckUrl(href: string) {
  const decoded = decodeHtml(href);

  try {
    const u = new URL(decoded, "https://duckduckgo.com");
    const uddg = u.searchParams.get("uddg");
    if (uddg) return decodeURIComponent(uddg);
    if (decoded.startsWith("http")) return decoded;
  } catch {
    // ignore
  }

  return decoded;
}

async function searchSearxng(query: string, limit: number, signal?: AbortSignal): Promise<SourceItem[]> {
  const base = process.env.SEARXNG_URL?.trim();
  if (!base || base === "value") return [];

  const url = new URL("/search", base);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  url.searchParams.set("language", "auto");

  const res = await fetchWithTimeout(url.toString(), { signal }, 8000);
  const data = await res.json();
  const raw = Array.isArray(data.results) ? data.results : [];

  return uniqueSources(
    raw
      .map((r: any) =>
        normalizeSource(
          {
            title: String(r.title || r.url || ""),
            url: String(r.url || ""),
            snippet: String(r.content || r.snippet || ""),
            publishedAt: r.publishedDate || r.published_at || undefined,
          },
          "searxng"
        )
      )
      .filter(Boolean) as SourceItem[],
    limit
  );
}

async function searchDuckDuckGo(query: string, limit: number, signal?: AbortSignal): Promise<SourceItem[]> {
  const url = "https://duckduckgo.com/html/?q=" + encodeURIComponent(query);
  const res = await fetchWithTimeout(url, { signal }, 8000);
  const html = await res.text();
  const results: SourceItem[] = [];
  const linkRegex =
    /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;

  let match: RegExpExecArray | null;

  while ((match = linkRegex.exec(html))) {
    const rawUrl = unwrapDuckUrl(match[1]);
    const title = cleanTitle(match[2]);

    const chunk = html.slice(match.index, match.index + 1800);
    const snippetMatch =
      chunk.match(/<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i) ||
      chunk.match(/<div[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/i);

    const snippet = snippetMatch ? stripHtml(snippetMatch[1]) : "";
    const item = normalizeSource({ title, url: rawUrl, snippet }, "duckduckgo");
    if (item) results.push(item);
  }

  return uniqueSources(results, limit);
}


type Registration = LiveSearchProvider & { configured: () => boolean; capabilities: readonly ("search" | "read" | "news" | "multilingual")[] }
const enabled = () => true
const key = (name: string) => () => Boolean(env(name))

const registry: Registration[] = [
  { name: "serper", configured: key("SERPER_API_KEY"), capabilities: ["search", "news", "multilingual"], priority: 28, run: searchSerper },
  { name: "brave", configured: key("BRAVE_SEARCH_API_KEY"), capabilities: ["search", "news", "multilingual"], priority: 26, run: searchBrave },
  { name: "tavily", configured: () => Boolean(env("TAVILY_FREE_API_KEY") || env("TAVILY_API_KEY")), capabilities: ["search", "read", "news"], priority: intent => env("TAVILY_FREE_API_KEY") && intent.reason.startsWith("explicit-") ? 38 : 24, run: searchTavily },
  { name: "exa", configured: key("EXA_FREE_API_KEY"), capabilities: ["search", "news"], priority: intent => intent.reason.startsWith("explicit-") ? 35 : 16, run: searchExa },
  { name: "parallel", configured: parallelSearchEnabled, capabilities: ["search", "read"], priority: 20, timeoutMs: 4200, run: searchParallel },
  { name: "bing-rss", configured: enabled, capabilities: ["search", "multilingual"], priority: intent => intent.news ? 29 : 19, run: searchBingRss },
  { name: "google-news", configured: enabled, capabilities: ["search", "news", "multilingual"], priority: intent => intent.news ? 22 : 7, timeoutMs: 2600, run: searchNewsFeed },
  { name: "gdelt", configured: enabled, capabilities: ["search", "news", "multilingual"], priority: intent => intent.news ? 30 : 2, timeoutMs: 3200, run: searchGdelt },
  { name: "jina", configured: () => env("JINA_SEARCH_DISABLED") !== "true", capabilities: ["search", "read", "multilingual"], priority: 13,
    run: (query, limit, signal) => searchJina(query, limit, signal) },
  { name: "jina-keyed", configured: () => env("JINA_SEARCH_DISABLED") !== "true" && Boolean(env("JINA_API_KEY")),
    capabilities: ["search", "read", "multilingual"], priority: 17, run: (query, limit, signal) => searchJina(query, limit, signal, env("JINA_API_KEY")) },
  { name: "firecrawl", configured: firecrawlConfigured, capabilities: ["search", "read", "news", "multilingual"], priority: 12, timeoutMs: 5400, run: searchFirecrawl },
  { name: FLASH_GOOGLE_SEARCH_PROVIDER, configured: flashGoogleSearchEnabled, capabilities: ["search", "news", "multilingual"], priority: intent => intent.reason === "explicit-search" ? 31 : 21, timeoutMs: 6000, run: searchGoogleGrounding },
  { name: "searxng", configured: () => Boolean(env("SEARXNG_URL") && env("SEARXNG_URL") !== "value"), capabilities: ["search", "multilingual"], priority: 15, run: searchSearxng },
  { name: "duckduckgo", configured: enabled, capabilities: ["search", "multilingual"], priority: 6, run: searchDuckDuckGo },
  { name: "wikipedia", configured: enabled, capabilities: ["search", "multilingual"], priority: intent => intent.historical ? 32 : 1, run: searchWikipedia },
  { name: "groq-browser-search", configured: key("GROQ_API_KEY"), capabilities: ["search"], priority: 1, run: searchGroqBrowser },
]

export function registeredSearchProviders(intent: FreshnessIntent): LiveSearchProvider[] {
  return registry.flatMap(provider => {
    if (!provider.configured() || !providerFreeApproved(provider.name)) return []
    if (provider.name === "jina" && providerFreeApproved("jina-keyed") && env("JINA_API_KEY")) return []
    if (provider.name === "wikipedia" && intent.needsSearch && !intent.historical) return []
    const base = typeof provider.priority === "function" ? provider.priority(intent) : provider.priority || 0
    return [{ ...provider, priority: base + (intent.language !== "en" && provider.capabilities.includes("multilingual") ? 2 : 0) }]
  })
}

export function searchProviderDiagnostics() {
  return registry.map(({ name, configured, capabilities }) => ({
    name, capabilities, configured: configured(), freeApproved: providerFreeApproved(name), ...providerUsage(name),
  }))
}
