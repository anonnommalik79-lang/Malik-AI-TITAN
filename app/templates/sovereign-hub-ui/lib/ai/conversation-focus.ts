/**
 * What the latest message is about, read against the conversation.
 *
 * «а третий?», «а сколько ему лет?», «почему?», «сравни их» mean nothing on
 * their own. The model sees the history and copes; everything decided before
 * the model - whether to search, what to search for, what shape the answer
 * takes - used to see only the bare follow-up, so «а третий?» searched the web
 * for «а третий» and the answer drifted off the subject. ChatGPT reads a
 * follow-up as part of the conversation; so does Malik AI now.
 */

type Turn = { role?: unknown; content?: unknown }
import { acceptsOffer, isBareContextTurn, isContextEdit, latestOffer, shortFollowUp } from "./short-follow-up"
export { shortFollowUp, type ShortFollowUp } from "./short-follow-up"
import { NO_WEB } from "./freshness-intent"
import { isCasualConversationTurn, isConversationAcknowledgement, isConversationNudge, isConversationalReaction, isNumberReaction, isUnderstandingCheck, normalizeColloquial } from "./colloquial"
import { publicLookupRequest } from "./public-lookup"
export { isNumberReaction } from "./colloquial"

const FOLLOW_START = /^(?:а|и|но|ну|так|тогда|ещё|еще|(?:(?:and|but)\s+)?(?:what|how)\s+about|and|but|so|ал)(?![\p{L}])[,\s]*/iu
const REFERENCE = /(?<![\p{L}])(?:он|она|оно|они|его|её|ее|их|ему|ей|им|ним|ними|ней|нему|него|неё|них|этот|эта|это|эти|этого|этой|этих|этому|тот|та|те|того|той|тех|там|туда|оттуда|it|its|he|him|his|she|her|they|them|their|this|that|these|those|ол|олар|оның|оған|бұл|сол)(?![\p{L}])/iu
/** «третий?», «а следующий?» - an ordinal with nothing else; «второй президент» names its subject. */
const ORDINAL_ONLY = /^(?:(?:и|а|ну|ещё|еще|какой|какая|кто|and|the)\s+)?(?:перв|втор|трет|четв[её]рт|пят|шест|седьм|восьм|девят|десят|следующ|предыдущ|последн|остальн|first|second|third|fourth|fifth|next|previous|last|other)\p{L}*[\s?!.]*$/iu
/** A capitalised name, or a Latin word inside Cyrillic text: the message brings its own subject. */
function ownSubject(text: string) {
  return /(?<=\s)[A-ZА-ЯЁӘІҢҒҮҰҚӨҺ][\p{L}]{2,}/u.test(text)
    || (/[а-яёәіңғүұқөһ]/iu.test(text) && /(?<![\p{L}])[a-z]{3,}(?![\p{L}])/iu.test(text))
}
/** «сделай это короче», «напиши про это стих»: work on the previous answer, not a question to look up. */
const TRANSFORM = /^(?:(?:а|и|теперь|now|then)\s+)?(?:напиши|перепиши|сократи|сделай|переведи|исправь|дополни|продолжи|оформи|сочини|придумай|translate|rewrite|shorten|make)(?![\p{L}])/iu
const PREFERENCE_ONLY = /^(?:(?:а|и|теперь|now|then|please|енді|в\s+этом\s+разговоре|for\s+this\s+chat|осы\s+әңгімеде)[,\s]+)*(?:(?:отвечай|ответь|пиши|answer|reply|respond)\s+)?(?:(?:по[- ]?|на\s+|in\s+))?(?:русск\p{L}*|казахск\p{L}*|английск\p{L}*|english|russian|kazakh|қазақша|орысша|ағылшынша|кратко|подробно|briefly|қысқаша|json\s+only)(?:[,\s]+(?:(?:и|and|және)\s+)?(?:кратко|подробно|подробнее|briefly|қысқаша|без\s+списков|without\s+(?:lists|bullets)|тізімсіз))*[.!?\s]*$/iu
const QUESTION_WORD = /(?<![\p{L}])(?:почему|зачем|как|когда|где|откуда|сколько|кто|что|чем|какой|какая|какое|какие|why|how|when|where|who|what|which|неге|қалай|қашан|кім|не)(?![\p{L}])/iu
const QUESTION_START = /^(?:почему|зачем|как|когда|где|откуда|сколько|кто|что|чем|какой|какая|какое|какие|why|how|when|where|who|what|which|неге|қалай|қашан|кім|не|қанша)(?!\p{L})/iu
const RANK_FOLLOW_UP = /^(?:(?:\d{4}(?:\s+год)?|он|она|они)\s+)?(?:на\s+каком\s+месте(?:\s+(?:он|она|они|\d{4}))?|сколько\s+месте\s+сто[ий]т|какое\s+место(?:\s+(?:занимает|у\s+него))?|what\s+rank|where\s+(?:does\s+it|do\s+they)\s+rank)[\s?!.]*$/iu
const CORRECTION = /^(?:нет|неа|no|жоқ)[,\s]+/iu

