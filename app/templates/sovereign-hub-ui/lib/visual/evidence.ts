import { evidenceUrlMatches } from "../ai/source-evidence"
import { chartSourceEvidence, type ChartObservation, type UiEvidenceSource } from "../generative-ui/evidence"
import type { ChartDataset, VisualBlock, VisualParseResult } from "./schema"

function seriesObservations(data: ChartDataset, unit?: string, period?: string): ChartObservation[] {
  return data.series.flatMap(series => series.values.flatMap((value, index) => value === null ? [] : [{
    label: data.labels[index], value, unit,
    series: period ? [period, data.series.length > 1 ? series.name : ""].filter(Boolean).join(" · ") : data.series.length > 1 ? series.name : undefined,
  }]))
}

function numericAssertions(block: Extract<VisualBlock, { type: "chart" | "dashboard" }>): ChartObservation[] {
  if (block.type === "chart") {
    // Independent x and y matches would not prove they form a paired sample.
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

  const refs = chartSourceEvidence(numericAssertions(block), undefined, linked.map(entry => entry.evidence))
  if (!refs.length) return { ok: false, reason: "unverified-numbers", title: block.title, type: block.type }
  return { ok: true, block: { ...block, sources: refs.map(ref => knownLinks[ref - 1]) } }
}
