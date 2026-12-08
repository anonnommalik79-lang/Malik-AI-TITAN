import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { AIPlan } from "@/lib/ai/types"
import { renderResponseBudgetBytes } from "@/lib/server/render-bandwidth"
import { saveMediaAssetAsync } from "./asset-store"
import { localMotionProgram } from "./motion-fallback"
import { motionHdMemoryIsLow, motionRuntime, runMotion } from "./motion-runtime"
import { composeDetailedMotion, isDetailedProductRequest, planMotion } from "./motion-storyboard"
import { randomUUID } from "node:crypto"
import { motionBrief, motionStoryMinimum, type MotionAspect, type MotionNarration } from "./motion-brief"
import { MotionVoiceUnavailable, synthesizeMotionVoice, type MotionVoiceTrack } from "./motion-voice"
import { MOTION_CAPTION_MIME, MOTION_HD_MAX_SECONDS, MOTION_HD_MIN_BUDGET, type MotionCaptionFormat, type MotionCaptionUrls, type MotionFormat, type MotionQuality } from "./motion-quality"

export type MotionStage = "queued" | "planning" | "scenes" | "narrating" | "executing" | "rendering" | "composing" | "encoding" | "verifying" | "repairing" | "ready" | "failed" | "cancelled"
export type MotionMode = "ai" | "local" | "manual"
export type MotionUpdate = { stage?: MotionStage; mode?: MotionMode; previewUrl?: string }
export type MotionInput = { duration: number; prompt: string; scenes: { kind: string; caption: string; narration?: string }[]; quality?: MotionQuality; aspect?: MotionAspect; narration?: MotionNarration }
export type MotionOwner = { userId: string; plan: AIPlan }

export class MotionError extends Error {}
const sceneFailure = (error: unknown) => error instanceof Error ? error.message.match(/^ValueError: MOTION_(?:SCENE|VOICE): (shot [^\r\n]+)/m)?.[1]?.slice(0, 250) : undefined
export function motionQualityIssue(quality: MotionQuality | undefined, duration: number, aspect: MotionAspect = "9:16") {
  if (quality !== "1080p") return undefined
  if (duration > MOTION_HD_MAX_SECONDS) return { message: "1080p сейчас доступно для роликов 4–6 секунд. Сократите ролик или выберите стандартное качество.", status: 400 }
  if (aspect !== "9:16" && aspect !== "16:9") return { message: "1080p поддерживает форматы 9:16 и 16:9.", status: 400 }
  if (process.env.MALIK_MOTION_HD !== "1" || renderResponseBudgetBytes() < MOTION_HD_MIN_BUDGET) {
    return { message: "Нативный 1080p сейчас недоступен на этом рендер-сервере.", status: 503 }
  }
}
function ensureMotionHeadroom(quality: MotionQuality) {
  if (quality === "1080p" && motionHdMemoryIsLow()) {
    throw new MotionError("Недостаточно свободной памяти для 1080p. Повторите позже или выберите стандартное качество.")
  }
}

const workerStages = new Set<MotionStage>(["executing", "rendering", "composing", "encoding", "verifying"])
const captionFormats = Object.keys(MOTION_CAPTION_MIME) as MotionCaptionFormat[]

