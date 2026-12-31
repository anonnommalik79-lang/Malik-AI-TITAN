import { completePercentageTotal, isPercentageUnit } from "../visual/percentage-total"
import { chartDeclinedByUser } from "./presentation-policy"
import { coordinateMapRequest } from "./coordinate-map-visual"
import { validateCoordinateMapPoints } from "./coordinate-map"
import { exprVariables, parseExpr } from "./expr"
import { collectControlRules, restoreControlScope } from "./control-scope"
import { evidenceUrlMatches } from "../ai/source-evidence"
import { chartSourceEvidence, chartTextEvidence, type UiEvidenceSource } from "./evidence"
import { BLOCK_TYPES, UI_LIMITS, UI_VERSION, type Block, type BlockType, type DataOrigin, type DrawingShape, type Format, type ImageRef, type UiDocument, type Value } from "./protocol"

/**
 * Validation, repair and quality control of a model's composition before the
 * chat draws it. Everything is checked against a closed list: unknown blocks
 * and fields are dropped, text is clipped, numbers must be finite, every
 * expression must parse and read only declared state, a chart must say where
 * its numbers come from (otherwise it is labelled an illustration), ragged
 * tables and charts are squared, links must be https and citations must match
 * the answer's real sources. Fixes are listed so tests and logs can see them;
 * what cannot be repaired is removed. Pure: the server and the browser run it.
 */

export type UiSource = UiEvidenceSource
export type UiValidationOptions = { sources?: readonly UiSource[]; userText?: string; trustedCalculationText?: string; allowImages?: boolean }
export type UiCheck = { doc: UiDocument | null; issues: string[]; fixes: string[] }

type Ctx = { issues: string[]; fixes: string[]; state: Record<string, number | string | boolean>; ids: Set<string>; blocks: number; images: number; sources: readonly UiSource[]; userText?: string; trustedCalculationText?: string; allowImages: boolean; allowCharts: boolean }

// eslint-disable-next-line no-control-regex -- control characters are removed on purpose
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu
const str = (value: unknown, max: number) => (typeof value === "string" || typeof value === "number" ? String(value) : "").replace(CONTROL, "").trim().slice(0, max)
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {})
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const oneOf = <T extends string | number>(value: unknown, options: readonly T[], fallback?: T): T | undefined => ((options as readonly unknown[]).includes(value) ? value as T : fallback)
const finite = (value: unknown) => {
  const parsed = typeof value === "number" ? value : typeof value === "string" && /^-?\d+(?:\.\d+)?$/u.test(value.trim()) ? Number(value) : NaN
  return Number.isFinite(parsed) ? parsed : null
}
const safeStateKey = (key: string) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(key) && !["__proto__", "constructor", "prototype"].includes(key)

const FORMATS: readonly Format[] = ["number", "percent", "currency", "compact", "text"]
const ORIGINS: readonly DataOrigin[] = ["user", "sources", "computed", "illustrative"]

function checkExpr(source: string, ctx: Ctx, where: string): string | null {
  const text = str(source, 400)
  if (!text) return null
  try {
    const missing = [...exprVariables(parseExpr(text))].filter((name) => !Object.prototype.hasOwnProperty.call(ctx.state, name))
    if (missing.length) { ctx.issues.push(`${where}: unknown variable ${missing.join(", ")}`); return null }
    return text
  } catch (error) {
    ctx.issues.push(`${where}: ${error instanceof Error ? error.message : "bad expression"}`)
    return null
  }
}

function value(raw: unknown, ctx: Ctx, where: string, max: number = UI_LIMITS.text): Value | null {
  if (raw && typeof raw === "object" && !Array.isArray(raw) && typeof (raw as { expr?: unknown }).expr === "string") {
    const expr = checkExpr((raw as { expr: string }).expr, ctx, where)
    return expr ? { expr } : null
  }
  const n = typeof raw === "number" ? (Number.isFinite(raw) ? raw : null) : null
  if (n !== null) return n
  const text = str(raw, max)
  return text || null
}

function image(raw: unknown, ctx: Ctx, where: string): ImageRef | null {
  if (!ctx.allowImages) return null
  const data = obj(raw)
  const query = str(data.query ?? data.subject ?? data.search, 120)
  if (!query || /^(?:https?:|data:|\/\/)/iu.test(query)) {
    ctx.issues.push(`${where}: an image needs a search subject, not a URL`)
    return null
  }
  if (ctx.images >= UI_LIMITS.images) { ctx.fixes.push(`${where}: image dropped (limit ${UI_LIMITS.images})`); return null }
  ctx.images += 1
  return { query, ...(str(data.alt, 160) ? { alt: str(data.alt, 160) } : {}), ...(str(data.caption, 160) ? { caption: str(data.caption, 160) } : {}) }
}

