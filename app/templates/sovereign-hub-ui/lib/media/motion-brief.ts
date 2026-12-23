export const MOTION_ASPECTS = ["9:16", "16:9", "1:1", "4:3", "21:9"] as const
export type MotionAspect = typeof MOTION_ASPECTS[number]
export type MotionLocale = "en-US" | "en-GB" | "ru-RU" | "kk-KZ"
export type MotionNarrator = "female" | "male" | "auto"
export type MotionNarration = {
  locale: MotionLocale
  voice: MotionNarrator
  pace: number
  captions: "none" | "minimal" | "cinematic" | "shorts" | "karaoke"
}
export type MotionBrief = {
  aspect: MotionAspect
  titles: boolean
  music: boolean
  scoreRequested: boolean
  realism?: true
  narration?: MotionNarration
}

const narrationWords = /(?<!\p{L})(?:озвуч\p{L}*|закадров\p{L}*\s+голос\p{L}*|диктор\p{L}*|voice[ -]?over|narrat(?:ion|or|e|ed|ing)|spoken narration|дыбыста\p{L}*|дауыста\p{L}*)(?!\p{L})/iu
// Direct requests for a voice need not contain the technical word "narration".
// Use phrases rather than a bare "voice"/"голос" (a voice assistant or vote is not a narrator).
const explicitVoice = /(?<!\p{L})(?:только\s+голос|с\s+голосом|(?:женск|мужск)\p{L}*\s+голос\p{L}*|голос\p{L}*\s+за\s+кадром|voice\s+only|(?:female|male|british|russian|kazakh|english)\s+voice|(?:әйел|ер\s+адамның)\s+дауысы)(?!\p{L})/iu
const noNarration = /(?:без\s+(?:диктор\p{L}*|озвуч\p{L}*|(?:(?:закадрового|мужского|женского)\s+)?голоса)|не\s+озвучивай(?:те)?(?!\p{L})|(?:диктор|озвучка|голос)\s+не\s+(?:нуж(?:ен|на)|требуется)(?!\p{L})|(?:no|without)\s+(?:(?:a\s+)?(?:(?:female|male)\s+)?voice(?:[ -]?over)?(?!\p{L})|narration|narrator|speech)|дикторсыз|дауыссыз)/iu
const noSound = /(?:без\s+звук\p{L}*|\b(?:silent video|no sound|no audio|without (?:any )?(?:sound|audio))\b|дыбыссыз)/iu
const noText = /(?:без\s+(?:(?:любых|всех)\s+)?(?:текста|надписей|титров)|\b(?:no|without) (?:any )?(?:on[ -]screen )?(?:text|titles|lettering)\b|мәтінсіз|жазусыз)/iu
const noCaptions = /(?:без\s+субтитр\p{L}*|\b(?:no|without) (?:captions|subtitles)\b|субтитрсіз)/iu
const noMusic = /(?:без\s+(?:(?:фоновой|любой)\s+)?музык\p{L}*|только\s+(?:голос|диктор)|\b(?:no|without) (?:background )?music\b|\bvoice only\b|музыкасыз)/iu
const requestsScore = /(?:музык\p{L}*|саундтрек|\b(?:music|soundtrack|score)\b|әуен|музыка)/iu

export function motionAspect(prompt: string): MotionAspect {
  const match = /(?<!\d)(9\s*:\s*16|16\s*:\s*9|1\s*:\s*1|4\s*:\s*3|21\s*:\s*9)(?!\d)/u.exec(prompt)
  if (match) return match[1].replace(/\s/gu, "") as MotionAspect
  if (/(?:\b(?:landscape|widescreen)\b|горизонтальн\p{L}*|1920\s*[×xх]\s*1080|көлденең)/iu.test(prompt)) return "16:9"
  if (/(?:\bsquare\b|квадратн\p{L}*|шаршы)/iu.test(prompt)) return "1:1"
  return "9:16"
}

function narrationLocale(prompt: string): MotionLocale {
  if (/\b(?:en-gb|british english|british (?:(?:female|male) )?(?:voice|narrator|accent))\b|британск\p{L}*\s+акцент/iu.test(prompt)) return "en-GB"
  if (/\b(?:kk-kz|kazakh(?:-language)?)\b|по[- ]казахски|на\s+казахском|казахск(?:ая|ую|ой)\s+(?:озвуч|речь)|қазақша|қазақ\s+тілінде/iu.test(prompt)) return "kk-KZ"
  if (/\b(?:ru-ru|russian(?:-language)?)\b|по[- ]русски|на\s+русском|русск(?:ая|ую|ой)\s+(?:озвуч|речь)|орысша|орыс\s+тілінде/iu.test(prompt)) return "ru-RU"
  if (/\b(?:en-us|english(?:-language)?)\b|по[- ]английски|на\s+английском|ағылшынша|ағылшын\s+тілінде/iu.test(prompt)) return "en-US"
  return /[әіңғүұқөһ]/iu.test(prompt) ? "kk-KZ" : /\p{Script=Cyrillic}/u.test(prompt) ? "ru-RU" : "en-US"
}

