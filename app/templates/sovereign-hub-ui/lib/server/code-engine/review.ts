import "server-only"
import type { CodeTurnPlan } from "@/lib/ai/code-engine/plan"
import type { ExecutionReporter } from "@/lib/ai/chat-execution"
import type { AnswerIncomplete } from "@/lib/ai/answer-completion"
import { executeMalikCode, malikCodeExecutionStatus, type MalikExecutionResult } from "@/lib/server/code-execution-runtime"
import { extractCodeArtifacts } from "./artifacts"
import { codeLanguage, type CheckResult } from "./languages"

type Receipt = { path: string; language: string; sha256: string; syntax: CheckResult }
type RuntimeCheck = { status: "pass" | "fail" | "unavailable"; result?: MalikExecutionResult; reason?: string }
export type CodeVerification = {
  version: 1
  path: CodeTurnPlan["path"]
  files: Receipt[]
  limited: boolean
  runtime: RuntimeCheck | null
  repaired: boolean
  project?: { errors: number; warnings: number; findings: { path: string; line: number; code: string; severity: string }[] }
}

type Draft = { content: string; incomplete?: AnswerIncomplete; usage?: unknown }
type Options<T extends Draft> = {
  plan: CodeTurnPlan | null
  answer: T
  activity?: ExecutionReporter
  signal?: AbortSignal
  authenticated?: boolean
  stdin?: string
  repair?: (answer: T, diagnostics: readonly string[], signal: AbortSignal) => Promise<T>
}

async function inspect(content: string, plan: CodeTurnPlan, activity?: ExecutionReporter) {
  const { files, limited } = extractCodeArtifacts(content)
  if (!files.length) return { files, checks: [] as Receipt[], limited }
  const step = activity?.start("Проверяю синтаксис кода", "code", "malik.code.syntax", { files: files.length, path: plan.path })
  const checks: Receipt[] = []
  // Keep the main process bounded when a model returns many source files.
  for (const { source, path, language, sha256 } of files) {
    const check = codeLanguage(language)?.check
    let syntax: CheckResult = { status: "unavailable" }
    if (check) {
      try { syntax = await check(source, path) } catch { syntax = { status: "unavailable", message: "Parser unavailable" } }
    }
    checks.push({ path, language, sha256, syntax })
  }
  const failed = checks.filter(item => item.syntax.status === "fail").length
  activity?.finish(step, {
    checked: checks.filter(item => item.syntax.status !== "unavailable").length,
    failed, unavailable: checks.filter(item => item.syntax.status === "unavailable").length, limited,
    errors: syntaxErrors(checks).slice(0, 3),
  }, failed ? "failed" : "completed", failed ? "CODE_SYNTAX_INVALID" : undefined)
  return { files, checks, limited }
}

function syntaxErrors(checks: Receipt[]) {
  return checks.filter(item => item.syntax.status === "fail").map(item => `${item.path}: ${item.syntax.message}`).slice(0, 10)
}

let executionInFlight = 0

