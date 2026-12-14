import { providerFetch } from "@/lib/ai/providers/base"
import { primaryProviderChoice } from "@/lib/ai/provider-choice"

export type HiddenMultimodalAttachment = {
  kind?: string
  mime?: string
  base64?: string
  url?: string
  name?: string
}

type SupportedPart = "image" | "video" | "audio" | "document"

const DEFAULT_MODEL = "gemini-3.8-flash"
const DEFAULT_FALLBACK_MODEL = "gemini-3.5-flash-lite"

function env(name: string) {
  const value = process.env[name]
  return typeof value === "string" ? value.trim() : ""
}

function attachmentKind(attachment: HiddenMultimodalAttachment): SupportedPart | null {
  const kind = String(attachment.kind || "").toLowerCase()
  const mime = String(attachment.mime || "").toLowerCase()
  const name = String(attachment.name || "").toLowerCase()
  if (kind === "image" || mime.startsWith("image/")) return "image"
  if (kind === "video" || mime.startsWith("video/")) return "video"
  if (kind === "audio" || mime.startsWith("audio/")) return "audio"
  if (kind === "document" || mime === "application/pdf" || name.endsWith(".pdf")) return "document"
  return null
}

export function hasHiddenGeminiMedia(attachments?: HiddenMultimodalAttachment[]) {
  return Array.isArray(attachments) && attachments.some((attachment) => Boolean(attachmentKind(attachment)))
}

function defaultMime(kind: SupportedPart) {
  if (kind === "image") return "image/jpeg"
  if (kind === "video") return "video/mp4"
  if (kind === "audio") return "audio/mpeg"
  return "application/pdf"
}

function dataUrlPayload(url: string) {
  const match = url.match(/^data:([^;,]+);base64,(.+)$/i)
  if (!match) return null
  return { mime: match[1], data: match[2] }
}

function outputText(payload: any) {
  if (typeof payload?.output_text === "string" && payload.output_text.trim()) return payload.output_text.trim()
  const steps = Array.isArray(payload?.steps) ? payload.steps : []
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const step = steps[index]
    if (step?.type !== "model_output" || !Array.isArray(step?.content)) continue
    const text = step.content
      .map((part: any) => part?.thought !== true && part?.type === "text" && typeof part?.text === "string" ? part.text : "")
      .join("")
      .trim()
    if (text) return text
  }

  const candidate = primaryProviderChoice(payload?.candidates) as any
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : []
  return parts.map((part: any) => part?.thought !== true && typeof part?.text === "string" ? part.text : "").join("").trim()
}

function recentHistory(history?: Array<{ role: "user" | "assistant"; content: string }>) {
  // Keep recent turns without multiplying an unbounded chat transcript by
  // the number of fallback calls. Never truncate the current question here.
  const turns = (history ?? [])
    .filter((message) => message && (message.role === "user" || message.role === "assistant") && typeof message.content === "string")
    .slice(-8)
  let remaining = 32_000
  const result = []
  for (let index = turns.length - 1; index >= 0 && remaining > 0; index--) {
    const content = turns[index].content.slice(-remaining).replace(/^[\uDC00-\uDFFF]/, "")
    if (content.trim()) result.unshift({ role: turns[index].role, content })
    remaining -= content.length
  }
  return result
}

function compactHistory(history?: Array<{ role: "user" | "assistant"; content: string }>) {
  return recentHistory(history)
    .map((message) => `${message.role === "user" ? "User" : "Assistant"}: ${message.content.trim()}`)
    .filter(Boolean)
    .join("\n")
}

function modelChain() {
  return [...new Set([
    env("GEMINI_MULTIMODAL_MODEL") || env("GEMINI_VISION_MODEL") || DEFAULT_MODEL,
    env("GEMINI_FALLBACK_MODEL") || DEFAULT_FALLBACK_MODEL,
    "gemini-3.8-flash",
    "gemini-3.7-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
  ].filter(Boolean))]
}

