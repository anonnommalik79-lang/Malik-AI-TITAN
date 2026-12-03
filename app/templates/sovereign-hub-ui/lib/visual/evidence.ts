import { evidenceUrlMatches, sourceWasRead } from "../ai/source-evidence"
import { chartSourceEvidence, type ChartObservation, type UiEvidenceSource } from "../generative-ui/evidence"
import type { ChartBlock, ChartDataset, VisualBlock, VisualParseResult } from "./schema"

type Axis = { name: string; unit: string }
type Pair = readonly [number, number]
const MAX_SCATTER_POINTS = 40
const EXPLICIT_DEMO = /(?:\b(?:hypothetical|illustrative|synthetic|fictional)\s+(?:data|observations|example)\b|(?:условн|иллюстративн|вымышленн|синтетическ)\p{L}*\s+(?:данн|наблюд|пример)\p{L}*|(?:шартты|синтетикалық)\s+(?:деректер|бақылау))/iu
const normalize = (value: string) => value.normalize("NFKC").trim().replace(/\s+/gu, " ")
const labelKey = (value: string) => normalize(value).toLowerCase()
const units = new Map([
  ["kg", "kg"], ["кг", "kg"], ["g", "g"], ["г", "g"], ["mg", "mg"], ["мг", "mg"],
  ["m", "m"], ["м", "m"], ["cm", "cm"], ["см", "cm"], ["mm", "mm"], ["мм", "mm"], ["km", "km"], ["км", "km"],
  ["L", "L"], ["л", "L"], ["mL", "mL"], ["мл", "mL"], ["s", "s"], ["с", "s"], ["ms", "ms"], ["мс", "ms"],
  ["K", "K"], ["°C", "°C"], ["°С", "°C"], ["Pa", "Pa"], ["kPa", "kPa"], ["MPa", "MPa"], ["kW", "kW"], ["MW", "MW"],
  ["%", "%"], ["ppm", "ppm"], ["KZT", "KZT"], ["₸", "KZT"], ["USD", "USD"], ["EUR", "EUR"],
])
const unitOf = (value: string) => units.get(normalize(value))
function axisOf(label: string | undefined): Axis | undefined {
  const bound = normalize(label || "").match(/^([^()|=;]{1,52})\s*\(([^()]{1,12})\)$/u)
  if (!bound) return
  const name = labelKey(bound[1])
  const unit = unitOf(bound[2])
  if (name && unit) return { name, unit }
}
const sameAxis = (left: Axis | undefined, right: Axis) => left?.name === right.name && left.unit === right.unit
const samePair = (left: Pair, right: Pair) => left[0] === right[0] && left[1] === right[1]

function plainNumber(raw: string) {
  const value = normalize(raw).replace(/−/gu, "-")
  // Dots are unambiguous in the explicit grammar. Decimal comma and
  // grouping marks are not inferred from an external document.
  if (!/^[-+]?\d{1,12}(?:\.\d{1,8})?(?:e[-+]?\d{1,2})?$/iu.test(value)) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) && Math.abs(parsed) <= 1e15 ? parsed : undefined
}

function pairedObservations(raw: string, xAxis: Axis, yAxis: Axis) {
  const found = new Map<string, Pair[]>()
  const add = (label: string, x: string, y: string) => {
    const key = labelKey(label)
    if (!/^[\p{L}\p{N}][\p{L}\p{N}._/ -]{0,59}$/u.test(key)) return
    const a = plainNumber(x), b = plainNumber(y)
    if (a === undefined || b === undefined) return
    const prior = found.get(key) || []
    if (!prior.some(pair => samePair(pair, [a, b]))) prior.push([a, b])
    found.set(key, prior)
  }
  const snippet = raw.slice(0, 5200)
  const lines = snippet.split(/\r?\n/u)
  const cells = (line: string) => /^\|.*\|$/u.test(line) && line.length <= 640 ? line.slice(1, -1).split("|").map(cell => cell.trim()) : []
  // An actual row-preserving table. The original readers may flatten HTML;
  // never reconstruct a table from its flattened cells.
  let header: { length: number; x: number; y: number } | null = null
  for (let at = 0; at < lines.length; at++) {
    const fields = cells(lines[at].trim())
    if (fields.length < 3 || fields.length > 12) { header = null; continue }
    const divider = cells(lines[at + 1]?.trim() || "")
    if (divider.length === fields.length && divider.every(cell => /^:?-{3,}:?$/u.test(cell))) {
      const x = fields.flatMap((field, index) => sameAxis(axisOf(field), xAxis) ? [index] : [])
      const y = fields.flatMap((field, index) => sameAxis(axisOf(field), yAxis) ? [index] : [])
      header = fields[0] && x.length === 1 && y.length === 1 && x[0] > 0 && y[0] > 0 && x[0] !== y[0]
        ? { length: fields.length, x: x[0], y: y[0] } : null
      at += 1
    } else if (header?.length === fields.length) add(fields[0], fields[header.x], fields[header.y])
    else header = null
  }
  // Fully labeled textual observations also survive whitespace-flattening
  // readers. Record boundaries and both units are explicit within one clause.
  const record = /(?:^|(?<=[.!?])\s+|\r?\n)\s*(?:observation|наблюдение|бақылау)\s+([^:;=|\r\n]{1,60}):\s*([^:;=|\r\n]{1,68})\s*=\s*([^;=|\r\n]{1,30});\s*([^:;=|\r\n]{1,68})\s*=\s*([^;=|\r\n]{1,30}?)(?=[.!?](?:\s|$)|\r?\n|$)/giu
  for (const match of snippet.matchAll(record)) {
    const first = axisOf(match[2]), second = axisOf(match[4])
    if (sameAxis(first, xAxis) && sameAxis(second, yAxis)) add(match[1], match[3], match[5])
    else if (sameAxis(second, xAxis) && sameAxis(first, yAxis)) add(match[1], match[5], match[3])
  }
  return found
}

