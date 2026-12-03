/** UTF-16 character budgets already used by chat upload and history. */
export const MAX_CHAT_UPLOAD_TEXT_CHARS = 600_000
export const MAX_CHAT_HISTORY_TEXT_CHARS = 180_000
export const CHAT_TEXT_EXCERPT_NOTICE = "В длинных файлах сохранены начало и конец. Середина пропущена из-за лимита."

const HEADER = "[Ограничение вложения: передан отрывок, а не полный файл.]\n\n"
const GAP = "\n\n[Ограничение размера: середина файла не включена.]\n\n"

function splitsSurrogatePair(text: string, at: number): boolean {
  const left = text.charCodeAt(at - 1)
  const right = text.charCodeAt(at)
  return left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff
}

/** Retain both bookends without implying relevance or a complete read. */
export function fitChatAttachmentText(source: string, limit = MAX_CHAT_UPLOAD_TEXT_CHARS): { text: string; excerpted: boolean } {
  if (source.length <= limit) return { text: source, excerpted: false }
  // History can fit an already sampled upload to a smaller budget.
  const header = source.startsWith(HEADER) ? "" : HEADER
  const room = limit - header.length - GAP.length
  if (room < 2) return { text: "", excerpted: true }
  let headEnd = Math.ceil(room / 2)
  let tailStart = source.length - Math.floor(room / 2)
  if (splitsSurrogatePair(source, headEnd)) headEnd -= 1
  if (splitsSurrogatePair(source, tailStart)) tailStart += 1
  return { text: header + source.slice(0, headEnd) + GAP + source.slice(tailStart), excerpted: true }
}
