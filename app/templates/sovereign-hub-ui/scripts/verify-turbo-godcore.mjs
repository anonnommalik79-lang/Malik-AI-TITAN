import assert from "node:assert/strict"
import { after, test } from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"

const originalKey = process.env.MUNITO_API_KEY
process.env.MUNITO_API_KEY = "fixture-not-a-real-key"
after(() => { if (originalKey === undefined) delete process.env.MUNITO_API_KEY; else process.env.MUNITO_API_KEY = originalKey })
const load = (quota = {}) => workTestLoader({
  "./durable-postgres": { durablePostgresConfigured: () => false, incrementPostgresQuota: async () => true, reconcilePostgresQuota: async () => {}, sweepPostgresQuotas: () => {}, ...quota },
})
const base = { modelId: "malik-turbo", prompt: "Привет, помоги с задачей", systemPrompt: "Test instructions", maxTokens: 1200, reasoningEffort: "low" }
const build = (lane, input) => [{role:"system",content:input.systemPrompt},{role:"user",content:input.prompt}]
const body = init => JSON.parse(init.body)
const ok = (model, content = "Готов помочь. Пришли условие задачи.", usage = {prompt_tokens:20,completion_tokens:12,total_tokens:32}) =>
  Response.json({ model, choices:[{message:{content},finish_reason:"stop"}], ...(usage === null ? {} : {usage}) })
const models = {chat:"google/gemma-4-12b",code:"qwen/qwen4-35b-a3b",science:"deepseek-ai/deepseek-v4.1-flash-1017"}

