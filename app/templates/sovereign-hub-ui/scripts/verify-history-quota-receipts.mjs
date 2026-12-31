import assert from "node:assert/strict"
import fs from "node:fs"
import vm from "node:vm"
import { test } from "node:test"
import ts from "typescript"
import { mergeAccountChatStates } from "../lib/ai/account-chat-state-merge.ts"
import * as retry from "../lib/ai/account-chat-sync-retry.ts"

const key = "malik_dashboard_state_v3"
const scoped = owner => key + ":account:" + owner
const marker = key + ":account-migrated-v1"
const pendingKey = "malik_background_chat_turns_v1:alice"
const saved = JSON.stringify({activeChatId:"thread",chats:[{id:"thread",messages:[{id:"answer",role:"assistant",content:"partial",isStreaming:true}]}]})
const scripts = Object.fromEntries(["ChatHistoryQuotaGuard","AccountChatPersistence"].map(name => [name,ts.transpileModule(
  fs.readFileSync(new URL("../components/sovereign/" + name + ".tsx", import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX}}
).outputText]))

// Mount the real layout effects, storage guard, scoped adapter, cloud hydration and
// detached poller together. No network, real user state, DB or provider needed.
function fixture({legacy, initial = {}, cloud, put} = {}) {
  const fail = new Set()
  class Storage {
    entries = new Map()
    get length() { return this.entries.size }
    key(i) { return [...this.entries.keys()][i] ?? null }
    getItem(k) { return this.entries.get(k) ?? null }
    setItem(k,v) {
      if (fail.has(k)) throw Object.assign(new Error("storage full"), {name:"QuotaExceededError"})
      this.entries.set(k,String(v))
    }
    removeItem(k) { this.entries.delete(k) }
  }
  const timers = new Map(), calls = [], effects = []
  let clock = 0, reloads = 0, now = Date.now()
  const listeners = new Map()
  const clockStart = now
  class TestDate extends Date { static now() { return now } }
  const localStorage = new Storage(), sessionStorage = new Storage()
  const raw = k => localStorage.entries.get(k) ?? null
  if (legacy) localStorage.setItem(key,legacy)
  for(const [k,v] of Object.entries(initial)) localStorage.setItem(k,v)
  const win = { localStorage,sessionStorage,location:{href:"https://test.invalid/dashboard",pathname:"/dashboard",reload(){ reloads++ }},
    setTimeout(fn,ms){timers.set(++clock,{fn,ms,at:now+ms});return clock},clearTimeout(id){timers.delete(id)},
    addEventListener(k,fn){listeners.set(k,fn)},removeEventListener(k,fn){if(listeners.get(k)===fn)listeners.delete(k)},
    fetch:async (url,init={})=>{
      calls.push([String(url),init.method])
      if (String(url).startsWith("/api/stream/background/")) return Response.json({turn:{status:"complete",content:"recovered"}})
      if (put && init.method==="PUT") return put(JSON.parse(init.body).state, now-clockStart)
      if (cloud && init.method==="GET") return typeof cloud==="function" ? cloud() : Response.json(cloud)
      return new Response(null,{status:503})
    }
  }
  const mods = {react:{useLayoutEffect(fn){effects.push(fn() || (()=>{}))}}, "react/jsx-runtime":{jsx:()=>null},
    "@/lib/media/client-generated-image-store":{requestPersistentGeneratedImageStorage(){},setGeneratedImageAccountScope(){}},
    "@/lib/malik-context":{setMalikMemoryAccountScope(){}}, "@/lib/ai/chat-execution":{normalizeExecutionTrace(){}},
    "@/lib/ai/account-chat-state-merge":{mergeAccountChatStates},"@/lib/ai/account-chat-sync-retry":retry,
    "@/lib/ai/chat-poll-transport":{},"@/lib/ai/chat-stream-contract":{}
  }
  const ctx=vm.createContext({Storage,window:win,crypto,URL,Response,Date:TestDate,fetch:win.fetch,
    AbortController:class extends AbortController {}, console:{warn(){}},require:k=>{assert.ok(k in mods,k);return mods[k]}})
  const components={}
  for(const [name,js] of Object.entries(scripts)){
    ctx.exports={}
    vm.runInContext("(function(){" + js + "\n})()",ctx)
    components[name]=ctx.exports[name]
  }
  components.ChatHistoryQuotaGuard()
  const mount=owner=>{const i=effects.length; components.AccountChatPersistence({accountId:owner});return ()=>effects.splice(i).reverse().forEach(fn=>fn())}
  const advance=async ms=>{const t=[...timers].find(([,t])=>t.ms===ms);assert.ok(t,"timer "+ms);timers.delete(t[0]);await t[1].fn()}
  const tick=async ms=>{
    const end=now+ms
    await new Promise(r=>setImmediate(r))
    for (;;) {
      const next=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0]
      if (!next) break
      timers.delete(next[0]);now=next[1].at;await next[1].fn();await new Promise(r=>setImmediate(r))
    }
    now=end
  }
  const save=state=>listeners.get("malik-dashboard-full-state-v1")?.({detail:JSON.stringify(state)})
  return {fail,win,raw,mount,advance,tick,save,calls,get reloads(){return reloads}}
}

