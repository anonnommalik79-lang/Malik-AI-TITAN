import assert from "node:assert/strict"
import { createRequire } from "node:module"
import test from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"
import * as fixture from "./stubs/memory-private-json-store.mjs"

const require = createRequire(import.meta.url)
const sharp = require("sharp")
const users = {
  alice: { authenticated: true, plan: "pro", userId: "alice@example.test" },
  bob: { authenticated: true, plan: "free", userId: "bob@example.test" },
  guest: { authenticated: false, plan: "free", userId: "guest:example" },
}
const assets = new Map()
let account = users.alice
const fakeDB = {
  durablePostgresConfigured: () => true,
  readPostgresPrivateJson: async key => ({ value: assets.get(key) || null, etag: null }),
  writePostgresPrivateJson: async (key, data) => { assets.set(key, structuredClone(data)); return { stored: true } },
}
function loadFixture() {
  return workTestLoader({
    "./private-json-store": fixture, "./durable-postgres": fakeDB,
    "@/lib/server/request-entitlement": { resolveRequestEntitlement: async () => account },
  })
}
const created = "2026-11-14T12:00:00.000Z"
function input(chatId, number, extra = {}) {
  return { chatId, userMessageId: "q" + number, assistantMessageId: "a" + number, ...extra }
}

test("completed transcripts survive reload, preserve chronological order and remain private to account/chat", async () => {
  globalThis.__malikStoreConfigured = true
  const load = loadFixture()
  const history = load("lib/server/malik-flash-history.ts")
  const chat = load("lib/server/account-chat-state.ts")
  const first = history.flashTurnInput(input("account-chat", 1))
  const result = (question, answer) => ({ question, answer, provider: "google-ai-mode-browser", model: "Google AI Mode",
    sources: [], browserConversation: true, startedAt: created, completedAt: created })
  await history.saveFlashTurn(users.alice.userId, first, result("Наш проект называется VOLTER", "Запомнил названный проект."))
  await history.saveFlashTurn(users.alice.userId, history.flashTurnInput(input("account-chat", 2)), result("Какой срок?", "В пятницу."))
  await history.saveFlashTurn(users.alice.userId, history.flashTurnInput(input("other-chat", 3)), result("Other task", "Other scope"))
  await history.saveFlashTurn(users.bob.userId, first, result("Bob private", "Bob only"))

  const again = loadFixture()
  const reader = again("lib/server/malik-flash-history.ts")
  const next = reader.flashTurnInput(input("account-chat", 5))
  const original = await reader.loadFlashHistory(users.alice.userId, next, "VOLTER")
  assert.deepEqual(original.messages.map(x => x.id), ["q1", "a1", "q2", "a2"])
  assert.equal(original.requireExisting, true)
  assert.match(original.context, /VOLTER/)
  assert.deepEqual((await reader.loadFlashHistory(users.bob.userId, next, "VOLTER")).messages.map(x => x.content), ["Bob private", "Bob only"])
  assert.deepEqual((await reader.loadFlashHistory(users.alice.userId, reader.flashTurnInput(input("other-chat", 8)), "VOLTER")).messages.map(x => x.content), ["Other task", "Other scope"])
  const isolated = await reader.loadFlashHistory(users.alice.userId, reader.flashTurnInput(input("account-chat", 6, { flashContextEnabled: false })), "private")
  assert.equal(isolated.requireExisting, false)
  assert.equal(isolated.context, undefined)

  const poison = reader.cleanFlashMetadataForSync({ chats: [{ id: "account-chat", flashMediaIds: ["f".repeat(32)], flashConversationStarted: false,
    messages: [{ id: "a1", role: "assistant", content: "stale device", flashServerSaved: true, answerProvider: "fake" }] }] })
  await chat.writeAccountChatState(users.alice.userId, poison)
  assert.match((await reader.loadFlashHistory(users.alice.userId, next, "VOLTER")).messages[1].content, /Запомнил/)
  assert.equal(await reader.canReadFlashAsset(users.alice.userId, "account-chat", "f".repeat(32)), false)
})

