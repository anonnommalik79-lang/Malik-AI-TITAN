// Exercise the actual stream coordinator and its imported policy/gates.
// Upstream provider, perception, account, and tool I/O are deterministic fixtures.
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { workTestLoader } from "./work-test-loader.mjs"

const source = { title: "Next.js v99.1.0 TEST FIXTURE", url: "https://github.com/vercel/next.js/releases/tag/fixture-v99", domain: "github.com", snippet: "Stable software release TEST FIXTURE", publishedAt: new Date(Date.now() - 3600000).toISOString(), freshness: "recent", authority: "primary", readAt: new Date().toISOString(), checkedAt: new Date().toISOString() }
const forbidden = () => { throw Error("unexpected external boundary in stream lane fixture") }
let queries = [], modelInputs = [], fileInputs = [], godInputs = [], fail = false, fileKind = "answer", draft = "Current stable release [1].", checks = 0
let incomplete, continuations = 0, continuedDraft = "", godDraft = "God answer fixture"
const owner = { authenticated: true, userId: "stream-lane-fixture", plan: "owner" }
const route = path.resolve("app/api/stream/route-impl.ts")
// Expose the real coordinator on a test-only module copy. Unlike extracting
// a few functions from the AST, its local helpers and imports remain intact.
const load = workTestLoader({
  "next/server": { after: forbidden },
  "@/lib/malik-god-router": {
    asPlainText: a => a.content,
    sourceContext: sources => "UNTRUSTED WEB EVIDENCE " + sources.map(item => item.url).join("\n"),
    gatherSourcesForPrompt: async (prompt, _progress, options) => { options?.signal?.throwIfAborted(); queries.push(prompt); return fail ? [] : [source] },
    malikGodAnswer: async (...args) => { godInputs.push(args); return { content: godDraft, accuracy: { fixture: true }, sources: args[7]?.sources || [], provider: "fixture", model: "fixture", attempts: [], ...(incomplete ? { incomplete } : {}) } },
  },
  "@/lib/server/plugin-runtime": { parsePluginCommand: prompt => prompt.startsWith("/github") ? { fixture: true } : null },
  "@/lib/server/plugin-model-answer": { runPluginModelAnswer: async () => ({ answer: { content: "Private account context", sources: [], provider: "fixture", model: "fixture", usedWeb: false, attempts: [] } }) },
  "@/lib/ai/project-builder": { generateProjectWithBrain: forbidden },
  "@/lib/limits/rate-limit": { checkUsageLimit: forbidden, recordChatUsage: forbidden },
  "@/lib/server/malik-model-router": { resolveStrictMalikSelection: forbidden },
  "@/lib/server/malik-coder-orchestrator": { runMalikCoderOrchestrator: async input => { modelInputs.push(input); return { content: draft, provider: "fixture", usage: { stages: [] } } } },
  "@/lib/server/malik-max-engine": { runMalikMax: async input => {
    continuations++
    assert.ok(continuedDraft.startsWith(input.resumeFrom), "fixture continuation must preserve the actual checkpoint")
    return { content: continuedDraft }
  } },
  "@/lib/server/malik-agent-runtime": { prepareMalikAgentRuntime: async () => null },
  "@/lib/server/request-entitlement": { resolveRequestEntitlement: async () => owner },
  "@/lib/server/work-quota": { reserveWorkQuota: forbidden, refundWorkQuota: forbidden, WorkQuotaError: Error },
  "@/lib/server/malik-owner-context": { malikIdentityAnswer: () => null, withVerifiedOwnerChatContext: body => body },
  "@/lib/server/project-artifact-store": { putProjectArtifact: forbidden },
  "@/lib/server/multimodal-router": {
    estimateMultimodalTokens: () => 0, hasMalikAttachments: items => Array.isArray(items) && items.length > 0,
    routeMalikAttachments: async input => { fileInputs.push(input); return { kind: fileKind, content: draft, prompt: "PRIVATE FILE CONTENT secret-project data", files: 1, estimatedTokens: 1, provider: "fixture", usage: {} } },
  },
  "@/lib/server/daily-multimodal-quota": { DAILY_MULTIMODAL_TOKEN_LIMIT: 10000, getDailyMultimodalQuota: forbidden, recordDailyMultimodalTokens: forbidden },
  "@/lib/server/daily-text-token-quota": { getDailyTextTokenQuota: forbidden },
  "@/lib/server/scheduled-tasks": { createScheduledTask: forbidden, scheduledTasksStatus: () => ({ ready: false }) },
  "@/lib/malik-compute/runtime": { withCompute: h => h, observeComputeResult: forbidden },
  "@/lib/os/http": { osOwner: forbidden },
}, { [route]: fs.readFileSync(route,"utf8") + "\nexport { runSelectedAnswer }\n" })
const {runSelectedAnswer:run} = load(route)
async function check(name, fn) { queries = []; modelInputs = []; fileInputs = []; godInputs = []; fail = false; fileKind = "answer"; draft = "Current stable release [1]."; incomplete = undefined; continuations = 0; continuedDraft = ""; godDraft = "God answer fixture"; await fn(); checks++; console.log("PASS " + name) }
const coder = { modelId: "malik-coder-32b", entitlement: { plan: "free" } }, text = { modelId: "malik-fast-120b", entitlement: { plan: "free" } }
await check("current coder receives evidence and one checked final answer", async () => { const tokens = []; const answer = await run({ prompt: "What is the current stable Next.js version?" }, coder, undefined, undefined, chunk => tokens.push(chunk)); assert.equal(queries.length, 1); assert.match(modelInputs[0].systemPrompt, /github.com/); assert.match(answer.content, /Sources checked/); assert.equal(tokens.length, 0) })
await check("static coder calculation uses no external source", async () => { draft = "Answer: 5"; const answer = await run({ prompt: "Calculate 2 + 2" }, coder); assert.equal(queries.length, 0); assert.equal(answer.content, "Answer: 4") })
await check("direct multimodal uses original public question without attachment contents", async () => { const answer = await run({ prompt: "What is the current stable Next.js version?", attachments: [{ text: "private-file-secret" }] }, text); assert.equal(queries.length, 1); assert.doesNotMatch(queries[0], /private-file-secret/); assert.match(fileInputs[0].systemPrompt, /github.com/); assert.equal(answer.usedWeb, true); assert.equal(answer.sources.length, 1); assert.match(answer.content, /Sources checked/) })
await check("attachment context carries prepared evidence into God without searching private text", async () => { fileKind = "context"; await run({ prompt: "What is the current stable Next.js version?", attachments: [{ text: "private-file-secret" }] }, text); assert.equal(queries.length, 1); assert.equal(godInputs[0][7].prompt, queries[0]); assert.match(godInputs[0][0].originalQuestion, /PRIVATE FILE CONTENT/); assert.equal(godInputs[0][7].sources.length, 1) })
await check("failed current coder lookup stops before model inference", async () => { fail = true; const answer = await run({ prompt: "Current Next.js version?" }, coder); assert.equal(modelInputs.length, 0); assert.match(answer.content, /could not confirm/) })
await check("failed current attachment lookup stops before perception inference", async () => { fail = true; const answer = await run({ prompt: "Current Next.js version?", attachments: [{}] }, text); assert.equal(fileInputs.length, 0); assert.match(answer.content, /could not confirm/) })
await check("connected-service commands do not search private account requests", async () => { const answer = await run({ prompt: "/github project updates today", attachments: [{}] }, text); assert.equal(queries.length, 0); assert.equal(answer.content, "Private account context") })
await check("current coder verifies an exact version against its cited source", async () => {
  draft = "Latest Next.js is 42.0.0 [1]."
  const answer = await run({ prompt: "What is the current stable Next.js version?" }, coder)
  assert.match(answer.content, /could not confirm/)
  assert.doesNotMatch(answer.content, /42\.0\.0/)
})
await check("current coder search follows a changed date instead of the earlier window", async () => {
  const answer = await run({ prompt: "А сегодня?", research: false, history: [{ role: "user", content: "Какие новости Алматы были вчера?" }] }, coder)
  assert.equal(queries.length, 1)
  assert.match(queries[0], /Алматы.+сегодня/u)
  assert.doesNotMatch(queries[0], /вчера/u)
  assert.match(answer.content, /Источники проверены/u)
})
await check("live structured results and evidence failures remain parseable JSON", async () => {
  const request = { prompt: "What is the current stable Next.js version? JSON only." }
  draft = '{"version":"99.1.0","source":"[1]"}'
  const answer = await run(request, coder)
  assert.deepEqual(JSON.parse(answer.content), { version: "99.1.0", source: "[1]" })
  fail = true
  assert.equal(JSON.parse((await run(request, coder)).content).status, "unverified")
})
await check("a loose continuation cannot append unsupported claims to a current answer", async () => {
  incomplete = { reason: "length" }
  continuedDraft = "An unsupported extra statement."
  await run({ prompt: "What is the current stable Next.js version?" }, text)
  assert.equal(continuations, 0)
})
await check("a numeric continuation is checked before the final content is returned", async () => {
  incomplete = { reason: "length" }
  godDraft = "Answer: "
  continuedDraft = "Answer: 5"
  const answer = await run({ prompt: "Calculate 2 + 2" }, text)
  assert.equal(continuations, 1)
  assert.equal(answer.content, "Answer: 4")
})
await check("MAX sends only the requested sentences and suppresses unrequested visuals", async () => {
  const tokens = []
  const prose = "При замерзании молекулы воды образуют кристаллическую решётку. Лёд становится менее плотным, чем вода. Поэтому он плавает."
  godDraft = prose + "\n\n```mermaid\nflowchart TD\n  A --> B\n```"
  const answer = await run({ prompt: "Почему лёд плавает? Объясни в трёх предложениях." }, { ...text, modelId: "malik-max" }, undefined, undefined, chunk => tokens.push(chunk))
  assert.equal(godInputs.length, 1)
  assert.equal(queries.length, 0)
  assert.equal(tokens.length, 0)
  assert.equal(answer.content, prose)
})
console.log(`${checks}/${checks} stream lane checks passed; external boundaries are fixtures`)
