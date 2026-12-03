import { latinBrandName, normalizeColloquial } from "./colloquial"
import { routePetroleum } from "../work/petroleum/router"
import { isExplicitImageEditRequest, isExplicitImageGenerationRequest, isReferenceImageRequest, isReferencePhotoFollowUp, normalizeReferenceLookup } from "./image-intent"
import { isContextDependent } from "./conversation-focus"
import { APPLE_IPHONE_PHOTOS, namedIPhoneSubjects, normalizeIPhoneSubject } from "../media/official-product-photos"
import { canonicalPortraitTopic } from "../media/verified-portraits"
import { resolveDomainPlan } from "./domain-intelligence"
import { resolveVisualContext, type VisualContext } from "./visual-context"
import { asksAssistantModel, withoutChatGreeting } from "./question-shape"
import { actionableRequest } from "./artifact-intent"
import { isScreenshotNavigation } from "./screenshot-tutorial"
import { ordinaryConversationVisualVeto } from "../generative-ui/presentation-policy"

export type ReferenceVisualPlan = {
  topic: string
  queries: string[]
  explicit: boolean
  layout: "landscape" | "portrait"
  kind?: "reference" | "tutorial"
  /** Screenshot matches must include a specific UI feature AND app/device. */
  visualTerms?: string[]
  visualDevice?: string[]
  subjects?: string[]
  entity?: boolean
  /** People require a canonical article portrait, never namesake results. */
  person?: boolean
  /** Company/tool identities request logos, not article photos of offices. */
  logo?: boolean
  /** A short line under the photo in a comparison lineup. */
  caption?: string
  /** Original task constraints survive per-heading/per-subject lookups. */
  context?: VisualContext
}

const NO_VISUAL = /(?:без\s+(?:фото|картинок|изображений)|не\s+(?:показывай|добавляй|нужны)\s+(?:фото|картинки|изображения)|только\s+текст|no\s+(?:photos?|images?|pictures?)|text\s+only|суретсіз)/iu


/** A missing user screenshot cannot be replaced by a similar public UI. */
const PROVIDED_SCREENSHOT = /(?:\b(?:this|my|the\s+attached|the\s+uploaded)\s+(?:screen\s*shot|screen\s+capture)\b|(?<!\p{L})(?:эт\p{L}*|мо[её]\p{L}*|мо[йя]|сво[её]\p{L}*|прикрепл[её]н\p{L}*|загруженн\p{L}*|осы|мына)\s+(?:скрин(?:шот)?\p{L}*|снимк\p{L}*\s+экрана))(?!\p{L})/iu

// "Click here" refers to the user's current screen, even if an upload was
// unavailable. A public tutorial for the same app cannot answer that question.
function usesCurrentScreen(question: string) {
  const text = actionableRequest(question)
  return PROVIDED_SCREENSHOT.test(text) || (isScreenshotNavigation(text) &&
    /(?<!\p{L})(?:здесь|тут|на\s+этом\s+экране|на\s+мо[её]м\s+экране|here|(?:on\s+)?(?:this|my)\s+screen|(?:осы|мына|менің)\s+экран\p{L}*)(?!\p{L})/iu.test(text))
}

