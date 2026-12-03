import type { VisualEngineType } from "./schema"
import { classifyAnalysisDomain, suggestAnalysisPresets } from "./analysis-presets"

/**
 * Dynamic UI: which interactive blocks suit this request.
 *
 * Deterministic and cheap - it runs on every chat request and only decides
 * which schemas the model is shown. The model still decides whether a block
 * genuinely helps; with no match nothing is added to the prompt, so ordinary
 * answers stay plain text and cost no extra tokens.
 */

const NO_VISUALS = /(?:только\s+текст|без\s+(?:диаграмм|график|визуал|карточ|схем|таблиц)|не\s+(?:добавляй|показывай|рисуй)\s+(?:диаграмм|график|карточ|схем)|text\s+only|no\s+(?:charts?|visuals?|graphs?|diagrams?)|тек\s+мәтін)/iu
/** A request for code that draws a chart wants the code, not a chart. */
const WANTS_CODE = /(?:напиши|сгенерируй|дай|покажи)\s+(?:мне\s+)?(?:код|скрипт|программ)|(?:код|code|скрипт|script)\s+(?:для|на|for)|на\s+(?:python|питоне|javascript|js|react|matplotlib|plotly|d3)|\b(?:matplotlib|plotly|chart\.js|recharts|d3\.js|pandas)\b/iu

// An explicit, separate diagram is not the same as code that draws a diagram.
const DRAW_GRAPH = /(?:покажи|нарисуй|добавь|вставь|построй|отобрази|show|draw|include|add)\s+(?:(?:отдельно|интерактивн\p{L}*|наглядн\p{L}*|an?|the|separate|interactive|visual)\s+){0,3}(?:блок[- ]?схем\p{L}*|схем\p{L}*|диаграмм\p{L}*\s+(?:потока|процесса)|flow\s?chart|(?:architecture|workflow|process|sequence)\s+diagram|diagram|mind\s?map)/iu
const SEPARATE_DRAW_GRAPH = new RegExp(String.raw`(?:[;.!?]\s*|(?:и|затем|также|and|also|then)\s+)(?:(?:ещё|еще|отдельно|separately)\s+)?` + DRAW_GRAPH.source, "iu")
const GRID_TABLE = /(?:табличн\p{L}*\s+сетк|сравнительн\p{L}*\s+матриц|\b(?:comparison|data|tabular)\s+(?:grid|matrix)\b|салыстырмалы\s+кесте)/iu
const GRAPH_KK = /(?:блок[- ]?схем\p{L}*|(?:жұмыс|сұрау|дерек|мәлімет)\s+ағыны\p{L}*|түйіндер\s+мен\s+жебелер|шешім\s+ағашы)/iu

