/**
 * Malik Montage planner: an LLM from the shared provider pool writes ONLY an
 * EDL (JSON). It is validated with zod and repaired; when no planner answers,
 * the local template montage is used instead.
 */
import { providersForTask } from "@/lib/ai/providers"
import { applyFreeModeRequest } from "@/lib/ai/free-mode"
import { checkUsageLimit, recordChatUsage } from "@/lib/limits/rate-limit"
import type { AIPlan, AIResponse } from "@/lib/ai/types"
import type { MontageBrief } from "./montage-brief"
import { GRADES, MOODS, MOVES, SFX, TEXT_STYLES, TRANSITIONS, localMontageEdl, parseMontageEdl, repairMontageEdl,
  type MontageEdl, type MontageUpload } from "./montage-edl"

const PROVIDERS = ["cerebras", "groq", "gemini", "mistral", "aihubmix", "modelscope", "openrouter"]
const MODELS: Record<string, string> = {
  cerebras: "gpt-oss-120b", groq: "openai/gpt-oss-20b", gemini: "gemini-flash-latest",
  mistral: "mistral-small-latest", aihubmix: "coding-glm-5.3-free", openrouter: "openrouter/free",
}

export const MONTAGE_DIRECTOR = `You are the lead editor of Malik Montage. You cut TikTok/YouTube videos and Apple/OpenAI-style promos.
Return ONE JSON object only: an edit decision list (EDL). Never write code, never add keys outside the schema.
Schema:
{"title"?: string<=80, "style"?: string<=240 (one shared visual style appended to every generated shot so all shots match),
 "music"?: ${MOODS.map(v => `"${v}"`).join("|")}, "captions"?: "tiktok"|"minimal"|"none", "grade"?: ${GRADES.map(v => `"${v}"`).join("|")},
 "particles"?: "none"|"dust"|"sparks"|"snow"|"stars", "letterbox"?: boolean, "progress"?: boolean,
 "scenes": [ { "source": {"kind":"upload","index":int,"start"?:s,"end"?:s,"speed"?:0.25-4,"reverse"?:bool,"ramp"?:bool,"freeze"?:{"at":s,"hold":0.2-3},"fit"?:"smart"|"cover"|"blur_fill","keepAudio"?:bool}
              | {"kind":"generate","prompt":"one photorealistic shot description in English"} | {"kind":"title","background"?:"glow"|"space"},
    "duration": 0.8-14, "camera"?: ${MOVES.map(v => `"${v}"`).join("|")}, "strength"?: 0.02-0.3, "shake"?: bool,
    "text"?: {"title"?: <=60, "subtitle"?: <=90, "style"?: ${TEXT_STYLES.map(v => `"${v}"`).join("|")}, "position"?: "top"|"center"|"bottom", "counter"?: {"from":n,"to":n,"suffix"?:<=8}},
    "line"?: narrator sentence <=240 chars in the user's language, "transition"?: ${TRANSITIONS.map(v => `"${v}"`).join("|")} (into this scene), "transitionDuration"?: 0-1.2, "sfx"?: [${SFX.map(v => `"${v}"`).join(",")}] } ] }
Craft rules:
- Hook in the first 1-2 seconds (bold kinetic title, a punch-in, a striking shot). Structure: hook -> development -> twist -> payoff or call to action.
- One scene per narrator line; a line is a complete short sentence, ~2.3 words per second of its scene.
- Shorts/TikTok: a new shot every 2-4 s. Promos: calm 3-5 s shots, crossfade or dip_white, glow titles, generous negative space.
- Vary camera moves between consecutive shots. Use whip/zoom_punch/flash for energy, crossfade/dip_black/light_leak for mood, cut for jump cuts.
- whoosh on fast transitions, impact on hits, riser before a reveal.
- Generated shots: photorealistic, people fully and realistically rendered (faces, hands, full figures, never black silhouettes), one consistent style.
- Titles are short; never repeat the narrator line as a title. Use the user's language for every visible word and line.`

