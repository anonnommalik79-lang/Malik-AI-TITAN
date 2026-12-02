import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { AIPlan } from "@/lib/ai/types"
import { renderResponseBudgetBytes } from "@/lib/server/render-bandwidth"
import { saveMediaAssetAsync } from "./asset-store"
import { localMotionProgram } from "./motion-fallback"
import { motionRuntime, runMotion } from "./motion-runtime"
import { planMotion } from "./motion-storyboard"

export type MotionStage = "queued" | "planning" | "scenes" | "executing" | "rendering" | "encoding" | "verifying" | "repairing" | "ready" | "failed" | "cancelled"
export type MotionMode = "ai" | "local" | "manual"
export type MotionUpdate = { stage?: MotionStage; mode?: MotionMode; previewUrl?: string }
export type MotionInput = { duration: number; prompt: string; scenes: { kind: string; caption: string }[] }
export type MotionOwner = { userId: string; plan: AIPlan }

export class MotionError extends Error {}
const sceneFailure = (error: unknown) => error instanceof Error ? error.message.match(/^ValueError: MOTION_SCENE: (shot [^\r\n]+)/m)?.[1]?.slice(0, 250) : undefined
const workerStages = new Set<MotionStage>(["executing", "rendering", "encoding", "verifying"])

export async function renderMotion(input: MotionInput, owner: MotionOwner, signal: AbortSignal, update: (patch: MotionUpdate) => void, previews: boolean) {
  const runtime = await motionRuntime("motion")
  if (!runtime) throw new MotionError("Движок Skia сейчас недоступен.")
  const { prompt, duration } = input
  let mode: MotionMode = "manual"
  let program: { scenes: MotionInput["scenes"]; audio?: string } | null = { scenes: input.scenes }
  const local = () => localMotionProgram(prompt)
  const plan = async (budget: number, repair?: string) => {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(budget)])
    try {
      return await planMotion(prompt, duration, owner.userId, owner.plan, deadline, repair)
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
      if (!program) throw new MotionError("ИИ-планировщики недоступны. Для этого сюжета пока нет локального сценария.")
      console.info("[Malik Motion] local storyboard", program.scenes[0].kind)
    }
  }

  const deadline = AbortSignal.any([signal, AbortSignal.timeout(134_000)])
  const dir = await mkdtemp(join(tmpdir(), "malik-motion-"))
  const source = join(dir, "input.json")
  const output = join(dir, "video.mp4")
  let previewUrl: string | undefined
  const maxBytes = renderResponseBudgetBytes()
  try {
    for (let attempt = 0; ; attempt++) {
      deadline.throwIfAborted()
      update({ stage: "scenes", mode })
      await writeFile(source, JSON.stringify({ duration, maxBytes, ...program }), { mode: 0o600 })
      let preview: Promise<void> | undefined
      try {
        await runMotion(runtime, [source, output], 120_000, undefined, deadline, {
          cwd: dir,
          onEvent(line) {
            try {
              const stage = JSON.parse(line).stage as MotionStage | "preview"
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
    console.info("[Malik Motion] verified MP4", { duration, mode, bytes: data.length })
    return { data, mode, previewUrl }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

export async function saveMotionVideo(data: Buffer, ownerUserId: string) {
  const asset = await saveMediaAssetAsync({ buffer: data, mime: "video/mp4", ownerUserId })
  if (!asset) throw new MotionError("MP4 создан, но хранилище недоступно.")
  return { videoUrl: asset.url + "?file=motion.mp4", bytes: asset.bytes, provider: "Malik Motion" }
}

export function motionErrorMessage(error: unknown) {
  if (error instanceof MotionError) return error.message
  if (error instanceof Error && /timed out|TimeoutError/i.test(error.message)) return "Сервер не успел завершить рендер."
  return "Движок не смог создать проверенный MP4. Попробуйте позже."
}
