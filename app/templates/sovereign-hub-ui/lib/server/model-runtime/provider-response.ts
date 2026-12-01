// Shared provider response decoding. No provider I/O or account state.
import { primaryProviderChoice } from "@/lib/ai/provider-choice"

export function contentPart(value: unknown) {
  if (typeof value === "string") return value
  if (!Array.isArray(value)) return ""
  return value.map((part) => typeof part === "string" ? part : part && typeof part === "object" && "text" in part ? String((part as any).text || "") : "").join("")
}

export function contentFrom(payload: any) {
  const choice = primaryProviderChoice(payload?.choices) as any
  const primary = contentPart(choice?.message?.content)
  if (primary.trim()) return primary.trim()
  for (const candidate of [payload?.result?.response, payload?.result?.text, payload?.response, payload?.output_text]) {
    const value = contentPart(candidate).trim()
    if (value) return value
  }
  return ""
}

export function visibleFinalText(value: string) {
  return String(value || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "\n")
    .replace(/<think>[\s\S]*$/gi, "\n")
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, "\n")
    .replace(/<reasoning>[\s\S]*$/gi, "\n")
    .trim()
}

