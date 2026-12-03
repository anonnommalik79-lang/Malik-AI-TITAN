import { canonicalEvidenceUrl, sourceWasRead } from "../ai/source-evidence"

export type UiEvidenceSource = { url?: string; title?: string; snippet?: string; readAt?: string; checkedAt?: string }
export type ChartObservation = { label: string; series?: string; value: number; unit?: string }

const MAX_EVIDENCE = 24_000
const numeric = /^([-$€£₽₸]?)([-+]?\d+(?: \d{3})*(?:[.,]\d+)?(?:e[-+]?\d+)?)(?![\p{N}.,]\d)\s*(.*?)$/iu
const currency = /^(?:USD|KZT|RUB|EUR|GBP|\$|₸|₽|€|£)\s*/iu
const scale = /^(?:тыс\.?|мың|млн\.?|млрд\.?|million|billion|thousand|k|bn)(?![\p{L}\p{N}])/iu
const norm = (text: string) => text.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ")
const unitKey = (text: string) => {
  const key = norm(text).replace(/[.,]$/u, "")
  if (/^(?:usd|\$|us\$|dollars?|доллар\p{L}*)$/iu.test(key)) return "usd"
  if (/^(?:kzt|₸|тенге|теңге)$/iu.test(key)) return "kzt"
  if (/^(?:rub|₽|руб\.?|рубл\p{L}*)$/iu.test(key)) return "rub"
  if (/^(?:eur|€|евро)$/iu.test(key)) return "eur"
  if (/^(?:gbp|£)$/iu.test(key)) return "gbp"
  if (/^(?:%|percent(?:age)?|процент\p{L}*|пайыз)$/iu.test(key)) return "%"
  if (/^(?:kg|кг)$/u.test(key)) return "kg"
  if (/^(?:g|г)$/u.test(key)) return "g"
  return key
}
const countUnits = new Set(["", "unit", "units", "шт", "штук", "ед", "бірлік", "дана"])
const claimKey = (label: string, series = "") => JSON.stringify([norm(label), norm(series)])

const recordPattern = /^(.+?)\s*(?:[:=—–]|\s-\s)\s*((?:[A-Z]{3}\s+|[-+$€£₽₸])*\d.*)$/iu
function splitAssignedRecords(text: string) {
  const chunks = text.split(/\s+\/\s+/u)
  const records: string[] = []
  let current = chunks[0]
  for (const chunk of chunks.slice(1)) {
    if (current.length <= 512 && chunk.length <= 512 && recordPattern.test(current) && recordPattern.test(chunk)) {
      records.push(current)
      current = chunk
    } else current += " / " + chunk
  }
  records.push(current)
  return records
}

type Measurement = { value: number; unit: string }
function measurement(raw: string, declaredUnit = ""): Measurement | undefined {
  const cleaned = norm(raw).replace(/−/gu, "-").replace(/[.!?]$/u, "").trim()
  const prefix = cleaned.match(currency)?.[0].trim() || ""
  const parsed = cleaned.slice(prefix.length).trim().match(numeric)
  if (!parsed) return
  const [, signOrCurrency, number, suffix] = parsed
  if (/[.,]\d{3}(?:e|$)/iu.test(number) && !/^[-+]?0[.,]/u.test(number) && !number.includes(" ")) return
  if (scale.test(suffix)) return // A raw value of 40 is not 40 million.
  const unitParts = [prefix, signOrCurrency === "-" ? "" : signOrCurrency, suffix, declaredUnit].map(unitKey).filter(Boolean)
  if (new Set(unitParts).size > 1) return
  const value = Number((signOrCurrency === "-" ? "-" : "") + number.replace(/ /gu, "").replace(",", "."))
  if (Number.isFinite(value)) return { value, unit: unitParts[0] || "" }
}

/**
 * Conservative data-line grammar, not semantic fact-checking: supports labeled
 * values and Markdown tables, never an unordered bag of numbers. Ambiguous
 * prose, conversions and inferred units are deliberately left as text.
 */
