import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { workTestLoader } from "./work-test-loader.mjs"

// Real status handlers, synthetic env only. Do not inherit deployed credentials.
if (!process.argv.includes("--isolated")) {
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--isolated"], {
    stdio: "inherit", env: { NODE_ENV: "test" },
  })
  if (child.error) throw child.error
  process.exit(child.status ?? 1)
}
const load = workTestLoader()
const health = load("app/api/ai/health/route.ts").GET
const status = load("app/api/ai/status/route.ts").GET
let fetches = 0
globalThis.fetch = async () => { fetches++; throw new Error("configuration must not probe providers") }
const fake = "fixture-key-never-serialize"
const cases = [
  ["Gemini alias only", { GOOGLE_GENERATIVE_AI_API_KEY: fake }, true],
  ["Cerebras only", { CEREBRAS_API_KEY: fake }, true],
  ["ModelScope only", { MODELSCOPE_API_KEY: fake }, true],
  ["Mistral only", { MISTRAL_API_KEY: fake }, true],
  ["OpenRouter only", { OPENROUTER_API_KEY: fake }, true],
  ["Groq only", { GROQ_API_KEY: fake }, true],
  ["Bedrock backup only", { AWS_BEARER_TOKEN_BEDROCK_BACKUP: fake }, true],
  ["no credentials", {}, false],
  ["model name only", { BEDROCK_FAST_MODEL_ID: "fixture-model" }, false],
  ["incomplete Azure config", { AZURE_OPENAI_KEY: fake }, false],
  ["blank credentials", { GEMINI_API_KEY: "   " }, false],
  ["media provider only", { FAL_KEY: fake }, false],
]
for (const [name, env, configured] of cases) {
  Object.assign(process.env,env)
  const responses = await Promise.all([health(),status()])
  assert.deepEqual(responses.map(r=>r.status),[200,200],name)
  const [h,s] = await Promise.all(responses.map(r=>r.json()))
  assert.equal(h.healthy, configured, name+" health")
  assert.equal(s.modelsConfigured,configured,name+" public status")
  assert.equal(h.providerCheck,"configuration-only",name)
  assert.ok(!JSON.stringify([h,s]).includes(fake),name+" keeps key private")
  for (const key of Object.keys(env)) delete process.env[key]
}
assert.equal(fetches,0)
const ui=readFileSync("components/sovereign/TitanTopBar.tsx","utf8")
assert.match(ui,/label: "Модели", value: data\.modelsConfigured \?/u,"UI must use the same server configuration flag")
console.log("AI status: 12 isolated config fixtures across both GET handlers, no live provider requests")