async function runCode(
  file: ReturnType<typeof extractCodeArtifacts>["files"][number],
  options: { activity?: ExecutionReporter; signal?: AbortSignal; authenticated?: boolean; stdin?: string },
): Promise<RuntimeCheck> {
  const language = codeLanguage(file.language)?.runtime
  if (!language) return { status: "unavailable", reason: "UNSUPPORTED_RUNTIME_LANGUAGE" }
  if (!options.authenticated) return { status: "unavailable", reason: "AUTH_REQUIRED" }
  const status = malikCodeExecutionStatus()
  if (!status.configured) return { status: "unavailable", reason: "RUNNER_NOT_CONFIGURED" }
  if (!status.languages.some(item => item === language)) return { status: "unavailable", reason: "UNSUPPORTED_RUNTIME_LANGUAGE" }
  if (executionInFlight >= 2) return { status: "unavailable", reason: "RUNNER_BUSY" }
  options.signal?.throwIfAborted()
  executionInFlight++
  const step = options.activity?.start("Выполняю программу в песочнице", "code", "malik.code.run", { language, sha256: file.sha256 })
  try {
    const result = await executeMalikCode({ language, code: file.source, stdin: options.stdin, signal: options.signal, timeoutMs: 12_000 })
    options.activity?.finish(step, { exitCode: result.exitCode, durationMs: result.durationMs, stdout: result.stdout.slice(0, 2000), stderr: result.stderr.slice(0, 1000) }, result.ok ? "completed" : "failed")
    return { status: result.ok ? "pass" : "fail", result: {
      ...result, stdout: result.stdout.slice(0, 4000), stderr: result.stderr.slice(0, 4000), artifacts: undefined,
    } }
  } catch (error) {
    options.signal?.throwIfAborted()
    options.activity?.finish(step, undefined, "failed", "CODE_RUNNER_UNAVAILABLE")
    return { status: "unavailable", reason: error instanceof Error && error.name === "TimeoutError" ? "RUNNER_TIMEOUT" : "RUNNER_UNAVAILABLE" }
  } finally {
    executionInFlight--
  }
}

const notes = {
  ru: {
    fail: "Проверка синтаксиса обнаружила ошибки.",
    projectFailed: "Статическая проверка нашла ошибки в проекте. Сборка не подтверждена.",
    runFailed: "Программа завершилась с ошибкой.",
    unavailable: "Выполнение в песочнице не состоялось.",
  },
  kk: {
    fail: "Синтаксисті тексеру қателерді анықтады.",
    projectFailed: "Статикалық тексеру жобада қателерді тапты. Жобаның жиналуы расталмады.",
    runFailed: "Бағдарлама қатемен аяқталды.",
    unavailable: "Бағдарлама оқшауланған ортада орындалмады.",
  },
  en: { fail: "Syntax checking found errors.", projectFailed: "Static project checks found errors. A successful build has not been verified.", runFailed: "The program exited with an error.", unavailable: "Sandbox execution did not run." },
}

function resultText(content: string, verification: CodeVerification, locale: keyof typeof notes) {
  const copy = notes[locale]
  const lines: string[] = []
  if (verification.files.some(file => file.syntax.status === "fail")) lines.push(copy.fail)
  if (verification.project?.errors) lines.push(copy.projectFailed)
  const run = verification.runtime
  if (run?.status === "unavailable") lines.push(copy.unavailable)
  if (run?.status === "fail") lines.push(copy.runFailed)
  // stdout/stderr live in the typed receipt. Rendering attacker-controlled
  // output as Markdown could turn it into additional source blocks or actions.
  return lines.length ? content + "\n\n" + lines.map(line => `_${line}_`).join("\n\n") : content
}

async function checkProject(files: ReturnType<typeof extractCodeArtifacts>["files"], activity?: ExecutionReporter) {
  const step = activity?.start("Проверяю импорты и зависимости проекта", "code", "malik.code.project", { files: files.length })
  try {
    const { analyzeProject } = await import("@/lib/work/code/diagnostics")
    const result = analyzeProject(files.map(file => ({ path: file.path, content: file.source })))
    const findings = result.diagnostics.filter(item => ["imports", "dependencies", "structure"].includes(item.source))
    const errors = findings.filter(item => item.severity === "error").length
    const warnings = findings.filter(item => item.severity === "warning").length
    const summary = { errors, warnings, findings: findings.slice(0, 20).map(item => ({ path: item.file, line: item.line, code: item.code, severity: item.severity })) }
    activity?.finish(step, { errors, warnings }, errors ? "failed" : "completed")
    return { summary, errors: findings.filter(item => item.severity === "error") }
  } catch {
    activity?.finish(step, undefined, "failed", "PROJECT_ANALYZER_UNAVAILABLE")
    return undefined
  }
}

