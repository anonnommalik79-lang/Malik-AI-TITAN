// One public probe per admitted provider. Run only with accounts verified to stop at free credits.
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader()
const { classifyFreshness } = load("lib/ai/freshness-intent.ts")
const { registeredSearchProviders, searchProviderDiagnostics } = load("lib/live-intelligence/providers.ts")
const { readFirecrawlPage } = load("lib/live-intelligence/firecrawl.ts")
const { reserveProviderCall } = load("lib/live-intelligence/provider-runtime.ts")

const query = "Python latest stable release"
const intent = classifyFreshness(query)
const providers = new Map(registeredSearchProviders({ ...intent, historical: true }).map(provider => [provider.name, provider]))
const only = new Set(process.argv.slice(2))
const diagnostics = searchProviderDiagnostics()
const names = new Set(diagnostics.map(({ name }) => name))
const unknown = [...only].filter(name => !names.has(name))
for (const provider of unknown) console.log(JSON.stringify({ provider, outcome: "unknown-provider" }))
if (unknown.length) process.exit(1)

let errors = 0
for (const diagnostic of diagnostics) {
  if (only.size && !only.has(diagnostic.name)) continue
  const provider = providers.get(diagnostic.name)
  const outcome = !diagnostic.configured ? "not-configured" : !diagnostic.freeApproved ? "free-usage-not-approved"
    : !provider ? "not-admitted" : !reserveProviderCall(diagnostic.name) ? "budget-unavailable" : undefined
  if (outcome) {
    if (only.has(diagnostic.name)) errors++
    console.log(JSON.stringify({ provider: diagnostic.name, outcome }))
    continue
  }
  const start = Date.now()
  try {
    const sources = await provider.run(query, 3, AbortSignal.timeout(8_000), intent)
    if (!sources.length) errors++
    console.log(JSON.stringify({ provider: diagnostic.name, outcome: sources.length ? "results" : "empty", count: sources.length, ms: Date.now() - start }))
  } catch (error) {
    errors++
    console.log(JSON.stringify({ provider: diagnostic.name, outcome: "failed", status: error?.status, reason: error?.code || error?.name, ms: Date.now() - start }))
  }
}
if ((!only.size || only.has("firecrawl")) && providers.has("firecrawl")) {
  const url = "https://www.python.org/downloads/"
  const page = await readFirecrawlPage({ url, domain: "python.org", title: "Python downloads" }, url, AbortSignal.timeout(8_000))
  if (!page) errors++
  console.log(JSON.stringify({ provider: "firecrawl-reader", outcome: page ? "read" : "failed", count: page?.text.length || 0 }))
}
if (errors) process.exitCode = 1
