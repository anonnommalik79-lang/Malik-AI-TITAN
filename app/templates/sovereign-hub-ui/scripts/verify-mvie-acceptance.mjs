// Executable evidence for MVIE §18. Only named, observed Node test results
// count here; browser runs and live provider acceptance are separate gates.
import { run } from "node:test"
import { writeFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const dir = dirname(fileURLToPath(import.meta.url))
const report = process.argv.length === 2 ? undefined
  : process.argv.length === 4 && process.argv[2] === "--report" && process.argv[3]
    ? resolve(process.argv[3]) : null
if (report === null) throw new Error("Usage: node scripts/verify-mvie-acceptance.mjs [--report path.json]")

// Primary scope indexes the fixture group, not a certification that every case
// in the group is an end-to-end acceptance test of that capability.
const groups = {
  "generative-ui": "composition",
  "olympus-baseline": "composition",
  "mvie-chart-evidence": "analytics",
  "mvie-legacy-evidence": "analytics",
  "mvie-routing": "routing and languages",
  "mvie-function-visual": "math",
  "mvie-identity": "composition",
  "mvie-control-scope": "composition",
  "mvie-pendulum": "science and education",
  "coordinate-map": "math and geography",
  "mvie-coordinate-map-integration": "math and geography",
  "mvie-scatter-admission": "analytics",
  "mvie-series-visibility": "analytics",
  "mvie-web-scatter": "source evidence",
  "malik-flash-google-search": "Flash and web recovery",
  "malik-flash-history": "Flash and persistence",
  "malik-flash-image": "Flash and attached images",
  "universal-intent": "conversation continuity",
  "rsa-continuation": "MAX and code streaming",
  "domain-execution": "MAX and tool recovery",
  "security-hardening-runtime": "defensive security",
}
const suites = new Map(Object.entries(groups).map(([name, group]) => [
  `verify-${name}.mjs`, { group, cases: [] },
]))
const identities = new Set()
const infrastructureErrors = []

for await (const event of run({ files: [...suites.keys()].map(file => join(dir, file)), concurrency: 2 })) {
  if (event.type !== "test:pass" && event.type !== "test:fail") continue
  const data = event.data
  const file = data.file ? basename(data.file) : ""
  const suite = suites.get(file)
  // Node also emits wrapper results for file-level crashes. Never count
  // those, or aggregate suite nodes, as individual passing scenarios.
  if (!suite || data.name === data.file || data.name === file || data.details?.type === "suite") {
    if (event.type === "test:fail") {
      infrastructureErrors.push({ file, name: data.name, message: data.details?.error?.message })
    }
    continue
  }
  const identity = JSON.stringify([file, data.name])
  if (identities.has(identity)) {
    infrastructureErrors.push({ file, name: data.name, message: "Duplicate case name; give independently counted cases distinct names." })
    continue
  }
  identities.add(identity)
  const status = data.skip || data.todo ? "not-run" : event.type === "test:pass" ? "pass" : "fail"
  suite.cases.push({ name: data.name, status, ...(status === "fail" ? { message: data.details?.error?.message } : {}) })
}

const totals = { passed: 0, failed: 0, notRun: 0 }
for (const [file, { group, cases }] of suites) {
  const passed = cases.filter(c => c.status === "pass").length
  const failed = cases.filter(c => c.status === "fail").length
  const notRun = cases.length - passed - failed
  totals.passed += passed
  totals.failed += failed
  totals.notRun += notRun
  if (!cases.length) infrastructureErrors.push({ file, message: "No individual results observed." })
  console.log(`${group}: ${file} (${passed} passed, ${failed} failed, ${notRun} not run)`)
  for (const c of cases.filter(c => c.status === "fail")) console.error(`  FAIL ${c.name}: ${c.message}`)
}
for (const problem of infrastructureErrors) console.error(`${problem.file || "Runner"}: ${problem.message}`)
const browser = "not-run-by-this-command"
const live = "not-run-by-this-command"
const result = { version: 1, scope: "offline-fixtures", totals, browser, live, suites: Object.fromEntries(suites), infrastructureErrors }
if (report) writeFileSync(report, JSON.stringify(result, null, 2) + "\n")
console.log(`Offline fixture results: ${totals.passed} passed, ${totals.failed} failed, ${totals.notRun} not run. Browser and live gates not run.`)
if (infrastructureErrors.length || totals.failed || totals.notRun || totals.passed < 200) process.exitCode = 1
