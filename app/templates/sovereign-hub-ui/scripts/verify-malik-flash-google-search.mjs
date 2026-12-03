// The shared search registry uses Google Grounding only to retrieve leads.
//
// Google cannot be reached from a test, so the Gemini API is played by a fetch
// that answers the documented way: ListModels, then SSE frames of
// GenerateContentResponse with groundingMetadata on the last frame.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader()
const search = load("lib/server/malik-flash-google-search.ts")
const engine = load("lib/business/gemini-engine.ts")

const KEY = "AIzaTESTKEYFLASHAAAAAAAAAAAAAAAAAAAAAA"
const env = { GEMINI_API_KEY: KEY, MALIK_FLASH_GOOGLE_SEARCH: "1", MALIK_FLASH_GEMINI_MODEL: "gemini-2.5-flash,gemini-2.5-flash-lite" }
const sse = frames => new Response(new ReadableStream({
  start(controller) {
    const encoder = new TextEncoder()
    for (const frame of frames) controller.enqueue(encoder.encode("data: " + JSON.stringify(frame) + "\r\n\r\n"))
    controller.close()
  },
}), { status: 200, headers: { "content-type": "text/event-stream" } })
const text = value => ({ candidates: [{ content: { role: "model", parts: [{ text: value }] } }] })
const finish = grounding => ({ candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP", ...(grounding ? { groundingMetadata: grounding } : {}) }],
  usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 12, totalTokenCount: 52 }, modelVersion: "gemini-2.5-flash-001" })
// The key sees Gemini 3 and 2.5, as production keys do.
const visible = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite"]
const models = () => new Response(JSON.stringify({ models: visible.map(id => ({ name: "models/" + id, supportedGenerationMethods: ["generateContent"] })) }), { status: 200 })

function google(answer) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const href = String(url)
    assert.ok(!href.includes("key="), "the key never goes in the URL")
    assert.equal(new URL(href).origin, "https://generativelanguage.googleapis.com")
    if (href.includes("/v1beta/models?")) return models()
    const body = JSON.parse(init.body)
    body.model = decodeURIComponent(href.match(/models\/([^:]+):streamGenerateContent/)?.[1] || "")
    calls.push(body)
    return answer(body, calls)
  }
  return { fetchImpl, calls }
}
const fresh = t => {
  engine.resetGeminiEngineState()
  delete globalThis.__malikFlashSearchHealth
  t.after(() => { engine.resetGeminiEngineState(); delete globalThis.__malikFlashSearchHealth })
}


test("the Google grounding adapter requires the switch and a credential", () => {
  assert.equal(search.flashGoogleSearchEnabled({ GEMINI_API_KEY: KEY }), false)
  assert.equal(search.flashGoogleSearchEnabled({ MALIK_FLASH_GOOGLE_SEARCH: "1" }), false)
  assert.equal(search.flashGoogleSearchEnabled(env), true)
  assert.deepEqual(search.flashSearchModels({ MALIK_FLASH_GEMINI_MODEL: "gemini-3.6-flash" }), [])
  assert.deepEqual(search.flashSearchModels(env), ["gemini-2.5-flash-lite"])
  assert.equal(search.flashSearchDailyLimit({ MALIK_FLASH_GOOGLE_SEARCH_DAILY_LIMIT: "200" }), 15)
  assert.equal(JSON.stringify(search.flashGoogleSearchStatus(env)).includes(KEY), false)
})

test("grounding returns only upstream links after successful completion", async t => {
  fresh(t)
  const { fetchImpl, calls } = google(() => sse([text("Unverified model answer, do not display."), finish({
    webSearchQueries: ["курс доллара тенге сегодня"],
    groundingChunks: [
      { web: { uri: "https://nationalbank.kz/ru/exchangerates", title: "nationalbank.kz" } },
      { web: { uri: "javascript:alert(1)", title: "bad" } },
      { web: { uri: "https://nationalbank.kz/ru/exchangerates", title: "duplicate" } },
    ],
  })]))
  const leads = await search.fetchGroundingSources({ query: "Курс USD KZT сегодня", checkedAt: "2026-12-03T08:00:00Z", env, fetchImpl })
  assert.deepEqual(leads, [{ url: "https://nationalbank.kz/ru/exchangerates", title: "nationalbank.kz",
    domain: "nationalbank.kz", provider: "google-gemini-search" }])
  assert.deepEqual(calls.map(call => call.model), ["gemini-2.5-flash-lite"])
  assert.deepEqual(calls[0].tools, [{ google_search: {} }])
  const prompt = calls[0].contents[0].parts[0].text
  assert.match(prompt, /2026-12-03T08:00:00Z.*\nPublic search query: Курс USD KZT сегодня/u)
  assert.doesNotMatch(JSON.stringify(leads), /Unverified model answer/u)
  assert.equal(search.flashGoogleSearchStatus(env).dailyUsed, 1)
})

test("HTTP 429 enters cooldown and preserves the provider response for the orchestrator", async t => {
  fresh(t)
  const { fetchImpl, calls } = google(() => Response.json({ error: { code: 429, status: "RESOURCE_EXHAUSTED",
    message: "Fixture quota exceeded." } }, { status: 429, headers: { "retry-after": "60" } }))
  await assert.rejects(search.fetchGroundingSources({ query: "Курс USD KZT", env, fetchImpl }), { status: 429 })
  await assert.rejects(search.fetchGroundingSources({ query: "Курс EUR KZT", env, fetchImpl }), { code: "QUOTA" })
  assert.equal(calls.length, 1)
})

test("empty grounding never invents a source", async t => {
  fresh(t)
  const { fetchImpl } = google(() => sse([text("An answer from memory."), finish()]))
  await assert.rejects(search.fetchGroundingSources({ query: "Latest news", env, fetchImpl }), { code: "NO_SOURCES" })
})

test("private queries and aborted calls never reach Google", async t => {
  fresh(t)
  const fetchImpl = () => assert.fail("unexpected provider request")
  assert.deepEqual(await search.fetchGroundingSources({ query: "password: fixture-only-secret", env, fetchImpl }), [])
  const signal = AbortSignal.abort()
  await assert.rejects(search.fetchGroundingSources({ query: "Latest news", env, fetchImpl, signal }), { name: "AbortError" })
})

test("streaming and JSON routes use the shared evidence admission for native Flash", () => {
  const route = readFileSync("app/api/stream/route-impl.ts", "utf8")
  assert.match(route, /!flashUsesSharedSearch\(body\)/u)
  assert.match(route, /holdForEvidence \|\| format \? undefined/u)
  assert.doesNotMatch(route, /runFlashGoogleSearch|flashSearchAnswer/u)
})