const PATTERNS: Array<[VisualEngineType, RegExp]> = [
  ["calculator", /(?:посчита|подсчита|рассчита|расчёт|расчет|калькулятор|симулятор|simulat|calculat|сколько\s+(?:я\s+)?(?:заработ|получ|нужно\s+клиент|стоит\s+кредит)|break[- ]?even|безубыточ|окупаем|юнит[- ]?эконом|unit\s+economics|runway|ранвей|на\s+сколько\s+(?:месяцев|хватит)|ипотек|кредит\p{L}*\s+(?:на|под|в)\s|аннуитет|ежемесячн\p{L}*\s+платёж|ежемесячн\p{L}*\s+платеж|есепте)/iu],
  ["dashboard", /(?:дашборд|dashboard|аналитик\p{L}*\s+(?:панел|продукт|сервис|бизнес|проект|приложени|пользовател)|\bkpi\b|\bdau\b|\bwau\b|\bmau\b|retention|удержани\p{L}*\s+пользовател|\bchurn\b|метрик\p{L}*\s+(?:продукт|сервис|бизнес|приложени|сайт|saas|стартап))/iu],
  ["chart", /(?:график|диаграмм|chart|plot|визуализ|инфограф|динамик|тренд|покажи\s+(?:рост|падени|изменени|распределени)|рост\s+(?:бизнес|продаж|выручк|пользовател|аудитори|цен|курс|населени)|по\s+(?:месяцам|годам|кварталам|неделям|дням)|распределени\p{L}*|дол[яию]\s+рынк|структур\p{L}*\s+(?:расход|доход|бюджет|рынк)|сравни\p{L}*\s+(?:цен|продаж|выручк|рост|показател)|кесте|диаграмма)/iu],
  ["table", /(?:таблиц|table|сравни\p{L}*\s+(?:\d+|несколько|все|топ|модел|тариф|смартфон|телефон|ноутбук|сервис|банк|язык|фреймворк|библиотек|платформ|вариант)|сравнени\p{L}*\s+(?:\d+|модел|тариф|сервис|платформ)|топ[- ]?\d+|рейтинг|список\s+\d+|\d+\s+(?:лучших|моделей|сервисов|тарифов|вариантов))/iu],
  ["graph", /(?:архитектур|схем\p{L}*|блок[- ]?схем|flow\s?chart|flowchart|граф(?:\s|$|а\s|ы\s|ом)|дерев\p{L}*\s+(?:решени|зависим|навык|целей)|mind\s?map|майнд[- ]?карт|ментальн\p{L}*\s+карт|зависимост\p{L}*\s+(?:модул|сервис|пакет|компонент)|микросервис|pipeline|пайплайн|воркфлоу|workflow|как\s+(?:устроен|работает)\s+(?:нейросет|система|сервис|бэкенд|backend|api|платформ)|структур\p{L}*\s+(?:нейросет|систем|проект|компани|команд|приложени)|сетев\p{L}*\s+граф)/iu],
]

