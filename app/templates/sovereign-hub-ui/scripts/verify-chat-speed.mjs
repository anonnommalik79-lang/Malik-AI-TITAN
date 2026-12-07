// Chat speed contracts, each from a measured live answer:
// - «Глубоко», MAX and Work must not turn a short everyday question into a
//   minutes-long job; real tasks keep the deep path.
// - Google News redirect links are never opened (4 of them cost a news answer 11 s).
// - A quick answer stops waiting for the slowest site soon after the first page.
// - Overviews and long documents stream as they are written, web sources or
//   not (a 20 s plan sat on «Думаю…»); current facts still wait for the check.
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

const UNREADABLE = new RegExp(/const UNREADABLE_PAGE_HOSTS = \/(.+)\/iu/u.exec(router)?.[1] || "^$", "iu")
assert.ok(UNREADABLE.test("news.google.com"), "Google News redirect links are not opened")
assert.ok(!UNREADABLE.test("tengrinews.kz") && !UNREADABLE.test("google.com"), "real publishers are still read")
assert.match(router, /pageCandidates = unique\.filter\([^\n]*!UNREADABLE_PAGE_HOSTS\.test\(source\.domain\)\)/)
assert.match(router, /const FAST_READ_GRACE_MS = 1500/)
assert.match(router, /const quick = mode === "fast" && !retail && !intent\.publicLookup && !intent\.lastOccurrence && !intent\.news && !intent\.window\r?\n/,
  "prices, public lookups, past editions and news keep waiting for their exact pages")
assert.match(router, /grace = setTimeout\(\(\) => settle\.abort\(\), FAST_READ_GRACE_MS\)/)

const stream = /onToken: \(format \|\| attribution \|\| freshness\.needsSearch \|\| truthNeedsLiveEvidence\(focus\.searchText\)\) \? undefined : accuracyTokenGate\(focus\.searchText, emitToken, \{ longForm: wantsFullShape\(focus\.shapeText\) \}\)/
assert.match(answer, stream, "overviews and long documents stream even with web sources; current facts, attributions, live truths and strict formats wait")

console.log("PASS chat speed: quick turns stay fast, Google News links are skipped, slow sites are not awaited, overviews and long documents stream")