function describeUploads(uploads: MontageUpload[]) {
  if (!uploads.length) return "No uploads: generate every shot."
  return uploads.map((u, i) => {
    const parts = [`upload ${i}: ${u.kind}`]
    if (u.width && u.height) parts.push(`${u.width}x${u.height}`)
    if (u.duration) parts.push(`${u.duration.toFixed(1)}s`)
    if (u.kind === "video") parts.push(u.audio ? "has sound" : "no sound")
    if (u.energy?.length) {
      const step = u.energyStep || 1
      const peaks = u.energy.map((e, k) => [e, k * step] as const).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, at]) => at.toFixed(1) + "s")
      parts.push("most motion at " + peaks.join(", "))
    }
    if (u.silences?.length) parts.push(`${u.silences.length} pauses`)
    return parts.join(", ")
  }).join("\n")
}

function boundedCompletion(promise: Promise<AIResponse>, signal: AbortSignal): Promise<AIResponse> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error("Planner deadline"))
    signal.addEventListener("abort", abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
    if (signal.aborted) abort()
  })
}

export type MontagePlan = { edl: MontageEdl; mode: "ai" | "local"; fixes: string[] }

export async function planMontage(request: string, brief: MontageBrief, uploads: MontageUpload[], owner: { userId: string; plan: AIPlan },
  signal: AbortSignal): Promise<MontagePlan> {
  const local = (): MontagePlan => {
    const repaired = repairMontageEdl(localMontageEdl(brief, uploads), brief, uploads)
    return { edl: repaired.edl, mode: "local", fixes: repaired.fixes }
  }
  // Plain photo/video assembly needs no script: the template cut is immediate and reliable.
  const needsScript = !uploads.length || Boolean(brief.voice) || /сценари|script|сюжет|story|истори/iu.test(request)
  if (!needsScript) return local()
  const rate = await checkUsageLimit({ userId: owner.userId, plan: owner.plan, task: "chat", allowLocalChatLimit: true }).catch(() => ({ ok: false }))
  if (!rate.ok) return local()
  const query = [
    `User request: ${request}`,
    `Format ${brief.aspect}${brief.seconds ? `, about ${brief.seconds} s` : ""}, language ${brief.locale}, style ${brief.style}, music ${brief.music},`
      + ` captions ${brief.captions}, ${brief.voice ? `narration by a ${brief.voice.gender} voice (write a line for every scene)` : "no narration"}, ${brief.realism ? "photorealistic" : "any look"}.`,
    describeUploads(uploads),
  ].join("\n")
  const ai = applyFreeModeRequest({
    task: "chat", prompt: query, userId: owner.userId, plan: owner.plan, maxTokens: 4000, temperature: .35,
    messages: [{ role: "system", content: MONTAGE_DIRECTOR }, { role: "user", content: query }],
    metadata: { lane: "malik-montage-planner", requestedKind: "video-edl", motionJson: true },
  })
  const allowed = Array.isArray(ai.metadata?.allowedProviders) ? ai.metadata.allowedProviders as string[] : PROVIDERS
  const configured = providersForTask("chat", undefined, allowed)
    .filter(provider => PROVIDERS.includes(provider.id) && provider.healthCheck().configured)
    .sort((a, b) => PROVIDERS.indexOf(a.id) - PROVIDERS.indexOf(b.id))
    .slice(0, 3)
  for (const provider of configured) {
    if (signal.aborted) break
    const attempt = AbortSignal.any([signal, AbortSignal.timeout(22_000)])
    try {
      const result = await boundedCompletion(provider.sendMessage({ ...ai, model: MODELS[provider.id], signal: attempt, metadata: { ...ai.metadata, motionPlain: true } }), attempt)
      const edl = result.success && typeof result.output === "string" ? parseMontageEdl(result.output) : null
      if (!edl) {
        console.warn("[Malik Montage] planner returned an invalid EDL", provider.id)
        continue
      }
      if (brief.voice && !edl.scenes.some(scene => scene.line)) {
        console.warn("[Malik Montage] planner omitted the narration", provider.id)
        continue
      }
      const repaired = repairMontageEdl(edl, brief, uploads)
      const usage = result.usage || {}
      await recordChatUsage(owner.userId, owner.plan, "chat", Number(usage.total_tokens || usage.totalTokens || 0)).catch(() => {})
      console.info("[Malik Montage] planner validated", provider.id, repaired.edl.scenes.length, "scenes")
      return { edl: repaired.edl, mode: "ai", fixes: repaired.fixes }
    } catch {
      signal.throwIfAborted()
      console.warn("[Malik Montage] planner attempt failed", provider.id)
    }
  }
  return local()
}
