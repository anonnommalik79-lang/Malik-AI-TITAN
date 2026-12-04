/** Shared value decoding for XLSX import. No formula evaluation. */
const XML_ENTITIES: Readonly<Record<string, string>> = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }

export function decodeXlsxXml(value: string): string {
  return value.replace(/&(?:lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (entity) => {
    const token = entity.slice(1, -1)
    if (token[0] !== "#") return XML_ENTITIES[token] ?? entity
    const hex = token[1]?.toLowerCase() === "x"
    const code = Number.parseInt(token.slice(hex ? 2 : 1), hex ? 16 : 10)
    if (!Number.isInteger(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "\ufffd"
    return String.fromCodePoint(code)
  })
}

export function xlsxRichText(xml: string): string {
  // Pronunciation guides are metadata, not a second copy of the cell text.
  const text = xml.replace(/<rPh\b[^>]*>[\s\S]*?<\/rPh>/g, "")
  return Array.from(text.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g), (match) => decodeXlsxXml(match[1])).join("")
}

export function xlsxSharedStrings(xml: string): string[] {
  return Array.from(xml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g), (match) => xlsxRichText(match[1]))
}