const SEARCH_AGAIN = /^(?:(?:а|и|теперь|then|now|actually|please|енді)[,\s]+)*(?:по[ий]щи(?:\s+в\s+(?:сети|интернете))?(?:\s*[,—-]?\s*(?:и\s+)?(?:узнаешь|узнай|проверь|убедишься))?|проверь\s+(?:в\s+интернете|онлайн)|загугли|(?:look\s+it\s+up|search\s+the\s+web|browse\s+online)(?:\s+now)?|интернеттен\s+(?:ізде|тап))[.!?\s]*$/iu
// A request to recheck the news without a subject is about the current topic.
const NEWS_RECHECK = /^(?:(?:ну|а|и|теперь|пожалуйста)\s+)*(?:(?:прочитай|читай|посмотри|проверь|поищи|пойщи|найди)\s+(?:свежие\s+|последние\s+)?новости(?:[\s,]+(?:поищи|пойщи|проверь|прочитай))?|(?:check|read|search)\s+(?:the\s+)?(?:latest\s+)?news)[.!?\s]*$/iu
const LIFE_CORRECTION = /^(?:(?:нет|неа|но|no|but)[,\s]+)?(?:он|она|они|he|she|they|ол)\s+(?:же\s+|уже\s+|ведь\s+|actually\s+|already\s+)*(?:не\s+жив\p{L}*|умер\p{L}*|скончал\p{L}*|погиб\p{L}*|жив\p{L}*|died|passed\s+away|is\s+(?:dead|alive)|қайтыс\s+болды)[.!?\s]*$/iu
const TIME_SCOPE = /(?<![\p{L}\p{N}])(?:(?:за\s+)?(?:последн\p{L}*\s+)?(?:24\s+час\p{L}*|(?:7|семь)\s+дн\p{L}*)|сегодня|вчера|завтра|послезавтра|позавчера|сейчас|на\s+данный\s+момент|на\s+(?:этой|прошлой|следующей)\s+неделе|в\s+(?:этом|прошлом|следующем)\s+(?:месяце|году)|(?:за\s+)?(?:текущ\p{L}*|прошл\p{L}*)\s+(?:недел\p{L}*|месяц\p{L}*|год\p{L}*)|(?:in\s+the\s+)?(?:last|past)\s+(?:24\s+hours|(?:7|seven)\s+days)|today|yesterday|tomorrow|currently|now|(?:this|last|next)\s+(?:week|month|year)|бүгін|кеше|ертең|қазір|соңғы\s+(?:24\s+сағат|7\s+күн|апта)|(?:осы|келесі|өткен)\s+(?:апта(?:да)?|ай(?:да)?|жыл(?:ы)?)|(?:в|за|in)\s+(?:19|20)\d{2}(?:\s+году)?|(?:19|20)\d{2}\s+жылы)(?![\p{L}\p{N}])/giu
// A bare date is an edit to the previous question, not a new topic.
const TIME_ONLY = new RegExp(`^(?:${TIME_SCOPE.source})$`, "iu")
const ENTITY = /^[\p{Lu}\p{Lt}\d][\p{L}\p{N}.&+-]*(?:\s+[\p{L}\p{N}][\p{L}\p{N}.&+-]*){0,3}$/u
const ROLE_OR_VERSION = /^(.{0,120}?(?<!\p{L})(?:(?:ceo|cto|founder|chief\s+executive\s+officer|директор|основател\p{L}*|верси\p{L}*|version)(?:\s+(?:of|at|for))?)\s+)([\p{L}\p{N}][\p{L}\p{N}.&+-]*(?:\s+[\p{L}\p{N}][\p{L}\p{N}.&+-]*){0,3})$/iu

