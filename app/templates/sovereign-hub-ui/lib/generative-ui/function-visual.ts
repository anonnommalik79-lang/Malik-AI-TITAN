import { canAppendLocalVisual } from "./local-visual"
import { evaluate, exprVariables, MAX_EXPR_LENGTH, parseExpr } from "./expr"
import { chartDeclinedByUser, plainVisualReason } from "./presentation-policy"
import { UI_FENCE, UI_LIMITS, type ChartBlock, type ControlBlock, type UiDocument } from "./protocol"
import { validateUi } from "./validate"

type Syntax = ReturnType<typeof parseExpr>
type Affine = { slope: number; bias: number }
type PlotParameter = { name: string; initial: number; min: number; max: number; step: number; intervals: number }

const DEFAULT_RANGE = [-10, 10] as const
const INTERVALS = 40
// At least six intervals per full turn before drawing straight segments.
const MAX_PHASE_STEP = Math.PI / 3
const MAX_BOUND = 10_000
const MAX_Y = 1e14
const MAX_POWER = 12
const MAX_SLIDER_INTERVALS = 40
const SLIDER_PREFIX = /^(?:slider|ползунок|жүгірткі)(?!\p{L})/iu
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

function checkSyntax(node: Syntax, poles: number[], parameter?: string): boolean {
  switch (node.t) {
    case "num": return Number.isFinite(node.v) && Math.abs(node.v) <= 1e8
    case "var": return node.name === "x" || node.name === parameter
    case "un": return (node.op === "+" || node.op === "-") && checkSyntax(node.a, poles, parameter)
    case "bin": {
      if (!["+", "-", "*", "/", "^"].includes(node.op)) return false
      if (!checkSyntax(node.a, poles, parameter) || !checkSyntax(node.b, poles, parameter)) return false
      if (node.op === "/") return (!parameter || !exprVariables(node.b).has(parameter)) && collectZeros(node.b, poles)
      return node.op !== "^" || smallExponent(node.b) !== null
    }
    case "call": {
      if (node.fn === "pi") return node.args.length === 0
      if (node.fn === "pow") return smallExponent(node.args[1]) !== null && checkSyntax(node.args[0], poles, parameter)
      if (node.args.length !== 1 || !checkSyntax(node.args[0], poles, parameter)) return false
      if (["abs", "sin", "cos"].includes(node.fn)) return true
      // One affine boundary means undefined real values are a single prefix
      // or suffix, not a hidden interior hole between two valid samples.
      return ["sqrt", "log", "log10"].includes(node.fn) && Boolean(affine(node.args[0]))
    }
    default: return false
  }
}

/**
 * Conservative rate for supported periodic components. Products and powers
 * can include harmonics; do not treat their inputs as independent curves.
 * A non-affine phase cannot be resolved by this local fixed-size renderer.
 */
function oscillationRate(node: Syntax): number {
  switch (node.t) {
    case "num": case "var": return 0
    case "un": return oscillationRate(node.a)
    case "bin": {
      const a = oscillationRate(node.a), b = oscillationRate(node.b)
      if (node.op === "^") {
        const exponent = smallExponent(node.b)
        return exponent === null ? Infinity : exponent === 0 ? 0 : a * exponent
      }
      return node.op === "*" || node.op === "/" ? a + b : Math.max(a, b)
    }
    case "call": {
      if (node.fn === "sin" || node.fn === "cos") {
        const phase = affine(node.args[0])
        return phase ? Math.abs(phase.slope) : Infinity
      }
      if (node.fn === "pow") {
        const exponent = smallExponent(node.args[1])
        return exponent === null ? Infinity : exponent === 0 ? 0 : oscillationRate(node.args[0]) * exponent
      }
      // The absolute value folds each cycle around zero.
      if (node.fn === "abs") return 2 * oscillationRate(node.args[0])
      return 0
    }
    default: return Infinity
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

function readParameter(line: string): PlotParameter | null {
  const raw = /^(?:slider|ползунок|жүгірткі)\s+([a-df-wz])\s*[:=]\s*([+-]?[\d.,]+)\s*\[([^\]]{1,72})\]\s+(?:step|шаг|қадам)\s+([+-]?[\d.,]+)$/iu.exec(line)
  if (!raw) return null
  const initial = boundNumber(raw[2]), range = parseRange(raw[3]), step = boundNumber(raw[4])
  if (!range || !Number.isFinite(initial) || !Number.isFinite(step) || step <= 0) return null
  const [min, max] = range
  if (initial < min || initial > max || Math.max(Math.abs(min), Math.abs(max)) > 1000) return null
  const intervals = Math.round((max - min) / step)
  const initialIndex = (initial - min) / step
  if (!(intervals >= 1 && intervals <= MAX_SLIDER_INTERVALS)
    || Math.abs((max - min) / step - intervals) > 1e-8
    || Math.abs(initialIndex - Math.round(initialIndex)) > 1e-8) return null
  return { name: raw[1].toLowerCase(), initial, min, max, step, intervals }
}

/** Only insert multiplication *between* operands, never inside a name such as log10. */
function explicitProducts(source: string, parameter?: string): string {
  const tokens = source.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[a-z_][a-z0-9_]*|\s+|./gu) || []
  const variable = (token: string) => token === "x" || token === parameter
  let previous = "", output = ""
  for (const token of tokens) {
    if (/^\s/u.test(token)) { output += token; continue }
    const numberOrGroup = /^[\d.]/u.test(previous) || previous === ")"
    const factor = variable(token) || ["abs", "sin", "cos", "sqrt", "log", "log10", "pow", "pi"].includes(token)
    if ((token === "(" && (numberOrGroup || variable(previous))) || (numberOrGroup && factor)) output += "*"
    output += token
    previous = token
  }
  return output
}

