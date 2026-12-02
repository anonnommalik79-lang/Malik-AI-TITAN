import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { resolve } from "node:path"
import { test } from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"

const maxEnginePath = "lib/server/malik-max-engine.ts"
const load = workTestLoader({
  "@/lib/server/request-entitlement": { resolveRequestEntitlement: async () => ({ authenticated: true, userId: "fixture", plan: "owner" }) },
}, process.env.MALIK_TEST_BASELINE ? {
  [resolve(maxEnginePath)]: execFileSync("git", ["show", `${process.env.MALIK_TEST_BASELINE}:./${maxEnginePath}`], { encoding: "utf8" }),
} : {})
const { runMalikMax } = load(maxEnginePath)
const prompt = "Напиши полный код Python для RSA с p=1000000007, q=1000000009 и e=65537"
const prefix = "```python\np = 1000000007\nq = 1000000009\ne = 65537\nn = p * q\nd = pow(e, -1, (p - 1) * (q - "
const remainder = "1))\nmessage = 42\ncipher = pow(message, e, n)\nassert pow(cipher, d, n) == message\nprint(n, cipher)\n```"
const divergent = "```python\np = 61\nq = 53\ne = 17\nprint(pow(42, e, p * q))\n```"

function lane(id) {
  return { id, provider: "fixture", providerModel: id, protocol: "openai", label: id,
    key: "fixture", keyIndex: 0, power: 90, vision: false,
    def: { id, label: id, provider: "openai", providerModel: id, tier: "free", capabilities: ["text"] },
    direct: { url: "https://fixture.invalid/" + id, outputCap: 16000 } }
}
function stream(text, finish) {
  return new Response([text, ""].map((content, index) => "data: " + JSON.stringify({
    choices: [{ index: 0, delta: { content }, finish_reason: index ? finish : null }],
  }) + "\n\n").join(""), { headers: { "content-type": "text/event-stream" } })
}

test("MAX never appends a rewritten RSA program inside the first draft", async () => {
  let calls = 0
  let streamed = ""
  const result = await runMalikMax({ prompt, systemPrompt: "Answer in code", maxTokens: 8000, onToken: text => { streamed += text } }, {
    lanes: [lane("rsa-rewrite"), lane("rsa-recovery")],
    fetcher: async (_url, init) => {
      const count = calls++
      if (count === 0) return stream(prefix, "length")
      if (count === 1) return stream(divergent, "stop")
      const request = JSON.parse(init.body)
      const anchor = request.messages.at(-1).content.match(/CONTINUATION CHECKPOINT \(JSON string\): (.+)/)?.[1]
      assert.ok(anchor, "recovery must request the exact checkpoint")
      return stream(JSON.parse(anchor) + remainder, "stop")
    },
  })
  assert.equal(streamed, prefix + remainder)
  assert.equal(result.content, prefix + remainder)
  assert.equal(result.incomplete, undefined)
  assert.equal(calls, 3)
  // The encrypted value is independently computed with integer modular power.
  let n = 1000000007n * 1000000009n, base = 42n, power = 65537n, cipher = 1n
  while (power) {
    if (power % 2n) cipher = cipher * base % n
    base = base * base % n
    power >>= 1n
  }
  const code = result.content.split("\n").slice(1, -1).join("\n")
  const run = spawnSync("python3", ["-I", "-c", code], { encoding: "utf8", timeout: 3000 })
  assert.equal(run.status, 0, run.stderr)
  assert.equal(run.stdout.trim(), `${n} ${cipher}`)
})
