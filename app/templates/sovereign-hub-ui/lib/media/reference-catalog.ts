import type { ReferenceVisualPlan } from "@/lib/ai/reference-visual-policy"
import { officialIPhonePhoto } from "./official-product-photos"
import { verifiedPortrait } from "./verified-portraits"
import { referenceBrandAsset } from "./reference-brand-assets"
import { resolveVisualContext, visualContextMatches } from "../ai/visual-context"

export type MalikVisualImage = { url: string; alt: string; sourceUrl?: string; credit?: string; license?: string; role?: "logo" }
export const REFERENCE_METADATA_LIMIT = 48 * 1024
export const REFERENCE_RESULT_LIMIT = 8 * 1024
const IMAGE_HOSTS = new Set(["upload.wikimedia.org", "thumb.wikimedia.org", "images.unsplash.com", "images.pexels.com", "cdn.pixabay.com", "i.imgur.com", "ipcdn-web.apple.com", "cdsassets.apple.com", "imgs.search.brave.com", "serpapi.com"])

export function isSafeVisualUrl(value: string): boolean {
  if (value === "/reference-photos/elon-musk.jpg" || value === "/brand/malik-mark.svg") return true
  // Only the server can mint this ticket. The delivery route verifies its HMAC
  // before redirecting; model-authored external image URLs remain disallowed.
  if (isSignedReferencePhotoUrl(value)) return true
  try {
    if (!value || value.length > 1500) return false
    const url = new URL(value)
    return url.protocol === "https:" && !url.username && !url.password && (IMAGE_HOSTS.has(url.hostname.toLowerCase()) || /^encrypted-tbn\d+\.gstatic\.com$/u.test(url.hostname.toLowerCase()))
  } catch { return false }
}

export function isSignedReferencePhotoUrl(value: string): boolean {
  return /^\/api\/chat\/reference-photo\?u=[A-Za-z0-9_-]{10,2100}&e=\d{10}&s=[a-f0-9]{64}$/u.test(value)
}

/** Search results can name public CDNs outside our fixed catalogue allowlist. */
export function isPublicReferenceUrl(value: string): boolean {
  try {
    if (!value || value.length > 1500 || /[\r\n]/u.test(value)) return false
    const url = new URL(value), host = url.hostname.toLowerCase().replace(/\.$/u, "")
    return url.protocol === "https:" && !url.username && !url.password && (!url.port || url.port === "443")
      && host.includes(".") && !host.includes(":") && !/^[\d.]+$/u.test(host)
      && !/(?:^|\.)(?:localhost|local|internal|lan|invalid|test)$/u.test(host)
      && !/(?:^|\.)(?:nip\.io|sslip\.io|localtest\.me)$/u.test(host)
      && ![...url.searchParams.keys()].some((key) => /^(?:api[_-]?key|access[_-]?token|authorization|password)$/iu.test(key))
  } catch { return false }
}

export function cleanReferenceLabel(value: string): string {
  return String(value || "").replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim().slice(0, 115)
}

/** Streaming size guard: never buffer an unbounded catalogue response. */
export async function readReferenceJson(response: Response, limit = REFERENCE_METADATA_LIMIT): Promise<unknown> {
  if (!response.ok || !response.body) return null
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body.cancel()
    return null
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ""
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > limit) { await reader.cancel(); return null }
      text += decoder.decode(chunk.value, { stream: true })
    }
    return JSON.parse(text + decoder.decode()) as unknown
  } finally { reader.releaseLock() }
}