test("ordinary help, programming, astronomy and explicit internal code stages use specialists", () => {
  const { classifyTurbo } = load()("lib/server/malik-turbo-engine.ts")
  assert.equal(classifyTurbo(base), "chat")
  assert.equal(classifyTurbo({...base,prompt:"Создай сайт на HTML и JavaScript"}), "code")
  assert.equal(classifyTurbo({...base,prompt:"Рассчитай орбиту Земли"}), "science")
  assert.equal(classifyTurbo({...base,prompt:"Return a JSON plan",turboLane:"code"}), "code")
  assert.equal(classifyTurbo({...base,attachments:[{kind:"image",mime:"image/png"}]}), "vision")
})
test("simple chat uses exactly one lane and provider-reported usage", async () => {
  const { runMalikTurbo } = load()("lib/server/malik-turbo-engine.ts")
  const calls=[]
  const result = await runMalikTurbo(base, build, async (_, init) => { calls.push(body(init)); return ok(models.chat) })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].model, models.chat)
  assert.equal(calls[0].stream, false)
  assert.equal(result.model, models.chat)
  assert.equal(result.usage.total_tokens, 32)
})
test("400 negotiates the baseline contract once", async () => {
  const { runMalikTurbo } = load()("lib/server/malik-turbo-engine.ts")
  const calls=[]
  const result = await runMalikTurbo(base, build, async (_, init) => {
    calls.push(body(init)); return calls.length === 1 ? new Response(null,{status:400}) : ok(models.chat)
  })
  assert.equal(calls.length,2)
  assert.equal("reasoning_effort" in calls[1], false)
  assert.equal(calls[1].stream,false)
  assert.equal(result.model,models.chat)
})
test("503 with long retry-after changes lane without a retry storm", async () => {
  const { runMalikTurbo } = load()("lib/server/malik-turbo-engine.ts")
  const calls=[]
  const result = await runMalikTurbo({...base,prompt:"Создай сайт на JavaScript"}, build, async (_,init) => {
    const req=body(init); calls.push(req.model)
    return calls.length===1 ? new Response(null,{status:503,headers:{"Retry-After":"30"}}) : ok(req.model,"Рабочий код")
  })
  assert.deepEqual(calls,[models.code,models.science])
  assert.equal(result.model,models.science)
})
test("auth failure does not burn all Munito lanes", async () => {
  const { runMalikTurbo } = load()("lib/server/malik-turbo-engine.ts")
  let calls=0
  await assert.rejects(runMalikTurbo(base,build,async()=>{calls++;return new Response(null,{status:401})}), e=>e.status===401)
  assert.equal(calls,1)
})
test("cancellation before request performs no inference", async () => {
  const { runMalikTurbo } = load()("lib/server/malik-turbo-engine.ts")
  const controller=new AbortController(); controller.abort()
  let calls=0
  await assert.rejects(runMalikTurbo({...base,signal:controller.signal},build,async()=>{calls++;return ok(models.chat)}))
  assert.equal(calls,0)
})
test("partial SSE is preserved and never replaced by another lane", async () => {
  const { runMalikTurbo } = load()("lib/server/malik-turbo-engine.ts")
  const chunks=[]; let calls=0
  const frames = [
    {model:models.chat,choices:[{delta:{content:"Первый фрагмент."}}]},
    {error:{message:"fixture interrupted"}},
  ].map(x=>"data: "+JSON.stringify(x)+"\n\n").join("")
  const result=await runMalikTurbo({...base,onToken:s=>chunks.push(s)},build,async()=>{
    calls++
    return new Response(frames,{headers:{"content-type":"text/event-stream"}})
  })
  assert.equal(calls,1)
  assert.equal(chunks.join(""),"Первый фрагмент.")
  assert.equal(result.content,chunks.join(""))
  assert.equal(result.incomplete.reason,"interrupted")
  assert.equal(result.usage,undefined)
})
test("missing provider usage stays unknown and does not become a made-up receipt", async () => {
  const { runMalikTurbo } = load()("lib/server/malik-turbo-engine.ts")
  const result=await runMalikTurbo(base,build,async()=>ok(models.chat,"Ответ",null))
  assert.equal(result.usage,undefined)
})
test("shared daily reservation reconciles exact provider usage", async () => {
  const reservations=[],reconciliations=[]
  const { runMalikTurbo } = load({
    durablePostgresConfigured:()=>true,
    incrementPostgresQuota:async (...args)=>{reservations.push(args);return true},
    reconcilePostgresQuota:async (...args)=>{reconciliations.push(args)},
  })("lib/server/malik-turbo-engine.ts")
  await runMalikTurbo(base,build,async()=>ok(models.chat))
  assert.equal(reservations.length,1)
  assert.equal(reconciliations.length,1)
  assert.equal(reservations[0][0],reconciliations[0][0])
  assert.equal(reservations[0][1],reconciliations[0][1])
  assert.equal(reservations[0][2]+reconciliations[0][2],32)
})
test("scientific solver verifies bound and escape trajectories for different mass changes", () => {
  const { circularOrbitAfterMassChange, turboScientificEvidence } = load()("lib/ai/turbo-science.ts")
  const result=circularOrbitAfterMassChange(10)
  assert.equal(result.orbit,"elliptical")
  assert.ok(Math.abs(result.eccentricity-0.9)<1e-10)
  assert.ok(Math.abs(result.semimajorAu-10/19)<1e-10)
  assert.ok(Math.abs(result.perihelionAu-1/19)<1e-10)
  assert.ok(Math.abs(result.periodDays-44.1)<0.4)
  assert.equal(circularOrbitAfterMassChange(0.5).orbit,"parabolic")
  assert.equal(circularOrbitAfterMassChange(0.25).orbit,"hyperbolic")
  assert.equal(circularOrbitAfterMassChange(1).orbit,"circular")
  assert.match(turboScientificEvidence("Что произойдёт, если Солнце внезапно станет в 10 раз массивнее? Последствия для Земли."),/DETERMINISTIC PHYSICS RECEIPT/)
  assert.equal(turboScientificEvidence("Расскажи про Солнце и Землю"),undefined)
})
test("Founder audit saves canonical reply and real selected/actual model even after immediate disconnect", async () => {
  const rows=[]
  const { withFounderRequestAudit }=workTestLoader({
    "@/lib/server/request-entitlement":{resolveRequestEntitlement:async()=>({authenticated:true,userId:"fixture-account"})},
    "@/lib/server/founder-message-log":{MAX_FOUNDER_TEXT_CHARS:256000,appendFounderMessage:async row=>{rows.push(row);return true}},
  })("lib/server/founder-request-audit.ts")
  const text = "data: "+JSON.stringify({type:"content",content:"черновик",contentMode:"delta"})+"\n\n"+
    "data: "+JSON.stringify({type:"done",provider:"munito",model:models.science,selectedModelId:"malik-turbo",finalContent:"Проверенный ответ",usage:{totalTokens:123},execution:{id:"fixture",steps:[{tool:"turbo.science",state:"completed",startedAt:100,endedAt:200,output:JSON.stringify({provider:"munito",model:models.science,usage:{total_tokens:123}})}]}})+"\n\n"
  const handler=withFounderRequestAudit(async()=>new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode(text))}}),{headers:{"content-type":"text/event-stream"}}))
  const response=await handler(new Request("http://localhost/api/stream",{method:"POST",body:JSON.stringify({model:"malik-turbo",prompt:"test"})}))
  const reader=response.body.getReader()
  await reader.read();await reader.cancel()
  assert.equal(rows.length,2)
  assert.equal(rows[0].id,rows[1].id)
  assert.equal(rows[1].status,"success")
  assert.equal(rows[1].assistantText,"Проверенный ответ")
  assert.equal(rows[1].model,models.science)
  assert.equal(rows[1].inference.selectedModelId,"malik-turbo")
  assert.equal(rows[1].inference.usage.totalTokens,123)
  assert.equal(rows[1].inference.specialists[0].model,models.science)
})

