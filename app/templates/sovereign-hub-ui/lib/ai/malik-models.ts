import type { AIPlan } from "./types"
import { ROUTER_AUTO_TEXT_CATALOG, ROUTER_TEXT_CATALOG, type RouterCatalogAccess, type RouterCatalogBrand } from "./router-catalog"

export type MalikModelId = string
export type MalikModelTier = "free" | "pro"
export type MalikModelProvider =
  | "malik-orchestrator" | "modelscope" | "aihubmix" | "groq" | "cloudflare"
  | "cerebras" | "nemotron-openrouter" | "together" | "deepseek"
  | "xkiro" | "llm7" | "nara" | "google-ai" | "ling-openrouter" | "malik-oil-ensemble" | "malik-browser-bridge" | "malik-turbo-ensemble"

export type MalikModelBrand = RouterCatalogBrand | "malik" | "baidu" | "ling" | "malik-oil"

export type MalikModelDefinition = {
  id: MalikModelId
  label: string
  description: string
  tier: MalikModelTier
  provider: MalikModelProvider
  providerModel: string
  capabilities: readonly ("text" | "vision" | "code" | "tools" | "reasoning")[]
  brand: MalikModelBrand
  access?: RouterCatalogAccess
  hidden?: boolean
  autoEligible?: boolean
}

const MALIK_MODEL_STORAGE_KEY = "malik_selected_model_v5"

function inferCapabilities(providerModel: string): MalikModelDefinition["capabilities"] {
  const value = providerModel.toLowerCase()
  const vision = /(?:omni|\bvl\b|-vl-|vision|gemini)/i.test(value)
  return vision
    ? ["text", "vision", "code", "tools", "reasoning"]
    : ["text", "code", "tools", "reasoning"]
}

const ROUTER_TEXT_MODELS: MalikModelDefinition[] = ROUTER_TEXT_CATALOG.map((entry) => ({
  id: `router:${entry.provider}:${entry.providerModel}`,
  label: entry.label,
  description: `${entry.provider === "xkiro" ? "xKiro" : entry.provider === "llm7" ? "LLM7" : "NaraRouter"} · MalikAI Plus`,
  // Only MalikLLM MAX is free. Every model it combines can still be chosen
  // on its own with MalikAI Plus.
  tier: "pro",
  provider: entry.provider,
  providerModel: entry.providerModel,
  capabilities: inferCapabilities(entry.providerModel),
  brand: entry.brand,
  access: entry.access,
  autoEligible: entry.autoEligible,
}))

const LLM7_DEFAULT_MODEL: MalikModelDefinition = {
  id: "router:llm7:default",
  label: "LLM7 Default",
  description: "LLM7 · dynamic router",
  tier: "pro",
  provider: "llm7",
  providerModel: "default",
  capabilities: ["text", "code", "tools", "reasoning"],
  brand: "router",
  access: "free",
  autoEligible: true,
}

const legacy = (
  id: string,
  label: string,
  provider: MalikModelProvider,
  providerModel: string,
  brand: MalikModelBrand,
  capabilities: MalikModelDefinition["capabilities"],
): MalikModelDefinition => ({
  id, label, provider, providerModel, brand, capabilities,
  description: "Internal fallback", tier: "free", hidden: true, autoEligible: true,
})

