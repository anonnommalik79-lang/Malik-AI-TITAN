import test from "node:test"
import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"

const auth = workTestLoader()("lib/auth/admin-policy.ts")
test("founder requires verified email", () => {
  const email = auth.malikOwnerEmail()
  assert.equal(auth.isVerifiedOwner({ email, emailVerified: false }), false)
  assert.equal(auth.isVerifiedOwner({ email }), false)
  assert.equal(auth.isVerifiedOwner({ email, emailVerified: true }), true)
  assert.equal(auth.isVerifiedOwner(null), false)
})

const request = (body) => new Request("https://example.test/api", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
})
const get = (path = "/api") => new Request("https://example.test" + path)
const guest = { authenticated: false, userId: "guest:test", plan: "free" }
const account = { authenticated: true, userId: "account-a", plan: "free" }

function fixture(identity, allowed = true, extras = {}) {
  return workTestLoader({
    "@/lib/server/request-entitlement": { resolveRequestEntitlement: async () => identity },
    "@/lib/server/request-frequency": { takeSharedRequestFrequency: async () => allowed },
    ...extras,
  })
}

test("sensitive routes reject anonymous access before touching providers", async () => {
  const load = fixture(guest, true, {
    "@/lib/server/code-execution-runtime": { executeMalikCode: () => assert.fail("execution not allowed"), malikCodeExecutionStatus: () => ({}) },
    "@/lib/voice/usage": { getVoiceUsage: () => assert.fail("quota must not be read") },
    "@/lib/server/gemini-live-token": { mintLiveToken: () => assert.fail("token must not be minted") },
    "@/lib/voice/gemini-live-setup": { LIVE_WS_URL: "" },
    "next/server": { NextResponse: Response },
  })
  assert.equal((await load("app/api/ai/execute/route.ts").POST(request({ confirm: true }))).status, 401)
  assert.equal((await load("app/api/voice/deepgram-token/route.ts").GET(get())).status, 401)
  assert.equal((await load("app/api/voice/gemini-live-token/route.ts").GET(get())).status, 401)
  assert.equal((await load("app/api/ai/video/file/route.ts").GET(get())).status, 401)
  assert.equal((await load("app/api/attachments/import-url/route.ts").POST(request({ url: "https://example.test/a.png" }))).status, 401)
})

test("provider token and execution requests stop at rate limit", async () => {
  const load = fixture(account, false, {
    "@/lib/server/code-execution-runtime": { executeMalikCode: () => assert.fail("execution not allowed"), malikCodeExecutionStatus: () => ({}) },
    "@/lib/voice/usage": { getVoiceUsage: () => assert.fail("quota must not be read") },
    "@/lib/server/gemini-live-token": { mintLiveToken: () => assert.fail("token must not be minted") },
    "@/lib/voice/gemini-live-setup": { LIVE_WS_URL: "" },
    "next/server": { NextResponse: Response },
  })
  assert.equal((await load("app/api/ai/execute/route.ts").POST(request({ confirm: true }))).status, 429)
  assert.equal((await load("app/api/voice/deepgram-token/route.ts").GET(get())).status, 429)
  assert.equal((await load("app/api/voice/gemini-live-token/route.ts").GET(get())).status, 429)
})

test("media importer refuses private DNS before making any connection", async () => {
  const noNetwork = () => assert.fail("private address must not be contacted")
  const load = fixture(account, true, {
    "node:dns/promises": { lookup: async () => [{ address: "127.0.0.1", family: 4 }] },
    "node:http": { request: noNetwork }, "node:https": { request: noNetwork },
  })
  const response = await load("app/api/attachments/import-url/route.ts").POST(request({ url: "https://example.test/image.png" }))
  assert.equal(response.status, 400)
})

test("media importer pins the checked DNS result and preserves original TLS hostname", async () => {
  const { EventEmitter } = await import("node:events")
  let calls = 0
  const load = fixture(account, true, {
    "node:dns/promises": { lookup: async () => [{ address: "93.184.216.34", family: 4 }] },
    "node:https": { request: (options, callback) => {
      calls++
      assert.equal(options.hostname, "93.184.216.34")
      assert.equal(options.servername, "example.test")
      assert.equal(options.headers.host, "example.test")
      const emitter = new EventEmitter()
      emitter.end = () => callback({
        statusCode: 200, headers: { "content-type": "image/png" },
        destroy() {}, async *[Symbol.asyncIterator]() { yield Buffer.from("test") },
      })
      return emitter
    } },
  })
  const response = await load("app/api/attachments/import-url/route.ts").POST(request({ url: "https://example.test/image.png" }))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).file.size, 4)
  assert.equal(calls, 1)
})

test("shared quota failures are closed rather than granting new requests", async () => {
  const load = workTestLoader({
    "@/lib/server/durable-postgres": {
      durablePostgresConfigured: () => true,
      incrementPostgresQuota: async () => { throw new Error("offline") },
      sweepPostgresQuotas: () => {},
    },
  })
  assert.equal(await load("lib/server/request-frequency.ts").takeSharedRequestFrequency("test", "user", 2), false)
})

