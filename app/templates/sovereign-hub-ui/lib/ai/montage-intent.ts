/**
 * Chat routing for Malik Montage. Pure; shared by the dashboard and tests.
 *
 * - Attached photos/videos + "смонтируй / сделай ролик / склей / оживи фото /
 *   нарежь / сделай вертикальным" -> a new montage, WITH the attachments.
 * - A realistic, narrated or promo video about a topic -> a new montage.
 * - "Видео кодом" / Malik Motion stays in Motion (code-video-intent).
 * - Questions ("как смонтировать видео?") get a text answer, no render.
 * - Short phrases after a finished montage ("короче", "другую музыку") edit it.
 */
import { montageEditKinds } from "../media/montage-edit"

type Turn = { role: string; content: string; generatedMedia?: { kind?: string; provider?: string; montageProjectId?: string; status?: string } }
export type MontageIntent = { kind: "create"; request: string } | { kind: "edit"; request: string; projectId: string }

const slash = /^\/(?:montage|монтаж)(?:\s|$)/iu
const question = /^(?:(?:а|ну|скажи|подскажи)\s*,?\s*)?(?:как\s+(?:мне\s+)?(?:смонтировать|сделать|склеить|нарезать|оживить|монтировать|добавить|убрать)|можешь\s+ли|ты\s+(?:можешь|умеешь|сможешь)|(?:можно|можешь|умеешь|сможешь)\s+ли\b|что\s+такое|зачем|почему|сколько\s+стоит|какие?\s+(?:программ|приложени)|how\s+(?:do|can|to|should)|can\s+you|could\s+you|what\s+is|why|қалай)/iu
const questionMark = /\?\s*$/u
const codeMethod = /(?:кодом|через\s+код|с\s+помощью\s+кода|malik\s+motion|procedural|programmatic|\bskia\b|\bmanim\b|код\s+арқылы|(?:using|with|via)\s+code)/iu
const verb = /(?:^|[^\p{L}])(?:смонтируй\p{L}*|монтируй\p{L}*|склей\p{L}*|склеить|нарежь\p{L}*|оживи\p{L}*|собери\p{L}*|сделай\p{L}*|создай\p{L}*|сгенерируй\p{L}*|сними\p{L}*|переведи|превратить|преврати|make|create|edit|cut|stitch|turn|combine|assemble|animate|produce|жаса\p{L}*|құрастыр\p{L}*)(?=[^\p{L}]|$)/iu
const video = /(?:видео\p{L}*|ролик\p{L}*|клип\p{L}*|монтаж\p{L}*|рилс\p{L}*|reels?\b|shorts?\b|tiktok|тикток\p{L}*|слайд-?шоу|slideshow|video|clip|montage|бейне\p{L}*)/iu
const editVerbs = /(?:смонтируй|монтаж|склей|нарежь|оживи|переход\p{L}*|субтитр\p{L}*|под\s+музык\p{L}*|вертикальн\p{L}*|для\s+(?:tiktok|тиктока|reels|shorts)|jump[- ]?cut|паузы|лучшие\s+моменты|highlights?|stitch|transitions?|subtitles?|captions?|slow[- ]?mo|замедл\p{L}*|стоп[- ]?кадр|реверс)/iu
const fromMaterial = /(?:из\s+(?:этих|моих|этого|моего|них|фото|видео|кадров|файлов)|these\s+(?:photos|pictures|videos|clips)|my\s+(?:photos|videos|clips)|from\s+(?:these|my))/iu
const topicMarkers = /(?:реалистичн\p{L}*|фотореал\p{L}*|realistic|photoreal\p{L}*|озвучк\p{L}*|озвучь\p{L}*|с\s+голосом|голос\p{L}*\s+диктор\p{L}*|мужск\p{L}*\s+голос|женск\p{L}*\s+голос|voice[- ]?over|narrat\p{L}*|промо\p{L}*|promo\b|в\s+стиле\s+(?:apple|эпл|эппл|openai)|apple[- ]style|для\s+(?:tiktok|тиктока|тикток|reels|рилс|shorts|youtube)|с\s+субтитр\p{L}*|субтитрами|with\s+(?:subtitles|captions)|трейлер|trailer|документальн\p{L}*|documentary|монтаж\p{L}*|смонтируй\p{L}*|\d+\s*(?:сек\p{L}*|s\b|seconds?)\s*,?\s*(?:с\s+)?(?:озвучк|голос|субтитр))/iu

export function isMontageQuestion(text: string) {
  const t = text.trim()
  return (question.test(t) || questionMark.test(t) && !slash.test(t)) && !/^(?:сделай|создай|смонтируй|make|create)\b/iu.test(t)
}

export function resolveMontage(text: string, context: { attachmentKinds?: string[]; history?: readonly Turn[] } = {}): MontageIntent | null {
  const t = text.trim()
  if (!t || t.length > 4000) return null
  const media = (context.attachmentKinds || []).filter(kind => kind === "image" || kind === "video")
  if (slash.test(t)) return { kind: "create", request: t.replace(slash, "").trim() || "Смонтируй динамичный ролик" }
  if (isMontageQuestion(t)) return null
  // Follow-up edits of the last montage in this chat.
  const last = [...(context.history || [])].reverse().find(turn => turn.role === "assistant" && turn.generatedMedia?.kind === "video")
  const projectId = last?.generatedMedia?.provider === "Malik Montage" ? last.generatedMedia.montageProjectId : undefined
  if (projectId && montageEditKinds(t).length && t.length <= 240 && !(video.test(t) && verb.test(t) && media.length > 1)) {
    return { kind: "edit", request: t, projectId }
  }
  if (media.length) {
    if (codeMethod.test(t)) return null
    if (editVerbs.test(t) || (verb.test(t) && video.test(t)) || fromMaterial.test(t) && video.test(t)) return { kind: "create", request: t }
    return null
  }
  if (codeMethod.test(t)) return null
  if (verb.test(t) && video.test(t) && topicMarkers.test(t)) return { kind: "create", request: t }
  return null
}