/** Bounded and safe even when metadata is restored from browser storage. */
export function sanitizeReferenceImages(value: unknown): MalikVisualImage[] {
  if (!Array.isArray(value)) return []
  const images: MalikVisualImage[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (!item || typeof item !== "object" || typeof item.url !== "string" || typeof item.alt !== "string" || !isSafeVisualUrl(item.url)) continue
    const url = new URL(item.url, "https://malikaiworld.world")
    for (const key of [...url.searchParams.keys()]) if (key.startsWith("utm_")) url.searchParams.delete(key)
    const identity = referenceAssetIdentity(url.href)
    if (seen.has(identity)) continue
    let sourceUrl: string | undefined
    try {
      const source = new URL(item.sourceUrl)
      if (isPublicReferenceUrl(source.href)
        && (["commons.wikimedia.org", "unsplash.com", "support.apple.com", "en.wikipedia.org", "ru.wikipedia.org", "kk.wikipedia.org", "pixabay.com", "openverse.org"].includes(source.hostname) || (typeof item.credit === "string" && /^(?:(?:Brave|Serper|Tavily|SerpApi) Images|Openverse(?: · .+)?)$/u.test(item.credit)
          && source.hostname.includes(".") && !source.hostname.endsWith(".local")
          && !/^\d+(?:\.\d+){3}$/u.test(source.hostname)))) sourceUrl = source.href
    } catch { /* Attribution can be absent on model-authored Markdown. */ }
    const safeUrl = item.url.startsWith("/") ? url.pathname + url.search : url.href
    const image = { url: safeUrl, alt: cleanReferenceLabel(item.alt), sourceUrl,
      credit: cleanReferenceLabel(item.credit || ""), license: cleanReferenceLabel(item.license || ""), ...(item.role === "logo" ? { role: "logo" as const } : {}) }
    if (new TextEncoder().encode(JSON.stringify([...images, image])).byteLength > REFERENCE_RESULT_LIMIT) break
    images.push(image)
    seen.add(identity)
    if (images.length === 3) break
  }
  return images
}

/** Wikimedia thumbnail size and thumbnail hostname do not identify a new photo. */
export function referenceAssetIdentity(value: string): string {
  const url = new URL(value)
  url.hash = ""
  for (const key of [...url.searchParams.keys()]) if (/^utm_/iu.test(key)) url.searchParams.delete(key)
  if (url.hostname === "upload.wikimedia.org" || url.hostname === "thumb.wikimedia.org") {
    const thumbnail = /^\/wikipedia\/([a-z-]+)\/thumb\/([a-f]\/[a-f]{2}\/[^/]+)\/[^/]+$/iu.exec(url.pathname)
    if (thumbnail) return "wikimedia:" + thumbnail[1] + "/" + thumbnail[2]
    const original = /^\/wikipedia\/([a-z-]+)\/([a-f]\/[a-f]{2}\/[^/]+)$/iu.exec(url.pathname)
    if (original) return "wikimedia:" + original[1] + "/" + original[2]
  }
  url.searchParams.sort()
  return url.href
}

type CommonsPage = { title?: string; index?: number; imageinfo?: Array<{ mime?: string; thumburl?: string; descriptionurl?: string; width?: number; height?: number; extmetadata?: Record<string, { value?: string }> }> }

/** Wikimedia renders SVG emblems, maps and icons as "…/x.svg/500px-x.svg.png". */
export function isVectorThumbnail(url: string): boolean {
  return /\.svg\/\d+px-[^/]*\.svg\.png(?:$|\?)/iu.test(String(url || ""))
}

const WEAK_PHOTO_TITLE = /(?:\bicon\b|\bpictogram\b|\bsymbol\b|\bemblem\b|\bcoat of arms\b|\bflag of\b|\blocator\b|\bmap\b|\bscreenshot\b|\bsignature\b|\bautograph\b|\bstamp\b|\bbanknote\b|\bcoin\b|\bqr\b|иконк|эмблем|герб|карта|подпись|марка)/iu

/**
 * How strong a catalogue picture is for a photo answer: a real, large photo
 * whose title names the subject beats a small file, an icon, an emblem, a
 * map or an odd panorama. Ties keep the catalogue's own search order.
 */
export function referencePhotoQuality(query: string, title: string, media?: { mime?: string; thumburl?: string; width?: number; height?: number }, wantsLogo = false): number {
  let score = referenceTitleCoverage(query, title) * 4
  const vector = /svg/iu.test(media?.mime || "") || isVectorThumbnail(media?.thumburl || "")
  if (!wantsLogo && vector) score -= 3
  if (!wantsLogo && WEAK_PHOTO_TITLE.test(title) && !WEAK_PHOTO_TITLE.test(query)) score -= 2
  const width = Number(media?.width) || 0, height = Number(media?.height) || 0
  if (width && height) {
    const longest = Math.max(width, height), ratio = width / height
    if (longest < 500) score -= 3
    else if (longest < 900) score -= 1
    else if (longest >= 1600) score += .5
    if (ratio > 2.6 || ratio < .38) score -= 1.5
  }
  return score
}