function modelInput(model: string, requestInput: any[]) {
  const supportsAgenticVideo = /gemini-(?:3\.8|3\.7|3\.6)-flash|gemini-3\.5-flash-lite/i.test(model)
  return requestInput.map((part) => {
    if (part?.type !== "video" || !supportsAgenticVideo) return part
    return { ...part, processing: "agentic" }
  })
}

async function callGemini(input: {
  key: string
  model: string
  systemPrompt: string
  requestInput: any[]
  signal?: AbortSignal
}) {
  const response = await providerFetch(
    "https://generativelanguage.googleapis.com/v1beta/interactions",
    {
      method: "POST",
      headers: {
        "content-type": "application/json; charset=utf-8",
        "x-goog-api-key": input.key,
      },
      body: JSON.stringify({
        model: input.model,
        system_instruction: input.systemPrompt,
        input: modelInput(input.model, input.requestInput),
        store: false,
      }),
      signal: input.signal,
    },
    Number(process.env.GEMINI_MULTIMODAL_TIMEOUT_MS || 120_000),
  )

  const payload = await response.json().catch(() => ({}))
  const text = outputText(payload)
  if (!response.ok || !text) {
    const providerMessage = `Gemini multimodal returned ${response.status}`
    const error = new Error(providerMessage) as Error & { status?: number }
    error.status = response.status
    throw error
  }

  return { text, usage: payload?.usage || payload?.usageMetadata }
}

async function callGeminiGenerateContent(input: {
  key: string
  model: string
  systemPrompt: string
  requestInput: any[]
  signal?: AbortSignal
}) {
  const parts = modelInput(input.model, input.requestInput).map((part) => {
    if (part?.type === "text") return { text: String(part.text || "") }
    if (["image", "video", "audio", "document"].includes(String(part?.type || "")) && part?.data) {
      return {
        inline_data: {
          mime_type: String(part.mime_type || "application/octet-stream"),
          data: String(part.data),
        },
      }
    }
    return null
  }).filter(Boolean)

  const response = await providerFetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json; charset=utf-8",
        "x-goog-api-key": input.key,
      },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: input.systemPrompt }] },
        contents: [{ role: "user", parts }],
      }),
      signal: input.signal,
    },
    Number(process.env.GEMINI_MULTIMODAL_TIMEOUT_MS || 120_000),
  )

  const payload = await response.json().catch(() => ({}))
  const text = outputText(payload)
  if (!response.ok || !text) {
    const providerMessage = `Gemini generateContent returned ${response.status}`
    const error = new Error(providerMessage) as Error & { status?: number }
    error.status = response.status
    throw error
  }
  return { text, usage: payload?.usageMetadata || payload?.usage }
}


const MUSE_MODEL = "meta/muse-ember-1.1:free"
let museCooldownUntil = 0

// Render already has the shared key; no new environment variable is required.
// Production defaults to on; local and test environments opt in explicitly.
export function museEnabled() {
  const flag = env("MALIK_MUSE_ENABLED")
  return Boolean(env("OPENROUTER_API_KEY")) && (flag === "1" || (!flag && process.env.NODE_ENV === "production"))
}

