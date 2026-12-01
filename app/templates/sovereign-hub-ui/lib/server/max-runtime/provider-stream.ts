// Provider stream protocol adapters. Extracted without changing parsing behavior.
import { primaryProviderChoice, providerCompletionId } from "@/lib/ai/provider-choice"
import { contentPart } from "../model-runtime/provider-response"

export type Protocol = "openai" | "google" | "anthropic"

type StreamEvent = { completionId?: string; textMode?: "delta" | "snapshot"; text: string; activity: boolean; finishReason?: string; usage?: unknown; error?: string; terminal?: boolean }

/** One parsed line of a provider's stream, in any of the three protocols. */
export function parseStreamLine(protocol: Protocol, line: string): StreamEvent | null {
  const raw = line.trim().replace(/^data:\s*/, "")
  if (!raw || raw.startsWith(":") || raw.startsWith("event:")) return null
  if (raw === "[DONE]") return { text: "", activity: false, terminal: true }
  let event: any
  try { event = JSON.parse(raw) } catch { return null }
  if (protocol === "anthropic") {
    if (event?.type === "message_stop") return { text: "", activity: false, terminal: true }
    if (event?.type === "content_block_delta") {
      if (event.delta?.type === "text_delta") return { text: String(event.delta.text || ""), activity: true }
      return { text: "", activity: true }
    }
    if (event?.type === "message_delta") return { text: "", activity: true, finishReason: event.delta?.stop_reason ? String(event.delta.stop_reason) : undefined, usage: event.usage }
    if (event?.type === "error") return { text: "", activity: false, error: String(event.error?.message || "anthropic error") }
    return { text: "", activity: true }
  }
  if (protocol === "google") {
    const candidate = primaryProviderChoice(event?.candidates) as any
    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : []
    const text = parts.filter((part: any) => part && part.thought !== true && typeof part.text === "string").map((part: any) => part.text).join("")
    if (event?.error) return { text: "", activity: false, error: String(event.error?.message || "google error") }
    return { text, activity: true, finishReason: candidate?.finishReason ? String(candidate.finishReason) : undefined, usage: event?.usageMetadata }
  }
  if (event?.error) return { text: "", activity: false, error: String(event.error?.message || event.error) }
  const choice = primaryProviderChoice(event?.choices) as any
  const value = choice?.delta?.content ?? choice?.message?.content ?? choice?.text
  const text = contentPart(Array.isArray(value) ? value.filter(part => !part || typeof part !== "object" || !("type" in part) || part.type === "text" || part.type === "output_text") : value)
  const reasoning = Boolean(choice?.delta?.reasoning_content || choice?.delta?.reasoning || choice?.delta?.reasoning_details)
  return {
    text,
    completionId: choice ? providerCompletionId(event) : undefined,
    textMode: choice?.delta?.content == null && choice?.message?.content != null ? "snapshot" : "delta",
    activity: Boolean(text) || reasoning || Boolean(choice),
    finishReason: choice?.finish_reason ? String(choice.finish_reason) : undefined,
    usage: event?.usage,
  }
}

