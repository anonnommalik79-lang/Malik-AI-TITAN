/**
 * Malik Montage brief: what the user asked for, read from a free-form request
 * in Russian, Kazakh or English. Pure and shared by the chat, API and tests.
 */
import { motionAspect } from "./motion-brief"

export type MontageAspect = "9:16" | "16:9" | "1:1"
export type MontageLocale = "ru-RU" | "kk-KZ" | "en-US"
export type MontageMood = "energetic" | "cinematic" | "calm" | "epic" | "tech" | "warm"
export type MontageStyle = "tiktok" | "apple" | "cinema" | "space" | "warm" | "clean"
export type MontageOperation = "assemble" | "animate" | "highlights" | "jumpcut" | "reframe" | "transitions" | "slowmo" | "reverse" | "freeze"

export type MontageBrief = {
  aspect: MontageAspect
  /** Requested length in seconds; undefined lets the planner decide from the material. */
  seconds?: number
  locale: MontageLocale
  voice: { gender: "male" | "female" | "auto" } | null
  captions: "tiktok" | "minimal" | "none"
  music: MontageMood | "none"
  realism: boolean
  style: MontageStyle
  watermark: { text: string } | null
  operations: MontageOperation[]
  topic: string
  /** A title the user asked for explicitly («заголовок «…»», «с надписью «…»»). */
  title?: string
}

const narration = /(?<!\p{L})(?:озвуч\p{L}*|голос\p{L}*|диктор\p{L}*|закадров\p{L}*|voice[ -]?over|voiced|narrat\p{L}*|дауыс\p{L}*|дыбыста\p{L}*)(?!\p{L})/iu
const noVoice = /(?:без\s+(?:голоса|озвучки|диктора)|(?:no|without)\s+(?:voice|narration|voice[ -]?over)|дауыссыз)/iu
const noMusic = /(?:без\s+(?:фоновой\s+)?музыки|(?:no|without)\s+music|музыкасыз)/iu
const noCaptions = /(?:без\s+(?:субтитров|титров|подписей)|(?:no|without)\s+(?:subtitles|captions)|субтитрсіз)/iu

export function montageLocale(text: string): MontageLocale {
  if (/(?:на\s+казахском|по[- ]казахски|қазақша|\bin kazakh\b)/iu.test(text)) return "kk-KZ"
  if (/(?:на\s+английском|по[- ]английски|\bin english\b|ағылшынша)/iu.test(text)) return "en-US"
  if (/(?:на\s+русском|по[- ]русски|\bin russian\b|орысша)/iu.test(text)) return "ru-RU"
  return /[әіңғүұқөһ]/iu.test(text) ? "kk-KZ" : /\p{Script=Cyrillic}/u.test(text) ? "ru-RU" : "en-US"
}

export function montageSeconds(text: string): number | undefined {
  const min = /(\d+(?:[.,]\d+)?)\s*(?:мин\p{L}*|minutes?|mins?|минут)(?![\p{L}\d])/iu.exec(text)
  const sec = /(\d{1,3})\s*(?:[-‑–]\s*)?(?:секунд\p{L}*|сек\.?|seconds?|secs?|s|с)(?![\p{L}\d])/iu.exec(text)
  let value = (min ? Number(min[1].replace(",", ".")) * 60 : 0) + (sec ? Number(sec[1]) : 0)
  if (!value && /(?:минут[ауы]|a minute|one minute|бір минут)/iu.test(text)) value = 60
  return value ? Math.max(5, Math.min(90, Math.round(value))) : undefined
}

export function montageAspect(text: string, uploadsLandscape = false): MontageAspect {
  if (/(?:вертикал\p{L}*|tiktok|тикток|reels|рилс|shorts|шортс|сторис|stories|9\s*:\s*16|тік)/iu.test(text)) return "9:16"
  if (/(?:горизонтал\p{L}*|youtube(?!\s*shorts)|ютуб(?!\s*шортс)|16\s*:\s*9|widescreen|landscape|көлденең)/iu.test(text)) return "16:9"
  if (/(?:квадрат\p{L}*|square|1\s*:\s*1|пост\s+в\s+instagram|шаршы)/iu.test(text)) return "1:1"
  const fromMotion = motionAspect(text)
  if (fromMotion === "16:9" || fromMotion === "1:1") return fromMotion
  return uploadsLandscape && !/(?:тикток|tiktok)/iu.test(text) ? "9:16" : "9:16"
}

