import { applyFreeModeRequest } from "@/lib/ai/free-mode"
import { providersForTask } from "@/lib/ai/providers"
import { checkUsageLimit, recordChatUsage } from "@/lib/limits/rate-limit"
import { boundedCompletion } from "@/lib/media/motion-storyboard"
import type { RequestEntitlement } from "@/lib/server/request-entitlement"

export const DIRECTOR = `You direct original motion design for Malik AI. Return only JSON { "plan": { "title": "...", "aspect": "9:16", "fps": 30, "totalFrames": 450, "scenes": [{ "id": "s1", "title": "...", "direction": "...", "engine": "canvas", "startFrame": 0, "endFrame": 450, "previewFrame": 110 }] }, "changed": ["s1"] }.
Use the user's language and requested settings. Each scene has a contiguous frame range [startFrame,endFrame). Use 2-4 distinct scenes by default, with detailed visual direction: actual subjects, composition, camera, palette, on-screen copy, movement and how to enter/exit each shot. Choose a representative previewFrame with the most on-screen action. Choose canvas for vector animation, illustrations, infographics or typography; choose three for true 3D, orbiting cameras, meshes and lights. Prefer a deliberate visual story with a clear opening, evolution and conclusion. No asset URLs or stock placeholders. Silent video. On a revision include the full plan, reuse unchanged scenes verbatim with their IDs, and mark only scenes whose drawing instructions must change. Preserve dimensions and timing unless the user asks to change them. For a new plan mark every scene as changed.`

export const ANIMATOR = `You write original, performant motion graphics in JavaScript for Malik AI. Return only JSON {"code":{"s1":"...scene setup... return function render(t) { ... };"}}, with exactly the requested scene IDs. Each string is the body of a strict function receiving {ctx, width, height, duration, scene, h, THREE, renderer}. You may destructure this from api. Return a synchronous render(t), where t is local seconds within the scene. Store geometries, gradients or precomputed arrays in setup. Every frame must set its complete state as a function of t, with no incremental animation, wall clocks, timers, Math.random, imports, async, network or DOM. The worker clears ctx before any frame, uses physical pixel coordinates, and clips to the frame.
The canvas engine has a 2D ctx. For the three engine, create your own THREE.Scene and THREE.PerspectiveCamera, use supplied renderer.render(scene, camera), and use ctx as the transparent HUD above the 3D image. The renderer already exists, can render offscreen and may not be resized or recreated. Put camera poses and object transforms directly under t. Use light, depth, shadow, layered details and dynamic composition that are specific to the scene. Do not rely on any external fonts or images. Use smaller geometry and reuse materials and buffers.
Helpers h: clamp(x, min=0, max=1), mix(a,b,t), ease(t), spring(t), seed(number) returns a seeded random function (sample during setup only), text(value,x,y,{size,color,align,weight,glow,maxWidth}) uses y baseline and reports the actual ink bounds, type(value,progress), gradient(x0,y0,x1,y1,stops) returns a CanvasGradient (stops are [[offset,color],...]), grain(seed, opacity), vignette(strength), particles(count,seed) returns preallocated {x,y,size,phase} in [0,1], parallax(x,offset,depth), camera(camera,position,lookAt) uses 3-number arrays, transition(kind,progress,target) supports crossfade/wipe/zoom-blur from the current canvas to a CSS color, an OffscreenCanvas or an ImageBitmap, safe gives {left,top,right,bottom} pixel coordinates. For vertically oriented screens keep all meaningful text above the TikTok bottom controls, to the left of the right controls, and inside safe. Prefer title lines within 75% of frame width. Use generated illustrations and motion throughout instead of slides of text on a black background. For corrections return only requested scenes, incorporate the reported defects, and preserve unrelated scene code.`

export function readModelJson(raw: string) {
  try {
    return JSON.parse(raw.trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, ""))
  } catch {
    return null
  }
}

export async function completeVideoModel<T>(options: {
  system: string
  input: unknown
  account: RequestEntitlement
  signal: AbortSignal
  maxTokens: number
  validate: (raw: unknown) => T | null
}): Promise<{ value: T } | { error: "rate" | "model" }> {
  const { account, maxTokens, signal } = options
  const rate = await checkUsageLimit({ ...account, task: "chat", allowLocalChatLimit: true })
  if (!rate.ok) return { error: "rate" }

  const prompt = JSON.stringify(options.input)
  const request = applyFreeModeRequest({
    task: "chat",
    prompt,
    userId: account.userId,
    plan: account.plan,
    maxTokens,
    temperature: 0.35,
    messages: [{ role: "system", content: options.system }, { role: "user", content: prompt }],
    metadata: { lane: "code-video", requestedKind: "animation-code" },
  })
  const allowed = request.metadata?.allowedProviders as string[] | undefined
  const candidates = providersForTask("chat", undefined, allowed).filter(provider => provider.healthCheck().configured)
  const order = ["gemini", "aihubmix", "modelscope", "groq", "mistral", "openrouter", "cerebras"]
  const rank = (id: string) => order.includes(id) ? order.indexOf(id) : order.length
  candidates.sort((a, b) => rank(a.id) - rank(b.id))

  for (const provider of candidates.slice(0, 3)) {
    signal.throwIfAborted()
    const attempt = AbortSignal.any([signal, AbortSignal.timeout(22_000)])
    const result = await boundedCompletion(provider.sendMessage({ ...request, signal: attempt }), attempt).catch(() => null)
    if (!result?.success || typeof result.output !== "string") continue
    const usage = result.usage
    await recordChatUsage(account.userId, account.plan, "chat", Number(usage?.total_tokens || usage?.totalTokens || 0)).catch(() => {})
    const value = options.validate(readModelJson(result.output))
    if (value !== null) return { value }
  }
  return { error: "model" }
}
