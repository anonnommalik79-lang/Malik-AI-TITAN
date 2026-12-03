import { SaxesParser } from "saxes"

const WORD_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
])

/** Extract Word paragraphs and positional rows, not visual layout or merged-cell geometry. */
export function readChatDocxXml(xml: string, maxChars: number): string {
  const parser = new SaxesParser({ xmlns: true })
  const output: string[] = []
  let outputLength = 0
  let truncated = false
  let tableDepth = 0
  let row: string[] | null = null
  let cell: string[] | null = null
  let paragraph: string[] | null = null
  let inText = false

  function line(value: string) {
    const omission = "[Remaining Word content omitted due to size]"
    if (truncated) return
    if (outputLength + value.length + omission.length + 2 > maxChars) {
      if (outputLength + omission.length < maxChars) output.push(omission)
      truncated = true
      return
    }
    output.push(value)
    outputLength += value.length + 1
  }

  parser.on("doctype", () => { throw new Error("Word XML declarations with a DTD are unsupported") })
  parser.on("opentag", tag => {
    if (!WORD_NAMESPACES.has(tag.uri) || truncated) return
    if (tag.local === "tbl") {
      switch (++tableDepth) {
        case 1: line("[Word table: cells in document order]"); break
        case 2: cell?.push("[Nested table not extracted]"); break
      }
    } else if (tableDepth <= 1) {
      if (tableDepth === 1 && tag.local === "tr") row = []
      if (row && tag.local === "tc") cell = []
      if (tag.local === "p") paragraph = []
      if (tag.local === "t") inText = true
      if (tag.local === "tab") paragraph?.push("\t")
      if (tag.local === "br" || tag.local === "cr") paragraph?.push("\n")
    }
  })
  const addText = (value: string) => {
    if (!truncated && inText && tableDepth <= 1) paragraph?.push(value)
  }
  parser.on("text", addText)
  parser.on("cdata", addText)
  parser.on("closetag", tag => {
    if (!WORD_NAMESPACES.has(tag.uri) || truncated) return
    if (tag.local === "tbl") {
      if (--tableDepth === 0) line("[End Word table]")
    } else if (tableDepth <= 1) {
      if (tag.local === "t") inText = false
      if (tag.local === "p" && paragraph) {
        const value = paragraph.join("")
        if (cell) cell.push(value)
        else if (tableDepth === 0 && value.trim()) line(value)
        paragraph = null
      }
      if (tag.local === "tc" && cell) {
        row?.push(cell.join("\n"))
        cell = null
      }
      if (tag.local === "tr" && row) {
        if (row.length) line(JSON.stringify(row))
        row = null
      }
    }
  })
  try {
    parser.write(xml).close()
    return output.join("\n")
  } catch {
    return ""
  }
}