test("a late Flash answer is restored beside its own question, not another device's turn", async () => {
  globalThis.__malikStoreConfigured = true
  const chatId = "flash-overlapping-turns"
  const put = (api, messages) => api.PUT(new Request("https://malik.test/api/chat/state", {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify({ state: { activeChatId: chatId, chats: [{ id: chatId, messages }] } }),
  }))
  const question = { id: "q10", role: "user", content: "First question", timestamp: created }
  const nextQuestion = { id: "q11", role: "user", content: "Other device question", timestamp: created }
  const nextAnswer = { id: "a11", role: "assistant", content: "Other device answer", timestamp: created }
  const load = loadFixture()
  const api = load("app/api/chat/state/route.ts")
  const history = load("lib/server/malik-flash-history.ts")
  assert.equal((await put(api, [question, nextQuestion, nextAnswer])).status, 200)
  const turn = history.flashTurnInput(input(chatId, 10))
  const result = { question: question.content, answer: "First answer", provider: "fixture-flash",
    model: "fixture-model", sources: [], browserConversation: false, startedAt: created, completedAt: created }
  await history.saveFlashTurn(users.alice.userId, turn, result)
  // A stale tab can sync after the server has accepted the completed response.
  assert.equal((await put(api, [question, nextQuestion, nextAnswer])).status, 200)
  const reloaded = loadFixture()("app/api/chat/state/route.ts")
  const response = await reloaded.GET(new Request("https://malik.test/api/chat/state"))
  assert.equal(response.status, 200)
  const { state } = await response.json()
  const restored = state.chats.find(chat => chat.id === chatId)
  assert.deepEqual(restored.messages.map(message => message.id), ["q10", "a10", "q11", "a11"])
  assert.equal(restored.messages[1].content, result.answer)
  assert.deepEqual(state.messages, restored.messages)
  await history.saveFlashTurn(users.alice.userId, turn, result)
})

test("image receipts survive refresh, retain source lineage and honor authenticated deletion", async t => {
  globalThis.__malikStoreConfigured = true
  const restore = new Map(["NEXT_PUBLIC_MALIK_FLASH_PREVIEW", "NEXT_PUBLIC_MALIK_FLASH_BROWSER", "MALIK_FLASH_ISOLATED_WORKER", "MALIK_FLASH_WORKER_URL", "MALIK_FLASH_WORKER_SECRET"].map(key => [key, process.env[key]]))
  Object.assign(process.env, { NEXT_PUBLIC_MALIK_FLASH_PREVIEW: "1", NEXT_PUBLIC_MALIK_FLASH_BROWSER: "1", MALIK_FLASH_ISOLATED_WORKER: "1",
    MALIK_FLASH_WORKER_URL: "https://flash.test/v1/ask", MALIK_FLASH_WORKER_SECRET: "f".repeat(40) })
  const oldFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = oldFetch
    account = users.alice
    for (const [key, value] of restore) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const png = async color => sharp({ create: { width: 64, height: 48, channels: 3, background: color } }).png().toBuffer()
  const original = await png("red")
  const edited = await png("blue")
  let calls = 0
  globalThis.fetch = async (_url, init) => {
    const request = JSON.parse(init.body)
    calls++
    assert.equal(request.task, calls === 1 ? "image_generate" : "image_edit")
    if (calls === 2) {
      assert.equal(request.requireExisting, true)
      assert.deepEqual(Buffer.from(request.images[0].base64, "base64"), original)
    }
    return Response.json({
      requestId: request.requestId, kind: request.task, complete: true, origin: "google-ai-mode-browser", imageOrigin: "confirmed-generated-output", imagesProcessed: calls === 2,
      image: { mime: "image/png", base64: (calls === 1 ? original : edited).toString("base64") },
    }, { headers: { "x-request-id": request.requestId } })
  }
  const load = loadFixture()
  const { runFlashMedia } = load("lib/server/malik-flash-media.ts")
  const { runFlashChat } = load("lib/server/malik-flash-chat.ts")
  const controller = new AbortController()
  const run = (n, question, editing, extra = {}) => runFlashMedia({ account, body: input("image-chat", n, extra), question, editing, signal: controller.signal })
  const a = await run(1, "Create an image of a red car.", false)
  const b = await run(2, "Make it blue.", true, { flashSourceId: a.assetId })
  assert.equal(b.sourceAssetId, a.assetId)
  assert.equal(a.generatorProvider, "google-ai-mode-browser")
  assert.equal(a.generatorModel, undefined)
  assert.equal(a.durable, true)
  await assert.rejects(runFlashMedia({ account: users.bob, body: input("image-chat", 3, { flashSourceId: a.assetId }), question: "Edit", editing: true, signal: controller.signal }), { code: "FLASH_SOURCE_REQUIRED" })
  const provenance = await runFlashChat({ account, body: input("image-chat", 4), question: "Which generator made the first picture?" })
  assert.match(provenance.content, /Google AI Mode/)
  assert.equal(provenance.provider, "malik-chat-history")
  assert.equal(calls, 2)

  const reloaded = loadFixture()
  const media = reloaded("app/api/chat/flash-image/[chatId]/[assetId]/route.ts")
  const api = reloaded("app/api/chat/state/route.ts")
  const request = new Request("https://malik.test" + a.url)
  const params = { params: Promise.resolve({ chatId: "image-chat", assetId: a.assetId }) }
  const response = await media.GET(request, params)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("cache-control"), "private, no-store")
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), original)
  account = users.bob
  assert.equal((await media.GET(request, params)).status, 404)
  account = users.guest
  assert.equal((await media.GET(request, params)).status, 401)
  account = users.alice
  const deletion = await api.PUT(new Request("https://malik.test/api/chat/state", {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: { deletedChatIds: ["image-chat"] } }),
  }))
  assert.equal(deletion.status, 200)
  assert.equal((await media.GET(request, params)).status, 404)
  assert.equal(assets.size, 2)
  assert.ok([...assets.values()].every(value => value === null))
})

