import assert from "node:assert/strict"
import test from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader()
const { classifyFreshness, publicSearchText } = load("lib/ai/freshness-intent.ts")
const { conversationFocus } = load("lib/ai/conversation-focus.ts")
const { planIntelligenceTurn, planIntelligenceEvidence } = load("lib/ai/intelligence-engine.ts")
const { shouldUseWeb } = load("lib/ai/web-search-policy.ts")
const { assessSources, finalizeFreshAnswer, unavailableFreshAnswer } = load("lib/live-intelligence/evidence.ts")
const { sufficientReadEvidence, independentReadEvidence } = load("lib/live-intelligence/read-evidence.ts")
const { EvidenceSearchCache, ProviderCircuits, runLiveSearch } = load("lib/live-intelligence/search-engine.ts")
const { ProviderHttpError } = load("lib/live-intelligence/provider-runtime.ts")

const now = new Date("2026-12-03T08:00:00Z")
const yesterday = new Date("2026-12-02T07:00:00Z").toISOString()
const nowString = now.toISOString()
const providers = ["a", "b", "c"]
const topics = [
  ["Какие новости энергетики сегодня?", "What are today's energy news headlines?", "Бүгін энергетикадағы қандай жаңалықтар бар?"],
  ["Какой сейчас курс доллара в Казахстане?", "What is the USD exchange rate in Kazakhstan today?", "Бүгін Қазақстанда доллар бағамы қандай?"],
  ["Какая последняя стабильная версия Next.js?", "What is the latest stable version of Next.js?", "Next.js соңғы тұрақты нұсқасы қандай?"],
  ["Кто сейчас директор Atlas Energy?", "Who is the current CEO of Atlas Energy?", "Atlas Energy компаниясының қазіргі басшысы кім?"],
  ["Умер ли Джон Тейлор?", "Has John Taylor died?", "Джон Тейлор қайтыс болды ма?"],
  ["Какие модели ИИ выпустили сегодня?", "Which AI models were released today?", "Бүгін қандай ЖИ модельдері шығарылды?"],
  ["Какие свежие исследования о Марсе опубликованы?", "What recent research about Mars was published?", "Марс туралы қандай жаңа зерттеулер жарияланды?"],
  ["Сколько стоит iPhone сейчас?", "What is the current price of the iPhone?", "iPhone бағасы қанша?"],
  ["Последние новости экономики за неделю", "Latest economic news this week", "Соңғы аптадағы экономика жаңалықтары"],
]
const names = ["ru", "en", "kk"]
const outcomes = ["unreadable", "outdated", "unauthorized", "limited"]
const source = (id, extra = {}) => ({
  title: id === "a" ? "John Taylor died, his family confirmed" : id === "b" ? "Family announces death of John Taylor" : "John Taylor died following a public statement from relatives",
  domain: id + ".example.org",
  url: "https://publisher-" + id + ".com/news",
  snippet: id === "b" ? "John Taylor died. An official family statement provides the details of his death and identifies relatives."
    : id === "c" ? "A spokesperson reports that John Taylor died. The announcement confirms the public figure passed away earlier today."
    : "John Taylor died. The Taylor family issued a public statement. Fixture economy, software releases, and scientific publications.",
  publishedAt: "2026-12-03T06:10:00Z", readAt: nowString,
  ...extra,
})

