import { acquireMotionSlot } from "@/lib/media/motion-runtime"
import { resolveMediaUser } from "@/lib/media/request"
import { editUploadedVideo, readVideoEdit } from "@/lib/media/video-editor"
import { RequestSafetyError } from "@/lib/server/request-safety"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 90
const cache = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }
const fail = (status: number, code: string, error: string) => Response.json({ ok: false, code, error }, { status, headers: cache })

export async function POST(req: Request) {
  if (req.headers.get("sec-fetch-site") === "cross-site") return fail(403, "VIDEO_EDIT_FORBIDDEN", "Запрос с другого сайта запрещён.")
  const user = await resolveMediaUser(req)
  if (!user.authenticated || user.userId === "guest") return fail(401, "AUTH_REQUIRED", "Войдите в аккаунт Malik AI для монтажа.")
  // Acquire before buffering, so parallel uploads cannot exhaust heap.
  const release = acquireMotionSlot()
  if (!release) return fail(429, "VIDEO_EDIT_BUSY", "Движок занят. Повторите через несколько секунд.")
  try {
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(80_000)])
    signal.throwIfAborted()
    const data = await editUploadedVideo(await readVideoEdit(req, signal), signal)
    signal.throwIfAborted()
    return new Response(new Uint8Array(data), {
      headers: { ...cache, "Content-Type": "video/mp4", "Content-Length": String(data.length),
        "Content-Disposition": "attachment; filename=malik-edit.mp4" },
    })
  } catch (error) {
    if (req.signal.aborted) return fail(499, "VIDEO_EDIT_CANCELLED", "Монтаж отменён.")
    if (error instanceof RequestSafetyError) return fail(error.status, error.code, error.message)
    return fail(503, "VIDEO_EDIT_FAILED", "Монтаж не завершён. Повторите попытку.")
  } finally {
    release()
  }
}
