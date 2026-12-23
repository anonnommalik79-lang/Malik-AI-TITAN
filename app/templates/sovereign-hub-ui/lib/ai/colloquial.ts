import { isTinyCasual } from "./instant-replies"

/**
 * People type the way they talk: «а щя скоко оценивается …». The words that
 * decide whether an answer needs today's facts must still be recognised, so
 * the classifiers read this normalised copy. The person's own text is never
 * changed or shown in this form.
 */

const SLANG: Array<[RegExp, string]> = [
  [/(?<!\p{L})(?:щя|щяс|ща|щас|счас|сча|счяс|сечас|ceйчас)(?!\p{L})/giu, "сейчас"],
  [/(?<!\p{L})(?:скоко|скока|скок|скоклько|сколко|скольк)(?!\p{L})/giu, "сколько"],
  [/(?<!\p{L})(?:чо|чё|шо|што|чта)(?!\p{L})/giu, "что"],
  [/(?<!\p{L})(?:ваще|вапще|вопще|вообше)(?!\p{L})/giu, "вообще"],
  [/(?<!\p{L})(?:седня|сення|сёдня|седня)(?!\p{L})/giu, "сегодня"],
  [/(?<!\p{L})(?:плиз|плз|пж|пжлст)(?!\p{L})/giu, "пожалуйста"],
  [/(?<!\p{L})(?:када|кода)(?!\p{L})/giu, "когда"],
  [/(?<!\p{L})даный(?!\p{L})/giu, "данный"],
  [/(?<!\p{L})родившився(?!\p{L})/giu, "родившихся"],
  [/(?<!\p{L})(?:слушай|а\s+вот)\s+/giu, ""],
]

/** «а щя скоко оценивается …» → «сейчас сколько оценивается …». */
export function normalizeColloquial(input: string): string {
  let text = String(input || "").replace(/(?<=\d)(?=(?:скок(?:о|а|лько)?|сколько|када)(?!\p{L}))/giu, " ")
  for (const [pattern, replacement] of SLANG) text = text.replace(pattern, replacement)
  // A leading «а», «и», «ну», «так» opens a new question as often as it continues one.
  return text.replace(/^(?:\s*(?:а|и|ну|так|ок|окей|да)(?:[\s,]+|$))+/iu, "").replace(/\s+/gu, " ").trim()
}

/** Closed utterances only; a trailing task must keep its own intent. */
export function isUnderstandingCheck(prompt: string): boolean {
  const text = normalizeColloquial(prompt)
  return /^(?:(?:теперь\s+)?(?:ты\s+)?(?:понял(?:а|и)?|понимаешь)(?:\s+теперь)?|(?:енді\s+)?(?:түсіндің|түсіндіңіз)(?:\s+(?:бе|ба))?|(?:now[,\s]+)?(?:do|did)\s+you\s+(?:understand|(?:get|got)\s+it)(?:\s+now)?)[?!.…\s]*$/iu.test(text)
}

// The same acknowledgements skipped as topic anchors must not be searched
// as names. Yes/no may answer a pending question; they are not praise.
const ACKNOWLEDGEMENT = /^(?:спасибо|спс|рахмет|благодарю|thanks|thank\s+you|thx|ок|окей|ok|okay|да|нет|ага|угу|yes|no|yep|nope|sure|понятно|ясно|хорошо|отлично|супер|класс|круто|жақсы|иә|жоқ)[\s!.)]*$/iu
export const isConversationAcknowledgement = (text: string) => ACKNOWLEDGEMENT.test(text)

