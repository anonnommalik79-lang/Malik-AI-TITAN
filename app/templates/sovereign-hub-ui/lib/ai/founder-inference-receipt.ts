import { normalizeProviderTokenUsage, type MalikTokenUsage, type MalikModelFallback } from "./token-telemetry"

export type FounderSpecialist = {
  lane: string
  state: "running" | "completed" | "failed" | "cancelled" | "interrupted"
  provider?: string
  model?: string
  retries?: number
  status?: number
  durationMs?: number
  usage?: MalikTokenUsage
}
export type FounderInferenceReceipt = {
  requestedModelId?: string
  selectedModelId?: string
  generationId?: string
  usage?: MalikTokenUsage
  modelFallback?: MalikModelFallback
  specialists?: FounderSpecialist[]
  incomplete?: boolean
}
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined
// Only identifier-shaped, bounded server metadata. Never persist prompts, tool input or reasoning here.
const id = (value: unknown) => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,159}$/u.test(value) ? value : undefined
const count = (value: unknown, max: number) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : undefined
const lanes = new Set(["chat", "code", "science", "vision", "expert", "physics", "backup"])
const states = new Set(["running", "completed", "failed", "cancelled", "interrupted"])

export function normalizeFounderInference(value: unknown): FounderInferenceReceipt | undefined {
  const source = record(value)
  if (!source) return
  const execution = record(source.execution)
  const rawSteps = Array.isArray(source.specialists) ? source.specialists : Array.isArray(execution?.steps) ? execution.steps : []
  const specialists: FounderSpecialist[] = []
  for (const raw of rawSteps.slice(-80)) {
    const step = record(raw)
    if (!step) continue
    const lane = id(step.lane) || (typeof step.tool === "string" && step.tool.startsWith("turbo.") ? step.tool.slice(6) : undefined)
    if (!lane || !lanes.has(lane) || typeof step.state !== "string" || !states.has(step.state)) continue
    let result = step
    if (typeof step.output === "string" && step.output.length <= 4000) {
      try { result = record(JSON.parse(step.output)) || {} } catch { result = {} }
    }
    const startedAt = count(step.startedAt, Number.MAX_SAFE_INTEGER)
    const endedAt = count(step.endedAt, Number.MAX_SAFE_INTEGER)
    const durationMs = startedAt !== undefined && endedAt !== undefined && endedAt >= startedAt ? count(endedAt - startedAt, 86_400_000) : count(step.durationMs, 86_400_000)
    specialists.push({
      lane, state: step.state as FounderSpecialist["state"],
      provider: id(result.provider), model: id(result.model), retries: count(result.retries, 20),
      status: typeof result.status === "number" && result.status >= 100 ? count(result.status, 599) : undefined,
      durationMs, usage: normalizeProviderTokenUsage(result.usage),
    })
  }
  const f = record(source.modelFallback)
  const requestedModelId = id(source.requestedModelId)
  const selectedModelId = id(source.selectedModelId)
  const generationId = id(source.generationId) || id(execution?.id)
  const usage = normalizeProviderTokenUsage(source.usage)
  const modelFallback = f && id(f.requestedModelId) && id(f.actualProvider) && id(f.actualModel)
    ? { requestedModelId: id(f.requestedModelId)!, actualProvider: id(f.actualProvider)!, actualModel: id(f.actualModel)! } : undefined
  const incomplete = source.incomplete === true || Boolean(record(source.incomplete))
  if (!requestedModelId && !selectedModelId && !generationId && !usage && !modelFallback && !specialists.length && !incomplete) return
  return { requestedModelId, selectedModelId, generationId, usage, modelFallback, specialists: specialists.length ? specialists : undefined, incomplete: incomplete || undefined }
}
