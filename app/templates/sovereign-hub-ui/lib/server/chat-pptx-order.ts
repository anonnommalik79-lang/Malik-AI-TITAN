import { SaxesParser, type SaxesTagNS } from "saxes"

const PRESENTATION_NS = new Set([
  "http://schemas.openxmlformats.org/presentationml/2006/main",
  "http://purl.oclc.org/ooxml/presentationml/main",
])
const OFFICE_REL_NS = new Set([
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  "http://purl.oclc.org/ooxml/officeDocument/relationships",
])
const PACKAGE_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"

function readXml(xml: string, onTag: (tag: SaxesTagNS) => void) {
  const parser = new SaxesParser({ xmlns: true })
  parser.on("opentag", onTag)
  parser.on("doctype", () => { throw new Error("PPTX XML with a DTD is unsupported") })
  try {
    parser.write(xml).close()
    return true
  } catch {
    return false
  }
}

/** Return logical presentation order, or null when metadata cannot establish that order. */
export function chatPptxSlideOrder(presentation: string, relationships: string): Array<string | null> | null {
  const order: Array<string | null> = []
  const targets = new Map<string, string | null>()
  if (!readXml(presentation, tag => {
    if (tag.local !== "sldId" || !PRESENTATION_NS.has(tag.uri)) return
    const id = Object.values(tag.attributes).find(attr => attr.local === "id" && OFFICE_REL_NS.has(attr.uri))
    order.push(id?.value ?? null)
  })) return null
  if (!order.length || !readXml(relationships, tag => {
    if (tag.local !== "Relationship" || tag.uri !== PACKAGE_REL_NS) return
    const id = tag.attributes.Id?.value
    const type = tag.attributes.Type?.value
    const target = tag.attributes.Target?.value
    if (!id || !type || !OFFICE_REL_NS.has(type.replace(/\/slide$/, "")) || !type.endsWith("/slide")) return
    const internal = !tag.attributes.TargetMode || tag.attributes.TargetMode.value === "Internal"
    const match = internal && target ? /^(?:\.\/)?(?:\/ppt\/)?(slides\/slide\d+\.xml)$/u.exec(target) : null
    targets.set(id, targets.has(id) || !match ? null : "ppt/" + match[1])
  })) return null
  return order.map(id => id ? targets.get(id) ?? null : null)
}
