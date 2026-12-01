import fs from "node:fs"
import { spawnSync } from "node:child_process"
import { performance } from "node:perf_hooks"
import { releaseSuiteNames, releaseReport } from "./omega-evaluation.mjs"

const scripts = JSON.parse(fs.readFileSync("package.json", "utf8")).scripts
const expected = releaseSuiteNames(scripts)
const results = []
for (const name of expected) {
  const started = performance.now()
  const result = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", name], {
    stdio: "inherit", timeout: 180_000, killSignal: "SIGKILL", shell: process.platform === "win32",
  })
  results.push({ name, result, durationMs: performance.now() - started })
}
const report = releaseReport(expected, results, process.env.GITHUB_SHA)
fs.mkdirSync(".omega-eval", { recursive: true })
fs.writeFileSync(".omega-eval/release-report.json", JSON.stringify(report, null, 2) + "\n")
console.log("RELEASE CORE SUMMARY: " + JSON.stringify({ total: report.total, passed: report.passed, failures: report.failures }))
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = ["## Offline release regressions", "", `**${report.passed}/${report.total} suites passed** · ${report.verdict.toUpperCase()}`, "",
    "| Suite | Outcome | Duration |", "|---|---|---:|",
    ...report.suites.map(row => `| ${row.name} | ${row.outcome} | ${row.durationMs ?? "—"} ms |`),
    "", ...report.limitations]
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n")
}
if (report.verdict !== "pass") process.exitCode = 1
