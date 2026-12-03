import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"
const load = workTestLoader()
const { buildZip } = load("lib/work/documents/zip.ts")
const { routeMalikAttachments } = load("lib/server/multimodal-router.ts")
const slide = text => `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
const type = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
const files = [
  { name: "ppt/presentation.xml", data: `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="${type}"><p:sldIdLst><p:sldId id="257" r:id="rId2"/><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>` },
  { name: "ppt/_rels/presentation.xml.rels", data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${type}/slide" Target="slides/slide1.xml"/><Relationship Id="rId2" Type="${type}/slide" Target="slides/slide2.xml"/></Relationships>` },
  { name: "ppt/slides/slide1.xml", data: slide("Second in presentation") },
  { name: "ppt/slides/slide2.xml", data: slide("First in presentation") },
]
globalThis.fetch = () => { throw Error("no network") }
async function extract(entries) {
  const route = await routeMalikAttachments({ prompt: "Summarize these slides in order", systemPrompt: "",
    attachments:[{ name:"reordered.pptx",kind:"document",base64:Buffer.from(buildZip(entries)).toString("base64") }] })
  assert.equal(route.kind, "context")
  return route.prompt
}
const prompt = await extract(files)
assert.ok(prompt.includes("[Slide 1]\nFirst in presentation"), prompt)
assert.ok(prompt.includes("[Slide 2]\nSecond in presentation"), prompt)
const incomplete = await extract(files.slice(0, 3))
assert.ok(incomplete.includes("[Slide 1]\n[Slide content unavailable]"), incomplete)
assert.ok(incomplete.includes("[Slide 2]\nSecond in presentation"), incomplete)
const fallback = await extract(files.slice(2))
assert.ok(fallback.includes("[slide1.xml (presentation order unverified)]"), fallback)
console.log("PPTX attachment route: actual slide order, missing slides and unverified-order fallback verified.")
