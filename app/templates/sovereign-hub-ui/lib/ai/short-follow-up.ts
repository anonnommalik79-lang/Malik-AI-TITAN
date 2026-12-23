import { motionVoiceRevision } from "../media/motion-brief"
import { isContinueRequest, normalizeShortCommand } from "./answer-completion"

const BARE = /^(?:а\s+)?(?:почему|зачем|как\s+так|когда|где|откуда|сколько|подробнее|подробней|детальнее|ещё|еще|продолжай|дальше|короче|кратко|пример|примеры|почему\s+так|why|how\s+come|when|where|more|continue|go\s+on|example|examples|неге|қашан|тағы)[\s?!.]*$/iu
const CONTEXT_EDIT = /^(?:(?:а|и|теперь|now|then|please|енді)[,\s]+)*(?:лучше|проще|улучши|исправь\s+предыдущ|better|simpler|improve(?:\s+it)?|plain\s+text|no\s+table|жақсырақ\s+жаса|қарапайымырақ|алдыңғы\s+жауаб\p{L}*\s+түзет|қысқаша|тізімсіз|қазақша|орысша|ағылшынша)(?![\p{L}])/iu

export const isBareContextTurn = (text: string) => BARE.test(text)
export const isContextEdit = (text: string) => CONTEXT_EDIT.test(text)

export type ShortFollowUp = "accept" | "extend" | "retry" | "repair" | "refine"
const SHORT_ACTIONS: ReadonlyArray<[ShortFollowUp, RegExp]> = [
  ["retry", /^(?:ещ[её] раз|переделай|попробуй (?:ещ[её] раз|снова)|сделай (?:ещ[её] раз|заново|снова)|again|try again|do it again|redo(?: it)?|қайта жаса|қайтадан)$/iu],
  ["repair", /^(?:исправь|почини|чини|пофикси|түзет|fix(?: it)?|correct it)(?: (?:это|код|ошибку|баг|ответ|the code|the answer))?$/iu],
  ["refine", /^(?:улучш(?:и|ай)(?: (?:это|код|ответ|ещ[её]))?|сильнее|сделай (?:лучше|сильнее)|better|improve(?: it| the code)?|жақсарт)$/iu],
  ["extend", /^(?:ещ[её]|добавь ещ[её]|сделай ещ[её]|дополни|добавь|доделай(?: (?:это|код|ответ))?|finish(?: it)?|add more|more|тағы|толықтыр|аяқта)$/iu],
]
// A confirmation is a conversational action, never a dictionary subject.
// Match a complete imperative, optionally followed by a constraint. An object
// ("сделай сайт") or an independent question starts its own task.
const ACCEPT = /^(?:(?:да|ок(?:ей)?|хорошо|ладно|ага|тогда|давай|ну|просто|уже|всё|все|yes|ok(?:ay)?|sure|иә|жарайды)[,\s]+){0,3}(?:(?:с?дела[йц]|сделайте|делайте)(?: (?:так|это|именно так|как (?:ты )?предложил|как сказал|уже))?|давай(?: так)?|приступай|do (?:it|that)|go ahead|let['’]s do (?:it|that)|жаса(?:й бер)?|солай жаса)$/iu
const CONTINUE = /^(?:продолжи(?:те)?|продолжай(?:те)?|допиши|доделай|continue|keep going|жалғастыр)$/iu
const MODIFIER = /^(.{1,66}?)[,\s]+((?:но|только|при этом|в конце|а в конце|и в конце|but|except|at the end|бірақ|соңында)[,\s]+.{1,300})$/iu

function contextualCommand(text: string): ShortFollowUp | undefined {
  if (ACCEPT.test(text)) return "accept"
  if (motionVoiceRevision(text)) return "refine"
  const match = MODIFIER.exec(text)
  if (!match || /[?]|(?:по[ий]щи|найди|погода|новости|другая тема|вместо этого|\b(?:look up|search|instead|weather|news)\b)/iu.test(match[2])) return
  const head = match[1].replace(/,+$/u, "")
  if (ACCEPT.test(head)) return "accept"
  if (CONTINUE.test(head)) return "extend"
}

/** Read the final offer as a hint about the reply format only. It cannot
 * supply executable instructions, authorize an action or reopen another chat. */
export function latestOffer(content: string): "code" | "reply" | undefined {
  const tail = content.slice(-1200).replace(/[*_]/gu, "").trim()
  const offer = /(?:^|[\s.?!])(?:могу|хочешь|хотите|дайте знать|подготовлю|напишу|составлю|предлагаю|i can|would you like|i['’]ll|shall i|қаласаңыз|дайындап берем)(?!\p{L})[^.!?\n]{0,220}[.?!…]*$/iu.exec(tail)?.[0]
  if (!offer || /(?:не могу|не напишу|не подготовлю|не составлю|не предлагаю|не хочешь|не хотите|не дам|не буду)[^.!?\n]*[.!?…]*$/iu.test(tail)) return
  return /(?<!\p{L})(?:код|скрипт|исходники|code|script)(?!\p{L})/iu.test(offer) ? "code" : "reply"
}

export function acceptsOffer(prompt: string, offer: ReturnType<typeof latestOffer>) {
  return Boolean(offer) && /^(?:да|ага|угу|ок(?:ей)?|хорошо|давай|yes|sure|ok(?:ay)?|иә|жарайды)[.!…]*$/iu.test(prompt.trim())
}

export const isStopCommand = (prompt: string) =>
  /^(?:стоп|стой|не (?:делай|продолжай|надо|начинай|запускай)|отмени|stop|cancel|don['’]t (?:do it|continue)|тоқта)[.!\s]*$/iu.test(normalizeShortCommand(prompt))

// Closed, whole-input aliases: do not fuzzy-match arbitrary user subjects,
// identifiers or negated commands, since a retry may re-run an artifact lane.
const PHONE_ALIASES: ReadonlyMap<string, ShortFollowUp> = new Map([
  ["доделапй", "extend"], ["доделайй", "extend"], ["улучшац", "refine"], ["улучшайй", "refine"],
  ["пачини", "repair"], ["исправ", "repair"], ["ещераз", "retry"], ["ещёраз", "retry"],
  ["try agian", "retry"], ["redo itt", "retry"], ["finish itt", "extend"],
  ["қайта жасa", "retry"], ["тузет", "repair"],
])
/** Narrow commands only: “исправь” is contextual, “исправь формулу площади” has its own object. */
export function shortFollowUp(prompt: string): ShortFollowUp | undefined {
  if (!prompt || prompt.length > 400) return undefined
  const text = normalizeShortCommand(prompt)
  const command = contextualCommand(text)
  if (command) return command
  if (!text || text.length > 80) return undefined
  return SHORT_ACTIONS.find(([, pattern]) => pattern.test(text))?.[0] || PHONE_ALIASES.get(text.toLowerCase()) || (isContinueRequest(prompt) ? "extend" : undefined)
}
