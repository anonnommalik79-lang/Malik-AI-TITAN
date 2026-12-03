import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { attributionKind, attributionSystemInstruction, gateAttributionAnswer, isSelfQuestion, selfCreatorReply } from "../lib/ai/attribution-evidence.ts"
import { shouldUseWeb } from "../lib/ai/web-search-policy.ts"

import { classifyFreshness, publicSearchText } from "../lib/ai/freshness-intent.ts"

const factQuestion = "а кто глава тяпляпа"
const foundedQuestion = "когда была основана тяпляп"
assert.equal(attributionKind(factQuestion), "identity")
assert.equal(attributionKind(foundedQuestion), "founding-date")
assert.equal(attributionKind("кто основал группировку?"), "identity")
assert.equal(attributionKind("в каком году появилась эта организация?"), "founding-date")
assert.equal(attributionKind("when was this group founded?"), "founding-date")
assert.equal(attributionKind("когда умер этот политик?"), "biographical-date")
assert.equal(attributionKind("переведи: кто основал компанию"), null)
assert.equal(attributionKind("напиши рассказ про основателя организации"), null)
assert.equal(attributionKind("создай сайт о биографии"), null)
assert.equal(attributionKind("напиши статью про основателя корпорации"), null)
assert.equal(attributionKind("посчитай 2+2"), null)
assert.match(attributionSystemInstruction(factQuestion), /PERSON, ROLE, ORGANIZATION and DATE/)

assert.equal(shouldUseWeb(factQuestion), true, "Identity should not skip search")
assert.equal(shouldUseWeb(foundedQuestion), true, "Historical dates should not skip search")
assert.equal(shouldUseWeb(factQuestion, { disableResearch: true }), false, "Respect web opt-out")
assert.equal(shouldUseWeb("кто глава тяпляпа без интернета"), false, "Explicit no-web")
assert.equal(shouldUseWeb("переведи: кто глава тяпляпа"), false, "Translation not research")
assert.equal(shouldUseWeb("напиши рассказ про главу тяпляпа"), false, "Fiction not research")
assert.equal(shouldUseWeb("посчитай 5 + 2"), false, "Arithmetic stays offline")

for (const question of [
  "Напиши пример на React и дай ссылку на официальную документацию",
  "Напиши код на TypeScript и сверь пример с официальной документацией",
  "Write a minimal React example and cite the official docs",
]) {
  assert.equal(shouldUseWeb(question, { research: false }), true, "An explicit request for primary documentation is a deliverable")
  assert.equal(shouldUseWeb(question, { disableResearch: true }), false, "The hard no-web setting still wins")
}
assert.equal(shouldUseWeb("Напиши пример на React"), false, "A standalone code task does not need web")
assert.equal(shouldUseWeb("Напиши код на React без интернета, укажи официальную документацию если знаешь"), false)

const privateCode = "Сверь использование React с официальной документацией.\n```ts\nconst customer = 'PRIVATE_INTERNAL_ID';\n```"
assert.equal(shouldUseWeb(privateCode), true)
assert.match(publicSearchText(privateCode), /React/)
assert.doesNotMatch(publicSearchText(privateCode), /PRIVATE_INTERNAL_ID|const customer/)
assert.equal(classifyFreshness("Исправь формат.\n~~~ts\n// cite the official docs\n~~~").needsSearch, false)
assert.equal(publicSearchText("React docs\n```ts\nconst customer = 'PRIVATE_INTERNAL_ID'"), "React docs")

const sources = [
  {
    url: "https://independent-history.example/articles/one",
    title: "История казанской группировки",
    snippet: "Сергей Антипов основал эту группировку в 1974 году. Создание относится к началу 1970-х.",
  },
  {
    url: "https://regional-archive.example/history/two",
    title: "Группировка и её основатели",
    snippet: "В 1974 году основателем группировки был Сергей Антипов, которого называют одним из организаторов.",
  },
]
const pass = (question, answer, refs = sources) => gateAttributionAnswer({
  question, answer, sources: refs, searchEnabled: true,
})
assert.equal(pass(factQuestion, "Её основателем был Сергей Антипов.").withheld, false)
assert.equal(pass(foundedQuestion, "Организация была основана в 1974 году.").withheld, false)
assert.equal(pass(factQuestion, "Её основателем был Анвар Халиуллин.").withheld, true)
assert.equal(pass(factQuestion, "Её основателем был Сергей Антипов. Он погиб в 1994 году.").withheld, true)
const conflictingSourcePages = [
  { url: "https://one.example/story", title: "Группировка", snippet: "Анвар Халиуллин не был основателем группы. Её создал Сергей Антипов в 1974 году." },
  { url: "https://two.example/story", title: "История группировки", snippet: "Анвар Халиуллин не был главой группы. Основателем был Сергей Антипов в 1974 году." },
]
assert.equal(pass(factQuestion, "Основателем был Анвар Халиуллин.", conflictingSourcePages).withheld, true, "A negated statement is not support")
const dateForDifferentPerson = [
  { url: "https://history-one.example/group", title: "История группировки", snippet: "Сергей Антипов основал группировку в 1974 году. Другой её участник был убит в 1994 году." },
  { url: "https://history-two.example/group", title: "История и даты", snippet: "В 1974 году Сергей Антипов создал банду. Другой руководитель погиб в 1994 году." },
]
assert.equal(pass(factQuestion, "Сергей Антипов погиб в 1994 году.", dateForDifferentPerson).withheld, true, "A nearby death date of another person must not be reassigned")
assert.equal(pass(foundedQuestion, "Организация была основана в 1988 году.").withheld, true)
assert.equal(pass(foundedQuestion, "Организация появилась в конце 1980-х.").withheld, true)
assert.equal(pass(factQuestion, "Создателем был некий Халиуллин.").withheld, true)
assert.equal(pass(factQuestion, "Считается, что главным был Анвар Халиуллин.", sources.slice(0, 1)).withheld, true)
assert.equal(pass(factQuestion, "Её основателем был Сергей Антипов.", [sources[0], { ...sources[0], url: "https://independent-history.example/duplicate" }]).withheld, true)
assert.equal(pass(factQuestion, "Не удалось подтвердить имя руководителя.").withheld, false)