test("legacy migration retains an owner-bound readable snapshot when the guarded copy cannot fit", async()=>{
  const h=fixture({legacy:saved}); h.fail.add(scoped("alice"))
  const leaveAlice=h.mount("alice")
  assert.equal(h.raw(key),saved,"do not delete the only copy when setItem silently failed")
  assert.equal(h.raw(marker),scoped("alice"))
  assert.equal(h.win.localStorage.getItem(key),saved,"the owner can reopen her old chats offline")
  const changed=JSON.stringify({...JSON.parse(saved),generatedCode:"local edit"})
  h.win.localStorage.setItem(key,changed)
  assert.equal(h.win.localStorage.getItem(key),changed,"writes stay with original owner even before space returns")
  leaveAlice()
  const leaveBob=h.mount("bob")
  assert.equal(h.win.localStorage.getItem(key),null,"another account cannot inherit Alice's pending migration")
  assert.equal(h.raw(key),changed)
  leaveBob()
  h.fail.clear()
  h.mount("alice")
  assert.equal(h.raw(scoped("alice")),changed)
  assert.equal(h.raw(key),null,"source cleanup only follows verified transfer")
})

test("detached answer remains queued until a confirmed write; retry uses cached result",async()=>{
  const turn={turnId:"q",chatId:"thread",assistantMessageId:"answer",pageId:"former",detached:true,createdAt:Date.now()}
  const h=fixture({initial:{[scoped("alice")]:saved,[pendingKey]:JSON.stringify([turn])}})
  h.fail.add(scoped("alice"))
  h.mount("alice")
  await h.advance(120)
  assert.deepEqual(JSON.parse(h.raw(pendingKey)),[turn])
  assert.equal(h.raw(scoped("alice")),saved)
  h.fail.clear()
  await h.advance(12000)
  assert.equal(JSON.parse(h.raw(scoped("alice"))).chats[0].messages[0].content,"recovered")
  assert.deepEqual(JSON.parse(h.raw(pendingKey)),[])
  assert.equal(h.calls.filter(([url])=>url.includes("/background/")).length,1)
})

test("cloud snapshot that cannot fit locally does not claim the revision or refresh the page",async()=>{
  const stamp="2026-01-01T00:00:00.000Z"
  const h=fixture({cloud:{ok:true,configured:true,savedAt:stamp,state:JSON.parse(saved)}})
  h.fail.add(scoped("alice"));h.mount("alice")
  await new Promise(r=>setImmediate(r))
  assert.equal(h.raw(scoped("alice")),null)
  assert.equal(h.raw("malik_dashboard_remote_saved_at_v1:alice"),null)
  assert.equal(h.reloads,0)
})

test("a late cloud GET for a departed account cannot write into the next account",async()=>{
  let resolve
  const deferred=new Promise(r=>{resolve=r})
  let requests=0
  const h=fixture({cloud:()=>++requests===1 ? deferred : new Response(null,{status:503})})
  const leaveAlice=h.mount("alice")
  leaveAlice()
  h.mount("bob")
  resolve(Response.json({ok:true,configured:true,savedAt:"2026-01-01T00:00:00.000Z",state:JSON.parse(saved)}))
  await new Promise(r=>setImmediate(r))
  assert.equal(h.raw(scoped("bob")),null)
  assert.equal(h.raw("malik_dashboard_remote_saved_at_v1:alice"),null)
  assert.equal(h.reloads,0)
})

test("a confirmed cloud write records its revision and refreshes once",async()=>{
  const stamp="2026-01-01T00:00:00.000Z"
  const h=fixture({cloud:{ok:true,configured:true,savedAt:stamp,state:JSON.parse(saved)}})
  h.mount("alice")
  await new Promise(r=>setImmediate(r))
  assert.equal(JSON.parse(h.raw(scoped("alice"))).chats[0].messages[0].content,"partial")
  assert.equal(h.raw("malik_dashboard_remote_saved_at_v1:alice"),stamp)
  assert.equal(h.reloads,1)
})

