// Execute the actual MAX coordinator function. Search/model/account boundaries
// are fixtures, not a claim of authenticated live-provider correctness.
import test from "node:test"
import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"

const providerText = "Различайте переувлажнение и дефицит питания с помощью измерений влажности почвы."
const source = { title: "Fixture evidence: влажность почвы и состояние урожая", url: "https://example.org/fixture",
  domain: "example.org", snippet: providerText, provider: "fixture-search" }
let calls, searches, reads, classifierNeedsWeb, classifierFails, modelInputs
const load = workTestLoader({
  // Keep real request assembly, routing, semantic plan validation, source
  // ranking, evidence receipts and final answer verification. Stub only the
  // external model/search/page/account boundaries for deterministic tests.
  "@/lib/server/malik-model-router": { runStrictMalikModel: async input => {
    modelInputs.push(input)
    if (input.systemPrompt === domain.DOMAIN_SEMANTIC_INSTRUCTION) {
      calls.planning++
      if (classifierFails) throw Error("fixture provider failure")
      return { content: JSON.stringify({ domains: ["agronomy"], goal: "explain", needsWeb: classifierNeedsWeb }) }
    }
    calls.final++
    input.onToken?.(providerText)
    return { content: providerText, provider: "fixture", model: "fixture", selectedModelId: "malik-max", latencyMs: 1 }
  } },
  "@/lib/live-intelligence/search-engine": { runLiveSearch: async options => {
    searches.push(options.prompt)
    return { sources: [source], calls: 1, queries: 1, cacheHits: 0, fallbackSuccesses: 0, attempts: [] }
  } },
  "@/lib/malik-research/fetch-page": { fetchPageText: async item => {
    assert.equal(item.url, source.url)
    reads.push(item.url)
    return { title: source.title, text: providerText, provider: "fixture-reader" }
  } },
  "@/lib/live-intelligence/index-reader": { indexedSources: async () => ({ sources: [], health: { status: "fixture-empty" } }) },
  "@/lib/malik-research/bounded-fetch": { fetchResearchResponse: async () => { throw Error("unexpected network request") } },
  "@/lib/server/context-fusion": {
    requestedFusionConnectors: () => [], collectMalikConnectedContext: () => { throw Error("unexpected private-account read") },
  },
  "@/lib/server/science-context": { collectMalikScienceContext: () => { throw Error("unexpected scholarly fanout") } },
  "@/lib/server/petroleum-eia": { fetchEiaSpotEvidence: async () => ({ context: "", sources: [] }) },
  "@/lib/work/math/skill": { computeMathForMessage: () => null, mathEngineInstruction: () => "" },
  "@/lib/work/math/model-plan": { planWorkMath: async () => null, plannedMathInstruction: () => "" },
})
const domain = load("lib/ai/domain-intelligence.ts")
const { malikGodAnswer: run } = load("lib/malik-god-router.ts")
const unknown = "Почему на участке ухудшается состояние урожая при одинаковом поливе и какие наблюдения помогут отличить вероятные причины, не подменяя измерения догадками?"
async function execute(prompt, extra = {}) {
  calls = { planning: 0, final: 0 }; searches = []; reads = []; modelInputs = []; classifierNeedsWeb = extra.needsWeb ?? true; classifierFails = extra.fails ?? false
  const tokens = []
  const allowance = extra.maxTokens ?? 1800
  // Mirror /api/stream: maxTokens is a requested depth, maxTokensCap is the account ceiling.
  const answer = await run({ originalQuestion: prompt, maxTokens: allowance, maxTokensCap: allowance, ...extra.body }, { modelId: "malik-max" }, undefined, t => tokens.push(t))
  return { answer, tokens }
}
test("semantic interpretation activates real search in the MAX coordinator and returns one evidence-gated final answer", async () => {
  const { answer, tokens } = await execute(unknown)
  assert.equal(calls.planning, 1); assert.equal(searches.length, 1); assert.equal(searches[0], unknown)
  // The web answer streams as it is written, like ChatGPT search; the
  // evidence-gated final snapshot (answer.content) replaces the draft at the end.
  assert.equal(calls.final, 1); assert.deepEqual(tokens, [providerText], "the web answer streams while it is written")
  assert.equal(answer.usedWeb, true)
  assert.deepEqual(reads,[source.url])
  assert.ok(answer.sources.some(item=>item.url===source.url && item.readAt),"real coordinator records the page read")
  assert.match(answer.content,/влажности почвы/)
  assert.match(modelInputs.at(-1).systemPrompt, /agronomy/); assert.match(modelInputs.at(-1).prompt, /Fixture evidence/)
  assert.equal(modelInputs[0].maxTokens, 320)
  assert.equal(modelInputs.at(-1).maxTokens, 1480)
})
test("simple calculation/science does not acquire extra semantic or browsing latency", async () => {
  await execute("Объясни CUDA")
  assert.equal(calls.planning, 0); assert.equal(searches.length, 0); assert.equal(calls.final, 1)
})
test("new text topic cannot inherit earlier web/image preferences", async () => {
  await execute("Объясни CUDA", { body: { history: [{ role: "user", content: "Найди новости с фото" }, { role: "assistant", content: "Fixture" }] } })
  assert.equal(searches.length, 0); assert.equal(calls.planning, 0)
})
test("explicit no-web overrides even a model request for external evidence", async () => {
  await execute(unknown + " Без интернета.")
  assert.equal(calls.planning, 1); assert.equal(searches.length, 0); assert.equal(calls.final, 1)
})
test("classifier failure remains one bounded attempt, not a failed chat", async () => {
  const { answer } = await execute(unknown, { fails: true })
  assert.equal(calls.planning, 1); assert.equal(calls.final, 1); assert.match(answer.content,/влажности почвы/)
})
test("small account allowance skips auxiliary inference", async () => {
  await execute(unknown, { maxTokens: 600 })
  assert.equal(calls.planning, 0); assert.equal(calls.final, 1); assert.equal(modelInputs[0].maxTokens, 600)
})