function pairedScatterEvidence(block: ChartBlock, sources: readonly UiEvidenceSource[]): number[] {
  const x = axisOf(block.xLabel), y = axisOf(block.yLabel)
  if (block.chart !== "scatter" || block.scatter?.length !== 1 || !x || !y || x.name === y.name ||
      block.unit && unitOf(block.unit) !== y.unit) return []
  const points = block.scatter[0].points
  if (!points.length || points.length > MAX_SCATTER_POINTS || points.some(point => !point.label || point.size !== undefined)) return []
  const labels = points.map(point => labelKey(point.label!))
  if (new Set(labels).size !== points.length) return []
  let chosen: number | undefined
  for (const [index, source] of sources.entries()) {
    if (!sourceWasRead(source) || EXPLICIT_DEMO.test((source.title || "").slice(0, 220) + " " + (source.snippet || "").slice(0, 5200))) continue
    const rows = pairedObservations(source.snippet || "", x, y)
    let allPresent = true
    for (const [at, point] of points.entries()) {
      const readings = rows.get(labels[at])
      if (!readings?.length) { allPresent = false; continue }
      if (readings.some(reading => !samePair(reading, [point.x, point.y]))) return []
    }
    if (allPresent && chosen === undefined) chosen = index + 1
  }
  // One read page must attest the coherent series; do not splice samples
  // from reports with potentially different protocols.
  return chosen === undefined ? [] : [chosen]
}

function seriesObservations(data: ChartDataset, unit?: string, period?: string): ChartObservation[] {
  return data.series.flatMap(series => series.values.flatMap((value, index) => value === null ? [] : [{
    label: data.labels[index], value, unit,
    series: period ? [period, data.series.length > 1 ? series.name : ""].filter(Boolean).join(" · ") : data.series.length > 1 ? series.name : undefined,
  }]))
}

function numericAssertions(block: Extract<VisualBlock, { type: "chart" | "dashboard" }>): ChartObservation[] {
  if (block.type === "chart") {
    // Scatter has a separate, paired-row checker; bubble remains withheld.
    if (block.chart === "scatter" || block.chart === "bubble") return []
    if (block.periods) return block.periods.flatMap(period => seriesObservations(period, block.unit, period.label))
    return block.labels && block.series ? seriesObservations({ labels: block.labels, series: block.series }, block.unit) : []
  }

  return block.periods.flatMap(period => {
    const periodLabel = block.periods.length > 1 ? period.label : undefined
    const metrics = period.metrics.flatMap(metric => {
      const unit = metric.format === "percent" ? "%" : metric.format === "currency" ? metric.currency || "USD" : metric.format === "duration" ? "s" : metric.unit
      const values: ChartObservation[] = [{ label: metric.label, value: metric.value, unit, series: periodLabel }]
      if (metric.delta !== undefined) values.push({ label: metric.label, value: metric.delta, unit: "%", series: periodLabel ? `${periodLabel} · delta` : "delta" })
      return values
    })
    return metrics.concat(period.chart ? seriesObservations(period.chart, period.chart.unit, periodLabel) : [])
  })
}

/**
 * The legacy shape parser is also used by trusted data tools. This separate gate
 * protects rendered source-backed claims without changing the report generators.
 * Read page and source-link provenance come from outside the model-authored block.
 * We intentionally don't attest attachment-derived numbers without a typed receipt.
 */
export function verifyLegacyVisualEvidence(block: VisualBlock, sources: readonly UiEvidenceSource[] = []): VisualParseResult {
  const allowed = sources.slice(0, 40)
  const linked = (block.sources || []).flatMap(link => {
    const citation = allowed.find(source => evidenceUrlMatches(link.url, source.url))
    return citation?.url ? [{ title: citation.title || citation.url, url: citation.url, evidence: citation }] : []
  })
  const knownLinks = linked.map(({ title, url }) => ({ title, url }))
  if ((block.type !== "chart" && block.type !== "dashboard") || block.dataKind !== "sourced") {
    return { ok: true, block: { ...block, sources: knownLinks.length ? knownLinks : undefined } }
  }
  if (!linked.length) return { ok: false, reason: "unverified-numbers", title: block.title, type: block.type }

  const evidence = linked.map(entry => entry.evidence)
  const isScatter = block.type === "chart" && block.chart === "scatter"
  const refs = isScatter ? pairedScatterEvidence(block, evidence) : chartSourceEvidence(numericAssertions(block), undefined, evidence)
  if (!refs.length) return { ok: false, reason: "unverified-numbers", title: block.title, type: block.type }
  // Scope the title and legend to the attested axes; the model may not invent
  // an experimental group or imply causation through those display fields.
  const verified = isScatter ? { ...block, title: `${block.xLabel} ↔ ${block.yLabel}`,
    subtitle: undefined, note: undefined, scatter: [{ ...block.scatter![0], name: /[әғқңөұүһі]/iu.test(block.xLabel + " " + block.yLabel)
      ? "Бақылаулар" : /\p{Script=Cyrillic}/u.test(block.xLabel + " " + block.yLabel) ? "Наблюдения" : "Observations" }] } : block
  return { ok: true, block: { ...verified, sources: refs.map(ref => knownLinks[ref - 1]) } }
}
