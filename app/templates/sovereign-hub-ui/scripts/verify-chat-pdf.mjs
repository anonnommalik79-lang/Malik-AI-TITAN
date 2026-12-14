import assert from "node:assert/strict"
import { PDFDocument } from "pdf-lib"
import { workTestLoader } from "./work-test-loader.mjs"

const requests = []
// Test transport only, even when the runner has production credentials.
process.env.MALIK_MUSE_ENABLED = "0"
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
  const transport = providerFetch => workTestLoader({
    "@/lib/ai/providers/base": { providerFetch },
  })("lib/server/hidden-gemini-multimodal.ts").runHiddenGeminiMultimodal
  const sample = { prompt: "Read the scan", systemPrompt: "Read.", attachments: [imageOnly], history: [{ role: "user", content: "x".repeat(50000) }] }
  const calls = []
  const read = transport(async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), signal: init.signal })
    if (calls.length === 1) return Response.json({ error: { message: "overloaded" } }, { status: 429 })
    return Response.json({ candidates: [
      { index: 1, content: { parts: [{ text: "alternate" }] } },
      { index: 0, content: { parts: [{ thought: true, text: "private" }, { text: "verified fixture" }] } },
    ] })
  })
  assert.equal((await read(sample)).content, "verified fixture")
  assert.equal(calls.length, 2)
  assert.notEqual(calls[0].body.model, calls[1].body.model)
  assert.equal(calls[0].signal, calls[1].signal)
  assert.ok(calls[0].body.input[0].text.length < 33000)
  assert.ok(calls[0].body.input[0].text.endsWith(sample.prompt))
  const controller = new AbortController()
  for (const status of [401, 413, 503]) {
    let attempts = 0
    const fail = transport(async () => {
      attempts++
      if (status === 503) controller.abort()
      return Response.json({ error: { message: "private-detail" } }, { status })
    })
    await assert.rejects(fail({ ...sample, signal: controller.signal }), error =>
      status === 503 ? error.name === "AbortError" : error.status === status && !error.message.includes("private-detail"))
    assert.equal(attempts, 1)
  }
  console.log("PASS bounded multimodal history, failover, primary candidate, cancellation and error privacy")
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
