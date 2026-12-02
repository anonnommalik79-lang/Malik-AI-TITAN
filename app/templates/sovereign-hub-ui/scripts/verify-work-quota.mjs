import assert from "node:assert/strict"
import fs from "node:fs"
import { evaluateWorkQuota } from "../lib/work/quota-windows.ts"

const hour = 3600000
const day = 24 * hour
const now = Date.UTC(2026, 9, 8, 12)
const events = [
  { id: "old", at: now - 8 * day },
  { id: "week", at: now - 6 * day },
  { id: "five", at: now - 4 * hour },
  { id: "recent", at: now - 20 * 60000 },
]
const free = evaluateWorkQuota(events, { fiveHour: null, weekly: 6 }, now)
assert.equal(free.weekly.used, 3)
assert.equal(free.weekly.remaining, 3)
assert.equal(free.fiveHour.limit, null)

const plus = evaluateWorkQuota(events, { fiveHour: 2, weekly: 3 }, now)
assert.equal(plus.fiveHour.used, 2)
assert.equal(plus.fiveHour.remaining, 0)
assert.equal(plus.weekly.remaining, 0)
assert.equal(plus.fiveHour.resetAt, new Date(now + hour).toISOString())
assert.equal(plus.weekly.resetAt, new Date(now + day).toISOString())
assert.equal(evaluateWorkQuota(events, { fiveHour: 2, weekly: 3 }, now + 2 * hour).fiveHour.remaining, 1)
assert.equal(evaluateWorkQuota([], { fiveHour: 20, weekly: 100 }, now).weekly.remaining, 100)
assert.equal(evaluateWorkQuota([], { fiveHour: null, weekly: null }, now).weekly.remaining, null)

const root = "app/api/stream/route-impl.ts"
const stream = fs.readFileSync(root, "utf8")
const chat = fs.readFileSync("app/api/ai/chat/route.ts", "utf8")
const button = fs.readFileSync("components/sovereign/WorkQuotaButton.tsx", "utf8")
const topbar = fs.readFileSync("components/sovereign/TitanTopBar.tsx", "utf8")
const quota = fs.readFileSync("lib/server/work-quota.ts", "utf8")
for (const file of [stream, chat]) {
  assert.match(file, /reserveWorkQuota/)
  assert.match(file, /WORK_QUOTA_EXHAUSTED|quotaAdmission/)
}
assert.match(stream, /refundWorkQuota/)
assert.match(topbar, /<WorkQuotaButton/)
assert.match(button, /\/api\/work\/limits/)
assert.match(quota, /IfMatch/)
assert.match(quota, /IfNoneMatch/)
assert.match(quota, /authenticated/)
console.log("PASS Malik Work quotas: rolling windows, tier limits, server admission, conditional storage and UI wiring")

// A stalled storage operation must not leave the composer spinning forever.
// The fixture signals deadlines immediately; no cloud account or network used.
const { workTestLoader } = await import("./work-test-loader.mjs")
class ReadCommand {}
class WriteCommand {}
let handle
class FixtureS3 { send(command, options) { return handle(command, options) } }
const load = workTestLoader({ "@aws-sdk/client-s3": {
  S3Client: FixtureS3, GetObjectCommand: ReadCommand, PutObjectCommand: WriteCommand,
} })
const { getWorkQuota, reserveWorkQuota, refundWorkQuota } = load("lib/server/work-quota.ts")
const account = { authenticated: true, userId: "work-fixture@example.invalid", plan: "pro" }
const savedEvents = [{ id: "reservation", at: Date.now() }]
const state = () => ({ ETag: '"fixture"', Body: { transformToString: async () => JSON.stringify({ version: 1, events: savedEvents }) } })
const saveEnv = { ...process.env }
const originalTimeout = AbortSignal.timeout
const delays = []
let deadline
try {
  Object.assign(process.env, { WORK_QUOTA_BUCKET: "fixture", PRIVATE_STATE_ACCESS_KEY_ID: "fixture", PRIVATE_STATE_SECRET_ACCESS_KEY: "fixture" })
  AbortSignal.timeout = (ms) => {
    delays.push(ms)
    deadline = new AbortController()
    return deadline.signal
  }
  let observed
  const pendingForever = () => new Promise(() => {})
  handle = (_command, options) => { observed = options?.abortSignal; return pendingForever() }
  const rejectedRead = assert.rejects(getWorkQuota(account), { code: "WORK_QUOTA_STORAGE_UNAVAILABLE" })
  assert.ok(observed instanceof AbortSignal, "storage reads receive the shared deadline")
  deadline.abort()
  await rejectedRead

  let destroyed = false
  handle = async () => ({ Body: { transformToString: () => { queueMicrotask(() => deadline.abort()); return pendingForever() },
    destroy() { destroyed = true } } })
  await assert.rejects(getWorkQuota(account), { code: "WORK_QUOTA_STORAGE_UNAVAILABLE" })
  assert.equal(destroyed, true, "response body stream is released on expiry")

  let attempts = 0
  handle = async (command, options) => {
    if (command instanceof ReadCommand) return state()
    attempts++
    assert.equal(options?.abortSignal, deadline.signal)
    queueMicrotask(() => deadline.abort())
    return pendingForever()
  }
  await assert.rejects(reserveWorkQuota(account), { code: "WORK_QUOTA_STORAGE_UNAVAILABLE" })
  assert.equal(attempts, 1, "a timed-out write must not replay a possibly committed reservation")
  await assert.rejects(refundWorkQuota(account.userId, { id: "reservation" }), { code: "WORK_QUOTA_STORAGE_UNAVAILABLE" })
  assert.equal(attempts, 2)
  assert.equal(delays.length, 4)
  assert.ok(delays.every(delay => delay > 0 && delay <= 10_000))
  handle = async () => state()
  assert.equal((await getWorkQuota(account)).fiveHour.used, 1, "later healthy reads remain usable")
} finally {
  AbortSignal.timeout = originalTimeout
  for (const key of ["WORK_QUOTA_BUCKET", "PRIVATE_STATE_ACCESS_KEY_ID", "PRIVATE_STATE_SECRET_ACCESS_KEY"]) {
    if (saveEnv[key] === undefined) delete process.env[key]
    else process.env[key] = saveEnv[key]
  }
}
console.log("PASS bounded Work quota reads, response bodies, reservations and refunds")
