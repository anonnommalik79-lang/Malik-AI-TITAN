// Execute the real renderer, not source-pattern assertions. No model/API calls.
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import ts from "typescript"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..")
const modules = new Map()
function load(file) {
  if (modules.has(file)) return modules.get(file).exports
  const module = { exports: {} }
  modules.set(file, module)
  const js = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText
  new Function("require", "module", "exports", js)((id) => {
    if (id.endsWith(".css")) return {}
    if (!id.startsWith("@/") && !id.startsWith(".")) return require(id)
    const base = id.startsWith("@/") ? path.join(root, id.slice(2)) : path.resolve(path.dirname(file), id)
    const target = [base, base + ".ts", base + ".tsx"].find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile())
    assert(target, "Missing module: " + id)
    return load(target)
  }, module, module.exports)
  return module.exports
}
const { MalikMarkdown } = load(path.join(root, "components/sovereign/MalikMarkdown.tsx"))
const { subjectCitationUrl } = load(path.join(root, "lib/ai/citation-names.ts"))
const fence = (kind, block) => "```" + kind + "\n" + JSON.stringify({ version: 1, ...block }) + "\n```"
const photo = (name, query) => fence("malik-photos", { subjects: [{ name, query, kind: "entity", layout: "landscape" }] })
const render = (text, question = "Расскажи про Медеу и Шымбулак", citations = []) => renderToStaticMarkup(React.createElement(MalikMarkdown, { text, citations, visualContext: { question, isLatest: true } }))
const count = (html, text) => html.split(text).length - 1
const photoPolicy = load(path.join(root, "lib/ai/reference-visual-policy.ts"))
const presentation = load(path.join(root, "lib/generative-ui/presentation-policy.ts"))
const unrelatedTimeline = fence("malik-visual", { type: "timeline", title: "Фазовая диаграмма", steps: [{ label: "Плавление", date: "1" }, { label: "Кипение", date: "2" }] })
const unsuitable = ["Обычный текст. Фазовая диаграмма, скриншот социальной сети.", photo("Фазовая диаграмма", "Phase diagram"), photo("Скриншот социальной сети", "Social media screenshot"), unrelatedTimeline].join("\n\n")
const conversationalPrompts = ["GPT Dots", "Что такое «GPT Dots»?", "Ты знаешь GPT Dots?", "Теперь понял?", "Ну, теперь ты понял?", "Did you get it now?", "Now, do you understand?", "Енді түсіндің бе?", "ChatGPT Dots деген не?", "What is ChatGPT?", "Расскажи про GitHub", "Клод", "Что такое OpenAI?"]
for (const previousQuestion of ["", "Расскажи про ChatGPT Dots"]) {
  for (const question of conversationalPrompts) {
    const markup = renderToStaticMarkup(React.createElement(MalikMarkdown, { text: unsuitable, allowImages: false, referencePhotos: true, visualContext: { question, previousQuestion, isLatest: true } }))
    assert.doesNotMatch(markup, /data-malik-reference-topic=|data-malik-answer-visual=/, question)
    assert.match(markup, /Обычный текст\./)
    assert.equal(photoPolicy.planReferenceVisuals(question, previousQuestion), null, question)
    assert.equal(photoPolicy.allowsAnswerPhotoHints(question, false, previousQuestion), false, question)
  }
}
for (const question of ["Теперь покажи фото Медеу", "Покажи скриншот GPT Dots", "Фото фазовой диаграммы воды", "Покажи фото голубого озера", "Теперь понял? Покажи фото Медеу", "Сравни ChatGPT и Claude с диаграммой", "Абай Құнанбайұлы", "Посоветуй, что посмотреть в Алматы", "Что такое Claude Monet?"]) {
  assert.equal(presentation.visualPhotosAllowed(question), true, question)
}
console.log("PASS OMEGA visual admission: 26 conversation fixtures keep text only, with 9 positive visual controls")
const sources = [{ title: "Медеу: каток", url: "https://example.com/medeu" }, { title: "Шымбулак: канатная дорога", url: "https://example.com/shymbulak" }]
const mixed = ["### Медеу: каток", photo("Медеу", "Medeu"), "Первый абзац катка [1].", "Второй абзац катка.", "### Шымбулак: курорт", "Первый абзац курорта [2].", photo("Шымбулак", "Shymbulak"), "Второй абзац курорта."].join("\n\n")
const html = render(mixed, undefined, sources)
assert.equal(count(html, 'data-malik-reference-topic="Медеу"'), 1)
assert.equal(count(html, 'data-malik-reference-topic="Шымбулак"'), 1)
const first = html.slice(html.indexOf('data-malik-reference-topic="Медеу"'), html.indexOf('data-malik-reference-topic="Шымбулак"'))
assert.match(first, /Первый абзац катка/)
assert.match(first, /Второй абзац катка/)
assert.doesNotMatch(first, /абзац курорта/)
for (const text of ["Первый абзац катка", "Второй абзац катка", "Первый абзац курорта", "Второй абзац курорта"]) assert.equal(count(html, text), 1)
assert.match(first, /href="https:\/\/example.com\/medeu"[^>]*class="malik-md-link is-subject"/)
assert.match(first, /class="malik-md-cite"/)