/** Screenshots must match both the product and requested interface feature. */
const TUTORIAL_START = /^(?:(?:как|где|куда|инструкция|пошагово|настрой|включи|отключи|how|where|enable|disable|set\s+up|turn\s+on|turn\s+off|қалай)(?![\p{L}\p{N}_])|помоги\s+(?:мне\s+)?(?:включить|отключить|настроить))/iu
const DEVICES = [
  { match: /(?:nvidia|geforce|нвидиа|нвидия)/iu, label: "NVIDIA", query: "NVIDIA", terms: ["nvidia", "geforce"] },
  { match: /chatgpt/iu, label: "ChatGPT", query: "ChatGPT", terms: ["chatgpt", "openai"] },
  { match: /gemini/iu, label: "Gemini", query: "Google Gemini", terms: ["gemini"] },
  { match: /claude/iu, label: "Claude", query: "Claude", terms: ["claude", "anthropic"] },
  { match: /(?:steam|стим)/iu, label: "Steam", query: "Steam", terms: ["steam"] },
  { match: /(?:iphone|айфон|айфоне|ios|ipad|айпад)/iu, label: "iPhone", query: "iPhone iOS", terms: ["iphone", "ios", "ipad"] },
  { match: /(?:android|андроид|samsung|самсунг)/iu, label: "Android", query: "Android", terms: ["android", "samsung"] },
  { match: /(?:windows|виндовс|винда)/iu, label: "Windows", query: "Windows", terms: ["windows"] },
  { match: /(?:macos|macbook|макбук)/iu, label: "Mac", query: "macOS", terms: ["macos", "mac os", "macbook"] },
  { match: /(?:telegram|телеграм)/iu, label: "Telegram", query: "Telegram", terms: ["telegram"] },
  { match: /(?:whatsapp|ватсап|уатсап)/iu, label: "WhatsApp", query: "WhatsApp", terms: ["whatsapp"] },
  { match: /(?:instagram|инстаграм)/iu, label: "Instagram", query: "Instagram", terms: ["instagram"] },
  { match: /(?:tiktok|тик.?ток)/iu, label: "TikTok", query: "TikTok", terms: ["tiktok", "tik tok"] },
  { match: /(?:youtube|ютуб)/iu, label: "YouTube", query: "YouTube", terms: ["youtube"] },
  { match: /github/iu, label: "GitHub", query: "GitHub", terms: ["github"] },
  { match: /(?:render|рендер)/iu, label: "Render", query: "Render dashboard", terms: ["render"] },
  { match: /(?:google|гугл|gmail)/iu, label: "Google", query: "Google", terms: ["google", "gmail"] },
]
const INTERFACE_TOPICS = [
  { match: /(?:зарегистр|регистрац|созда[\p{L}]*\s+(?:аккаунт|уч[её]тн)|войти|вход|sign[ -]?up|sign[ -]?in|register|registration|login)/iu, label: "Регистрация и вход", query: "account registration sign up", alternate: "account login sign in", terms: ["registration", "register", "sign up", "signup", "sign in", "login", "account", "регистрац", "вход"] },
  { match: /(?:вибрац|вибрир|тактильн|vibrat|haptic)/iu, label: "Настройки вибрации", query: "Sounds Haptics vibration", alternate: "ringtone haptics", terms: ["vibrat", "haptic", "тактил", "вибрац"] },
  { match: /(?:уведомлен|оповещен|notification|хабарландыру)/iu, label: "Уведомления", query: "notification settings", alternate: "notifications screen", terms: ["notification", "уведомлен"] },
  { match: /(?:wi.?fi|вай.?фай|интернет|wifi)/iu, label: "Wi-Fi", query: "Wi-Fi settings", alternate: "wireless network settings", terms: ["wi-fi", "wifi", "wireless"] },
  { match: /(?:bluetooth|блютуз)/iu, label: "Bluetooth", query: "Bluetooth settings", alternate: "Bluetooth screen", terms: ["bluetooth"] },
  { match: /(?:темн[а-я]*\s+тем|dark\s+mode|night\s+mode)/iu, label: "Тёмная тема", query: "dark mode settings", alternate: "appearance theme settings", terms: ["dark mode", "appearance", "theme"] },
  { match: /(?:приватност|конфиденциальност|privacy|құпиялылық)/iu, label: "Приватность", query: "privacy settings", alternate: "privacy screen", terms: ["privacy", "приватност"] },
  { match: /(?:запис[а-я]*\s+экран|screen\s+record)/iu, label: "Запись экрана", query: "screen recording settings", alternate: "screen record control", terms: ["screen record", "recording"] },
  { match: /(?:рингтон|мелоди[а-я]*\s+звон|ringtone)/iu, label: "Рингтон", query: "ringtone settings", alternate: "ringtone selection", terms: ["ringtone", "ring tone", "рингтон"] },
  { match: /(?:батаре|аккумулятор|battery)/iu, label: "Батарея", query: "battery settings", alternate: "battery screen", terms: ["battery", "батаре"] },
]
function planTutorialVisuals(text: string): ReferenceVisualPlan | null {
  if (!TUTORIAL_START.test(text)) return null
  const device = DEVICES.find((entry) => entry.match.test(text))
  const feature = INTERFACE_TOPICS.find((entry) => entry.match.test(text))
  if (!device) return null
  if (!feature) {
    const subject = referenceTopic(text).replace(/^(?:как|где|куда|how\s+to|how|where|қалай)\s+/iu, "").slice(0, 90)
    const terms = subject.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 4 && !device.terms.includes(word)).slice(0, 4)
    if (!terms.length) return null
    return { topic: subject, queries: [device.query + " " + subject + " screenshot", device.query + " " + subject], explicit: false, layout: "portrait", kind: "tutorial", visualDevice: device.terms, visualTerms: terms }
  }
  return {
    topic: feature.label + " · " + device.label,
    queries: [device.query + " " + feature.query + " settings screenshot", device.query + " " + feature.alternate + " screenshot"],
    explicit: false, layout: "portrait", kind: "tutorial",
    visualTerms: feature.terms, visualDevice: device.terms,
  }
}

const SCIENCE_TOPICS = [
  { match: /(?:солнечн[а-я]*\s+систем|solar\s+system|күн\s+жүйесі)/iu, label: "Солнечная система", query: "solar system diagram" },
  { match: /(?:строени[а-я]*\s+клетк|жасуша(?:ның)?\s+құрылысы|cell\s+structure)/iu, label: "Строение клетки", query: "cell anatomy diagram" },
  { match: /(?:строени[а-я]*\s+сердц|heart\s+anatomy)/iu, label: "Строение сердца", query: "heart diagram" },
  { match: /(?:днк|dna\s+structure|структур[а-я]*\s+dna)/iu, label: "Строение ДНК", query: "DNA double helix diagram" },
  { match: /(?:круговорот[а-я]*\s+вод|water\s+cycle)/iu, label: "Круговорот воды", query: "water cycle diagram" },
  { match: /(?:фотосинтез|photosynthesis)/iu, label: "Фотосинтез", query: "photosynthesis diagram" },
]
function planEducationalVisuals(text: string): ReferenceVisualPlan | null {
  if (!/^(?:объясни(?:те)?|расскажи(?:те)?|что\s+такое|как\s+устроен[ао]?|explain|what\s+is|tell\s+me\s+about|түсіндір)/iu.test(text)) return null
  const subject = SCIENCE_TOPICS.find((entry) => entry.match.test(text))
  return subject ? { topic: subject.label, queries: [subject.query, subject.label], explicit: false, layout: "landscape", kind: "reference" } : null
}

