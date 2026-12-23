import { isCasualConversationTurn, isNumberReaction, isUnderstandingCheck, normalizeColloquial } from "./colloquial"
import { isBareContextTurn, isContextEdit, isStopCommand, shortFollowUp } from "./short-follow-up"

export type PublicLookup = { term: string; kind: "person" | "term" | "subject"; detail?: "birthplace" }

const personQuestion = /^(?:кто\s+(?:такой|такая|такие|это)|что\s+за\s+(?:человек|блогер|акт[её]р)|биография|who\s+(?:is|was)|(?:өмірбаяны|кім\s+ол))\s+(.+)$/iu
const personEnding = /^(.+?)\s+(?:кто\s+(?:такой|такая|это)|(?:деген\s+)?кім)$/iu
const birthplaceQuestion = /^(?:где\s+родил(?:ся|ась|ись)\s+(.+)|where\s+(?:was|were)\s+(.+?)\s+born|(.+?)\s+(?:қайда\s+(?:туған|туылды)|қай\s+жерде\s+дүниеге\s+келген))$/iu
const termQuestion = /^(?:что\s+(?:значит|означает|такое)\s+|(?:значение|определение)\s+(?:слова\s+|термина\s+)?|(?:what\s+is\s+the\s+)?meaning\s+of\s+|definition\s+of\s+)(.+)$/iu
const termEnding = /^(?:what\s+does\s+(.+?)\s+mean|(.+?)\s+(?:деген\s+не|сөзінің\s+мағынасы|нені\s+білдіреді))$/iu
const topicQuestion = /^(?:(?:расскажи(?:\s+мне)?|что\s+(?:ты\s+)?знаешь)\s+(?:про|о|об)\s+|(?:tell\s+me|what\s+do\s+you\s+know)\s+about\s+)(.+)$/iu
const openers = /^(?:(?:подскажи|скажи|пожалуйста|please|поищи|найди|загугли|look\s+up|search\s+for)[,\s]+(?:мне\s+)?)+/iu
const lookupTail = /[?.!,\s]+(?:(?:и\s+)?(?:чем\s+(?:он\s+|она\s+)?извест\p{L}*|дай\s+(?:ссылк\p{L}*|источник\p{L}*)|с\s+источником|кратко)|(?:and\s+)?(?:what\s+(?:is\s+)?(?:he|she|they)\s+(?:known|famous)\s+for|cite\s+(?:your\s+)?sources?|briefly)|немен\s+танымал|дереккөз\s+бер)[.!?\s]*$/iu
const personRole = /^(?:(?:российск\p{L}*|казахстанск\p{L}*|американск\p{L}*|қазақстандық)\s+)?(?:блогер\p{L}*|стример\p{L}*|ютубер\p{L}*|тиктокер\p{L}*|пев(?:ец|иц[аы])|акт[её]р\p{L}*|актрис\p{L}*|журналист\p{L}*|әнші|the\s+(?:singer|actor|actress|blogger))\s+/iu
const wordsOnly = /^[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*(?:\s+[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*){0,4}$/u
const handleOnly = /^@[\p{L}\p{N}_][\p{L}\p{N}_.-]{2,30}$/u
const personalOrAction = /^(?:я|ты|вы|мы|он|она|они|это|мой|моя|твой|наш|мне|меня|кто|как|где|когда|зачем|почему|како[йея]|что|куда|сколько|сделай|напиши|создай|переведи|переделай|измени|изучи|исправь|открой|добавь|посчитай|объясни|ответь|покажи|убери|запомни|продолжай|продолжи|приведи|давай|сгенерируй|найди|жаса|жаз|есепте|қалай|қайда|мен|сен|бұл|i|you|we|my|your|what|when|why|how|where|which|is|are|can|do|make|write|continue|translate|rewrite|explain|show|build|fix|give|open)(?:\s|$)/iu
const chatOrFormat = /^(?:привет(?:\s+малик)?|алло|здравствуй(?:те)?|салам|сәлем|зд[ао]рова|приветствую|спасибо(?:\s+большое)?|пожалуйста|понятно|ясно|хорошо|отлично|супер|нормально|добрый\s+(?:день|вечер)|доброе\s+утро|новый\s+чат|стоп|дальше|впер[её]д|ещ[её]|подробнее|короче|проще|проверка|тест|пример|таблицей|фото|видео|музыка|переводчик|чат|отмена|назад|о[кk](?:ей)?|рахмет|жарайды|қайта|толығырақ|hello|hi|hey|thanks|thank\s+you|good\s+(?:morning|evening)|okay|ok|stop|next|more|again|shorter|json|csv|pdf|markdown|txt|malik ai|малик ии)$/iu
const otherQuestion = /(?<!\p{L})(?:сколько|документаци\p{L}*|верси[яию]|совместим\p{L}*|выбрать|найди|дай|сейчас|сегодня|вчера|новости|почему|где|когда|основал\p{L}*|родил\p{L}*|погиб\p{L}*|умер\p{L}*|адрес|телефон|compare|documentation|current|latest|today|news|founded|born|died|address|password|email|presently|қазір|бүгін|мекенжай)(?!\p{L})/iu
const specializedTopic = /^(?:(?:the|a|an)\s+)?(?:президент\p{L}*|премьер\p{L}*|министр\p{L}*|руководител\p{L}*|основател\p{L}*|погод\p{L}*|цен[ауы]|стоимость|курс\s+(?:евро|доллар\p{L}*|валют\p{L}*)|расписани\p{L}*|релиз\p{L}*|president|ceo|prime\s+minister|founder|weather|price|release|бағасы|бағам\p{L}*|ауа\s+рай\p{L}*|басшысы)(?:\s|$)/iu

/** A short lookup needs no model classification or maintained list of celebrities. */
export function publicLookupRequest(prompt: string): PublicLookup | undefined {
  if (prompt.length > 220 || /[\r\n]/u.test(prompt) || isNumberReaction(prompt) || isUnderstandingCheck(prompt) || isCasualConversationTurn(prompt)) return
  if (isStopCommand(prompt) || shortFollowUp(prompt) || isContextEdit(prompt.trim()) || isBareContextTurn(normalizeColloquial(prompt))) return
  const text = normalizeColloquial(prompt).replace(openers, "").replace(lookupTail, "").replace(/[\s.?!]+$/u, "").trim()
  const birth = birthplaceQuestion.exec(text)
  const person = (birth?.[1] || birth?.[2] || birth?.[3] || personQuestion.exec(text)?.[1] || personEnding.exec(text)?.[1])?.replace(personRole, "")
  const ending = termEnding.exec(text)
  const word = termQuestion.exec(text)?.[1] || ending?.[1] || ending?.[2]
  const topic = topicQuestion.exec(text)?.[1]
  // Greetings plus a request are conversational, never a bare public name.
  if (!person && !word && !topic && /^(?:пр[ие]вет(?:ик)?|привт|првиет|здравствуй(?:те)?|салам|сәлем|hello|hi|hey)[,\s]+/iu.test(text)) return
  const term = (person || word || topic || text).replace(/^[«“"`]+|[»”"`]+$/gu, "").trim()
  const handle = handleOnly.test(term)
  if (term.length < 3 || term.length > 95 || !/\p{L}{2}/u.test(term) || !handle && !wordsOnly.test(term)) return
  if (chatOrFormat.test(term) || personalOrAction.test(term) || otherQuestion.test(term) || !word && specializedTopic.test(term) || /^(?:себя|себе|you|yourself|myself|мен|сен)$/iu.test(term)) return
  if (!word && /(?:^|\s)(?:жив[аы]?|қайтыс\s+болды|тірі|passed\s+away|still\s+alive)$/iu.test(term)) return
  if (!person && !word && /^(?:проверь|перефразируй|повтори|уточни|посмотри|помоги|оцени|расскажи|поболтаем|review|check|help|tell|try)(?:\s|$)/iu.test(term)) return
  // Keep explicit lookup shapes and title-cased names such as Research Triangle Park.
  const englishTask = /^(?:research|analy[sz]e|summari[sz]e)\s+(\p{L})/iu.exec(term)
  if (!person && !word && !topic && !handle && (
    /^(?:(?:нарисуй|начерти|изобрази|построй)\s+(?:схему|диаграмму|график|чертеж)|(?:draw|sketch)\s+(?:(?:a|an|the)\s+)?(?:diagram|chart|graph|map))(?:\s|$)/iu.test(term) ||
    englishTask && /^\p{Ll}$/u.test(englishTask[1]) ||
    /^(?:исследуй|проанализируй|суммируй)\s/iu.test(term) ||
    /\s(?:талда|зертте|қорытындыла)$/iu.test(term)
  )) return
  // An unframed interrogative is a question, not the name of a public entity.
  if (!person && !word && !topic && !handle && /^(?:каки[ехм]|каков[аыо]?|какую|какого|какому|каком|чего|чем|чему|откуда|котор\p{L}*|қандай|қанша)(?:\s|$)/iu.test(term)) return
  // Bare request placeholders (including after "look up") are not named entities.
  if (!person && !word && !topic && /^(?:факт(?:ы)?|информаци[яю]|facts?|information|ақпарат)$/iu.test(term)) return
  if (!person && !word && !topic && !handle && (term.split(" ").length > 3 || /\b(?:is|are|was|were|am)\b/iu.test(term))) return
  return { term, kind: person || handle ? "person" : word ? "term" : "subject", ...(birth ? { detail: "birthplace" as const } : {}) }
}

const latin: Record<string, string> = {
  а: "a", ә: "a", б: "b", в: "v", г: "g", ғ: "gh", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "i", к: "k", қ: "q", л: "l", м: "m", н: "n", ң: "ng", о: "o", ө: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ұ: "u", ү: "u", ф: "f", х: "kh", һ: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", і: "i", ь: "", э: "e", ю: "yu", я: "ya",
}

export function publicLookupLatin(value: string): string {
  return value.toLowerCase().replace(/дж/gu, "j").replace(/\p{Script=Cyrillic}/gu, char => latin[char] ?? char)
    .normalize("NFKD").replace(/\p{M}/gu, "")
}

