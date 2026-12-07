/**
 * One Montage render at a time per Node process, sharing Motion's CPU slot so
 * a video job never competes with another Skia render on a starter instance.
 * Clients poll the job; no HTTP request waits for a render.
 */
import { randomUUID } from "node:crypto"
import { rm } from "node:fs/promises"
import { acquireMotionSlot } from "./motion-runtime"
import { MontageError, pruneMontageProjects, runMontage, type MontageInput, type MontageOwner, type MontageResult, type MontageStage } from "./montage-pipeline"

type Job = {
  id: string
  owner: MontageOwner
  input: MontageInput
  incoming?: string
  stage: MontageStage
  progress: number
  detail?: string
  createdAt: number
  startedAt?: number
  controller: AbortController
  result?: MontageResult
  error?: string
}
type State = { jobs: Map<string, Job>; running: boolean; wake?: ReturnType<typeof setTimeout>; cooldowns: Map<string, number> }
const shared = globalThis as typeof globalThis & { malikMontageQueue?: State }
const state: State = shared.malikMontageQueue ??= { jobs: new Map(), running: false, cooldowns: new Map() }
const terminal = (job: Job) => job.stage === "ready" || job.stage === "failed" || job.stage === "cancelled"
export const MONTAGE_STAGES: MontageStage[] = ["script", "frames", "voice", "montage", "verify"]
const KEEP_MS = 30 * 60_000
const WAIT_MS = 10 * 60_000
const CAPACITY = 4
const COOLDOWN_MS = 3 * 60_000

export function montageCooldown(owner: MontageOwner) {
  return owner.plan !== "owner" && (state.cooldowns.get(owner.userId) ?? 0) > Date.now()
}

function pump() {
  if (state.running || state.wake) return
  const job = [...state.jobs.values()].find(entry => entry.stage === "queued")
  if (!job) return
  if (Date.now() - job.createdAt > WAIT_MS) {
    job.stage = "failed"
    job.error = "Очередь монтажа не освободилась вовремя. Попробуйте ещё раз."
    void cleanup(job)
    pump()
    return
  }
  const release = acquireMotionSlot()
  if (!release) {
    state.wake = setTimeout(() => { state.wake = undefined; pump() }, 1000)
    return
  }
  state.running = true
  job.stage = "script"
  job.startedAt = Date.now()
  void execute(job, release)
}

async function cleanup(job: Job) {
  if (job.incoming) await rm(job.incoming, { recursive: true, force: true }).catch(() => {})
}

async function execute(job: Job, release: () => void) {
  const signal = job.controller.signal
  try {
    job.result = await runMontage(job.input, job.owner, signal, patch => {
      if (signal.aborted) return
      if (patch.stage) job.stage = patch.stage
      if (typeof patch.progress === "number") job.progress = Math.max(job.progress, Math.min(.99, patch.progress))
      if (patch.detail !== undefined) job.detail = patch.detail
    })
    signal.throwIfAborted()
    job.stage = "ready"
    job.progress = 1
    if (job.owner.plan !== "owner") state.cooldowns.set(job.owner.userId, Date.now() + COOLDOWN_MS)
  } catch (error) {
    if (signal.aborted) {
      job.stage = "cancelled"
    } else {
      job.stage = "failed"
      job.error = error instanceof MontageError ? error.message : "Не удалось собрать проверенный ролик. Попробуйте ещё раз или сократите длительность."
      console.error("[Malik Montage] job failed", job.id, error instanceof Error ? error.message.slice(-900) : "unknown")
    }
  } finally {
    await cleanup(job)
    release()
    state.running = false
    void pruneMontageProjects()
    pump()
  }
}

export function submitMontageJob(input: MontageInput, owner: MontageOwner, id: string = randomUUID(), incoming?: string) {
  const now = Date.now()
  for (const [key, job] of state.jobs) if (terminal(job) && now - job.createdAt > KEEP_MS) state.jobs.delete(key)
  const existing = state.jobs.get(id)
  if (existing) return existing.owner.userId === owner.userId ? { job: existing } : { error: "CONFLICT" as const }
  const active = [...state.jobs.values()].filter(job => !terminal(job))
  if (owner.plan !== "owner" && active.some(job => job.owner.userId === owner.userId)) return { error: "QUOTA" as const }
  if (montageCooldown(owner)) return { error: "QUOTA" as const }
  if (active.length >= CAPACITY) return { error: "BUSY" as const }
  const job: Job = { id, owner, input, incoming, stage: "queued", progress: 0, createdAt: now, controller: new AbortController() }
  state.jobs.set(id, job)
  pump()
  return { job }
}

export function findMontageJob(id: string, userId: string) {
  const job = state.jobs.get(id)
  return job?.owner.userId === userId ? job : undefined
}

export function cancelMontageJob(job: Job) {
  if (!terminal(job)) {
    job.stage = "cancelled"
    job.controller.abort()
  }
}

export function publicMontageJob(job: Job) {
  const position = job.stage === "queued" ? [...state.jobs.values()].filter(other => other.stage === "queued" && other.createdAt < job.createdAt).length + (state.running ? 1 : 0) : 0
  return {
    ok: job.stage !== "failed" && job.stage !== "cancelled",
    jobId: job.id, stage: job.stage, progress: Math.round(job.progress * 100) / 100, detail: job.detail, queuePosition: position,
    stages: MONTAGE_STAGES,
    elapsedSeconds: job.startedAt ? Math.round((Date.now() - job.startedAt) / 1000) : 0,
    error: job.error,
    ...(job.result ? {
      projectId: job.result.projectId, videoUrl: job.result.videoUrl, previewUrl: job.result.previewUrl,
      srtUrl: job.result.srtUrl, vttUrl: job.result.vttUrl, bytes: job.result.bytes, mode: job.result.mode, notes: job.result.notes,
      format: { width: job.result.report.width, height: job.result.report.height, fps: job.result.report.fps,
        duration: job.result.report.duration, lufs: job.result.report.lufs },
    } : {}),
    provider: "Malik Montage",
  }
}
