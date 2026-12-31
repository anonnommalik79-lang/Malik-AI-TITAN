import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"

// Run in an isolated test process. Only auth/limits and the actual network
// boundary are fixtures: the capability route, router and Gemini adapter are real.
const load = workTestLoader({
  "@/lib/server/request-entitlement": { resolveRequestEntitlement: async () => ({ userId: "fixture", plan: "free", authenticated: false }) },
  "@/lib/limits/rate-limit": { checkUsageLimit: async () => ({ ok: true }) },
})
const calls = []
let reply = () => Response.json({ candidates: [{content: {parts: [{text: "Fixture answer."}]}}] })
const fetchBefore = globalThis.fetch
const settings = { GEMINI_API_KEY: "synthetic-only", TEXT_PROVIDER_ORDER: "gemini", CHAT_HISTORY_WINDOW: "3" }
const before = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]))
Object.assign(process.env, settings)
globalThis.fetch = async (url, init) => {
  assert.equal(new URL(url).hostname, "generativelanguage.googleapis.com")
  calls.push(JSON.parse(init.body))
  return reply(url,init)
}
try {
  const { POST } = load("app/api/ai/capability/route.ts")
  const { CAPABILITIES } = load("lib/ai/capabilities/registry.ts")
  const { routeAI } = load("lib/ai/router.ts")
  const containsUserText = (call, text) => call.contents.some(m => m.role === "user" && m.parts.some(p => p.text.includes(text)))
  const turns = call => Array.from(call.contents, m => [m.role, m.parts.map(p => p.text).join("")])
  const input = "Compare a tree and a bicycle in one sentence."
  const capabilityId = CAPABILITIES.find(c => c.suggestedMode === "fast").id
  const request = new Request("https://fixture.invalid/api/ai/capability",{
    method:"POST",body:JSON.stringify({ id:capabilityId, input, execute:true }),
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
  const candidate = (index, ...parts) => ({index, content:{parts}})
  const executeFixture = async candidates => {
    reply = () => Response.json({ candidates })
    const req = new Request("https://fixture.invalid/api/ai/capability",{
      method:"POST",body:JSON.stringify({ id:capabilityId, input, execute:true }),
    })
    const res = await POST(req)
    assert.equal(res.status,200)
    return res.json()
  }
  const publicParts = [{text:"provider-diagnostic-sentinel",thought:true},{text:"The wheel "},{text:"turns."}]
  const positive = [
    ["thought excluded", [candidate(undefined, ...publicParts)]],
    ["reordered alternatives", [candidate(1,{text:"candidate-one"}),candidate(0, ...publicParts)]],
    ["non-text parts", [candidate(0, null, {text:42}, {inlineData:{data:"test"}}, ...publicParts)]],
  ]
  for (const [name, candidates] of positive) {
    const start = calls.length
    const value = await executeFixture(candidates)
    assert.equal(value.ok,true,name)
    assert.equal(value.content,"The wheel turns.",name)
    assert.equal(calls.length-start,1,name)
  }
  const {geminiProvider} = load("lib/ai/providers/gemini.ts")
  // Direct adapter checks avoid unrelated provider retries/circuit state.
  const inputFixture = {task:"chat",prompt:input}
  for (const [name, candidates] of [
    ["only thought", [candidate(0,{text:"provider-diagnostic-sentinel",thought:true})]],
    ["only alternative", [candidate(1,{text:"candidate-one"})]],
    ["ambiguous primary", [candidate(0,{text:"A"}),candidate(0,{text:"B"})]],
    ["only whitespace", [candidate(0,{text:"   "})]],
  ]) {
    reply = () => Response.json({candidates})
    await assert.rejects(geminiProvider.sendMessage(inputFixture),undefined,name)
  }
  const models = []
  const markModel = url => models.push(new URL(url).pathname.split("/").pop().split(":")[0])
  reply = url => { markModel(url); return Response.json({candidates:[candidate(0,{text:"ok"})]}) }
  await geminiProvider.sendMessage({...inputFixture,model:"private-fixture-model"})
  await geminiProvider.sendMessage(inputFixture)
  assert.equal(models[0],"private-fixture-model")
  assert.notEqual(models[1],models[0],"an explicit caller override must not change the next caller's model")
  for (const [status,message] of [[400,"API key not valid."],[400,"Invalid value for maxOutputTokens."],[403,"Access to this model is not supported for this project."],[429,"Quota for this model exhausted."]]) {
    const start = calls.length
    reply = () => Response.json({error:{message}},{status})
    await assert.rejects(geminiProvider.sendMessage(inputFixture), error => error.status === status)
    assert.equal(calls.length-start,1,"do not walk unrelated models for HTTP "+status)
  }
  for (const status of [400,404]) {
    let n=0
    reply = () => ++n === 1 ? Response.json({error:{message:"Model fixture is not found for API version v1beta."}},{status})
      : Response.json({candidates:[candidate(0,{text:"recovered"})]})
    assert.equal((await geminiProvider.sendMessage(inputFixture)).output,"recovered")
    assert.equal(n,2,"still rotate retired model for HTTP "+status)
  }
  console.log("Gemini output and retry isolation: 3 real capability responses, 4 negative payloads, override isolation, 4 terminal errors and 2 model rotations PASS (offline)")
  // STOP is a user action, not a failed provider. Two cancellations used to
  // open the shared circuit, preventing the next user's healthy request.
  const observed = []
  for (let i=0; i<2; i++) {
    const stop = new AbortController()
    const reason = new DOMException("User stopped this request","AbortError")
    reply = (_url,{signal}) => new Promise((_resolve,reject) => {
      signal.addEventListener("abort",() => reject(signal.reason),{once:true})
      queueMicrotask(() => stop.abort(reason))
    })
    const request = new Request("https://fixture.invalid/api/ai/capability", {
      method:"POST", signal:stop.signal, body:JSON.stringify({id:capabilityId,input,execute:true}),
    })
    const outcome = await POST(request).then(r => r.json()).catch(e => e)
    observed.push(outcome === reason ? "cancelled" : outcome.status)
  }
  const callsBefore = calls.length
  const next = await executeFixture([candidate(0,{text:"Ready for a new request."})])
  assert.deepEqual(
    [...observed, next.status, calls.length-callsBefore],
    ["cancelled","cancelled","ready",1],
    "two independent STOPs do not disable the next user's provider",
  )
  // Control cancellation during retry backoff, after a genuine failed attempt.
  const {runWithFallback} = load("lib/ai/fallback.ts")
  const fake = {id:"local",healthCheck:() => ({configured:true})}
  const stop = new AbortController()
  let attempts=0
  await assert.rejects(runWithFallback([fake],{...inputFixture,signal:stop.signal},async () => {
    attempts++
    setTimeout(() => stop.abort(),0)
    throw new Error("upstream temporarily unavailable")
  }), error => error === stop.signal.reason)
  assert.equal(attempts,1,"do not start a second provider attempt once Stop is pressed")
  const aborted = { ...inputFixture, signal:AbortSignal.abort() }
  await assert.rejects(runWithFallback([fake],aborted,async () => {attempts++; throw Error("unexpected call")}),e => e === aborted.signal.reason)
  assert.equal(attempts,1,"pre-aborted signal never reaches provider")
  let genuine=0
  const restored = await runWithFallback([fake],inputFixture,async () => {
    if (++genuine === 1) throw new Error("upstream timeout")
    return {success:true,provider:"local",model:"fixture",type:"chat",output:"recovered",latencyMs:1}
  })
  assert.equal(genuine,2)
  assert.equal(restored.output,"recovered","upstream timeout can still retry successfully")
  console.log("Shared fallback: two API cancellations, subsequent healthy caller, cancellation during backoff/pre-abort and genuine timeout retry PASS")
} finally {
  globalThis.fetch = fetchBefore
  for (const [key,value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}
