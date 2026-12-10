// When durable chat storage is down, plain and web-research chat answers still
// stream live (measured: «новости за неделю» got 503 while «что такое
// инфляция» streamed). Work, media, code, sites and schedules stay durable-only.
import assert from "node:assert/strict"
import { canUseLocalLiveChat, canUseLocalBrowserGameChat } from "../lib/server/live-chat-admission.ts"

const body = (prompt, extra = {}) => ({ originalQuestion: prompt, prompt, messages: [{ role: "user", content: prompt }], workspaceMode: "chat", ...extra })

for (const prompt of [
  "Какие главные новости в Казахстане за эту неделю?",
  "Какой сейчас курс доллара к тенге?",
  "Привет! Объясни простыми словами, что такое инфляция",
  "Расскажи коротко про Медеу: что это и где находится",
  "Составь бизнес-план кофейни в Алматы с бюджетом 15 млн тенге",
]) assert.equal(canUseLocalLiveChat(body(prompt)), true, `a text answer streams live without durable storage: ${prompt}`)

assert.equal(canUseLocalLiveChat(body("Какие главные новости в Казахстане за эту неделю?", { workspaceMode: "work" })), false, "Work stays durable-only")
assert.equal(canUseLocalLiveChat(body("Нарисуй кота в космосе")), false, "an image request stays durable-only")
assert.equal(canUseLocalLiveChat(body("Каждый день в 9 утра присылай мне новости")), false, "a schedule stays durable-only")

console.log("PASS live chat admission: text and web-research answers stream without durable storage; Work, media and schedules do not")


for (const prompt of ["Создай игру", "Создай браузерную игру на HTML", "Create a browser game", "Маған ойын жасап бер"]) {
  assert.equal(canUseLocalBrowserGameChat(body(prompt)), true, prompt)
}
for (const [prompt, extra] of [
  ["Создай игру", { workspaceMode: "work" }],
  ["Создай игру", { attachments: [{ kind: "file" }] }],
  ["Создай игру", { selectedSkillId: "malik.verify" }],
  ["Создай игру", { isToolRequest: true }],
  ["Создай игру и опубликуй её"],
  ["Создай игру в ZIP"],
  ["Создай игру на Python"],
  ["Объясни, как создать игру"],
  ["Создай правила для настольной игры"],
  ["Добавь босса в мою игру"],
  ["Напомни завтра создать игру"],
]) assert.equal(canUseLocalBrowserGameChat(body(prompt, extra)), false, prompt)
console.log("PASS browser games: safe new previews only; edits and actions stay durable-only")
