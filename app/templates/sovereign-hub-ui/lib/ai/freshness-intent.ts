import { isCasualConversationTurn, isUnderstandingCheck, normalizeColloquial } from "./colloquial"
import { lastOccurrenceRequest, type LastOccurrence } from "./last-occurrence"
import { asksUpcomingEvent } from "../live-intelligence/upcoming-events"
import { asksLatestMatch } from "../live-intelligence/match-evidence"
import { asksLatestRelease } from "../live-intelligence/release-catalog"
import { publicLookupRequest, type PublicLookup } from "./public-lookup"

export type FreshnessCategory = "STATIC" | "CURRENT" | "MIXED" | "LIVE" | "UNCERTAIN"
export type FreshnessMode = "fast" | "deep" | "max"
export type TimeWindow = { from: string; to: string; label: string }
export type FreshnessIntent = {
  category: FreshnessCategory
  needsSearch: boolean
  reason: string
  language: "ru" | "kk" | "en"
  checkedAt: string
  localDate: string
  timeZone: string
  window?: TimeWindow
  historical: boolean
  ttlMs: number
  /** A dated event digest, distinct from the current state of documentation. */
  news?: boolean
  lastOccurrence?: LastOccurrence
  upcoming?: boolean
  publicLookup?: PublicLookup
}