for (const [topic, translations] of topics.entries()) {
  for (const [locale, prompt] of translations.entries()) {
    for (const lane of ["Flash", "MAX"]) {
      for (const failure of outcomes) {
        test(`${lane} ${names[locale]} topic ${topic + 1}: ${failure} triggers an independent provider`, async () => {
          const intent = classifyFreshness(prompt, now)
          assert.equal(shouldUseWeb(prompt, { research: false }), true)
          assert.equal(intent.needsSearch, true)
          if (topic === 3) assert.equal(intent.reason, "office-holder")
          if (topic === 4) assert.equal(intent.reason, "life-status")
          const calls = []
          const options = {
            prompt, intent, queries: [prompt], mode: lane === "Flash" ? "fast" : "max", now: () => now.getTime(),
            cache: new EvidenceSearchCache(), circuits: new ProviderCircuits(),
            providers: providers.map((name, i) => ({
              name: `topic-${topic}-${locale}-${lane}-${failure}-${name}`, priority: 50 - 10 * i,
              run: async () => {
                calls.push(name)
                if (name === "a") {
                  if (failure === "unauthorized") throw new ProviderHttpError(401)
                  if (failure === "limited") throw new ProviderHttpError(429, "60")
                  if (failure === "outdated") return [source("old", { publishedAt: "2025-04-08T08:00:00Z" })]
                  return [source("unread", { readAt: undefined })]
                }
                return [source(name)]
              },
            })),
            verify: async leads => leads,
            sufficient: hits => sufficientReadEvidence(hits, intent),
          }
          const result = await runLiveSearch(options)
          assert.equal(calls[0], "a")
          assert.ok(calls.includes("b"), `only ${calls} called for ${prompt}`)
          assert.ok(result.sources.some(hit => hit.url === source("b").url))
          assert.ok(result.fallbackSuccesses >= 1)
          if (failure === "unauthorized" || failure === "limited") assert.equal(result.attempts[0].status, failure === "limited" ? 429 : 401)
        })
      }
    }
  }
}

for (const [prior, question, expected] of [
  ["Кто такой Джон Тейлор?", "Он умер.", /Джон Тейлор.*умер/u],
  ["Кто такой Джон Тейлор?", "Прочитай новости.", /Джон Тейлор/u],
  ["Who is Jane Walker?", "That is wrong.", /Jane Walker/u],
  ["Who leads Atlas Energy?", "Double-check.", /Atlas Energy/u],
  ["Atlas Energy директоры кім?", "Қайта тексер.", /Atlas Energy/u],
  ["Кто директор Atlas Energy?", "Перепроверь.", /Atlas Energy/u],
  ["Последние новости IT вчера", "А сегодня?", /сегодня/u],
  ["Какова цена iPhone в России?", "А в Казахстане?", /в Казахстане/u],
]) {
  test(`contextual search: ${question}`, () => {
    const result = conversationFocus(question, [{ role: "user", content: prior }, { role: "assistant", content: "UNVERIFIED-PRIVATE-ASSISTANT-TEXT" }])
    assert.match(result.searchText, expected)
    assert.doesNotMatch(result.searchText, /UNVERIFIED-PRIVATE/u)
  })
}
for (const [prior, prompt, expected] of [
  ["Кто такой Уоррен Баффет?", "Перепроверь.", /Баффет/u],
  ["Кто такой Уоррен Баффет?", "Это неправда.", /Баффет/u],
  ["Кто такой Уоррен Баффет?", "Поищи нормально.", /Баффет/u],
  ["Кто директор OpenAI?", "Кто теперь директор?", /OpenAI/u],
  ["Who is Jane Walker?", "Double-check.", /Jane Walker/u],
  ["Atlas Energy директоры кім?", "Қайта тексер.", /Atlas Energy/u],
]) {
  test(`public factual recheck reaches chat search: ${prompt}`, () => {
    const messages = [{ role: "user", content: prior }, { role: "assistant", content: "Previous unsupported answer." }]
    const { domain } = planIntelligenceTurn({ prompt, messages })
    const { focus, freshness } = planIntelligenceEvidence({ prompt, messages, domain, now })
    assert.match(focus.searchText, expected)
    assert.equal(freshness.needsSearch, true)
    assert.equal(shouldUseWeb(focus.searchText, { research: false }, domain), true)
  })
}

