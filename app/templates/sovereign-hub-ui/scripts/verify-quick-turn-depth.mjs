// «Глубоко», MAX and Work must not turn a short everyday question into a
// minutes-long job; real tasks keep the deep path.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { isFastChatRequest, wantsFullShape } from "../lib/ai/request-kind.ts"

const quick = (prompt) => isFastChatRequest(prompt, []) && !wantsFullShape(prompt)

for (const prompt of [
  "Расскажи коротко про Байконур: что это, где находится и чем знаменит",
  "Где находится Чарынский каньон?",
  "Объясни простыми словами, что такое инфляция и почему растут цены",
  "Какие главные новости в Казахстане за эту неделю?",
]) assert.equal(quick(prompt), true, `a short question stays fast: ${prompt}`)

for (const prompt of [
  "Напиши бизнес-план кофейни в Алматы",
  "Сделай презентацию про Байконур на 10 слайдов",
  "Сравни iPhone 17 и Samsung S26",
  "Подробно расскажи историю Байконура",
  "Напиши на Python функцию, которая проверяет палиндром",
]) assert.equal(quick(prompt), false, `a real task keeps the deep path: ${prompt}`)

const router = await readFile(new URL("../lib/malik-god-router.ts", import.meta.url), "utf8")
const answer = router.slice(router.indexOf("export async function malikGodAnswer"), router.indexOf("export async function malikRescueAnswer"))
assert.match(answer, /const quickTurn = isFastChatRequest\(requestPrompt[^\n]*&& !wantsFullShape\(requestPrompt\)/)
assert.match(answer, /const turnDepth = quickTurn \? "fast" : /)
assert.equal((answer.match(/freshnessMode\(turnDepth\)/g) || []).length, 2, "both research paths read pages by the turn depth")
assert.equal((answer.match(/&& !heavyDepth/g) || []).length, 2, "both lean prompts follow the turn depth")
assert.match(answer, /requestedDepth: turnDepth/)
assert.doesNotMatch(answer, /freshnessMode\(body\?\.responseDepth/, "the raw selector never sets the research depth")

console.log("PASS quick turns: short questions stay fast under «Глубоко», MAX and Work; real tasks keep the deep path")