export async function renderMotion(input: MotionInput, owner: MotionOwner, signal: AbortSignal, update: (patch: MotionUpdate) => void, previews: boolean) {
  const runtime = await motionRuntime("motion")
  if (!runtime) throw new MotionError("Движок Skia сейчас недоступен.")
  const { prompt, duration, quality = "standard" } = input
  const brief = motionBrief(prompt, input.aspect)
  if (input.narration) brief.narration = input.narration
  const qualityIssue = motionQualityIssue(quality, duration, brief.aspect)
  if (qualityIssue) throw new MotionError(qualityIssue.message)
  ensureMotionHeadroom(quality)
  let mode: MotionMode = "manual"
  let program: { scenes: MotionInput["scenes"]; audio?: string } | null = { scenes: input.scenes }
  const trace = randomUUID()
  const storyMinimum = motionStoryMinimum(prompt, duration)
  // Template fallback does not know an arbitrary story title or its events.
  const local = () => storyMinimum ? null : brief.realism || isDetailedProductRequest(prompt) ? composeDetailedMotion(prompt, brief) : localMotionProgram(prompt)
  const plan = async (budget: number, repair?: string) => {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(budget)])
    try {
      return await planMotion(prompt, duration, owner.userId, owner.plan, deadline, repair, brief, trace)
    } catch {
      signal.throwIfAborted()
      console.warn("[Malik Motion] planner infrastructure failure")
      return null
    }
  }
  if (prompt) {
    update({ stage: "planning" })
    program = await plan(37_000)
    mode = "ai"
    if (!program) {
      signal.throwIfAborted()
      program = local()
      mode = "local"
      if (!program && storyMinimum) throw new MotionError("Не удалось собрать несколько разных сцен по сюжету. Черновой ролик не отправлен; попробуйте ещё раз.")
      if (!program) throw new MotionError(brief.realism || isDetailedProductRequest(prompt)
        ? "Не удалось получить детализированный сценарий для этого сюжета. Повторите запрос позже."
        : "ИИ-планировщики недоступны. Для этого сюжета пока нет локального сценария.")
      console.info("[Malik Motion] local storyboard", { trace, kind: program.scenes[0].kind, detailed: !!brief.realism })
    }
  }

  // Detailed scenes can use the existing chat polling window without
  // holding a direct HTTP response. Queue admission and cancellation still apply.
  const detailedJob = previews && program?.scenes.some(scene => "world" in scene)
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(detailedJob ? 180_000 : 134_000)])
  const dir = await mkdtemp(join(tmpdir(), "malik-motion-"))
  const source = join(dir, "input.json")
  const output = join(dir, "video.mp4")
  let previewUrl: string | undefined
  const maxBytes = renderResponseBudgetBytes()
  let format: MotionFormat | undefined
  let captioned = false
  let verifiedNarration = false
  let preparedSpeech: { key: string; track: MotionVoiceTrack } | undefined
  try {
    for (let attempt = 0; ; attempt++) {
      deadline.throwIfAborted()
      update({ stage: "scenes", mode })
      let speech: MotionVoiceTrack | undefined
      if (brief.narration) {
        const key = JSON.stringify((program?.scenes || []).map(scene => scene.narration || ""))
        if (!preparedSpeech || preparedSpeech.key !== key) {
          update({ stage: "narrating" })
          const track = await synthesizeMotionVoice(brief.narration, program?.scenes || [], runtime, dir, deadline)
          preparedSpeech = { key, track }
        }
        speech = preparedSpeech.track
      }
      const score = !brief.music ? "silent" : brief.scoreRequested && (!program?.audio || program.audio === "silent") ? "cinematic" : program?.audio
      await writeFile(source, JSON.stringify({ ...program, duration, maxBytes, quality, aspect: brief.aspect, titles: brief.titles, realism: brief.realism, audio: score, narration: speech }), { mode: 0o600 })
      ensureMotionHeadroom(quality)
      let preview: Promise<void> | undefined
      try {
        await runMotion(runtime, [source, output], detailedJob ? 169_000 : 120_000, undefined, deadline, {
          cwd: dir,
          onEvent(line) {
            try {
              const event = JSON.parse(line)
              const stage = event.stage as MotionStage | "preview" | "verified"
              if (stage === "verified" && event.quality === quality &&
                  Number.isSafeInteger(event.width) && Number.isSafeInteger(event.height) &&
                  Number.isSafeInteger(event.fps) && event.fps > 0 && event.frames === duration * event.fps && typeof event.audio === "boolean") {
                format = { quality, width: event.width, height: event.height, fps: event.fps, frames: event.frames, audio: event.audio }
                captioned = event.captions === true
                verifiedNarration = event.narration === true
              }
              if (stage === "preview" && previews && !preview) {
                preview = readFile(join(dir, "video.png")).then(async buffer => {
                  if (deadline.aborted) return
                  const asset = await saveMediaAssetAsync({ buffer, mime: "image/png", ownerUserId: owner.userId })
                  if (asset) {
                    previewUrl = asset.url + "?file=preview.png"
                    update({ previewUrl })
                  }
                }).catch(() => console.warn("[Malik Motion] preview unavailable"))
              } else if (workerStages.has(stage as MotionStage)) {
                update({ stage: stage as MotionStage })
              }
            } catch { /* Worker status is advisory; exit and MP4 verification gate delivery. */ }
          },
        })
        break
      } catch (error) {
        if (error instanceof Error && /^RuntimeError: MOTION_NARRATION_LOST: shot [1-8]$/m.test(error.message)) {
          throw new MotionError("Дикторская речь не сохранилась в MP4. Ролик без запрошенной озвучки не отправлен.")
        }
        const diagnostic = sceneFailure(error)
        if (!diagnostic || mode !== "ai" || attempt > 1 || deadline.aborted) throw error
        console.warn("[Malik Motion] generated scene failed QA", diagnostic)
        update({ stage: "repairing", previewUrl: undefined })
        program = attempt === 0 ? await plan(15_000, diagnostic) : null
        if (!program) {
          program = local()
          mode = "local"
        }
        if (!program) throw new MotionError("Сцены не прошли проверку, а исправленный сценарий недоступен.")
      } finally {
        await preview
      }
    }
    deadline.throwIfAborted()
    const data = await readFile(output)
    if (data.length < 1024 || data.length > maxBytes || data.toString("ascii", 4, 8) !== "ftyp") {
      throw new Error("Invalid MP4")
    }
    const expectedHd = brief.aspect === "16:9" ? [1920, 1080] : [1080, 1920]
    if (!format || (quality === "1080p" && (format.width !== expectedHd[0] || format.height !== expectedHd[1]))) {
      throw new Error("Invalid MP4 dimensions")
    }
    if ((brief.narration || brief.scoreRequested) && !format.audio) throw new MotionError("В MP4 отсутствует запрошенная аудиодорожка.")
    if (brief.narration && !verifiedNarration) throw new MotionError("В MP4 не удалось подтвердить дикторскую речь.")
    const captions = captioned ? Object.fromEntries(await Promise.all(captionFormats.map(async kind =>
      [kind, await readFile(join(dir, "motion." + kind))] as const,
    ))) as Record<MotionCaptionFormat, Buffer> : undefined
    console.info("[Malik Motion] verified MP4", { duration, mode, bytes: data.length, ...format })
    return { data, mode, previewUrl, format, captions, narration: preparedSpeech && { locale: preparedSpeech.track.locale, provider: preparedSpeech.track.provider, voice: preparedSpeech.track.voice } }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

export async function saveMotionVideo(data: Buffer, ownerUserId: string, captions?: Record<MotionCaptionFormat, Buffer>) {
  const asset = await saveMediaAssetAsync({ buffer: data, mime: "video/mp4", ownerUserId })
  if (!asset) throw new MotionError("MP4 создан, но хранилище недоступно.")
  const captionUrls: MotionCaptionUrls | undefined = captions ? {} : undefined
  if (captions && captionUrls) {
    await Promise.all(captionFormats.map(async kind => {
      const subtitle = await saveMediaAssetAsync({ buffer: captions[kind], mime: MOTION_CAPTION_MIME[kind], ownerUserId })
      if (subtitle) captionUrls[kind] = subtitle.url + "?file=motion." + kind
    }))
  }
  return { videoUrl: asset.url + "?file=motion.mp4", bytes: asset.bytes, provider: "Malik Motion", captionUrls }
}

export function motionErrorMessage(error: unknown) {
  if (error instanceof MotionError || error instanceof MotionVoiceUnavailable) return error.message
  if (error instanceof Error && /timed out|TimeoutError/i.test(error.message)) return "Сервер не успел завершить рендер."
  return "Движок не смог создать проверенный MP4. Попробуйте позже."
}
