import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader()
const originalFetch = globalThis.fetch
globalThis.fetch = () => { throw new Error("Unexpected network call") }
try {
  const { buildZip } = load("lib/work/documents/zip.ts")
  const { routeMalikAttachments } = load("lib/server/multimodal-router.ts")
  const bytes = buildZip([
    { name: "xl/sharedStrings.xml", data: '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>North</t></si><si><r><t>Net </t></r><r><t>Revenue</t></r></si></sst>' },
    { name: "xl/worksheets/sheet1.xml", data: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>South &amp; Central</t></is></c><c r="C2"><v>1250</v></c><c r="D2"><f>C2*2</f><v>2500</v></c><c r="E2"><f>D2+1</f></c><c r="F2" t="b"><v>0</v></c><c r="G2" t="s"><v>42</v></c></row></sheetData></worksheet>' },
    { name: "xl/worksheets/sheet2.xml", data: '<worksheet><sheetData><row r="2"><c r="C2"><v>800</v></c></row></sheetData></worksheet>' },
  ])
  const r = await routeMalikAttachments({ prompt: "What is in C2 on each worksheet?", systemPrompt: "", attachments: [{ name: "book.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", base64: Buffer.from(bytes).toString("base64") }] })
  assert.equal(r.kind, "context")
  assert.match(r.prompt, /\[sheet1\.xml\][\s\S]*C2: 1250[\s\S]*\[sheet2\.xml\][\s\S]*C2: 800/u)
  for (const value of ['A1: "North"', 'C1: "Net Revenue"', 'A2: "South & Central"', 'D2: 2500 [cached formula result; not recalculated]', 'E2: [formula result unavailable; not recalculated]', 'F2: FALSE', 'G2: [unavailable shared string]']) {
    assert.ok(r.prompt.includes(value), value)
  }
  assert.doesNotMatch(r.prompt, /B1:|B2:|C2\*2|D2\+1|\[sharedStrings\.xml\]/u)
  console.log("PASS chat XLSX: sparse coordinates, shared/inline strings, worksheet separation, and cached-only formulas")
} finally {
  globalThis.fetch = originalFetch
}
