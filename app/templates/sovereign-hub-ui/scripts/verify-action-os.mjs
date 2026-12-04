import assert from "node:assert/strict"
import fs from "node:fs"
import { workTestLoader } from "./work-test-loader.mjs"

const {
  buildMalikActionInstruction,
  createMalikActionPlan,
  detectMalikMemoryIntent,
  settleMalikActionPlan,
} = workTestLoader()("lib/ai/action-os.ts")

let failures = 0
function check(name, fn) {
  try {
    fn()
    console.log(`  ok  ${name}`)
  } catch (error) {
    failures += 1
    console.error(`  FAIL ${name}\n       ${error.message.split("\n")[0]}`)
  }
}

console.log("\nMalik Action OS")

check("keeps a simple question as an uncluttered chat", () => {
  assert.equal(createMalikActionPlan({ prompt: "Что такое рендер?" }), null)
})

check("turns an end-to-end trip request into a cross-product plan", () => {
  const plan = createMalikActionPlan({ prompt: "Организуй поездку в Алматы: найди варианты, сравни цены, подготовь маршрут и такси, затем сохрани всё в проект" })
  assert.ok(plan)
  const kinds = plan.steps.map((step) => step.kind)
  assert.ok(kinds.includes("research"))
  assert.ok(kinds.includes("taxi"))
  assert.ok(kinds.includes("project"))
  assert.equal(plan.requiresConfirmation, true)
})

check("long prompts and keyword coincidences stay a normal answer, without a plan", () => {
  assert.equal(createMalikActionPlan({ prompt: "Переведи этот код на Python и объясни, что он делает" }), null)
  assert.equal(createMalikActionPlan({ prompt: "Какой адрес у вокзала и сколько стоит фото на паспорт?" }), null)
  const brief = [
    "Ответь подробно на все пункты:",
    "1) Объясни, как работает трансформер и внимание.",
    "2) Напиши код на Python для парсинга CSV.",
    "3) Найди и сравни цены на ноутбуки в Алматы.",
    "4) Переведи абзац на казахский язык.",
    "5) Опиши, какое изображение подойдёт для обложки видео.",
  ].join("\n")
  assert.equal(createMalikActionPlan({ prompt: brief }), null)
  assert.equal(createMalikActionPlan({ prompt: `Проанализируй текст, затем сделай вывод, потом дай советы. ${"Контекст задачи. ".repeat(40)}` }), null)
})

check("an explicit agent request or Agent mode still plans", () => {
  assert.ok(createMalikActionPlan({ prompt: "Спланируй мой переезд в Астану: найди квартиры и сравни цены" }))
  assert.ok(createMalikActionPlan({ prompt: "Что нового в ИИ?", mode: "agent" }))
  assert.equal(createMalikActionPlan({ prompt: "Расскажи про рекламное агентство" }), null)
})

check("never wraps a paid slash generation command in a second plan", () => {
  assert.equal(createMalikActionPlan({ prompt: "/фото летящая лягушка и город" }), null)
  assert.equal(createMalikActionPlan({ prompt: "/video cinematic city" }), null)
})


check("isolates incidental capabilities in a website-for-taxi request", () => {
  const plan = createMalikActionPlan({ prompt: "Сделай под ключ сайт сервиса такси с фото и видео. На сайте интерфейс бронирования на казахском языке." })
  assert.ok(plan)
  const kinds = plan.steps.map((step) => step.kind)
  assert.ok(kinds.includes("website"))
  for (const phantom of ["image", "video", "taxi", "translate", "project"]) {
    assert.ok(!kinds.includes(phantom), "false " + phantom + " capability")
  }
  assert.equal(plan.requiresConfirmation, false)
})

check("keeps genuinely requested independent actions", () => {
  const plan = createMalikActionPlan({ prompt: "Организуй задачу: создай фото, создай видео, переведи текст на казахский и сохрани результат в проект." })
  assert.ok(plan)
  const kinds = plan.steps.map((step) => step.kind)
  for (const requested of ["image", "video", "translate", "project"]) {
    assert.ok(kinds.includes(requested), "missing " + requested)
  }
  assert.ok(plan.steps.length <= 8)
  assert.equal(plan.requiresConfirmation, true)
})

check("tutorials and prompt-writing are never mistaken for paid media actions", () => {
  const plan = createMalikActionPlan({ prompt: "Организуй обучение: напиши промпт для генерации фото и инструкцию как создавать видео." })
  assert.ok(plan)
  assert.equal(plan.steps.some((step) => step.kind === "image" || step.kind === "video"), false)
})

check("settles only work that has evidence and reports zero silent external actions", () => {
  const plan = createMalikActionPlan({ prompt: "Организуй поездку: найди варианты и подготовь такси" })
  const settled = settleMalikActionPlan(plan, { usedWeb: true })
  assert.equal(settled.status, "awaiting-confirmation")
  assert.equal(settled.steps.find((step) => step.kind === "research").status, "done")
  assert.equal(settled.steps.find((step) => step.kind === "taxi").status, "ready")
  assert.equal(settled.receipt.externalActionsPerformed, 0)
})

check("execution contract forbids invented external success", () => {
  const plan = createMalikActionPlan({ prompt: "Организуй поездку и закажи такси" })
  const instruction = buildMalikActionInstruction(plan)
  assert.match(instruction, /Never claim that a purchase, booking/)
  assert.match(instruction, /Ask for confirmation/)
})

check("understands explicit, user-controlled memory commands", () => {
  assert.deepEqual(detectMalikMemoryIntent("Запомни: я предпочитаю короткие ответы"), { kind: "save", text: "я предпочитаю короткие ответы" })
  assert.deepEqual(detectMalikMemoryIntent("/memory"), { kind: "list" })
  assert.deepEqual(detectMalikMemoryIntent("Забудь всё"), { kind: "clear" })
  assert.equal(detectMalikMemoryIntent("Почему люди забывают имена?"), null)
})

check("chat-only reminders are ordinary turns, not long-term writes", () => {
  for (const prompt of [
    "Запомни только для этого диалога: проект называется «Берёза-27». Скажи одним предложением, что понял.",
    "Запомни: маяк называется Орион. Только в этом чате.",
    "Remember only for this conversation: nickname Quartz.",
    "Remember: target Bluebird. Don't save it to memory.",
    "Есте сақта: бұл тек осы чатта керек.",
    `Помни: ${"abc ".repeat(160)}Только для этой беседы.`,
  ]) assert.equal(detectMalikMemoryIntent(prompt), null, prompt)
  assert.deepEqual(detectMalikMemoryIntent("Remember: I only drink tea."), { kind: "save", text: "I only drink tea." })
})

console.log("\nwiring")

check("the dashboard sends saved memory and persists action receipts", () => {
  const dashboard = fs.readFileSync("components/sovereign/dashboard.tsx", "utf8")
  assert.match(dashboard, /buildMalikMemoryContext\(\)/)
  assert.match(dashboard, /buildMalikActionInstruction\(actionPlan\)/)
  assert.match(dashboard, /actionPlan: reviveMalikActionPlan/)
  assert.match(dashboard, /settleMalikActionPlan/)
})

check("the chat exposes a compact plan and explicit action buttons", () => {
  const chat = fs.readFileSync("components/sovereign/chat-view.tsx", "utf8")
  assert.match(chat, /MalikActionPlanCard/)
  assert.match(chat, /Action receipt/)
  assert.match(chat, /Внешних действий:/)
  assert.match(chat, /onOpenActionTarget/)
})

console.log(failures ? `\n${failures} failing\n` : "\nall Action OS checks passed\n")
process.exit(failures ? 1 : 0)
