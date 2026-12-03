import assert from "node:assert/strict"
import fs from "node:fs"
import { workTestLoader } from "./work-test-loader.mjs"

// Execute real dependencies too; the shared audit now restores a claim ledger.
const loadTypeScriptModule = workTestLoader({})

const { auditAnswerFacts } = loadTypeScriptModule("lib/ai/fact-audit.ts")

let failures = 0
function check(name, fn) {
  try {
    fn()
    console.log(`  ok  ${name}`)
  } catch (error) {
    failures += 1
    console.error(`  FAIL ${name}\n       ${String(error.message).split("\n")[0]}`)
  }
}

const source = (snippet, title = "Отчёт") => ({ title, url: "https://example.org/a", domain: "example.org", snippet })
const audit = (answer, sources, prompt) => auditAnswerFacts({ answer, sources, prompt })
const claimFor = (result, value) => result.claims.find((claim) => claim.value === value)

console.log("\nMALIK Fact grounding audit")

/* ---------------------------------------------------------------- silence */

check("stays silent when no page was read", () => {
  assert.equal(audit("Рынок вырос на 42% в 2024 году.", []), null)
})

check("stays silent when the answer states no checkable figure", () => {
  assert.equal(audit("Рынок заметно вырос за последний год.", [source("рынок вырос")]), null)
})

check("stays silent on an empty answer", () => {
  assert.equal(audit("", [source("42%")]), null)
})

/* ------------------------------------------------------- grounded figures */

check("confirms a figure the page states, and names the page", () => {
  const result = audit("Доля выросла до 42%.", [source("нет чисел"), source("доля достигла 42% по итогам года")])
  assert.equal(result.status, "clean")
  assert.equal(result.missing, 0)
  assert.deepEqual(claimFor(result, "42%").sourceIndexes, [2])
  assert.equal(claimFor(result, "42%").verdict, "supported")
})

check("accepts a percentage rounded to the place it was written to", () => {
  const result = audit("Доля — 42%.", [source("точное значение 42,3 процента")])
  assert.equal(result.missing, 0)
})

check("rejects a percentage that disagrees with the page", () => {
  const result = audit("Доля — 85%.", [source("доля составила 83%")])
  assert.equal(result.missing, 1)
  assert.equal(claimFor(result, "85%").verdict, "missing")
})

check("accepts a large amount rounded into a sentence", () => {
  const result = audit("Выручка — 1,2 млн долларов.", [source("revenue reached 1 247 000 USD last year")])
  assert.equal(result.missing, 0, JSON.stringify(result.claims))
})

check("matches a scaled amount written out in full on the page", () => {
  const result = audit("Компания привлекла 3,5 млн.", [source("привлекла 3 500 000 тенге")])
  assert.equal(result.missing, 0)
})

check("matches a scaled amount written with the scale word on the page", () => {
  const result = audit("Выручка 2 400 000 долларов.", [source("revenue of 2.4 million dollars")])
  assert.equal(result.missing, 0)
})

check("treats thousands separators as the same number", () => {
  const result = audit("Продано 12 400 машин.", [source("12,400 units sold")])
  assert.equal(result.missing, 0)
})

check("accepts an amount the page rounds differently within its own precision", () => {
  const result = audit("Сумма 12 400 тенге.", [source("итог 12 437 тенге")])
  assert.equal(result.missing, 0)
})

check("counts a year only when the page states that exact year", () => {
  const good = audit("Запуск состоялся в 2024 году.", [source("launched in 2024")])
  assert.equal(good.missing, 0)
  const bad = audit("Запуск состоялся в 2019 году.", [source("launched in 2024")])
  assert.equal(bad.missing, 1)
})

check("a year is never matched by a nearby year", () => {
  const result = audit("Правило действует с 2021 года.", [source("в силе с 2024 года")])
  assert.equal(claimFor(result, "2021 года").verdict, "missing")
})

