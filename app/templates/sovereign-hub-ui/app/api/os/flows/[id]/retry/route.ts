import { retryFlow } from "@/lib/os/executor"
import { OsToolError } from "@/lib/os/failures"
import { flowView, osError, osJson, osOwner, requireSignedIn } from "@/lib/os/http"
import { serverToolDeps } from "@/lib/os/runtime"
import { readJsonBodyLimited, RequestSafetyError } from "@/lib/server/request-safety"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type RouteContext = { params: Promise<{ id: string }> }

/** Runs a failed step again (or every failed step, or an interrupted flow). */
export async function POST(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params
    const owner = await osOwner(request)
    requireSignedIn(owner)
    const body = await readJsonBodyLimited<unknown>(request, 4 * 1024)
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => key !== "taskId")) {
      throw new OsToolError("INVALID_REQUEST", "Неверный формат запроса на повтор.", { retryable: false })
    }
    const rawTaskId = (body as Record<string, unknown>).taskId
    if (Object.hasOwn(body, "taskId") && (typeof rawTaskId !== "string" || !/^[\w.-]{3,120}$/.test(rawTaskId))) {
      throw new OsToolError("INVALID_REQUEST", "Неверный идентификатор шага.", { retryable: false })
    }
    const taskId = typeof rawTaskId === "string" ? rawTaskId : undefined
    const flow = await retryFlow(owner.userId, id, owner, serverToolDeps(), taskId)
    if (!flow) throw new OsToolError("NOT_FOUND", "Задача не найдена.", { retryable: false })
    return osJson({ ok: true, flow: flowView(flow) })
  } catch (error) {
    if (error instanceof RequestSafetyError) return osJson({ ok: false, code: error.code, error: error.message, retryable: false, action: "none" }, error.status)
    return osError(error)
  }
}