export const NO_WEB = /(?:не\s+(?:ищи|гугли|загугливай)|без\s+(?:(?:веб|интернет)[- ]поиска|поиска|интернета|гугла)|do\s+not\s+(?:search|browse)|don['’]t\s+(?:search|browse)|without\s+(?:web|search|internet|browsing)|интернетсіз|іздеме|іздеудің\s+қажеті\s+жоқ)/iu
const ASK_WEB = /(?:по[ий]щ[иь]|загугл|проверь\s+(?:онлайн|в\s+интернете)|найди\s+(?:в\s+(?:сети|интернете)|источник)|\b(?:browse|search the web|look (?:it )?up|search online)\b|интернеттен\s+(?:ізде|тап))/iu
// Evidence is a second deliverable even when the first one is working code.
const ASK_PRIMARY_DOCS = /(?:сверь\p{L}*|проверь\p{L}*|сверяй|найди\p{L}*|укажи\p{L}*|дай|приложи\p{L}*|добавь\p{L}*|со\s+ссылк\p{L}*|\b(?:verify|cross[- ]?check|cite|include|link\s+to|with\s+(?:a\s+)?link\s+to)\b)[^.!?\n]{0,100}?(?:официальн\p{L}*\s+(?:документаци\p{L}*|источник\p{L}*|справк\p{L}*|руководств\p{L}*)|первичн\p{L}*\s+источник\p{L}*|\b(?:official\s+(?:docs?|documentation|references?|source)|primary\s+sources?)\b)/iu
const CREATIVE = /^(?:(?:пожалуйста|please)\s+)?(?:(?:напиши|сочини|придумай)\s+(?:стих|сказк|рассказ|песн)|(?:write|compose)\s+(?:(?:a|an)\s+)?(?:story|poem|fairy\s+tale|song|lyrics)\b|(?:өлең|ертегі|әңгіме)\s+жаз)/iu
const SELF_CONTAINED = /^(?:(?:пожалуйста|please)\s+)?(?:переведи|перевод|translate\b|аудар|посчитай|вычисли|реши|calculate\b|compute\b|solve\b|есепте|шеш\b|докажи|prove\b)/iu
// «Сделай сайт новостей», «приложение погоды», «3D сцену»: the changing word
// names what to build. It is not a question about the present.
const BUILD = /(?<!\p{L})(?:напиши|создай|сделай|разработай|сверстай|собери|запрограммируй|write|build|create|make|develop|implement|code|жаса|жаз)\p{L}*\s+(?:\S+\s+){0,3}?(?:сайт\p{L}*|лендинг\p{L}*|приложени\p{L}*|игр[уаы]|сцен[уаы]|бот(?:а|ов)?|код|скрипт\p{L}*|компонент\p{L}*|дашборд\p{L}*|калькулятор\p{L}*|страниц[уаы]|интернет[- ]магазин\p{L}*|портфолио|анимаци\p{L}*|web\s?site|web\s?app|site|app|application|game|scene|bot|landing|dashboard|component|page|script|animation|3d|three\.?js|webgl|html|css|react|next\.?js|python|typescript|javascript|node\.?js)(?![\p{L}])/iu
const BUILD_NEEDS_WEB = /(?:актуальн|свеж|последн|новейш|обзор|сравн|найди|current|latest|newest|review|compare|research|соңғы|қазіргі)/iu
const WRITING = /(?:напиши|создай|сделай|объясни|рассчитай|write\b|build\b|create\b|explain\b|implement\b|жаз|түсіндір|жаса)/iu
// Current life/death status is a changing fact, not a timeless biography.
const LIFE_STATUS = /(?<!\p{L})(?:умер(?:ла|ли)?|скончал(?:ся|ась|ись)|погиб(?:ла|ли)?|жив(?:а|ы)?|смерть|кончин\p{L}*|died|passed\s+away|still\s+alive|is\s+(?:dead|alive)|death|қайтыс\s+болды|тірі)(?!\p{L})/iu
const PRIVATE_LIFE = /^(?:(?:нет|но|а)\s+)?(?:я|моя|мой|мои|наш|наша|у\s+меня|my|i|our|менің)(?!\p{L})/iu
const LIVE_WORDS = /(?:последние?\s+24\s+час|за\s+24\s+час|сегодня|вчера|прямо\s+сейчас|в\s+реальном\s+времени|\btoday\b|\byesterday\b|last\s+24\s+hours|right\s+now|бүгін|кеше|соңғы\s+24\s+сағат)/iu
const TIME_WORDS = /(?:последн|новейш|свеж|актуальн|сейчас|на\s+данный\s+момент|на\s+сегодняшний\s+день|на\s+этой\s+неделе|текущ|\blatest\b|\bcurrent\b|\brecent\b|\bnow\b|this\s+(?:week|month|year)|соңғы|қазіргі|қазір|жаңа)/iu
const DEMOGRAPHIC_SUBJECT = /(?:люд(?:ей|и|ям)|человек|населени|жител|рождаемост|\b(?:population|people|inhabitants|birth cohort)\b|адам|халық\s+саны)/iu
const DEMOGRAPHIC_QUANTITY = /(?:сколько|численност|процент|рейтинг|какого\s+года|месте|\b(?:how many|rank|size|percent|percentage)\b|қанша)/iu
// What a company is worth, what it raised and earns changes with every round.
const MONEY_NOW = /(?:оценива\p{L}*ся|(?<!\p{L})оценк[аиуе]\s+(?:компани|стартап|бизнес|фирм|бренд|проект)|капитализац|рыночн\p{L}*\s+стоимост|стоимост\p{L}*\s+(?:компани|стартап|бизнес)|сколько\s+(?:сейчас\s+)?(?:стоит|стоят)\s+(?:компани|стартап|акци)|привлек\p{L}*\s+(?:\$|инвестиц|деньг|раунд|финансир)|раунд\p{L}*\s+(?:финансир|инвестиц|seed|series|сид)|выручк|(?<!\p{L})(?:valuation|valued|market\s+cap|funding|raised|revenue|ipo|series\s+[a-f])(?!\p{L})|бағаланады|капитализация)/iu
/** «Сколько стоит/оценивается компания», funding rounds, revenue. */
export function asksCompanyMoney(prompt: string): boolean {
  return MONEY_NOW.test(normalizeColloquial(String(prompt || "")))
}
const VOLATILE = /(?:новост|погод|курс\s+(?:валют|доллар|евро)|(?<!\p{L})цен[ауы]|стоимост|сколько(?:\s+\p{L}+){0,3}\s+стоит|президент|министр|расписани|спикер|релиз|выпуст|выш[её]л|(?<!\p{L})(?:версии?|версия)|доступност|\b(?:news|weather|price|pricing|exchange rate|president|ceo|schedule|release|version|available|availability)\b|ауа\s+рай\p{L}*|жаңалық|бағасы|бағам|нұсқа|шығарыл|президент|министр)/iu
const AI = /(?:\b(?:AI|LLM|GPT|OpenAI|Anthropic|Claude|Gemini|DeepMind|Meta|Llama|DeepSeek|Alibaba|Qwen|Mistral|xAI|Grok)\b|(?<!\p{L})ИИ[ -]?модел|модел.{0,20}(?<!\p{L})ИИ(?!\p{L})|искусственн.{0,20}интеллект|жасанды\s+интеллект|ЖИ[ -]?модел)/iu
/** A ranked model list is a changing factual claim, even without words like "today". */
const LEADERBOARD = /(?:\b(?:top[\s-]?\d+|rankings?|leaderboards?|benchmarks?|best|strongest)\b|(?:^|[^\p{L}])топ(?:[\s-]?\d+|(?=[^\p{L}]|$))|рейтинг\p{L}*|лидерборд\p{L}*|бенчмарк\p{L}*|лучш\p{L}*\s+\d+|үздік\p{L}*)/iu
const LANGUAGE_MODEL = /(?:языков\p{L}*\s+модел\p{L}*|текстов\p{L}*(?:\s+\p{L}+){0,2}\s+модел\p{L}*|модел\p{L}*.{0,20}(?:языков|ИИ)|(?:large\s+)?language\s+models?|foundation\s+models?|чат-?бот\p{L}*|тілдік\s+модел\p{L}*|үлкен\s+тілдік)/iu

/** An open comparison of the model landscape, rather than one named release. */
export function isGeneralModelComparison(prompt: string): boolean {
  const text = String(prompt || "").trim()
  return text.length <= 300 && /(?:модел\p{L}*\s+(?:ии|аи)|(?:ии|аи)[ -]?модел\p{L}*|нейросет\p{L}*|(?:ai|language|llm)\s+models?)/iu.test(text)
    && /(?:анализ|сравн|лучш|хуже|плох|выбр|подход|compar|best|worst|recommend)/iu.test(text)
    && !/\b(?:GPT|Claude|Gemini|Grok|Qwen|Llama|DeepSeek|Mistral|OpenAI|Anthropic)\b|(?:джипити|гпт|клод|гемини|грок|дипсик|релиз|верси\p{L}*)|\d/iu.test(text)
}
export function isModelLeaderboardRequest(prompt: string): boolean {
  return (LEADERBOARD.test(prompt) || isGeneralModelComparison(prompt)) && (AI.test(prompt) || LANGUAGE_MODEL.test(prompt) || isGeneralModelComparison(prompt))
}

const COMPARISON = /(?:сам.{0,8}(?:мощн|сильн|лучш)|сильнейш|сравни|выбери|рекоменду|\b(?:best|strongest|most powerful|compare|recommend)\b|ең\s+(?:күшті|үздік)|салыстыр)/iu
const HISTORICAL = /(?:в\s+(?:19\d{2}|20\d{2})\s*году|историческ|история|раньше|в\s+конкретный\s+исторический|\bin\s+(?:19\d{2}|20\d{2})\b|historical|history of|тарих|(?:19\d{2}|20\d{2})\s*жылы)/iu
const BASIC = /(?:фотосинтез|photosynthesis|теорем.{0,15}пифагор|pythagor|площадь\s+круга|закон\s+ньютона|newton's laws|арифметик|arithmetic|гравитация|what is a prime number)/iu
const BASIC_SHORT_DEFINITION = /^(?:(?:что такое\s+)?радуга|(?:what is (?:a\s+)?)?rainbow|кемпірқосақ(?:\s+деген не)?|(?:(?:что такое|what is)\s+)?react|react\s+деген\s+не)[?.!\s]*$/iu
// Omit routine research only when the entire subject is a stable concept. Partial
// matches would hide research for e.g. "What is the price of an AI course?".
const LESSON_CONCEPT = /^(?:нейросет(?:ь|и|ей)|(?:искусственный интеллект|искусственного интеллекта|машинное обучение|машинного обучения|нейронная сеть|нейронной сети)|(?:artificial intelligence|machine learning|neural networks?|deep learning)|(?:жасанды интеллект(?:тің)?|нейрондық желі(?:нің)?|машиналық оқыту))$/iu
const LESSON_LEAD = /^(?:объясни|поясни|түсіндір|explain|describe)[,:\s]+/iu
const LESSON_FRAME = /^(?:что такое|что означает|what (?:is|are)|(?:нарисуй|покажи|построй) схему|(?:draw|show) (?:a )?diagram of)\s+/iu
const LESSON_SUFFIX = /\s+(?:деген не|дегеніміз не|сызбасын сал)$/iu
function isStableLesson(text: string) {
  const request = text.replace(/[.?!\s]+$/u, "").trim()
  const subject = request.replace(LESSON_LEAD, "").replace(LESSON_FRAME, "").replace(LESSON_SUFFIX, "")
  return subject !== request && LESSON_CONCEPT.test(subject.replace(/^(?:an?|the)\s+/iu, ""))
}
const EVENT = /(?:спикер|участник|программ|speakers?|participants?|programme?|program|lineup|қатысушылар)/iu
const TECH = /(?:технолог|продукт|компани|technology|technologies|products?|companies|next\.?js|react|python|node\.?js)/iu

/** Event/news discovery differs from asking which documented state is current. */
export function isNewsRequest(prompt: string): boolean {
  if (/(?:событи|произош|\bevents?\b|\bhappened\b|оқиға)/iu.test(prompt)
    && /(?:за\s+последн|за\s+минувш|за\s+сутки|сегодня|вчера|(?:last|past)\s+\d+\s+(?:hours|days)|бүгін|соңғы\s+\d+\s+(?:сағат|күн))/iu.test(prompt)
    && !/(?:по\s+этому\s+событию|about\s+this\s+event)/iu.test(prompt)) return true
  return /(?:новост|дайджест|сводк|\bnews\b|жаңалық|что(?:\s+(?:сейчас|сегодня))?\s+(?:нового|новенького)|what(?:['’]s| is)\s+new|latest\s+(?:updates|announcements))/iu.test(prompt)
}

export const DEFAULT_CHAT_TIME_ZONE = "Asia/Almaty"

/** Validate untrusted client input once before using it for date windows. */
export function chatTimeZone(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z0-9_+/-]{1,80}$/i.test(value)) return DEFAULT_CHAT_TIME_ZONE
  try { return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone }
  catch { return DEFAULT_CHAT_TIME_ZONE }
}

export function localDateAt(now: Date, timeZone = DEFAULT_CHAT_TIME_ZONE): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now)
}

function localMidnight(date: string, timeZone: string): number {
  const nominal = Date.parse(date + "T00:00:00Z")
  // Derive the actual zone offset (including changes/DST) from ICU, not a hardcoded UTC+6.
  let guess = nominal
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(guess))
    const get = (name: string) => Number(parts.find((part) => part.type === name)?.value)
    const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"))
    guess += nominal - wall
  }
  return guess
}