/* ---------------------------------------------------- invented statistics */

check("flags a figure that appears in none of the pages", () => {
  const result = audit(
    "Рынок вырос на 42% и достиг 8,3 млрд долларов.",
    [source("рынок вырос на 42% за год, данных по объёму нет")],
  )
  assert.equal(result.status, "flagged")
  assert.equal(result.missing, 1)
  assert.equal(claimFor(result, "8,3 млрд").verdict, "missing")
  assert.match(claimFor(result, "8,3 млрд").note, /нет ни в одном/i)
})

check("puts the problems at the top of the list", () => {
  const result = audit(
    "Доля 42%, выручка 8,3 млрд, год 2024.",
    [source("доля 42% в 2024 году")],
  )
  assert.equal(result.claims[0].verdict, "missing")
})

check("keeps the sentence the figure stands in", () => {
  const result = audit("Первый абзац.\n\nРынок достиг 8,3 млрд долларов в 2024 году.", [source("2024")])
  assert.match(claimFor(result, "8,3 млрд").sentence, /Рынок достиг/)
})

/* -------------------------------------------------- citation arithmetic */

check("flags a citation pointing past the end of the source list", () => {
  const result = audit("Так считает отрасль [7]. Доля 42% [1].", [source("доля 42%"), source("b"), source("c")])
  const broken = claimFor(result, "[7]")
  assert.equal(broken.verdict, "bad-citation")
  assert.match(broken.note, /источников всего 3/)
})

check("accepts a citation that points at a real source", () => {
  const result = audit("Доля 42% [2].", [source("a"), source("доля 42%")])
  assert.equal(result.claims.some((claim) => claim.kind === "citation"), false)
  assert.equal(result.status, "clean")
})

check("does not read a citation marker as a figure", () => {
  const result = audit("Год 2024 [2024].", [source("2024")])
  assert.equal(result.claims.filter((claim) => claim.kind === "figure").length, 1)
})

check("reports a broken citation once, however often it is repeated", () => {
  const result = audit("Раз [9]. Два [9]. Три [9].", [source("что-то")])
  assert.equal(result.claims.filter((claim) => claim.value === "[9]").length, 1)
  assert.equal(result.brokenCitations, 1)
})

check("speaks up for a broken citation even when the answer states no figure", () => {
  const result = audit("Так считает отрасль [4].", [source("мнение отрасли")])
  assert.equal(result.checked, 0)
  assert.equal(result.status, "flagged")
  assert.match(result.summary, /^1 ссылка ведёт на несуществующий источник$/)
})

check("reports figures and broken citations in one sentence", () => {
  const result = audit("Доля 42% [1], объём 8,3 млрд [5].", [source("доля 42%")])
  assert.equal(result.missing, 1)
  assert.equal(result.brokenCitations, 1)
  assert.match(result.summary, /В источниках найдено 1 из 2 проверенных значений · 1 не найдено · 1 ссылка ведёт на несуществующий источник/)
})

check("does not let a citation index count as a source hit", () => {
  const result = audit("Доля 42% [1].", [source("в источнике есть только слово доля")])
  assert.equal(claimFor(result, "42%").verdict, "missing")
})

/* ------------------------------------------------------------ false alarms */

check("ignores numbers inside a fenced code block", () => {
  const answer = "Вот код:\n\n```js\nconst port = 8080\nconst limit = 999999\n```\n\nПорт берётся из конфига."
  assert.equal(audit(answer, [source("конфигурация сервера")]), null)
})

check("ignores numbers inside inline code", () => {
  assert.equal(audit("Поставь `max_tokens = 4096` в конфиг.", [source("настройка")]), null)
})

check("ignores numbers inside a link", () => {
  assert.equal(audit("Смотри https://example.org/2019/07/12345 — там всё.", [source("страница")]), null)
})

