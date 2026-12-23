import assert from "node:assert/strict"
import { test } from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader()
const { buildZip } = load("lib/work/documents/zip.ts")
const { routeMalikAttachments } = load("lib/server/multimodal-router.ts")
const phrase = "Смета: Қаңтар, 42 ₸ 🚗"
const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"

function part(name, xml, encoding) {
  if (encoding === "UTF-8") return { name, data: Buffer.from(xml, "utf8") }
  const bytes = Buffer.from('\uFEFF<?xml version="1.0" encoding="UTF-16"?>' + xml, "utf16le")
  return { name, data: encoding === "BE" ? bytes.swap16() : bytes }
}

async function prompt(ext, entries) {
  const previous = globalThis.fetch
  globalThis.fetch = () => { throw new Error("Office fixtures must not call the network") }
  try {
    const route = await routeMalikAttachments({ prompt: "Read the attached report", systemPrompt: "",
      attachments: [{ name: "report." + ext, kind: "document", base64: Buffer.from(buildZip(entries)).toString("base64") }] })
    assert.equal(route.kind, "context")
    return route.prompt
  } finally {
    globalThis.fetch = previous
  }
}

for (const encoding of ["UTF-8", "LE", "BE"]) {
  test("Word document preserves RU/KZ, numbers and surrogate pairs: " + encoding, async () => {
    const xml = '<w:document xmlns:w="' + ns + '"><w:body><w:p><w:r><w:t>' + phrase + "</w:t></w:r></w:p></w:body></w:document>"
    assert.ok((await prompt("docx", [part("word/document.xml", xml, encoding)])).includes(phrase))
  })
}

test("Workbook detects encoding separately for the sheet and shared strings", async () => {
  const output = await prompt("xlsx", [
    part("xl/sharedStrings.xml", "<sst><si><t>" + phrase + "</t></si></sst>", "LE"),
    part("xl/worksheets/sheet1.xml", '<worksheet><sheetData><row r="1"><c r="C1" t="s"><v>0</v></c><c r="D1"><v>42</v></c></row></sheetData></worksheet>', "BE"),
  ])
  assert.ok(output.includes('C1: "' + phrase + '"') && output.includes("D1: 42"))
})

test("Slides preserve presentation order across mixed encodings", async () => {
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  const main = "http://schemas.openxmlformats.org/presentationml/2006/main"
  const slide = text => '<p:sld xmlns:p="' + main + '" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>' + text + "</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>"
  const output = await prompt("pptx", [
    part("ppt/presentation.xml", '<p:presentation xmlns:p="' + main + '" xmlns:r="' + rel + '"><p:sldIdLst><p:sldId id="257" r:id="rId2"/><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>', "BE"),
    part("ppt/_rels/presentation.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + rel + '/slide" Target="slides/slide1.xml"/><Relationship Id="rId2" Type="' + rel + '/slide" Target="slides/slide2.xml"/></Relationships>', "LE"),
    part("ppt/slides/slide1.xml", slide("Final slide"), "UTF-8"),
    part("ppt/slides/slide2.xml", slide(phrase), "BE"),
  ])
  assert.ok(output.includes("[Slide 1]\n" + phrase) && output.includes("[Slide 2]\nFinal slide"))
})