const REACTION_RU = /^(?:(?:а{1,4}|а-а+|ну|да|о{1,4}|вау|ага|понял|ок(?:ей)?)[,\s]+){0,2}(?:м[оа]л[оа]дец|м[оа]л[оа]дцы|классно|класс|круто|хорошо|(?:вс[её]\s+)?ч[её]тко|отлично|супер|(?:большое\s+)?спасиб[оа](?:\s+(?:большое|тебе|вам))?|спс|благодарю|понятно|ясно|ага|угу|ладно|о[кk](?:ей)?)(?:[,\s]+(?:бро|брат|малик))?$/iu
const REACTION_KK = /^(?:(?:иә|ой|о|жақсы|жарайды)[,\s]+)?(?:жарайсың|жарайсыз|керемет|тамаша|(?:к[өо]п\s+)?ра[хқ]мет(?:\s+(?:саған|сізге))?|түсінікті|түсіндім|жарайды|жақсы)(?:[,\s]+бауырым)?$/iu
const REACTION_EN = /^(?:(?:ah|oh|wow|yeah|ok(?:ay)?)[,\s]+)?(?:great\s+job|good\s+job|nice\s+work|well\s+done|thanks(?:\s+a\s+lot)?|thank\s+(?:you|u)(?:\s+very\s+much)?|thx|got\s+it|sounds\s+good|great|awesome|nice|cool|okay|ok)(?:[,\s]+(?:bro|malik))?$/iu
const CASUAL_GREETING = /^(?:пр[ие]вет(?:ик)?|привт|првиет|доброе\s+утро|с[аә]лем|salam|hi|hello|hey)(?:[,\s]+(?:бро|брат|малик|bro|malik|бауырым|there))?$/iu
const SOCIAL_KK = /^(?:с[әа]леметсіз\s+бе|[қк]айырлы\s+(?:та[ңн]|к[үу]н|кеш)|(?:с[әа]лем[,\s!]+)?[қк]алай(?:сы[ңн]|сыз))$/iu
const SOCIAL_EN = /^(?:good\s+(?:morning|afternoon|evening)|what['’]s\s+up|how['’]s\s+it\s+going|are\s+you\s+there)$/iu
const REACTION_DECORATION = /(?:[.!,?…]+|(?:👍|👏|🙏|🔥|❤|✅|🙂|😄|😂|🎉)\uFE0F?)[\s]*$/u

/** A closed conversational nudge is not an entity or a new task. */
export function isConversationNudge(prompt: string): boolean {
  const text = String(prompt || "").trim()
  if (/^(?:и|а|(?:а|и)\s+дальше|әрі\s+қарай|ал\s+енді|and(?:\s+then)?)\s*\?[\s?!.,…]*$/iu.test(text)) return true
  return /^(?:(?:ну|ну\s+и|и\s+что|и\s+где\s+ответ|чего|что|ч[её]|что\s+это)(?:[,\s]+(?:бл(?:ять|я|ин)|блядь))?|so|well|huh|what\s+the\s+hell)[\s?!.,…]*$/iu.test(text)
}

/** Whole casual turns, not prefixes of tasks or standalone subject names. */
function casualTurnKind(prompt: string): "greeting" | "reaction" | "acknowledgement" | undefined {
  const raw = String(prompt || "").trim()
  if (!raw || raw.length > 100 || /[\r\n]/u.test(raw)) return
  let text = raw.normalize("NFKC")
  for (let i = 0; i < 5 && REACTION_DECORATION.test(text); i++) {
    text = text.replace(REACTION_DECORATION, "").trimEnd()
  }
  if (!text) return /^(?:(?:👍|👏|🙏|🔥|❤|✅|🙂|😄|😂|🎉)\uFE0F?\s*){1,5}$/u.test(raw) ? "reaction" : undefined
  if (isTinyCasual(text) || CASUAL_GREETING.test(text) || SOCIAL_KK.test(text) || SOCIAL_EN.test(text)) return "greeting"
  if (isConversationNudge(raw) || isConversationNudge(text) || REACTION_RU.test(text) || REACTION_KK.test(text) || REACTION_EN.test(text)) return "reaction"
  if (isConversationAcknowledgement(text)) return "acknowledgement"
}