check("ignores a version number", () => {
  assert.equal(audit("Проект собран на Next.js 16.1 и React 19.2.", [source("сборка")]), null)
})

check("ignores counting and structure", () => {
  assert.equal(audit("Есть 5 причин. Доставка занимает 24 часа. Это топ-10 рынка.", [source("рынок")]), null)
})

check("counts a number the user supplied in the question as grounded", () => {
  const result = audit("При выручке 750 000 тенге налог составит эту сумму.", [source("ставка налога")], "у меня выручка 750 000 тенге")
  assert.equal(result.missing, 0)
  assert.match(claimFor(result, "750 000 тенге").note, /из вашего вопроса/i)
})

/* ---------------------------------------------------------------- shaping */

check("reports the same figure once, however often the answer repeats it", () => {
  const result = audit("Доля 42%. Ещё раз: 42%. И снова 42%.", [source("доля 42%")])
  assert.equal(result.claims.filter((claim) => claim.value === "42%").length, 1)
  assert.equal(result.checked, 1)
})

check("caps the reported list but keeps the counts honest", () => {
  const answer = Array.from({ length: 60 }, (_, index) => `Показатель ${1000 + index * 7} единиц.`).join(" ")
  const result = audit(answer, [source("нет чисел здесь")])
  assert.equal(result.checked, 60)
  assert.equal(result.missing, 60)
  assert.equal(result.claims.length, 24)
})

check("summarises a clean answer without alarming the reader", () => {
  const result = audit("Доля 42% и 2024 год.", [source("доля 42% в 2024 году")])
  assert.equal(result.status, "clean")
  assert.match(result.summary, /^В источниках найдено 2 из 2 проверенных значений$/)
})

check("summarises a flagged answer with the count that needs checking", () => {
  const result = audit("Доля 42%, объём 8,3 млрд.", [source("доля 42%")])
  assert.match(result.summary, /В источниках найдено 1 из 2 проверенных значений · 1 не найдено/)
})

check("reports checked values without describing them as verified facts", () => {
  assert.match(audit("Доля 42%.", [source("доля 41%")]).summary, /0 из 1 проверенных значений/)
  assert.match(audit("A 1100, B 1200, C 1300, D 1400, E 1500.", [source("нет")]).summary, /из 5 проверенных значений/)
  assert.match(audit("A 1100, B 1200, C 1300, D 1400, E 1500, F 1600, G 1700, H 1800, I 1900 год, J 2000 год, K 1150.", [source("нет")]).summary, /из 11 проверенных значений/)
})

check("never returns more shape than the stream can carry", () => {
  const result = audit("Доля 42% и объём 8,3 млрд.", [source("доля 42%")])
  const json = JSON.stringify(result)
  assert.ok(json.length < 40_000, `payload too large: ${json.length}`)
  for (const claim of result.claims) {
    assert.ok(claim.sentence.length <= 171, claim.sentence)
    assert.ok(["supported", "missing", "bad-citation"].includes(claim.verdict))
    assert.ok(["figure", "citation"].includes(claim.kind))
  }
})

