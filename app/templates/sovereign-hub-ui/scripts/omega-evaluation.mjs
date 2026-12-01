/** Pure release-suite accounting. Offline test success is not model intelligence. */
export function releaseSuiteNames(scripts) {
  const raw = scripts?.["test:release-core"]
  if (typeof raw !== "string" || !raw.trim()) throw new Error("MISSING_RELEASE_SUITE")
  const names = raw.split(" && ").map(command => {
    const match = /^npm run (test:[a-z0-9-]+)$/.exec(command)
    if (!match || match[1] === "test:release-core" || !Object.hasOwn(scripts, match[1]) || typeof scripts[match[1]] !== "string" || !scripts[match[1]].trim()) throw new Error("INVALID_RELEASE_SUITE")
    return match[1]
  })
  if (new Set(names).size !== names.length) throw new Error("DUPLICATE_RELEASE_SUITE")
  return names
}

export function outcomeOf(result) {
  if (!result || typeof result !== "object") return "not_run"
  if (result.error?.code === "ETIMEDOUT") return "timeout"
  if (result.error) return "error"
  if (result.signal) return "interrupted"
  if (result.status === 0) return "pass"
  if (Number.isInteger(result.status)) return "fail"
  return "error"
}

/** Only the expected, unique suite set can establish a green result. */
export function releaseReport(expected, results, commit = "") {
  if (!Array.isArray(expected) || !expected.length || new Set(expected).size !== expected.length) throw new Error("INVALID_EXPECTED_SUITES")
  const byName = new Map()
  for (const row of results) {
    if (!expected.includes(row.name) || byName.has(row.name)) throw new Error("UNEXPECTED_SUITE_RESULT")
    byName.set(row.name, row)
  }
  const suites = expected.map(name => {
    const row = byName.get(name)
    return { name, outcome: row ? outcomeOf(row.result) : "not_run",
      durationMs: Number.isFinite(row?.durationMs) && row.durationMs >= 0 ? Math.round(row.durationMs) : null,
      exitCode: Number.isInteger(row?.result?.status) ? row.result.status : null }
  })
  const passed = suites.filter(s => s.outcome === "pass").length
  return { version: 1, scope: "offline-release-regressions", commit: /^[a-f0-9]{40}$/i.test(commit) ? commit : null,
    verdict: passed === expected.length ? "pass" : "fail", total: expected.length, passed,
    failures: suites.filter(s => s.outcome !== "pass"), suites,
    limitations: ["Suite counts are not individual test counts.", "No live provider accuracy, latency, cost or deployment success is inferred."] }
}

export function benchmarkCorpus(staticPrompts, dynamicPrompts) {
  if (!Array.isArray(staticPrompts) || !Array.isArray(dynamicPrompts) || !staticPrompts.length || !dynamicPrompts.length) throw new Error("EMPTY_BENCHMARK_CORPUS")
  const rows = [...staticPrompts.map(prompt => ({ prompt, expected: false })), ...dynamicPrompts.map(prompt => ({ prompt, expected: true }))]
  const seen = new Set()
  for (const row of rows) {
    if (typeof row.prompt !== "string" || !row.prompt.trim()) throw new Error("INVALID_BENCHMARK_PROMPT")
    const key = row.prompt.trim().normalize("NFKC").toLowerCase()
    if (seen.has(key)) throw new Error("DUPLICATE_BENCHMARK_PROMPT")
    seen.add(key)
  }
  return rows
}
