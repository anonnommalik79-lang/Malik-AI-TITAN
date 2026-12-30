import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"

// Run in an isolated test process. Only auth/limits and the actual network
// boundary are fixtures: the capability route, router and Gemini adapter are real.
const load = workTestLoader({
  "@/lib/server/request-entitlement": { resolveRequestEntitlement: async () => ({ userId: "fixture", plan: "free", authenticated: false }) },
  "@/lib/limits/rate-limit": { checkUsageLimit: async () => ({ ok: true }) },
})
const calls = []
const fetchBefore = globalThis.fetch
const settings = { GEMINI_API_KEY: "synthetic-only", TEXT_PROVIDER_ORDER: "gemini", CHAT_HISTORY_WINDOW: "3" }
const before = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]))
Object.assign(process.env, settings)
globalThis.fetch = async (url, init) => {
  assert.equal(new URL(url).hostname, "generativelanguage.googleapis.com")
  calls.push(JSON.parse(init.body))
  return Response.json({ candidates: [{content: {parts: [{text: "Fixture answer."}]}}] })
}
try {
  const { POST } = load("app/api/ai/capability/route.ts")
  const { CAPABILITIES } = load("lib/ai/capabilities/registry.ts")
  const { routeAI } = load("lib/ai/router.ts")
  const containsUserText = (call, text) => call.contents.some(m => m.role === "user" && m.parts.some(p => p.text.includes(text)))
  const turns = call => Array.from(call.contents, m => [m.role, m.parts.map(p => p.text).join("")])
  const input = "Compare a tree and a bicycle in one sentence."
  const request = new Request("https://fixture.invalid/api/ai/capability",{
    method:"POST",body:JSON.stringify({ id:CAPABILITIES.find(c => c.suggestedMode === "fast").id, input, execute:true }),
  })
  const response = await POST(request)
  assert.equal(response.status, 200)
  assert.equal((await response.json()).ok, true)
  assert.equal(calls.length, 1)
  assert.ok(containsUserText(calls[0],input), "executed capability prompt must reach the provider as user content")
  const cases = [
    ["empty history", [], [["user","current question"]]],
    ["system only", [{role:"system",content:"fixture instruction"}], [["user","current question"]]],
    ["existing explicit user", [{role:"user",content:"current question"}], [["user","current question"]]],
    ["enriched caller turn", [{role:"user",content:"current question plus attached relevant text"}], [["user","current question plus attached relevant text"]]],
    ["history through prior answer", [{role:"user",content:"last question"},{role:"assistant",content:"last answer"}], [["user","last question"],["model","last answer"],["user","current question"]]],
  ]
  for (const [label,messages,expected] of cases) {
    const beforeCalls = calls.length
    const result = await routeAI({task:"chat",prompt:"current question",messages,metadata:{allowedProviders:["gemini"]}})
    assert.equal(result.success,true,label)
    assert.equal(calls.length,beforeCalls+1,label)
    assert.deepEqual(turns(calls.at(-1)),expected,label)
    assert.ok(calls.at(-1).systemInstruction.parts.length,label+" retains instructions")
  }
  console.log("Shared router: capability execution and 5 conversation fixtures PASS (6 requests, zero external calls)")
} finally {
  globalThis.fetch = fetchBefore
  for (const [key,value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}