const LEGACY_INTERNAL_MODELS: MalikModelDefinition[] = [
  legacy("malik-coder-32b", "MalikCoder 1.0", "malik-orchestrator", "MalikCoder-1.0", "malik", ["text", "code", "tools", "reasoning"]),
  legacy("malik-bonsai-27b", "Ternary-Bonsai-27B", "together", "Prism-ML/Ternary-Bonsai-27B", "router", ["text", "vision", "code", "tools", "reasoning"]),
  legacy("malik-glm-47-flash", "GLM-4.7-Flash", "cloudflare", "@cf/zai-org/glm-4.7-flash", "zai", ["text", "code", "tools", "reasoning"]),
  legacy("malik-gemma-4-26b", "Gemma 4 26B A4B IT", "cloudflare", "@cf/google/gemma-4-26b-a4b-it", "google", ["text", "vision", "code", "tools", "reasoning"]),
  legacy("malik-nemotron-3-120b", "NVIDIA Nemotron 3 Super 120B-A12B", "cloudflare", "@cf/nvidia/nemotron-3-120b-a12b", "nvidia", ["text", "code", "tools", "reasoning"]),
  legacy("malik-deepseek-v41", "DeepSeek V4.1 Flash", "deepseek", "deepseek-flash", "deepseek", ["text", "vision", "code", "tools", "reasoning"]),
  legacy("nvidia-nemotron-ultra-550b", "NVIDIA Nemotron 3 Ultra 550B", "nemotron-openrouter", "nvidia/nemotron-3-ultra-550b-a55b:free", "nvidia", ["text", "code", "tools", "reasoning"]),
  legacy("malik-qwen-397b", "Qwen3.5-397B-A17B", "modelscope", "Qwen/Qwen3.5-397B-A17B", "qwen", ["text", "vision", "code", "tools", "reasoning"]),
  legacy("malik-reason-753b", "GLM-5.2", "modelscope", "ZhipuAI/GLM-5.2", "zai", ["text", "code", "tools", "reasoning"]),
  legacy("malik-core-300b", "ERNIE 4.5 300B-A47B-PT", "modelscope", "PaddlePaddle/ERNIE-4.5-300B-A47B-PT", "baidu", ["text", "code", "reasoning"]),
  legacy("malik-flash-53", "GLM-5.3", "aihubmix", "coding-glm-5.3-free", "zai", ["text", "code", "tools", "reasoning"]),
  legacy("malik-vision-k3", "Kimi K3", "aihubmix", "coding-kimi-k3-free", "kimi", ["text", "vision", "code", "tools", "reasoning"]),
  legacy("malik-20b", "GPT-OSS 20B", "groq", "openai/gpt-oss-20b", "openai", ["text", "reasoning"]),
  legacy("malik-fast-120b", "GPT-OSS 120B", "cerebras", "gpt-oss-120b", "openai", ["text", "code", "tools", "reasoning"]),
  legacy("malik-27b", "Qwen3.8-27B", "groq", "qwen/qwen3.8-27b", "qwen", ["text", "vision", "code", "tools", "reasoning"]),
  legacy("malik-8b", "Llama 3.1 8B Instruct Fast", "cloudflare", "@cf/meta/llama-3.1-8b-instruct-fast", "meta", ["text"]),
  legacy("malik-30b", "Qwen3-30B-A3B", "cloudflare", "@cf/qwen/qwen3-30b-a3b-fp8", "qwen", ["text", "reasoning"]),
  legacy("malik-vision-26b", "Gemma 4 26B A4B IT", "cloudflare", "@cf/google/gemma-4-26b-a4b-it", "google", ["text", "vision", "tools", "reasoning"]),
  legacy("malik-70b", "Llama 3.3 70B Instruct", "cloudflare", "@cf/meta/llama-3.3-70b-instruct-fp8-fast", "meta", ["text"]),
  legacy("malik-120b", "GPT-OSS 120B", "groq", "openai/gpt-oss-120b", "openai", ["text", "tools", "reasoning"]),
  legacy("malik-agent-120b", "NVIDIA Nemotron 3 Super 120B-A12B", "cloudflare", "@cf/nvidia/nemotron-3-120b-a12b", "nvidia", ["text", "tools", "reasoning"]),
]

/**
 * Preview disabled by default: do not expose a "free" cloud model before
 * a per-user isolated browser worker is provisioned and verified.
 */
export const MALIK_FLASH_PREVIEW_ENABLED = process.env.NEXT_PUBLIC_MALIK_FLASH_PREVIEW === "1"

export const MALIK_FLASH_MODEL: MalikModelDefinition = {
  id: "malik-flash",
  label: "MalikLLM Flash",
  description: "Бесплатно · быстрые ответы, поиск и анализ фото",
  tier: "free",
  provider: "malik-browser-bridge",
  providerModel: "google-ai-mode-browser",
  capabilities: ["text", "vision", "tools", "reasoning"],
  brand: "malik",
  access: "free",
  autoEligible: false,
}

export const MALIK_MAX_MODEL: MalikModelDefinition = {
  id: "malik-max",
  label: "MalikLLM MAX",
  description: "Бесплатно · все модели и API в одной",
  tier: "free",
  provider: "malik-orchestrator",
  providerModel: "auto",
  capabilities: ["text", "vision", "code", "tools", "reasoning"],
  brand: "malik",
  access: "free",
  autoEligible: true,
}

/**
 * Dedicated Google AI Studio pool. These entries intentionally keep Google's
 * official public names instead of being relabeled as Malik models. They sit
 * directly below MalikLLM MAX in the selector and use GOOGLE_AI_POOL_API_KEY.
 */