function mood(text: string, style: MontageStyle): MontageMood | "none" {
  if (noMusic.test(text)) return "none"
  if (/(?:динамич\p{L}*|энергич\p{L}*|бодр\p{L}*|драйв\p{L}*|energetic|upbeat|hype|жылдам|серпінді)/iu.test(text)) return "energetic"
  if (/(?:спокойн\p{L}*|нежн\p{L}*|лирич\p{L}*|calm|chill|relax\p{L}*|баяу)/iu.test(text)) return "calm"
  if (/(?:эпич\p{L}*|мощн\p{L}*|epic|trailer|трейлер)/iu.test(text)) return "epic"
  if (/(?:технолог\p{L}*|tech|ai\b|ии\b|нейросет\p{L}*|стартап)/iu.test(text)) return "tech"
  if (/(?:тёпл\p{L}*|тепл\p{L}*|уютн\p{L}*|warm|cozy)/iu.test(text)) return "warm"
  return style === "apple" ? "calm" : style === "tiktok" ? "energetic" : style === "space" ? "cinematic" : "cinematic"
}

function style(text: string): MontageStyle {
  if (/(?:apple|эппл|эпл|в\s+стиле\s+openai|openai[- ]style|минималист\p{L}*|premium|премиальн\p{L}*)/iu.test(text)) return "apple"
  if (/(?:космос\p{L}*|космич\p{L}*|чёрн\p{L}*\s+дыр\p{L}*|черн\p{L}*\s+дыр\p{L}*|галактик\p{L}*|space|galaxy|black hole|ғарыш)/iu.test(text)) return "space"
  if (/(?:кино\p{L}*|кинематограф\p{L}*|cinematic|film\b|фильм)/iu.test(text)) return "cinema"
  if (/(?:tiktok|тикток|reels|рилс|shorts|шортс|динамич\p{L}*)/iu.test(text)) return "tiktok"
  if (/(?:тёпл\p{L}*|тепл\p{L}*|уютн\p{L}*|warm|cozy)/iu.test(text)) return "warm"
  return "tiktok"
}