function words(text: string) {
  return text.split(/\s+/u).filter(Boolean)
}

/** A discourse opener is not evidence of a follow-up when the clause names
 * the thing to define or make. Keep this narrow: "and how much?" still needs
 * its antecedent, and "what is it?" is not a standalone definition. */
export function hasStandaloneSubjectAfterOpener(input: string): boolean {
  const clause = input.replace(/^(?:(?:а|ну|и|теперь|пожалуйста|and|now|then|енді)[,\s]+)+/iu, "")
  // A discourse opener alone cannot attach a self-contained request to the
  // old task. Keep references and edits such as "а теперь сократи его".
  if (!REFERENCE.test(clause) && !/(?:предыдущ|продолж|так же|то же|same|previous)/iu.test(clause) && (
    /^(?:напиши|сделай|создай|подготовь|расскажи|объясни|write|make|create|tell me|explain)\s+.{0,45}(?<!\p{L})(?:про|об?|на тему|about|for)\s+\p{L}{2}/iu.test(clause) ||
    /^(?:(?:найди|узнай|проверь|покажи|скажи)\s+)?(?:(?:какая|какую)\s+)?погод[ау]\s+в\s+\p{L}{2}/iu.test(clause) ||
    /^(?:как (?:мне )?(?:приготовить|сварить|испечь)|how (?:can|do) i (?:cook|make))\s+\p{L}{2}/iu.test(clause)
  )) return true
  const subject = /^(?:что\s+такое|как\s+(?:приготовить|сварить)|what\s+(?:is|are)|how\s+to\s+(?:cook|make))\s+(.+)$/iu.exec(clause)?.[1]
    || /^(.+?)\s+деген(?:іміз)?\s+не$/iu.exec(clause)?.[1]
  if (!subject || REFERENCE.test(subject)) return false
  const content = subject.replace(/^(?:a|an|the)\s+/iu, "").trim()
  return !ORDINAL_ONLY.test(content) && !isBareContextTurn(content) && !QUESTION_START.test(content) &&
    /\p{L}{2}/u.test(content) &&
    !/^(?:[0-9]+(?:st|nd|rd|th)?|вообще|сейчас|дальше|другое|первое|второе|третье|wrong\b.*|next|new|going\s+on|(?:i|you|we|me|us)(?:\s.*)?|сонымен|жалпы)$/iu.test(content)
}

/** True when the message only makes sense together with the previous turn. */
export function isContextDependent(prompt: string): boolean {
  const text = String(prompt || "").trim()
  if (shortFollowUp(text)) return true
  if (!text || text.length > 140 || isConversationAcknowledgement(text)) return false
  const count = words(text).length
  if (count > 10) return false
  // “How’s it going?” contains a pronoun but is not about the previous topic.
  if (isCasualConversationTurn(text)) return isConversationalReaction(text)
  if (isUnderstandingCheck(text) || isContextEdit(text) || PREFERENCE_ONLY.test(text) || SEARCH_AGAIN.test(text) || NEWS_RECHECK.test(text)) return true
  if (TIME_ONLY.test(strip(text))) return true
  if (isBareContextTurn(text) || isNumberReaction(text) || RANK_FOLLOW_UP.test(normalizeColloquial(text))) return true
  if (CORRECTION.test(text)) {
    const correction = text.replace(CORRECTION, "").trim()
    return words(correction).length <= 4
  }
  if (FOLLOW_START.test(text)) {
    const rest = strip(text)
    if (hasStandaloneSubjectAfterOpener(rest)) return false
    return !QUESTION_WORD.test(rest) || !ownSubject(rest) || REFERENCE.test(rest)
  }
  if (ORDINAL_ONLY.test(text)) return true
  // Pronoun-led corrections often contain six to ten words and no question mark.
  if (/^(?:он|она|они|he|she|they|ол)(?!\p{L})/iu.test(text) && !ownSubject(text)) return true
  return count <= 5 && REFERENCE.test(text) && !ownSubject(text)
}

