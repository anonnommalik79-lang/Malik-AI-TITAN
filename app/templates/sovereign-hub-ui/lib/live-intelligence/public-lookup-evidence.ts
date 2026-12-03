import { publicLookupLatin, type PublicLookup } from "../ai/public-lookup"
import type { MalikWebSource } from "../ai/web-research-types"

const words = (text: string) => [...text.matchAll(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)]
const key = (text: string) => publicLookupLatin(text).replace(/['’-]/gu, "").replace(/q/gu, "k")
type Match = { score: number; variant?: string; at?: number }

function oneEdit(left: string, right: string): boolean {
  if (left === right || Math.min(left.length, right.length) < 4 || Math.abs(left.length - right.length) > 1) return false
  if (left.length > right.length) [left, right] = [right, left]
  let index = 0
  while (index < left.length && left[index] === right[index]) index++
  if (left.length !== right.length) return left.slice(index) === right.slice(index + 1)
  return left.slice(index + 1) === right.slice(index + 1) ||
    left[index] === right[index + 1] && left[index + 1] === right[index] && left.slice(index + 2) === right.slice(index + 2)
}

function textMatch(lookup: PublicLookup, text: string, allowSpelling = false): Match | undefined {
  if (lookup.term.startsWith("@")) {
    const alias = lookup.term.toLowerCase()
    const at = text.toLowerCase().indexOf(alias)
    const bound = /[\p{L}\p{N}_.-]/u
    if (at >= 0 && !bound.test(text[at - 1] || "") && !bound.test(text[at + alias.length] || "")) return { score: 2, at }
    return
  }
  const expected = words(lookup.term).map(item => key(item[0]))
  if (!expected.length || expected.some(word => !word)) return
  const tokens = words(text)
  const keys = tokens.map(item => key(item[0]))
  let corrected: Match | undefined
  for (let start = 0; start + expected.length <= keys.length; start++) {
    const actual = keys.slice(start, start + expected.length)
    const differing = expected.flatMap((word, index) => word === actual[index] ? [] : [index])
    const first = tokens[start], last = tokens[start + expected.length - 1]
    const label = text.slice(first.index, last.index + last[0].length)
    const surnameFirst = expected.length === 2 && expected[0] === actual[1] && expected[1] === actual[0] && /,\s*/u.test(label)
    if (!differing.length || surnameFirst) return { score: 2, at: first.index }
    const dictionaryEntry = lookup.kind === "term" && expected.length === 1 && start === 0 && expected[0].length >= 5
    if (allowSpelling && (expected.length >= 2 || dictionaryEntry) && differing.length === 1 && oneEdit(expected[differing[0]], actual[differing[0]])) {
      corrected ||= { score: 1, variant: actual.join(" "), at: first.index }
    }
  }
  return corrected
}

function lookupMatch(lookup: PublicLookup, source: MalikWebSource): Match | undefined {
  if (/^(?:just a moment|access denied|verify you are human|captcha required|проверка браузера|доступ запрещ[её]н)(?!\p{L})/iu.test(source.title)) return
  if (/(?:\b(?:people search|reverse phone lookup|find their address|background checks?)\b|(?:обратный поиск (?:номера|телефона)|база частных адресов))/iu.test(source.title)) return
  const title = textMatch(lookup, source.title, true)
  if (title?.score === 2) return { ...title, score: 3 }
  const body = textMatch(lookup, (source.snippet || "").slice(0, 4200))
  if (body) return body
  if (lookup.term.startsWith("@")) {
    // Public handles are also used as literal path segments on profile pages.
    try {
      const path = decodeURIComponent(new URL(source.url).pathname)
      if (path.split("/").some(segment => segment.toLowerCase() === lookup.term.toLowerCase())) return { score: 2 }
    } catch { /* An unreadable URL is not proof of a handle. */ }
  }
  return title
}

function ranks(lookup: PublicLookup, sources: readonly MalikWebSource[]) {
  return sources.flatMap(source => {
    const match = lookupMatch(lookup, source)
    return match ? [{ source, match }] : []
  }).sort((a, b) => b.match.score - a.match.score || Number(Boolean(b.source.readAt)) - Number(Boolean(a.source.readAt)))
}

export function rankPublicLookupSources(lookup: PublicLookup, sources: readonly MalikWebSource[]): MalikWebSource[] {
  return ranks(lookup, sources).map(item => item.source)
}

export function hasPublicLookupLead(lookup: PublicLookup, sources: readonly MalikWebSource[]): boolean {
  return ranks(lookup, sources).some(({ match, source }) => match.score >= 2 && (source.snippet || "").trim().length >= 40)
}

/** Spelling corrections require agreement on the same spelling across publishers. */
export function verifiedPublicLookupSources(lookup: PublicLookup, sources: readonly MalikWebSource[]): MalikWebSource[] {
  const candidates = ranks(lookup, sources.filter(source => source.readAt && (source.snippet || "").trim().length >= 45))
  const exact = candidates.filter(({ match }) => match.score >= 2)
  if (exact.length) return exact.map(item => item.source)
  const variants = new Map<string, Set<string>>()
  for (const { source, match } of candidates) {
    if (!match.variant) continue
    const domains = variants.get(match.variant) || new Set<string>()
    const parts = source.domain.toLowerCase().split(".")
    const suffix = parts.at(-1)?.length === 2 && /^(?:co|com|net|org|gov|edu|ac)$/u.test(parts.at(-2) || "") ? 3 : 2
    domains.add(parts.slice(-suffix).join("."))
    variants.set(match.variant, domains)
  }
  const supported = [...variants].filter(([, domains]) => domains.size >= 2)
  if (supported.length !== 1) return []
  return candidates.filter(({ match }) => match.variant === supported[0][0]).map(item => item.source)
}

export function publicLookupPassage(lookup: PublicLookup, body: string): string {
  const text = body.slice(0, 18_000)
  const match = textMatch(lookup, text)
  if (match?.at === undefined || match.at < 300) return text.slice(0, 1800)
  const start = Math.max(0, match.at - 120)
  return text.slice(start, start + 1800)
}
