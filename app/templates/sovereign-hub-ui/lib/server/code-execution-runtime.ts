import "server-only"

const defaultLanguages = ["python", "javascript", "typescript", "r"] as const
const optionalLanguages = ["c", "cpp", "go", "rust", "java", "bash", "sql"] as const
export type MalikExecutionLanguage = typeof defaultLanguages[number] | typeof optionalLanguages[number]

function configuredLanguages(): MalikExecutionLanguage[] {
  const options = process.env.MALIK_CODE_EXECUTION_LANGUAGES
  if (options === undefined) return [...defaultLanguages]
  const requested = new Set(options.split(",").map(value => value.trim().toLowerCase()))
  return [...defaultLanguages, ...optionalLanguages].filter(language => requested.has(language))
}

export type MalikExecutionResult = {
  ok: boolean
  language: MalikExecutionLanguage
  stdout: string
  stderr: string
  exitCode: number | null
  durationMs?: number
  artifacts?: Array<{ name: string; url?: string; mime?: string }>
}

const MAX_CODE_CHARS = 80_000
const MAX_OUTPUT_CHARS = 160_000

function runnerUrl() {
  const raw = String(process.env.MALIK_CODE_EXECUTION_URL || "").trim()
  if (!raw) return ""
  try {
    const url = new URL(raw)
    if (url.username || url.password || url.hash) return ""
    return url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.protocol === "http:") ? url.toString() : ""
  } catch {
    return ""
  }
}

export function malikCodeExecutionStatus() {
  return {
    configured: Boolean(runnerUrl()),
    isolated: true,
    localEval: false,
    languages: runnerUrl() ? configuredLanguages() : [],
  }
}

function normalizeLanguage(value: unknown): MalikExecutionLanguage {
  const language = String(value || "python").trim().toLowerCase()
  const canonical = { js: "javascript", node: "javascript", ts: "typescript", py: "python", "c++": "cpp", sqlite: "sql" }[language] ?? language
  const match = configuredLanguages().find(item => item === canonical)
  if (!match) throw new Error("Unsupported execution language")
  return match
}

function safeArtifacts(value: unknown) {
  if (!Array.isArray(value)) return []
  return value.slice(0, 24).flatMap((item): Array<{ name: string; url?: string; mime?: string }> => {
    if (!item || typeof item !== "object") return []
    const name = String((item as any).name || "").replace(/[^\p{L}\p{N}._ -]/gu, "").trim().slice(0, 160)
    if (!name) return []
    const rawUrl = String((item as any).url || "").trim()
    let url = ""
    try {
      const parsed = new URL(rawUrl)
      if (parsed.protocol === "https:") url = parsed.toString()
    } catch {}
    return [{
      name,
      ...(url ? { url } : {}),
      mime: String((item as any).mime || "").slice(0, 120) || undefined,
    }]
  })
}

export async function executeMalikCode(input: {
  language?: string
  code: string
  stdin?: string
  timeoutMs?: number
  signal?: AbortSignal
}) : Promise<MalikExecutionResult> {
  const url = runnerUrl()
  if (!url) throw new Error("Isolated code execution runtime is not configured")
  const language = normalizeLanguage(input.language)
  const code = String(input.code || "")
  if (!code.trim()) throw new Error("Code is required")
  if (code.length > MAX_CODE_CHARS) throw new Error("Code is too large for one execution job")
  const stdin = String(input.stdin || "").slice(0, 200_000)

  const configuredTimeout = Number(process.env.MALIK_CODE_EXECUTION_TIMEOUT_MS || 90_000)
  const timeoutMs = Math.max(1_000, Math.min(180_000, input.timeoutMs ?? (Number.isFinite(configuredTimeout) ? configuredTimeout : 90_000)))
  const timeout = AbortSignal.timeout(timeoutMs + 1_000)
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout
  signal.throwIfAborted()
  const startedAt = Date.now()
  const token = String(process.env.MALIK_CODE_EXECUTION_TOKEN || "").trim()
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      ...(token ? { authorization: token.startsWith("Bearer ") ? token : "Bearer " + token } : {}),
    },
    body: JSON.stringify({
      version: 1,
      language,
      code,
      stdin,
      limits: {
        wallTimeMs: timeoutMs,
        network: false,
        maxOutputChars: MAX_OUTPUT_CHARS,
      },
    }),
    signal,
    cache: "no-store",
    redirect: "error",
  })
  const payload = await readRunnerResponse(response)
  if (!response.ok) throw new Error(String(payload.error || payload.message || "Execution runner failed").slice(0, 800))
  if (typeof payload.ok !== "boolean" || typeof payload.stdout !== "string" || typeof payload.stderr !== "string"
    || payload.exitCode !== null && (typeof payload.exitCode !== "number" || !Number.isInteger(payload.exitCode))
    || payload.ok && payload.exitCode !== 0) {
    throw new Error("Invalid execution receipt")
  }

  const stdout = String(payload?.stdout || "").slice(0, MAX_OUTPUT_CHARS)
  const stderr = String(payload?.stderr || "").slice(0, MAX_OUTPUT_CHARS)
  const exitCode = payload.exitCode as number | null

  return {
    ok: payload.ok === true && exitCode === 0,
    language,
    stdout,
    stderr,
    exitCode,
    durationMs: Number(payload?.durationMs) || Date.now() - startedAt,
    artifacts: safeArtifacts(payload?.artifacts),
  }
}

async function readRunnerResponse(response: Response): Promise<Record<string, unknown>> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error("Execution runner returned an empty response")
  const decoder = new TextDecoder("utf-8", { fatal: true })
  let body = ""
  let bytes = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > 2_000_000) throw new Error("Execution response exceeds the size limit")
      body += decoder.decode(chunk.value, { stream: true })
    }
    const value: unknown = JSON.parse(body + decoder.decode())
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid execution receipt")
    return value as Record<string, unknown>
  } finally {
    void reader.cancel().catch(() => undefined)
  }
}
