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
function fixture({legacy, initial = {}, cloud} = {}) {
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
  let clock = 0, reloads = 0
  const localStorage = new Storage(), sessionStorage = new Storage()
  const raw = k => localStorage.entries.get(k) ?? null
  if (legacy) localStorage.setItem(key,legacy)
  for(const [k,v] of Object.entries(initial)) localStorage.setItem(k,v)
  const win = { localStorage,sessionStorage,location:{href:"https://test.invalid/dashboard",pathname:"/dashboard",reload(){ reloads++ }},
    setTimeout(fn,ms){timers.set(++clock,{fn,ms});return clock},clearTimeout(id){timers.delete(id)},
    addEventListener(){},removeEventListener(){},
    fetch:async (url,init={})=>{
      calls.push([String(url),init.method])
      if (String(url).startsWith("/api/stream/background/")) return Response.json({turn:{status:"complete",content:"recovered"}})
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
  const ctx=vm.createContext({Storage,window:win,crypto,URL,Response,Date,fetch:win.fetch,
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
  return {fail,win,raw,mount,advance,calls,get reloads(){return reloads}}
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
