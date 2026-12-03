import assert from "node:assert/strict"
import test from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader()
const { coordinateMapAnswer } = load("lib/generative-ui/coordinate-map-visual.ts")
const { validateUi } = load("lib/generative-ui/validate.ts")
const { uiFencesToText } = load("lib/generative-ui/fallback.ts")
const prompt = "Построй карту по координатам:\nАлматы: 43.2389, 76.8897\nАстана: 51.1694, 71.4491"
const decode = answer => JSON.parse(/\n```malik-ui\n([^\n]+)/u.exec(answer)[1])

test("map contains exactly the supplied WGS84 labels and coordinates, and copies as text", () => {
  const answer = coordinateMapAnswer(prompt)
  assert.match(answer, /подложки и дорожных маршрутов нет/u)
  const doc = decode(answer)
  assert.equal(doc.blocks[0].type, "coordinate-map")
  assert.deepEqual(doc.blocks[0].points, [
    { label: "Алматы", lat: 43.2389, lon: 76.8897 }, { label: "Астана", lat: 51.1694, lon: 71.4491 },
  ])
  assert.ok(validateUi(doc, { userText: prompt }).doc)
  assert.equal(validateUi(doc).doc, null, "Uploaded/backend-generated points need the request evidence")
  doc.blocks[0].points[0].lon = 11
  assert.equal(validateUi(doc, { userText: prompt }).doc, null, "A model cannot replace the user's coordinates")
  assert.match(uiFencesToText(answer, { userText: prompt }), /Алматы: 43.2389, 76.8897/u)
})

test("a map is opt-in, and malformed or out-of-range points return ordinary text", () => {
  assert.equal(coordinateMapAnswer("Расскажи про Алматы и Астану"), "")
  assert.equal(coordinateMapAnswer("Только текст. Покажи карту по координатам:\nАлматы: 1, 2"), "")
  assert.doesNotMatch(coordinateMapAnswer(prompt.replace("43.2389", "143.2389")), /```/u)
  assert.match(coordinateMapAnswer("Show a coordinate map:\nLondon"), /couldn't validate/u)
  assert.match(coordinateMapAnswer("Координаталар картасын көрсет:\nАлматы: 43.2389, 76.8897"), /WGS84/u)
})

test("native MAX and Browser Flash both return a local map without a provider call", async () => {
  const forbidden = () => { throw new Error("No external provider should see coordinate-map points") }
  let stored
  const fixture = workTestLoader({
    "@/lib/server/context-fusion": { requestedFusionConnectors: () => [], collectMalikConnectedContext: forbidden },
    "@/lib/server/science-context": { collectMalikScienceContext: forbidden },
    "@/lib/server/malik-model-router": { runStrictMalikModel: forbidden },
    "./malik-flash-history": { flashTurnInput: () => ({ chatId: "fixture", userMessageId: "q", assistantMessageId: "a" }),
      loadFlashHistory: async () => ({ messages: [] }), saveFlashTurn: async (_id, _turn, result) => { stored = result } },
    "./malik-flash-browser-bridge": { FlashBrowserError: Error, requireMalikFlashBrowser: forbidden, runMalikFlashBrowser: forbidden },
    "./daily-text-token-quota": { estimateGeneratedTokens: text => text.length },
  })
  const native = await fixture("lib/malik-god-router.ts").malikGodAnswer({ question: prompt, research: false }, { modelId: "malik-max" })
  const flash = await fixture("lib/server/malik-flash-chat.ts").runFlashChat({ question: prompt, body: {}, account: { authenticated: true, userId: "fixture" } })
  assert.equal(native.usedWeb, false)
  assert.equal(flash.usedWeb, false)
  assert.equal(native.content, flash.content)
  assert.equal(stored.answer, flash.content)
  assert.equal(stored.browserConversation, false)
})