test("quota on the ownership marker leaves the original untouched and not routed to this account",()=>{
  const h=fixture({legacy:saved}); h.fail.add(marker)
  h.mount("alice")
  assert.equal(h.raw(key),saved)
  assert.equal(h.raw(scoped("alice")),null)
  assert.equal(h.win.localStorage.getItem(key),null)
})

test("a different existing scoped snapshot cannot claim or discard an unowned legacy copy",()=>{
  const existing = JSON.stringify({chats:[{id:"only-on-alice",messages:[]}]})
  const h=fixture({legacy:saved,initial:{[scoped("alice")]:existing}})
  const leaveAlice=h.mount("alice")
  assert.equal(h.win.localStorage.getItem(key),existing)
  const changed=JSON.stringify({chats:[{id:"updated-alice",messages:[]}]})
  h.win.localStorage.setItem(key,changed)
  assert.equal(h.raw(key),saved,"a normal autosave may not retire an unrelated snapshot")
  leaveAlice()
  h.mount("bob")
  assert.equal(h.win.localStorage.getItem(key),null)
  assert.equal(h.raw(key),saved)
})

test("an account with no history cannot claim an orphan among other accounts' snapshots",()=>{
  const h=fixture({legacy:saved,initial:{[scoped("alice")]:"{}"}})
  h.mount("bob")
  assert.equal(h.win.localStorage.getItem(key),null)
  assert.equal(h.raw(key),saved)
  assert.equal(h.raw(scoped("bob")),null)
})

test("before the account is known, the client bootstrap never rewrites unscoped history",async()=>{
  const retained=JSON.stringify({activeChatId:"legacy",messages:[{content:"pre-upgrade unsaved answer"}],generatedCode:"kept"})
  const rows=new Map([[key,retained],[marker,"unclaimed:existing-account-history"]])
  const js=ts.transpileModule(fs.readFileSync(new URL("../instrumentation-client.ts",import.meta.url),"utf8"),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
  }).outputText
  vm.runInNewContext(js,{
    window:{addEventListener(){},localStorage:{getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v)}},
    exports:{},require:()=>({syncMalikImageHistoryFromAccount(){}})
  })
  await new Promise(r=>setImmediate(r))
  assert.equal(rows.get(key),retained)
})


test("one-second autosaves during an outage respect backoff and finally store the newest chat",async()=>{
  const attempts=[]
  let online=false, confirmed
  const h=fixture({cloud:{ok:true,configured:true,state:null},put:(state,at)=>{
    attempts.push(at)
    if (!online) return new Response(null,{status:503})
    confirmed=state; return Response.json({ok:true,configured:true,stored:true,savedAt:"2026-01-01T01:00:00Z"})
  }})
  h.mount("alice")
  await h.tick(0)
  const snapshot=i=>({activeChatId:"c",chats:[{id:"c",messages:[{id:"a",role:"assistant",content:"step "+i}]}]})
  for(let i=0;i<20;i++){h.save(snapshot(i));await h.tick(1000)}
  assert.deepEqual(attempts,[850,2550,5950,12750],"new edits must not reset the retry deadline")
  assert.equal(h.raw("malik_dashboard_remote_saved_at_v1:alice"),null)
  online=true;h.save(snapshot("final"));await h.tick(9000)
  assert.deepEqual(confirmed,snapshot("final"),"wait for recovery and write only the newest snapshot")
  assert.equal(attempts.length,5)
  assert.equal(h.raw("malik_dashboard_remote_saved_at_v1:alice"),"2026-01-01T01:00:00Z")
})

test("a late failed PUT postpones the already-queued newer write, never retries the obsolete body",async()=>{
  let release
  const first=new Promise(r=>{release=r}), requests=[]
  const h=fixture({cloud:{ok:true,configured:true,state:null},put:(state,at)=>{
    requests.push([state.edit,at])
    return requests.length===1 ? first : Response.json({ok:true,configured:true,stored:true,savedAt:"2026-01-01T01:00:00Z"})
  }})
  h.mount("alice");await h.tick(0)
  h.save({edit:"old"});await h.tick(1000);h.save({edit:"latest"});await h.tick(1000)
  assert.deepEqual(requests,[["old",850]],"serialize overlapping writes")
  release(new Response(null,{status:503}));await h.tick(1699)
  assert.equal(requests.length,1,"queued continuation must honor the late failure")
  await h.tick(1)
  assert.deepEqual(requests,[["old",850],["latest",3700]])
  h.save({edit:"healthy"});await h.tick(850)
  assert.deepEqual(requests.at(-1),["healthy",4550],"normal edits regain the ordinary debounce after recovery")
})