function safeHref(raw: unknown, allowAppPaths = false) {
  const text = str(raw, 600)
  if (!text) return undefined
  if (allowAppPaths && /^\/(?!\/)[\w\-./?=&%]*$/u.test(text)) return text
  try {
    const url = new URL(text)
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined
  } catch { return undefined }
}

function children(raw: unknown, ctx: Ctx, depth: number, where: string): Block[] {
  if (depth >= UI_LIMITS.depth) { if (arr(raw).length) ctx.fixes.push(`${where}: nested blocks below depth ${UI_LIMITS.depth} dropped`); return [] }
  return arr(raw).slice(0, UI_LIMITS.blocks).map((item, index) => block(item, ctx, depth + 1, `${where}.${index}`)).filter((item): item is Block => Boolean(item))
}

function block(raw: unknown, ctx: Ctx, depth: number, where: string): Block | null {
  const data = obj(raw)
  const type = data.type as BlockType
  if (!BLOCK_TYPES.includes(type)) { ctx.issues.push(`${where}: unknown block type ${JSON.stringify(data.type)}`); return null }
  if (ctx.blocks >= UI_LIMITS.blocks) { ctx.fixes.push(`${where}: block limit ${UI_LIMITS.blocks} reached`); return null }
  ctx.blocks += 1
  const base: { id?: string; when?: string } = {}
  const id = typeof data.id === "string" ? data.id.trim() : ""
  if (id) {
    if (!/^[\p{L}\p{N}_:.-]{1,40}$/u.test(id)) ctx.fixes.push(`${where}: malformed ID ignored`)
    else if (ctx.ids.has(id)) ctx.fixes.push(`${where}: duplicate ID ignored`)
    else { base.id = id; ctx.ids.add(id) }
  }
  if (typeof data.when === "string") { const when = checkExpr(data.when, ctx, `${where}.when`); if (when) base.when = when }
  const at = (name: string) => `${where}(${type}).${name}`

  switch (type) {
    case "heading": {
      const text = value(data.text, ctx, at("text"), 200)
      return text === null ? null : { ...base, type, text, level: oneOf(data.level, [1, 2, 3] as const, 2), ...(str(data.eyebrow, 80) ? { eyebrow: str(data.eyebrow, 80) } : {}) }
    }
    case "text": {
      const text = value(data.text, ctx, at("text"))
      return text === null ? null : { ...base, type, text, tone: oneOf(data.tone, ["body", "lead", "muted", "small"] as const, "body") }
    }
    case "badge": { const text = value(data.text, ctx, at("text"), 40); return text === null ? null : { ...base, type, text } }
    case "divider": return { ...base, type }
    case "row": {
      const items = children(data.items, ctx, depth, at("items")).slice(0, 4)
      return items.length ? { ...base, type, items } : null
    }
    case "status": {
      const items = arr(data.items).slice(0, 30).map(raw => {
        const item = obj(raw)
        const state = oneOf(item.state, ["done", "running", "pending", "failed"] as const) || "pending"
        return { label: str(item.label, 180), detail: str(item.detail, 400), state }
      }).filter(item => item.label)
      return items.length ? { ...base, type, items } : null
    }
    case "coordinate-map": {
      const confirmed = coordinateMapRequest(ctx.userText || "")
      const given = validateCoordinateMapPoints(data.points)
      if (!confirmed || !given || given.length !== confirmed.points.length || !given.every((point, index) => {
        const expected = confirmed.points[index]
        return point.label === expected.label && point.lat === expected.lat && point.lon === expected.lon
      })) {
        ctx.issues.push(`${where}: coordinate map needs the exact user-supplied points`)
        return null
      }
      return { ...base, type, title: str(data.title, 100) || "Карта по координатам",
        language: confirmed.language, points: confirmed.points }
    }
    case "drawing": {
      const width = Math.max(160, Math.min(1200, finite(data.width) ?? 640))
      const height = Math.max(120, Math.min(1200, finite(data.height) ?? 360))
      const num = (v: unknown, max: number, fallback = 0) => Math.max(0, Math.min(max, finite(v) ?? fallback))
      const paint = (v: unknown, fallback: string) => typeof v === "string" && /^(?:none|#[0-9a-f]{6}|#[0-9a-f]{3})$/iu.test(v) ? v : fallback
      const shapes: DrawingShape[] = []
      for (const raw of arr(data.shapes).slice(0, 120)) {
        const s = obj(raw)
        const x = num(s.x, width), y = num(s.y, height)
        const fill = paint(s.fill, "none"), stroke = paint(s.stroke, "#a3a3a3")
        switch (s.kind) {
          case "rect": shapes.push({ kind: "rect", x, y, w: num(s.w, width - x), h: num(s.h, height - y), radius: num(s.radius, 40), fill, stroke }); break
          case "ellipse": shapes.push({ kind: "ellipse", x, y, rx: num(s.rx, Math.min(x, width - x)), ry: num(s.ry, Math.min(y, height - y)), fill, stroke }); break
          case "line": shapes.push({ kind: "line", x, y, x2: num(s.x2, width), y2: num(s.y2, height), stroke, arrow: s.arrow === true }); break
          case "polyline": {
            const points = arr(s.points).slice(0, 80).map(arr).filter(pair => pair.length === 2 && pair.every(v => finite(v) !== null)).map(pair => [num(pair[0], width), num(pair[1], height)])
            if (points.length >= 2) shapes.push({ kind: "polyline", points, stroke, fill, closed: s.closed === true })
            break
          }
          case "text": {
            const text = str(s.text, 100)
            if (text) shapes.push({ kind: "text", x, y, text, size: Math.max(12, num(s.size, 48, 20)), fill: paint(s.fill, "#f5f5f5"), align: oneOf(s.align, ["start", "middle", "end"] as const) || "start" })
            break
          }
        }
      }
      const description = str(data.description, 1000)
      return shapes.length && description ? { ...base, type, width, height, shapes, description, ...(str(data.title, 160) ? { title: str(data.title, 160) } : {}) } : null
    }
    case "list": {
      const items = arr(data.items).slice(0, 30).map((item) => typeof item === "string" ? str(item, 400) : (() => { const o = obj(item); const title = str(o.title ?? o.label, 160); return title ? { title, ...(str(o.text ?? o.detail, 400) ? { text: str(o.text ?? o.detail, 400) } : {}) } : "" })()).filter(Boolean) as Array<string | { title: string; text?: string }>
      return items.length ? { ...base, type, items, style: oneOf(data.style, ["bullet", "number", "check"] as const, "bullet") } : null
    }
    case "quote": { const text = str(data.text, 600); return text ? { ...base, type, text, ...(str(data.author, 80) ? { author: str(data.author, 80) } : {}), ...(str(data.label, 80) ? { label: str(data.label, 80) } : {}) } : null }
    case "callout": {
      const text = value(data.text, ctx, at("text"))
      return text === null ? null : { ...base, type, text, tone: oneOf(data.tone, ["note", "info", "success", "warning"] as const, "note"), ...(str(data.title, 120) ? { title: str(data.title, 120) } : {}) }
    }
    case "image": { const img = image(data.image ?? data, ctx, at("image")); return img ? { ...base, type, image: img, aspect: oneOf(data.aspect, ["wide", "square", "portrait", "banner"] as const, "wide") } : null }
    case "gallery": {
      const images = arr(data.images).slice(0, 8).map((item, index) => image(item, ctx, at(`images.${index}`))).filter((item): item is ImageRef => Boolean(item))
      return images.length ? { ...base, type, images } : null
    }
    case "metric": {
      const label = str(data.label, 80)
      const metricValue = value(data.value, ctx, at("value"), 40)
      if (!label || metricValue === null) { ctx.issues.push(`${at("value")}: a metric needs a label and a value`); return null }
      const delta = data.delta === undefined ? null : value(data.delta, ctx, at("delta"), 24)
      return { ...base, type, label, value: metricValue, ...(str(data.unit, 16) ? { unit: str(data.unit, 16) } : {}), ...(oneOf(data.format, FORMATS) ? { format: oneOf(data.format, FORMATS) } : {}), ...(finite(data.digits) !== null ? { digits: Math.max(0, Math.min(6, finite(data.digits)!)) } : {}), ...(delta !== null ? { delta } : {}), ...(str(data.hint, 160) ? { hint: str(data.hint, 160) } : {}) }
    }
    case "progress": {
      const label = str(data.label, 120)
      const progressValue = value(data.value, ctx, at("value"), 20)
      if (!label || progressValue === null) return null
      return { ...base, type, label, value: progressValue, max: Math.max(1, finite(data.max) ?? 100), status: oneOf(data.status, ["pending", "running", "done", "failed"] as const, "running") }
    }
    case "code": { const code = String(data.code ?? "").replace(CONTROL, "").slice(0, 20_000); return code.trim() ? { ...base, type, code, ...(str(data.language, 24) ? { language: str(data.language, 24) } : {}), ...(str(data.filename, 120) ? { filename: str(data.filename, 120) } : {}) } : null }
    case "file": {
      const name = str(data.name, 160)
      if (!name) return null
      const href = safeHref(data.href, true)
      if (data.href && !href) ctx.fixes.push(`${at("href")}: unsafe link removed`)
      return { ...base, type, name, ...(str(data.note, 200) ? { note: str(data.note, 200) } : {}), ...(str(data.size, 24) ? { size: str(data.size, 24) } : {}), ...(href ? { href } : {}) }
    }
    case "citation": {
      const ref = finite(data.ref)
      if (ref !== null) {
        if (Number.isInteger(ref) && ref >= 1 && ref <= ctx.sources.length && safeHref(ctx.sources[ref - 1]?.url)) return { ...base, type, ref, ...(str(data.label, 120) ? { label: str(data.label, 120) } : {}) }
        ctx.issues.push(`${at("ref")}: source [${ref}] does not exist in this answer`)
        return null
      }
      const url = safeHref(data.url)
      if (!url) return null
      const known = ctx.sources.some(source => evidenceUrlMatches(url, source.url))
      if (!known) ctx.fixes.push(`${at("url")}: link is not one of the answer's sources — shown as unverified`)
      return { ...base, type, url, ...(str(data.label, 120) ? { label: str(data.label, 120) } : {}), ...(known ? {} : { unverified: true }) }
    }
    case "table": {
      let columns = arr(data.columns).slice(0, UI_LIMITS.tableColumns).map((column) => {
        const o = typeof column === "string" ? { key: column, label: column } : obj(column)
        const key = str(o.key ?? o.label, 40)
        return key ? { key, label: str(o.label ?? key, 60) || key, ...(oneOf(o.align, ["left", "right", "center"] as const) ? { align: oneOf(o.align, ["left", "right", "center"] as const) } : {}), ...(oneOf(o.format, FORMATS) ? { format: oneOf(o.format, FORMATS) } : {}), ...(finite(o.digits) !== null ? { digits: Math.max(0, Math.min(6, finite(o.digits)!)) } : {}), ...(str(o.unit, 12) ? { unit: str(o.unit, 12) } : {}) } : null
      }).filter((column): column is NonNullable<typeof column> => Boolean(column))
      const seen = new Set<string>()
      columns = columns.filter((column) => (seen.has(column.key) ? false : (seen.add(column.key), true)))
      let rawRows = arr(data.rows)
      if (rawRows.length > UI_LIMITS.tableRows) { ctx.fixes.push(`${at("rows")}: ${rawRows.length - UI_LIMITS.tableRows} rows beyond the limit dropped`); rawRows = rawRows.slice(0, UI_LIMITS.tableRows) }
      if (!columns.length && rawRows.length) {
        const first = Array.isArray(rawRows[0]) ? (rawRows[0] as unknown[]).map((_, index) => `c${index + 1}`) : Object.keys(obj(rawRows[0]))
        columns = first.slice(0, UI_LIMITS.tableColumns).map((key) => ({ key, label: key }))
        ctx.fixes.push(`${at("columns")}: columns derived from the first row`)
      }
      if (!columns.length) { ctx.issues.push(`${at("columns")}: a table needs columns`); return null }
      let ragged = false
      const rows = rawRows.map((row) => {
        const cells = Array.isArray(row) ? Object.fromEntries((row as unknown[]).map((cell, index) => [columns[index]?.key, cell]).filter(([key]) => key)) : obj(row)
        if (Object.keys(cells).some((key) => !seen.has(key) && !columns.some((column) => column.key === key)) || columns.some((column) => !(column.key in cells))) ragged = true
        return Object.fromEntries(columns.map((column) => [column.key, cells[column.key] === undefined || cells[column.key] === null || cells[column.key] === "" ? null : value(cells[column.key], ctx, at(`cell ${column.key}`), 200)]))
      })
      if (ragged) ctx.fixes.push(`${at("rows")}: rows squared to the columns (missing cells shown as —)`)
      return { ...base, type, columns, rows, ...(str(data.caption, 200) ? { caption: str(data.caption, 200) } : {}), sortable: data.sortable !== false, filterable: rows.length > 8 ? data.filterable !== false : data.filterable === true, ...(finite(data.highlight) !== null ? { highlight: finite(data.highlight)! } : {}), ...(oneOf(data.origin, ORIGINS) ? { origin: oneOf(data.origin, ORIGINS) } : {}) }
    }
    case "chart": {
      if (!ctx.allowCharts) { ctx.issues.push(`${at("chart")}: user asked not to draw a chart`); return null }
      const kind = oneOf(data.kind, ["bar", "hbar", "line", "area", "pie", "donut", "scatter"] as const, "bar")!
      let labels = arr(data.labels).slice(0, UI_LIMITS.chartPoints).map((label) => str(label, 40))
      let series = arr(data.series).slice(0, UI_LIMITS.chartSeries).map((item, index) => { const o = obj(item); return { name: str(o.name, 60) || `#${index + 1}`, raw: arr(o.values ?? o.data) } })
      // A single list of {label, value} points is accepted too.
      if (!series.length && arr(data.data).length) {
        const points = arr(data.data).slice(0, UI_LIMITS.chartPoints).map(obj)
        labels = points.map((point) => str(point.label ?? point.x ?? point.name, 40))
        series = [{ name: str(data.title, 60) || "", raw: points.map((point) => point.value ?? point.y) }]
      }
      if (!labels.length || !series.length) { ctx.issues.push(`${at("data")}: a chart needs labels and at least one series`); return null }
      const fixedSeries = series.map((item) => {
        let values = item.raw.slice(0, labels.length).map((raw, index) => raw === null ? null : finite(raw) ?? (typeof raw === "object" ? value(raw, ctx, at(`${item.name}[${index}]`), 40) : null))
        if (values.length < labels.length) { ctx.fixes.push(`${at("series")}: «${item.name}» padded to ${labels.length} points`); values = [...values, ...Array(labels.length - values.length).fill(null)] }
        if (item.raw.length > labels.length) ctx.fixes.push(`${at("series")}: «${item.name}» trimmed to ${labels.length} points`)
        const bad = values.filter((entry) => entry === null || (typeof entry === "string")).length
        if (bad) ctx.fixes.push(`${at("series")}: «${item.name}» has ${bad} missing or non-numeric values (gaps)`)
        return { name: item.name, values: values.map((entry) => typeof entry === "string" ? null : entry) }
      })
      if (fixedSeries.every((item) => item.values.every((entry) => entry === null))) { ctx.issues.push(`${at("series")}: no numeric data — a chart without data is not drawn`); return null }
      let origin = oneOf(data.origin, ORIGINS)
      if (!origin) { origin = "illustrative"; ctx.fixes.push(`${at("origin")}: data origin not stated — labelled as an illustration, not measured data`) }
      const pie = kind === "pie" || kind === "donut"
      // Trimming a part-to-whole dataset changes the denominator and the meaning
      // of every slice. Unlike ordinary charts it is not safe to repair by truncation.
      if (pie && (series.length !== 1 || series[0].raw.length !== labels.length
        || arr(data.labels).length > labels.length || (!arr(data.series).length && arr(data.data).length > labels.length))) {
        ctx.issues.push(`${at("series")}: a pie requires one full series aligned to its labels`)
        return null
      }
      const observations = fixedSeries.flatMap(item => item.values)
      const numeric = observations.filter((entry): entry is number => typeof entry === "number")
      const hasExpressions = observations.some(entry => entry !== null && typeof entry === "object")
      const chartUnit = data.format === "percent" ? "%" : str(data.unit, 16)
      const points = fixedSeries.flatMap(item => item.values.flatMap((entry, index) => typeof entry === "number"
        ? [{ label: labels[index], ...(fixedSeries.length > 1 ? { series: item.name } : {}), value: entry, unit: chartUnit }] : []))
      // The generic composition has category labels, not distinct paired observation IDs.
      // Source-backed scatter uses the legacy chart contract with explicit x/y pairs.
      const refs = origin === "sources" && !hasExpressions && kind !== "scatter" ? chartSourceEvidence(points, data.sourceRefs, ctx.sources) : []
      const unsupported = origin === "sources" && !refs.length
        || origin === "user" && (hasExpressions || !chartTextEvidence(points, ctx.userText || ""))
        || origin === "computed" && numeric.length > 0 && !chartTextEvidence(points, ctx.trustedCalculationText || "")
      if (unsupported) {
        ctx.issues.push(`${at("origin")}: numeric claims lack matching labels, units or evidence`)
        return { ...base, type: "callout", tone: "warning", title: str(data.title, 120) || "График", text: "Недостаточно подтверждённых данных для графика. Нужны исходные значения с подписями и единицами или подтверждающий источник." }
      }
      if (pie && (hasExpressions || numeric.some(entry => entry < 0) || observations.some(entry => entry === null) || !numeric.some(entry => entry > 0))) {
        ctx.issues.push(`${at("series")}: a part-to-whole chart needs complete, non-negative data and a positive total`)
        return null
      }
      const note = str(data.note, 200)
      const comparePercentages = pie && isPercentageUnit(chartUnit) && !completePercentageTotal(numeric.reduce((sum, n) => sum + n, 0))
      // 20% and 30% must not become 40% and 60%. Keep the evidenced values,
      // compare them directly, and never invent a third "remainder" category.
      const request = ctx.userText?.trim().split("\n", 1)[0] || ""
      const comparisonNote = !comparePercentages ? "" : /[әғқңөұүһі]/iu.test(request)
        ? "Пайыздардың қосындысы 100% емес. Бағандар бастапқы мәндерді көрсетеді."
        : request && !/\p{Script=Cyrillic}/u.test(request)
          ? "The percentages do not add up to 100%. Bars show the original values."
          : "Сумма процентов не равна 100%. Столбцы показывают исходные значения."
      if (comparePercentages) ctx.fixes.push(`${at("kind")}: percentages do not form a whole; showing original values as bars`)
      const chartNote = [comparisonNote, note].filter(Boolean).join(" ").slice(0, 200)
      return {
        ...base, type, kind: comparePercentages ? "bar" : kind, labels, series: fixedSeries, origin,
        ...(refs.length ? { sourceRefs: refs } : {}),
        ...(str(data.title, 120) ? { title: str(data.title, 120) } : {}), ...(str(data.unit, 16) ? { unit: str(data.unit, 16) } : {}),
        ...(oneOf(data.format, FORMATS) ? { format: oneOf(data.format, FORMATS) } : {}), ...(finite(data.digits) !== null ? { digits: Math.max(0, Math.min(6, finite(data.digits)!)) } : {}),
        ...(str(data.xLabel, 60) ? { xLabel: str(data.xLabel, 60) } : {}), ...(str(data.yLabel, 60) ? { yLabel: str(data.yLabel, 60) } : {}), ...(chartNote ? { note: chartNote } : {}),
      }
    }
    case "timeline": {
      const items = arr(data.items).slice(0, UI_LIMITS.timelineItems).map(obj).map((item) => ({ date: str(item.date ?? item.when, 40), title: str(item.title ?? item.label, 160), ...(str(item.text ?? item.detail, 400) ? { text: str(item.text ?? item.detail, 400) } : {}), ...(oneOf(item.status, ["done", "active", "next"] as const) ? { status: oneOf(item.status, ["done", "active", "next"] as const) } : {}) })).filter((item) => item.title)
      return items.length ? { ...base, type, items } : null
    }
    case "flow": {
      const ids = new Set<string>()
      const ambiguousIds = new Set<string>()
      const candidates = arr(data.nodes).slice(0, UI_LIMITS.flowNodes).map(obj).map((node, index) => ({
        id: str(node.id, 40) || `n${index + 1}`, label: str(node.label ?? node.title, 60),
        ...(str(node.detail ?? node.text, 160) ? { detail: str(node.detail ?? node.text, 160) } : {}),
      })).filter(node => node.label)
      const nodes = candidates.filter(node => {
        if (ids.has(node.id)) { ambiguousIds.add(node.id); return false }
        ids.add(node.id)
        return true
      })
      if (candidates.length < 2) { ctx.issues.push(`${at("nodes")}: a diagram needs at least two nodes`); return null }
      // A display label is an endpoint only when exactly one node has it.
      const byLabel = new Map<string, string | null>()
      for (const node of candidates) {
        const label = node.label.toLowerCase()
        byLabel.set(label, byLabel.has(label) || ambiguousIds.has(node.id) ? null : node.id)
      }
      const end = (value: unknown) => {
        const id = str(value, 60)
        if (ambiguousIds.has(id)) return ""
        return ids.has(id) ? id : byLabel.get(id.toLowerCase()) || ""
      }
      const edges = arr(data.edges ?? data.links).slice(0, 60).map(obj).map((edge) => ({
        from: end(edge.from ?? edge.source), to: end(edge.to ?? edge.target),
        ...(str(edge.label, 40) ? { label: str(edge.label, 40) } : {}),
      }))
      const seen = new Set<string>()
      const valid = edges.filter(edge => {
        if (!edge.from || !edge.to || edge.from === edge.to) return false
        const key = JSON.stringify(edge)
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      if (valid.length < edges.length) ctx.fixes.push(`${at("edges")}: ${edges.length - valid.length} duplicate or unresolved links removed`)
      if (!valid.length) {
        ctx.fixes.push(`${at("edges")}: no unambiguous relations; steps preserved as text`)
        return { ...base, type: "list", style: "bullet", items: candidates.map(node => ({ title: node.label, ...(node.detail ? { text: node.detail } : {}) })) }
      }
      return { ...base, type, nodes, edges: valid, direction: oneOf(data.direction, ["down", "right"] as const, "down") }
    }
    case "tree": {
      let count = 0
      type Node = { label: string; detail?: string; children?: Node[] }
      const walk = (raw: unknown, level: number): Node | null => {
        const o = obj(raw)
        const label = str(o.label ?? o.title, 80)
        if (!label || count >= UI_LIMITS.treeNodes || level > 5) return null
        count += 1
        const kids = arr(o.children).slice(0, UI_LIMITS.treeNodes).map((child) => walk(child, level + 1)).filter((child): child is NonNullable<typeof child> => Boolean(child))
        return { label, ...(str(o.detail ?? o.text, 160) ? { detail: str(o.detail ?? o.text, 160) } : {}), ...(kids.length ? { children: kids } : {}) }
      }
      const root = walk(data.root ?? data, 0)
      return root ? { ...base, type, root } : null
    }
    case "control": {
      const kind = oneOf(data.kind, ["slider", "number", "select", "toggle", "segmented"] as const, "slider")!
      const bind = str(data.bind, 40)
      const label = str(data.label, 80)
      if (!safeStateKey(bind) || !label) { ctx.issues.push(`${at("bind")}: a control needs a safe variable name and a label`); return null }
      const options = arr(data.options).slice(0, 12).map(obj).map((option) => ({ label: str(option.label ?? option.value, 40), value: (typeof option.value === "number" ? option.value : str(option.value ?? option.label, 40)) as string | number })).filter((option) => option.label)
      let min = finite(data.min) ?? 0
      let max = finite(data.max) ?? 100
      if (max <= min) { ctx.fixes.push(`${at("range")}: min/max swapped or empty, repaired`); [min, max] = max < min ? [max, min] : [min, min + 1] }
      const step = Math.max((max - min) / 1000, Math.abs(finite(data.step) ?? (max - min) / 100) || 1)
      if ((kind === "select" || kind === "segmented") && !options.length) { ctx.issues.push(`${at("options")}: a choice needs options`); return null }
      if (!Object.prototype.hasOwnProperty.call(ctx.state, bind)) {
        ctx.state[bind] = kind === "toggle" ? false : (kind === "select" || kind === "segmented") ? options[0].value : min
        ctx.fixes.push(`${at("bind")}: «${bind}» added to the state`)
      }
      return { ...base, type, kind, bind, label, ...(kind === "slider" || kind === "number" ? { min, max, step } : {}), ...(options.length ? { options } : {}), ...(str(data.unit, 12) ? { unit: str(data.unit, 12) } : {}) }
    }
    case "card": {
      const title = data.title === undefined ? null : value(data.title, ctx, at("title"), 160)
      const body = data.body === undefined ? null : value(data.body ?? data.text, ctx, at("body"), 800)
      const img = data.image ? image(data.image, ctx, at("image")) : null
      const href = safeHref(data.href)
      const items = children(data.items ?? data.children, ctx, depth, at("items"))
      if (title === null && body === null && !img && !items.length) return null
      return { ...base, type, ...(title !== null ? { title } : {}), ...(body !== null ? { body } : {}), ...(img ? { image: img } : {}), ...(str(data.eyebrow, 80) ? { eyebrow: str(data.eyebrow, 80) } : {}), ...(str(data.badge, 40) ? { badge: str(data.badge, 40) } : {}), ...(str(data.footer, 200) ? { footer: str(data.footer, 200) } : {}), ...(str(data.number, 8) ? { number: str(data.number, 8) } : {}), ...(href ? { href } : {}), variant: oneOf(data.variant, ["plain", "outline", "hero", "emphasis", "numbered"] as const, "plain"), ...(items.length ? { items } : {}) }
    }
    case "grid": {
      const items = children(data.items ?? data.children, ctx, depth, at("items"))
      if (!items.length) return null
      const columns = finite(data.columns)
      const clamped = Math.max(1, Math.min(4, Math.round(columns ?? Math.min(3, items.length)))) as 1 | 2 | 3 | 4
      if (columns !== null && columns !== clamped) ctx.fixes.push(`${at("columns")}: ${columns} columns clamped to ${clamped}`)
      return { ...base, type, columns: clamped, items }
    }
    case "stack": {
      const items = children(data.items ?? data.children, ctx, depth, at("items"))
      return items.length ? { ...base, type, items, gap: oneOf(data.gap, ["tight", "normal", "loose"] as const, "normal") } : null
    }
    case "section": {
      const items = children(data.items ?? data.children, ctx, depth, at("items"))
      return items.length ? { ...base, type, items, ...(str(data.title, 160) ? { title: str(data.title, 160) } : {}), ...(str(data.eyebrow, 80) ? { eyebrow: str(data.eyebrow, 80) } : {}), ...(str(data.number, 8) ? { number: str(data.number, 8) } : {}) } : null
    }
    case "tabs": {
      const tabs = arr(data.tabs).slice(0, 8).map(obj).map((tab, index) => ({ label: str(tab.label ?? tab.title, 40) || `${index + 1}`, items: children(tab.items ?? tab.children, ctx, depth, at(`tabs.${index}`)) })).filter((tab) => tab.items.length)
      return tabs.length ? { ...base, type, tabs } : null
    }
    case "accordion": {
      const items = arr(data.items).slice(0, 16).map(obj).map((item, index) => {
        const text = str(item.text, 1200)
        const blocks = children(item.items ?? item.children, ctx, depth, at(`items.${index}`))
        return { title: str(item.title ?? item.label, 160), items: blocks.length ? blocks : text ? [{ type: "text", text } as Block] : [], ...(item.open === true ? { open: true } : {}) }
      }).filter((item) => item.title && item.items.length)
      return items.length ? { ...base, type, items } : null
    }
  }
  return null
}

/** The model's JSON checked, repaired and limited. null when nothing drawable is left. */
export function validateUi(raw: unknown, options: UiValidationOptions = {}): UiCheck {
  const data = obj(raw)
  const ctx: Ctx = { issues: [], fixes: [], state: {}, ids: new Set(), blocks: 0, images: 0, sources: options.sources || [], userText: options.userText, trustedCalculationText: options.trustedCalculationText, allowImages: options.allowImages !== false, allowCharts: !chartDeclinedByUser(options.userText || "") }
  if (data.v !== undefined && data.v !== UI_VERSION) ctx.fixes.push(`version ${String(data.v)} read as ${UI_VERSION}`)
  for (const [key, entry] of Object.entries(obj(data.state)).slice(0, UI_LIMITS.stateKeys)) {
    if (!safeStateKey(key)) { ctx.issues.push(`state: bad variable name «${key}»`); continue }
    if (typeof entry === "number" && Number.isFinite(entry)) ctx.state[key] = entry
    else if (typeof entry === "boolean") ctx.state[key] = entry
    else if (typeof entry === "string") ctx.state[key] = entry.slice(0, 80)
    else ctx.issues.push(`state: «${key}» must be a number, text or true/false`)
  }
  const rawBlocks = Array.isArray(raw) ? raw : arr(data.blocks)
  const blocks = rawBlocks.slice(0, UI_LIMITS.blocks).map((item, index) => block(item, ctx, 0, `blocks.${index}`)).filter((item): item is Block => Boolean(item))
  if (!blocks.length) return { doc: null, issues: ctx.issues.length ? ctx.issues : ["no drawable blocks"], fixes: ctx.fixes }
  const title = str(data.title, 160)
  const state = restoreControlScope(ctx.state, null, collectControlRules(blocks))
  return { doc: { v: UI_VERSION, ...(title ? { title } : {}), ...(Object.keys(state).length ? { state } : {}), blocks }, issues: ctx.issues, fixes: ctx.fixes }
}