/** A request to help before the actual task is supplied is not a named entity. */
export function isTaskInvitation(prompt: string): boolean {
  const text = String(prompt || "").normalize("NFKC").trim().replace(/[.?!…]+$/u, "").replace(/\s+/gu, " ")
  return /^(?:(?:пр[ие]вет(?:ик)?|здравствуй(?:те)?|салам|сәлем|hi|hello|hey)[,\s]+)?(?:(?:пожалуйста|please)[,\s]+)?(?:(?:(?:можешь|можете|можно)\s+)?(?:помоги(?:те)?|помочь|поможешь|поможете)(?:\s+мне)?(?:\s+(?:(?:с|со)\s+)?(?:задач(?:ей|ею|ами|ей-то|а|у|и)|задани(?:ем|ями|е)|вопрос(?:ом|ами)|урок(?:ом|ами)|домашкой))?|(?:can|could|will)\s+you\s+help(?:\s+me)?(?:\s+with\s+(?:(?:a|my|the)\s+)?(?:task|problem|question|homework))?|help\s+me(?:\s+with\s+(?:(?:a|my|the)\s+)?(?:task|problem|question|homework))?|(?:маған\s+)?(?:көмектес(?:ші|іңіз)?|көмек\s+керек)|(?:есеп(?:ке|пен)?|тапсырма(?:ға|мен)?)\s+көмектес(?:ші|іңіз)?)(?:[,\s]+(?:пожалуйста|please))?$/iu.test(text)
}
export const isCasualConversationTurn = (prompt: string) => casualTurnKind(prompt) !== undefined || isTaskInvitation(prompt)
export const isConversationalReaction = (prompt: string) => casualTurnKind(prompt) === "reaction"

export function isNumberReaction(prompt: string): boolean {
  return /^(?:по[чя]|почему)\s+(?:(?:так|очень)\s+)?(?:мало|много)[\s?!.]*$/iu.test(prompt.trim())
}

// The words around a subject in a question; they are never part of a name.
const QUESTION_WORDS = /(?<!\p{L})(?:сейчас|сегодня|щас|га|же|ли|вообще|сколько|оценива\p{L}*|оценк[аиуе]|стоит|стоят|стоимост\p{L}*|капитализац\p{L}*|чем|занима\p{L}*|находится|расположен\p{L}*|где|когда|какая|какой|какое|какие|каков\p{L}*|кто|что|это|такое|такой|такая|компани\p{L}*|стартап\p{L}*|про|о|об|в|на|у)(?!\p{L})/giu

const BRAND_LETTERS: Record<string, string> = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya" }

/**
 * «хиггсфиелд ии» is Higgsfield AI typed in Cyrillic. Search engines, source
 * ranking and photo catalogues all know the brand by its Latin name.
 */
export function latinBrandName(text: string): string | null {
  const stripped = normalizeColloquial(String(text || "")).replace(QUESTION_WORDS, " ").replace(/[?!.,;:«»"]/gu, " ").replace(/\s+/gu, " ").trim()
  const match = /(?<!\p{L})(\p{Script=Cyrillic}{3,})\s+(?:ии|аи)(?!\p{L})/iu.exec(stripped)
  if (!match) return null
  // Generic terms such as «модели ИИ» are categories, not company names.
  if (/^(?:модел\p{L}*|нейросет\p{L}*|систем\p{L}*|сервис\p{L}*|агент\p{L}*|технолог\p{L}*|развити\p{L}*|будуще\p{L}*|рын\p{L}*|индустри\p{L}*|платформ\p{L}*)$/iu.test(match[1])) return null
  const latin = match[1].toLowerCase().replace(/\p{Script=Cyrillic}/gu, (letter) => BRAND_LETTERS[letter] ?? letter)
  return latin ? `${latin.charAt(0).toUpperCase()}${latin.slice(1)} AI` : null
}

/** The text with the brand's Latin name added, so every later step can match it. */
export function withLatinBrand(text: string): string {
  const brand = latinBrandName(text)
  return brand && !String(text).toLowerCase().includes(brand.toLowerCase()) ? `${text} ${brand}` : text
}

