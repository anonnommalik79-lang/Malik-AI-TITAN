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