/**
 * Ask for several queries without waiting for each in turn: the first query
 * starts at once, the next one only if the previous has not answered within
 * `hedgeMs`. The earliest query (in order) that yields pictures wins.
 */
async function firstHedged<T>(items: string[], hedgeMs: number, signal: AbortSignal, run: (item: string) => Promise<T[]>): Promise<T[]> {
  if (!items.length || signal.aborted) return []
  return new Promise((resolve) => {
    const results: Array<T[] | undefined> = Array.from({ length: items.length }, () => undefined)
    let started = 0, settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (value: T[]) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener("abort", aborted)
      resolve(value)
    }
    const aborted = () => finish([])
    const check = () => {
      for (let index = 0; index < items.length; index++) {
        const result = results[index]
        // An earlier query is still running: its answer takes precedence.
        if (result === undefined) return
        if (result.length) { finish(result); return }
      }
      finish([])
    }
    const launch = () => {
      if (settled || started >= items.length) return
      const index = started++
      void run(items[index]).catch(() => [] as T[]).then((value) => {
        results[index] = value
        // An empty answer starts the next query straight away.
        if (!value.length) launch()
        check()
      })
      clearTimeout(timer)
      if (started < items.length) timer = setTimeout(launch, hedgeMs)
    }
    signal.addEventListener("abort", aborted, { once: true })
    launch()
  })
}

function titleWords(text: string): string[] {
  return text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/^file:/u, "").split(/[^\p{L}\p{N}]+/u).filter((word) => (word.length > 1 || /^[\divxlcdm]$/u.test(word) || /^\d+$/u.test(word)) && !["the", "of", "in", "and"].includes(word))
}

function unrelatedNamesake(query: string, title: string): boolean {
  const namesakes = /(?:airport|university|station|statue|museum|autograph|signature|аэропорт|университет|памятник|станци[яи]|автограф|подпись|мұражай|әуежай)/giu
  const words = title.toLowerCase().match(namesakes) || []
  return words.some((word) => !query.toLowerCase().includes(word))
}

function catalogueHeaders(): Record<string, string> {
  return typeof window === "undefined"
    ? { Accept: "application/json", "User-Agent": "MalikAI/1.0 (https://malikaiworld.world)" }
    : { Accept: "application/json" }
}

/** Identity/model searches must not return an airport, namesake or another model. */
export function referenceTitleScore(query: string, title: string): number {
  const wanted = titleWords(query), actual = titleWords(title)
  if (!wanted.length || !actual.length) return 0
  if (/(?:iphone|galaxy|pixel)/iu.test(query)) {
    const variants = ["pro", "max", "plus", "ultra", "mini", "air", "fold", "flip"]
    if (variants.some((word) => wanted.includes(word) !== actual.includes(word))) return 0
  }
  const matched = wanted.filter((word) => actual.includes(word)).length
  return matched === wanted.length ? matched / actual.length : 0
}

/** Put the exact-model check on every entity catalogue, not only Commons. */
export function referenceEntityTitleMatches(query: string, title: string): boolean {
  if (unrelatedNamesake(query, title) || referenceTitleScore(query, title) === 0) return false
  const model = /\b(iphone|pixel|galaxy)\s+([a-z]?\d+[a-z]?)\b/iu.exec(query)
  if (!model) return true
  const generations = [...title.matchAll(/\b(iphone|pixel|galaxy)\s+([a-z]?\d+[a-z]?)\b/giu)]
    .filter((entry) => entry[1].toLowerCase() === model[1].toLowerCase())
  return !generations.some((entry) => entry[2].toLowerCase() !== model[2].toLowerCase())
}