/** Factual follow-ups still need an answer and may need fresh evidence. */
export function isContextQuestion(prompt: string): boolean {
  const text = String(prompt || "").trim()
  const normalized = normalizeColloquial(strip(text))
  return TIME_ONLY.test(normalized) || QUESTION_START.test(normalized) || isNumberReaction(normalized) || RANK_FOLLOW_UP.test(normalized)
    || FOLLOW_START.test(text) && /\?$/u.test(text) && !TRANSFORM.test(text) && !isContextEdit(text) && !PREFERENCE_ONLY.test(text)
}

function previousUserQuestions(prompt: string, history: unknown): string[] {
  if (!Array.isArray(history)) return []
  const current = String(prompt || "").trim()
  const asked: string[] = []
  let skippedCurrent = false
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const turn = history[index] as Turn
    if (turn?.role !== "user" || typeof turn.content !== "string") continue
    // The dashboard appends media facts after a blank line; the question is the first part.
    const content = turn.content.split(/\n\n\[MALIK_/u)[0].trim()
    if (!content) continue
    if (!skippedCurrent && content === current) { skippedCurrent = true; continue }
    skippedCurrent = true
    asked.push(content.slice(0, 600))
    if (asked.length >= 64) break
  }
  return asked
}

export type ConversationFocus = {
  /** The latest message continues an earlier question. */
  followUp: boolean
  /** The earlier question it continues: the last one that stands on its own. */
  anchor: string
  /** What to search the web for. */
  searchText: string
  /** What decides the answer's shape (overview, head-to-head, ...). */
  shapeText: string
}

function strip(text: string) {
  return text.replace(FOLLOW_START, "").replace(/[?!.]+$/u, "").replace(/\s+/gu, " ").trim()
}

function refineSubject(text: string, subject: string, rest: string): string | undefined {
  if (LIFE_CORRECTION.test(text)) return `${subject} ${rest} проверить актуальный статус`.replace(/\s+/gu, " ").trim()
  if (SEARCH_AGAIN.test(text) || NEWS_RECHECK.test(text)) {
    const inheritedOptOut = new RegExp(NO_WEB.source, "giu")
    return subject.replace(inheritedOptOut, "").trim()
  }
  if (rest.match(TIME_SCOPE)) {
    return `${subject.replace(TIME_SCOPE, "").trim()} ${rest}`.replace(/\s+/gu, " ")
  }
  if (FOLLOW_START.test(text) && ENTITY.test(rest)) {
    const optOut = NO_WEB.exec(subject)?.[0]
    const previous = ROLE_OR_VERSION.exec(optOut ? subject.replace(optOut, "").trim() : subject)
    if (previous) return `${previous[1]}${rest}${optOut ? ` ${optOut}` : ""}`
    if (publicLookupRequest(optOut ? subject.replace(optOut, "").trim() : subject) && publicLookupRequest(rest)) {
      return `${rest}${optOut ? ` ${optOut}` : ""}`
    }
  }
}

