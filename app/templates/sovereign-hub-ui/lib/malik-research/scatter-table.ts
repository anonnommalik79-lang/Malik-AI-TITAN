import type { DefaultTreeAdapterTypes } from "parse5"

type Element = DefaultTreeAdapterTypes.Element
type Node = DefaultTreeAdapterTypes.ChildNode
export type ScatterTable = { headings: readonly [string, string, string]; rows: readonly (readonly [string, string, string])[] }
const MAX_HTML = 240_000
const MAX_ROWS = 40
const MAX_CELLS = 4200
const NONCONTENT = new Set(["aside", "footer", "header", "nav", "noscript", "script", "style", "template", "textarea", "svg", "iframe"])
const INLINE = new Set(["a", "abbr", "b", "em", "i", "small", "span", "strong"])
const IDENTIFIER = /^[\p{L}\p{N}][\p{L}\p{N}./ _-]{0,39}$/u
const SAMPLE = /^(?:observations?|samples?|samples? id|specimens?|specimens? id|наблюдение|образец|ид образца|бақылау|үлгі)$/iu
const AXIS = /^[\p{L}\p{N}][\p{L}\p{N} ./_-]{0,34} \([\p{L}\p{N}%°₸]{1,10}\)$/u
const NUM = /^[+-]?\d{1,12}(?:\.\d{1,8})?(?:e[+-]?\d{1,2})?$/iu
const DEMO = /(?:hypothetical|illustrative|fictional|synthetic|simulated|example|dummy|условн|синтетическ|пример|шартты|синтетикалық)/iu
const clean = (t: string) => t.normalize("NFKC").replace(/\s+/gu, " ").trim()

function element(node: Node): node is Element { return "tagName" in node }
function hidden(node: Element) {
  return node.attrs.some(({ name, value }) => name === "hidden" || name === "inert" || name === "aria-hidden" && value.toLowerCase() === "true" ||
    name === "style" && /(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))/iu.test(value))
}
function explicit(node: Element) { return Boolean(node.sourceCodeLocation?.startTag && node.sourceCodeLocation.endTag) }
function cellText(node: Element, depth = 0): string | null {
  if (depth > 5 || hidden(node)) return null
  let value = ""
  for (const child of node.childNodes) {
    if (child.nodeName === "#text" && "value" in child) value += child.value
    else if (element(child) && INLINE.has(child.tagName) && explicit(child)) {
      const part = cellText(child, depth + 1)
      if (part === null) return null
      value += part
    } else return null
    if (value.length > 180) return null
  }
  return value
}
function tableData(table: Element, context: string): ScatterTable | undefined {
  if (!explicit(table) || DEMO.test(context)) return
  const rowElements: Element[] = []
  for (const child of table.childNodes.filter(element)) {
    if (hidden(child)) return
    if (child.tagName === "caption") {
      const caption = cellText(child)
      if (caption === null || DEMO.test(caption)) return
    } else if (child.tagName === "thead" || child.tagName === "tbody") {
      const rows = child.childNodes.filter(element)
      if (rows.some(row => row.tagName !== "tr")) return
      rowElements.push(...rows)
    } else return
    if (rowElements.length > MAX_ROWS + 1) return
  }
  if (rowElements.length < 3) return
  const parsed: [string, string, string][] = []
  for (const [rowIndex, row] of rowElements.entries()) {
    if (hidden(row) || !explicit(row)) return
    const cells = row.childNodes.filter(element)
    if (cells.length !== 3 || cells.some((cell, i) =>
      hidden(cell) || !explicit(cell) || (rowIndex === 0 ? cell.tagName !== "th" : cell.tagName !== "td" && !(i === 0 && cell.tagName === "th")) ||
      cell.attrs.some(({ name }) => name === "colspan" || name === "rowspan"))) return
    const values = cells.map(cell => cellText(cell))
    if (values.some(v => v === null)) return
    parsed.push(values.map(v => clean(v!)) as [string, string, string])
  }
  const [headings, ...rows] = parsed
  if (!SAMPLE.test(headings[0]) || !headings.slice(1).every(h => AXIS.test(h)) || headings[1] === headings[2]) return
  if (rows.some(([id, x, y]) => !IDENTIFIER.test(id) || !NUM.test(x) || !NUM.test(y))) return
  if (new Set(rows.map(([id]) => id.toLowerCase())).size !== rows.length) return
  return { headings, rows }
}

/** Only explicit, unambiguous three-column observation tables, never HTML as evidence. */
export async function readScatterTable(html: string, context: string): Promise<ScatterTable | undefined> {
  if (!html || html.length > MAX_HTML || DEMO.test(context)) return
  const { parse } = await import("parse5")
  const doc = parse(html, { sourceCodeLocationInfo: true, scriptingEnabled: false })
  const queue: Node[] = [...doc.childNodes]
  let result: ScatterTable | undefined
  for (let i = 0; i < queue.length && i < 8000; i++) {
    const node = queue[i]
    if (!element(node) || hidden(node) || NONCONTENT.has(node.tagName)) continue
    if (node.tagName === "table") {
      const candidate = tableData(node, context)
      if (candidate) {
        if (result) return
        result = candidate
      }
    } else {
      if (queue.length + node.childNodes.length > 8000) return
      queue.push(...node.childNodes)
    }
  }
  return result
}

/** Reuse the checked-citation channel. Incomplete projections fail closed. */
export function scatterTableCitation(table: ScatterTable, context: string): string | undefined {
  const [header, ...rows] = [table.headings, ...table.rows].map(row => `| ${row.join(" | ")} |`)
  const markdown = [header, "| --- | --- | --- |", ...rows].join("\n")
  if (markdown.length > MAX_CELLS || DEMO.test(context)) return
  return `${context.slice(0, 800)}\n\n${markdown}`
}
