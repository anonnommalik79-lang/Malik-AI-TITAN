import { createServer } from "node:http"
import { createHash, timingSafeEqual } from "node:crypto"
import { pathToFileURL } from "node:url"
import { basicLanguages, compilerLanguages, runContainer } from "./container.mjs"

const INPUT_BYTES = 1_800_000
const imagePattern = /^[a-zA-Z0-9][a-zA-Z0-9./_:@-]{0,250}$/
const digest = value => createHash("sha256").update(value).digest()

class InputError extends Error {
  constructor(code, status = 400) {
    super(code)
    this.status = status
  }
}

function bounds(value, fallback, min, max) {
  return Number.isSafeInteger(value) ? Math.min(max, Math.max(min, value)) : fallback
}

export function readJob(body, languages) {
  if (body?.version !== 1 || body.limits?.network !== false) throw new InputError("INVALID_JOB_CONTRACT")
  if (!languages.includes(body.language)) throw new InputError("RUNNER_LANGUAGE_UNAVAILABLE", 422)
  if (typeof body.code !== "string" || !body.code.trim() || body.code.length > 80_000) throw new InputError("INVALID_SOURCE")
  if (body.stdin !== undefined && (typeof body.stdin !== "string" || body.stdin.length > 200_000)) throw new InputError("INVALID_STDIN")
  return {
    language: body.language,
    code: body.code,
    stdin: body.stdin ?? "",
    wallMs: bounds(body.limits.wallTimeMs, 10_000, 1000, 60_000),
    maxOutputBytes: bounds(body.limits.maxOutputChars, 48_000, 1000, 160_000),
  }
}

async function readBody(request) {
  if (Number(request.headers["content-length"]) > INPUT_BYTES) throw new InputError("REQUEST_TOO_LARGE", 413)
  const chunks = []
  let bytes = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > INPUT_BYTES) throw new InputError("REQUEST_TOO_LARGE", 413)
    chunks.push(chunk)
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)))
  } catch {
    throw new InputError("INVALID_JSON")
  }
}

function send(response, status, payload) {
  if (response.destroyed) return
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" })
  response.end(JSON.stringify(payload))
}

export function createCodeRunner(config, run = runContainer) {
  if (config.token.length < 32) throw new Error("CODE_RUNNER_TOKEN must be at least 32 characters")
  if (!imagePattern.test(config.image) || config.compilerImage && !imagePattern.test(config.compilerImage)) throw new Error("Invalid runner image")
  if (config.runtime && !/^[a-zA-Z0-9_-]{1,40}$/.test(config.runtime)) throw new Error("Invalid OCI runtime")
  const token = digest("Bearer " + config.token)
  const languages = config.compilerImage ? [...basicLanguages, ...compilerLanguages] : basicLanguages
  let active = 0
  return createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (request, response) => {
    if (!timingSafeEqual(token, digest(request.headers.authorization || ""))) return send(response, 401, { error: "AUTH_REQUIRED" })
    if (request.method === "GET" && request.url === "/capabilities") return send(response, 200, { version: 1, languages })
    if (request.method !== "POST" || request.url !== "/execute") return send(response, 404, { error: "NOT_FOUND" })
    if (active >= config.concurrency) return send(response, 429, { error: "RUNNER_BUSY" })
    const cancellation = new AbortController()
    const disconnected = () => { if (!response.writableFinished) cancellation.abort() }
    response.once("close", disconnected)
    active++
    try {
      const job = readJob(await readBody(request), languages)
      if (!cancellation.signal.aborted) send(response, 200, await run(job, config, cancellation.signal))
    } catch (error) {
      if (error instanceof InputError) send(response, error.status, { error: error.message })
      else if (!cancellation.signal.aborted) send(response, 503, { error: "ISOLATED_RUNNER_UNAVAILABLE" })
    } finally {
      active--
      response.removeListener("close", disconnected)
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createCodeRunner({
    token: process.env.CODE_RUNNER_TOKEN || "",
    image: process.env.CODE_RUNNER_IMAGE || "malik-code-runner:basic",
    compilerImage: process.env.CODE_RUNNER_COMPILER_IMAGE,
    runtime: process.env.CODE_RUNNER_OCI_RUNTIME,
    docker: process.env.CODE_RUNNER_DOCKER || "docker",
    concurrency: bounds(Number(process.env.CODE_RUNNER_CONCURRENCY), 2, 1, 4),
  })
  server.listen(bounds(Number(process.env.PORT), 8080, 1, 65535), process.env.CODE_RUNNER_HOST || "127.0.0.1")
}