test("a regenerated answer must not recover another version's sources after cross-device reload", async () => {
  globalThis.__malikStoreConfigured = true
  const chatId = "regenerated-citations-reload"
  const q = { id: "q200", role: "user", content: "Compare the readings from my report", timestamp: created }
  const base = { id: "a200", role: "assistant", modelId: "malik-max", isStreaming: false, timestamp: created }
  const source = { url: "https://example.org/old-lab", title: "Previous readings", snippet: "Old reading: 23 kg." }
  const research = { status: "done", usedWeb: true, sources: [source], webSourceCount: 1, steps: [{ id: "old-step" }] }
  const original = { ...base, content: "Previous visual and readings [1].", research, execution: { id: "old-trace" } }
  const replacement = { ...base, content: "The new measurements cannot be confirmed." }
  const fresh = () => loadFixture()("app/api/chat/state/route.ts")
  const put = (app, answer) => app.PUT(new Request("https://malik.test/api/chat/state", {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify({ state: { activeChatId: chatId, chats: [{ id: chatId, messages: [q, answer] }] } }),
  }))
  assert.equal((await put(fresh(), original)).status, 200)
  assert.equal((await put(fresh(), replacement)).status, 200)
  const restoredAnswer = async () => {
    const response = await fresh().GET(new Request("https://malik.test/api/chat/state"))
    assert.equal(response.status, 200)
    const { state } = await response.json()
    return state.messages.find(message => message.id === base.id)
  }
  let restored = await restoredAnswer()
  assert.equal(restored.content, replacement.content)
  assert.equal(restored.research, undefined, "new text cannot inherit the evidence of an earlier answer")
  assert.equal(restored.execution, undefined)
  assert.deepEqual(restored.versions[0].research.sources, [source])
  assert.deepEqual(restored.versions[0].research.steps, [])
  const sourcedRetry = { ...base, content: "Verified new readings [1].", research: { ...research, sources: [{ ...source, url: "https://example.org/new-lab" }] } }
  assert.equal((await put(fresh(), sourcedRetry)).status, 200)
  assert.equal((await put(fresh(), { ...base, content: sourcedRetry.content })).status, 200)
  restored = await restoredAnswer()
  assert.deepEqual(restored.research.sources, sourcedRetry.research.sources, "an identical text snapshot cannot erase verified sources")
  assert.deepEqual(restored.versions.map(version => version.content), [original.content, replacement.content])
})

test("Flash server recovery replaces obsolete citations and retains the previous answer's evidence", async () => {
  globalThis.__malikStoreConfigured = true
  const chatId = "flash-variant-source-isolation"
  const history = loadFixture()("lib/server/malik-flash-history.ts")
  const turn = history.flashTurnInput(input(chatId, 201))
  const source = { url: "https://example.org/old-reading", title: "Earlier report", snippet: "Test value: 20" }
  const result = {
    question: "Compare my measurements", answer: "Earlier measurements [1].", sources: [source],
    provider: "fixture-flash", model: "fixture-model", browserConversation: false, startedAt: created, completedAt: created,
  }
  await history.saveFlashTurn(users.alice.userId, turn, result)
  await history.saveFlashTurn(users.alice.userId, turn, { ...result, answer: "No confirmed measurements for this run.", sources: [] })
  const route = loadFixture()("app/api/chat/state/route.ts")
  const response = await route.GET(new Request("https://malik.test/api/chat/state"))
  assert.equal(response.status, 200)
  const { state } = await response.json()
  const restored = state.chats.find(chat => chat.id === chatId).messages.find(message => message.id === "a201")
  assert.equal(restored.content, "No confirmed measurements for this run.")
  assert.equal(restored.research, undefined)
  assert.equal(restored.flashServerSaved, true)
  assert.deepEqual(restored.versions[0].research.sources, [source])
})
