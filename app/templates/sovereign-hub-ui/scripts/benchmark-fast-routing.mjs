// node scripts/run-malik-max.mjs --benchmark
// A local routing measurement, never a provider or production speed claim.
import assert from "node:assert/strict"
import { setTimeout as pause } from "node:timers/promises"

for (const key of Object.keys(process.env)) {
  if (/API_KEY|API_TOKEN|CLAUDE/.test(key)) delete process.env[key]
}
process.env.GROQ_API_KEY = "fixture-groq"
process.env.GEMINI_API_KEY = "fixture-gemini"
let discoveries = 0, completions = 0
const fixture = async url => {
  if (String(url).includes("/models?")) {
    discoveries++
    await pause(600)
    return Response.json({ models: [{ name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] }] })
  }
  completions++
  await pause(40)
  return Response.json({ choices: [{ message: { content: "Test response." }, finish_reason: "stop" }] })
}
globalThis.fetch = fixture
const { runMalikMax } = await import("../lib/server/malik-max-engine.ts")
const batch = () => Promise.all(Array.from({ length: 4 }, async () => {
  const start = performance.now()
  let firstTextMs
  const result = await runMalikMax({
    prompt: "привет", systemPrompt: "", maxTokens: 100,
    onToken() { firstTextMs ??= Math.round(performance.now() - start) },
  }, { fetcher: fixture })
  assert.equal(result.content, "Test response.")
  assert.ok(Number.isFinite(firstTextMs))
  return { firstTextMs, completeMs: Math.round(performance.now() - start) }
}))
const cold = await batch()
await pause(700)
const warm = await batch()
console.log(JSON.stringify({ localFixture: true, cold, warm, discoveries, completions }))
assert.equal(discoveries, 1)
assert.equal(completions, 8)
