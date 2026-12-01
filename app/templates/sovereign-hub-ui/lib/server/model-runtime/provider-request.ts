// Provider-specific request payloads; no routing or network calls.
import type { MalikModelDefinition } from "@/lib/ai/malik-models"
import type { ProviderMessage, ProviderRuntime } from "../malik-model-router"
import { contentPart } from "./provider-response"

function googleNativeParts(content: ProviderMessage["content"]) {
  if (typeof content === "string") return [{ text: content }]
  return content
    .map((part) => {
      if (part.type === "text") return { text: part.text }
      const url = part.image_url?.url || ""
      const match = url.match(/^data:([^;,]+);base64,(.+)$/)
      return match ? { inlineData: { mimeType: match[1], data: match[2] } } : null
    })
    .filter(Boolean)
}

export function googleNativeBody(messages: ProviderMessage[], runtime: ProviderRuntime) {
  const systemText = messages
    .filter((message) => message.role === "system")
    .map((message) => contentPart(message.content))
    .filter(Boolean)
    .join("\n\n")
  const contents = messages
    .filter((message) => message.role !== "system")
    .map((message) => ({
      role: message.role === "assistant" ? "model" : "user",
      parts: googleNativeParts(message.content),
    }))
  return {
    ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
    contents,
    generationConfig: {
      maxOutputTokens: runtime.maxTokens,
      temperature: runtime.temperature,
    },
  }
}

export function providerSpecificBody(
  model: MalikModelDefinition,
  runtime: ProviderRuntime,
  fastMode = false,
  reasoningEffort: "low" | "medium" | "high" = "medium",
) {
  if (fastMode && model.provider === "modelscope" && /qwen\/qwen3(?:\.|-)/i.test(runtime.model)) {
    return { enable_thinking: false }
  }
  if (model.provider === "groq" && /^openai\/gpt-oss-(?:20b|120b)$/.test(runtime.model)) {
    return { reasoning_effort: fastMode ? "low" : reasoningEffort, include_reasoning: false }
  }
  if (model.provider === "groq" && /^qwen\/qwen3\./.test(runtime.model)) {
    return { reasoning_effort: "none" }
  }
  if (model.provider === "cerebras" && /^gpt-oss-120b$/i.test(runtime.model)) {
    return { reasoning_effort: fastMode ? "low" : reasoningEffort }
  }
  if (model.provider === "nemotron-openrouter") {
    // OpenRouter-specific reasoning schema must not be sent to NVIDIA NIM.
    if (runtime.url.startsWith("https://integrate.api.nvidia.com/")) return {}
    return { reasoning: { effort: fastMode ? "low" : reasoningEffort, exclude: true } }
  }
  return {}
}