export const GOOGLE_AI_POOL_MODELS: readonly MalikModelDefinition[] = [
  {
    id: "google-ai:gemini-3.6-flash",
    label: "Gemini 3.6 Flash",
    description: "Google Gemini · fast text + code",
    tier: "pro",
    provider: "google-ai",
    providerModel: "gemini-3.6-flash",
    capabilities: ["text", "code", "tools", "reasoning"],
    brand: "google",
    access: "free",
    autoEligible: false,
  },
  {
    id: "google-ai:gemini-3.5-flash",
    label: "Gemini 3.5 Flash",
    description: "Google Gemini · text + code",
    tier: "pro",
    provider: "google-ai",
    providerModel: "gemini-3.5-flash",
    capabilities: ["text", "code", "tools", "reasoning"],
    brand: "google",
    access: "free",
    autoEligible: false,
  },
  {
    id: "google-ai:gemma-4-26b-a4b-it",
    label: "Gemma 4 26B MoE IT",
    description: "Google Gemma · fast open model",
    tier: "pro",
    provider: "google-ai",
    providerModel: "gemma-4-26b-a4b-it",
    capabilities: ["text", "code", "reasoning"],
    brand: "google",
    access: "free",
    autoEligible: false,
  },
  {
    id: "google-ai:gemma-4-31b-it",
    label: "Gemma 4 31B IT",
    description: "Google Gemma · larger open model",
    tier: "pro",
    provider: "google-ai",
    providerModel: "gemma-4-31b-it",
    capabilities: ["text", "code", "reasoning"],
    brand: "google",
    access: "free",
    autoEligible: false,
  },
  {
    id: "google-ai:gemini-3-flash-preview",
    label: "Gemini 3 Flash Preview",
    description: "Google Gemini · preview",
    tier: "pro",
    provider: "google-ai",
    providerModel: "gemini-3-flash-preview",
    capabilities: ["text", "code", "tools", "reasoning"],
    brand: "google",
    access: "free",
    autoEligible: false,
  },
  {
    id: "google-ai:gemini-flash-lite-latest",
    label: "Gemini Flash Lite Latest",
    description: "Google Gemini · lightweight fallback",
    tier: "pro",
    provider: "google-ai",
    providerModel: "gemini-flash-lite-latest",
    capabilities: ["text", "code", "tools"],
    brand: "google",
    access: "free",
    autoEligible: false,
  },
]

/** Dedicated OpenRouter model, without replacing the shared provider key. */
export const LING_3_1_FLASH_MODEL: MalikModelDefinition = {
  id: "ling-3.1-flash",
  label: "Ling 3.1 Flash 560B",
  description: "InclusionAI · OpenRouter · reasoning",
  tier: "pro",
  provider: "ling-openrouter",
  providerModel: "inclusionai/ling-3.1-flash",
  capabilities: ["text", "code", "tools", "reasoning"],
  brand: "ling",
  access: "free",
  autoEligible: false,
}

/** Public beta petroleum expert ensemble, not a trillion-parameter foundation model. */
export const MALIK_OIL_1TB_MODEL: MalikModelDefinition = {
  id: "malik-oil-1tb",
  label: "Malik Oil 1TB",
  description: "Нефть · Ling 560B + NVIDIA 550B + MalikLLM MAX",
  tier: "free",
  provider: "malik-oil-ensemble",
  providerModel: "ensemble:ling-3.1-flash+nemotron-3-ultra-550b+malik-max",
  capabilities: ["text", "code", "tools", "reasoning"],
  brand: "malik-oil",
  access: "free",
  autoEligible: false,
}

/** Dedicated multi-provider Turbo; never a lane in MAX's automatic pool. */
export const MALIK_TURBO_MODEL: MalikModelDefinition = {
  id: "malik-turbo",
  label: "MalikLLM Turbo",
  description: "Бесплатно · быстрый чат, код, анализ и глубокие рассуждения",
  tier: "free",
  provider: "malik-turbo-ensemble",
  providerModel: "turbo",
  capabilities: ["text", "vision", "code", "reasoning"],
  brand: "malik",
  access: "free",
  autoEligible: false,
}

