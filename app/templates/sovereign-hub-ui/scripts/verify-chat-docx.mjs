import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader()
const { buildZip } = load("lib/work/documents/zip.ts")
const { routeMalikAttachments } = load("lib/server/multimodal-router.ts")
const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
const paragraph = text => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`
const cell = (...paras) => `<w:tc>${paras.map(paragraph).join("")}</w:tc>`
const row = (...cells) => `<w:tr>${cells.join("")}</w:tr>`
const table = (...rows) => `<w:tbl>${rows.join("")}</w:tbl>`

async function extract(body, prefix = "w") {
  const xml = `<w:document xmlns:w="${ns}"><w:body>${body}</w:body></w:document>`
    .replaceAll("w:", `${prefix}:`).replace("xmlns:w=", `xmlns:${prefix}=`)
  const base64 = Buffer.from(buildZip([{ name: "word/document.xml", data: xml }])).toString("base64")
  const route = await routeMalikAttachments({
    prompt: "What does the report say?", systemPrompt: "",
    attachments: [{ name: "report.docx", kind: "document", base64 }],
  })
  assert.equal(route.kind, "context")
  return route.prompt
}

globalThis.fetch = () => { throw new Error("Fixtures must not call the network") }
const context = await extract(paragraph("Regional figures") + table(
  row(cell("Region"), cell("Amount"), cell("Currency")),
  row(cell("North", "district"), cell("1250"), cell("KZT")),
  row(cell("South &amp; West"), cell(""), cell("USD")),
) + paragraph("End of report"))
let last = -1
for (const text of ["Regional figures", '["Region","Amount","Currency"]',
  '["North\\ndistrict","1250","KZT"]', '["South & West","","USD"]', "End of report"]) {
  const position = context.indexOf(text)
  assert.ok(position > last, `Expected ordered text ${text} in ${context}`)
  last = position
}

const alternate = await extract(paragraph("Бөлім") +
  table(row(cell("Revenue &lt;estimate&gt;"), cell("0"), cell(""))), "alt")
assert.ok(alternate.includes('["Revenue <estimate>","0",""]'))
assert.ok(alternate.includes("Бөлім"))
const nested = table(row("<w:tc>" + paragraph("Before") +
  table(row(cell("Nested detail"))) + paragraph("After") + "</w:tc>", cell("Adjacent")))
const twoTables = await extract(nested + paragraph("Between tables") + table(row(cell("Second"))))
assert.ok(twoTables.includes('["Before\\n[Nested table not extracted]\\nAfter","Adjacent"]'))
assert.ok(!twoTables.includes("Nested detail"))
assert.ok(twoTables.indexOf("Between tables") < twoTables.indexOf('["Second"]'))

console.log("DOCX chat extraction: preserves paragraphs, table row order, multi-paragraph cells, empty values and XML namespaces.")
