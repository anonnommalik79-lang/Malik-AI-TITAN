// Runs the existing memory module with a browser-storage fixture. No auth
// bypass, cloud writes, model calls, or claim of production account validation.
import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"

const data = new Map()
const legacy = [{ id: "old-private", text: "Legacy private preference", createdAt: "2026-10-01", updatedAt: "2026-10-01" }]
data.set("malik.memory.items.v1", JSON.stringify(legacy))
const originalWindow = globalThis.window, originalCustomEvent = globalThis.CustomEvent
class FixtureCustomEvent extends Event { constructor(type, options) { super(type); this.detail = options?.detail } }
const browser = new EventTarget()
browser.localStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)) }
globalThis.window = browser
globalThis.CustomEvent = FixtureCustomEvent
try {
  const memory = workTestLoader({
    react: {},
    "@/components/sovereign/features/plugin-registry": { getMalikPlugin: () => null },
  })("lib/malik-context.ts")
  assert.deepEqual(memory.readMalikMemories(), [], "legacy ownerless memory must never be read before the account is known")
  assert.equal(memory.addMalikMemory("Not yet scoped"), null, "do not acknowledge a save without account scope")
  memory.setMalikMemoryAccountScope("account-a")
  const alice = memory.addMalikMemory("Alice's private project")
  assert.ok(alice)
  assert.equal(memory.readMalikMemories()[0].text, "Alice's private project")
  const chatOnly = "только для этого диалога: проект называется «Берёза-27»"
  assert.equal(memory.addMalikMemory(chatOnly), null, "chat-only text may never be written to global memory")
  assert.equal(memory.updateMalikMemory(alice.id, chatOnly), false)
  const scopedEntry = [...data].find(([, value]) => value.includes(alice.id))
  assert.ok(scopedEntry)
  const [scopedKey, rawScoped] = scopedEntry
  const incorrectLegacyRecord = { ...alice, id: "legacy-chat-only", text: chatOnly }
  const incoming = JSON.stringify([incorrectLegacyRecord, ...JSON.parse(rawScoped)])
  data.set(scopedKey, incoming)
  assert.match(memory.buildMalikMemoryContext(), /Alice's private project/)
  assert.doesNotMatch(memory.buildMalikMemoryContext(), /Берёза-27/)
  assert.equal(data.get(scopedKey), incoming, "prevent re-injection without deleting or modifying old records")
  data.set(scopedKey, rawScoped)
  memory.setMalikMemoryAccountScope("account-b")
  assert.deepEqual(memory.readMalikMemories(), [], "second account cannot see first account's memories")
  assert.equal(memory.updateMalikMemory(alice.id, "Changed by Bob"), false)
  memory.removeMalikMemory(alice.id)
  const bob = memory.addMalikMemory("Bob's private project")
  assert.ok(bob)
  memory.setMalikMemoryAccountScope("guest")
  assert.deepEqual(memory.readMalikMemories(), [], "sign-out does not reveal private account memory")
  memory.setMalikMemoryAccountScope("account-a")
  assert.equal(memory.readMalikMemories()[0].text, "Alice's private project")
  assert.match(memory.buildMalikMemoryContext(), /Alice's private project/)
  assert.doesNotMatch(memory.buildMalikMemoryContext(), /Bob|Legacy/)
  memory.setMalikMemoryAccountScope("account-b")
  memory.clearMalikMemories()
  assert.deepEqual(memory.readMalikMemories(), [])
  memory.setMalikMemoryAccountScope("account-a")
  assert.equal(memory.readMalikMemories()[0].id, alice.id, "clearing one account never clears another")
  const normalSet = browser.localStorage.setItem
  browser.localStorage.setItem = () => { throw new DOMException("No storage capacity", "QuotaExceededError") }
  assert.equal(memory.addMalikMemory("Must not pretend to save"), null)
  assert.equal(memory.updateMalikMemory(alice.id, "Must not pretend to update"), false)
  browser.localStorage.setItem = normalSet
  assert.equal(memory.readMalikMemories()[0].text, "Alice's private project", "storage failure never destroys an existing memory")
  assert.deepEqual(JSON.parse(data.get("malik.memory.items.v1")), legacy, "legacy data is retained unchanged, not claimed by a new account")
  memory.setMalikMemoryAccountScope("")
  assert.deepEqual(memory.readMalikMemories(), [])
  console.log("PASS memory: unknown owner, two accounts, sign-out, update/delete/clear isolation, context, legacy preservation")
} finally {
  if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow
  if (originalCustomEvent === undefined) delete globalThis.CustomEvent; else globalThis.CustomEvent = originalCustomEvent
}
