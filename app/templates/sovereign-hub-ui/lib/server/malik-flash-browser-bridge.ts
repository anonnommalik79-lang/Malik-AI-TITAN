import { FlashBrowserError, workerError } from "./flash-runtime/worker-errors"
import { readFlashWorkerAnswer, type FlashBrowserAnswer } from "./flash-runtime/worker-contract"
export { FlashBrowserError } from "./flash-runtime/worker-errors"
export { flashSources, readFlashTiming, readFlashWorkerAnswer, type FlashBrowserAnswer, type FlashBrowserSource } from "./flash-runtime/worker-contract"
import { createHmac, randomUUID } from "node:crypto"
import { readJsonBodyLimited } from "./request-safety"

const MAX_TEXT_BYTES = 1024 * 1024
const MAX_IMAGE_RESPONSE_BYTES = 8 * 1024 * 1024
const MAX_QUESTION_CHARS = 6000

export type FlashTask = "chat" | "image_generate" | "image_edit"
export type FlashBrowserImage = { mime?: string; base64?: string; name?: string }
export function flashScopedId(secret: string, scope: string, identifier: string): string {
  return createHmac("sha256", secret).update(scope).update("\0").update(identifier).digest("hex")
}

export function isFlashChatId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9._:-]{1,150}$/iu.test(value)
}

function workerSettings() {
  const endpoint = process.env.MALIK_FLASH_WORKER_URL
  const secret = process.env.MALIK_FLASH_WORKER_SECRET
  if (process.env.NEXT_PUBLIC_MALIK_FLASH_PREVIEW !== "1" || process.env.NEXT_PUBLIC_MALIK_FLASH_BROWSER !== "1" ||
      process.env.MALIK_FLASH_ISOLATED_WORKER !== "1" ||
      !endpoint || !secret || secret.length < 24) return null
  try {
    const url = new URL(endpoint)
    const localDev = process.env.NODE_ENV !== "production" && url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    if (url.username || url.password || url.hash || url.search || url.pathname !== "/v1/ask") return null
    if (url.protocol === "https:" || localDev) return { url, secret }
  } catch { /* invalid configuration */ }
  return null
}

/** Checks local configuration. Readiness and Google access are confirmed by the worker. */
export function isMalikFlashBrowserReady() {
  return workerSettings() !== null
}

export function requireMalikFlashBrowser() {
  if (!isMalikFlashBrowserReady()) {
    throw new FlashBrowserError("FLASH_WORKER_NOT_READY", "Google AI Mode в MalikLLM Flash пока недоступен. Попробуйте позже.")
  }
}

type WorkerInput = {
  task: FlashTask
  question: string
  userId: string
  chatId: string
  images?: FlashBrowserImage[]
  context?: string
  requireExisting?: boolean
  isolatedTurn?: boolean
  signal?: AbortSignal
  onText?: (chunk: string) => void
}