function watermark(text: string) {
  const quoted = /(?:водян\p{L}*\s+знак\p{L}*|watermark|логотип\p{L}*|logo|су\s+белгісі)[^«"“]{0,24}[«"“]([^»"”\n]{1,40})[»"”]/iu.exec(text)
  if (quoted) return { text: quoted[1].trim() }
  if (/(?:водян\p{L}*\s+знак\p{L}*|watermark|су\s+белгісі)/iu.test(text)) return { text: "Malik AI" }
  return null
}

function operations(text: string): MontageOperation[] {
  const ops: MontageOperation[] = []
  const add = (op: MontageOperation, re: RegExp) => { if (re.test(text)) ops.push(op) }
  add("animate", /(?:оживи\p{L}*|анимируй\p{L}*|animate|bring\s+(?:the\s+)?photos?\s+to\s+life|жандандыр)/iu)
  add("highlights", /(?:лучш\p{L}*\s+момент\p{L}*|хайлайт\p{L}*|нарежь|highlights?|best\s+moments|үздік\s+сәт)/iu)
  add("jumpcut", /(?:паузы|пауз\b|jump[- ]?cuts?|джамп|убери\s+тишину|remove\s+(?:the\s+)?(?:pauses|silences?))/iu)
  add("reframe", /(?:сделай\s+(?:его\s+|её\s+|ее\s+|это\s+)?вертикальн\p{L}*|в\s+вертикал\p{L}*|переведи\s+в\s+вертикал\p{L}*|для\s+(?:tiktok|тиктока|тикток|reels|shorts)|make\s+it\s+vertical|reframe|tiktok\s+format)/iu)
  add("transitions", /(?:переход\p{L}*|transitions?|өтпе\p{L}*)/iu)
  add("slowmo", /(?:замедл\p{L}*|slow[- ]?mo\p{L}*|слоу[- ]?мо|speed\s+ramp|рамп)/iu)
  add("reverse", /(?:реверс\p{L}*|задом\s+наперёд|в\s+обратную\s+сторону|reverse)/iu)
  add("freeze", /(?:стоп[- ]?кадр\p{L}*|freeze[- ]?frame)/iu)
  if (!ops.length) ops.push("assemble")
  return ops
}

const commandWords = /(?:^|\s)(?:\/montage|сделай|создай|смонтируй|собери|склей|сгенерируй|нарежь|оживи|make|create|edit|cut|build|produce|жаса|құрастыр)(?=\s|$|[,.:!])/giu
const fillerWords = /(?:видео|ролик\p{L}*|клип|монтаж\p{L}*|из\s+(?:этих|моих)\s+(?:фото|видео|файлов|кадров)|video|clip|montage|reel|бейне\p{L}*|для\s+меня|пожалуйста|please)/giu

export function montageTopic(text: string): string {
  const cleaned = text
    .replace(commandWords, " ")
    .replace(/\d+\s*(?:секунд\p{L}*|сек\.?|seconds?|s|мин\p{L}*|minutes?)/giu, " ")
    .replace(/(?:водян\p{L}*\s+знак\p{L}*|watermark|логотип\p{L}*)\s*[«"“][^»"”]*[»"”]/giu, " ")
    .replace(/(?:под\s+музык\p{L}*|с\s+переход\p{L}*|с\s+субтитр\p{L}*|с\s+водян\p{L}*\s+знак\p{L}*|glow[- ]?текст\p{L}*|динамичн\p{L}*|красив\p{L}*|крут\p{L}*|эт(?:и|о|от|у|ого)\b|мои\b|из\b|для\s+(?:tiktok|тиктока|тикток|reels|shorts))/giu, " ")
    .replace(fillerWords, " ")
    .replace(/(?:в\s+стиле\s+\S+|9\s*:\s*16|16\s*:\s*9|1\s*:\s*1|вертикальн\p{L}*|горизонтальн\p{L}*|с\s+озвучк\p{L}*|мужск\p{L}*\s+голос\p{L}*|женск\p{L}*\s+голос\p{L}*|реалистичн\p{L}*|фотореалистичн\p{L}*|субтитр\p{L}*|музык\p{L}*)/giu, " ")
    .replace(/(?:^|\s)(?:про|о|об|about|on|туралы)(?=\s)/giu, " ")
    .replace(/[,;:.!?]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  return cleaned.slice(0, 160)
}

export function montageBrief(text: string, uploads: { kind: "image" | "video"; width?: number; height?: number }[] = []): MontageBrief {
  const st = style(text)
  const voiceAsked = narration.test(text) && !noVoice.test(text)
  const gender = /(?:мужск\p{L}*|male\b|ер\s+адам)/iu.test(text) ? "male" : /(?:женск\p{L}*|female\b|әйел)/iu.test(text) ? "female" : "auto"
  const landscape = uploads.some(u => (u.width || 0) > (u.height || 0) * 1.15)
  const aspect = montageAspect(text, landscape)
  const captions = noCaptions.test(text) ? "none"
    : /(?:субтитр\p{L}*|subtitles?|captions?|титр\p{L}*)/iu.test(text) || voiceAsked || aspect === "9:16" ? "tiktok" : "minimal"
  return {
    aspect,
    seconds: montageSeconds(text),
    locale: montageLocale(text),
    voice: voiceAsked ? { gender } : null,
    captions,
    music: mood(text, st),
    realism: uploads.length === 0 ? !/(?:мультяшн\p{L}*|cartoon|аниме|anime|2d|векторн\p{L}*)/iu.test(text) : false,
    style: st,
    watermark: watermark(text),
    operations: operations(text),
    topic: montageTopic(text),
    title: /(?:заголов\p{L}*|надпис\p{L}*|названи\p{L}*|титр\p{L}*|title|heading)\s*[:—-]?\s*[«"“]([^»"”\r\n]{1,60})[»"”]/iu.exec(text)?.[1]?.trim(),
  }
}

export const MONTAGE_SIZES: Record<MontageAspect, { width: number; height: number }> = {
  "9:16": { width: 720, height: 1280 },
  "16:9": { width: 1280, height: 720 },
  "1:1": { width: 720, height: 720 },
}
