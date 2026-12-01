import { actionableRequest, primaryNonMediaArtifact } from "../ai/artifact-intent"
import { isExplicitVideoGenerationRequest, repairMixedScript } from "../ai/image-intent"

const COMMAND = /^\/(?:code-video|video|видео)(?=$|[\s:])\s*:?\s*/iu
const OTHER_COMMAND = /^\s*\//
const QUESTION = /^(?:как|почему|зачем|что\s+такое|объясни|расскажи|покажи\s+как|сравни|проанализируй|посмотри|why|how|what|explain|tell\s+me|compare|analy[sz]e|қалай|түсіндір)(?=\s|[,?.:!]|$)/iu
const BROWSER_VIDEO = /(?<!\p{L})(?:видео|видеоролик\p{L}*|ролик\p{L}*|mp4|video|reel|trailer|бейне\p{L}*|анимаци\p{L}*|animation)(?!\p{L})/iu
const MAKE = /(?<!\p{L})(?:собери|сними|смонтируй|оживи|рендери|сгенерируй|создай|сделай|сделаешь|можешь\s+сделать|создать|сделать|хочу|нужен|нужно|render|make|create|produce|generate|animate|жаса\p{L}*|керек)(?!\p{L})/iu
const GUIDE = /^(?:напиши|дай|подготовь|составь|сделай|создай|write|give|create|make)\s+(?:(?:мне|me|an?|the)\s+)*(?:бизнес|стартап|business|startup|промпт|инструкци\p{L}*|гайд|сценарий|план|обложк\p{L}*|превью|prompt|tutorial|guide|thumbnail|script|storyboard)(?!\p{L})/iu
const REVISION = /^(?:(?:теперь|тогда|давай|now|please)\s+)?(?:(?:крупнее|мельче|быстрее|медленнее|ярче|темнее)\s+(?:текст|титры|анимаци\p{L}*|переход\p{L}*)|(?:замени|измени|поправь|перепиши|обнови|сделай|сократи|продли|добавь|убери|увеличь|уменьши|change|replace|edit|make|shorten|extend|add|remove|increase|decrease|өзгерт\p{L}*)(?!\p{L})[^?\n]{0,130}(?:сцен\p{L}*|кадр\p{L}*|текст\p{L}*|титр\p{L}*|анимаци\p{L}*|переход\p{L}*|длительность|хронометраж|(?:scene|frame|caption|text|animation|transition|duration)\b))/iu
const NO_VIDEO = /(?:не\s+(?:(?:надо|нужно|хочу|прошу)\s+)?(?:создавай|делай|создавать|делать|генерируй|генерировать|сгенерировать)\s+(?:мне\s+)?(?:видео|ролик)|(?:don't|do not)\s+(?:make|generate|create|render)\s+(?:a\s+)?(?:video|clip)|только\s+текст|text\s+only)/iu
const IMAGE_FIRST = /^(?:(?:теперь|then|please|пожалуйста)\s+)?(?:сделай|создай|нарисуй|сгенерируй|draw|create|generate|make)\s+(?:(?:мне|me|an?|the)\s+)*(?:фото|картин\p{L}*|изображени\p{L}*|постер|image|photo|poster|picture)(?!\p{L})/iu

export function routeCodeVideo(input: string, options: { selected?: boolean; hasProject?: boolean } = {}) {
  const text = repairMixedScript(input.trim())
  if (options.selected || COMMAND.test(text)) return { prompt: input.trim().replace(COMMAND, ""), edit: options.hasProject === true && REVISION.test(text.replace(COMMAND, "")) }
  if (OTHER_COMMAND.test(text) || !text || QUESTION.test(text) || NO_VIDEO.test(text) || GUIDE.test(text)) return null
  if (IMAGE_FIRST.test(text)) return null
  if (options.hasProject && REVISION.test(text) && !primaryNonMediaArtifact(text)) return { prompt: input.trim(), edit: true }
  const request = actionableRequest(text)
  const artifact = primaryNonMediaArtifact(request)
  if (artifact && !(artifact === "code" && /(?:\bmp4\b|видео\s+кодом|video\s+(?:from|with)\s+code)/iu.test(request))) return null
  const video = BROWSER_VIDEO.exec(request)
  const verb = MAKE.exec(request)
  const visualAnimation = video && /(?:анимаци\p{L}*|animation)/iu.test(video[0])
  if (visualAnimation && /(?:\b(?:css|html|react|website|button|loader|svg)\b|сайт\p{L}*|кнопк\p{L}*|лоадер\p{L}*)/iu.test(request) && !/\bmp4\b/iu.test(request)) return null
  if (isExplicitVideoGenerationRequest(request) || (verb && video && !/(?:сценарий|промпт|сценария|код\s+для|script\s+for|prompt\s+for|code\s+for)(?!\p{L})/iu.test(request.slice(0, video.index)))) {
    return { prompt: input.trim(), edit: false }
  }
  return null
}

export function requestedVideoSettings(text: string) {
  const aspect = /(?<!\d)(9\s*:\s*16|16\s*:\s*9|1\s*:\s*1)(?!\d)/u.exec(text)?.[1]?.replace(/\s/gu, "")
  const seconds = /(?<![\d:])(\d{1,3})(?:[.,](\d))?\s*(?:сек(?:унд\p{L}*)?|с|seconds?|secs?|s|секундқа)(?![\p{L}\d])/iu.exec(text)
  return { aspect, duration: seconds ? Number(seconds[1] + (seconds[2] ? "." + seconds[2] : "")) : undefined }
}