export function motionBrief(prompt: string, aspect?: MotionAspect): MotionBrief {
  const quiet = noSound.test(prompt)
  const titles = !noText.test(prompt)
  const music = !quiet && !noMusic.test(prompt)
  const brief: MotionBrief = { aspect: aspect ?? motionAspect(prompt), titles, music, scoreRequested: music && requestsScore.test(prompt) }
  if (/(?:фотореал\p{L}*|реалистич\p{L}*|photorealis\p{L}*|photo-real\p{L}*|realistic CGI|шынайы\s+(?:көрініс|бейне))/iu.test(prompt)
    && !/(?:без\s+фотореализма|without\s+photorealism)/iu.test(prompt)) brief.realism = true
  const revision = lastVoiceRevision(prompt)
  if (quiet || revision === "off" || !revision && (noNarration.test(prompt) || !(narrationWords.test(prompt) || explicitVoice.test(prompt)))) return brief
  // A subject's gender ("female astronaut") is not the narrator's gender.
  const englishVoice = /\b(female|male)\s+(?:voice(?:[ -]?over)?|narrator|narration)\b/iu.exec(prompt)?.[1]?.toLowerCase()
  const voice = englishVoice === "female" || englishVoice === "male" ? englishVoice : /(?:женск\p{L}*\s+(?:голос|диктор)|диктор[- ]женщин\p{L}*|\bfemale\b|әйел\s+дауысы)/iu.test(prompt) ? "female"
    : /(?:мужск\p{L}*\s+(?:голос|диктор)|диктор[- ]мужчин\p{L}*|\bmale\b|ер\s+адамның\s+дауысы)/iu.test(prompt) ? "male" : "auto"
  const pace = /(?:эпич\p{L}*|документальн\p{L}*|спокойн\p{L}*|\b(?:calm|documentary|epic)\b|баяу)/iu.test(prompt) ? 0.94
    : /(?:энергич\p{L}*|динамич\p{L}*|\b(?:energetic|shorts|news)\b|жылдам)/iu.test(prompt) ? 1.09 : 1
  const captions = !titles || noCaptions.test(prompt) ? "none"
    : /(?:караоке|пословн\p{L}*|word[ -]by[ -]word|word[ -]level|\bkaraoke\b|сөзбе-сөз)/iu.test(prompt) ? "karaoke"
    : /(?:\b(?:shorts|tiktok|reels)\b|вертикальн\p{L}*\s+клип)/iu.test(prompt) ? "shorts"
    : /(?:кинематограф|документальн|\b(?:cinematic|documentary)\b|деректі)/iu.test(prompt) ? "cinematic" : "minimal"
  const locale = revision && revision !== "available" ? revision : narrationLocale(prompt)
  return { ...brief, narration: { locale, voice, pace, captions } }
}

// Only a completed instruction modifies a prior render. A question about the
// service, a different subject, or a refusal stays in the conversation.
const voiceChange = /^(?:(?:ну|да|ок(?:ей)?|тогда|ладно|давай|хорошо|но|только|ok|then|please)[,\s]+){0,4}(?:(?:с?делай|продолжай|попробуй|используй|выбери|бери|возьми|use|try|make it)[,\s]+)?(.{1,105}?)\s*[.!…]*$/iu
const availableVoice = /^(?:(?:с\s+)?(?:люб\p{L}*|доступн\p{L}*|друг\p{L}*)(?:\s+доступн\p{L}*)?\s+(?:озвучк\p{L}*|голос\p{L}*)|(?:озвучк\p{L}*|голос\p{L}*)[,\s]+(?:какая|какой|что|которая|который|любая|любой)[,\s]+(?:есть|доступн\p{L}*)|(?:any|another|whatever)\s+(?:available\s+)?(?:voice|voiceover)(?:\s+is available)?)(?:[,\s]+(?:и\s+)?(?:(?:(?:на|в)\s+)?(?:ней|нем|нём|том|том языке|такой|ей|им)\s+)?(?:с?делай|озвучь|продолжай))?$/iu
export function motionVoiceRevision(input: string): "available" | "off" | MotionLocale | undefined {
  if (input.length > 200 || /[?\n]/u.test(input)) return
  const body = voiceChange.exec(input.trim())?.[1]
  if (!body) return
  if (/^(?:без (?:озвучки|диктора|голоса)|without (?:voiceover|narration)|no voiceover|дауыссыз)$/iu.test(body)) return "off"
  if (availableVoice.test(body) &&
      (/(?:с?делай|продолжай|возьми|выбери|используй|бери|попробуй|озвучь|давай|люб\p{L}*|use|try|any)/iu.test(input))) return "available"
  if (/^(?:с\s+)?(?:озвучк\p{L}*|озвучь|voiceover)\s+(?:на\s+(?:казахском|английском|русском)|по[- ](?:казахски|английски|русски)|in (?:english|kazakh|russian))$/iu.test(body)) return narrationLocale(body)
}

const voiceEditPrefix = "\nУточнение озвучки: "

export function withVoiceRevision(prompt: string, change: string) {
  const start = prompt.lastIndexOf(voiceEditPrefix)
  const base = start < 0 ? prompt : prompt.slice(0, start)
  const suffix = voiceEditPrefix + change
  return base.slice(0, 1600 - suffix.length) + suffix
}

export function lastVoiceRevision(prompt: string) {
  const start = prompt.lastIndexOf(voiceEditPrefix)
  return start >= 0 ? motionVoiceRevision(prompt.slice(start + voiceEditPrefix.length)) : undefined
}

/** Select before storyboarding so the script and spoken language agree. */
export function selectMotionLocale(preferred: MotionLocale, available: readonly MotionLocale[]) {
  return available.find(locale => locale === preferred)
    ?? available.find(locale => locale.slice(0, 2) === preferred.slice(0, 2))
    ?? available[0]
}
