import { UI_FENCE, type ChartBlock } from "./protocol"
import { plainVisualReason } from "./router"
import { validateUi } from "./validate"

const CHART_ACTION = /(?:построй|нарисуй|покажи|сделай|draw|plot|create|show|жаса|сал|көрсет)\p{L}*/iu
const CHART = /(?:график\p{L}*|диаграмм\p{L}*|\b(?:chart|plot)\b|графиг\p{L}*|диаграмма)/iu
const UNIT = new Map([
  ["₸", "₸"], ["kzt", "₸"], ["тенге", "₸"], ["$", "$"], ["usd", "$"], ["%", "%"],
  ["кг", "кг"], ["kg", "кг"], ["г", "г"], ["g", "г"],
])
const DATA_RECORD = /^([\p{L}\p{N}][\p{L}\p{N} ._’'()\-/]{0,47})\s*(?:[:=]|\s[—–])\s*([+-]?\d{1,12}(?:[.,]\d{1,4})?)(?:\s*(₸|KZT|тенге|\$|USD|%|кг|kg|г|g))?$/iu

/** Compile an explicitly requested chart only from literal, labelled user records.
 * The fallback does not guess missing units, periods, categories, or baselines.
 */
export function compileUserDataChart(question: string) {
  const input = String(question || "").trim()
  if (!input || input.length > 1800 || plainVisualReason(input) || /[`<>{}\u005b\u005d]/u.test(input)) return null
  const border = input.search(/[:\n]/u)
  if (border < 0) return null
  const directive = input.slice(0, border).trim()
  if (directive.length > 170 || !CHART_ACTION.test(directive) || !CHART.test(directive) || /(?:не\s+(?:строй|показывай|рисуй)|don't\s+(?:show|draw|plot)|scatter|radar|точечн|рассеян|гистограмм|histogram)/iu.test(directive)) return null
  const lines = input.slice(border + 1).split(/\r?\n|;|,\s+(?=[\p{L}\p{N}])/u).map(line => line.trim()).filter(Boolean)
  if (lines.length < 2 || lines.length > 12) return null
  const points = lines.map(line => {
    const m = DATA_RECORD.exec(line)
    return m ? { label: m[1].trim(), value: Number(m[2].replace(",", ".")), unit: UNIT.get((m[3] || "").toLowerCase()) || "" } : null
  })
  if (points.some((point) => !point)) return null
  const records = points.filter((point): point is NonNullable<typeof point> => !!point)
  if (new Set(records.map(point => point.label.toLocaleLowerCase())).size !== records.length
    || new Set(records.map(point => point.unit)).size !== 1) return null
  const kind: ChartBlock["kind"] = /(?:кругов|дөңгелек|\bpie\b)/iu.test(directive) ? "pie"
    : /(?:кольцев|\bdonut\b)/iu.test(directive) ? "donut"
    : /(?:линейн|сызықтық|\bline\b|временн|time\s+series)/iu.test(directive) ? "line" : "bar"
  const values = records.map(point => point.value)
  if ((kind === "pie" || kind === "donut") && (values.some(value => value < 0) || !values.some(value => value > 0))) return null
  const unit = records[0].unit
  const block: ChartBlock = { type: "chart", id: "user-data-chart", kind, labels: records.map(point => point.label),
    series: [{ name: "", values }], ...(unit ? { unit } : {}), origin: "user" }
  const check = validateUi({ v: 1, blocks: [block] }, { userText: input, allowImages: false })
  return check.doc?.blocks.some(item => item.type === "chart" && item.origin === "user") ? { v: 1, blocks: [block] } : null
}

export function userDataVisualSuffix(question: string, answer: string) {
  // Never emit structure into an unfinished Markdown code fence or duplicate the
  // provider's own visual. Content is appended once and persisted byte-for-byte.
  const fences = answer.match(/^[ \t]*```/gmu)
  if (fences?.length && (fences.length % 2 || /(?:malik-ui|malik-visual)/iu.test(answer))) return ""
  if (!answer.trim()) return ""
  const doc = compileUserDataChart(question)
  return doc ? "\n\n```" + UI_FENCE + "\n" + JSON.stringify(doc) + "\n```" : ""
}
