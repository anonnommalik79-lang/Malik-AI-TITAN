import assert from "node:assert/strict"
import { PDFDocument } from "pdf-lib"
import { workTestLoader } from "./work-test-loader.mjs"

const requests = []
const load = workTestLoader({
  "@/lib/ai/providers/base": {
    providerFetch: async (_url, init) => {
      requests.push(JSON.parse(init.body))
      return Response.json({ output_text: "Offline transport fixture, not an OCR result." })
    },
  },
})
const { routeMalikAttachments, MalikPdfAttachmentMissingError } = load("lib/server/multimodal-router.ts")
const doc = await PDFDocument.create()
doc.addPage([240, 100]).drawText("Digital PDF fixture", { x: 12, y: 55, size: 14 })
const encoded = await doc.saveAsBase64()

const scan = await PDFDocument.create()
// One PNG image and no PDF text operators: this is a transport fixture, not an OCR benchmark.
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCJ0AAAAASUVORK5CYII="
const image = await scan.embedPng(png)
scan.addPage([240, 100]).drawImage(image, { x: 25, y: 20, width: 180, height: 60 })
const encodedScan = await scan.saveAsBase64()
const previousKey = process.env.GEMINI_API_KEY
process.env.GEMINI_API_KEY = "offline-attachment-fixture"

const file = { name: "digital.pdf", mime: "application/pdf", kind: "document", base64: encoded }
const missing = { name: "expired.pdf", mime: "application/pdf", kind: "document" }
const imageOnly = { name: "scan.pdf", mime: "application/pdf", kind: "document",
  url: `data:application/pdf;base64,${encodedScan}` }
const route = attachments => routeMalikAttachments({ prompt: "Read the files", systemPrompt: "You are Malik AI.", attachments })

try {
  await assert.rejects(() => route([file, missing]), error => {
    assert.ok(error instanceof MalikPdfAttachmentMissingError)
    assert.equal(error.status, 400)
    assert.equal(error.retryable, false)
    assert.match(error.message, /загрузите PDF повторно.*expired\.pdf/i)
    return true
  })
  assert.equal(requests.length, 0, "A mixed batch must not silently drop an unavailable PDF")
  await assert.rejects(() => route([{ ...missing, url: "https://example.test/expired.pdf" }]), /загрузите PDF повторно/i)
  assert.equal(requests.length, 0, "No external URL should be fetched or called as a document")
  const answer = await route([file, imageOnly])
  assert.equal(answer.kind, "answer")
  assert.equal(requests.length, 1)
  const parts = requests[0].input.filter(part => part.type === "document")
  assert.deepEqual(parts.map(part => [part.mime_type, part.data]), [
    ["application/pdf", encoded], ["application/pdf", encodedScan],
  ])
  assert.match(requests[0].system_instruction, /Never reconstruct unreadable PDF text/)
  console.log("PDF attachment route: missing-byte rejection and exact inline transport of digital and image-only PDFs verified (offline).")
} finally {
  if (previousKey === undefined) delete process.env.GEMINI_API_KEY
  else process.env.GEMINI_API_KEY = previousKey
}
