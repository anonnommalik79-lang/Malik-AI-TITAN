import { actionableRequest } from "../ai/artifact-intent"
import { sentenceFormat } from "../ai/sentence-format"
import { isScreenshotNavigation } from "../ai/screenshot-tutorial"
import { isUnderstandingCheck, normalizeColloquial } from "../ai/colloquial"
import { withoutChatGreeting } from "../ai/question-shape"
import { referenceBrandAsset } from "../media/reference-brand-assets"


const GREETING = /^(?:привет\p{L}*|салам\p{L}*|сәлем\p{L}*|здравствуй\p{L}*|здоров\p{L}*|хай|ассалам\p{L}*|добр\p{L}+\s+(?:утро|день|вечер)|hi|hello|hey|yo)(?:[\s,!.?)]|$)/iu
const SMALL_TALK = /^(?:как\s+(?:дела|ты|сам|жизнь)|спасибо|благодарю|рахмет|ок(?:ей)?|понял|ясно|хорошо|отлично|супер|класс|thanks|thank you|ok(?:ay)?|cool|nice|great)[\s,!.?)]*$/iu
const PLAIN_ONLY = /(?:без\s+(?:визуал|графи|таблиц|карточ|оформлен)\p{L}*|только\s+текст\p{L}*|просто\s+текст\p{L}*|обычным\s+текстом|plain\s+text|text\s+only|no\s+(?:visuals?|charts?|tables?)|тек\s+мәтін\p{L}*|кестесіз|графиксіз)/iu
const NO_PHOTOS = /(?:без\s+(?:картин|фото|изображен)\p{L}*|не\s+(?:добавляй|показывай|ищи)\s+(?:фото|изображени|картин)\p{L}*|\b(?:no|without)\s+(?:photos?|pictures?|images?)\b|суретсіз|фотосыз)/iu
const PLAIN_TASK_OPENING = /^(?:переведи\p{L}*|переведите|перефразируй\p{L}*|translate|paraphrase|(?:мәтінді\s+)?аудар\p{L}*)(?!\p{L})/iu

// A chart-only veto does not forbid the requested table, diagram or photographs.
const CHART_OPT_OUT = /(?:(?<![\p{L}\p{N}_])(?:do\s+not|don['’]t|never)\s+(?:draw|plot|create|show|render|add|make|include|generate)\s+(?:(?:a|an|the|any|me)\s+){0,3}(?:charts?|plots?|graphs?)\b|(?<![\p{L}\p{N}_])не\s+(?:строй|построй|рисуй|нарисуй|создавай|сделай|делай|показывай|покажи|добавляй|добавь)\s+(?:мне\s+)?(?:график|диаграмм)\p{L}*|(?:график|диаграмма)\p{L}*\s+(?:салма|жасама|көрсетпе)\p{L}*)/iu
export function chartDeclinedByUser(prompt: string): boolean {
  return CHART_OPT_OUT.test(actionableRequest(prompt))
}

const SOFTWARE_IDENTITY_PREFIX = /^(?:(?:что\s+такое|(?:ты\s+)?знаешь(?:\s+про)?|расскажи(?:\s+мне)?\s+(?:про|о|об)|what\s+is|do\s+you\s+know(?:\s+about)?|tell\s+me\s+about)\s+)?/iu
const SOFTWARE_FEATURE = /^(?:chat\s*gpt|gpt|open\s*ai|чат\s*гпт|гпт)\s+(?:dots|дотс)$/iu

/** Identity and understanding checks ask for an answer, not a stock image. */
export function ordinaryConversationVisualVeto(prompt: string): boolean {
  const text = normalizeColloquial(withoutChatGreeting(prompt)).replace(/[\x60«»“”"]/gu, "")
  if (isUnderstandingCheck(text)) return true
  const subject = text.replace(SOFTWARE_IDENTITY_PREFIX, "").replace(/[?!.…\s]*$/u, "").replace(/\s+деген\s+не$/iu, "").trim()
  return SOFTWARE_FEATURE.test(subject) || Boolean(referenceBrandAsset(subject))
}

/** Hard modality constraints, used before generation and again at rendering. */
export function plainVisualReason(prompt: string): string | undefined {
  const text = actionableRequest(prompt).replace(/\s+/gu, " ").trim()
  if (sentenceFormat(text) || PLAIN_ONLY.test(text)) return "user asked for plain text"
  if (PLAIN_TASK_OPENING.test(text)) return "text task"
  if (SMALL_TALK.test(text) || ordinaryConversationVisualVeto(prompt)) return "conversation without visuals"
  const greeting = GREETING.exec(text)
  if (greeting && /^(?:[,!.?)]|\s)*$/u.test(text.slice(greeting[0].length))) return "greeting"
  return undefined
}
export function visualPhotosAllowed(prompt: string, hasAttachment = false): boolean {
  return !hasAttachment && !plainVisualReason(prompt) && !NO_PHOTOS.test(actionableRequest(prompt)) && !isScreenshotNavigation(prompt)
}
