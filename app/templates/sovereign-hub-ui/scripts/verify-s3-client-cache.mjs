import assert from "node:assert/strict"
import fs from "node:fs"
import ts from "typescript"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const source = fs.readFileSync("lib/server/shared-private-s3-client.ts", "utf8")
const privateState = fs.readFileSync("lib/server/private-json-store.ts", "utf8")
const turns = fs.readFileSync("lib/server/background-chat-turns.ts", "utf8")
const instances = []
class FakeS3Client {
  constructor(config) { this.config = config; this.destroyed = false; instances.push(this) }
  destroy() { this.destroyed = true }
}
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText
const mod = { exports: {} }
new Function("require", "module", "exports", javascript)((name) => {
  if (name === "server-only") return {}
  if (name === "@aws-sdk/client-s3") return { S3Client: FakeS3Client }
  return require(name)
}, mod, mod.exports)
const { sharedPrivateS3Client } = mod.exports
const config = { region: "auto", endpoint: "https://r2.invalid", accessKeyId: "id-a", secretAccessKey: "private-secret" }
const first = sharedPrivateS3Client(config)
for (let i = 0; i < 100; i++) {
  assert.equal(sharedPrivateS3Client({ ...config }), first, "every history write must reuse the same client")
}
assert.equal(instances.length, 1, "100 requests create one SDK client")
const differentKey = sharedPrivateS3Client({ ...config, accessKeyId: "id-b" })
assert.notEqual(differentKey, first, "different credentials must never share a client")
assert.notEqual(sharedPrivateS3Client({ ...config, region: "us-east-1" }), first, "region is in the pool key")
assert.notEqual(sharedPrivateS3Client({ ...config, endpoint: "https://other.invalid" }), first, "different endpoint is isolated")
const last = sharedPrivateS3Client({ ...config, sessionToken: "session-b" })
assert.notEqual(last, first, "session token is part of the credential identity")
assert.equal(instances.length, 5)
assert.equal(first.destroyed, true, "LRU evicts and destroys the least recently used client")
assert.equal(sharedPrivateS3Client(config).destroyed, false, "evicted credentials create a fresh client")
assert.equal(instances.length, 6)
assert.match(source, /createHash\("sha256"\)/, "pool identifiers never hold raw secrets")
for (const [label, code] of [["account chat", privateState], ["background turns", turns]]) {
  assert.match(code, /sharedPrivateS3Client\(cfg\)/, label + " uses the shared SDK pool")
  assert.doesNotMatch(code, /new S3Client\(/, label + " must not allocate SDK clients per request")
}
assert.equal((privateState.match(/AbortSignal\.timeout\(5000\)/g) || []).length, 5,
  "all private state read/write/delete/CAS network calls have a five-second ceiling")
assert.equal((turns.match(/abortSignal: AbortSignal\.timeout\(2500\)/g) || []).length, 2,
  "background turn cloud calls retain existing short deadlines")
console.log("PASS reusable credential-isolated S3 clients, bounded pool, 100x reuse, IO deadlines")

const { workTestLoader } = await import("./work-test-loader.mjs")
const envKeys = ["PRIVATE_STATE_BUCKET", "PRIVATE_STATE_ACCESS_KEY_ID", "PRIVATE_STATE_SECRET_ACCESS_KEY"]
const prior = Object.fromEntries(envKeys.map(key => [key, process.env[key]]))
Object.assign(process.env, {
  PRIVATE_STATE_BUCKET: "fixture",
  PRIVATE_STATE_ACCESS_KEY_ID: "fixture",
  PRIVATE_STATE_SECRET_ACCESS_KEY: "fixture",
})
let response, failure
const store = workTestLoader({
  "./durable-postgres": { durablePostgresConfigured: () => false },
  "./shared-private-s3-client": { sharedPrivateS3Client: () => ({
    async send() { if (failure) throw failure; return response },
  }) },
})("lib/server/private-json-store.ts")
try {
  let destroyed = 0
  const Body = { destroy() { destroyed++ } }
  response = { Body, ContentLength: 9 * 1024 * 1024, ETag: '"fixture"' }
  await assert.rejects(store.readPrivateJson("state", { throwOnReadError: true }), /PRIVATE_STATE_TOO_LARGE/)
  await assert.rejects(store.readPrivateJsonVersioned("state"), /PRIVATE_STATE_TOO_LARGE/)
  response = { Body }
  await assert.rejects(store.readPrivateJsonVersioned("state"), /PRIVATE_STATE_NO_ETAG/)
  assert.equal(destroyed, 3, "discarded SDK bodies release the underlying HTTP stream")

  response = { ETag: '"fixture"', Body: { async *[Symbol.asyncIterator]() {} } }
  await assert.rejects(store.readPrivateJson("state", { throwOnReadError: true }), /INVALID_PRIVATE_STATE/)
  {
    let aborted = 0
    response = { ETag: '"fixture"', Body: {
      transformToByteArray() { return new Promise(() => {}) },
      destroy() { aborted++ },
    } }
    const originalTimeout = AbortSignal.timeout
    let wake
    try {
      // Let the fake headers arrive immediately, but withhold the body.
      AbortSignal.timeout = () => {
        const controller = new AbortController()
        wake = setTimeout(() => controller.abort(new DOMException("fixture timeout", "TimeoutError")), 10)
        return controller.signal
      }
      const fallback = new Promise((_, reject) => setTimeout(() => reject(new Error("Body exceeded the read deadline")), 100))
      await assert.rejects(Promise.race([store.readPrivateJsonVersioned("state"), fallback]), { name: "TimeoutError" })
      assert.equal(aborted, 1, "timeout releases the stalled object stream")
    } finally {
      clearTimeout(wake)
      AbortSignal.timeout = originalTimeout
    }
  }
  failure = Object.assign(new Error("missing fixture bucket"), { name: "NoSuchBucket", $metadata: { httpStatusCode: 404 } })
  await assert.rejects(store.readPrivateJson("state", { throwOnReadError: true }), { name: "NoSuchBucket" })
  await assert.rejects(store.readPrivateJsonVersioned("state"), { name: "NoSuchBucket" })
  failure = Object.assign(new Error("new account"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } })
  assert.equal(await store.readPrivateJson("state", { throwOnReadError: true }), null)
  assert.deepEqual(await store.readPrivateJsonVersioned("state"), { value: null, etag: null })
  console.log("PASS discarded response cleanup and separation between missing records and failed object storage")
} finally {
  for (const key of envKeys) {
    if (prior[key] === undefined) delete process.env[key]
    else process.env[key] = prior[key]
  }
}
