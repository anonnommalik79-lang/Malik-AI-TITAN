import { resolveMediaUser } from "@/lib/media/request"
import { acquireMotionSlot, motionRuntime, readMotionBody } from "@/lib/media/motion-runtime"
import { motionErrorMessage, motionQualityIssue, renderMotion, saveMotionVideo } from "@/lib/media/motion-pipeline"
import { cancelMotionJob, findMotionJob, motionCooldown, publicMotionJob, recordMotionCompletion, submitMotionJob } from "@/lib/media/motion-queue"
import { MOTION_HD_MAX_SECONDS, requestsMotionHd, type MotionQuality } from "@/lib/media/motion-quality"
import { MOTION_ASPECTS, motionAspect, motionBrief, lastVoiceRevision, selectMotionLocale, type MotionAspect, type MotionNarration } from "@/lib/media/motion-brief"
import { configuredMotionVoiceLocales } from "@/lib/media/motion-voice"
import { isValidMediaAssetId } from "@/lib/media/asset-store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 180

const kinds = new Set(["blackhole", "magnetar", "orbit", "football", "graphic"])
const cache = { "Cache-Control": "private, no-store" }
const json = (error: string, status: number) => Response.json({ ok: false, error }, { status, headers: cache })
const busy = () => Response.json({ ok: false, code: "MOTION_BUSY", error: "Очередь рендера заполнена." }, {
  status: 429, headers: { ...cache, "Retry-After": "5" },
})
const quota = () => json("Бесплатный рендер доступен раз в 10 минут.", 429)

async function readJob(req: Request) {
  const user = await resolveMediaUser(req)
  if (!user.authenticated) return { response: json("Войдите в аккаунт.", 401) }
  const id = new URL(req.url).searchParams.get("job")
  const job = id && isValidMediaAssetId(id) ? findMotionJob(id, user.userId) : undefined
  return job && id ? { job, id } : { response: json("Задача рендера недоступна.", 404) }
}

export async function GET(req: Request) {
  if (new URL(req.url).searchParams.has("job")) {
    const result = await readJob(req)
    return result.job ? Response.json(publicMotionJob(result.job, result.id), { headers: cache }) : result.response
  }
  const available = Boolean(await motionRuntime("motion"))
  return Response.json({
    ok: available, engine: "Malik Motion", runtimeReady: available,
    nativeHd: available && !motionQualityIssue("1080p", MOTION_HD_MAX_SECONDS),
    aspects: MOTION_ASPECTS,
    configuredNarrationLocales: available ? await configuredMotionVoiceLocales() : [],
    storage: "instance",
  }, {
    status: available ? 200 : 503, headers: cache,
  })
}

export async function DELETE(req: Request) {
  if (req.headers.get("sec-fetch-site") === "cross-site") return json("Forbidden", 403)
  const result = await readJob(req)
  if (!result.job) return result.response
  cancelMotionJob(result.job)
  return Response.json(publicMotionJob(result.job, result.id), { headers: cache })
}

