/**
 * Browser client for Malik Montage: upload the attached photos/videos, start a
 * job and poll it. Long renders never hold an HTTP request open.
 */
export type MontageJobView = {
  ok: boolean; jobId: string; stage: string; progress: number; detail?: string; queuePosition?: number
  error?: string; projectId?: string; videoUrl?: string; previewUrl?: string; srtUrl?: string; vttUrl?: string
  bytes?: number; mode?: string; notes?: string[]; format?: { width?: number; height?: number; fps?: number; duration?: number; lufs?: number }
}
type Attachment = { kind: string; name: string; mime: string; base64?: string; url?: string }

const ENDPOINT = "/api/montage"

async function attachmentBlob(item: Attachment): Promise<Blob | null> {
  if (item.base64) {
    const binary = atob(item.base64.replace(/^data:[^,]+,/u, ""))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return new Blob([bytes], { type: item.mime })
  }
  if (item.url && /^(?:blob:|\/)/u.test(item.url)) {
    const response = await fetch(item.url)
    return response.ok ? await response.blob() : null
  }
  return null
}

function pause(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve() }, ms)
    const stop = () => { clearTimeout(timer); reject(signal?.reason || new Error("Cancelled")) }
    signal?.addEventListener("abort", stop, { once: true })
  })
}

export async function requestMontageVideo(options: {
  request: string
  projectId?: string
  attachments?: Attachment[]
  signal?: AbortSignal
  onUpdate: (job: MontageJobView) => void
}): Promise<MontageJobView> {
  const requestId = crypto.randomUUID()
  const jobUrl = ENDPOINT + "?job=" + requestId
  const cancel = () => { void fetch(jobUrl, { method: "DELETE", keepalive: true }).catch(() => {}) }
  options.signal?.addEventListener("abort", cancel, { once: true })
  try {
    const form = new FormData()
    form.set("request", options.request)
    form.set("requestId", requestId)
    if (options.projectId) form.set("projectId", options.projectId)
    for (const item of options.attachments || []) {
      if (item.kind !== "image" && item.kind !== "video") continue
      const blob = await attachmentBlob(item)
      if (blob) form.append("files", blob, item.name || (item.kind === "image" ? "photo.jpg" : "video.mp4"))
    }
    let submitted: Response | null = null
    for (let attempt = 0; attempt < 20; attempt++) {
      options.signal?.throwIfAborted()
      submitted = await fetch(ENDPOINT, { method: "POST", body: form, signal: options.signal })
      if (submitted.status !== 429) break
      const body = await submitted.clone().json().catch(() => ({}))
      if (body?.code !== "MONTAGE_BUSY") break
      options.onUpdate({ ok: true, jobId: requestId, stage: "queued", progress: 0 })
      await pause(Math.min(15_000, Math.max(4_000, Number(submitted.headers.get("Retry-After")) * 1000 || 8_000)), options.signal)
    }
    const first = await submitted!.json().catch(() => ({})) as MontageJobView
    if (!submitted!.ok) throw new Error(first?.error || "Монтаж сейчас недоступен.")
    options.onUpdate(first)
    const deadline = Date.now() + 20 * 60_000
    let delay = 1500
    for (;;) {
      await pause(delay, options.signal)
      delay = Math.min(4000, delay + 250)
      const response = await fetch(jobUrl, { cache: "no-store", signal: options.signal })
      const job = await response.json().catch(() => ({})) as MontageJobView
      if (!response.ok) throw new Error(job?.error || "Задача монтажа потеряна.")
      options.onUpdate(job)
      if (job.stage === "ready" && job.videoUrl) return job
      if (job.stage === "failed" || job.stage === "cancelled") throw new Error(job.error || "Монтаж остановлен.")
      if (Date.now() > deadline) throw new Error("Монтаж занял слишком много времени.")
    }
  } finally {
    options.signal?.removeEventListener("abort", cancel)
  }
}
