import assert from "node:assert/strict"
import fs from "node:fs"

function read(path) {
  return fs.readFileSync(path, "utf8")
}

const orchestrator = read("lib/server/malik-coder-orchestrator.ts")
const router = read("lib/server/malik-model-router.ts")
const stream = read("app/api/stream/route-impl.ts")
const quota = read("lib/server/daily-text-token-quota.ts")
const envExample = read(".env.example")
const render = read("../../../render.yaml")
const agent = read("lib/server/malik-agent-runtime.ts")
const godRouter = read("lib/malik-god-router.ts")
const jsonChatRoute = read("app/api/ai/chat/route.ts")

console.log("\nlong-code runtime invariants")

assert.match(quota, /FREE_DAILY_TEXT_TOKEN_LIMIT \|\| 10_000/)
assert.match(orchestrator, /normalizedBudget\(input\.maxTokens, code \? 10_000 : 4_000\)/)
assert.match(orchestrator, /USER REQUEST:\\n\$\{prompt\}/)
assert.ok(!orchestrator.includes("clip(prompt, 9000)"), "accepted coding prompts must not be silently cut to 9K chars")
assert.match(orchestrator, /remainingBudget = Math\.max\(0, totalBudget - estimateVisibleTokens\(result\)\)/)
assert.match(orchestrator, /complex && totalBudget >= 2_000/, "small subagent budgets must not be wasted on a planner")

assert.match(router, /const CODE_PROVIDER_TIMEOUT_MS = 360_000/)
assert.match(router, /GROQ_TPM_BUDGET/)
assert.match(router, /estimateProviderInputTokens\(messages\)/)
assert.match(router, /runHiddenGeminiMultimodal/, "router hardening must preserve hidden multimodal support")
assert.ok(!router.includes("Math.min(requested, 650)"), "Qwen must not be hard-capped to 650 output tokens")
assert.ok(!router.includes("Math.min(requested, 1_600)"), "AIHubMix must not be hard-capped to 1600 output tokens")
assert.ok(!router.includes("Math.min(requested, 2_000)"), "large-code routes must not be hard-capped to 2000 output tokens")
assert.match(router, /Math\.min\(configured, commonTokens\)/, "Nemotron must respect caller quota rather than force its configured maximum")

assert.match(stream, /getDailyTextTokenQuota/)
assert.match(stream, /multimodal-router/, "long-code fixes must preserve unified attachment routing")
assert.match(stream, /prepareMalikAgentRuntime\(executionBody,\s*signal\)/, "agent runtime must receive attachment-enriched context")
assert.match(stream, /maxTokens: maxOutputTokens/)
// The call may pass more arguments after the token budget (e.g. the entitlement).
assert.match(stream, /runSelectedAnswer\(routedBody, selection, undefined, maxOutputTokens[,)]/)
assert.match(stream, /setInterval\(\(\) => \{/)
assert.match(agent, /function preservePrompt/)
assert.match(agent, /const prompt = preservePrompt\(body\?\.originalQuestion \|\| originalPrompt\(body\)\)/)
assert.ok(!agent.includes("clean(body?.originalQuestion || originalPrompt(body), 18000)"), "agent runtime must preserve multiline code prompts")
assert.match(godRouter, /callProviderChain\(providerPrompt, usedEvidence, sources, maxTokens, Boolean\(connected\.context\)\)/)
assert.match(godRouter, /connectedEvidence = false/, "provider fallback must preserve connected-evidence isolation")
assert.match(godRouter, /cacheFitsBudget/)
assert.match(jsonChatRoute, /getDailyTextTokenQuota/)
assert.match(jsonChatRoute, /quotaBoundBody/)

for (const [name, value] of [
  ["FREE_DAILY_TEXT_TOKEN_LIMIT", "10000"],
  ["MAX_OUTPUT_TOKENS", "4000"],
  ["MAX_CODE_OUTPUT_TOKENS", "10000"],
  ["MALIK_MODEL_PROVIDER_TIMEOUT_MS", "360000"],
  ["GROQ_TPM_BUDGET", "8000"],
]) {
  assert.match(envExample, new RegExp(`^${name}=${value}$`, "m"), `${name} missing from .env.example`)
}

for (const [name, value] of [
  ["FREE_DAILY_TEXT_TOKEN_LIMIT", "10000"],
  ["MAX_OUTPUT_TOKENS", "4000"],
  ["MAX_CODE_OUTPUT_TOKENS", "10000"],
  ["MALIK_MODEL_PROVIDER_TIMEOUT_MS", "360000"],
  ["GROQ_TPM_BUDGET", "8000"],
]) {
  const block = new RegExp(`- key: ${name}\\s+value: ["']?${value}["']?`)
  assert.match(render, block, `${name} production value is stale in render.yaml`)
}

console.log("all long-code runtime checks passed")