check("gives every claim a stable id so the UI can key on it", () => {
  const result = audit("Доля 42%, объём 8,3 млрд [9].", [source("доля 42%")])
  const ids = result.claims.map((claim) => claim.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(ids, audit("Доля 42%, объём 8,3 млрд [9].", [source("доля 42%")]).claims.map((claim) => claim.id))
})

/* ------------------------------------- answers written without any source */

const { describeUncheckedAnswer, recheckFigure, normalizeFactAudit } = loadTypeScriptModule("lib/ai/fact-audit.ts")

check("says nothing about an answer that states no figure", () => {
  assert.equal(describeUncheckedAnswer({ answer: "Рынок заметно вырос за год." }), null)
  assert.equal(describeUncheckedAnswer({ answer: "" }), null)
})

check("reports an unsourced answer as unchecked rather than staying quiet", () => {
  const result = describeUncheckedAnswer({ answer: "Доля рынка — 42%, а объём 8,3 млрд." })
  assert.equal(result.status, "unchecked")
  assert.equal(result.checked, 2)
  assert.equal(result.supported, 0)
  assert.equal(result.missing, 0)
  assert.equal(result.brokenCitations, 0)
  assert.ok(result.claims.every((claim) => claim.verdict === "unchecked"))
  assert.match(result.summary, /^Ответ написан без источников — 2 факта не проверены$/)
})

check("an unsourced answer with one figure reads in the singular", () => {
  assert.match(describeUncheckedAnswer({ answer: "Доля 42%." }).summary, /факт не проверен$/)
})

check("never offers to fact-check a code answer", () => {
  // Ports, timeouts and buffer sizes are settings, not claims about the world.
  const answer = "Поставь таймаут:\n\n```js\nconst timeout = 30000\n```\n\nПорт 8080 менять не надо, и лимит 65536 тоже."
  assert.equal(describeUncheckedAnswer({ answer }), null)
})

check("the unchecked scan ignores exactly what the audit ignores", () => {
  assert.equal(describeUncheckedAnswer({ answer: "```js\nconst n = 99999\n```" }), null)
  assert.equal(describeUncheckedAnswer({ answer: "Собрано на Next.js 16.1." }), null)
  assert.equal(describeUncheckedAnswer({ answer: "Есть 5 причин и 24 часа." }), null)
  assert.equal(describeUncheckedAnswer({ answer: "https://example.org/2019/12345" }), null)
})

check("the unchecked scan reports a repeated figure once", () => {
  assert.equal(describeUncheckedAnswer({ answer: "42%. Снова 42%. И ещё 42%." }).checked, 1)
})

check("an unchecked audit survives the trip over the wire", () => {
  const original = describeUncheckedAnswer({ answer: "Доля 42% и объём 8,3 млрд." })
  const back = normalizeFactAudit(JSON.parse(JSON.stringify(original)))
  assert.equal(back.status, "unchecked")
  assert.deepEqual(back, original)
})

check("a forged unchecked status cannot hide a real problem", () => {
  const result = normalizeFactAudit({ checked: 2, supported: 1, missing: 1, brokenCitations: 0, status: "unchecked", summary: "x", claims: [] })
  assert.equal(result.status, "flagged")
})

/* ------------------------------------------- one figure, checked properly */

check("clears a flag when the figure turns up on pages fetched for it", () => {
  const result = recheckFigure({ claim: "8,3 млрд", sources: [source("объём рынка составил 8,3 млрд долларов")] })
  assert.equal(result.verdict, "supported")
  assert.deepEqual(result.sourceIndexes, [1])
  assert.match(result.summary, /Подтверждено/)
})

check("keeps the flag when pages fetched for the figure do not have it", () => {
  const result = recheckFigure({ claim: "8,3 млрд", sources: [source("рынок растёт"), source("данных нет")] })
  assert.equal(result.verdict, "missing")
  assert.match(result.summary, /2 страницы прочитано, числа нет ни на одной/)
})

check("says so plainly when the search came back empty", () => {
  assert.match(recheckFigure({ claim: "8,3 млрд", sources: [] }).summary, /открытые источники ничего не вернули/i)
})

check("re-checking applies the same rounding rules as the first pass", () => {
  assert.equal(recheckFigure({ claim: "1,2 млн", sources: [source("1 247 000")] }).verdict, "supported")
  assert.equal(recheckFigure({ claim: "2021 году", sources: [source("в 2024 году")] }).verdict, "missing")
})

check("declines a claim with no figure in it instead of guessing", () => {
  assert.equal(recheckFigure({ claim: "рынок вырос", sources: [source("рынок вырос")] }), null)
})

check("counts pages in Russian without breaking grammar", () => {
  const pages = (n) => recheckFigure({ claim: "999 999", sources: Array.from({ length: n }, () => source("пусто")) }).summary
  assert.match(pages(1), /1 страница прочитана|1 страница прочитано/)
  assert.match(pages(3), /3 страницы прочитано/)
  assert.match(pages(7), /7 страниц прочитано/)
})

/* -------------------------------------------------------- reading it back */

check("reads its own output back unchanged", () => {
  const original = audit("Доля 42%, объём 8,3 млрд [9].", [source("доля 42%")])
  assert.deepEqual(normalizeFactAudit(JSON.parse(JSON.stringify(original))), original)
})

check("drops anything that is not a real audit", () => {
  for (const value of [null, undefined, "", 0, [], {}, { checked: "нет" }, { claims: [] }]) {
    assert.equal(normalizeFactAudit(value), null, JSON.stringify(value))
  }
})

check("drops malformed claim rows rather than half-drawing them", () => {
  const result = normalizeFactAudit({
    checked: 2,
    supported: 1,
    missing: 1,
    brokenCitations: 0,
    summary: "В источниках найдено 1 из 2 проверенных значений · 1 не найдено",
    claims: [
      { id: "ok", value: "42%", verdict: "supported", sourceIndexes: [1, "x", -3] },
      { id: "", value: "нет id", verdict: "supported" },
      { id: "bad-verdict", value: "8,3 млрд", verdict: "мнение" },
      "не объект",
    ],
  })
  assert.equal(result.claims.length, 1)
  assert.deepEqual(result.claims[0].sourceIndexes, [1])
  assert.equal(result.claims[0].kind, "figure")
})

check("recomputes the status it was handed, rather than trusting it", () => {
  const result = normalizeFactAudit({ checked: 3, supported: 1, missing: 2, status: "clean", summary: "врёт", claims: [] })
  assert.equal(result.status, "flagged")
})

/* ----------------------------------------------------------- the wiring */

const read = (file) => fs.readFileSync(file, "utf8")

check("the router audits every answer written from open pages", () => {
  const router = read("lib/malik-god-router.ts")
  assert.match(router, /import \{ auditAnswerFacts, describeUncheckedAnswer, type MalikFactAudit \} from "@\/lib\/ai\/fact-audit"/)
  // Card blocks are audited as their text (lib/ai/answer-cards.ts), like any other sentence.
  assert.match(router, /factAudit: auditGroundedAnswer\(answerCardsToText\((?:verifiedText|content), \{ sources, userText: \w+ \}\), sources, prompt, verified\.report, freshness\.needsSearch/)
  // Audit the final evidence-gated text on both paths, including an honest
  // replacement when a draft contains an invented source citation, and the
  // direct deadline-rescue path added after this assertion was first written.
  assert.equal([...router.matchAll(/factAudit: auditGroundedAnswer\(answerCardsToText\((?:verifiedText|content), \{ sources, userText: \w+ \}\), sources, prompt, verified\.report, freshness\.needsSearch/g)].length, 3)
  assert.match(router, /verifiedText = attributionAudit\.content[\s\S]{0,450}content = verifiedText \+ computedVisual/u)
  assert.match(router, /factAudit: answer\.factAudit \?\? null/)
})

check("a failing audit can never take the answer down with it", () => {
  const router = read("lib/malik-god-router.ts")
  const guard = router.slice(router.indexOf("function auditGroundedAnswer"))
  assert.match(guard.slice(0, guard.search(/\r?\n\}/u) + 3), /try \{[\s\S]*catch/)
})

check("the chat stream carries the audit on its done event", () => {
  const stream = read("app/api/stream/route-impl.ts")
  assert.match(stream, /const previousAudit = \("factAudit" in answer \? answer\.factAudit : null\)/)
  assert.match(stream, /factAudit,\s*truthLedger: ledger/)
  assert.match(stream, /const factAudit = ledger \? \{ \.\.\.\(previousAudit/)
})

check("the dashboard keeps the audit on the message it belongs to", () => {
  const dashboard = read("components/sovereign/dashboard.tsx")
  assert.match(dashboard, /import \{ normalizeFactAudit \} from "@\/lib\/ai\/fact-audit"/)
  assert.match(dashboard, /factAudit: normalizeFactAudit\(payload\?\.factAudit\)/)
})

check("the chat renders the audit above the source list", () => {
  const view = read("components/sovereign/chat-view.tsx")
  assert.match(view, /function FactAuditPanel\(/)
  assert.match(view, /visibleResearch\?\.factAudit && worthFactAuditPanel\(visibleResearch\.factAudit, displayContent\) \? \(\s*<FactAuditPanel/)
  assert.ok(
    view.indexOf("<FactAuditPanel") < view.lastIndexOf("research={visibleResearch} />"),
    "the verdict must come before the reading list",
  )
})

check("the audit is part of the JSON chat answer too", () => {
  assert.match(read("lib/malik-god-router.ts"), /export function asJson[\s\S]*factAudit/)
})

check("an answer with no sources still gets a verdict, not silence", () => {
  const router = read("lib/malik-god-router.ts")
  assert.match(router, /if \(!sources\.length\) return describeUncheckedAnswer\(\{ answer: content, prompt, computedLines \}\)/)
})

/* -------------------------------------------- verification the reader runs */

check("the on-demand verification route exists and is guarded", () => {
  const route = read("app/api/ai/verify/route.ts")
  assert.match(route, /readJsonBodyLimited\(request, MAX_BODY_BYTES\)/, "must cap the request body")
  assert.match(route, /if \(!entitlement\.authenticated\)/, "a search costs money; it needs a signed-in user")
  assert.match(route, /status: 401/)
  assert.match(route, /gatherSourcesForPrompt\(query\)/)
  assert.match(route, /recheckFigure\(\{ claim, sources, prompt: question \}\)/)
  assert.match(route, /auditAnswerFacts\(\{\s*answer,\s*sources,\s*prompt:\s*question\s*\}\)/)
})

check("the route searches for the figure inside its own subject", () => {
  // "200 тысяч" on its own returns a dictionary entry, not a fact.
  const route = read("app/api/ai/verify/route.ts")
  assert.match(route, /\[question, sentence \|\| claim\]\.filter\(Boolean\)\.join/)
})

check("the router exposes its research pipeline for a re-check", () => {
  assert.match(read("lib/malik-god-router.ts"), /export async function gatherSourcesForPrompt\(prompt: string/)
})

check("a flagged or unchecked figure carries the button that checks it", () => {
  const view = read("components/sovereign/chat-view.tsx")
  assert.match(view, /const canRecheck = Boolean\(onRecheck\) && claim\.kind === "figure" && \(verdict === "missing" \|\| verdict === "unchecked"\)/)
  assert.match(view, /Проверить это число/)
  assert.match(view, /clientFetchWithTimeout\("\/api\/ai\/verify"/)
})

check("an unsourced answer offers to check itself", () => {
  const view = read("components/sovereign/chat-view.tsx")
  assert.match(view, /\{unchecked && answer && \(!shown\.ledger \|\| shown\.ledger\.claims\.some\(claim => claim\.origin === "external-fact"\)\) \? \(/)
  assert.match(view, /checkWholeAnswer/)
})

check("a re-check is given the question, or it is not offered at all", () => {
  const view = read("components/sovereign/chat-view.tsx")
  assert.match(view, /onRecheck=\{question \? recheckClaim : undefined\}/)
  assert.match(view, /messages\.slice\(0, index\)\.reverse\(\)\.find\(\(item\) => item\.role === "user"\)/)
})

console.log(failures ? `\n${failures} check(s) failed\n` : "\nfact grounding audit: all checks passed\n")
process.exit(failures ? 1 : 0)