/** One shared, free-only route. Never retry a failed request or switch to a paid model. */
export async function runMuseEmber(input: {
  prompt: string
  systemPrompt: string
  history?: Array<{ role: "user" | "assistant"; content: string }>
  attachments?: HiddenMultimodalAttachment[]
  maxTokens?: number
  temperature?: number
  timeoutMs?: number
  signal?: AbortSignal
}) {
  input.signal?.throwIfAborted()
  const key = env("OPENROUTER_API_KEY")
  if (!museEnabled() || !key || Date.now() < museCooldownUntil) throw new Error("MUSE_UNAVAILABLE")
  const media = (input.attachments || []).filter(a => attachmentKind(a))
  const parts: any[] = [{ type: "text", text: input.prompt }]
  for (const a of media) {
    const kind = attachmentKind(a)!
    const parsed = a.url?.startsWith("data:") ? dataUrlPayload(a.url) : null
    const mime = (a.mime || parsed?.mime || defaultMime(kind)).split(";")[0].toLowerCase()
    const data = (a.base64 || parsed?.data || "").trim()
    if (!data || !/^[A-Za-z0-9+/=\s]+$/.test(data)) throw new Error("MUSE_ATTACHMENT_MISSING")
    const url = "data:" + mime + ";base64," + data.replace(/\s/g, "")
    if (kind === "image") parts.push({ type: "image_url", image_url: { url } })
    else if (kind === "video") parts.push({ type: "video_url", video_url: { url } })
    else if (kind === "document") {
      if (mime !== "application/pdf") throw new Error("MUSE_UNSUPPORTED_DOCUMENT")
      parts.push({ type: "file", file: { filename: (a.name || "document.pdf").slice(0, 180), file_data: url } })
    } else {
      const subtype = mime.split("/")[1] || ""
      const format = ({ mpeg: "mp3", mp4: "m4a", "x-m4a": "m4a", "x-wav": "wav", "x-flac": "flac" } as Record<string,string>)[subtype] || subtype
      if (!["mp3","wav","flac","m4a","ogg","webm","aac"].includes(format)) throw new Error("MUSE_UNSUPPORTED_AUDIO")
      parts.push({ type: "input_audio", input_audio: { data: data.replace(/\s/g, ""), format } })
    }
  }
  if (input.maxTokens !== undefined && (!Number.isFinite(input.maxTokens) || input.maxTokens <= 0)) throw new Error("MUSE_BUDGET_EXHAUSTED")
  const maxTokens = Math.max(1, Math.min(48_000, Math.floor(input.maxTokens ?? 8192)))
  const history = recentHistory(input.history)
  const controller = new AbortController()
  const abort = () => controller.abort(input.signal?.reason)
  input.signal?.addEventListener("abort", abort, { once: true })
  const timeout = Math.max(1000, Math.min(120_000, input.timeoutMs ?? (media.length ? 60_000 : 45_000)))
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    input.signal?.throwIfAborted()
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST", signal: controller.signal,
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", "X-OpenRouter-Title": "MALIK AI" },
      body: JSON.stringify({
        model: MUSE_MODEL, stream: false, max_tokens: maxTokens,
        temperature: input.temperature ?? 0.2,
        messages: [{ role: "system", content: input.systemPrompt }, ...history, { role: "user", content: media.length ? parts : input.prompt }],
        provider: { max_price: { prompt: 0, completion: 0 }, allow_fallbacks: true },
        ...(media.some(a => attachmentKind(a) === "document") ? { plugins: [{ id: "file-parser", pdf: { engine: "native" } }] } : {}),
      }),
    })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      const retry = Number(response.headers.get("retry-after"))
      if (response.status === 429) museCooldownUntil = Date.now() + Math.min(3_600_000, Math.max(300_000, Number.isFinite(retry) ? retry * 1000 : 0))
      else if ([401,402,403,404].includes(response.status)) museCooldownUntil = Date.now() + 3_600_000
      else if (response.status >= 500) museCooldownUntil = Date.now() + 30_000
      throw new Error("MUSE_HTTP_" + response.status)
    }
    const payload = await response.json()
    const choice = primaryProviderChoice(payload?.choices) as any
    const raw = choice?.message?.content
    const content = (typeof raw === "string" ? raw : Array.isArray(raw) ? raw.map((p: any) => p?.thought !== true && p?.type === "text" ? p.text || "" : "").join("") : "").trim()
    if (!content || payload?.error) throw new Error("MUSE_EMPTY")
    input.signal?.throwIfAborted()
    return { content, provider: "openrouter", model: MUSE_MODEL, providerModel: MUSE_MODEL, usage: payload.usage, finishReason: String(choice?.finish_reason || "") }
  } finally {
    clearTimeout(timer)
    input.signal?.removeEventListener("abort", abort)
  }
}