async function readChatEvents(response: Response, requestId: string, onText: WorkerInput["onText"]) {
  if (!response.body) throw workerError(undefined)
  const reader = response.body.getReader()
  const decoder = new TextDecoder("utf-8", { fatal: true })
  let remaining = "", bytes = 0, streamed = ""
  let final: Record<string, unknown> | undefined
  const consume = (line: string) => {
    if (!line.trim()) return
    if (final) throw workerError(undefined)
    const event = JSON.parse(line)
    if (!event || event.requestId !== requestId) throw workerError(undefined)
    if (event.type === "error") throw workerError(event.error)
    if (event.type === "done") {
      if (!event.result || typeof event.result !== "object" ||
          (streamed && (typeof event.result.answer !== "string" || !event.result.answer.startsWith(streamed)))) throw workerError(undefined)
      final = event.result
      return
    }
    if (event.type !== "delta" || typeof event.text !== "string" ||
        streamed.length + event.text.length > 200_000) throw workerError(undefined)
    streamed += event.text
    onText?.(event.text)
  }
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (value) bytes += value.byteLength
      if (bytes > MAX_TEXT_BYTES) throw workerError(undefined)
      remaining += decoder.decode(value, { stream: !done })
      const lines = remaining.split("\n")
      remaining = lines.pop() || ""
      for (const line of lines) consume(line)
      if (done) break
    }
    consume(remaining)
    if (!final) throw new FlashBrowserError("FLASH_INCOMPLETE", "Соединение прервалось до подтверждения ответа Google AI Mode.")
    return final
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export async function requestMalikFlashWorker(input: WorkerInput): Promise<Record<string, unknown>> {
  const settings = workerSettings()
  if (!settings) {
    throw new FlashBrowserError("FLASH_WORKER_NOT_READY", "Google AI Mode в MalikLLM Flash пока недоступен. Попробуйте позже.")
  }
  if (!input.userId || input.userId === "guest" || input.userId.startsWith("guest:")) {
    throw new FlashBrowserError("FLASH_SIGN_IN_REQUIRED", "Войдите в MALIKII для доступа к персональной сессии Flash.", 401)
  }
  if (!isFlashChatId(input.chatId)) throw new FlashBrowserError("FLASH_CHAT_ID_REQUIRED", "Не удалось определить чат.", 400)
  if (!input.question.trim() || input.question.length > MAX_QUESTION_CHARS) {
    throw new FlashBrowserError("FLASH_PROMPT_INVALID", "Введите запрос длиной до 6000 символов.", 422)
  }
  const images = input.images || []
  if (images.length > 4 || images.some((image) => !image || !/^image\/(?:png|jpeg|webp)$/.test(image.mime || "") ||
    typeof image.base64 !== "string" || image.base64.length > 6_990_508 || !/^[a-z0-9+/]+={0,2}$/i.test(image.base64))) {
    throw new FlashBrowserError("FLASH_IMAGE_INVALID", "Используйте до четырёх изображений PNG, JPEG или WebP по 5 МБ.", 422)
  }

  const { url, secret } = settings
  const requestId = randomUUID()
  const userScope = flashScopedId(secret, "user", input.userId)
  const chatScope = flashScopedId(secret, "chat:" + input.userId, input.isolatedTurn ? requestId : input.chatId)
  const timeout = AbortSignal.timeout(115_000)
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "authorization": "Bearer " + secret,
        "accept": input.onText ? "application/x-ndjson" : "application/json",
        "x-request-id": requestId,
      },
      body: JSON.stringify({
        protocol: "malik-flash-worker-v1", requestId, userScope, chatScope,
        task: input.task, question: input.question, images,
        requireExisting: input.requireExisting === true && !input.isolatedTurn,
        isolatedTurn: input.isolatedTurn === true,
        context: input.isolatedTurn ? undefined : input.context,
      }),
      redirect: "error",
      cache: "no-store",
      signal,
    })
    if (response.headers.get("x-request-id") !== requestId) {
      void response.body?.cancel().catch(() => {})
      throw workerError(undefined)
    }
    if (response.ok && response.headers.get("content-type")?.includes("application/x-ndjson")) {
      return await readChatEvents(response, requestId, input.onText)
    }
    const raw = await readJsonBodyLimited<Record<string, unknown>>(
      new Request(url, { method: "POST", body: response.body, duplex: "half" } as RequestInit),
      !response.ok ? 16_384 : input.task === "chat" ? MAX_TEXT_BYTES : MAX_IMAGE_RESPONSE_BYTES,
    )
    if (!raw || typeof raw !== "object" || raw.requestId !== requestId) throw workerError(undefined)
    if (!response.ok) throw workerError(raw.error)
    return raw
  } catch (error) {
    if (error instanceof FlashBrowserError) throw error
    if (input.signal?.aborted) throw workerError("REQUEST_ABORTED")
    throw new FlashBrowserError("FLASH_WORKER_UNREACHABLE", "Не удалось получить ответ Google AI Mode. Попробуйте позже.")
  }
}

export async function runMalikFlashBrowser(input: Omit<WorkerInput, "task">): Promise<FlashBrowserAnswer> {
  const result = await requestMalikFlashWorker({ ...input, task: "chat" })
  return readFlashWorkerAnswer(result, Boolean(input.images?.length))
}