const chart = fence("malik-visual", { type: "timeline", title: "Маршрут", steps: [{ label: "Начало", date: "Утро" }, { label: "Конец", date: "Вечер" }] })
const noHints = render("### Медеу: каток\n\nОписание катка.\n\n" + chart + "\n\n### Шымбулак: курорт\n\nОписание курорта.")
assert.equal(count(noHints, "data-malik-reference-topic="), 2, "a chart does not switch off independent subject photos")
assert.match(noHints, /data-malik-answer-visual="timeline"/)
assert.doesNotMatch(noHints, /reference-topic="Медеу: каток"/, "descriptive suffixes are not image search subjects")

const partialHints = render("### Медеу\n\nОписание катка.\n\n" + photo("Медеу", "Medeu") + "\n\n### Шымбулак\n\nОписание курорта.")
assert.equal(count(partialHints, "data-malik-reference-topic="), 2, "one model photo hint must not hide other subjects")
const hero = render("### Медеу\n\nОписание одинокого объекта.\n\n" + photo("Медеу", "Medeu"), "Расскажи про Медеу")
assert.equal(count(hero, "data-malik-hero-visual="), 1)
assert.equal(count(hero, "Описание одинокого объекта"), 1, "hero description is not duplicated below the image")
assert.equal(count(render(mixed, "Расскажи про Медеу и Шымбулак без фото"), "data-malik-reference-topic="), 0)
const abstract = render("## Архитектура процессов\n\n- **Анализ рынка:** исследование аудитории.\n- **Регламенты и SOP:** инструкции.\n- **Контент-маркетинг:** материалы.", "Бизнес под ключ с Claude и ChatGPT")
assert.equal(count(abstract, "data-malik-reference-topic="), 0)
const software = render(["## Как собрать рабочую AI-систему для бизнеса", "План работы.", "### 1. Экосистемы и инструменты", fence("malik-cards", { type: "cards", items: [{ title: "ChatGPT", image: "ChatGPT", text: "Описание инструмента." }, { title: "Claude", image: "Claude", text: "Описание инструмента." }] }), "### 2. Как устроить работу", chart, "### 3. Большое изображение в своём разделе", fence("malik-cards", { type: "hero", item: { title: "Контрольный экран", image: 1, text: "Иллюстрация из источника." } }), "### 4. Сравнение результатов", "### 5. Условия и цены"].join("\n\n"), "Сравни ChatGPT и Claude и предложи AI-архитектуру для бизнеса", sources)
assert.equal(count(software, "data-malik-reference-topic="), 0, "structured software answers retain their own images without decorative searches")
assert.equal(subjectCitationUrl("Медеу", [{ title: "Другой объект", url: "https://example.com/other" }]), "")
assert.equal(subjectCitationUrl("iPhone 16 Pro", [{ title: "iPhone 16", url: "https://example.com/phone" }]), "")
assert.equal(subjectCitationUrl("Медеу", [{ title: "Медеу", url: "javascript:alert(1)" }]), "")
const policy = load(path.join(root, "lib/ai/reference-visual-policy.ts"))
const hints = load(path.join(root, "lib/ai/answer-photo-hints.ts"))
const nvidiaQuestion = "Как зарегистрироваться в NVIDIA?"
const nvidiaPlan = policy.planReferenceVisuals(nvidiaQuestion)
assert.equal(nvidiaPlan.kind, "tutorial")
assert.ok(nvidiaPlan.visualDevice.includes("nvidia"))
assert.ok(nvidiaPlan.queries.every((q) => q.includes("NVIDIA")))
const registration = render("### Как зарегистрироваться\n\n1. **Регистрация**: нажмите Sign Up.\n2. Подтвердите почту.", nvidiaQuestion)
assert.doesNotMatch(registration, /data-malik-reference-topic="Регистрация"/)
for (const generic of ["Регистрация", "Sign Up", "Настройки", "Итог"]) {
  assert.equal(policy.isAbstractPhotoSubject(generic), true)
  const subjects = hints.parseAnswerPhotoHints(JSON.stringify({ version: 1, subjects: [{ name: generic, query: generic, kind: "topic" }] }))
  assert.equal(hints.groundedAnswerPhotoPlans(subjects, "Расскажи про NVIDIA", generic).length, 0)
}
const catalog = load(path.join(root, "lib/media/reference-catalog.ts"))
const originalFetch = globalThis.fetch
try {
  globalThis.fetch = async () => Response.json({ query: { pages: [{ title: "File:Registration historical document.jpg", imageinfo: [{ mime: "image/jpeg", thumburl: "https://upload.wikimedia.org/register.jpg", descriptionurl: "https://commons.wikimedia.org/wiki/File:Registration.jpg" }] }] } })
  assert.deepEqual(await catalog.lookupReferenceImages(nvidiaPlan), [], "a historical register is not an NVIDIA account screenshot")
} finally { globalThis.fetch = originalFetch }
console.log("PASS real answer renderer: full inline descriptions, metadata before/between prose, no duplicate hero, mixed chart/photo answers, partial hints, exact section links and opt-out")
console.log("PASS NVIDIA registration context: generic action hints rejected, exact app/feature preserved, unrelated document rejected")