export const MALIK_MODELS: readonly MalikModelDefinition[] = [
  MALIK_MAX_MODEL,
  MALIK_TURBO_MODEL,
  ...(MALIK_FLASH_PREVIEW_ENABLED ? [MALIK_FLASH_MODEL] : []),
  MALIK_OIL_1TB_MODEL,
  ...GOOGLE_AI_POOL_MODELS,
  LING_3_1_FLASH_MODEL,
  ...ROUTER_TEXT_MODELS,
  LLM7_DEFAULT_MODEL,
  ...LEGACY_INTERNAL_MODELS,
]

export const PUBLIC_MALIK_MODELS = MALIK_MODELS.filter((model) => !model.hidden)
// MAX is the default; Flash is also available on Free.
export const DEFAULT_MALIK_MODEL_ID: MalikModelId = "malik-max"

export function selectsMalikFlash(body: { model?: unknown; modelId?: unknown } | null | undefined) {
  return (body?.model || body?.modelId) === "malik-flash"
}

/**
 * The Google AI Mode browser integration behind Flash. It is a second switch on
 * top of the preview: while it is off, Flash is answered by the native MALIKII
 * engines, exactly as before the worker existed, so the model stays usable.
 * The browser and the server read the same flag, so they never disagree about
 * which kind of request a Flash turn is.
 */
export const MALIK_FLASH_BROWSER_ENABLED = MALIK_FLASH_PREVIEW_ENABLED && process.env.NEXT_PUBLIC_MALIK_FLASH_BROWSER === "1"

/**
 * The model the native engines run for a selection. Flash has no engine of its
 * own: whatever reaches a native engine under its name is answered by the MAX
 * orchestrator. That is every Flash turn while the Google integration is off,
 * and a request that names no model while Flash is the default. A turn for the
 * Google integration is taken by the chat route before any native engine runs.
 */
export function nativeMalikEngineId(modelId: MalikModelId): MalikModelId {
  return modelId === "malik-flash" ? "malik-max" : modelId
}

/** True when a turn with this model goes through the Google browser integration. */
export function usesMalikFlashBrowser(modelId: unknown): boolean {
  return modelId === "malik-flash" && MALIK_FLASH_BROWSER_ENABLED
}
export const FREE_MALIK_MODELS = PUBLIC_MALIK_MODELS.filter((model) => model.tier === "free")
export const PRO_MALIK_MODELS = PUBLIC_MALIK_MODELS.filter((model) => model.tier === "pro")

const ROUTER_AUTO_IDS = ROUTER_AUTO_TEXT_CATALOG.map((entry) => `router:${entry.provider}:${entry.providerModel}`)
const LEGACY_AUTO_IDS = LEGACY_INTERNAL_MODELS
  .filter((model) => model.provider !== "malik-orchestrator")
  .map((model) => model.id)
export const MAX_ROUTER_MODEL_IDS: readonly MalikModelId[] = [
  ...ROUTER_AUTO_IDS,
  LLM7_DEFAULT_MODEL.id,
  ...LEGACY_AUTO_IDS,
]

export function isMalikModelId(value: unknown): value is MalikModelId {
  return typeof value === "string" && MALIK_MODELS.some((model) => model.id === value)
}

export function getMalikModel(modelId: MalikModelId): MalikModelDefinition {
  const model = MALIK_MODELS.find((candidate) => candidate.id === modelId)
  if (!model) throw new Error(`Unknown Malik model: ${modelId}`)
  return model
}

export function hasMalikProAccess(plan: AIPlan | string | null | undefined): boolean {
  return plan === "pro" || plan === "ultra" || plan === "owner"
}

export function canUseMalikModel(modelId: MalikModelId, plan: AIPlan | string | null | undefined): boolean {
  if (!isMalikModelId(modelId)) return false
  const model = getMalikModel(modelId)
  return model.hidden === true || model.tier === "free" || hasMalikProAccess(plan)
}

export function loadMalikModelSelection(): MalikModelId {
  if (typeof window === "undefined") return DEFAULT_MALIK_MODEL_ID
  try {
    const saved = window.localStorage.getItem(MALIK_MODEL_STORAGE_KEY)
    return isMalikModelId(saved) && !getMalikModel(saved).hidden ? saved : DEFAULT_MALIK_MODEL_ID
  } catch {
    return DEFAULT_MALIK_MODEL_ID
  }
}

export function saveMalikModelSelection(modelId: MalikModelId): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(MALIK_MODEL_STORAGE_KEY, modelId)
  } catch {
    // Storage is a preference only.
  }
}
