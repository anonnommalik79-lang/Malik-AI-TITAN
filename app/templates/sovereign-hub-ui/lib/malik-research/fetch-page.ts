import type { FetchedSource, SearchResult } from "./types";
import { readScatterTable } from "./scatter-table";
import { clampText, cleanTitle, decodePageHtml, fetchWithTimeout, stripHtml } from "./utils";
import { fetchPublicPage, publicAddresses } from "./public-page-fetch";
import { readStructuredRetailOffer } from "../live-intelligence/retail-evidence";
import { pageDates } from "../live-intelligence/page-dates";
import { assertPublicHttpUrl } from "@/lib/server/request-safety";
import { readFirecrawlPage } from "../live-intelligence/firecrawl";
import { safeEvidenceUrl, evidenceDate } from "../live-intelligence/evidence";
import { checkProviderResponse, pauseProvider, providerFreeApproved, recordProviderCall, reserveProviderCall } from "../live-intelligence/provider-runtime";
import { parallelSearchEnabled, readParallelPage, readTavilyPage } from "./free-web";

function extractTitle(html: string, fallback: string) {
  const m =
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) ||
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+name=["']title["'][^>]+content=["']([^"']+)["']/i);

  return cleanTitle(m?.[1] || fallback);
}

/**
 * The picture a page chose to represent itself (og:image, twitter:image,
 * image_src) - what ChatGPT shows next to an event or a fund. Only https, no
 * data: or tracking-sized tricks, resolved against the page address.
 */
export function extractPageImage(html: string, pageUrl: string): string | undefined {
  const head = html.slice(0, 200_000)
  const patterns = [
    /<meta[^>]+(?:property|name)=["']og:image(?::secure_url)?["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']og:image(?::secure_url)?["']/i,
    /<meta[^>]+name=["']twitter:image(?::src)?["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]*name=["']twitter:image(?::src)?["']/i,
    /<link[^>]+rel=["']image_src["'][^>]*href=["']([^"']+)["']/i,
  ]
  for (const pattern of patterns) {
    const raw = pattern.exec(head)?.[1]?.trim().replace(/&amp;/g, "&")
    if (!raw) continue
    try {
      const url = new URL(raw, pageUrl)
      if (url.protocol !== "https:" || url.username || url.password || url.href.length > 1200) continue
      if (/(?:^|[/_.-])(?:1x1|pixel|spacer|blank)\.(?:gif|png)$/i.test(url.pathname)) continue
      return url.href
    } catch {
      continue
    }
  }
  return undefined
}

function safeSourceUrl(result: SearchResult) {
  return assertPublicHttpUrl(String(result.url || "")).toString();
}

async function fetchDirect(result: SearchResult, signal: AbortSignal, product = false, scatter = false): Promise<FetchedSource | null> {
  const target = safeSourceUrl(result);
  const res = await fetchPublicPage(target, signal);
  if (!res.ok) return null;

  const contentType = res.headers.get("content-type") || "";
  if (
    contentType.includes("application/pdf") ||
    contentType.includes("image/") ||
    contentType.includes("video/") ||
    contentType.includes("audio/")
  ) {
    return null;
  }

  const html = decodePageHtml(await res.arrayBuffer(), contentType);
  const url = res.headers.get("x-malik-final-url") || target;
  const title = extractTitle(html, result.title || target);
  const dates = pageDates(html);
  const text = clampText(stripHtml(html), Number(process.env.RESEARCH_MAX_TEXT || 18000));

  const retailOffer = product ? readStructuredRetailOffer(html, url) : undefined;
  const scatterTable = scatter && !signal.aborted && contentType.toLowerCase().includes("text/html")
    ? await readScatterTable(html, `${title} ${text}`).catch(() => undefined) : undefined;
  if ((!text || text.length < 280) && !retailOffer && !scatterTable) return null;

  const image = extractPageImage(html, url);
  return {
    title: title || result.title,
    url,
    domain: new URL(url).hostname,
    reader: "direct",
    text,
    snippet: result.snippet,
    publishedAt: dates.publishedAt || (url === target ? result.publishedAt : undefined),
    updatedAt: dates.updatedAt,
    checkedAt: new Date().toISOString(),
    readAt: new Date().toISOString(),
    provider: result.provider,
    ...(image ? { image } : {}),
    ...(retailOffer ? { retailOffer } : {}),
    ...(scatterTable ? { scatterTable } : {}),
  };
}

function parseJinaTitle(markdown: string, fallback: string) {
  return (
    markdown.match(/^Title:[ \t]*([^\r\n]+)$/im)?.[1]?.trim() ||
    markdown.match(/^#\s+(.+)$/im)?.[1]?.trim() ||
    fallback
  );
}

async function fetchViaJina(result: SearchResult, signal: AbortSignal): Promise<FetchedSource | null> {
  if (process.env.JINA_READER_DISABLED === "true") return null;
  const key = providerFreeApproved("jina-keyed") ? process.env.JINA_API_KEY?.trim() : undefined;
  const provider = key ? "jina-keyed" : "jina";
  if (!reserveProviderCall(provider)) return null;
  const started = Date.now();
  let outcome: "success" | "empty" | "failed" = "failed";
  try {
    const response = await fetchWithTimeout("https://r.jina.ai/" + safeSourceUrl(result), {
      signal, redirect: "error", cache: "no-store",
      headers: { Accept: "text/plain, text/markdown", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    }, 2800);
    checkProviderResponse(response);
    const markdown = await response.text();
    const content = markdown.replace(/^[\s\S]*?^Markdown Content:\s*/imu, "");
    const text = clampText(stripHtml(content), 18_000);
    const url = safeEvidenceUrl(markdown.match(/^URL Source:\s*(https?:\/\/\S+)/imu)?.[1] || result.url);
    if (!url || text.length < 220 || /^(?:Warning:|Just a moment|Access denied|Please enable JavaScript)/iu.test(text)) {
      outcome = "empty";
      return null;
    }
    const checkedAt = new Date().toISOString();
    outcome = "success";
    return { ...result, url, domain: new URL(url).hostname, title: cleanTitle(parseJinaTitle(markdown, result.title)),
      text, reader: "jina", checkedAt, readAt: checkedAt,
      publishedAt: evidenceDate(markdown.match(/^Published Time:\s*(\S+)/imu)?.[1]) || (url === result.url ? result.publishedAt : undefined),
    };
  } catch (error) {
    pauseProvider(provider, error);
    return null;
  } finally {
    recordProviderCall(provider, outcome, Date.now() - started);
  }
}

export async function fetchPageText(result: SearchResult, options: { signal?: AbortSignal; timeoutMs?: number; product?: boolean; scatter?: boolean } = {}): Promise<FetchedSource | null> {
  const timeoutMs = options.timeoutMs || 9000;
  const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(options.signal ? [options.signal] : [])]);
  let target: string;
  try {
    // Validate before either the direct reader or the third-party reader sees it.
    target = safeSourceUrl(result);
    await publicAddresses(new URL(target).hostname, undefined, signal);
  } catch {
    return null;
  }

  try {
    const directBudget = Math.max(1, Math.min(4200, Math.floor(timeoutMs * 0.4)));
    const direct = await fetchDirect(result, AbortSignal.any([signal, AbortSignal.timeout(directBudget)]), options.product, options.scatter);
    if (direct) return direct;
  } catch {
    // Retain time for the alternate readers.
  }
  if (signal.aborted) return null;

  if (!canSendToExternalReader(target)) return null;
  const revised = { ...result, url: target };
  const firecrawlFirst = !options.product && /\/(?:interactive|graphics|embed)\//iu.test(new URL(target).pathname);
  const readFirecrawl = () => readFirecrawlPage(revised, target, signal);
  const readJina = () => fetchViaJina(revised, signal);
  const readers = firecrawlFirst ? [readFirecrawl, readJina] : [readJina, readFirecrawl];
  if (parallelSearchEnabled()) readers.push(async () => readParallelPage(revised, target, signal));
  if (providerFreeApproved("tavily")) readers.push(async () => readTavilyPage(revised, target, signal));
  for (const read of readers) {
    if (signal.aborted) break;
    const page = await read().catch(() => null);
    if (page && canSendToExternalReader(page.url)) {
      const destination = new URL(assertPublicHttpUrl(page.url));
      const addresses = await publicAddresses(destination.hostname, undefined, signal).catch(() => null);
      if (addresses) return page;
    }
  }
  return null;
}

function canSendToExternalReader(target: string) {
  const url = new URL(target);
  return url.protocol === "https:" && !url.hash &&
    !/(?:^|\/)(?:account|admin|login|private|settings|share|sessions?)(?:\/|$)/iu.test(url.pathname) &&
    ![...url.searchParams.keys()].some(key => /token|secret|session|password|signature|auth|api[-_]?key/iu.test(key));

}
