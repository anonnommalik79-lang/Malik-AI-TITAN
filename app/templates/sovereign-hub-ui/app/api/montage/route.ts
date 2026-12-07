import { mkdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import { resolveMediaUser } from "@/lib/media/request"
import { isValidMediaAssetId } from "@/lib/media/asset-store"
import { montageRuntime, projectRoot } from "@/lib/media/montage-pipeline"
import { cancelMontageJob, findMontageJob, publicMontageJob, submitMontageJob } from "@/lib/media/montage-queue"
import { MONTAGE_LIMITS, sniffMontageFile } from "@/lib/media/montage-files"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

const headers = { "Cache-Control": "private, no-store" }
const json = (error: string, status: number, code?: string) => Response.json({ ok: false, error, code }, { status, headers })

async function owned(req: Request) {
  const user = await resolveMediaUser(req)
  if (!user.authenticated) return { response: json("Войдите в аккаунт.", 401) }
  const id = new URL(req.url).searchParams.get("job")
  const job = id && isValidMediaAssetId(id) ? findMontageJob(id, user.userId) : undefined
  return job ? { job } : { response: json("Задача монтажа недоступна.", 404) }
}

export async function GET(req: Request) {
  if (new URL(req.url).searchParams.has("job")) {
    const found = await owned(req)
    return found.job ? Response.json(publicMontageJob(found.job), { headers }) : found.response
  }
  const ready = Boolean(await montageRuntime())
  return Response.json({ ok: ready, engine: "Malik Montage", runtimeReady: ready, limits: MONTAGE_LIMITS }, { status: ready ? 200 : 503, headers })
}

export async function DELETE(req: Request) {
  if (req.headers.get("sec-fetch-site") === "cross-site") return json("Forbidden", 403)
  const found = await owned(req)
  if (!found.job) return found.response
  cancelMontageJob(found.job)
  return Response.json(publicMontageJob(found.job), { headers })
}

export async function POST(req: Request) {
  if (req.headers.get("sec-fetch-site") === "cross-site") return json("Forbidden", 403)
  if (process.env.MALIK_MONTAGE_ENABLED === "0") return json("Монтаж временно отключён.", 503)
  const user = await resolveMediaUser(req)
  if (!user.authenticated || user.userId === "guest") return json("Войдите в аккаунт, чтобы монтировать видео.", 401)
  const type = req.headers.get("content-type") || ""
  if (!/^multipart\/form-data\s*;/iu.test(type)) return json("Ожидается multipart/form-data.", 415)
  const declared = Number(req.headers.get("content-length") || 0)
  if (declared > MONTAGE_LIMITS.totalBytes + 64_000) return json(`Все файлы вместе — до ${Math.round(MONTAGE_LIMITS.totalBytes / 1e6)} МБ.`, 413, "MONTAGE_TOO_LARGE")
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return json("Не удалось прочитать запрос.", 400)
  }
  const request = String(form.get("request") || "").trim()
  const requestId = String(form.get("requestId") || "")
  const projectId = String(form.get("projectId") || "") || undefined
  if (!request || request.length > 2000) return json("Опишите ролик (до 2000 символов).", 400)
  if (!isValidMediaAssetId(requestId)) return json("Некорректный идентификатор запроса.", 400)
  if (projectId && !isValidMediaAssetId(projectId)) return json("Некорректный проект.", 400)
  const files = form.getAll("files").filter((item): item is File => typeof item !== "string")
  if (files.length > MONTAGE_LIMITS.files) return json(`До ${MONTAGE_LIMITS.files} файлов за раз.`, 400)
  const total = files.reduce((sum, file) => sum + file.size, 0)
  if (total > MONTAGE_LIMITS.totalBytes) return json(`Все файлы вместе — до ${Math.round(MONTAGE_LIMITS.totalBytes / 1e6)} МБ.`, 413, "MONTAGE_TOO_LARGE")
  if (!await montageRuntime()) return json("Движок монтажа сейчас недоступен.", 503)
  const incoming = join(/* turbopackIgnore: true */ projectRoot(), "incoming", randomUUID())
  const uploads = []
  try {
    await mkdir(incoming, { recursive: true, mode: 0o700 })
    for (const [index, file] of files.entries()) {
      const bytes = Buffer.from(await file.arrayBuffer())
      const kind = sniffMontageFile(bytes)
      if (!kind) {
        await rm(incoming, { recursive: true, force: true })
        return json(`Файл «${file.name.slice(0, 60)}» не похож на фото (JPEG, PNG, WebP) или видео (MP4, MOV, WebM).`, 415, "MONTAGE_FORMAT")
      }
      const limit = kind.kind === "image" ? MONTAGE_LIMITS.imageBytes : MONTAGE_LIMITS.videoBytes
      if (bytes.length > limit) {
        await rm(incoming, { recursive: true, force: true })
        return json(`Файл «${file.name.slice(0, 60)}» больше ${Math.round(limit / 1e6)} МБ.`, 413, "MONTAGE_TOO_LARGE")
      }
      const path = join(/* turbopackIgnore: true */ incoming, `${index}.${kind.ext}`)
      await writeFile(path, bytes, { mode: 0o600 })
      uploads.push({ path, kind: kind.kind, mime: kind.mime, name: file.name.slice(0, 120) })
    }
  } catch {
    await rm(incoming, { recursive: true, force: true }).catch(() => {})
    return json("Не удалось сохранить файлы.", 500)
  }
  const result = submitMontageJob({ request, uploads, projectId }, user, requestId, incoming)
  if (result.error) {
    await rm(incoming, { recursive: true, force: true }).catch(() => {})
    if (result.error === "QUOTA") return json("Предыдущий монтаж ещё идёт или только что закончился — попробуйте через пару минут.", 429, "MONTAGE_QUOTA")
    if (result.error === "BUSY") return Response.json({ ok: false, code: "MONTAGE_BUSY", error: "Очередь монтажа заполнена." }, { status: 429, headers: { ...headers, "Retry-After": "10" } })
    return json("Идентификатор уже занят.", 409)
  }
  return Response.json(publicMontageJob(result.job), { status: 202, headers })
}
