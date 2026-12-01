import assert from "node:assert/strict"
import { test } from "node:test"
import { cleanDashboardAIText, cleanChatViewText } from "../lib/ai/chat-display-text.ts"
import { formatDate, formatDateTime } from "../components/sovereign/chat-runtime/date-labels.ts"
import { extractInlineMediaUrl, extractInlineMediaJobId, extractInlineMediaStatusUrl, pickInlineMediaStatus, getInlineProvider, buildInlineMediaAssistantText } from "../components/sovereign/chat-runtime/media-result.ts"

test("valid Unicode survives both client display stages", () => {
  for (const value of ["Le château est beau.", "ESPAÑA", "Ð is a letter.", "Қазақша жауап", "Нормальный ответ", "F = ma", "```ts\nconst x = 'â'\n```"]) {
    assert.equal(cleanDashboardAIText(value), value)
    assert.equal(cleanChatViewText(value), value)
  }
})
test("legacy internal marker checks remain active", () => {
  assert.equal(cleanDashboardAIText("CURRENT USER: test"), "")
  assert.equal(cleanChatViewText("[CHAT_MODE]"), "")
  assert.equal(cleanChatViewText(""), "")
})
test("extracted date helpers preserve labels and invalid handling", () => {
  assert.equal(formatDate(new Date()), "Только что")
  assert.equal(formatDate("invalid"), "Invalid Date")
  assert.equal(formatDateTime("invalid"), "Invalid Date")
})
test("extracted media helpers preserve response parsing", () => {
  assert.equal(extractInlineMediaUrl({result:{url:"https://example.com/image.png"}}, "image"), "https://example.com/image.png")
  assert.equal(extractInlineMediaJobId({jobId:"job-1"}), "job-1")
  assert.equal(extractInlineMediaStatusUrl({pollUrl:"/api/status"}), "/api/status")
  assert.equal(pickInlineMediaStatus({status:"queued"}, "video", "", false), "rendering")
  assert.equal(pickInlineMediaStatus({status:"failed"}, "image", "", false), "failed")
  assert.equal(getInlineProvider("video"), "veo")
  assert.match(buildInlineMediaAssistantText({id:"x", kind:"image", status:"ready", prompt:"x"}), /Фото готово/)
})

import { inferUploadMime, uploadExtension, CODE_UPLOAD_EXTENSIONS } from "../components/sovereign/chat-runtime/attachment-mime.ts"

test("attachment MIME and code classification are preserved", () => {
  assert.equal(uploadExtension("README.MD"), "md")
  assert.equal(inferUploadMime(new File([""], "sample.pdf")), "application/pdf")
  assert.equal(inferUploadMime(new File([""], "video.MOV")), "video/quicktime")
  assert.equal(inferUploadMime(new File([""], "code.ts")), "text/plain")
  assert.equal(inferUploadMime(new File([""], "unknown.bin")), "application/octet-stream")
  assert.equal(inferUploadMime(new File([""], "sample.bin", {type:"image/png"})), "image/png")
  assert.equal(CODE_UPLOAD_EXTENSIONS.has("ts"), true)
  assert.equal(CODE_UPLOAD_EXTENSIONS.has("pdf"), false)
})

import { protectChatCodeFences, createStreamingFenceProtector, textResponse, identitySseResponse } from "../lib/server/stream-runtime/response-transport.ts"

test("stream fence transport remains identical at every chunk boundary", () => {
  const input = "Text\n```ts\nconst value = 1\n```\nEnd"
  const expected = protectChatCodeFences(input)
  for (let split = 0; split <= input.length; split++) {
    const protect = createStreamingFenceProtector()
    assert.equal(protect(input.slice(0, split)) + protect(input.slice(split)) + protect("", true), expected)
  }
})
test("response transport preserves status, headers and SSE events", async () => {
  const plain = textResponse("Hello")
  assert.equal(plain.headers.get("cache-control"), "no-store")
  assert.equal(await plain.text(), "Hello")
  const sse = identitySseResponse("Hello", "model-test")
  assert.match(sse.headers.get("content-type"), /text\/event-stream/)
  const output = await sse.text()
  assert.match(output, /event: content/)
  assert.match(output, /event: done/)
  assert.match(output, /model-test/)
})
