import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import test from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader()
const { classifyFreshness } = load("lib/ai/freshness-intent.ts")
const { firecrawlConfigured, searchFirecrawl, readFirecrawlPage } = load("lib/live-intelligence/firecrawl.ts")
const { providerUsage } = load("lib/live-intelligence/provider-runtime.ts")
const { registeredSearchProviders, searchProviderDiagnostics } = load("lib/live-intelligence/providers.ts")
const { publicIp } = load("lib/malik-research/public-page-fetch.ts")

const secret = "fixture-firecrawl-credential"
const signal = new AbortController().signal
const intent = classifyFreshness("Latest energy news")
const input = { url: "https://example.com/article", title: "Energy news", domain: "example.com" }

test("requiring a provider in the live probe fails when it cannot be checked", () => {
  const env = { ...process.env, FIRECRAWL_API_KEY: "", MALIK_SEARCH_FREE_PROVIDERS: "" }
  for (const [provider, outcome, key] of [
    ["firecrawl", "not-configured", ""],
    ["firecrawl", "free-usage-not-approved", secret],
    ["unknown-release-provider", "unknown-provider", ""],
  ]) {
    const probe = spawnSync(process.execPath, ["scripts/probe-omniscience.mjs", provider], {
      env: { ...env, FIRECRAWL_API_KEY: key }, encoding: "utf8",
    })
    assert.equal(probe.status, 1, probe.stderr)
    assert.deepEqual(JSON.parse(probe.stdout), { provider, outcome })
  }
})

test("Firecrawl search and scrape use the official contract and share a bounded allowance", async t => {
  const previous = { key: process.env.FIRECRAWL_API_KEY, approved: process.env.MALIK_SEARCH_FREE_PROVIDERS, cap: process.env.MALIK_SEARCH_DAILY_FIRECRAWL }
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
    for (const [key, value] of Object.entries({ FIRECRAWL_API_KEY: previous.key, MALIK_SEARCH_FREE_PROVIDERS: previous.approved, MALIK_SEARCH_DAILY_FIRECRAWL: previous.cap })) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  process.env.FIRECRAWL_API_KEY = secret
  delete process.env.MALIK_SEARCH_FREE_PROVIDERS
  assert.equal(firecrawlConfigured(), true)
  assert.equal(registeredSearchProviders(intent).some(provider => provider.name === "firecrawl"), false)
  assert.equal(await readFirecrawlPage(input, input.url, signal), null)
  process.env.MALIK_SEARCH_FREE_PROVIDERS = "firecrawl"
  process.env.MALIK_SEARCH_DAILY_FIRECRAWL = "1"
  const requests = []
  globalThis.fetch = async (href, options) => {
    const url = new URL(href)
    const body = JSON.parse(options.body)
    requests.push([url.pathname, body])
    assert.equal(url.origin, "https://api.firecrawl.dev")
    assert.equal(options.redirect, "error")
    assert.equal(options.headers.Authorization, "Bearer " + secret)
    assert.equal(options.signal.aborted, false)
    if (url.pathname.endsWith("/search")) {
      return Response.json({ success: true, data: { web: [
        { url: input.url, title: input.title, description: "Public source lead" },
        { url: "https://example.com/?token=private", title: "Private URL" },
      ] } })
    }
    return Response.json({ success: true, data: {
      markdown: "Evidence from the opened original article. ".repeat(12),
      metadata: { title: input.title, sourceURL: input.url, "article:published_time": "2026-10-10T10:00:00Z", "article:modified_time": "2026-10-11T10:00:00Z" },
    } })
  }
  const search = registeredSearchProviders(intent).find(provider => provider.name === "firecrawl")
  assert.ok(search)
  assert.equal(search.run, searchFirecrawl)
  const result = await search.run("Energy news", 20, signal, intent)
  assert.equal(result.length, 1)
  assert.equal(result[0].readAt, undefined)
  assert.equal(requests[0][0], "/v2/search")
  assert.equal(requests[0][1].limit, 5)
  assert.equal(requests[0][1].scrapeOptions, undefined)
  const page = await readFirecrawlPage(input, input.url, signal)
  assert.equal(page.reader, "firecrawl")
  assert.equal(page.publishedAt, "2026-10-10T10:00:00.000Z")
  assert.equal(page.updatedAt, "2026-10-11T10:00:00.000Z")
  assert.deepEqual(requests[1][1].formats, ["markdown"])
  assert.equal(requests[1][1].maxAge, 0)
  assert.equal(requests[1][1].proxy, "basic")
  assert.equal(await readFirecrawlPage(input, input.url, signal), null)
  assert.equal(requests.length, 2)
  assert.equal(providerUsage("firecrawl").matches, 1)
  assert.doesNotMatch(JSON.stringify(searchProviderDiagnostics()), new RegExp(secret))
})

for (const address of ["127.0.0.1", "0.0.0.0", "100.100.100.200", "169.254.169.254", "192.168.1.1", "172.16.0.1", "::1", "::ffff:127.0.0.1", "fc00::1", "fe80::1"]) {
  test(`direct reader excludes private address ${address}`, () => assert.equal(publicIp(address), false))
}
