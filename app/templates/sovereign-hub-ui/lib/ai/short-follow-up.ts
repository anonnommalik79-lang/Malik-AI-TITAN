import { isContinueRequest } from "./answer-completion"

const BARE = /^(?:а\s+)?(?:почему|зачем|как\s+так|когда|где|откуда|сколько|подробнее|подробней|детальнее|ещё|еще|продолжай|дальше|короче|кратко|пример|примеры|почему\s+так|why|how\s+come|when|where|more|continue|go\s+on|example|examples|неге|қашан|тағы)[\s?!.]*$/iu
const CONTEXT_EDIT = /^(?:(?:а|и|теперь|now|then|please|енді)[,\s]+)*(?:лучше|проще|улучши|исправь\s+предыдущ|better|simpler|improve(?:\s+it)?|plain\s+text|no\s+table|жақсырақ\s+жаса|қарапайымырақ|алдыңғы\s+жауаб\p{L}*\s+түзет|қысқаша|тізімсіз|қазақша|орысша|ағылшынша)(?![\p{L}])/iu

export const isBareContextTurn = (text: string) => BARE.test(text)
export const isContextEdit = (text: string) => CONTEXT_EDIT.test(text)

export type ShortFollowUp = "extend" | "retry" | "repair" | "refine"
const SHORT_ACTIONS: ReadonlyArray<[ShortFollowUp, RegExp]> = [
  ["retry", /^(?:ещ[её] раз|переделай|попробуй (?:ещ[её] раз|снова)|сделай (?:ещ[её] раз|заново|снова)|again|try again|do it again|redo(?: it)?|қайта жаса|қайтадан)$/iu],
  ["repair", /^(?:исправь|почини|чини|пофикси|түзет|fix(?: it)?|correct it)(?: (?:это|код|ошибку|баг|ответ|the code|the answer))?$/iu],
  ["refine", /^(?:улучши(?: (?:это|код|ответ))?|сильнее|сделай (?:лучше|сильнее)|better|improve(?: it| the code)?|жақсарт)$/iu],
  ["extend", /^(?:ещ[её]|добавь ещ[её]|сделай ещ[её]|дополни|добавь|доделай(?: (?:это|код|ответ))?|finish(?: it)?|add more|more|тағы|толықтыр|аяқта)$/iu],
]
// Closed, whole-input aliases: do not fuzzy-match arbitrary user subjects,
// identifiers or negated commands, since a retry may re-run an artifact lane.
const PHONE_ALIASES: ReadonlyMap<string, ShortFollowUp> = new Map([
  ["доделапй", "extend"], ["доделайй", "extend"], ["продалжай", "extend"],
  ["пачини", "repair"], ["исправ", "repair"], ["ещераз", "retry"], ["ещёраз", "retry"],
  ["try agian", "retry"], ["redo itt", "retry"], ["finish itt", "extend"],
  ["қайта жасa", "retry"], ["жалғастры", "extend"], ["тузет", "repair"],
])
/** Narrow commands only: “исправь” is contextual, “исправь формулу площади” has its own object. */
export function shortFollowUp(prompt: string): ShortFollowUp | undefined {
  const text = String(prompt || "").trim().replace(/[.!…]+$/u, "").replace(/\s+/gu, " ")
    .replace(/^(?:(?:а|и|ну|давай|теперь|then|now|please|pls|plz|енді)[,\s]+)+/iu, "")
    .replace(/[,\s]+(?:пожалуйста|пж|плиз|please|pls|plz|өтінемін)$/iu, "").trim()
  if (!text || text.length > 80) return undefined
  return SHORT_ACTIONS.find(([, pattern]) => pattern.test(text))?.[0] || PHONE_ALIASES.get(text.toLowerCase()) || (isContinueRequest(prompt) ? "extend" : undefined)
}
