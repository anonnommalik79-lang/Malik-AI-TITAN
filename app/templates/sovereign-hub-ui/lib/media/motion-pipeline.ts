import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { AIPlan } from "@/lib/ai/types"
import { renderResponseBudgetBytes } from "@/lib/server/render-bandwidth"
import { saveMediaAssetAsync } from "./asset-store"
import { localMotionProgram } from "./motion-fallback"
import { motionRuntime, runMotion } from "./motion-runtime"
import { planMotion } from "./motion-storyboard"
import { MOTION_HD_MAX_SECONDS, MOTION_HD_MIN_BUDGET, type MotionFormat, type MotionQuality } from "./motion-quality"

export type MotionStage = "queued" | "planning" | "scenes" | "executing" | "rendering" | "encoding" | "verifying" | "repairing" | "ready" | "failed" | "cancelled"
export type MotionMode = "ai" | "local" | "manual"
export type MotionUpdate = { stage?: MotionStage; mode?: MotionMode; previewUrl?: string }
export type MotionInput = { duration: number; prompt: string; scenes: { kind: string; caption: string }[]; quality?: MotionQuality }
export type MotionOwner = { userId: string; plan: AIPlan }

export class MotionError extends Error {}
const sceneFailure = (error: unknown) => error instanceof Error ? error.message.match(/^ValueError: MOTION_SCENE: (shot [^\r\n]+)/m)?.[1]?.slice(0, 250) : undefined
export function motionQualityIssue(quality: MotionQuality | undefined, duration: number) {
  if (quality !== "1080p") return undefined
  if (duration > MOTION_HD_MAX_SECONDS) return { message: "1080p сейчас доступно для роликов 4–6 секунд. Сократите ролик или выберите стандартное качество.", status: 400 }
  if (process.env.MALIK_MOTION_HD !== "1" || renderResponseBudgetBytes() < MOTION_HD_MIN_BUDGET) {
    return { message: "Нативный 1080p сейчас недоступен на этом рендер-сервере.", status: 503 }
  }
}
// Linux container headroom, not Node heap size. Ignore reclaimable inactive
// file cache. Fail open on hosts where the cgroup counters are unavailable.
async function motionMemoryHeadroom(): Promise<number | undefined> {
  const layouts = [
    ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory.current", "/sys/fs/cgroup/memory.stat", "inactive_file"],
    ["/sys/fs/cgroup/memory/memory.limit_in_bytes", "/sys/fs/cgroup/memory/memory.usage_in_bytes", "/sys/fs/cgroup/memory/memory.stat", "total_inactive_file"],
  ]
  for (const [limitPath, usagePath, statPath, field] of layouts) {
    try {
      const [limitText, usageText, stat] = await Promise.all([
        readFile(limitPath, "utf8"), readFile(usagePath, "utf8"), readFile(statPath, "utf8"),
      ])
      const limit = Number(limitText.trim()), usage = Number(usageText.trim())
      if (!Number.isFinite(limit) || limit <= 0 || limit > 1024 ** 3 || !Number.isFinite(usage) || usage < 0) continue
      const cache = Number(stat.split("\n").find(line => line.startsWith(field + " "))?.split(/\s+/)[1] ?? 0)
      return Math.max(0, limit - Math.max(0, usage - (Number.isFinite(cache) ? cache : 0)))
    } catch { /* Non-Linux or unavailable controller; keep existing safeguards. */ }
  }
}
const workerStages = new Set<MotionStage>(["executing", "rendering", "encoding", "verifying"])

export async function renderMotion(input: MotionInput, owner: MotionOwner, signal: AbortSignal, update: (patch: MotionUpdate) => void, previews: boolean) {
  const runtime = await motionRuntime("motion")
  if (!runtime) throw new MotionError("Движок Skia сейчас недоступен.")
  const { prompt, duration, quality = "standard" } = input
  const qualityIssue = motionQualityIssue(quality, duration)
  if (qualityIssue) throw new MotionError(qualityIssue.message)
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
  let format: MotionFormat | undefined
  try {
    for (let attempt = 0; ; attempt++) {
      deadline.throwIfAborted()
      update({ stage: "scenes", mode })
      const headroom = await motionMemoryHeadroom()
      // Conservative launch budget on small containers. This is admission
      // control, not a promise that peak RSS cannot exceed the budget.
      const reserve = (quality === "1080p" ? 220 : 160) * 1024 ** 2
      if (headroom !== undefined && headroom < reserve) {
        console.warn("[Malik Motion] insufficient container memory", { headroom, reserve, quality })
        throw new MotionError("Сервер временно перегружен. Повторите генерацию видео немного позже.")
      }
      await writeFile(source, JSON.stringify({ duration, maxBytes, quality, ...program }), { mode: 0o600 })
      let preview: Promise<void> | undefined
      try {
        await runMotion(runtime, [source, output], 120_000, undefined, deadline, {
          cwd: dir,
          onEvent(line) {
            try {
              const event = JSON.parse(line)
              const stage = event.stage as MotionStage | "preview" | "verified"
              if (stage === "verified" && event.quality === quality &&
                  Number.isSafeInteger(event.width) && Number.isSafeInteger(event.height) &&
                  Number.isSafeInteger(event.fps)) {
                format = { quality, width: event.width, height: event.height, fps: event.fps }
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
    if (!format || (quality === "1080p" && (format.width !== 1080 || format.height !== 1920))) {
      throw new Error("Invalid MP4 dimensions")
    }
    console.info("[Malik Motion] verified MP4", { duration, mode, bytes: data.length, ...format })
    return { data, mode, previewUrl, format }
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