export async function reviewCodeAnswer<T extends Draft>(input: Options<T> & { prompt: string }): Promise<T & { codeVerification?: CodeVerification }> {
  const { plan, answer, signal, activity } = input
  if (!plan || plan.action === "explain" || answer.incomplete) return answer
  signal?.throwIfAborted()
  let draft = answer
  let report = await inspect(draft.content, plan, activity)
  const inspectProject = (candidate: typeof report) =>
    plan.path === "deep" && !candidate.limited && candidate.files.length > 1 && candidate.files.some(file => file.path === "package.json")
      ? checkProject(candidate.files, activity) : undefined
  let project = await inspectProject(report)
  signal?.throwIfAborted()
  const brokenPaths = new Set([
    ...report.checks.filter(file => file.syntax.status === "fail").map(file => file.path),
    ...(project?.errors ?? []).map(item => item.file),
  ])
  // A missing file cannot be repaired by editing an unrelated bundle. Keep
  // the exact file set; attempts to create a new project are not repairs.
  const errors = [
    ...syntaxErrors(report.checks),
    ...(project?.errors ?? []).map(item => `${item.file}: L${item.line} ${item.code}`),
  ].slice(0, 10)
  let repaired = false
  if (plan.repair && input.repair && errors.length && !report.limited && [...brokenPaths].every(path => report.files.some(file => file.path === path))) {
    const step = activity?.start("Исправляю найденные ошибки кода", "code", "malik.code.repair", { errors: errors.length })
    try {
      const retry = await input.repair(draft, errors, AbortSignal.any([AbortSignal.timeout(18_000), ...(signal ? [signal] : [])]))
      signal?.throwIfAborted()
      if (!retry.incomplete) {
        const next = await inspect(retry.content, plan, activity)
        const originalFiles = report.checks.map(file => `${file.path}|${file.language}`).join("\n")
        if (!next.limited && next.checks.map(file => `${file.path}|${file.language}`).join("\n") === originalFiles
          && next.checks.every((file, index) => {
            const original = report.checks[index]
            return brokenPaths.has(original.path)
              ? file.syntax.status === "pass" || file.syntax.status === "unavailable" && original.syntax.status === "unavailable" && file.sha256 === original.sha256
              : file.sha256 === original.sha256 && file.syntax.status === original.syntax.status
          })) {
          const nextProject = await inspectProject(next)
          signal?.throwIfAborted()
          // Apparent parser success is insufficient if a deep check failed
          // before or the replacement broke another dependency edge.
          if ((!project || nextProject) && !nextProject?.summary.errors) {
            draft = { ...draft, content: retry.content, usage: { primary: draft.usage, continuation: retry.usage } }
            report = next
            project = nextProject
            repaired = true
          }
        }
      }
      activity?.finish(step, { applied: repaired }, repaired ? "completed" : "failed", repaired ? undefined : "CODE_REPAIR_REJECTED")
    } catch {
      signal?.throwIfAborted()
      activity?.finish(step, undefined, "failed", "CODE_REPAIR_UNAVAILABLE")
    }
  }
  if (!report.files.length && plan.action !== "execute" && !report.limited) return draft
  let runtime: RuntimeCheck | null = null
  if (plan.action === "execute") {
    runtime = report.files.length === 1 && !report.limited && !syntaxErrors(report.checks).length
      ? await runCode(report.files[0], input)
      : { status: "unavailable", reason: "ONE_VALID_SOURCE_FILE_REQUIRED" }
  }
  signal?.throwIfAborted()
  const codeVerification: CodeVerification = { version: 1, path: plan.path, files: report.checks, limited: report.limited, runtime, repaired, project: project?.summary }
  const locale = /[әіңғүұқөһ]/iu.test(input.prompt) ? "kk" : /\p{Script=Cyrillic}/u.test(input.prompt) ? "ru" : "en"
  return { ...draft, content: resultText(draft.content, codeVerification, locale), codeVerification }
}
