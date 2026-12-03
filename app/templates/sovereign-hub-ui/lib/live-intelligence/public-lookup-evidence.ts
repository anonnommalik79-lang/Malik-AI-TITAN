import { publicLookupLatin, type PublicLookup } from "../ai/public-lookup"
import type { MalikWebSource } from "../ai/web-research-types"

const words = (text: string) => [...text.matchAll(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)]
const key = (text: string) => publicLookupLatin(text).replace(/['’-]/gu, "").replace(/q/gu, "k")
type Match = { score: number; variant?: string; label?: string; at?: number }

function oneEdit(left: string, right: string): boolean {
  if (left === right || Math.min(left.length, right.length) < 4 || Math.abs(left.length - right.length) > 1) return false
  if (left.length > right.length) [left, right] = [right, left]
  let index = 0
  while (index < left.length && left[index] === right[index]) index++
  if (left.length !== right.length) return left.slice(index) === right.slice(index + 1)
  return left.slice(index + 1) === right.slice(index + 1) ||
    left[index] === right[index + 1] && left[index + 1] === right[index] && left.slice(index + 2) === right.slice(index + 2)
}

function textMatch(lookup: PublicLookup, text: string, mode: "exact" | "either" | "spelling" = "exact"): Match | undefined {
  if (lookup.term.startsWith("@")) {
    if (mode === "spelling") return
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
    if (!differing.length || surnameFirst) {
      if (mode !== "spelling") return { score: 2, at: first.index }
      continue
    }
    const dictionaryEntry = lookup.kind === "term" && expected.length === 1 && start === 0 && expected[0].length >= 5
    if (mode !== "exact" && (expected.length >= 2 || dictionaryEntry) && differing.length === 1 && oneEdit(expected[differing[0]], actual[differing[0]])) {
      corrected ||= { score: 1, variant: actual.join(" "), label, at: first.index }
    }
  }
  return corrected
}

function lookupMatch(lookup: PublicLookup, source: MalikWebSource): Match | undefined {
  if (/^(?:just a moment|access denied|verify you are human|captcha required|проверка браузера|доступ запрещ[её]н)(?!\p{L})/iu.test(source.title)) return
  if (/(?:\b(?:people search|reverse phone lookup|find their address|background checks?)\b|(?:обратный поиск (?:номера|телефона)|база частных адресов))/iu.test(source.title)) return
  const title = textMatch(lookup, source.title, "either")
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

function publisherDomain(source: MalikWebSource): string {
  const parts = source.domain.toLowerCase().split(".")
  const suffix = parts.at(-1)?.length === 2 && /^(?:co|com|net|org|gov|edu|ac)$/u.test(parts.at(-2) || "") ? 3 : 2
  return parts.slice(-suffix).join(".")
}

function referenceProfile(source: MalikWebSource): boolean {
  return source.authority === "primary" || /^(?:wikipedia\.org|britannica\.com|[^.]+\.gov|gov\.[a-z]{2})$/u.test(publisherDomain(source))
}

/** Reserve a reading slot for an independently titled spelling when headlines repeat a typo. */
export function publicLookupReadOrder(lookup: PublicLookup, sources: readonly MalikWebSource[], limit: number): MalikWebSource[] {
  if (limit < 2 || sources.length <= limit) return [...sources]
  const alternate = sources.find(source => referenceProfile(source) && !textMatch(lookup, source.title) && textMatch(lookup, source.title, "spelling"))
  if (!alternate || sources.slice(0, limit).includes(alternate)) return [...sources]
  return [sources[0], alternate, ...sources.slice(1).filter(source => source !== alternate)]
}

/** Decide between the requested spelling and a variant corroborated by two publishers. */
export function resolvePublicLookup(lookup: PublicLookup, sources: readonly MalikWebSource[]): { sources: MalikWebSource[]; spelling?: string } {
  const candidates = ranks(lookup, sources.filter(source => source.readAt && (source.snippet || "").trim().length >= 45))
  const exact = candidates.filter(({ match }) => match.score >= 2).map(({ source }) => source)
  const exactProfiles: MalikWebSource[] = []
  const variants = new Map<string, { label: string; sources: MalikWebSource[]; bodyPublishers: Set<string>; anchor: boolean }>()
  for (const { source } of candidates) {
    const title = textMatch(lookup, source.title, "spelling")
    const snippet = (source.snippet || "").slice(0, 4200)
    const body = textMatch(lookup, snippet, "spelling")
    const variant = title || body
    const exactTitle = textMatch(lookup, source.title)
    const exactBody = textMatch(lookup, snippet)
    if (exactBody && exactTitle) exactProfiles.push(source)
    if (!variant?.variant || !variant.label) continue
    const anchor = Boolean(title && !exactTitle && (referenceProfile(source) || body?.variant === title.variant))
    const group = variants.get(variant.variant) || { label: variant.label, sources: [], bodyPublishers: new Set<string>(), anchor: false }
    if (body?.variant === variant.variant && !exactBody) group.bodyPublishers.add(publisherDomain(source))
    if (anchor) group.label = variant.label
    if (anchor) group.sources.unshift(source)
    else group.sources.push(source)
    group.anchor ||= anchor
    variants.set(variant.variant, group)
  }
  const supported = [...variants.values()].filter(group => new Set(group.sources.map(publisherDomain)).size >= 2)
  const [correction] = supported
  const corroborated = correction && (correction.anchor || correction.bodyPublishers.size >= 2)
  const exactConfirmed = exactProfiles.some(referenceProfile) || new Set(exactProfiles.map(publisherDomain)).size >= 2
  if (supported.length === 1 && (!exact.length || corroborated && !exactConfirmed)) {
    return { sources: correction.sources, spelling: correction.label }
  }
  return { sources: exact }
}

export function verifiedPublicLookupSources(lookup: PublicLookup, sources: readonly MalikWebSource[]): MalikWebSource[] {
  return resolvePublicLookup(lookup, sources).sources
}

export function publicLookupPassage(lookup: PublicLookup, body: string): string {
  const text = body.slice(0, 18_000)
  const match = textMatch(lookup, text, "either")
  if (match?.at === undefined || match.at < 300) return text.slice(0, 1800)
  const start = Math.max(0, match.at - 120)
  return text.slice(start, start + 1800)
}

const placeWord = "\\p{Lu}[\\p{L}’'‑-]+"
const placeName = "(" + placeWord + "(?:\\s+" + placeWord + "){0,3})"
const kazakhPlaceType = "(?:қаласында|ауылында|ауданында|облысында)"
const birthPlaces = [
  new RegExp("(?<!\\p{L})(?:[Рр]одил(?:ся|ась|ись)[^.!?;\\n]{0,55}?\\s+в\\s+(?:городе\\s+)?|[Мм]есто\\s+рождения\\s*[:—–-]\\s*)" + placeName, "gu"),
  new RegExp("(?<!\\p{L})(?:[Bb]orn[^.!?;\\n]{0,65}?\\s+in\\s+(?:the city of\\s+)?|(?:[Bb]irthplace|[Pp]lace of birth)\\s*[:—–-]\\s*)" + placeName, "gu"),
  new RegExp("(" + placeWord + ")(?:\\s+" + kazakhPlaceType + ")?\\s+дүниеге\\s+кел(?:ді|ген)(?!\\p{L})", "gu"),
  new RegExp("(" + placeWord + "(?:да|де|та|те)|" + placeWord + "(?=\\s+" + kazakhPlaceType + "))(?:\\s+" + kazakhPlaceType + ")?\\s+ту(?:ған|ылды)(?!\\p{L}|\\s+(?:жер|қала|ауыл|аудан|күн|жыл)\\p{L}*)", "gu"),
  new RegExp("(?<!\\p{L})[Тт]уған\\s+жері(?:\\s*[:—–-]\\s*|\\s+)(" + placeWord + ")", "gu"),
]

function extractBirthPlaces(text: string): string[] {
  const visible = text.replace(/[*_]/gu, "").replace(/\[\d{1,3}\]/gu, "").replace(/(?<=\d)\s*г\.(?=\s)/gu, " года")
  return birthPlaces.flatMap(pattern => [...visible.matchAll(pattern)].map(match => match[1]))
}

function placeForms(name: string): string[] {
  const base = publicLookupLatin(name).replace(/q/gu, "k")
  if (!/\p{Script=Cyrillic}/u.test(name)) return [base]
  return [base, base.replace(/(?:da|de|ta|te)$/u, ""), base.replace(/[aeiuy]$/u, "")]
}

export function supportsPublicBirthplace(text: string, sources: readonly MalikWebSource[], required: boolean): boolean {
  const claimed = extractBirthPlaces(text)
  if (!claimed.length) return !required
  const stated = sources.flatMap(source => source.readAt ? extractBirthPlaces(source.snippet || "").flatMap(placeForms) : [])
  return claimed.every(place => placeForms(place).some(form => form.length >= 3 && stated.includes(form)))
}

export function publicBirthplaceEvidence(lookup: PublicLookup, sources: readonly MalikWebSource[]) {
  const records = verifiedPublicLookupSources(lookup, sources).flatMap(source => {
    const places = extractBirthPlaces(source.title + "\n" + (source.snippet || ""))
    if (!places.length) return []
    const forms = placeForms(places[0])
    return places.every(place => placeForms(place).some(form => forms.includes(form)))
      ? [{ source, place: places.sort((a, b) => a.length - b.length)[0] }] : []
  })
  if (!records.length) return
  const reference = placeForms(records[0].place)
  if (records.some(record => !placeForms(record.place).some(form => reference.includes(form)))) return
  return records.sort((a, b) => a.place.length - b.place.length)[0]
}

const profileRole = /(?<!\p{L})(?:пев(?:ец|ица)|акт(?:ёр|ер|риса)|режисс[её]р|композитор|журналист|писатель(?:ница)?|спортсмен(?:ка)?|блогер|музыкант|предприниматель(?:ница)?|әнші|актер|әртіс|жазушы|журналист|спортшы|сазгер|кәсіпкер|singer|actor|actress|director|composer|journalist|writer|athlete|musician|entrepreneur)(?!\p{L})/iu

/** A descriptive heading can answer what the person does when model synthesis fails. */
export function publicProfileHeading(lookup: PublicLookup, sources: readonly MalikWebSource[]) {
  if (lookup.kind === "term" || lookup.detail) return
  const headings = sources.flatMap(source => {
    if (!source.readAt) return []
    const [name, label] = source.title.split(/\s+[—–-]\s+/u, 2)
    const role = label?.split(/[:|,]/u, 1)[0].trim()
    if (!role || role.length > 65 || !profileRole.test(role) || !textMatch(lookup, name)) return []
    return [{ source, heading: name.trim() + " — " + role }]
  })
  if (new Set(headings.map(({ heading }) => heading.toLowerCase())).size === 1) return headings[0]
}