test("zero or invalid caller budget never starts a provider call", async () => {
  const { runMalikTurbo } = load()("lib/server/malik-turbo-engine.ts")
  let calls=0
  for (const maxTokens of [0,-1,NaN,Infinity]) {
    await assert.rejects(runMalikTurbo({...base,maxTokens},build,async()=>{calls++;return ok(models.chat)}), e=>e.code==="TURBO_BUDGET")
  }
  assert.equal(calls,0)
})
for (const status of [502,504]) test("gateway "+status+" retries once on compatible JSON contract", async () => {
  const { runMalikTurbo } = load()("lib/server/malik-turbo-engine.ts")
  const calls=[]
  const result=await runMalikTurbo(base,build,async(_,init)=>{
    calls.push(body(init))
    return calls.length===1 ? new Response(null,{status}) : ok(models.chat)
  })
  assert.equal(calls.length,2)
  assert.equal(calls[1].stream,false)
  assert.equal("reasoning_effort" in calls[1],false)
  assert.equal(result.model,models.chat)
})

test("cancellation during shared quota reservation never sends or charges inference", async () => {
  const controller = new AbortController()
  const reservations = [], reconciliations = []
  const { runMalikTurbo } = load({
    durablePostgresConfigured: () => true,
    incrementPostgresQuota: async (...args) => {
      reservations.push(args)
      controller.abort()
      return true
    },
    reconcilePostgresQuota: async (...args) => { reconciliations.push(args) },
  })("lib/server/malik-turbo-engine.ts")
  let calls = 0
  await assert.rejects(runMalikTurbo({...base, signal:controller.signal}, build, async () => { calls++; return ok(models.chat) }))
  assert.equal(calls, 0, "an aborted reservation must never reach the upstream provider")
  assert.equal(reservations.length, 1)
  assert.equal(reconciliations.length, 1)
  assert.deepEqual(reconciliations[0], [reservations[0][0], reservations[0][1], -reservations[0][2]])
})

const turboFrame = payload => "data: " + (typeof payload === "string" ? payload : JSON.stringify(payload)) + "\n\n"
const turboSse = (...events) => new Response(events.map(turboFrame).join(""), {headers:{"content-type":"text/event-stream"}})
const packet = (choices, id = "primary") => ({ object:"chat.completion.chunk", id, choices })
const primaryDelta = content => ({index:0,delta:{content}})

test("Turbo streams only choice zero, merges message snapshots and preserves usage before DONE", async () => {
  const {runMalikTurbo} = load()("lib/server/malik-turbo-engine.ts")
  let calls = 0
  const chunks = [], usage = {prompt_tokens:12,completion_tokens:5,total_tokens:17}
  const result = await runMalikTurbo({...base,onToken:s=>chunks.push(s)},build,async()=>{
    calls++
    return turboSse(
      packet([{index:1,delta:{content:"alternative"}}]),
      packet([{index:1,delta:{content:"other answer"}}, primaryDelta("Сә")]),
      packet([{index:0,message:{content:"Сәлем"}}]),
      packet([{index:0,message:{content:"Сәлем"}}]),
      packet([primaryDelta([{type:"reasoning",text:"private"},{type:"output_text",text:" 🌍."}])]),
      packet([{index:0,finish_reason:"stop"}]),
      {choices:[],usage}, "[DONE]",
      packet([primaryDelta("after DONE")], "different")
    )
  })
  assert.equal(calls,1)
  assert.equal(chunks.join(""),"Сәлем 🌍.")
  assert.equal(result.content,chunks.join(""))
  assert.equal(result.incomplete,undefined)
  assert.deepEqual(result.usage,usage)
})