export function conversationFocus(prompt: string, history: unknown): ConversationFocus {
  const text = String(prompt || "").trim()
  const plain: ConversationFocus = { followUp: false, anchor: "", searchText: text, shapeText: text }
  const last = Array.isArray(history) ? history.at(-1) : null
  const previous = Array.isArray(history) && last?.role === "user" && typeof last.content === "string" && last.content.trim() === text ? history.at(-2) : last
  const confirmed = previous?.role === "assistant" && typeof previous.content === "string" &&
    acceptsOffer(text, latestOffer(previous.content))
  if (!confirmed && !isConversationalReaction(text) && !isContextDependent(text)) return plain
  const earlier = previousUserQuestions(text, history)
  // In a chain («про второго президента» → «а третий?» → «а четвёртый?») the
  // subject comes from the last question that made sense on its own.
  const index = earlier.findIndex(question => !isCasualConversationTurn(question) && !isContextDependent(question))
  const anchor = (index >= 0 ? earlier[index] : earlier.find(question => !isCasualConversationTurn(question))) || ""
  if (!anchor) return plain
  if (confirmed || isConversationalReaction(text) || isUnderstandingCheck(text)) return { ...plain, followUp: true, anchor }
  const rest = strip(text)
  let subject = anchor.replace(/[?!.]+$/u, "")
  if (index > 0) {
    // Replay concrete edits to the subject, without stacking vague follow-ups.
    for (const turn of earlier.slice(0, Math.min(index, 8)).reverse()) subject = refineSubject(turn, subject, strip(turn)) || subject
  }
  const refined = refineSubject(text, subject, rest)
  const rank = RANK_FOLLOW_UP.test(normalizeColloquial(rest))
  // «а третий?» / «а Tesla?» swaps one part of the earlier question, so the
  // answer keeps its shape. «почему?» / «подробнее» asks something new about it.
  const substitution = !shortFollowUp(text) && FOLLOW_START.test(text) && !QUESTION_WORD.test(rest) && !isBareContextTurn(text)
  return {
    followUp: true,
    anchor,
    // «почему?», «подробнее» ask about the answer already given: no new search.
    searchText: shortFollowUp(text) ? text : (SEARCH_AGAIN.test(text) || NEWS_RECHECK.test(text)) ? `${refined || subject} ${text}`
      : isBareContextTurn(text) || isNumberReaction(text) || TRANSFORM.test(text) ? text
      : refined || (rest ? `${subject} ${rank ? normalizeColloquial(rest).replace(/сколько\s+месте\s+сто[ий]т/iu, "место в рейтинге") : rest}` : subject),
    shapeText: substitution ? `${anchor}\n${text}` : text,
  }
}

/** The instruction that keeps a follow-up on the conversation's subject. */
export function conversationFocusInstruction(prompt: string, focus: ConversationFocus): string {
  if (!focus.followUp || !focus.anchor) return ""
  const clip = (value: string) => value.replace(/\s+/gu, " ").trim().slice(0, 240)
  return [
    "CONVERSATION FOCUS:",
    `- The latest message «${clip(prompt)}» continues the conversation. The question it builds on was «${clip(focus.anchor)}».`,
    focus.searchText !== prompt ? `- Resolved topic for this turn: «${clip(focus.searchText)}».` : "",
    isConversationNudge(prompt) ? "- Conversational nudge: read the previous user question and assistant turn. If it failed or was unanswered, answer the pending question directly in chat. Otherwise clarify or continue naturally. Never look up the nudge as a name, repeat a completed answer, or restart a tool action." : isConversationalReaction(prompt) ? "- Conversation reaction: respond briefly and naturally. Do not look up the phrase, restart work, create an artifact, or repeat the previous answer." : "",
    isUnderstandingCheck(prompt) ? "- Check of understanding: briefly say what you understood from the latest exchange. Do not translate the phrase, restart an earlier task or treat this as a request for a lookup or a visual." : "",
    "- Resolve what it refers to (a person, an item, an ordinal such as «третий», «они», «он») from the conversation, then answer only the latest message about that subject.",
    isNumberReaction(prompt) ? "- This is a question about why the previous number seems small or large. Explain it with a meaningful comparison and show the scale. A standalone repetition of the number does not answer the question." : "",
    "- When the latest message changes the entity or time period, apply that change before answering. An earlier target is context, not a second request.",
    LIFE_CORRECTION.test(prompt.trim()) || NEWS_RECHECK.test(prompt.trim()) ? "- Treat the prior assistant claim as unverified. Recheck the subject against current independent sources before accepting or rejecting the correction; do not copy the prior answer." : "",
    "- Do not repeat or re-answer the earlier question. If the reference is genuinely ambiguous, take the most likely reading and name it in a few words.",
  ].filter(Boolean).join("\n")
}

