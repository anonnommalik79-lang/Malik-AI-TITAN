// Foreground recovery during a durable chat storage outage.
import assert from "node:assert/strict"
import { canUseLocalAttachmentChat, canUseLocalForegroundChat, canUseLocalGameChat, canUseLocalLiveChat } from "../lib/server/live-chat-admission.ts"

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

const samples = [
  ["ЧТО НА ФОТЕ", {kind:"image",name:"test.jpg",mime:"image/jpeg",base64:"AAAA"}],
  ["Проанализируй вложения", {kind:"file",name:"test.pdf",mime:"application/pdf",base64:"JVBERg=="}],
  ["Проанализируй видео", {kind:"video",name:"test.mp4",mime:"video/mp4",base64:"AAAA",url:"blob:https://malikaiworld.world/test"}],
  ["Расшифруй аудио", {kind:"audio",name:"test.mp3",mime:"audio/mpeg",base64:"AAAA"}],
  ["Прочитай документ", {kind:"file",name:"test.docx",mime:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",base64:"AAAA"}],
]
for (const [prompt, attachment] of samples) {
  const request = body(prompt,{attachments:[attachment]})
  assert.equal(canUseLocalAttachmentChat(request),true,prompt)
  assert.equal(canUseLocalForegroundChat(request),true,prompt)
  assert.equal(canUseLocalLiveChat(request),false,"attachment admission is not transport retry permission")
  assert.equal(canUseLocalForegroundChat({...request,workspaceMode:"work"}),false)
  assert.equal(canUseLocalForegroundChat({...request,isProjectRequest:true}),false)
  assert.equal(canUseLocalForegroundChat({...request,toolCalls:[{}]}),false)
  assert.equal(canUseLocalForegroundChat({...request,attachments:[{...attachment,base64:"",url:"https://example.org/private"}]}),false)
}
assert.equal(canUseLocalForegroundChat(body("Напиши код Python для сложения двух чисел",{isCodeRequest:true})),true)
for (const prompt of ["Нарисуй кота в космосе","Сгенерируй видео","Создай презентацию в PPTX","Проанализируй и отправь документ","Проанализируй и опубликуй фото","Отредактируй фото"]) {
  assert.equal(canUseLocalForegroundChat(body(prompt,{attachments:[samples[0][1]]})),false,prompt)
}
assert.equal(canUseLocalForegroundChat(body("Проанализируй вложения",{attachments:[{kind:"image",name:"missing.jpg"}]})),false)
console.log("PASS foreground outage admission: uploaded image, PDF, video, audio, documents and inline code; external actions, durable jobs, missing data and remote references stay closed")

const game = body("сделай игру на учебу прогромирования")
assert.equal(canUseLocalGameChat(game), true)
assert.equal(canUseLocalForegroundChat(game), true)
assert.equal(canUseLocalForegroundChat(body("сделай игру и выложи в GitHub")), false)
assert.equal(canUseLocalGameChat({ ...game, selectedSkillId: "example-skill" }), false)
assert.equal(canUseLocalGameChat({ ...game, attachments: [samples[1][1]] }), false)
console.log("PASS foreground outage admission: self-contained games")