function indexEvidence(text: string) {
  const claims = new Map<string, Measurement[]>()
  const put = (label: string, value: Measurement | undefined, series = "") => {
    if (!value || !label.trim() || label.length > 120) return
    const key = claimKey(label, series)
    const previous = claims.get(key) ?? []
    if (!previous.some(item => item.value === value.value && item.unit === value.unit)) previous.push(value)
    claims.set(key, previous)
  }
  const lines = text.slice(0, MAX_EVIDENCE).normalize("NFKC").split(/\r?\n/u)
  let headers: string[] | undefined
  const tableCells = (line: string) => line.trim().slice(1, -1).split("|").map(cell => cell.trim())
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (line.startsWith("|") && line.endsWith("|")) {
      const cells = tableCells(line)
      if (lines[i + 1] && /^\s*\|(?:\s*:?-{3,}:?\s*\|){2,}\s*$/u.test(lines[i + 1]) && cells.length <= 16) {
        const delimiters = tableCells(lines[++i])
        headers = cells.length === delimiters.length ? cells : undefined
      } else if (headers?.length === cells.length) {
        for (let j = 1; j < cells.length; j++) {
          const title = headers[j].match(/^(.+?)\s*\(([^()]{1,16})\)$/u)
          const point = measurement(cells[j], title?.[2])
          put(cells[0], point, title?.[1] || headers[j])
          if (cells.length === 2) put(cells[0], point)
        }
      } else headers = undefined
      continue
    }
    headers = undefined
    for (const fragment of line.split(/;|[!?](?=\s)|\.(?=\s+[\p{L}\p{N}])|,(?=\s+[\p{L}\p{N}])/u).flatMap(splitAssignedRecords)) {
      if (fragment.length > 512) continue
      const match = fragment.match(recordPattern)
      if (!match) continue
      const fields = match[1].replace(/^\s*(?:[-*•]|\d+[.)])\s+/u, "").replace(/^.*[:=]\s*/u, "").trim().split(/\s+\/\s+/u)
      if (fields.length <= 2) put(fields[0], measurement(match[2]), fields[1])
    }
  }
  return claims
}

function pointValues(point: ChartObservation, claims: ReturnType<typeof indexEvidence>) {
  const unit = unitKey(point.unit || "")
  return (claims.get(claimKey(point.label, point.series)) ?? []).filter(item =>
    unit ? item.unit === unit : countUnits.has(item.unit))
}

export function chartTextEvidence(points: readonly ChartObservation[], text: string): boolean {
  if (!points.length) return false
  const evidence = indexEvidence(text)
  return points.every(point => {
    const values = pointValues(point, evidence)
    return values.length === 1 && values[0].value === point.value
  })
}

export function checkedSourceRefs(raw: unknown, sources: readonly UiEvidenceSource[]): number[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.slice(0, 32).filter((ref): ref is number => typeof ref === "number" && Number.isInteger(ref)
    && ref >= 1 && ref <= sources.length && Boolean(canonicalEvidenceUrl(sources[ref - 1]?.url))))].slice(0, 12)
}

export function chartSourceEvidence(points: readonly ChartObservation[], rawRefs: unknown, sources: readonly UiEvidenceSource[]): number[] {
  if (!points.length) return []
  const hasExplicitRefs = rawRefs !== undefined && (!Array.isArray(rawRefs) || rawRefs.length > 0)
  const candidates = checkedSourceRefs(hasExplicitRefs ? rawRefs : sources.slice(0, 12).map((_, index) => index + 1), sources)
    .flatMap(ref => {
      const source = sources[ref - 1]
      return sourceWasRead(source) ? [{ ref, claims: indexEvidence(source.snippet || "") }] : []
    })
  const matched = new Set<number>()
  for (const point of points) {
    let pointRef: number | undefined
    for (const { ref, claims } of candidates) {
      const values = pointValues(point, claims)
      if (values.some(item => item.value !== point.value)) return []
      if (values.length && pointRef === undefined) pointRef = ref
    }
    if (pointRef === undefined) return []
    matched.add(pointRef)
  }
  return [...matched].sort((left, right) => left - right)
}
