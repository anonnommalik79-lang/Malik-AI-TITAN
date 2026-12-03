import type { FreshnessIntent } from "../ai/freshness-intent"
import type { MalikWebSource } from "../ai/web-research-types"
import { isSocialEvidenceSource, sanitizeEvidenceText } from "./evidence"

const DATED_REPORT_MAX_MS = 30 * 86_400_000
const wireServices = /\b(?:associated press|reuters|agence france[- ]presse|afp)\b/iu
const aggregator = /^(?:news\.google\.com|grounding-api-redirect\.vertexaisearch\.cloud\.google\.com)$/iu

/** Opened article text, or a typed receipt from a live primary-source endpoint. */
export function isReadEvidence(source: MalikWebSource, intent: FreshnessIntent): boolean {
  if (!source.snippet?.trim() || aggregator.test(source.domain) || isSocialEvidenceSource(source)) return false
  if (source.provider === "github-releases" && source.currentCatalog && source.authority === "primary") return true
  if (source.provider === "nationalbank-official-quote" && source.authority === "primary") return true
  if (source.provider?.startsWith("publisher-releases:") && source.currentCatalog && source.authority === "primary") return true
  if (!source.readAt) return false
  if (intent.historical || intent.lastOccurrence || intent.upcoming || intent.category === "STATIC") return true
  if (intent.window) return source.freshness === "recent"
  if (source.freshness === "outside-window") return false
  if (intent.reason === "life-status") {
    const published = Date.parse(source.eventAt || source.publishedAt || "")
    return Number.isFinite(published) && Date.parse(intent.checkedAt) - published <= 90 * 86_400_000
  }
  if (intent.category === "LIVE" || intent.news) {
    const published = Date.parse(source.eventAt || source.publishedAt || "")
    return Number.isFinite(published) && Date.parse(intent.checkedAt) - published <= DATED_REPORT_MAX_MS
  }
  return source.freshness !== "old" || source.authority === "primary"
}

const words = (text: string) => [...new Set(text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])]
const stop = new Set("что кто какие какой когда где сколько сегодня последний последние проверь перепроверь about which where what when today latest please current news қайта қандай қашан жаңалық".split(" "))
const significant = (text: string) => words(text).filter(word => !stop.has(word))

export function relevantPageExcerpt(question: string, text: string, max: number) {
  const safe = sanitizeEvidenceText(text, 18_000)
  const tokens = significant(question)
  if (!tokens.length || safe.length <= max) return safe.slice(0, max)
  const passages = Array.from({ length: Math.ceil(safe.length / 750) }, (_, index) => {
    const start = index * 750
    const value = safe.slice(Math.max(0, start - 120), start + 870)
    const lower = value.toLowerCase()
    return { value, index, score: tokens.filter(token => lower.includes(token)).length }
  })
  const chosen = passages.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, Math.max(1, Math.floor(max / 830)))
  return chosen.sort((a, b) => a.index - b.index).map(passage => passage.value).join("\n[…]\n").slice(0, max)
}

function publicationKey(source: MalikWebSource) {
  const lower = source.domain.replace(/^www\.|^m\.|^amp\./gu, "").toLowerCase()
  const parts = lower.split(".")
  return parts.slice(parts.length > 2 && /^(?:co|com|net|org|gov)\.[a-z]{2}$/u.test(parts.slice(-2).join(".")) ? -3 : -2).join(".")
}

export function independentReadEvidence(sources: readonly MalikWebSource[], intent: FreshnessIntent) {
  const accepted: MalikWebSource[] = []
  const fingerprints: Array<{ publisher: string; wire?: string; title: string[]; passages: Set<string> }> = []
  for (const source of sources) {
    if (!isReadEvidence(source, intent)) continue
    const publisher = publicationKey(source)
    const wire = wireServices.exec(`${source.title} ${(source.snippet || "").slice(0, 350)}`)?.[0].toLowerCase().replace(/associated press/gu, "ap").replace(/agence france[- ]presse/gu, "afp")
    const title = significant(source.title)
    const text = (source.snippet || "").toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)?.slice(0, 160) || []
    const passages = new Set(text.slice(0, -3).map((_, index) => text.slice(index, index + 4).join(" ")))
    const syndicated = (other: Set<string>) => {
      if (Math.min(other.size, passages.size) < 7) return false
      const shared = [...passages].filter(fragment => other.has(fragment)).length
      return shared / Math.min(other.size, passages.size) >= 0.8
    }
    if (fingerprints.some(prev => syndicated(prev.passages) || prev.publisher === publisher || wire && prev.wire === wire
      || Math.min(title.length, prev.title.length) >= 4 && title.filter(token => prev.title.includes(token)).length / Math.max(title.length, prev.title.length) >= 0.8)) continue
    fingerprints.push({ publisher, wire, title, passages })
    accepted.push(source)
  }
  return accepted
}

const death = /(?<!\p{L})(?:died|passed away|dead|death|dies|obituary|умер(?:ла|ли)?|скончал(?:ся|ась|ись)|погиб(?:ла|ли)?|кончин\p{L}*|қайтыс болды)(?!\p{L})/iu
const alive = /(?:still alive|is alive|death hoax|\bnot dead\b|(?:не\s+умер(?:ла)?|не\s+скончал(?:ся|ась)|жив(?:а)?|тірі)(?!\p{L})|қайтыс болған жоқ)/iu

function lifePolarity(value: string) {
  if (alive.test(value)) return "alive"
  return death.test(value) ? "dead" : undefined
}

export function lifeStatusEvidence(sources: readonly MalikWebSource[], intent: FreshnessIntent) {
  return independentReadEvidence(sources, intent).flatMap(source => {
    // A headline and its article need to speak about the same status.
    const status = lifePolarity(source.title)
    const body = source.snippet || ""
    return status && lifePolarity(body) === status ? [{ status, source }] : []
  })
}

export function sufficientReadEvidence(sources: readonly MalikWebSource[], intent: FreshnessIntent) {
  const independent = independentReadEvidence(sources, intent)
  if (intent.reason === "life-status") {
    const claims = lifeStatusEvidence(independent, intent)
    return claims.length >= 2 && claims.every(claim => claim.status === claims[0].status)
  }
  if (intent.lastOccurrence) return independent.some(source => source.occurrence && source.occurrence.end.startsWith(intent.localDate.slice(0, 4)))
  return independent.some(source => source.authority === "primary") || independent.length >= (intent.news || intent.recheck || intent.reason === "office-holder" ? 2 : 1)
}

export function supportsLifeStatus(answer: string, cited: readonly MalikWebSource[], sources: readonly MalikWebSource[], intent: FreshnessIntent) {
  if (intent.reason !== "life-status") return true
  const asserted = lifePolarity(answer)
  if (!asserted) return false
  const verified = lifeStatusEvidence(sources, intent)
  return verified.length >= 2 && verified.every(claim => claim.status === asserted) && verified.some(claim => cited.includes(claim.source))
}