/** Search rank alone is insufficient: every subject word must occur in metadata. */
export function referenceTitleCoverage(query: string, title: string): number {
  const wanted = [...new Set(titleWords(query))]
  const actual = new Set(titleWords(title))
  return wanted.length ? wanted.filter((word) => actual.has(word)).length / wanted.length : 0
}

/**
 * «Retouched with AI-assisted tools (Higgsfield)» names a tool, not the subject.
 * A named subject (a brand, a place) must be in the file's title, or appear in
 * its description other than as the software it was made with.
 */
export function namedSubjectInFile(topic: string, fileTitle: string, description: string): boolean {
  if (!/\p{Lu}/u.test(topic)) return true
  if (referenceTitleCoverage(topic, fileTitle) >= 0.5) return true
  const text = description.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ")
  const words = titleWords(topic).filter((word) => word.length >= 3)
  return words.length > 0 && words.every((word) => {
    const at = text.toLowerCase().indexOf(word)
    if (at < 0) return false
    return !/(?:retouch\p{L}*|edit\p{L}*|made|creat\p{L}*|generat\p{L}*|process\p{L}*|enhanc\p{L}*|upscal\p{L}*|render\p{L}*|tools?|software|app(?:lication)?|using|via|обработ\p{L}*|создан\p{L}*|сгенерир\p{L}*)\b[^.]{0,60}$/iu.test(text.slice(Math.max(0, at - 80), at))
  })
}

export function referenceTopicMatches(query: string, metadata: string): boolean {
  const descriptors = new Set(["photo", "photos", "image", "images", "picture", "pictures", "diagram", "illustration", "фото", "фотографии", "схема"])
  const wanted = titleWords(query).filter((word) => !descriptors.has(word))
  const actual = titleWords(metadata.replace(/<[^>]*>/gu, " ").slice(0, 4096))
  return Boolean(wanted.length && wanted.every((word) => actual.includes(word)
    || (word.length > 4 && actual.some((term) => term === word.replace(/s$/u, "") || term.replace(/s$/u, "") === word))))
}

/** Used by every catalogue/provider, including server and browser fallbacks. */
export function referenceContextMatches(plan: ReferenceVisualPlan, metadata: string): boolean {
  return visualContextMatches(plan.context || resolveVisualContext(plan.topic), metadata)
}

type LookupOptions = { excludedUrls?: string[]; skipOfficial?: boolean; fast?: boolean }

function wasExcluded(url: string, options: LookupOptions): boolean {
  if (!options.excludedUrls?.length) return false
  try {
    const normalized = new URL(url, "https://malikaiworld.world")
    for (const key of [...normalized.searchParams.keys()]) if (key.startsWith("utm_")) normalized.searchParams.delete(key)
    return options.excludedUrls.includes(url.startsWith("/") ? normalized.pathname : normalized.href)
  } catch { return true }
}

type ArticlePage = { title?: string; index?: number; fullurl?: string; thumbnail?: { source?: string }; pageprops?: Record<string, unknown>; langlinks?: Array<{ lang?: string; title?: string }> }

function canonicalArticleTitle(topic: string, redirects: Array<{ from?: string; to?: string }>): string {
  const normalize = (value: string) => value.replace(/_/gu, " ").normalize("NFKC").toLowerCase().trim()
  let name = topic
  for (let count = 0; count < 6; count++) {
    const next = redirects.find((entry) => normalize(entry.from || "") === normalize(name))?.to
    if (!next || normalize(next) === normalize(name)) break
    name = next
  }
  return name
}

