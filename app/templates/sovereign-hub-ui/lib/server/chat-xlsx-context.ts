import { decodeXlsxXml, xlsxRichText, xlsxSharedStrings } from "../os/data/xlsx-values"

const MAX_CELL_TEXT_CHARS = 4_096
const MAX_CELL_LINES = 30_000
const SHEET_PATH = /^xl\/worksheets\/sheet\d+\.xml$/i
const CELL_ADDRESS = /^[A-Z]{1,3}[1-9]\d{0,6}$/
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

function attr(attributes: string, name: "r" | "t"): string | undefined {
  const regex = name === "r" ? /(?:^|\s)r=(?:"([^"]*)"|'([^']*)')/ : /(?:^|\s)t=(?:"([^"]*)"|'([^']*)')/
  const match = regex.exec(attributes)
  return match?.[1] ?? match?.[2]
}

function quoted(text: string): string {
  return text.length <= MAX_CELL_TEXT_CHARS
    ? JSON.stringify(text)
    : JSON.stringify(text.slice(0, MAX_CELL_TEXT_CHARS)) + " [cell text truncated]"
}

function valueOf(body: string, type: string, shared: string[]): string {
  const cached = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body)?.[1]
  const formula = /<f(?:\s|\/?>)/.test(body)
  if (formula && (cached === undefined || cached.trim() === "")) return "[formula result unavailable; not recalculated]"
  let value: string
  if (type === "inlineStr" && !formula) {
    const inline = /<is(?:\s[^>]*)?>([\s\S]*?)<\/is>/.exec(body)?.[1]
    if (inline === undefined) return ""
    value = quoted(xlsxRichText(inline))
  } else if (cached === undefined) {
    return ""
  } else if (type === "s") {
    const index = /^\d{1,8}$/.test(cached.trim()) ? Number(cached.trim()) : -1
    value = Object.hasOwn(shared, index) ? quoted(shared[index]) : "[unavailable shared string]"
  } else if (type === "b") {
    const bit = cached.trim()
    value = bit === "1" ? "TRUE" : bit === "0" ? "FALSE" : "[invalid boolean]"
  } else if (type === "n") {
    const number = cached.trim()
    value = NUMBER.test(number) ? number : "[unavailable numeric value]"
  } else {
    value = quoted(decodeXlsxXml(cached))
  }
  return formula ? value + " [cached formula result; not recalculated]" : value
}

/**
 * Safe, bounded chat excerpt from already selected ZIP members. Keep explicit
 * addresses and sheet boundaries; a missing cell must not shift its neighbour.
 * Numeric serials and other raw values are not formatted using workbook styles.
 */
export function chatXlsxContext(entries: ReadonlyMap<string, Buffer>, cap: number): string {
  const shared = xlsxSharedStrings(entries.get("xl/sharedStrings.xml")?.toString("utf8") || "")
  const sheets = Array.from(entries.keys()).filter(path => SHEET_PATH.test(path)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const lines: string[] = []
  const omitted = "[More worksheet cells omitted by the attachment context limit.]"
  let used = 0, seen = 0
  const push = (line: string) => {
    if (used + line.length + 1 + omitted.length > cap) return false
    lines.push(line)
    used += line.length + 1
    return true
  }
  for (const path of sheets) {
    const xml = entries.get(path)!.toString("utf8")
    const body = /<sheetData(?:\s[^>]*)?>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] || ""
    let heading = "[" + path.split("/").pop() + "]"
    for (const cell of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const address = attr(cell[1], "r")
      if (!address || !CELL_ADDRESS.test(address)) continue
      const value = valueOf(cell[2] || "", attr(cell[1], "t") || "n", shared)
      if (!value) continue
      if (seen >= MAX_CELL_LINES || heading && !push(heading) || !push(address + ": " + value)) {
        return [...lines, omitted].join("\n").slice(0, cap)
      }
      heading = ""
      seen += 1
    }
  }
  return lines.join("\n")
}