const off = gateAttributionAnswer({ question: factQuestion, answer: "Анвар Халиуллин", sources, searchEnabled: false })
assert.equal(off.withheld, true)
assert.match(off.content, /поиск отключён/)
assert.equal(pass(factQuestion, "Имя выдумано", []).withheld, true)
const generic = pass("как работает React?", "React — библиотека", [])
assert.equal(generic.withheld, false, "Non-sensitive questions must not be censored")

// Production regression: a multi-founder answer can mix Cyrillic and Latin
// sources without converting proper company names into imaginary people.
const appleQuestion = "Кто основал компанию Apple, в каком году и на основании каких источников?"
const appleSources = [
  { url:"https://university-history.example/apple", title:"Apple company history",
    snippet:"Apple was founded in 1976 by Steve Jobs, Steve Wozniak and Ronald Wayne. Apple Computer was established in April." },
  { url:"https://museum-history.example/apple", title:"История Apple",
    snippet:"Компанию Apple основали в 1976 году Стив Джобс, Стив Возняк и Рональд Уэйн. Apple Computer — первоначальное название." },
]
const apple = answer => gateAttributionAnswer({question:appleQuestion,answer,sources:appleSources,searchEnabled:true})
assert.equal(attributionKind(appleQuestion),"identity")
const appleAnswer = "Apple была основана в 1976 году. Основатели: Стив Джобс, Стив Возняк и Рональд Уэйн."
assert.equal(apple(appleAnswer).withheld,false,"Historical multi-founder answer with independent bilingual evidence should survive")
assert.equal(apple("Основатели Apple — Стив Джобс и Билл Гейтс.").withheld,true,"Fabricated co-founder must never pass")
assert.match(apple("Основатели Apple — Стив Джобс и Билл Гейтс.").content,/Стив Джобс/,"Verified co-founder must survive partial rejection")
assert.doesNotMatch(apple("Основатели Apple — Стив Джобс и Билл Гейтс.").content,/Билл Гейтс/,"Unsupported name must not be repeated")
assert.equal(apple("Apple основана в 1988 году. Основатели: Стив Джобс, Стив Возняк и Рональд Уэйн.").withheld,true,"Wrong founding year must fail")
const offTopic = [{url:"https://unrelated-history.example/other",title:"Другой бизнес",snippet:"Apple названа в заголовке. Билл Гейтс основал компанию Microsoft в 1975 году."}, appleSources[0]]
assert.equal(gateAttributionAnswer({question:appleQuestion,answer:"Apple основал Билл Гейтс.",sources:offTopic,searchEnabled:true}).withheld,true,"Other-company evidence must not validate an attribution")

const router = readFileSync(new URL("../lib/malik-god-router.ts", import.meta.url), "utf8")
const policy = readFileSync(new URL("../lib/ai/web-search-policy.ts", import.meta.url), "utf8")
const bufferedConditions = router.match(/onToken:\s*\(([^\n]+)\)\s*\?\s*undefined\s*:\s*accuracyTokenGate\(/u)?.[1]
assert.ok(bufferedConditions, "The selected model must gate unverified output before streaming")
assert.match(bufferedConditions, /(?:^|\|\|)\s*attribution\s*(?:\|\||$)/u)
assert.match(bufferedConditions, /(?:^|\|\|)\s*freshness\.needsSearch\s*(?:\|\||$)/u)
assert.match(router, /gateAttributionAnswer\(\{ question: focus\.searchText/)
assert.match(router, /legacyAttribution && !usedWeb/)
assert.match(policy, /if \(attributionKind\(text\)\) return true/)

// The assistant's own identity is product knowledge, never a web lookup.
for (const q of ["Кто тебя создал?", "Кто создал Malik AI?", "Кто твой создатель?", "Who created you?", "Сені кім жасады?", "Когда тебя создали?"]) {
  assert.equal(isSelfQuestion(q), true, q)
  assert.equal(attributionKind(q), null, q)
}
assert.match(selfCreatorReply("Кто тебя создал?"), /Абдумалик.*Sovereign Hub/u)
assert.match(selfCreatorReply("Who created you?"), /Abdumalik.*Sovereign Hub/u)
assert.match(selfCreatorReply("Сені кім жасады?"), /Абдумалик жасаған/u)
assert.equal(selfCreatorReply("Когда тебя создали?"), "", "no founding date is published, so the model answers with the identity instruction")
for (const q of ["Кто создал Telegram?", "Кто основал Tesla?", "Расскажи, как ты создал этот сайт"]) {
  assert.equal(isSelfQuestion(q), false, q)
  assert.equal(selfCreatorReply(q), "", q)
}
assert.equal(attributionKind("Кто создал Telegram?"), "identity")
assert.match(readFileSync(new URL("../lib/malik-god-router.ts", import.meta.url), "utf8"), /\|\| selfCreatorReply\(requestPrompt\)/)

console.log("MALIK historical attribution evidence gate PASS")
