import assert from "node:assert/strict"
import { shortFollowUp, conversationFocus } from "../lib/ai/conversation-focus.ts"

const anchor = "Напиши скрипт подсчёта строк CSV"
const history = [{role: "user", content: anchor}, {role: "assistant", content:"Скрипт"}]
for (const [text, action] of [
  ["ну доделапй", "extend"], ["пачини пж", "repair"], ["давай ещераз", "retry"],
  ["try agian", "retry"], ["plz fix it", "repair"], ["finish itt", "extend"],
  ["қайта жасa", "retry"], ["жалғастры", "extend"], ["енді тузет", "repair"],
]) {
  assert.equal(shortFollowUp(text), action, text)
  assert.equal(conversationFocus(text, history).anchor, anchor, text)
  assert.equal(conversationFocus(text, history).searchText, text, text)
  assert.equal(conversationFocus(text, history).shapeText, text, text)
  assert.equal(conversationFocus(text, []).followUp, false, text)
}
for (const text of [
  "не пачини", "try agian in bash", "please fix TCP checksum", "почини код по новому заданию",
  "again what happened to your ticket?", "ещераз https://example.test", "M1", "try",
]) assert.equal(shortFollowUp(text), undefined, text)
console.log("PASS phone typos, context/source retention, and unrelated commands")