/** Same file on Wikimedia's other thumbnail host; never an unrelated replacement. */
export function referenceThumbnailVariants(url: string): string[] {
  if (!isSafeVisualUrl(url) || url.startsWith("/")) return [url]
  const parsed = new URL(url)
  if (parsed.hostname !== "thumb.wikimedia.org" || !/^\/wikipedia\/[a-z]+\/thumb\//u.test(parsed.pathname)) return [url]
  const alternate = new URL(parsed)
  alternate.hostname = "upload.wikimedia.org"
  return [url, alternate.href]
}

function hasRasterThumbnail(mime: string, url: string): boolean {
  if (!isSafeVisualUrl(url)) return false
  if (/^image\/(?:jpeg|png|webp)$/iu.test(mime)) return true
  // Science and how-to illustrations often originate as SVG/GIF, but Wikimedia
  // serves a small raster preview. Accept that preview, never the original SVG.
  return /^image\/(?:svg\+xml|gif)$/iu.test(mime) && /\.(?:png|jpe?g|webp)$/iu.test(new URL(url).pathname)
}

/** Verified official screen examples. URLs only; no screenshots stored on Render. */
function officialScreen(plan: ReferenceVisualPlan): MalikVisualImage[] {
  if (plan.kind !== "tutorial" || !plan.visualDevice?.some((term) => ["iphone", "ios", "ipad"].includes(term))) return []
  const screens = [
    { terms: ["haptic", "vibrat", "вибрац", "тактил", "ringtone"], id: "f56abde2-8ea5-4060-a1eb-ea260b86ce19", alt: "iPhone · Звуки и тактильные сигналы" },
    { terms: ["privacy", "приватност"], id: "d6aea7a7-a42a-456a-9826-c34ecb72b8c6", alt: "iPhone · Конфиденциальность и безопасность" },
  ]
  const screen = screens.find((entry) => entry.terms.some((term) => plan.visualTerms?.includes(term)))
  return screen ? [{ url: "https://ipcdn-web.apple.com/assets/v2/web/" + screen.id, alt: screen.alt,
    sourceUrl: "https://support.apple.com/guide/iphone/make-your-iphone-your-own-iphefb3daa42/ios", credit: "Apple Support" }] : []
}

async function lookupArticleImages(plan: ReferenceVisualPlan, signal: AbortSignal, options: LookupOptions): Promise<MalikVisualImage[]> {
  // Article thumbnails improve coverage for RU/KZ questions and abstract concepts.
  // An article photo is never passed off as a settings screenshot.
  if (plan.kind === "tutorial") return []
  const topics = [...plan.queries.slice(0, 2)]
  for (const topic of topics) {
    if (signal.aborted) break
    const language = /[әғқңөұүһі]/iu.test(topic) ? "kk" : /[а-яё]/iu.test(topic) ? "ru" : "en"
    const params = new URLSearchParams({ action: "query", format: "json", formatversion: "2", origin: "*", generator: "search", gsrsearch: topic,
      gsrnamespace: "0", gsrlimit: "3", prop: "pageimages|info|pageprops|langlinks", inprop: "url", piprop: "thumbnail", pithumbsize: "1000", pilicense: "free", lllang: "en", lllimit: "1" })
    if (plan.entity) {
      // Canonical article/redirect lookup avoids searching for similarly named places.
      for (const field of ["generator", "gsrsearch", "gsrnamespace", "gsrlimit"]) params.delete(field)
      params.set("titles", topic)
      params.set("redirects", "1")
    }
    try {
      const response = await fetch("https://" + language + ".wikipedia.org/w/api.php?" + params, {
        headers: catalogueHeaders(), credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]),
      })
      const data = await readReferenceJson(response) as { query?: { pages?: ArticlePage[]; redirects?: Array<{ from?: string; to?: string }>; normalized?: Array<{ from?: string; to?: string }> } } | null
      const canonical = canonicalArticleTitle(topic, [...(data?.query?.normalized || []), ...(data?.query?.redirects || [])])
      const pages = (data?.query?.pages || []).sort((a, b) => plan.entity
        ? referenceTitleScore(topic, b.title || "") - referenceTitleScore(topic, a.title || "") || (a.index || 0) - (b.index || 0)
        : (a.index || 0) - (b.index || 0))
      const exactArticle = pages.some(page => referenceTitleScore(canonical, page.title || "") === 1)
      const relevant = pages.filter((page) => referenceContextMatches(plan, page.title || "") && (!exactArticle || referenceTitleScore(canonical, page.title || "") === 1) && !Object.hasOwn(page.pageprops || {}, "disambiguation") && (plan.entity
        ? (referenceTitleScore(canonical, page.title || "") >= 0.65 && !unrelatedNamesake(topic, page.title || "")) : referenceTopicMatches(topic, page.title || "")))
      const images = sanitizeReferenceImages(relevant.flatMap((page) => {
        if (!page.thumbnail?.source || !page.fullurl) return []
        const vector = isVectorThumbnail(page.thumbnail.source)
        if (vector && plan.person) return []
        const url = referenceThumbnailVariants(page.thumbnail.source).find((candidate) => !wasExcluded(candidate, options))
        return url ? [{ url, alt: page.title || plan.topic, sourceUrl: page.fullurl, credit: "Wikipedia · Wikimedia Commons", ...(vector && plan.entity ? { role: "logo" } : {}) }] : []
      }))
      if (images.length) return plan.entity ? images.slice(0, 1) : images
      // The English article often has a free portrait when the local edition does not.
      if (plan.person && topics.length < 3) for (const page of relevant) {
        const english = page.langlinks?.find((link) => link.lang === "en")?.title
        if (english && !topics.includes(english)) { topics.push(english); break }
      }
    } catch { /* Keep the text answer usable. */ }
  }
  return []
}

