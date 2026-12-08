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

const narrationWords = /(?<!\p{L})(?:озвуч\p{L}*|закадров\p{L}*\s+голос\p{L}*|с\s+(?:(?:рус+к\p{L}*|мужск\p{L}*|женск\p{L}*)\s+)?голосом|диктор\p{L}*|voice[ -]?over|narrat(?:ion|or|e|ed|ing)|spoken narration|дыбыста\p{L}*|дауыста\p{L}*)(?!\p{L})/iu
const noNarration = /(?:без\s+(?:(?:любого|закадрового)\s+)?(?:диктор\p{L}*|озвуч\p{L}*|голоса)|(?:no|without)\s+(?:voice[ -]?over|narration|narrator|speech)|дикторсыз|дауыссыз)/iu
const noSound = /(?:без\s+звук\p{L}*|\b(?:silent video|no sound|no audio|without (?:any )?(?:sound|audio))\b|дыбыссыз)/iu
const noText = /(?:без\s+(?:(?:любых|всех)\s+)?(?:текста|надписей)|\b(?:no|without) (?:any )?(?:on[ -]screen )?(?:text|titles|lettering)\b|мәтінсіз|жазусыз)/iu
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
  if (/\b(?:en-gb|british english|british (?:voice|narrator|accent))\b|британск\p{L}*\s+акцент/iu.test(prompt)) return "en-GB"
  if (/\b(?:kk-kz|kazakh(?:-language)?)\b|по[- ]казахски|на\s+казахском|казахск(?:ая|ую|ой)\s+(?:озвуч|речь)|қазақша|қазақ\s+тілінде/iu.test(prompt)) return "kk-KZ"
  if (/\b(?:ru-ru|russian(?:-language)?)\b|по[- ]рус+ки|на\s+рус+ком|рус+кого\s+языка|рус+к(?:ая|ую|ой)\s+(?:озвуч|речь)|рус+ким\s+голосом|орысша|орыс\s+тілінде/iu.test(prompt)) return "ru-RU"
  if (/\b(?:en-us|english(?:-language)?)\b|по[- ]английски|на\s+английском|ағылшынша|ағылшын\s+тілінде/iu.test(prompt)) return "en-US"
  return /[әіңғүұқөһ]/iu.test(prompt) ? "kk-KZ" : /\p{Script=Cyrillic}/u.test(prompt) ? "ru-RU" : "en-US"
}

function storyTitle(prompt: string): string {
  return prompt.normalize("NFC")
    .replace(/^\s*(?:(?:сделай|создай|нарисуй)\s+)?(?:видео|ролик|анимацию)(?!\p{L})\s*(?:кодом\s*)?(?:про\s+|о\s+|[:—–]\s*)?/iu, "")
    .trim().replace(/^[«"“]\s*|[.!]+$/gu, "").replace(/\s*[»"”]$/u, "").trim()
}

// Only the unqualified mission title; a request about mission control or a
// rocket model may legitimately have no lunar surface scene.
export function isBareApolloLandingTitle(prompt: string): boolean {
  return /^(?:apollo|аполлон)[\s\p{Dash_Punctuation}]+11$/iu.test(storyTitle(prompt))
}

// A short title with a story beat is a valid brief, not a request for a
// title card. Explicit continuous shots, logo loops and diagrams opt out.
export function motionStoryMinimum(prompt: string, duration: number): number {
  if (duration < 6) return 0
  if (/\b(?:single shot|one shot|one take|seamless loop|logo reveal|diagram)\b|один\s+(?:непрерывн(?:ый|ым)\s+)?(?:кадр|план|дубль)|без\s+склеек|схем[ау]|петл[яю]|бір\s+кадр/iu.test(prompt)) return 0
  const titleBeat = /[:—–]\s*(?:начало|падение|возвращение|финал|путь|the beginning|the return|origin|finale|басталуы|оралуы)(?!\p{L})/iu
  const story = /(?<!\p{L})(?:сюжет\p{L}*|мини[- ]?фильм|расскажи\s+истори\p{L}*|история\s+про|трейлер\p{L}*|story\s+about|short\s+film|trailer|шағын\s+фильм|оқиға\s+туралы)(?!\p{L})/iu
  const title = storyTitle(prompt)
  const namedSubject = /^\p{L}[\p{L}-]{1,24}\s+(?:(?:the\s+)?(?:Great|Brave|Wise|Conqueror)|Велик(?:ий|ая|ого|ую|ом)|Мудр(?:ый|ая|ого|ую|ом)|Храбр(?:ый|ая|ого|ую|ом))$/iu
  const elidedSurname = /^\p{L}[\p{L}-]{1,24}\s+[dд]['’ʼ]\p{L}[\p{L}-]{1,24}$/iu
  return titleBeat.test(prompt) || story.test(prompt) || namedSubject.test(title) || elidedSurname.test(title) || isBareApolloLandingTitle(prompt)
    ? duration >= 9 ? 3 : 2
    : 0
}

export function motionBrief(prompt: string, aspect?: MotionAspect): MotionBrief {
  const quiet = noSound.test(prompt)
  const titles = !noText.test(prompt)
  const music = !quiet && !noMusic.test(prompt)
  const brief: MotionBrief = { aspect: aspect ?? motionAspect(prompt), titles, music, scoreRequested: music && requestsScore.test(prompt) }
  if (/(?:фотореал\p{L}*|реалистич\p{L}*|photorealis\p{L}*|photo-real\p{L}*|realistic CGI|шынайы\s+(?:көрініс|бейне))/iu.test(prompt)
    && !/(?:без\s+фотореализма|without\s+photorealism)/iu.test(prompt)) brief.realism = true
  if (quiet || noNarration.test(prompt) || !narrationWords.test(prompt)) return brief
  const voice = /(?:женск\p{L}*\s+(?:голос|диктор)|диктор[- ]женщин\p{L}*|\bfemale\b|әйел\s+дауысы)/iu.test(prompt) ? "female"
    : /(?:мужск\p{L}*\s+(?:голос|диктор)|диктор[- ]мужчин\p{L}*|\bmale\b|ер\s+адамның\s+дауысы)/iu.test(prompt) ? "male" : "auto"
  const pace = /(?:эпич\p{L}*|документальн\p{L}*|спокойн\p{L}*|\b(?:calm|documentary|epic)\b|баяу)/iu.test(prompt) ? 0.94
    : /(?:энергич\p{L}*|динамич\p{L}*|\b(?:energetic|shorts|news)\b|жылдам)/iu.test(prompt) ? 1.09 : 1
  const captions = !titles || noCaptions.test(prompt) ? "none"
    : /(?:караоке|пословн\p{L}*|word[ -]by[ -]word|word[ -]level|\bkaraoke\b|сөзбе-сөз)/iu.test(prompt) ? "karaoke"
    : /(?:\b(?:shorts|tiktok|reels)\b|вертикальн\p{L}*\s+клип)/iu.test(prompt) ? "shorts"
    : /(?:кинематограф|документальн|\b(?:cinematic|documentary)\b|деректі)/iu.test(prompt) ? "cinematic" : "minimal"
  return { ...brief, narration: { locale: narrationLocale(prompt), voice, pace, captions } }
}
