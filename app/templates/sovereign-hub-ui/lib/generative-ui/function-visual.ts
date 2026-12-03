import { evaluate, MAX_EXPR_LENGTH, parseExpr } from "./expr"
import { plainVisualReason } from "./presentation-policy"
import { UI_FENCE, type ChartBlock, type UiDocument } from "./protocol"
import { validateUi } from "./validate"

type Syntax = ReturnType<typeof parseExpr>
type Affine = { slope: number; bias: number }

const DEFAULT_RANGE = [-10, 10] as const
const INTERVALS = 40
const MAX_BOUND = 10_000
const MAX_Y = 1e14
const MAX_POWER = 12
const PLOT = /(?:график\p{L}*|\bplot\b|\bgraph\b|графиг\p{L}*)/iu
const ACTION = /(?:построй|нарисуй|покажи|отобрази|начерти|\bplot\b|\bgraph\b|\bdraw\b|\bshow\b|жаса|сал\p{L}*|көрсет)/iu
const CODE_ONLY = /(?:напиши\s+(?:мне\s+)?(?:код|скрипт|программ)|на\s+python|python\s+code|(?:write|generate|implement|give|show)\s+(?:(?:me|the|an?)\s+)*(?:code|script|program)|in\s+python|кодын\s+жаз)/iu
const NEGATED = /(?:не\s+(?:строй|построй|рисуй|нарисуй|показывай|запускай|выполняй)|(?:don't|do\s+not)\s+(?:plot|graph|show|draw|run|execute)|\b(?:without|skip|cancel)\s+(?:a\s+)?(?:plots?|graphs?)\b|салма\p{L}*|көрсетпе\p{L}*)/iu
const VARIABLE = /(?<![\p{L}\p{N}_])x(?![\p{L}\p{N}_])/giu
const ARITHMETIC = /^[\dA-Z\s+*/^().,-]+$/iu

const normal = (text: string) => text.replace(/[−–]/gu, "-")
const result = (slope: number, bias: number): Affine | null =>
  Number.isFinite(slope) && Number.isFinite(bias) ? { slope, bias } : null

/** The closed AST subset that can prove exactly where linear factors vanish. */
function affine(node: Syntax): Affine | null {
  if (node.t === "num") return result(0, node.v)
  if (node.t === "var" && node.name === "x") return { slope: 1, bias: 0 }
  if (node.t === "call" && node.fn === "pi" && node.args.length === 0) return { slope: 0, bias: Math.PI }
  if (node.t === "un" && (node.op === "+" || node.op === "-")) {
    const child = affine(node.a)
    return !child ? null : node.op === "-" ? result(-child.slope, -child.bias) : child
  }
  if (node.t !== "bin" || !["+", "-", "*", "/"].includes(node.op)) return null
  const a = affine(node.a), b = affine(node.b)
  if (!a || !b) return null
  if (node.op === "+") return result(a.slope + b.slope, a.bias + b.bias)
  if (node.op === "-") return result(a.slope - b.slope, a.bias - b.bias)
  if (node.op === "*" && (!a.slope || !b.slope)) return result(a.slope * b.bias + b.slope * a.bias, a.bias * b.bias)
  if (node.op === "/" && !b.slope && b.bias) return result(a.slope / b.bias, a.bias / b.bias)
  return null
}

function smallExponent(node: Syntax): number | null {
  return node.t === "num" && Number.isInteger(node.v) && node.v >= 0 && node.v <= MAX_POWER ? node.v : null
}

/** Accept only denominators whose zero set is proved (constant or factored affine). */
function collectZeros(node: Syntax, poles: number[]): boolean {
  const line = affine(node)
  if (line) {
    if (!line.slope) return line.bias !== 0
    const root = -line.bias / line.slope
    if (Number.isFinite(root)) poles.push(root)
    return true
  }
  if (node.t === "un" && (node.op === "-" || node.op === "+")) return collectZeros(node.a, poles)
  if (node.t === "bin" && node.op === "*") return collectZeros(node.a, poles) && collectZeros(node.b, poles)
  if (node.t === "bin" && node.op === "^" || node.t === "call" && node.fn === "pow") {
    const [base, power] = node.t === "bin" ? [node.a, node.b] : node.args
    const exponent = smallExponent(power)
    return exponent !== null && (exponent === 0 || collectZeros(base, poles))
  }
  return false
}

function checkSyntax(node: Syntax, poles: number[]): boolean {
  switch (node.t) {
    case "num": return Number.isFinite(node.v) && Math.abs(node.v) <= 1e8
    case "var": return node.name === "x"
    case "un": return (node.op === "+" || node.op === "-") && checkSyntax(node.a, poles)
    case "bin": {
      if (!["+", "-", "*", "/", "^"].includes(node.op)) return false
      if (!checkSyntax(node.a, poles) || !checkSyntax(node.b, poles)) return false
      if (node.op === "/") return collectZeros(node.b, poles)
      return node.op !== "^" || smallExponent(node.b) !== null
    }
    case "call": {
      if (node.fn === "pi") return node.args.length === 0
      if (node.fn === "pow") return smallExponent(node.args[1]) !== null && checkSyntax(node.args[0], poles)
      if (node.args.length !== 1 || !checkSyntax(node.args[0], poles)) return false
      if (["abs", "sin", "cos"].includes(node.fn)) return true
      // One affine boundary means undefined real values are a single prefix
      // or suffix, not a hidden interior hole between two valid samples.
      return ["sqrt", "log", "log10"].includes(node.fn) && Boolean(affine(node.args[0]))
    }
    default: return false
  }
}

const boundNumber = (raw: string) => /^[+-]?(?:\d+(?:[.,]\d{1,8})?|[.,]\d{1,8})$/u.test(raw)
  ? Number(raw.replace(",", ".")) : NaN

function parseRange(raw: string): [number, number] | null {
  const sep = raw.includes(";") ? ";" : ","
  const pieces = raw.split(sep)
  if (pieces.length !== 2) return null
  const [low, high] = pieces.map(part => boundNumber(part.trim()))
  if (!Number.isFinite(low) || !Number.isFinite(high) || Math.max(Math.abs(low), Math.abs(high)) > MAX_BOUND || high - low < 1e-6) return null
  return [low, high]
}

function parsePlot(question: string) {
  const input = normal(String(question || "").trim())
  if (!input || input.length > 360 || plainVisualReason(input) || CODE_ONLY.test(input) || NEGATED.test(input) || /(^|\n)\s*(?:>|\x60{3}|~{3})/u.test(input)) return null
  const equal = /(?<![\p{L}\p{N}_])(?:y|f\(\s*x\s*\))\s*=\s*/iu.exec(input)
  if (!equal) return null
  const prefix = input.slice(0, equal.index)
  let rhs = input.slice(equal.index + equal[0].length).trim()
  // Also accept Kazakh formula-first requests with an explicit plot command.
  const kk = /\s+графиг\p{L}*\s+(?:сал|сыз|көрсет)\p{L}*[.!]?$/iu.exec(rhs)
  if (kk) rhs = rhs.slice(0, kk.index).trim()
  if (prefix.length > 125 || !kk && (!PLOT.test(prefix) || !ACTION.test(prefix)) || /["«»“”]/u.test(prefix)) return null
  const rangeTail = /\s*(?:(?:on|over|на|аралықта)\s*|x\s*(?:in|∈)\s*|(?:при|for)\s*x\s*(?:in|∈)\s*)?\[([^\]]{1,72})\]\s*[.!]?$/iu.exec(rhs)
  const bounds = rangeTail ? parseRange(rangeTail[1]) : DEFAULT_RANGE
  if (!bounds) return null
  if (rangeTail) rhs = rhs.slice(0, rangeTail.index).trim()
  rhs = rhs.replace(/[.!]$/u, "").trim()
  if (rhs.startsWith("`") && rhs.endsWith("`")) rhs = rhs.slice(1, -1).trim()
  const formula = rhs
    .replace(/×/gu, "*").replace(/÷/gu, "/")
    .replace(/[²³]/gu, char => char === "²" ? "^2" : "^3")
    .replace(/(?<=\d)\s*(?=x(?![\p{L}\p{N}_]))/giu, "*")
    .replace(/(?<=\d)(?=\()/gu, "*")
    .toLowerCase()
  if (!formula || formula.length > 100 || !ARITHMETIC.test(formula)) return null
  const language = kk || /(?:аралық|теңдеу|графиг|көрсет)/iu.test(prefix) ? "kk" : /^[^\p{Script=Cyrillic}]*$/u.test(prefix) ? "en" : "ru"
  return { formula, bounds, language }
}

/**
 * Deterministic, bounded plot from the user's explicit formula. Compute using
 * the existing expression grammar (never JS); keep evenly spaced category
 * ticks. Undefined samples, off-scale values and any interval with a proved
 * denominator pole are gaps, never connected segments.
 */
export function compileFunctionVisual(question: string): UiDocument | null {
  const input = parsePlot(question)
  if (!input) return null
  const { formula, bounds: [low, high], language } = input
  const poles: number[] = []
  try { if (!checkSyntax(parseExpr(formula), poles)) return null } catch { return null }
  const xs = Array.from({ length: INTERVALS + 1 }, (_, index) => Number((low + (high - low) * index / INTERVALS).toPrecision(14)))
  if (new Set(xs).size !== xs.length) return null
  const values = xs.map(x => {
    const y = evaluate(formula, { x })
    if (typeof y !== "number" || Math.abs(y) > MAX_Y) return null
    const expr = formula.replace(VARIABLE, () => `(${x})`)
    return expr.length <= MAX_EXPR_LENGTH ? { expr } : null
  })
  for (const pole of new Set(poles)) {
    if (pole < low || pole > high) continue
    let at = 0
    for (let index = 1; index < xs.length; index++) if (Math.abs(xs[index] - pole) < Math.abs(xs[at] - pole)) at = index
    values[at] = null
  }
  if (!values.some((value, index) => index > 0 && value !== null && values[index - 1] !== null)) return null
  const interval = `[${low}; ${high}]`
  const note = language === "kk" ? `Көрсетілген x аралығы: ${interval} (толық анықталу облысы емес). Анықталмаған мәндер мен үзілістер қосылмайды.`
    : language === "en" ? `Displayed x range: ${interval}, not the full domain. Points outside plotting bounds and discontinuities are not connected.`
      : `Показанный диапазон x: ${interval}, не вся область определения. Разрывы и значения за пределами масштаба не соединены.`
  const block: ChartBlock = { type: "chart", id: "explicit-function-plot", kind: "line", title: `y = ${formula}`,
    labels: xs.map(String), series: [{ name: "f(x)", values }], xLabel: "x", yLabel: "y", origin: "computed", note }
  const valid = validateUi({ v: 1, blocks: [block] }, { allowImages: false })
  return valid.doc?.blocks[0]?.type === "chart" && valid.doc.blocks[0].series.some(item => item.values.some(value => value !== null))
    ? valid.doc : null
}

export function functionVisualSuffix(question: string, answer: string): string {
  if (!answer.trim() || /(?:malik-ui|malik-visual)/iu.test(answer)) return ""
  let open: { marker: string; size: number } | null = null
  for (const line of answer.split(/\r?\n/u)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line)
    if (!marker) continue
    if (!open) open = { marker: marker[1][0], size: marker[1].length }
    else if (open.marker === marker[1][0] && marker[1].length >= open.size && !marker[2].trim()) open = null
  }
  if (open) return ""
  const plot = compileFunctionVisual(question)
  return plot ? "\n\n```" + UI_FENCE + "\n" + JSON.stringify(plot) + "\n```" : ""
}