export async function POST(req: Request) {
  if (req.headers.get("sec-fetch-site") === "cross-site") return json("Forbidden", 403)
  if (process.env.MALIK_MOTION_ENABLED === "0") return json("Движок отключён.", 503)
  const user = await resolveMediaUser(req)
  if (!user.authenticated || user.userId === "guest") return json("Войдите в аккаунт.", 401)
  let body
  try {
    body = await readMotionBody(req, 12000)
  } catch (error) {
    return json("Некорректный или слишком большой запрос.", error instanceof Error && error.message === "Input too large" ? 413 : 400)
  }
  const duration = Number(body?.duration)
  if (!Number.isInteger(duration) || duration < 4 || duration > 30) return json("Длительность: 4–30 секунд.", 400)
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : ""
  if (prompt.length > 1600) return json("Описание: до 1600 символов.", 400)
  if (!prompt && (!Array.isArray(body?.scenes) || body.scenes.length < 1 || body.scenes.length > 8)) return json("Добавьте описание или 1–8 сцен.", 400)
  const scenes: { kind: string; caption: string; narration?: string }[] = prompt ? [] : body.scenes.map((scene: { kind?: unknown; caption?: unknown; narration?: unknown } | null) => ({
    kind: String(scene?.kind || ""), caption: String(scene?.caption || "").trim(),
    narration: typeof scene?.narration === "string" ? scene.narration.trim() : undefined,
  }))
  if (scenes.some(scene => !kinds.has(scene.kind) || !scene.caption || scene.caption.length > 100)) return json("Проверьте типы сцен и подписи (до 100 символов).", 400)
  if (scenes.some(scene => (scene.narration?.length || 0) > 200)) return json("Дикторская реплика в сцене может содержать до 200 символов.", 400)
  let narration: MotionNarration | undefined
  if (!prompt && body?.narration !== undefined) {
    const voice = body.narration?.voice || "auto"
    const locale = body.narration?.locale
    const captions = body.narration?.captions || "minimal"
    if (!["en-US", "en-GB", "ru-RU", "kk-KZ"].includes(locale) || !["auto", "female", "male"].includes(voice)
      || !["none", "minimal", "cinematic", "shorts", "karaoke"].includes(captions) || !scenes.some(scene => scene.narration)) {
      return json("Укажите язык, голос и хотя бы одну дикторскую реплику.", 400)
    }
    narration = { locale, voice, captions, pace: 1 }
  }
  if (body?.aspect !== undefined && !MOTION_ASPECTS.includes(body.aspect)) return json("Неизвестное соотношение сторон.", 400)
  const aspect: MotionAspect = body?.aspect ?? motionAspect(prompt)
  if (!await motionRuntime("motion")) return json("Движок Skia сейчас недоступен.", 503)
  if (req.signal.aborted) return json("Запрос остановлен.", 499)
  if (body?.quality !== undefined && body.quality !== "1080p" && body.quality !== "standard") return json("Укажите качество standard или 1080p.", 400)
  const quality: MotionQuality = body?.quality ?? (requestsMotionHd(prompt) ? "1080p" : "standard")
  const qualityIssue = motionQualityIssue(quality, duration, aspect)
  if (qualityIssue) return json(qualityIssue.message, qualityIssue.status)
  const requestedFps = /(?<!\d)(\d{1,3})\s*(?:fps|кадр\p{L}*\/с)(?!\p{L})/iu.exec(prompt)?.[1]
  const supportedFps = quality === "1080p" ? 15 : Math.min(18, Math.max(10, Math.floor(360 / duration)))
  if (requestedFps && Number(requestedFps) !== supportedFps) return json("Для выбранного формата доступно " + supportedFps + " FPS. Измените FPS в запросе или уберите это требование.", 422)
  // Never silently drop voice-over or substitute a language unless the
  // user chose an available alternative. Check before reserving a render.
  if (prompt && body?.delivery === "chat-job") {
    const revision = lastVoiceRevision(prompt)
    const speech = motionBrief(prompt, aspect).narration
    if (speech) {
      const locales = await configuredMotionVoiceLocales()
      if (!locales.length) return json("В Malik Motion сейчас нет доступных голосов. Чтобы сохранить сюжет и сделать ролик без голоса, напишите «Без озвучки».", 503)
      const locale = revision === "available" ? selectMotionLocale(speech.locale, locales) : speech.locale
      if (!locale || !locales.includes(locale)) return json("Озвучка " + speech.locale + " недоступна. Доступно: " + locales.join(", ") + ". Можно выбрать язык или написать «Используй любую доступную озвучку».", 422)
      const voice = revision === "available" ? "auto" : speech.voice
      if (voice !== "auto" && !(await configuredMotionVoiceLocales(voice)).includes(locale)) {
        return json("Запрошенный голос " + locale + " недоступен. Выберите другой голос или напишите «Используй любую доступную озвучку».", 422)
      }
      narration = { ...speech, locale, voice }
    }
  }
  if (req.signal.aborted) return json("Запрос остановлен.", 499)
  const input = { prompt, duration, scenes, quality, aspect, narration }
  if (body?.delivery === "chat-job") {
    if (!isValidMediaAssetId(body.requestId)) return json("Некорректный идентификатор запроса.", 400)
    const result = submitMotionJob(input, user, body.requestId)
    if (result.error === "QUOTA") return quota()
    if (result.error === "BUSY") return busy()
    if (result.error === "CONFLICT") return json("Идентификатор уже занят.", 409)
    return Response.json(publicMotionJob(result.job, body.requestId), { status: 202, headers: cache })
  }

  // Keep the direct MP4 endpoint used by the standalone storyboard page.
  if (motionCooldown(user)) return quota()
  const release = acquireMotionSlot()
  if (!release) return busy()
  try {
    const result = await renderMotion(input, user, req.signal, () => {}, false)
    if (body?.delivery === "chat") {
      req.signal.throwIfAborted()
      const asset = await saveMotionVideo(result.data, user.userId, result.captions)
      recordMotionCompletion(user)
      return Response.json({ ok: true, ...asset, mode: result.mode, format: result.format, narration: result.narration, storage: "instance" }, { headers: cache })
    }
    recordMotionCompletion(user)
    return new Response(new Uint8Array(result.data), {
      headers: { ...cache, "Content-Type": "video/mp4", "Content-Disposition": "attachment; filename=malik-motion.mp4",
        "X-Motion-Resolution": `${result.format.width}x${result.format.height}`,
        "X-Motion-FPS": String(result.format.fps), "X-Motion-Frames": String(result.format.frames), "X-Motion-Audio": String(result.format.audio) },
    })
  } catch (error) {
    if (req.signal.aborted) return json("Запрос остановлен.", 499)
    console.error("[Malik Motion] direct render failed", error instanceof Error ? error.message.slice(-900) : "unknown")
    return json(motionErrorMessage(error), 503)
  } finally {
    release()
  }
}