test("ordinary text still enforces limits while the shared database is offline", async () => {
  let offline = false
  const load = workTestLoader({
    "@/lib/server/durable-postgres": {
      durablePostgresConfigured: () => true,
      incrementPostgresQuota: async () => {
        if (offline) throw new Error("offline")
        return true
      },
      readPostgresQuota: async () => {
        if (offline) throw new Error("offline")
        return 14
      },
      sweepPostgresQuotas: () => {},
    },
  })
  const { checkUsageLimit, recordChatUsage } = load("lib/limits/rate-limit.ts")
  const { takeSharedRequestFrequency } = load("lib/server/request-frequency.ts")
  const userId = "guest:offline-quota-test"
  const request = { userId, plan: "free", task: "chat", allowLocalChatLimit: true }
  assert.equal((await checkUsageLimit(request)).ok, true)
  assert.equal(await takeSharedRequestFrequency("text", userId, 2, true), true)
  offline = true
  assert.equal(await takeSharedRequestFrequency("text", userId, 2, true), true)
  assert.equal(await takeSharedRequestFrequency("text", userId, 2, true), false)
  assert.equal((await checkUsageLimit(request)).ok, true)
  await recordChatUsage(userId, "free", "chat")
  assert.equal((await checkUsageLimit(request)).code, "DAILY_LIMIT_REACHED")
  await assert.rejects(checkUsageLimit({ ...request, task: "video" }), /offline/)
  offline = false
  assert.equal((await checkUsageLimit(request)).code, "DAILY_LIMIT_REACHED")
})

test("upload bytes, MIME signatures, data URLs and limits are checked independently of client metadata", () => {
  const { validateUploadFile } = workTestLoader()("lib/uploads/validate-file.ts")
  const image = { name: "scan.png", mime: "image/png", size: 1, base64: "iVBORw0KGgo=" }
  assert.equal(validateUploadFile(image).file.size, 8)
  assert.equal(validateUploadFile({ ...image, base64: "data:image/png;base64," + image.base64 }).file.base64, image.base64)
  assert.equal(validateUploadFile({ ...image, size: -1 }).code, "INVALID_SIZE")
  assert.equal(validateUploadFile({ ...image, size: NaN }).code, "INVALID_SIZE")
  assert.equal(validateUploadFile({ ...image, mime: "application/pdf" }).code, "MIME_MISMATCH")
  assert.equal(validateUploadFile({ ...image, base64: "data:image/jpeg;base64," + image.base64 }).code, "MIME_MISMATCH")
  assert.equal(validateUploadFile({ ...image, base64: "invalid=bytes" }).code, "INVALID_BASE64")
  const text = { name: "note.txt", mime: "text/plain; charset=utf-8", size: 0, text: "ёж" }
  assert.equal(validateUploadFile(text).file.size, 4)
  const saved = process.env.MALIK_MAX_DOCUMENT_MB
  try {
    process.env.MALIK_MAX_DOCUMENT_MB = "0.001"
    const validate = workTestLoader()("lib/uploads/validate-file.ts").validateUploadFile
    assert.equal(validate({ ...text, text: "ё".repeat(600) }).code, "FILE_TOO_LARGE")
    assert.equal(validate({ ...text, base64: "AAAB".repeat(400) }).code, "FILE_TOO_LARGE")
  } finally {
    if (saved === undefined) delete process.env.MALIK_MAX_DOCUMENT_MB
    else process.env.MALIK_MAX_DOCUMENT_MB = saved
  }
})

test("upload API rejects invalid batches before storage and charges only saved files, including the last slot", async () => {
  let stored = 0, charged = 0
  const id = "guest:" + "0".repeat(24)
  const load = workTestLoader({
    "@/lib/server/request-entitlement": { resolveRequestEntitlement: async () => ({ userId: id, plan: "free" }) },
    "@/lib/server/request-frequency": { takeSharedRequestFrequency: async () => true },
    "@/lib/ai/admin-bypass": { isDevBypassEnabled: () => false },
    "@/lib/ai/usage": { getUsage: () => ({}) },
    "@/lib/server/usage-persistence": {
      getPersistedUsage: async () => 2 + charged,
      incrementPersistedUsage: async (_id, task, delta) => { assert.equal(task, "upload"); charged += delta },
    },
    "@/lib/uploads/storage": {
      isStorageConfigured: () => true,
      persistUploadMetadata: async () => { stored++; return { stored: true } },
    },
  })
  const { POST } = load("app/api/uploads/route.ts")
  const file = { name: "ok.txt", mime: "text/plain", text: "Hi" }
  assert.equal((await POST(request({ files: [file, { mime: "invalid" }] }))).status, 400)
  assert.equal((await POST(request({ files: [] }))).status, 400)
  assert.equal((await POST(request({ files: [file, file] }))).status, 429)
  const large = request({ file })
  large.headers.set("content-length", String(128 * 1024 * 1024))
  assert.equal((await POST(large)).status, 413)
  const crossSite = request({ file })
  crossSite.headers.set("sec-fetch-site", "cross-site")
  assert.equal((await POST(crossSite)).status, 403)
  assert.equal(stored, 0)
  assert.equal((await POST(request({ file }))).status, 200)
  assert.equal((await POST(request({ file }))).status, 429)
  assert.equal(charged, 1)
  assert.equal(stored, 1)
})

test("execution rejects oversized JSON before calling runner", async () => {
  const load = fixture(account, true, {
    "@/lib/server/code-execution-runtime": { executeMalikCode: () => assert.fail("oversized code must not run"), malikCodeExecutionStatus: () => ({}) },
  })
  const response = await load("app/api/ai/execute/route.ts").POST(request({ confirm: true, code: "x".repeat(600 * 1024) }))
  assert.equal(response.status, 413)
})
