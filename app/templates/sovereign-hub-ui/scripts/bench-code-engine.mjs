import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { performance } from "node:perf_hooks"
import { workTestLoader } from "./work-test-loader.mjs"

const baseline = process.argv[2]
if (!baseline || !/^[a-f0-9]{7,40}$/iu.test(baseline)) throw new Error("Pass the local git commit hash of the baseline")
const enginePath = "lib/server/malik-max-engine.ts"
const boundary = { "@/lib/server/request-entitlement": { resolveRequestEntitlement: async () => ({ authenticated: true, userId: "benchmark", plan: "free" }) } }
const loadBaseline = workTestLoader(boundary, {
  [resolve(enginePath)]: execFileSync("git", ["show", `${baseline}:./${enginePath}`], { encoding: "utf8" }),
})
const loadCurrent = workTestLoader(boundary)
const old = loadBaseline(enginePath).runMalikMax
const current = loadCurrent(enginePath).runMalikMax
const reviewCodeAnswer = loadCurrent("lib/server/code-engine/review.ts").reviewCodeAnswer
const scope = "Local deterministic provider fixture, no external models or network"
const source = "def modpow(x, e, n):\n    return pow(x, e, n)\n\nassert modpow(42, 65537, 3233) == 2557"
const parts = ["```py\n", source, "\n```"]
const expected = parts.join("")
const lane = { id: "benchmark", provider: "fixture", providerModel: "local", protocol: "openai", label: "fixture",
  key: "fixture", keyIndex: 0, power: 90, vision: false,
  def: { id: "fixture", label: "fixture", provider: "openai", providerModel: "local", tier: "free", capabilities: ["text"] },
  direct: { url: "https://fixture.invalid/max", outputCap: 8000 } }
const encoder = new TextEncoder()
const fixture = async () => {
  let next = 0
  const body = new ReadableStream({
    async pull(controller) {
      const index = next++
      const delayMs = [2, 7, 2, 1][index]
      await new Promise(resolve => setTimeout(resolve, delayMs))
      const terminal = index === parts.length
      controller.enqueue(encoder.encode("data: " + JSON.stringify({
        choices: [{ index: 0, delta: { content: terminal ? "" : parts[index] }, finish_reason: terminal ? "stop" : null }],
      }) + "\n\n"))
      if (terminal) controller.close()
    },
  })
  return new Response(body, { headers: { "content-type": "text/event-stream" } })
}
const percentile = (values, p) => Math.round([...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1] * 100) / 100
const percentiles = values => Object.fromEntries([50, 95, 99].map(p => ["p" + p, percentile(values, p / 100)]))
const variants = [{ run: old, current: false }, { run: current, current: true }]
const result = variants.map(() => ({ first: [], total: [], rss: [], cpuUser: [], cpuSystem: [] }))
const log = console.info
console.info = () => {}
try {
  for (let turn = -8; turn < 100; turn++) {
    for (const i of turn % 2 === 0 ? [0, 1] : [1, 0]) {
      const { run, current: updated } = variants[i]
      const start = performance.now()
      const cpuAtStart = process.cpuUsage()
      let first = 0
      const prompt = "Write a Python program to compute modular exponentiation with integers. Return one code block."
      const answer = await run({ prompt, systemPrompt: "Return runnable code", maxTokens: 3000, fastCode: updated,
        onToken: () => { first ||= performance.now() - start } }, { lanes: [lane], fetcher: fixture })
      assert.equal(answer.content, expected)
      assert.equal(answer.incomplete, undefined)
      if (updated) {
        const checked = await reviewCodeAnswer({ prompt, plan: { path: "fast", action: "generate", repair: false }, answer })
        assert.equal(checked.codeVerification.files[0].syntax.status, "pass")
      }
      if (turn >= 0) {
        const cpu = process.cpuUsage(cpuAtStart)
        result[i].first.push(first)
        result[i].total.push(performance.now() - start)
        result[i].rss.push(process.memoryUsage.rss() / 1024 / 1024)
        result[i].cpuUser.push(cpu.user / 1000)
        result[i].cpuSystem.push(cpu.system / 1000)
      }
    }
  }
} finally { console.info = log }
console.log(JSON.stringify({ scope, samplesPerVersion: 100, baseline, controlledProviderDelayMs: [2, 7, 2, 1],
  results: result.map(row => Object.fromEntries(Object.entries(row).map(([metric, values]) => [metric, percentiles(values)]))) }, null, 2))