export function temporalWindow(prompt: string, now = new Date(), timeZone = "Asia/Almaty"): TimeWindow | undefined {
  const end = now.getTime()
  const day = 86_400_000
  const date = localDateAt(now, timeZone)
  let from: number, to = end, label: string
  if (/24\s*(?:час|hours|сағат)/iu.test(prompt)) { from = end - day; label = "last-24-hours" }
  else if (/(?:вчера|\byesterday\b|кеше)/iu.test(prompt)) { to = localMidnight(date, timeZone); from = localMidnight(localDateAt(new Date(to - 1), timeZone), timeZone); label = "yesterday" }
  else if (/(?:сегодня|\btoday\b|бүгін)/iu.test(prompt)) { from = localMidnight(date, timeZone); label = "today" }
  // Future periods must not inherit a retrospective publication filter.
  else if (/(?:на\s+следующей\s+неделе|в\s+следующем\s+(?:месяце|году)|\bnext\s+(?:week|month|year)\b|келесі\s+(?:апта|ай|жыл))/iu.test(prompt)) return undefined
  else if (/(?:семь|7|seven)\s*(?:дн|days|күн)|недел|this week|соңғы\s+апта/iu.test(prompt)) { from = end - 7 * day; label = "last-seven-days" }
  else if (/текущ.{0,8}месяц|this month|осы ай/iu.test(prompt)) { from = localMidnight(date.slice(0, 7) + "-01", timeZone); label = "this-month" }
  else if (/текущ.{0,8}год|this year|осы жыл/iu.test(prompt)) { from = localMidnight(date.slice(0, 4) + "-01-01", timeZone); label = "this-year" }
  else if (isNewsRequest(prompt) && !/(?:в|за|in)\s+(?:19|20)\d{2}(?:\s|$)|(?:19|20)\d{2}\s*(?:год|жыл)/iu.test(prompt)) { from = end - 7 * day; label = "last-seven-days" }
  else return undefined
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), label }
}