function parsePlot(question: string) {
  const request = normal(String(question || "").trim())
  if (!request || request.length > 440 || (plainVisualReason(request) || chartDeclinedByUser(request)) || CODE_ONLY.test(request) || NEGATED.test(request) || /(^|\n)\s*(?:>|\x60{3}|~{3})/u.test(request)) return null
  const lines = request.split(/\r?\n/u).map(line => line.trim())
  const directiveAt = lines.findIndex(line => SLIDER_PREFIX.test(line))
  const parameter = directiveAt >= 0 ? readParameter(lines[directiveAt]) : null
  if (directiveAt >= 0 && (directiveAt !== lines.length - 1 || !parameter) || !parameter && request.length > 360) return null
  const input = parameter ? lines.slice(0, -1).join("\n").trim() : request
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
  const formula = explicitProducts(rhs
    .replace(/×/gu, "*").replace(/÷/gu, "/")
    .replace(/[²³]/gu, char => char === "²" ? "^2" : "^3")
    .toLowerCase(), parameter?.name)
  if (!formula || formula.length > 100 || !ARITHMETIC.test(formula)) return null
  const language = kk || /(?:аралық|теңдеу|графиг|көрсет)/iu.test(prefix) ? "kk" : /^[^\p{Script=Cyrillic}]*$/u.test(prefix) ? "en" : "ru"
  return { formula, bounds, language, parameter }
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
  const { formula, bounds: [low, high], language, parameter } = input
  const poles: number[] = []
  let intervals = INTERVALS
  try {
    const ast = parseExpr(formula)
    if (!checkSyntax(ast, poles, parameter?.name) || parameter && !exprVariables(ast).has(parameter.name)) return null
    intervals = Math.max(INTERVALS, Math.ceil((high - low) * oscillationRate(ast) / MAX_PHASE_STEP))
    // A narrow range is preferable to a graph that mistakes periodic peaks
    // between its samples for a flat or much slower function.
    if (intervals >= UI_LIMITS.chartPoints) return null
  } catch { return null }
  const xs = Array.from({ length: intervals + 1 }, (_, index) => Number((low + (high - low) * index / intervals).toPrecision(14)))
  if (new Set(xs).size !== xs.length) return null
  const settings = parameter
    ? Array.from({ length: parameter.intervals + 1 }, (_, at) => Number((parameter.min + at * parameter.step).toPrecision(14)))
    : []
  // A different parameter may change values but not the set of x at which the
  // formula is mathematically undefined. Decline numerical overflow or a
  // moving hole instead of sending the client an invalid interpolation.
  const parameterToken = parameter ? new RegExp(String.raw`(?<![\p{L}\p{N}_])${parameter.name}(?![\p{L}\p{N}_])`, "gu") : null
  let unsafe = false
  const values = xs.map(x => {
    const reading = evaluate(formula, parameter ? { x, [parameter.name]: parameter.initial } : { x })
    const defined = typeof reading === "number"
    if (parameter && settings.some(value => {
      const check = evaluate(formula, { x, [parameter.name]: value })
      return (typeof check === "number") !== defined || typeof check === "number" && Math.abs(check) > MAX_Y
    })) unsafe = true
    if (!defined || Math.abs(reading) > MAX_Y) return null
    let expr = formula.replace(VARIABLE, () => `(${x})`)
    if (parameter && parameterToken) expr = expr.replace(parameterToken, () => `clamp(${parameter.name},${parameter.min},${parameter.max})`)
    if (expr.length > MAX_EXPR_LENGTH) { if (parameter) unsafe = true; return null }
    return { expr }
  })
  if (unsafe) return null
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
  const control: ControlBlock | null = parameter ? { type: "control", id: "explicit-function-parameter", kind: "slider",
    bind: parameter.name, label: language === "en" ? `Parameter ${parameter.name}` : language === "kk" ? `Параметр: ${parameter.name}` : `Параметр ${parameter.name}`,
    min: parameter.min, max: parameter.max, step: parameter.step } : null
  const valid = validateUi({ v: 1, blocks: control ? [control, block] : [block],
    ...(parameter ? { state: { [parameter.name]: parameter.initial } } : {}) }, { allowImages: false })
  const chart = valid.doc?.blocks.find(candidate => candidate.type === "chart")
  return chart?.series.some(item => item.values.some(value => value !== null))
    && (!parameter || valid.doc?.blocks[0]?.type === "control") ? valid.doc : null
}

export function functionVisualSuffix(question: string, answer: string): string {
  if (!canAppendLocalVisual(answer)) return ""
  const plot = compileFunctionVisual(question)
  if (plot) return "\n\n```" + UI_FENCE + "\n" + JSON.stringify(plot) + "\n```"
  const input = parsePlot(question)
  if (!input) return ""
  try {
    const ast = parseExpr(input.formula)
    if (!checkSyntax(ast, [], input.parameter?.name)) return ""
    const rate = oscillationRate(ast), interval = input.bounds[1] - input.bounds[0]
    if (!Number.isFinite(rate) || Math.ceil(interval * rate / MAX_PHASE_STEP) < UI_LIMITS.chartPoints) return ""
    return input.language === "en" ? "\n\nThe oscillations are too dense to plot reliably over this range. Try a narrower x interval."
      : input.language === "kk" ? "\n\nБұл аралықтағы тербелістерді дәл көрсетуге нүктелер жетпейді. x аралығын тарылтып көріңіз."
      : "\n\nНа этом диапазоне колебания слишком частые для надёжного графика. Попробуй сузить диапазон x."
  } catch { return "" }
}
