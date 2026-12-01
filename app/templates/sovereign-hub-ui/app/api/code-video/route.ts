import { z } from "zod"
import { requestedVideoSettings } from "@/lib/code-video/intent"
import { ANIMATOR, DIRECTOR, completeVideoModel } from "@/lib/code-video/model"
import { VIDEO_FPS, VIDEO_MAX_SECONDS, VIDEO_SIZES, codeSchema, designSchema, planSchema, projectSchema, validateDesign } from "@/lib/code-video/project"
import { resolveRequestEntitlement } from "@/lib/server/request-entitlement"
import { readJsonBodyLimited, RequestSafetyError } from "@/lib/server/request-safety"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const prompt = z.string().trim().min(2).max(6000)
const sceneIds = z.array(z.string().regex(/^s[1-8]$/)).min(1).max(8)
const input = z.discriminatedUnion("stage", [
  z.object({ stage: z.literal("plan"), prompt, previous: projectSchema.optional() }),
  z.object({ stage: z.literal("code"), prompt, plan: planSchema, ids: sceneIds, previous: codeSchema.optional() }),
  z.object({
    stage: z.literal("repair"), prompt, project: projectSchema,
    report: z.array(z.object({ id: z.string().regex(/^s[1-8]$/), issue: z.string().min(1).max(480) })).min(1).max(16),
  }),
])

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } })

export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return json({ error: "forbidden" }, 403)
  let body: unknown
  try {
    body = await readJsonBodyLimited(request, 400_000)
  } catch (error) {
    return json({ error: "input" }, error instanceof RequestSafetyError ? error.status : 400)
  }
  const parsed = input.safeParse(body)
  if (!parsed.success) return json({ error: "input" }, 400)
  const data = parsed.data
  const account = await resolveRequestEntitlement(request)
  const signal = request.signal
  try {
    if (data.stage === "plan") {
      const settings = requestedVideoSettings(data.prompt)
      const desired = {
        aspect: settings.aspect ?? data.previous?.plan.aspect ?? "9:16",
        totalFrames: settings.duration === undefined
          ? data.previous?.plan.totalFrames ?? 15 * VIDEO_FPS
          : Math.round(settings.duration * VIDEO_FPS),
      }
      if (desired.totalFrames < VIDEO_FPS || desired.totalFrames > VIDEO_MAX_SECONDS * VIDEO_FPS) return json({ error: "duration" }, 400)
      const result = await completeVideoModel({
        system: DIRECTOR, account, signal, maxTokens: 2400,
        input: { brief: data.prompt, required: desired, previousPlan: data.previous?.plan },
        validate: raw => {
          const design = designSchema.safeParse(raw)
          if (!design.success || design.data.plan.aspect !== desired.aspect || design.data.plan.totalFrames !== desired.totalFrames) return null
          return validateDesign(design.data, data.previous)
        },
      })
      return "value" in result ? json(result.value) : json(result, result.error === "rate" ? 429 : 503)
    }
    const plan = data.stage === "code" ? data.plan : data.project.plan
    const ids = [...new Set(data.stage === "code" ? data.ids : data.report.map(item => item.id))]
    if (ids.some(id => !plan.scenes.some(scene => scene.id === id))) return json({ error: "input" }, 400)
    const [width, height] = VIDEO_SIZES[plan.aspect]
    const previous = data.stage === "code" ? data.previous : data.project.code
    const result = await completeVideoModel({
      system: ANIMATOR, account, signal, maxTokens: 12_000,
      input: {
        brief: data.prompt, width, height, plan,
        renderOnly: ids,
        previousCode: previous && Object.fromEntries(ids.filter(id => Object.hasOwn(previous, id)).map(id => [id, previous[id]])),
        report: data.stage === "repair" ? data.report : undefined,
      },
      validate: raw => {
        const result = z.object({ code: codeSchema }).strict().safeParse(raw)
        if (!result.success || Object.keys(result.data.code).length !== ids.length || ids.some(id => !Object.hasOwn(result.data.code, id))) return null
        return result.data
      },
    })
    return "value" in result ? json(result.value) : json(result, result.error === "rate" ? 429 : 503)
  } catch {
    return json({ error: signal.aborted ? "cancelled" : "model" }, signal.aborted ? 499 : 503)
  }
}