export async function runHiddenGeminiMultimodal(input: {
  prompt: string
  systemPrompt: string
  history?: Array<{ role: "user" | "assistant"; content: string }>
  attachments?: HiddenMultimodalAttachment[]
  signal?: AbortSignal
}) {
  input.signal?.throwIfAborted()
  // One deadline for the complete chain, not 120 seconds for each model
  // and each protocol. A Stop must also prevent starting the next fallback.
  const configured = Number(process.env.GEMINI_MULTIMODAL_TIMEOUT_MS)
  const deadline = AbortSignal.timeout(Number.isFinite(configured) && configured > 0 ? Math.min(300_000, Math.ceil(configured)) : 120_000)
  input = { ...input, signal: input.signal ? AbortSignal.any([input.signal, deadline]) : deadline }
  if (museEnabled() && hasHiddenGeminiMedia(input.attachments)) {
    try {
      const result = await runMuseEmber(input)
      return { ...result, provider: "malik-multimodal", model: "malik-vision-hidden" }
    } catch {
      input.signal?.throwIfAborted()
      console.warn("[MALIK_MULTIMODAL] Muse unavailable; using Gemini reserve")
    }
  }
  const key =
    env("GEMINI_API_KEY")
    || env("GOOGLE_GENERATIVE_AI_API_KEY")
    || env("GOOGLE_AI_API_KEY")
    || env("GOOGLE_API_KEY")
    || env("GOOGLE_VEO_API_KEY")
    || env("VEO_API_KEY")
  if (!key) throw new Error("HIDDEN_MULTIMODAL_NOT_CONFIGURED")

  const media = (input.attachments || []).filter((attachment) => Boolean(attachmentKind(attachment)))
  const requestInput: any[] = []
  const historyText = compactHistory(input.history)
  requestInput.push({
    type: "text",
    text: historyText
      ? `Conversation context:\n${historyText}\n\nCurrent user request:\n${input.prompt}`
      : input.prompt,
  })

  for (const attachment of media) {
    const kind = attachmentKind(attachment)
    if (!kind) continue
    let mime = attachment.mime || defaultMime(kind)
    let data = attachment.base64 || ""
    if (!data && attachment.url?.startsWith("data:")) {
      const parsed = dataUrlPayload(attachment.url)
      if (parsed) {
        mime = parsed.mime
        data = parsed.data
      }
    }
    if (!data) throw new Error("HIDDEN_MULTIMODAL_MEDIA_MISSING")
    requestInput.push({ type: kind, data, mime_type: mime })
  }

  if (requestInput.length <= 1) throw new Error("HIDDEN_MULTIMODAL_MEDIA_MISSING")

  let lastError: unknown = null
  for (const model of modelChain()) {
    try {
      const result = await callGemini({
        key,
        model,
        systemPrompt: input.systemPrompt,
        requestInput,
        signal: input.signal,
      })
      return {
        content: result.text,
        provider: "malik-multimodal",
        model: "malik-vision-hidden",
        providerModel: model,
        usage: result.usage,
      }
    } catch (error) {
      input.signal?.throwIfAborted()
      const status = (error as { status?: number })?.status
      if (status === 401 || status === 413) throw error
      if (status === 429) { lastError = error; continue }
      console.warn("[MALIK_MULTIMODAL] Gemini Interactions failed", model)
      try {
        const result = await callGeminiGenerateContent({
          key,
          model,
          systemPrompt: input.systemPrompt,
          requestInput,
          signal: input.signal,
        })
        return {
          content: result.text,
          provider: "malik-multimodal",
          model: "malik-vision-hidden",
          providerModel: model,
          usage: result.usage,
        }
      } catch (generateContentError) {
        input.signal?.throwIfAborted()
        const code = (generateContentError as { status?: number })?.status
        if (code === 401 || code === 413) throw generateContentError
        lastError = generateContentError
        console.warn("[MALIK_MULTIMODAL] Gemini generateContent fallback failed", model)
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("HIDDEN_MULTIMODAL_FAILED")
}
