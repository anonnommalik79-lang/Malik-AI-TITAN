import test from "node:test"
import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"

for (const failure of [{ code: "53000" }, { status: 402 }]) {
  test("Motion keeps local admission on persistence failure " + JSON.stringify(failure), async () => {
    let localCount = 0
    let localFrequencyAllowed = true
    const persistenceError = Object.assign(new Error("fixture storage outage"), failure)
    const load = workTestLoader({
      "@/lib/server/usage-persistence": {
        getPersistedUsage: async () => { throw persistenceError },
        getLocalChatUsage: () => localCount,
        incrementPersistedUsage: async () => { throw persistenceError },
      },
      "@/lib/server/request-frequency": {
        takeSharedRequestFrequency: async (_kind, _account, _limit, fallback) => fallback && localFrequencyAllowed,
      },
    })
    const { checkUsageLimit } = load("lib/limits/rate-limit.ts")
    const request = { userId: "motion-qa@example.invalid", plan: "free", task: "chat", allowLocalChatLimit: true }
    assert.equal((await checkUsageLimit(request)).ok, true)
    localCount = Number.MAX_SAFE_INTEGER
    assert.equal((await checkUsageLimit(request)).code, "DAILY_LIMIT_REACHED")
    localCount = 0
    localFrequencyAllowed = false
    assert.equal((await checkUsageLimit(request)).code, "RATE_LIMIT_REACHED")
    await assert.rejects(checkUsageLimit({ ...request, allowLocalChatLimit: false }), persistenceError)
  })
}
