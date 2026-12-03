import { parseCoordinateMap } from "./coordinate-map"
import { plainVisualReason } from "./presentation-policy"
import { UI_FENCE, UI_VERSION } from "./protocol"

// Only a new, explicit coordinate plot with caller-supplied records. We do not
// resolve place names, use context from another chat or send location data out.
export function coordinateMapLanguage(question: string) {
  const header = question.trim().split(/\r?\n/u, 1)[0]
  if (header.length > 80 || plainVisualReason(header)) return null
  const ru = /^(?:(?:построй|покажи|сделай)\s+)?карт[ау]\s+по\s+координатам(?:\s+wgs\s*84)?\s*:?$/iu.test(header)
  const en = /^(?:(?:draw|show|plot|create)\s+(?:a\s+)?)?coordinate\s+map(?:\s+wgs\s*84)?\s*:?$/iu.test(header)
  const kk = /^(?:координаталар\s+картасы|координаталар\s+картасын\s+көрсет)(?:\s+wgs\s*84)?\s*:?$/iu.test(header)
  return en ? "en" as const : kk ? "kk" as const : ru ? "ru" as const : null
}

export function coordinateMapRequest(question: string) {
  const language = coordinateMapLanguage(question)
  if (!language || question.length > 3600 || plainVisualReason(question)) return null
  const rows = question.trim().split(/\r?\n/u).slice(1)
  const points = parseCoordinateMap(rows.join("\n"))
  return points ? { points, language } : null
}

export function coordinateMapAnswer(question: string) {
  const languageHint = coordinateMapLanguage(question)
  if (!languageHint || plainVisualReason(question)) return ""
  const data = coordinateMapRequest(question)
  if (!data) return languageHint === "en"
    ? "I couldn't validate the coordinates. Put each point on a new line as Name: latitude, longitude. Use WGS84 decimal degrees."
    : languageHint === "kk" ? "Координаталар тексерілмеді. Әр нүктені жаңа жолда Атауы: ендік, бойлық пішімінде жазыңыз. WGS84 ондық градусын қолданыңыз."
    : "Не смог проверить координаты. Перечисли точки по одной на строку в формате «Название: широта, долгота». Нужны десятичные градусы WGS84."
  const { points, language } = data
  const title = language === "en" ? "Coordinate map" : language === "kk" ? "Координаталар картасы" : "Карта по координатам"
  const intro = language === "en" ? "Only the supplied WGS84 points are shown. No map tiles or road routes."
    : language === "kk" ? "Берілген WGS84 нүктелері ғана көрсетілді. Карта қабаты мен жол бағдары жоқ."
    : "Показал только переданные точки WGS84. Картографической подложки и дорожных маршрутов нет."
  const block = { type: "coordinate-map", id: "user-coordinate-map", title, language, points }
  return intro + "\n\n```" + UI_FENCE + "\n" + JSON.stringify({ v: UI_VERSION, blocks: [block] }) + "\n```"
}