// Photograph placement must remain above prose, even when model hints arrive last.
const headerHero = render("### Эверест\n\nОписание вершины.\n\n" + photo("Эверест", "Mount Everest"), "Расскажи про Эверест")
assert.equal(count(headerHero, 'data-malik-reference-topic="Эверест"'), 1)
assert(headerHero.indexOf("data-malik-photo-header") < headerHero.indexOf("Описание вершины"))
assert.equal(count(headerHero, "Описание вершины"), 1)
const comparison = render("### Медеу\n\nОписание катка.\n\n### Шымбулак\n\nОписание курорта.\n\n" + photo("Медеу", "Medeu") + "\n\n" + photo("Шымбулак", "Shymbulak"), "Сравни Медеу и Шымбулак")
assert(comparison.indexOf("data-malik-photo-lineup") < comparison.indexOf("Описание катка"))
assert.equal(count(comparison, 'data-malik-reference-topic="Медеу"'), 1)
assert.equal(count(comparison, 'data-malik-reference-topic="Шымбулак"'), 1)
const suppressed = renderToStaticMarkup(React.createElement(MalikMarkdown, { text: "### Эверест\n\nОписание вершины.\n\n" + photo("Эверест", "Mount Everest"), allowImages: false, visualContext: { question: "Расскажи про Эверест", isLatest: true } }))
assert(!suppressed.includes("data-malik-reference-topic="))
console.log("PASS top hero before prose, comparison lineup before descriptions, deduplication and allowImages opt-out")

// The chat keeps model-written image URLs off (allowImages=false) but turns
// verified reference photos on: that split is what brings photos back.
const places = [["Медеу", "Medeu", "Высокогорный каток."], ["Шымбулак", "Shymbulak", "Горнолыжный курорт."], ["Кок-Тобе", "Kok Tobe", "Гора с видом на город."], ["Чарынский каньон", "Charyn Canyon", "Каньон в трёх часах езды."]]
const galleryText = ["## Алматы за выходные", "Четыре места, которые стоит увидеть.", ...places.flatMap(([name, query, description]) => ["### " + name, description, photo(name, query)])].join("\n\n")
const chatProps = { text: galleryText, allowImages: false, referencePhotos: true, visualContext: { question: "Покажи красивые места Алматы", isLatest: true } }
const gallery = renderToStaticMarkup(React.createElement(MalikMarkdown, chatProps))
assert.equal(count(gallery, "data-malik-reference-topic="), 4, "every place gets its photo in the chat")
assert.deepEqual([...gallery.matchAll(/data-malik-editorial="(\d)"/g)].map((match) => match[1]), ["1", "2", "3", "4"], "numbered 01-04 in answer order")
assert.match(gallery, /class="malik-editorial is-wide"[^>]*data-malik-editorial="1"/, "01 is the wide first photo")
assert.match(gallery, /class="malik-editorial is-half is-left"[^>]*data-malik-editorial="2"/)
assert.match(gallery, /class="malik-editorial is-half is-right"[^>]*data-malik-editorial="3"/)
assert.match(gallery, /class="malik-editorial is-wide"[^>]*data-malik-editorial="4"/)
assert.match(gallery, /malik-editorial-eyebrow">Фотогалерея · 4 объекта/)
assert.match(gallery, /malik-editorial-title[^>]*>Алматы за выходные/)
assert.match(gallery, /malik-editorial-lede">Четыре места/)
for (const [, , description] of places) assert.equal(count(gallery, description), 1, "each caption is shown once, under its own photo")
assert(gallery.indexOf("Медеу") < gallery.indexOf("Шымбулак") && gallery.indexOf("Кок-Тобе") < gallery.indexOf("Чарынский"))
const textOnly = renderToStaticMarkup(React.createElement(MalikMarkdown, { ...chatProps, visualContext: { question: "Только текст: места Алматы", isLatest: true } }))
assert(!textOnly.includes("data-malik-reference-topic="), "«только текст» turns photos off")
const noRefs = renderToStaticMarkup(React.createElement(MalikMarkdown, { ...chatProps, referencePhotos: false }))
assert(!noRefs.includes("data-malik-reference-topic=") && !noRefs.includes("malik-editorial"))
// Long sections stay full width; only short captions pair up.
const long = renderToStaticMarkup(React.createElement(MalikMarkdown, { ...chatProps, text: places.flatMap(([name, query, description]) => ["### " + name, (description + " ").repeat(40), photo(name, query)]).join("\n\n") }))
assert(!long.includes("is-half"), "long sections are never squeezed into half a column")
console.log("PASS chat reference photos on with model image URLs off, editorial gallery 01 wide / 02+03 pair / 04 wide, title, lead, opt-outs")