test("Turbo respects DONE while upstream leaves the connection open", async () => {
  const {runMalikTurbo} = load()("lib/server/malik-turbo-engine.ts")
  let cancelled = false, closeTimer
  const result = await runMalikTurbo({...base,onToken:()=>{}},build,async()=>new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(turboFrame(packet([primaryDelta("Готово.")]))+turboFrame("[DONE]")))
      // The old parser kept reading until EOF. End the fixture deterministically.
      closeTimer = setTimeout(()=>controller.close(),100)
    },
    cancel() { cancelled = true; clearTimeout(closeTimer) },
  }),{headers:{"content-type":"text/event-stream"}}))
  assert.equal(cancelled,true,"must release the upstream as soon as it declares DONE")
  assert.equal(result.content,"Готово.")
  assert.equal(result.incomplete,undefined)
})

test("Turbo retains only the visible prefix on changed completion ID or late content", async () => {
  const {runMalikTurbo} = load()("lib/server/malik-turbo-engine.ts")
  for (const bad of [
    [packet([primaryDelta("Чужой ответ.")],"different")],
    [packet([{index:0,finish_reason:"stop"}]),packet([primaryDelta("Второй ответ.")])],
    [packet([{index:0,message:{content:"Чужой снимок."}}])],
  ]) {
    let calls = 0
    const chunks = []
    const result=await runMalikTurbo({...base,onToken:s=>chunks.push(s)},build,async()=>{
      calls++
      return turboSse(packet([primaryDelta("Мой ответ.")]),...bad,"[DONE]")
    })
    assert.equal(calls,1)
    assert.equal(chunks.join(""),"Мой ответ.")
    assert.equal(result.content,chunks.join(""))
    assert.equal(result.incomplete?.reason,"interrupted")
  }
})

test("Turbo's negotiated JSON response also selects the primary completion and visible text", async () => {
  const {runMalikTurbo} = load()("lib/server/malik-turbo-engine.ts")
  let calls = 0
  const chunks = []
  const result=await runMalikTurbo({...base,onToken:s=>chunks.push(s)},build,async()=>{
    calls++
    if(calls===1) return new Response(null,{status:422})
    return Response.json({choices:[
      {index:1,message:{content:"Alternative"},finish_reason:"stop"},
      {index:0,message:{content:[{type:"text",text:"Ответ."},{thought:true,text:"hidden"}]},finish_reason:"stop"},
    ]})
  })
  assert.equal(calls,2)
  assert.equal(result.content,"Ответ.")
  assert.deepEqual(chunks,["Ответ."])
})

test("Turbo Stop releases the pending SSE read without a second inference", async () => {
  const {runMalikTurbo} = load()("lib/server/malik-turbo-engine.ts")
  const stop = new AbortController()
  let calls = 0, cancelled = false, closed
  const chunks = []
  await assert.rejects(runMalikTurbo({...base,signal:stop.signal,onToken:s=>{chunks.push(s);stop.abort()}},build,async()=>{
    calls++
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(turboFrame(packet([primaryDelta("Часть.")]))+turboFrame(packet([primaryDelta("После остановки.")]))))
        // Ignore the fetch signal like an already-open body behind a proxy.
        closed = setTimeout(()=>controller.close(),100)
      },
      cancel() { cancelled = true; clearTimeout(closed) },
    }),{headers:{"content-type":"text/event-stream"}})
  }), e=>e.name==="AbortError")
  assert.equal(calls,1)
  assert.equal(cancelled,true)
  assert.deepEqual(chunks,["Часть."])
})

test("the selected chat router delivers Turbo snapshots without falling back to MAX", async t => {
  const {runStrictMalikModel} = workTestLoader({
    "./durable-postgres":{durablePostgresConfigured:()=>false},
    "@/lib/server/request-entitlement":{},
    "@/lib/server/hidden-gemini-multimodal":{},
  })("lib/server/malik-model-router.ts")
  let calls = 0
  t.mock.method(globalThis,"fetch",async(_,init)=>{
    assert.equal(body(init).model,models.chat)
    calls++
    return turboSse(packet([{index:0,message:{content:"Гото"}}]),
      packet([{index:0,message:{content:"Готово."},finish_reason:"stop"}]),"[DONE]")
  })
  const chunks = []
  const result=await runStrictMalikModel({...base,onToken:s=>chunks.push(s)})
  assert.equal(calls,1)
  assert.equal(chunks.join(""),"Готово.")
  assert.equal(result.content,chunks.join(""))
  assert.equal(result.selectedModelId,"malik-turbo")
  assert.equal(result.model,models.chat)
  assert.equal(result.modelFallback,undefined)
})
