import assert from "node:assert/strict"
import test from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"

const url = "https://example.org/studies/volume-and-mass"
const heading = "<tr><th>Observation</th><th>Volume (L)</th><th>Mass (kg)</th></tr>"
const rows = "<tr><th>A-7</th><td>10</td><td>23</td></tr><tr><td>B-4</td><td>12</td><td>28.5</td></tr>"
const table = `<table><thead>${heading}</thead><tbody>${rows}</tbody></table>`
const html = body => `<!doctype html><html><head><title>Observed volume and mass</title></head><body><h1>Measured observation results</h1>${body}</body></html>`
const load = workTestLoader({
  "./public-page-fetch": {
    publicAddresses: async () => ["192.0.2.25"],
    fetchPublicPage: async () => new Response(html(table), { headers: { "content-type": "text/html; charset=UTF-8" } }),
  },
  "./free-web": {
    parallelSearchEnabled: () => false,
    readTavilyPage: async () => null,
    readParallelPage: async () => null,
  },
})
const { readScatterTable, scatterTableCitation } = load("lib/malik-research/scatter-table.ts")
const { fetchPageText } = load("lib/malik-research/fetch-page.ts")
const { parseVisualBlock } = load("lib/visual/schema.ts")
const { verifyLegacyVisualEvidence } = load("lib/visual/evidence.ts")
const request = { url, domain: "example.org", title: "Observed volume and mass", snippet: "Search snippet" }
const block = {
  version: 2, type: "chart", title: "Volume vs. mass", chart: "scatter", dataKind: "sourced",
  xLabel: "Volume (L)", yLabel: "Mass (kg)", unit: "kg", sources: [{ url, title: request.title }],
  scatter: [{ name: "Samples", points: [{ label: "A-7", x: 10, y: 23 }, { label: "B-4", x: 12, y: 28.5 }] }],
}
function verify(value, citations) {
  const result = parseVisualBlock(JSON.stringify(value))
  assert.equal(result.ok, true)
  return verifyLegacyVisualEvidence(result.block, citations)
}

test("real direct reader keeps bounded row evidence only for an explicit scatter path", async () => {
  // Only network and DNS are stubbed. HTML reader, projection, JSON round-trip,
  // chart parsing and the same verifier used by the chat renderer are real.
  const page = await fetchPageText(request, { timeoutMs: 1100, scatter: true })
  assert.deepEqual(page.scatterTable.rows, [["A-7", "10", "23"], ["B-4", "12", "28.5"]])
  assert.equal(verify(block, [{ url, title: page.title, snippet: page.text, readAt: page.readAt }]).ok, false)
  const projected = scatterTableCitation(page.scatterTable, page.text)
  const source = JSON.parse(JSON.stringify({ url, title: page.title, snippet: projected, readAt: page.readAt }))
  assert.match(source.snippet, /\| A-7 \| 10 \| 23 \|/u)
  assert.equal(verify(block, [source]).ok, true)
  assert.equal(verify(block, [{ ...source, readAt: undefined }]).ok, false)
  const swapped = { ...block, scatter: [{ name: "Samples", points: [
    { label: "A-7", x: 10, y: 28.5 }, { label: "B-4", x: 12, y: 23 },
  ] }] }
  assert.equal(verify(swapped, [source]).ok, false)
  const otherUnits = { ...block, xLabel: "Volume (mL)" }
  assert.equal(verify(otherUnits, [source]).ok, false)
  // The normal reader is unchanged and still applies its normal content floor.
  const ordinaryLoad = workTestLoader({
    "./public-page-fetch": {
      publicAddresses: async () => ["192.0.2.25"],
      fetchPublicPage: async () => new Response(html(`<p>${"Measurement equipment details. ".repeat(18)}</p>${table}`), { headers: { "content-type": "text/html" } }),
    },
  })
  const ordinary = await ordinaryLoad("lib/malik-research/fetch-page.ts").fetchPageText(request, { timeoutMs: 1100 })
  assert.equal(ordinary.scatterTable, undefined)
  assert.equal(ordinary.text.includes("| A-7"), false)
})

test("ambiguous, hidden, malformed, synthetic and oversized tables are not projected", async () => {
  const unsupported = [
    table + table,
    table.replace("<table>", "<table hidden>"),
    table.replace("<td>23", '<td style="display:none">23'),
    table.replace("<td>23", '<td rowspan="2">23'),
    table.replace("<td>23</td>", "<td>23"),
    table.replace("<td>23</td>", "<td><b>2</b><script>3</script></td>"),
    table.replace("<td>23</td>", "<td>2,3</td>"),
    table.replace("B-4", "A-7"),
    table.replace("<table>", "<table><caption>Illustrative data</caption>"),
    table.replace("Observation", "Month"),
    table.replace("Volume (L)", "Volume"),
    "<nav>" + table + "</nav>",
    " ".repeat(240_001) + table,
  ]
  for (const body of unsupported) assert.equal(await readScatterTable(html(body), "Measured volumes"), undefined, body.slice(0, 100))
  assert.equal(await readScatterTable(html(table), "Synthetic example"), undefined)
})