for (const prompt of ["Привет", "Реши 43 + 19", "Напиши сказку", "Напиши Python функцию сложения", "Hello", "Calculate 43 + 19", "Write a poem", "Сәлем", "Өлең жаз", "Без интернета: свежие новости", "Without browsing, check the latest news", "Интернетсіз бүгінгі жаңалықтар"]) {
  test(`offline task: ${prompt}`, () => assert.equal(shouldUseWeb(prompt), false))
}

test("an explicit challenge bypasses a valid answer cache", async () => {
  const prompt = "Кто CEO Atlas Energy?"
  const cache = new EvidenceSearchCache()
  const circuits = new ProviderCircuits()
  let calls = 0
  const options = { prompt, queries: [prompt], now: () => now.getTime(), cache, circuits, providers: [{ name: "cache-test", run: async () => { calls++; return [source("a")] } }] }
  await runLiveSearch(options)
  assert.equal((await runLiveSearch(options)).cacheHits, 1)
  await runLiveSearch({ ...options, intent: { ...classifyFreshness(prompt, now), recheck: true } })
  assert.equal(calls, 2)
})

test("same wire report and duplicate titles do not count as corroboration", () => {
  const intent = classifyFreshness("Who died today?", now)
  const sameTitle = assessSources("Who died today?", [source("a"), source("b", { title: source("a").title })], intent)
  assert.equal(independentReadEvidence(sameTitle, intent).length, 1)
  const copies = assessSources("Who died today?", [source("a", { snippet: "Reuters report. John Taylor died." }), source("b", { snippet: "Reporting by Reuters. John Taylor died." })], intent)
  assert.equal(independentReadEvidence(copies, intent).length, 1)
})

test("contradictory life-status citations cannot publish a definitive answer", () => {
  const question = "Has John Taylor died?"
  const intent = classifyFreshness(question, now)
  const rows = assessSources(question, [source("a"), source("b", { title: "John Taylor is alive", snippet: "John Taylor is alive and the family rejects reports of his death." })], intent)
  assert.match(finalizeFreshAnswer("John Taylor died [1].", intent, rows, rows, { question, requireRead: true }), /conflicting accounts/u)
})

test("citing an evidence lead cannot verify a current draft", () => {
  const question = "What's the current price of the iPhone?"
  const intent = classifyFreshness(question, now)
  const rows = assessSources(question, [source("a", { readAt: undefined })], intent)
  assert.equal(finalizeFreshAnswer("The iPhone costs $999 [1].", intent, rows, rows, { question, requireRead: true }), unavailableFreshAnswer(intent))
})

test("numbers in a draft must belong to the cited page", () => {
  const question = "What is the current price of the iPhone?"
  const intent = classifyFreshness(question, now)
  const rows = assessSources(question, [source("a", { title: "iPhone product listing", snippet: "The iPhone is currently $899." }), source("b", { title: "iPhone second listing", snippet: "The iPhone is currently $999." })], intent)
  assert.match(finalizeFreshAnswer("The iPhone costs $899 [1].", intent, rows, rows, { question, requireRead: true }), /899/u)
  assert.equal(finalizeFreshAnswer("The iPhone costs $999 [1].", intent, rows, rows, { question, requireRead: true }), unavailableFreshAnswer(intent))
})

test("credentials and attachment data are excluded from outgoing public queries", () => {
  assert.equal(publicSearchText("Проверь новости. password: fake-private-password"), "")
  assert.equal(publicSearchText("Когда вышел Next.js?\n\n[MALIK_ATTACHED_FILE_CONTENT]\nPRIVATE NOTES"), "Когда вышел Next.js?")
})

test("an old official document can establish a rule still published today", () => {
  const question = "What labor legislation applies now?"
  const intent = classifyFreshness(question, now)
  const rows = assessSources(question, [source("a", { url: "https://www.gov.kz/current/labor", title: "Current labor legislation", publishedAt: yesterday.replace("2026", "2020") })], intent)
  assert.equal(sufficientReadEvidence(rows, intent), true)
})