test("switching accounts cancels a queued outage retry",async()=>{
  const requests=[]
  const h=fixture({cloud:{ok:true,configured:true,state:null},put:state=>{
    requests.push(state.edit);return new Response(null,{status:503})
  }})
  const leave=h.mount("alice");await h.tick(0)
  h.save({edit:"alice old"});await h.tick(1000);h.save({edit:"alice latest"})
  leave();h.mount("bob");await h.tick(10000)
  assert.deepEqual(requests,["alice old"],"Alice's queued data must not be submitted under Bob's session")
})

const confirmedWrite = () => Response.json({ok:true, configured:true, stored:true, savedAt:"2026-01-02T00:00:00Z"})
function checkpointFixture() {
  const puts=[]
  const h=fixture({cloud:{ok:true,configured:true,state:null},put:(state,at)=>{
    puts.push({at,state,bytes:Buffer.byteLength(JSON.stringify({state}))});return confirmedWrite()
  }})
  return {...h,puts}
}
function checkpointState(i, {chat="c",turn="a",streaming=true,archive=""}={}) {
  const messages=[{id:"question",role:"user",content:"hello"},
    {id:turn,role:"assistant",content:"step "+i,isStreaming:streaming}]
  return {activeChatId:chat,chats:[{id:chat,messages},{id:"history",messages:[{id:"old",role:"user",content:"X".repeat(65536)}]}],
    messages,deletedChatIds:archive?[archive]:[]}
}

test("healthy streaming keeps cloud checkpoints bounded without delaying the final answer",async()=>{
  const h=checkpointFixture()
  h.mount("alice");await h.tick(0)
  for(let i=0;i<30;i++){h.save(checkpointState(i));await h.tick(1000)}
  const active=h.puts.length
  h.save(checkpointState(30,{streaming:false}));await h.tick(850)
  console.log("healthy history fixture:",active,"partial PUTs;",h.puts.length,"total PUTs;",h.puts.reduce((n,v)=>n+v.bytes,0),"HTTP request body bytes")
  assert.equal(h.puts[0].at,850,"first partial promptly saved")
  assert.ok(active>=3 && active<=4,"30 seconds should retain periodic recovery points instead of sending the entire history 30 times")
  assert.ok(h.puts.slice(1,active).every((p,i)=>p.at-h.puts[i].at<=11_000),"continuous edits must not starve the checkpoint")
  assert.deepEqual(h.puts.at(-1).state,checkpointState(30,{streaming:false}),"terminal snapshot must bypass the partial budget")
  assert.equal(h.puts.at(-1).at,30_850)
  await h.tick(20000)
  assert.equal(h.puts.length,active+1,"a superseded partial must not follow the final")
})

test("a different turn, navigation and chat deletion are not held behind an earlier partial",async()=>{
  const h=checkpointFixture();h.mount("alice");await h.tick(0)
  for(const [i,params] of [[1,{}],[2,{turn:"another"}],[3,{turn:"another",chat:"other"}],[4,{turn:"another",chat:"other",archive:"deleted"}]]){
    h.save(checkpointState(i,params));await h.tick(1000)
    assert.equal(h.puts.length,i)
    assert.deepEqual(h.puts.at(-1).state,checkpointState(i,params))
  }
})

test("a quiet partial is eventually flushed with no further autosave event",async()=>{
  const h=checkpointFixture();h.mount("alice");await h.tick(0)
  h.save(checkpointState(1));await h.tick(1000)
  h.save(checkpointState(2));await h.tick(1000)
  assert.equal(h.puts.length,1)
  await h.tick(10_000)
  assert.equal(h.puts.length,2)
  assert.deepEqual(h.puts.at(-1).state,checkpointState(2))
})

test("unmount cancels the held partial and another account starts its own checkpoint budget",async()=>{
  const h=checkpointFixture();const leaveAlice=h.mount("alice");await h.tick(0)
  h.save(checkpointState("Alice 1"));await h.tick(1000)
  h.save(checkpointState("Alice 2"));await h.tick(1000)
  leaveAlice();h.mount("bob");await h.tick(0)
  h.save(checkpointState("Bob"));await h.tick(1000)
  await h.tick(20000)
  assert.deepEqual(h.puts.map(p=>p.state.messages.at(-1).content),["step Alice 1","step Bob"])
})