/** Resolve full/middle names through article search, with the full name in source text. */
async function lookupPersonSearchImages(plan: ReferenceVisualPlan, signal: AbortSignal, options: LookupOptions): Promise<MalikVisualImage[]> {
  for (const topic of plan.queries.slice(0, 2)) {
    if (signal.aborted) break
    const language = /[әғқңөұүһі]/iu.test(topic) ? "kk" : /[а-яё]/iu.test(topic) ? "ru" : "en"
    const params = new URLSearchParams({ action: "query", format: "json", formatversion: "2", origin: "*", list: "search",
      srsearch: '"' + topic + '"', srnamespace: "0", srlimit: "3", srprop: "snippet" })
    try {
      const response = await fetch("https://" + language + ".wikipedia.org/w/api.php?" + params, {
        headers: catalogueHeaders(), credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
      })
      const data = await readReferenceJson(response) as { query?: { search?: Array<{ title?: string; snippet?: string }> } } | null
      const words = titleWords(topic), core = [words[0], words.at(-1)].filter((word): word is string => Boolean(word))
      const titles = (data?.query?.search || []).filter((page) => {
        const title = page.title || ""
        return !unrelatedNamesake(topic, title) && !/(?:\bfilm\b|\bmovie\b|\bbook\b|\bmap\b|фильм|книга|карта)/iu.test(title)
          && (referenceTitleCoverage(topic, title) >= 0.65 || (core.length === 2 && core.every((word) => titleWords(title).includes(word))))
          && referenceTopicMatches(topic, title + " " + (page.snippet || ""))
      }).flatMap((page) => page.title ? [page.title] : []).slice(0, 2)
      if (titles.length) {
        const images = await lookupArticleImages({ ...plan, queries: titles }, signal, options)
        if (images.length) return images.slice(0, 1)
      }
    } catch { /* Retry from cache/server without interrupting the answer. */ }
  }
  return []
}

/** Company logos are searched as logos, never replaced by an office/photo. */
async function lookupLogoImages(plan: ReferenceVisualPlan, signal: AbortSignal, options: LookupOptions): Promise<MalikVisualImage[]> {
  for (const topic of plan.queries.slice(0, 2)) {
    if (signal.aborted) break
    const params = new URLSearchParams({ action: "query", format: "json", formatversion: "2", origin: "*", generator: "search",
      gsrsearch: topic + " logo", gsrnamespace: "6", gsrlimit: "5", prop: "imageinfo", iiprop: "mime|url|extmetadata",
      iiurlwidth: "250", iiextmetadatafilter: "Artist|LicenseShortName" })
    try {
      const response = await fetch("https://commons.wikimedia.org/w/api.php?" + params, { headers: catalogueHeaders(),
        credentials: "omit", referrerPolicy: "no-referrer", signal })
      const data = await readReferenceJson(response) as { query?: { pages?: CommonsPage[] } } | null
      const images = sanitizeReferenceImages((data?.query?.pages || []).sort((a, b) => (a.index || 0) - (b.index || 0)).flatMap((page) => {
        const title = page.title || "", media = page.imageinfo?.[0]
        if (!/logo|symbol|wordmark|logotype|логотип/iu.test(title) || !referenceTopicMatches(topic, title) || unrelatedNamesake(topic, title)) return []
        if (!media?.thumburl || !media.descriptionurl || !hasRasterThumbnail(media.mime || "", media.thumburl)) return []
        const url = referenceThumbnailVariants(media.thumburl).find((candidate) => !wasExcluded(candidate, options))
        return url ? [{ url, sourceUrl: media.descriptionurl, alt: plan.topic + " · логотип", role: "logo",
          credit: media.extmetadata?.Artist?.value || "Wikimedia Commons", license: media.extmetadata?.LicenseShortName?.value || "" }] : []
      }))
      if (images.length) return images.slice(0, 1)
    } catch { /* Keep the name/description instead of substituting a stock photo. */ }
  }
  return []
}