/** Strip instructions; catalogues must receive a subject rather than the answer. */
export function referenceTopic(input: string): string {
  return normalizeReferenceLookup(input).split(/[.!?\n]/u, 1)[0]
    .replace(/\p{Cc}/gu, " ")
    .replace(/^\s*(?:покажи(?:те)?|найди(?:те)?|подбери(?:те)?|дай|скинь|show(?:\s+me)?|find(?:\s+me)?|көрсет(?:ші|іңіз)?)(?:\s+мне)?\s*/iu, "")
    .replace(/^\s*(?:(?:три|несколько|\d+)\s+)?(?:фото(?:графи[\p{L}]*)?|фотк[\p{L}]*|картинк[\p{L}]*|изображени[\p{L}]*|визуальн[\p{L}]*\s+референс[\p{L}]*|референс[\p{L}]*|images?|photos?|pictures?)\s*/iu, "")
    .replace(/^\s*(?:расскажи(?:те)?(?:\s+мне)?(?:\s+(?:о|об|про))?|tell\s+me\s+about|как\s+выглядит|what\s+does)\s*/iu, "")
    .replace(/^\s*(?:объясни(?:те)?|опиши(?:те)?|что\s+такое|какие|какой|какая|какое|что|кто\s+(?:такой|такая|такое)|кто|explain|describe|what\s+(?:is|are)|who\s+is|түсіндір|қандай)\s*/iu, "")
    .replace(/^\s*(?:(?:все|всех|весь|all|every)\s+)?(?:модели?|поколения|models?|generations?)\s+/iu, "")
    .replace(/^\s*(?:пр[еи]з[еи]дент|президент|president)\s+/iu, "")
    .replace(/^\s*(?:как|где|куда|how\s+to|where\s+to|қалай)\s+(?:(?:мне|можно|нужно|лучше|do\s+i|can\s+i)\s+)?(?:(?:зайти|войти|попасть|сходить|поехать|сделать|готовить|приготовить|собрать|настроить|выбрать|добраться|посетить|enter|visit|make|cook|build|choose|get\s+to)\s+)?(?:на\s+|в\s+|to\s+|the\s+)?/iu, "")
    .replace(/^\s*(?:приложение|приложении|app|application)\s+/iu, "")
    .replace(/^\s*(?:of|про|о|об)\s+/iu, "")
    .replace(/\s+(?:look\s+like|с\s+(?:визуальн[\p{L}]*\s+)?референс[\p{L}]*|с\s+(?:картинк[\p{L}]*|фото(?:графи[\p{L}]*)?)|with\s+(?:images|photos|pictures))\s*$/giu, "")
    // «сейчас сколько оценивается хиггсфиелд ии» → «хиггсфиелд ии»: the question
    // around a subject is not something to photograph.
    .replace(QUESTION_FRAME, " ")
    .replace(/["«»]/g, "").replace(/\s+/g, " ").trim().slice(0, 110)
}

const QUESTION_FRAME = /(?<!\p{L})(?:сейчас|сегодня|щас|га|же|ли|вообще|сколько|оценива\p{L}*|оценк[аиуе]|стоит|стоят|стоимост\p{L}*|капитализац\p{L}*|чем|занима\p{L}*|находится|расположен\p{L}*|где|когда|какая|какой|какое|какие|каков\p{L}*|кто|что|это|такое|такой|такая|компани\p{L}*|стартап\p{L}*)(?!\p{L})/giu

/** «хиггсфиелд ии» is Higgsfield AI typed in Cyrillic: a brand is found by its Latin name. */
export function latinBrandTopic(topic: string): string | null {
  return latinBrandName(topic)
}
/** Common RU/KZ subjects are translated without another paid model call. */
export function referenceSearchTopic(topic: string): string {
  return normalizeIPhoneSubject(canonicalPortraitTopic(topic))
    .replace(/(?:нурсултан[\p{L}]*\s+(?:[\p{L}]+\s+){0,2})?назарбаев[\p{L}]*/giu, "Nursultan Nazarbayev")
    .replace(/больш[\p{L}]*\s+алматинск[\p{L}]*\s+озер[\p{L}]*/giu, "Big Almaty Lake")
    .replace(/заилийск[\p{L}]*\s+алатау/giu, "Trans-Ili Alatau")
    .replace(/медеу/giu, "Medeu").replace(/шымбулак|чимбулак/giu, "Shymbulak")
    .replace(/алмат[\p{L}]*/giu, "Almaty").replace(/астан[\p{L}]*/giu, "Astana")
    .replace(/казахстан[\p{L}]*|қазақстан[\p{L}]*/giu, "Kazakhstan")
    .replace(/тянь[\s-]*шань/giu, "Tian Shan").replace(/хан[\s-]*тенгри/giu, "Khan Tengri")
    .replace(/джунгарск[\p{L}]*\s+алатау/giu, "Dzungarian Alatau").replace(/алтай/giu, "Altai")
    .replace(/архитектур[\p{L}]*/giu, "architecture")
    .replace(/(?<![\p{L}])гор(?:ы|а|ные|ный|ных|ами|ах)?(?![\p{L}])/giu, "mountains")
    .replace(/(?<![\p{L}])тау(?:лары|ларын|лар|дың)?(?![\p{L}])/giu, "mountains")
    .replace(/достопримечательност[\p{L}]*/giu, "landmarks")
    .replace(/оз[её]р[\p{L}]*/giu, "lake").replace(/каньон[\p{L}]*/giu, "canyon")
    .replace(/чарынск[\p{L}]*|чарын/giu, "Charyn")
    .replace(/\s+/g, " ").trim()
}

const TEXT_TASK = /^(?:напиши|пиши|продолжай|перепиши|исправь|улучши|переведи|сократи|сочини|реши|вычисли|посчитай|write|rewrite|translate|calculate|solve|аудар|есепте)(?![\p{L}\p{N}_])/iu
/** Direct format-only answers do not name a subject to photograph. */
const FORMAT_ONLY_ANSWER = /^(?:ответь(?:те)?|скажи(?:те)?|reply|respond|answer|say)\s+(?:(?:мне|please)\s+)?(?:только|одним\s+словом|одной\s+фразой|one\s+word|in\s+one\s+word|only|just)(?![\p{L}\p{N}_])/iu
const NON_VISUAL = /^(?:привет|салам|сәлем|спасибо|рахмет|ок|окей|okay|ok|hi|hello|(?:ты|вы)\s+кто|кто\s+(?:ты|вы)|да|нет|yes|no|как\s+(?:дела|ты|сам|поживаешь)|қалайсың|how\s+are\s+you|what['’]s\s+up|как\s+жизнь|понятно|ясно|хорошо|отлично|круто|класс|супер)[!?\s.)]*$/iu
const HELP_REQUEST = /^(?:(?:привет|здравствуйте|пожалуйста|ну|слушай|hi|hello|please)[\s,.!?]+)*(?:(?:(?:ты|вы)\s+)?(?:можешь|можете)\s+(?:мне\s+)?помочь|помоги(?:те)?|(?:мне|нам)\s+(?:нужна\s+помощь|что\s+делать)|мне\s+(?:плохо|грустно|тяжело)|не\s+знаю[\s,]+что\s+делать|что\s+мне\s+делать|(?:can|could)\s+you\s+help(?:\s+me)?|help\s+me|i\s+need\s+(?:your\s+)?help|көмектес\p{L}*|маған\s+көмек)(?![\p{L}\p{N}_])/iu
const CAPABILITIES_QUESTION = /^(?:что (?:ты |вы )?(?:умеешь|умеете|можешь|можете)(?: делать)?|чем (?:ты |вы )?(?:можешь|можете) помочь|what can you do|how can you help(?: me)?|сен не істей аласың)[.!?\s]*$/iu

// "Show a revenue calculator" asks for a working widget, not a picture.
const ASKS_FOR_CALCULATOR = /^(?:покажи(?:те)?|дай(?:те)?|show|give)(?:\s+[\p{L}-]{1,32}){0,5}\s+(?:калькулятор\p{L}*|calculator)(?!\p{L})|(?<!\p{L})калькулятор(?:ды|ын)?\s+көрсет(?:іңіз)?(?!\p{L})/iu

export function suppressesConversationPhotos(question: string): boolean {
  const text = withoutChatGreeting(question).replace(/\s+/gu, " ")
  if ((question.trim() && !text) || asksAssistantModel(text) || NON_VISUAL.test(text) || CAPABILITIES_QUESTION.test(text) || ordinaryConversationVisualVeto(question)) return true
  if (ASKS_FOR_CALCULATOR.test(text) && !isReferenceImageRequest(text)) return true
  return HELP_REQUEST.test(text) && !isReferenceImageRequest(text) && !planTutorialVisuals(text)
}
const STRUCTURED_TASK = /(?:чек[ -]?лист|checklist|таблиц|spreadsheet|\btable\b|дв[еу]\s+колонк|two\s+columns|\b(?:python|javascript|typescript|sql)\b|\bкод\b|\bcode\b)/iu

// «Оцени фото», «сделай баннер», «придумай слоган»: an order is carried out, it
// names no subject to look up, and its own words are not a search query.
const ORDER_NOT_LOOKUP = /^(?:(?:ну|да|давай|так|же|блин|пожалуйста)[\s,!.]+)*(?:оцени|сгенерируй|генерируй|сделай|делай|создай|нарисуй|придумай|составь|подготовь|оформи|собери|evaluate|rate|generate|make|create|draw|design)(?:те)?(?![\p{L}\p{N}_])/iu

/** A model may name concrete objects in comparisons, but must respect text-only requests. */
export function allowsAnswerPhotoHints(question: string, hasAttachment = false, previousQuestion = ""): boolean {
  if (routePetroleum(question).engine === "petroleum") return false
  const text = question.trim()
  if (suppressesConversationPhotos(text) || usesCurrentScreen(text) || ORDER_NOT_LOOKUP.test(text) || FORMAT_ONLY_ANSWER.test(text)) return false
  const domain = resolveDomainPlan({ prompt: question, messages: previousQuestion ? [{ role: "user", content: previousQuestion }, { role: "assistant", content: "" }] : [] })
  if (domain.context.followUp && domain.visuals.mode === "off") return false
  if (domain.delivery !== "text" || domain.presentation.tables === "off" || ["translate", "summarize", "modify", "calculate", "converse"].includes(domain.goal)) return false
  if (domain.domains.includes("science") && !domain.visuals.roles.includes("photo") && !isReferenceImageRequest(question)) return false
  return Boolean(text && text.length <= 80_000 && !hasAttachment && !NO_VISUAL.test(text) && !NON_VISUAL.test(text)
    && !TEXT_TASK.test(text) && !/^\//u.test(text) && !isExplicitImageGenerationRequest(text)
    && !isExplicitImageEditRequest(text, false) && !planTutorialVisuals(text)
    && !/(?:\b(?:python|javascript|typescript|sql|code)\b|(?<!\p{L})код(?!\p{L})|чек[ -]?лист|checklist)/iu.test(text))
}

/** A short conversational prompt can still name an actual person, not a photo keyword.
 * Keep this conservative: never turn "знаешь код?" into a portrait search. */
function conversationalPersonSubject(input: string): string | null {
  const text = input.trim().replace(/[?!.]+$/u, "").trim()
  const name = String.raw`[\p{Lu}][\p{L}'’-]+(?:\s+[\p{Lu}][\p{L}'’-]+){0,3}`
  const before = new RegExp(String.raw`^(?:(?:[Тт]ы\s+)?[Зз]наеш[ь]?|[Dd]o\s+you\s+know)\s+(?:[Пп]ро\s+)?(${name})$`, "u")
  const after = new RegExp(String.raw`^(${name})\s+(?:[Зз]наеш[ь]?|[Dd]o\s+you\s+know)$`, "u")
  return before.exec(text)?.[1] || after.exec(text)?.[1] || null
}

/**
 * Recover the subject from ordinary factual questions without requiring a
 * "show photos" instruction. Use a concrete entity query rather than sending
 * "Where do penguins live?" to an image catalogue. Model-written photo hints
 * remain the fallback for sentences whose subject cannot be safely isolated.
 */
function contextualVisualSubject(input: string): { topic: string; person: boolean } | null {
  const text = input.trim().replace(/[?!.]+$/u, "").trim()
  const patterns: Array<{ pattern: RegExp; person?: boolean }> = [
    { pattern: /^(?:сколько\s+лет\s+(?:у\s+)?|how\s+old\s+is\s+)(.+)$/iu, person: true },
    { pattern: /^(?:когда|где)\s+родил(?:ся|ась|ись)\s+(.+)$/iu, person: true },
    { pattern: /^when\s+was\s+(.+?)\s+born$/iu, person: true },
    { pattern: /^где\s+(?:жив[её]т|живут|обитают|расположен[аоы]?)\s+(.+)$/iu },
    { pattern: /^where\s+do(?:es)?\s+(.+?)\s+live$/iu },
    { pattern: /^(?:что\s+(?:ест|едят)|чем\s+пита(?:ется|ются))\s+(.+)$/iu },
    { pattern: /^what\s+do(?:es)?\s+(.+?)\s+eat$/iu },
    { pattern: /^что\s+(?:ты\s+)?знаешь\s+(?:про|о|об)\s+(.+)$/iu },
    { pattern: /^what\s+do\s+you\s+know\s+about\s+(.+)$/iu },
  ]
  for (const { pattern, person } of patterns) {
    const topic = pattern.exec(text)?.[1]?.trim()
    if (!topic || topic.length < 3 || topic.length > 110) continue
    // "How old is the Earth?" is not a person. Names have multiple capitalized parts.
    const properName = /^[\p{Lu}][\p{L}'’-]+(?:\s+[\p{Lu}][\p{L}'’-]+){1,3}$/u.test(topic)
    return { topic, person: Boolean(person && properName) }
  }
  return null
}

/**
 * A photo nobody asked for is shown only for a concrete subject: a person, a
 * place, a dish, a product, a landmark. Questions that ask why or how, advice,
 * sums, weather, jokes and greetings name nothing to photograph; searching
 * their words («будет 15% от 2400», «помоги с домашкой», «погода завтра»)
 * returned unrelated pictures.
 */
const IMPLICIT_NOT_PHOTO = /\d|%|^[^\p{L}]|[,:;]|(?<!\p{L})(?:почему|зачем|why|анекдот\p{L}*|шутк\p{L}*|юмор|совет\p{L}*|помо[гщ]\p{L}*|домашк\p{L}*|погод\p{L}*|курс\p{L}*|новост\p{L}*|болит|бол[ьи]\p{L}*|деньг\p{L}*|заработ\p{L}*|лучше|хуже|разниц\p{L}*|отличи\p{L}*|vs|или|простыми\s+словами|подробно|кратко|работает|работают|устроен\p{L}*|значит|смысл|правильно|нужно|можно|сделать|делать|идеи|идей|план\p{L}*|список|способ\p{L}*|причин\p{L}*|пример\p{L}*)(?!\p{L})/iu

export function concreteImplicitPhotoTopic(topic: string): boolean {
  const text = topic.trim()
  return /\p{L}{3,}/u.test(text) && text.split(/\s+/u).length <= 4 && !IMPLICIT_NOT_PHOTO.test(text) && !isAbstractPhotoSubject(text)
    // «похудеть», «выспаться»: an action, not a thing.
    && !/^\p{L}+(?:ть|ться|чь|тись)$/iu.test(text)
}

/** Lists of things one can see: places, dishes, models, breeds. Their items get their own photos. */
const LISTS_PHOTOGRAPHABLE = /(?<!\p{L})(?:посмотреть|сходить|посетить|достопримечательност\p{L}*|мест[аоу]?|landmarks?|places|sights|блюд\p{L}*|кухн\p{L}*|пород\p{L}*|модел\p{L}*|марк[иа]|машин\p{L}*|автомобил\p{L}*|ноутбук\p{L}*|смартфон\p{L}*|телефон\p{L}*|город\p{L}*|стран\p{L}*|оз[её]р\p{L}*|гор[аыуе]?|горах|горн\p{L}*|тау\p{L}*|пляж\p{L}*|отел\p{L}*|музе\p{L}*|архитектур\p{L}*|животн\p{L}*|птиц\p{L}*|цвет[ыо]в|dishes|cars?|laptops?|phones?|models|cities|countries|lakes|mountains|beaches|hotels|museums|animals|birds)(?!\p{L})/iu

/** Evaluate every explanatory answer; never require the user to ask for photos. */
export function planReferenceVisuals(question: string, previousQuestion = "", hasAttachment = false, previousAnswer = ""): ReferenceVisualPlan | null {
  // «а щя скоко оценивается хиггсфиелд» names its subject like any other question.
  const original = withoutChatGreeting(String(question || ""))
  // Colloquial normalization may change imperative phrasing. Match the user's
  // original format-only instruction before planning any reference photo.
  if (suppressesConversationPhotos(original) || FORMAT_ONLY_ANSWER.test(original) || usesCurrentScreen(original)) return null
  const raw = normalizeColloquial(original) || original
  if (!raw || raw.length > 80_000 || hasAttachment || NO_VISUAL.test(raw)) return null
  const domain = resolveDomainPlan({ prompt: raw, messages: previousQuestion ? [{ role: "user", content: previousQuestion }, { role: "assistant", content: previousAnswer }] : [] })
  if (domain.delivery !== "text" || domain.presentation.tables === "off" || ["translate", "summarize", "modify", "calculate", "converse"].includes(domain.goal)
    || domain.context.followUp && domain.visuals.mode === "off" && NO_VISUAL.test(domain.context.anchor)) return null
  const context = resolveVisualContext(domain.context.subject)
  // Long briefs often include reference data after the actual question.
  // Never feed thousands of pasted characters into a photo lookup query.
  // Colloquial normalization can join lines, so the first line is taken from the original.
  const firstLine = original.split(/\r?\n/u, 1)[0]
  const text = raw.length > 2500
    ? (normalizeColloquial(firstLine) || firstLine).slice(0, 220).split(/(?<=[.!?])\s+/u, 1)[0].trim()
    : raw
  if (!text) return null
  if (/^\//u.test(text) || isExplicitImageGenerationRequest(text) || NON_VISUAL.test(text) || TEXT_TASK.test(text) || FORMAT_ONLY_ANSWER.test(text) || ORDER_NOT_LOOKUP.test(text)) return null
  if (STRUCTURED_TASK.test(text) && !/(?:фото(?:граф|к)?|картинк|изображени|\bphotos?\b|\bimages?\b|\bpictures?\b|сурет)/iu.test(text)) return null
  const tutorial = planTutorialVisuals(text)
  if (tutorial) return tutorial
  if (/^(?:покажи(?:те)?(?:\s+мне)?|show(?:\s+me)?)\s+(?:как\s|(?:код|code|логи|logs|таймер|timer|доказательств[\p{L}]*|возможност[\p{L}]*|capabilities)(?:\s|$)|список\s+моделей\s*$)/iu.test(text)) return null
  let explicit = isReferenceImageRequest(text)
  // «Дай длинный разбор» names nothing to photograph; «дай фото Медеу» is explicit.
  if (!explicit && /^(?:дай(?:те)?|give)(?![\p{L}\p{N}_])/iu.test(text)) return null
  const conversationalPerson = conversationalPersonSubject(text)
  const contextualSubject = contextualVisualSubject(text)
  let subject = conversationalPerson || contextualSubject?.topic || text
  const followUp = isReferencePhotoFollowUp(text)
  if (followUp) {
    if (!previousQuestion) return null
    subject = previousQuestion.replace(NO_VISUAL, "").trim()
    explicit = true
  } else if (isExplicitImageEditRequest(text, false)) return null
  if (!explicit) {
    const educational = planEducationalVisuals(text)
    if (educational) return { ...educational, context }
    if (domain.domains.includes("science") && !domain.visuals.roles.includes("photo")) return null
    // Questions about places, people, objects and concepts get references by default.
    const places = /^(?:что\s+посмотреть\s+в|куда\s+сходить\s+в|достопримечательности|what\s+to\s+see\s+in|places\s+to\s+visit\s+in)\s+(.+)$/iu.exec(text)
    subject = places ? places[1] : (conversationalPerson || contextualSubject?.topic || text)
    if (/^(?:объясни\s+как|почему\s+не\s+работает)/iu.test(text)) return null
  }
  // «сварить борщ» → «борщ»: the dish is the subject, the verb is the question.
  const topic = !explicit && !followUp ? referenceTopic(subject).replace(/^(?:\p{L}+(?:ть|ться|чь|тись)\s+)+/iu, "") : referenceTopic(subject)
  // «а третий?», «почему?», «2+2?», «а ты?» name no subject to photograph; the
  // answer's own photo hints show the subject it resolves them to.
  if (!followUp && isContextDependent(text)) return null
  if (!/\p{L}{3,}/u.test(topic)) return null
  if (topic.length < 3 || /^(?:фото|картинки|изображения|photos?|images?|pictures?|код|code|формул[\p{L}]*|решени[\p{L}]*|текст|text|как|how|доказательств[\p{L}]*|логи|ошибк[\p{L}]*|расч[её]т[\p{L}]*)(?=\s|$)/iu.test(topic)) return null
  const translated = referenceSearchTopic(topic)
  const search = translated.replace(/(?<!\p{L})(?:есть|бывают|находятся|расположены|в|на|из|про|о|об|of|in|the|are)(?!\p{L})/giu, " ").replace(/\s+/gu, " ").trim()
  const brand = latinBrandTopic(topic)
  const queries = [...new Set([brand, search || translated, topic])].filter(Boolean).slice(0, 2) as string[]
  const listed = followUp ? namedReferenceSubjects(previousAnswer) : []
  const allIPhones = /(?:все|всех|all|every).{0,25}(?:модел|поколен|models?|generations?).{0,15}(?:iphone|айфон)/iu.test(subject)
  const subjects = listed.length ? listed : allIPhones ? Object.keys(APPLE_IPHONE_PHOTOS).reverse() : undefined
  const person = Boolean(conversationalPerson || contextualSubject?.person) || /^(?:кто(?:\s+(?:такой|такая|такое|это))?|who(?:\s+is)?|кім)(?:\s|$)/iu.test(subject)
    || /(?:назарбаев|портрет|portrait|биографи)/iu.test(subject)
  // «Покажи сильные ноутбуки» asks to see things even without the word «фото».
  const asksToSee = /^(?:покажи(?:те)?|найди(?:те)?|подбери(?:те)?|show|find)(?![\p{L}\p{N}_])/iu.test(text)
  if (!explicit && !followUp && !person && !subjects && !allIPhones && !asksToSee && !concreteImplicitPhotoTopic(topic)) return null
  return { topic, queries, explicit, subjects, person, context, entity: person || /(?:iphone|айфон)/iu.test(subject), layout: person || /референс|вдохнов|бренд|постер|reference|inspiration|poster|brand/iu.test(text) ? "portrait" : "landscape" }
}

export type AnswerVisualSegment = { key: string; text: string; kind: "heading" | "item" | "paragraph" }
export type AnswerVisualSlot = { key: string; plan: ReferenceVisualPlan; row: boolean }
export function visualSegmentLabel(text: string): string {
  const plain = text.replace(/\[([^\]\n]+)\]\([^\s)]+\)/gu, "$1")
  const bold = /\*\*([^*]{3,100})\*\*/u.exec(plain)?.[1]
  return (bold || plain.split(/\s+[—–]\s+|[:.!?\n]/u, 1)[0]).replace(/(?:\*\*|__|[`*_])/gu, "").replace(/^\d+[.)]\s*/u, "").trim().slice(0, 100)
}

/** A business/process label isn't an object one can truthfully photograph. */
export function isAbstractPhotoSubject(label: string): boolean {
  // These are actions/categories, not the object the user asked to see.
  // Searching "Регистрация" alone produced a historical register in an NVIDIA guide.
  if (/^(?:раздел|глава|часть|пункт|шаг|этап|подробный|подробно|подробности|введение|заключение|обзор|разбор|section|chapter|part|step|introduction|overview|стиль|тип|вид|цель|формат|размер|цвет|бюджет|аудитория|назначение|настроение|style|type|format|size|color|colour|budget|audience|регистрация|регистрации|вход|войти|аккаунт|подтверждение|настройки|пошагово|инструкция|сервисы|характеристики|преимущества|недостатки|итог|вывод|важно|registration|register|sign[ -]?up|sign[ -]?in|login|settings|confirmation|features|conclusion|summary)(?:\s|$|[:.!?])/iu.test(label.trim())) return true
  return /(?:анализ\s+(?:рынка|данных|продаж)|архитектура\s+(?:процессов|систем)|регламент|\bSOP\b|контент[- ]маркетинг|маркетинговая\s+стратегия|(?:финансов|бизнес)[\p{L}]*\s+модел|бизнес[- ]процесс|рабочий\s+процесс|план\s+бизнес|техническая\s+реализация|автоматизац|юнит[- ]экономик|сила\s+(?:claude|chatgpt)|как\s+(?:работает|работают|построить)|market\s+analysis|business\s+(?:model|process)|content\s+marketing|process\s+architecture|workflow|standard\s+operating\s+procedure|проверка\s+и\s+согласование)/iu.test(label)
}

/** Resolve a photo follow-up from named subjects already present in the answer. */
export function namedReferenceSubjects(answer: string): string[] {
  const text = answer.replace(/```[\s\S]*?(?:```|$)/gu, "")
  const phones = namedIPhoneSubjects(text)
  if (phones.length) return phones
  const names = text.split("\n").flatMap((line) => {
    const match = /^\s*(?:#{1,3}\s+|\d+[.)]\s+|[-*+]\s+)(.+)$/u.exec(line)
    if (!match) return []
    const label = visualSegmentLabel(match[1])
    if (label.length < 3 || label.length > 80 || label.split(/\s+/u).length > 7
      || /^(?:истори[яи]|биографи[яи]|особенности|классическ|эпоха|итог|вывод|совет|важно|заключение|summary|conclusion|tips?|открой|нажми|выбери|проверь|добавь|улучши|создай|сделай|запусти|перейди|введи|как|что|click|tap|open|select|enter|check|create|add|https?:)/iu.test(label)) return []
    return [label]
  })
  return [...new Set(names)].slice(0, 60)
}

/** At most three grounded lookups per answer; anchor them in the actual Markdown. */
export function planAnswerVisualSlots(question: string, segments: AnswerVisualSegment[], previousQuestion = "", hasAttachment = false, previousAnswer = ""): AnswerVisualSlot[] {
  const base = planReferenceVisuals(question, previousQuestion, hasAttachment, previousAnswer)
  if (!base) return []
  const models = namedIPhoneSubjects(segments.map((segment) => segment.text).join("\n"))
  if (base.subjects?.length || models.length > 1) {
    const anchor = segments.find((segment) => segment.kind === "paragraph") || segments[0]
    return anchor ? [{ key: anchor.key, row: false, plan: { ...base, subjects: base.subjects || models } }] : []
  }
  // A name in the opening sentence resolves inflected or surname-only questions.
  // Only treat two or more capitalized name parts as a person, not a place title.
  const intro = segments.find((segment) => segment.kind === "paragraph") || segments[0]
  // Strip lifespan dates and optional Markdown bold before identifying the real person.
  // e.g. "Владимир Жириновский (1946–2022) — ..." must resolve to the exact name.
  const introName = intro?.kind === "paragraph"
    ? /^\s*(?:\*\*)?([\p{Lu}][\p{L}'’-]+(?:\s+[\p{Lu}][\p{L}'’-]+){1,3})(?:\*\*)?(?:\s*\(\d{4}\s*[–—-]\s*\d{4}\))?(?:\*\*)?\s+[—–]\s/u.exec(intro.text)?.[1] || ""
    : ""
  const fullName = /^[\p{Lu}][\p{L}'’-]+(?:\s+[\p{Lu}][\p{L}'’-]+){1,3}$/u.test(introName)
  if (intro && fullName && (base.person || /^(?:кто|who|расскажи|tell\s+me\s+about|биографи|покажи(?:те)?(?:\s+мне)?\s+(?:фото|портрет))/iu.test(question))) {
    return [{ key: intro.key, row: false, plan: { ...base, topic: introName,
      queries: [...new Set([referenceSearchTopic(introName), introName])].slice(0, 2),
      person: true, entity: true, layout: "portrait" } }]
  }
  if (base.entity) {
    const anchor = segments.find((segment) => segment.kind === "paragraph") || segments[0]
    const named = anchor?.kind === "paragraph" ? visualSegmentLabel(anchor.text) : ""
    const name = named && named.length <= 80 && /\s[—–]\s/u.test(anchor?.text || "") ? named : ""
    return anchor ? [{ key: anchor.key, row: false, plan: name ? { ...base, topic: name, queries: [...new Set([referenceSearchTopic(name), ...base.queries])].slice(0, 2) } : base }] : []
  }
  const candidates = segments.filter((segment) => segment.kind !== "paragraph" && !/^(?:итог|вывод|совет|важно|заключение|ключевые\s+факты|основные\s+(?:факты|характеристики)|summary|conclusion|key\s+facts|tips?|что\s+делать|как\s+зайти|куда\s+ехать|если\s+)/iu.test(visualSegmentLabel(segment.text)))
  if (base.kind === "tutorial") {
    // One matched screenshot beside its relevant step, not the same image on every step.
    const anchor = candidates.find((segment) => base.visualTerms?.some((term) => segment.text.toLowerCase().includes(term))) || segments.find((segment) => segment.kind === "paragraph") || candidates[0]
    return anchor ? [{ key: anchor.key, plan: base, row: true }] : []
  }
  // Section photos only where the items are things to look at; «Ингредиенты»
  // or «Определи цель» found unrelated pictures.
  const normalizedQuestion = question.normalize("NFKC").toLowerCase()
  const namedAnchors = candidates.filter((segment) => {
    const label = visualSegmentLabel(segment.text).normalize("NFKC").toLowerCase()
    if (!concreteImplicitPhotoTopic(label)) return false
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")
    return new RegExp("(?<![\\p{L}\\p{N}])" + escaped + "(?![\\p{L}\\p{N}])", "u").test(normalizedQuestion)
  }).filter((segment, index, entries) =>
    entries.findIndex(other => visualSegmentLabel(other.text).toLowerCase() === visualSegmentLabel(segment.text).toLowerCase()) === index,
  ).slice(0, 3)
  const photographableList = base.explicit || LISTS_PHOTOGRAPHABLE.test(question)
    // A guide to getting into a venue shows the app, the ticket and the building.
    || /(?<!\p{L})(?:зайти|войти|попасть|добраться|вход\p{L}*|выставк\p{L}*|мероприяти\p{L}*|venue|event|enter|get\s+to)(?!\p{L})/iu.test(question)
  const useful = namedAnchors.length > 1 ? namedAnchors : !photographableList ? [] : candidates.filter((segment) => {
    const label = visualSegmentLabel(segment.text)
    return label.length > 3 && label.split(/\s+/u).length <= 10 && !isAbstractPhotoSubject(label) && !/^\d{4}$/u.test(label)
      && !/^(?:истори[яи]|биографи[яи]|особенности|классическ|эпоха|открой|нажми|выбери|перейди|введи|вернись|как\s|how\s|экосистемы\s+и\s+инструменты|сравнение\s+результатов|большое\s+изображение|условия\s+и\s+цены|логистика|маршрут|click|tap|open|select|enter)/iu.test(label)
  }).slice(0, 3)
  if (useful.length) return useful.map((segment) => {
    const label = visualSegmentLabel(segment.text)
    const topic = referenceTopic(label)
    return { key: segment.key, row: true, plan: { topic, queries: [...new Set([referenceSearchTopic(topic), topic])], explicit: false, layout: "landscape", kind: "reference", context: base.context } }
  })
  const anchor = segments.find((segment) => segment.kind === "paragraph") || segments[0]
  if (isAbstractPhotoSubject(base.topic) || !base.explicit && /бизнес\s+под\s+ключ|возможност|capabilit/iu.test(base.topic)) return []
  return anchor ? [{ key: anchor.key, plan: base, row: false }] : []
}