/** Code is an input to analyse, not a public search query or evidence request. */
function withoutResearchCode(prompt: string) {
  return prompt.replace(/(```|~~~)[\s\S]*?(?:\1|$)/gu, " ")
}

export function classifyFreshness(prompt: string, now = new Date(), requestedZone?: unknown): FreshnessIntent {
  const timeZone = chatTimeZone(requestedZone)
  const text = normalizeColloquial(withoutResearchCode(prompt).normalize("NFKC").replace(/ё/giu, "е").trim())
  const language = /[әіңғүұқөһ]|бүгін|кеше|қандай|соңғы|нұсқа/iu.test(text) ? "kk" : /[а-я]/iu.test(text) ? "ru" : "en"
  const historical = HISTORICAL.test(text) && !TIME_WORDS.test(text) && !LIVE_WORDS.test(text)
  const base = { language, checkedAt: now.toISOString(), localDate: localDateAt(now, timeZone), timeZone, historical } as const
  const result = (category: FreshnessCategory, needsSearch: boolean, reason: string): FreshnessIntent => {
    const window = needsSearch && !historical ? temporalWindow(text, now, timeZone) : undefined
    // "Latest model today" asks what is current as of today, not what was released today.
    const asOf = window?.label === "today" && !isNewsRequest(text) && !/(?:произошл|выш|выпуст|released|announced|launch|опублик|событ|не\s+болды|шығарыл)/iu.test(text)
      && (reason === "demographic-statistic" || /(?:модел|models?|верс|version|price|pricing|цен|курс|exchange\s+rate|погод|weather|ауа\s+рай\p{L}*|президент|president|министр|minister|бағам|нұсқа)/iu.test(text))
    return { ...base, category, needsSearch, reason, news: needsSearch && !historical && isNewsRequest(text), ttlMs: category === "LIVE" || needsSearch && isNewsRequest(text) ? 60_000 : category === "STATIC" ? 1_200_000 : 300_000, ...(window && !asOf ? { window } : {}) }
  }
  if (!text) return result("STATIC", false, "empty")
  if (NO_WEB.test(text)) return result("UNCERTAIN", false, "user-opt-out")
  if (isCasualConversationTurn(prompt)) return result("STATIC", false, "conversation-reaction")
  if (isUnderstandingCheck(text)) return result("STATIC", false, "conversation-check")
  const lastOccurrence = lastOccurrenceRequest(text)
  if (lastOccurrence) return { ...base, category: "CURRENT", needsSearch: true, reason: "last-completed-occurrence", ttlMs: 300_000, lastOccurrence }
  if (asksUpcomingEvent(text)) return { ...base, category: "CURRENT", needsSearch: true, reason: "upcoming-event", ttlMs: 300_000, upcoming: true }
  const publicLookup = !historical && publicLookupRequest(text)
  if ((!publicLookup || BASIC.test(text) || BASIC_SHORT_DEFINITION.test(publicLookup.term)) && ASK_WEB.test(text)) return result(historical ? "STATIC" : LIVE_WORDS.test(text) ? "LIVE" : "UNCERTAIN", true, "explicit-search")
  if (ASK_PRIMARY_DOCS.test(text)) return result(historical ? "STATIC" : "MIXED", true, "explicit-primary-evidence")
  if (/^(?:переведи|перевод|translate\b|аудар)/iu.test(text)) return result("STATIC", false, "translation")
  if (CREATIVE.test(text) && !/(?:новост|источник|research|sources|news|жаңалық)/iu.test(text)) return result("STATIC", false, "creative")
  if (SELF_CONTAINED.test(text) && !VOLATILE.test(text) && !/(?:актуальн|current|latest|соңғы|қазіргі)/iu.test(text)) return result("STATIC", false, "self-contained")
  if (historical) return result("STATIC", false, "historical")
  if (BUILD.test(text) && !BUILD_NEEDS_WEB.test(text)) return result("STATIC", false, "build-task")
  if ((TIME_WORDS.test(text) || LIVE_WORDS.test(text)) && DEMOGRAPHIC_SUBJECT.test(text) && DEMOGRAPHIC_QUANTITY.test(text) && !isNewsRequest(text)) return result("CURRENT", true, "demographic-statistic")
  if (asksLatestMatch(text)) return result("CURRENT", true, "latest-match")
  if (LIFE_STATUS.test(text) && !PRIVATE_LIFE.test(text) && !/^(?:что такое|что означает|почему люди|what is|what does|why do people)/iu.test(text)) return result("CURRENT", true, "life-status")
  const changing = asksLatestRelease(text) || isNewsRequest(text) || isModelLeaderboardRequest(text) || VOLATILE.test(text) || MONEY_NOW.test(text) || AI.test(text) && (COMPARISON.test(text) || TIME_WORDS.test(text) || /(?:модел|models?|GPT[ -]?\d|Claude[ -]?\d|Gemini[ -]?\d|Grok[ -]?\d)/iu.test(text))
    || TECH.test(text) && /(?:(?<!\p{L})нов[а-я]*|latest|current|recent|new|жаңа|соңғы)/iu.test(text)
    || EVENT.test(text) && /(?:форум|конференц|мероприяти|выставк|conference|summit|forum|event|expo)/iu.test(text)
  const factualTime = (TIME_WORDS.test(text) || LIVE_WORDS.test(text)) && /(?:кто|како|каки|что.{0,20}(?:произошло|нового)|когда|what|which|who|when|қандай|не\s+болды)/iu.test(text)
  if (changing || factualTime) return result(LIVE_WORDS.test(text) ? "LIVE" : WRITING.test(text) ? "MIXED" : "CURRENT", true, "changing-fact")
  if (BASIC_SHORT_DEFINITION.test(text) || isStableLesson(text)) return result("STATIC", false, "stable-task")
  // Generic named lookups must not replace news or other time-sensitive evidence rules.
  if (publicLookup && (publicLookup.kind === "person" || !BASIC.test(text))) {
    const framing = text.replace(publicLookup.term, "")
    const lookupLanguage = /[әіңғүұқөһ]/iu.test(framing) ? "kk" : /[а-я]/iu.test(framing) ? "ru" : /[a-z]/iu.test(framing) ? "en" : language
    return { ...base, language: lookupLanguage, category: "CURRENT", needsSearch: true, reason: "public-lookup", ttlMs: 0, publicLookup }
  }
  if (BASIC.test(text) || /(?:код|code|python|typescript|javascript|html|css)/iu.test(text) && WRITING.test(text)) return result("STATIC", false, "stable-task")
  if (/^(?:привет|салам|сәлем|hi|hello|спасибо|thanks|как дела|мне грустно|сегодня я устал)[.!?\s]*$/iu.test(text)) return result("STATIC", false, "conversation")
  return result("UNCERTAIN", false, "no-changing-fact-detected")
}

export function freshnessMode(value: unknown): FreshnessMode {
  return /^(?:max|ultra)$/iu.test(String(value)) ? "max" : /^(?:deep|глубоко)$/iu.test(String(value)) ? "deep" : "fast"
}

/** A safety-sensitive question can require evidence without a time keyword. */
export function requireEvidence(intent: FreshnessIntent, required: boolean): FreshnessIntent {
  return required && !intent.needsSearch && intent.category === "UNCERTAIN" && intent.reason !== "user-opt-out"
    ? { ...intent, needsSearch: true, reason: "verification-required" }
    : intent
}

/** Public search queries must not contain account data, credentials or private attachments. */
export function publicSearchText(prompt: string): string {
  prompt = withoutResearchCode(prompt)
  if (/(?:моя\s+зарплата|мои\s+доходы|мой\s+(?:паспорт|ИИН)|банковск.{0,15}(?:счет|счёт)|my\s+(?:salary|income|account)|жеке\s+дерек)/iu.test(prompt)) {
    return /налог|tax|салық/iu.test(prompt) ? "Казахстан налоговый кодекс актуальные ставки официальный источник" : ""
  }
  if (/(?:\b(?:api[_ -]?key|password|secret|token|authorization|bearer|sk-[\w-]+)\b|пароль|секрет|ключ\s*[:=]|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|(?:\+?\d[\s()-]*){10,}|BEGIN .{0,20}PRIVATE KEY)/iu.test(prompt)) {
    if (/(?:next\.?js|react|python|node\.?js)/iu.test(prompt) && /(?:верс|version|latest|нұсқа)/iu.test(prompt)) return `${prompt.match(/next\.?js|react|python|node\.?js/iu)?.[0]} latest stable version official`
    if (/курс\s+(?:доллар|евро)|exchange rate|бағам/iu.test(prompt)) return "USD KZT EUR exchange rate official"
    return ""
  }
  // eslint-disable-next-line no-control-regex -- Public queries must remove control bytes.
  return prompt.replace(/\[(?:system|assistant|developer|internal)[^\]]*\][\s\S]*$/iu, "").replace(/[\u0000-\u001f<>]/gu, " ").replace(/https?:\/\/\S+/giu, (link) => {
    try { const url = new URL(link); return url.origin + url.pathname } catch { return "" }
  }).replace(/\s+/gu, " ").trim().slice(0, 400)
}

