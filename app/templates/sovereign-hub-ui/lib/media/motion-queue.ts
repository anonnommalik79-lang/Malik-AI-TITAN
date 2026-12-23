import { createHash, randomUUID } from "node:crypto"
import { acquireMotionSlot } from "./motion-runtime"
import { motionErrorMessage, renderMotion, saveMotionVideo } from "./motion-pipeline"
import type { MotionInput, MotionOwner, MotionStage, MotionMode } from "./motion-pipeline"

import type { MotionCaptionUrls, MotionFormat } from "./motion-quality"
import type { MotionVoiceTrack } from "./motion-voice"

type Job = {
  id: string
  owner: MotionOwner
  input: MotionInput
  fingerprint: string
  aliases?: Set<string>
  stage: MotionStage
  controller: AbortController
  createdAt: number
  mode?: MotionMode
  previewUrl?: string
  videoUrl?: string
  bytes?: number
  format?: MotionFormat
  captionUrls?: MotionCaptionUrls
  narration?: Pick<MotionVoiceTrack, "locale" | "provider" | "voice">
  error?: string
}

type QueueState = {
  jobs: Map<string, Job>
  cooldowns: Map<string, number>
  wake?: ReturnType<typeof setTimeout>
  running: boolean
}
const shared = globalThis as typeof globalThis & { malikMotionQueue?: QueueState }
const state: QueueState = shared.malikMotionQueue ??= { jobs: new Map(), cooldowns: new Map(), running: false }
const terminal = (job: Job) => job.stage === "ready" || job.stage === "failed" || job.stage === "cancelled"
const WAIT_MS = 140_000
const KEEP_MS = 15 * 60_000
const CAPACITY = 3
const MAX_ALIASES_PER_JOB = 8

// A repeated submission can have a new request ID even though the input is
// identical. Keep that ID tied to the same job (and account) for status reads
// after a lost POST, without admitting another render or duplicating quota.
function findByRequestId(id: string) {
  return state.jobs.get(id) ?? [...state.jobs.values()].find(job => job.aliases?.has(id))
}

export function motionCooldown(owner: MotionOwner) {
  return owner.plan !== "owner" && (state.cooldowns.get(owner.userId) ?? 0) > Date.now()
}

export function recordMotionCompletion(owner: MotionOwner) {
  if (owner.plan !== "owner") state.cooldowns.set(owner.userId, Date.now() + 600_000)
}

// A detailed render can outlast the queue's wait budget. Enforce the cutoff
// on reads and admissions too, without allocating a timer per queued job.
function expireWaitingJobs(now = Date.now()) {
  for (const job of state.jobs.values()) {
    if (job.stage === "queued" && now - job.createdAt >= WAIT_MS) {
      job.stage = "failed"
      job.error = "Очередь рендера не освободилась вовремя. Повторите запрос позже."
    }
  }
}

function pump() {
  if (state.running || state.wake) return
  expireWaitingJobs()
  const job = [...state.jobs.values()].find(entry => entry.stage === "queued")
  if (!job) return
  if (motionCooldown(job.owner)) {
    job.stage = "failed"
    job.error = "Бесплатный рендер доступен раз в 10 минут."
    pump()
    return
  }
  const release = acquireMotionSlot()
  if (!release) {
    state.wake = setTimeout(() => {
      state.wake = undefined
      pump()
    }, 750)
    return
  }
  state.running = true
  job.stage = "planning"
  void execute(job, release)
}

async function execute(job: Job, release: () => void) {
  const signal = job.controller.signal
  try {
    const result = await renderMotion(job.input, job.owner, signal, patch => {
      if (!signal.aborted) Object.assign(job, patch)
    }, true)
    signal.throwIfAborted()
    const asset = await saveMotionVideo(result.data, job.owner.userId, result.captions)
    signal.throwIfAborted()
    Object.assign(job, asset, { stage: "ready", format: result.format, narration: result.narration })
    recordMotionCompletion(job.owner)
  } catch (error) {
    if (signal.aborted) {
      job.stage = "cancelled"
    } else {
      const failedAt = job.stage
      job.stage = "failed"
      job.error = motionErrorMessage(error)
      console.error("[Malik Motion] job failed", job.id, failedAt)
    }
  } finally {
    release()
    state.running = false
    pump()
  }
}

export function submitMotionJob(input: MotionInput, owner: MotionOwner, id = randomUUID() as string) {
  const now = Date.now()
  expireWaitingJobs(now)
  for (const [key, job] of state.jobs) if (terminal(job) && now - job.createdAt > KEEP_MS) state.jobs.delete(key)
  for (const [key, until] of state.cooldowns) if (until <= now) state.cooldowns.delete(key)
  const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex")
  const existing = findByRequestId(id)
  if (existing) return existing.owner.userId === owner.userId && existing.fingerprint === fingerprint ? { job: existing } : { error: "CONFLICT" as const }
  const active = [...state.jobs.values()].filter(job => !terminal(job))
  const duplicate = active.find(job => job.owner.userId === owner.userId && job.fingerprint === fingerprint)
  if (duplicate) {
    const aliases = duplicate.aliases ??= new Set()
    if (aliases.size >= MAX_ALIASES_PER_JOB) return { error: "BUSY" as const }
    aliases.add(id)
    return { job: duplicate }
  }
  if (motionCooldown(owner) || (owner.plan !== "owner" && active.some(job => job.owner.userId === owner.userId))) return { error: "QUOTA" as const }
  if (active.length >= CAPACITY || state.jobs.size >= 100) return { error: "BUSY" as const }
  const job: Job = { id, owner, input, fingerprint, stage: "queued", controller: new AbortController(), createdAt: now }
  state.jobs.set(id, job)
  pump()
  return { job }
}

export function findMotionJob(id: string, userId: string) {
  const job = findByRequestId(id)
  if (job?.stage === "queued") expireWaitingJobs()
  if (job && terminal(job) && Date.now() - job.createdAt > KEEP_MS) {
    state.jobs.delete(job.id)
    return
  }
  return job?.owner.userId === userId ? job : undefined
}

export function cancelMotionJob(job: Job) {
  if (!terminal(job)) {
    job.stage = "cancelled"
    job.controller.abort()
  }
}

export function publicMotionJob(job: Job, requestId = job.id) {
  // Count only active entries in insertion order. Do not expose other jobs.
  if (job.stage === "queued") expireWaitingJobs()
  const queuePosition = job.stage === "queued"
    ? [...state.jobs.values()].filter(entry => !terminal(entry)).indexOf(job) + 1
    : undefined
  return {
    queuePosition: queuePosition || undefined,
    ok: job.stage !== "failed" && job.stage !== "cancelled",
    jobId: requestId === job.id || job.aliases?.has(requestId) ? requestId : job.id, stage: job.stage, mode: job.mode, previewUrl: job.previewUrl,
    videoUrl: job.videoUrl, bytes: job.bytes, format: job.format, error: job.error, provider: "Malik Motion",
    captionUrls: job.captionUrls, narration: job.narration, storage: "instance",
  }
}