/** Browser-first metadata lookup; the server uses this same bounded catalogue. */
export async function lookupReferenceImages(plan: ReferenceVisualPlan, signal?: AbortSignal, options: LookupOptions = {}): Promise<MalikVisualImage[]> {
  if (signal?.aborted) return []
  const brand = referenceBrandAsset(plan.topic) || plan.queries.map(referenceBrandAsset).find(Boolean)
  if (brand && !options.skipOfficial && plan.kind !== "tutorial" && !plan.person && referenceContextMatches(plan, brand.alt)) {
    const url = referenceThumbnailVariants(brand.url).find((candidate) => !wasExcluded(candidate, options))
    if (url) return sanitizeReferenceImages([{ ...brand, url }])
  }
  if (plan.logo && !plan.person && plan.kind !== "tutorial") return lookupLogoImages(plan,
    signal || AbortSignal.timeout(7500), options)
  // Broad photos have two independent catalogues. Start article thumbnails
  // early if Commons is slow; exact identities still use the canonical path.
  if (options.fast && !plan.entity && plan.kind !== "tutorial") {
    const controller = new AbortController()
    const budget = AbortSignal.any([...(signal ? [signal] : []), controller.signal, AbortSignal.timeout(7500)])
    return new Promise((resolve) => {
      let settled = false, completed = 0
      const finish = (images: MalikVisualImage[]) => {
        if (settled) return
        if (!images.length && ++completed < 2 && !budget.aborted) return
        settled = true
        clearTimeout(timer)
        budget.removeEventListener("abort", aborted)
        controller.abort()
        resolve(images)
      }
      const aborted = () => finish([])
      const timer = setTimeout(() => { void lookupArticleImages(plan, budget, options).catch(() => []).then(finish) }, 180)
      budget.addEventListener("abort", aborted, { once: true })
      if (budget.aborted) { finish([]); return }
      void lookupReferenceImages(plan, budget, { ...options, fast: false }).catch(() => []).then(finish)
    })
  }
  if (signal?.aborted) return []
  const portrait = verifiedPortrait(plan.topic) || plan.queries.map(verifiedPortrait).find(Boolean)
  if (portrait && !options.skipOfficial && !unrelatedNamesake("Elon Musk", plan.topic) && referenceContextMatches(plan, portrait.alt)) {
    const url = [portrait.url, portrait.fallbackUrl].find((candidate) => !wasExcluded(candidate, options))
    if (url) return sanitizeReferenceImages([{ ...portrait, url }])
  }
  const official = officialScreen(plan)
  if (official.length && !options.skipOfficial && !options.excludedUrls?.includes(official[0].url)) return sanitizeReferenceImages(official)
  const product = officialIPhonePhoto(plan.topic) || plan.queries.map(officialIPhonePhoto).find(Boolean)
  if (product && !options.skipOfficial && !options.excludedUrls?.includes(product.url) && referenceContextMatches(plan, product.title)) return sanitizeReferenceImages([{ url: product.url, alt: product.title, sourceUrl: "https://support.apple.com/en-us/108044", credit: "Apple Support" }])
  const totalSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(20000)])
  if (plan.entity) {
    const article = await lookupArticleImages(plan, totalSignal, options)
    if (article.length || totalSignal.aborted) return plan.person ? article.slice(0, 1) : article
    if (plan.person) return lookupPersonSearchImages(plan, totalSignal, options)
  }
  const commons = await firstHedged(plan.queries.slice(0, 2), 900, totalSignal, async (topic) => {
    const params = new URLSearchParams({ action: "query", format: "json", formatversion: "2", origin: "*", generator: "search",
      gsrsearch: topic, gsrnamespace: "6", gsrlimit: "6", prop: "imageinfo", iiprop: "url|mime|size|extmetadata",
      iiextmetadatafilter: "Artist|LicenseShortName|ImageDescription", iiextmetadatalanguage: "en", iiurlwidth: "1000" })
    try {
      const response = await fetch("https://commons.wikimedia.org/w/api.php?" + params, {
        headers: catalogueHeaders(), credentials: "omit", referrerPolicy: "no-referrer",
        // Reserve time for article thumbnails even when both Commons queries stall.
        signal: AbortSignal.any([totalSignal, AbortSignal.timeout(6000)]),
      })
      const data = await readReferenceJson(response) as { query?: { pages?: CommonsPage[] } } | null
      const pages = Array.isArray(data?.query?.pages) ? data.query.pages : []
      // Strongest photo first; equal candidates keep the catalogue's rank.
      const ranked = pages.map((page) => ({ page, quality: referencePhotoQuality(topic, String(page.title || ""), page.imageinfo?.[0], Boolean(plan.logo)) }))
        .sort((a, b) => b.quality - a.quality || (a.page.index || 0) - (b.page.index || 0))
        .map((entry) => entry.page)
      const images = sanitizeReferenceImages(ranked.flatMap((page) => {
        const media = page.imageinfo?.[0]
        // For interface tutorials, reject random product photos and screenshots
        // of unrelated settings (even if Commons ranked them highly).
        const fileTitle = String(page.title || "").toLocaleLowerCase()
        if (!referenceContextMatches(plan, fileTitle + " " + (media?.extmetadata?.ImageDescription?.value || ""))) return []
        if (plan.entity && !referenceEntityTitleMatches(topic, fileTitle)) return []
        if (!plan.entity && plan.kind !== "tutorial" && !referenceTopicMatches(topic, fileTitle + " " + (media?.extmetadata?.ImageDescription?.value || ""))) return []
        if (!plan.entity && plan.kind !== "tutorial" && !namedSubjectInFile(topic, String(page.title || ""), String(media?.extmetadata?.ImageDescription?.value || ""))) return []
        if (plan.kind === "tutorial" && (!plan.visualDevice?.some((term) => fileTitle.includes(term))
          || !plan.visualTerms?.some((term) => fileTitle.includes(term)))) return []
        // Never fall back to the multi-megabyte original when a thumbnail is missing.
        if (!media?.thumburl || !hasRasterThumbnail(media.mime || "", media.thumburl) || !media.descriptionurl) return []
        // A person's or a place's photo is never an emblem, icon or tiny file.
        if (plan.entity && (isVectorThumbnail(media.thumburl) || /svg/iu.test(media.mime || ""))) return []
        if ((Number(media.width) || 1000) < 320 && (Number(media.height) || 1000) < 320) return []
        const url = referenceThumbnailVariants(media.thumburl).find((candidate) => !wasExcluded(candidate, options))
        if (!url) return []
        return [{ url, sourceUrl: media.descriptionurl,
          alt: (page.title || plan.topic).replace(/^File:/i, "").replace(/\.[a-z\d]+$/i, "").replace(/_/g, " "),
          credit: media.extmetadata?.Artist?.value || "Wikimedia Commons", license: media.extmetadata?.LicenseShortName?.value || "" }]
      })).filter((image) => Boolean(image.sourceUrl))
      return images
    } catch { return [] /* A catalogue outage must not interrupt the answer. */ }
  })
  if (commons.length) return commons
  return plan.entity ? [] : lookupArticleImages(plan, totalSignal, options)
}