const PENDULUM = /(?<!\p{L})(?:маятник\p{L}*|pendulum|маятниг\p{L}*)(?!\p{L})/iu
const PENDULUM_ACTION = /(?:симуляц\p{L}*|симулятор\p{L}*|моделир\p{L}*|калькулятор\p{L}*|интерактивн\p{L}*|(?:покажи|построй)\p{L}*\s+(?:\p{L}+\s+){0,3}график\p{L}*|\b(?:simulat\w*|interactive|calculator|plot)\b|(?:интерактивті|тербеліс\p{L}*\s+графиг\p{L}*|модельде\p{L}*))/iu
const OTHER_PENDULUM = /(?:двойн\p{L}*|крутильн\p{L}*|физическ\p{L}*|пружинн\p{L}*|затухан\p{L}*|фуко|нелинейн\p{L}*|больш\p{L}*\s+угл\p{L}*|\b(?:double|torsion|compound|damp\w*|nonlinear|foucault|large\s+angle)\b|қос\s+маятник)/iu
const PENDULUM_REFUSAL = /(?:не\s+(?:симулируй|моделируй|стро[йи]|рисуй|показывай|сделай|создавай)|без\s+(?:симуляц|калькулятор|моделирован|график)\p{L}*|\b(?:do\s+not|don't)\s+(?:simulate|model|draw|plot|show|build|create)|\b(?:without|no)\s+(?:a\s+|an\s+)?(?:simulation|calculator|plot|chart))|^(?:объясни|что\s+такое|как\s+работает|explain|what\s+is|how\s+does|түсіндір)\p{L}*\s/iu
export function isPendulumSimulationRequest(prompt: string): boolean {
  const text = String(prompt || "").slice(0, 4000)
    .replace(/```[\s\S]*?(?:```|$)|^[\t ]*>[^\n]*|«[^»\n]*»|"[^"\n]*"/gmu, " ")
  if (NO_VISUALS.test(text) || WANTS_CODE.test(text)) return false
  return text.split(/(?:[;!?\n]+|\.(?!\d))/u).some(part =>
    PENDULUM.test(part) && PENDULUM_ACTION.test(part) && !OTHER_PENDULUM.test(part) && !PENDULUM_REFUSAL.test(part.trim()))
}
const PENDULUM_GUIDANCE = "SIMPLE PENDULUM: provide ONE legacy malik-visual calculator with model simple-pendulum; inputs lengthM (m), gravity (m/s²), angleDegrees (°); released from rest, no drag and small angle 0–15° only. The local widget draws θ(t) and computes T ≈ 2π√(L/g); do not duplicate it with a separate plotted dataset. Do not silently clamp user-supplied numbers or claim an exact model if the requested angle exceeds 15°. Missing numerical inputs are an illustrative example, not user or measured data (dataKind example, state what is assumed)."

/** Keep a direct paired-observation plot on the schema with explicit x/y fields. */
export function isScatterVisualRequest(prompt: string): boolean {
  const text = String(prompt || "").trim().slice(0, 1000)
  return !NO_VISUALS.test(text) && !WANTS_CODE.test(text) &&
    /^(?:(?:построй|сделай|покажи)\s+(?:мне\s+)?(?:точечную\s+диаграмму|диаграмму\s+рассеяния)|(?:show|make|create|draw|plot)\s+(?:an?\s+)?scatter\s+(?:plot|chart)|нүктелік\s+диаграмманы\s+(?:сал|көрсет))(?!\p{L})/iu.test(text)
}
const SCATTER_GUIDANCE = "PAIRED SCATTER: use exact xLabel and yLabel with units in parentheses (e.g. Volume (L) and Mass (kg)), and preserve unique observation labels in scatter[].points[].label. For dataKind sourced, both values must be explicitly stated together for the same observation in one read cited source. Never reconstruct row membership from flattened text or match unordered numbers. When pairs are missing, describe the limitation in prose."

export function selectVisualKinds(prompt: string): VisualEngineType[] {
  const value = String(prompt || "").slice(0, 4000)
  if (!value.trim() || NO_VISUALS.test(value)) return []
  const requestedGraph = DRAW_GRAPH.test(value) || GRAPH_KK.test(value)
  if (WANTS_CODE.test(value)) {
    // Only a separately requested diagram should be rendered beside code.
    return SEPARATE_DRAW_GRAPH.test(value) ? ["graph"] : []
  }
  if (isPendulumSimulationRequest(value)) return ["calculator"]
  if (isScatterVisualRequest(value)) return ["chart"]
  const kinds = PATTERNS.filter(([, pattern]) => pattern.test(value)).map(([kind]) => kind)
  if (requestedGraph && !kinds.includes("graph")) kinds.unshift("graph")
  if (GRID_TABLE.test(value) && !kinds.includes("table")) kinds.unshift("table")
  // Domain-specific visual suggestions use the existing rendering engine, not photos.
  // No entry is interpreted as an already-implemented computation.
  const relevant = suggestAnalysisPresets(value)
  for (const preset of relevant) if (!kinds.includes(preset.kind)) kinds.push(preset.kind)
  const domain = classifyAnalysisDomain(value)
  // Use scientific calculators for validated equations; never replace them with stock photos.
  if (/(?:свободн.{0,12}паден|free fall|rc.{0,12}(?:цеп|circuit|transient)|заряд.{0,12}конденсатор|water.cut|обводнённост|обводненност|экспоненциальн.{0,12}(?:паден|дебит)|exponential.decline)/iu.test(value) && !kinds.includes("calculator")) kinds.unshift("calculator")
  if (!kinds.length && domain && /(?:объясни|разбери|реши|задач|анализ|покажи|вычисл|explai|analy|solve|calculate|model|simulat|plot|модель|моделир)/iu.test(value)) {
    kinds.push(domain === "logic" ? "graph" : domain === "general" ? "table" : "chart")
  }
  // A dashboard already contains a chart; a calculator about a loan does not need one.
  if (kinds.includes("dashboard")) return kinds.filter((kind) => kind !== "chart").slice(0, 3)
  return kinds.slice(0, 3)
}

const COMMON = [
  "VISUAL ENGINE: the Malik chat renders interactive blocks from validated JSON - you never write HTML, JS or images for them. Insert ONE closed ```malik-visual fence per block, containing one JSON object, at the point where it helps; at most 3 blocks per answer and only when a block genuinely explains better than text. The text answer stays complete on its own.",
  "Every block: {\"version\":2,\"type\":\"...\",\"title\":\"...\",\"subtitle\":\"...\",\"dataKind\":\"user|sourced|estimate|example\",\"sources\":[{\"title\":\"...\",\"url\":\"https://...\"}],\"asOf\":\"...\",\"note\":\"...\"}. dataKind is mandatory and honest: user = numbers the user gave; sourced = numbers from cited evidence (list the sources); estimate = your clearly labelled assumptions; example = illustrative demo numbers. Never present example or estimate numbers as the user's real data or as facts, and never invent metrics of a real product; without data use \"example\" and say so in the text. Use the user's language for every visible label.",
]

const SCHEMAS: Record<VisualEngineType, string> = {
  chart: "chart: {\"type\":\"chart\",\"chart\":\"line|area|bar|hbar|stacked-bar|stacked-area|pie|donut|radar|composed|scatter|bubble\",\"unit\":\"%\",\"yLabel\":\"...\",\"labels\":[\"Пн\",\"Вт\"],\"series\":[{\"name\":\"Активные пользователи\",\"values\":[38,46]}]}. For switchable ranges give \"periods\":[{\"label\":\"7 дней\",\"labels\":[...],\"series\":[...]}] (2-6) instead of labels/series. scatter/bubble: \"scatter\":[{\"name\":\"...\",\"points\":[{\"x\":1,\"y\":2,\"size\":5,\"label\":\"...\"}]}] (size only for bubble). pie/donut: exactly one series of non-negative values, at most 8 labels. Up to 8 series; every values array aligned with labels, null for a missing value; one unit per chart, never two y-axes; composed charts may set series[].kind line|bar|area.",
  dashboard: "dashboard (KPI panel with period tabs): {\"type\":\"dashboard\",\"periods\":[{\"label\":\"7 дней\",\"metrics\":[{\"label\":\"Активные пользователи\",\"value\":86,\"format\":\"number|percent|currency|duration|compact\",\"currency\":\"USD|KZT|EUR|RUB\",\"unit\":\"\",\"delta\":12.4,\"better\":\"up|down\",\"note\":\"Рост активности\"}],\"chart\":{\"title\":\"Активность пользователей\",\"subtitle\":\"...\",\"chart\":\"line|area|bar\",\"labels\":[...],\"series\":[...]}}]}. 1-6 periods (shown as tabs, each fully recalculated), 1-8 metrics per period; duration values are seconds; delta is percent change vs the previous period.",
  calculator: "calculator (sliders; the UI computes every result deterministically - you only choose the model, sensible ranges and starting values, using the user's numbers when given): {\"type\":\"calculator\",\"model\":\"saas|unit-economics|loan|runway|projectile-motion|free-fall|rc-transient|ohms-law|ideal-gas|oil-water-cut|oil-exponential-decline\",\"currency\":\"USD|KZT|EUR|RUB\",\"inputs\":{\"users\":{\"value\":650,\"min\":0,\"max\":5000,\"step\":10}},\"scenarios\":[{\"label\":\"Базовый\",\"values\":{\"users\":650}}]}. Science inputs: free-fall = height (m), gravity (m/s² > 0), no drag; rc-transient = voltage (V), resistance (Ohm > 0), capacitanceMicroF (µF > 0), timeSeconds (s >= 0), initially discharged; oil-water-cut = oilRate, waterRate (both bbl/day, comparable measurement basis), WC undefined if both zero; oil-exponential-decline = initialRate (bbl/day), declinePctPerDay (nominal %/day), days (scenario, NOT field history or uncertainty); projectile-motion = speed (m/s), angleDegrees (° 0..90), gravity (m/s² > 0), same starting/landing height without drag; ohms-law = voltage (V), resistance (Ohm > 0), ideal DC resistor; ideal-gas = moles (mol), temperatureK (K > 0), pressurePa (absolute Pa > 0), ideal Z=1 (NOT reservoir PVT). Use these real deterministic calculators for physics, not the finance models. Input keys - saas: users, price (per month), fixedCosts (per month), variableCost (per user per month), churn (% per month, optional), cac (optional); unit-economics: units, price, unitCost, fixedCosts; loan: principal, rate (% per year), years; runway: cash, burn (monthly expenses), revenue (monthly), growth (% per month). Up to 4 scenarios (e.g. Консервативный / Базовый / Агрессивный). Results exclude taxes; do not state different results in the text.",
  table: "table (sortable, searchable, exportable): {\"type\":\"table\",\"columns\":[{\"label\":\"Модель\",\"kind\":\"text|number|percent|currency|date\",\"unit\":\"...\",\"currency\":\"USD\"}],\"rows\":[[\"Name\",12.5]],\"highlight\":{\"column\":1,\"best\":\"max|min\"}}. Up to 12 columns and 1000 rows; every row has one cell per column; numeric columns hold JSON numbers or null for unknown - never guess a value to fill a cell.",
  graph: "graph (interactive architecture / flowchart / decision tree / mind map): {\"type\":\"graph\",\"direction\":\"down|right\",\"nodes\":[{\"id\":\"router\",\"label\":\"Intelligent Router\",\"detail\":\"one-sentence role\",\"kind\":\"input|router|module|process|check|output|data|note\"}],\"edges\":[{\"from\":\"router\",\"to\":\"llm\",\"label\":\"Pass\",\"dashed\":false}]}. 2-40 nodes with short labels, ids of latin letters/digits; Label decision arrows with outcomes; use a dashed edge for a real retry or optional branch. A retry loop back to an earlier node is allowed. It shows a proposed or conceptual design unless verified evidence describes the real system - say which in the subtitle.",
}

/** The instruction added to the system prompt for this request, or "". */
export function visualEngineContract(prompt: string): string {
  const kinds = selectVisualKinds(prompt)
  if (!kinds.length) return ""
  const presets = suggestAnalysisPresets(prompt)
  const domain = classifyAnalysisDomain(prompt)
  const guidance = domain
    ? [
      "ENGINEERING/SCIENCE VISUALS: choose a real chart, table, graph or calculator according to the question; never substitute an unrelated web photo or decorative image for a numerical plot. Never repeat the same dataset as multiple meaningless charts. Show axes and dimensional units; if quantities have incompatible units, split the charts. A graph is a conceptual scheme; do not label it as experimental evidence.",
      "STRICT EVIDENCE: display actual supplied numeric series or numbers computed transparently from explicitly stated input and valid equations. If the parameters, laboratory measurements, boundary conditions or model choice are missing, do not invent plots, reservoir grids, measurements, source records, solver outputs, 3D fields or uncertainty intervals. Instead give the symbolic relationship, input checklist or a clearly marked illustrative diagram when useful.",
      ...(presets.length ? [`Relevant ANALYSIS PRESETS (visual-design specifications, NOT claims of completed engines): ${presets.map((p) => `#${p.id} ${p.name} [${p.kind}; needs: ${p.required}]`).join("; ")}.`] : []),
    ]
    : []
  return [...COMMON, `Suitable for this request: ${kinds.join(", ")}.`, ...guidance, ...(isPendulumSimulationRequest(prompt) ? [PENDULUM_GUIDANCE] : []), ...(isScatterVisualRequest(prompt) ? [SCATTER_GUIDANCE] : []), ...kinds.map((kind) => SCHEMAS[kind])].join("\n")
}

/** The contract for an explicit set of kinds (the analyst asks for KPI cards, a chart and a table). */
export function visualContractFor(kinds: VisualEngineType[], prompt = ""): string {
  if (isPendulumSimulationRequest(prompt) || isScatterVisualRequest(prompt)) return visualEngineContract(prompt)
  const unique = [...new Set(kinds)].filter((kind) => SCHEMAS[kind]).slice(0, 4)
  return unique.length ? [...COMMON, `Suitable for this request: ${unique.join(", ")}.`, ...unique.map((kind) => SCHEMAS[kind])].join("\n") : ""
}

/** Full catalogue, for documentation and tests. */
export const VISUAL_ENGINE_SCHEMAS = SCHEMAS
