import { MOTION_STAGES, type MotionCaptionUrls, type MotionFormat, type MotionQuality } from "./motion-quality"
import type { MotionUpdate } from "./motion-pipeline"

// Retry only a server-confirmed rejection before a render was admitted.
// Network errors and other 429s are not retried: their outcome or quota differs.
type Options = {
  submit:()=>Promise<Response>
  signal?:AbortSignal
  onWaiting:()=>void
  onSubmit:()=>void
  now?:()=>number
  pause?:(ms:number,signal?:AbortSignal)=>Promise<void>
}
function abortablePause(ms:number,signal?:AbortSignal):Promise<void>{
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(signal.reason||new Error("Cancelled"));return}
    const abort=()=>{clearTimeout(timer);signal?.removeEventListener("abort",abort);reject(signal?.reason||new Error("Cancelled"))}
    const timer=setTimeout(()=>{signal?.removeEventListener("abort",abort);resolve()},ms)
    signal?.addEventListener("abort",abort,{once:true})
  })
}
function retryDelay(response: Response | null, now: number, fallback: number, minimum: number) {
  const hint = response?.headers.get("Retry-After")?.trim()
  const ms = !hint ? fallback : /^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - now
  return Number.isFinite(ms) ? Math.max(minimum, ms) : fallback
}
export async function submitMotionWithRetry(options:Options){
  const now=options.now||Date.now
  const pause=options.pause||abortablePause
  const deadline=now()+150000
  for(let attempt=0;attempt<=30;attempt++){
    options.signal?.throwIfAborted()
    // A suspended tab may resume well after the requested pause.
    if (attempt > 0 && now() > deadline) break
    options.onSubmit()
    const response=await options.submit()
    const result=await response.json().catch(()=>({}))
    options.signal?.throwIfAborted()
    if(response.status!==429||!["MOTION_BUSY","video_queue_full"].includes(result?.code))return {response,result}
    const delay = retryDelay(response, now(), 5000, 3000)
    if(attempt===30||now()+delay>deadline)throw new Error("Движок всё ещё занят. Попробуйте позднее.")
    options.onWaiting()
    await pause(delay,options.signal)
  }
  throw new Error("Движок занят.")
}


const ENDPOINT = "/api/procedural-video"
const JOB_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504])
type RenderedMotion = { videoUrl: string; previewUrl?: string; mode?: MotionUpdate["mode"]; bytes?: number; format?: MotionFormat; captionUrls?: MotionCaptionUrls }

// Only GETs are safe to repeat after an ambiguous POST. A first 404 can race
// with admission, but a missing confirmed job must not start a new render.
async function readMotionStatus(jobId: string, signal: AbortSignal | undefined, deadline: number, recovering = false) {
  let delay = recovering ? 0 : 2000
  let failure = "Malik Motion потерял соединение с сервером."
  const attempts = recovering ? 3 : 5
  for (let attempt = 0; attempt < attempts; attempt++) {
    signal?.throwIfAborted()
    if (Date.now() + delay >= deadline) break
    if (delay) await abortablePause(delay, signal)
    signal?.throwIfAborted()
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    const timeout = AbortSignal.timeout(Math.min(recovering ? 4000 : 12_000, remaining))
    const response = await fetch(ENDPOINT + "?job=" + jobId, {
      cache: "no-store", signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    }).catch(() => null)
    signal?.throwIfAborted()
    if (response && !RETRYABLE_STATUS.has(response.status) && !(recovering && response.status === 404)) {
      const job = await response.json().catch(() => null)
      signal?.throwIfAborted()
      if (!response.ok) throw new Error(job?.error || "Malik Motion не нашёл задачу.")
      if (job !== null) {
        if (job.jobId !== jobId || !MOTION_STAGES.includes(job.stage)) throw new Error("Получен неверный статус задачи Malik Motion.")
        return job
      }
      failure = "Не удалось прочитать статус рендера."
    } else {
      void response?.body?.cancel().catch(() => {})
      failure = response?.status === 429 ? "Сервер временно ограничил проверку статуса рендера." : "Malik Motion потерял соединение с сервером."
    }
    delay = retryDelay(response, Date.now(), recovering ? 1000 : 2000, 1000)
  }
  if (recovering) throw new Error("Не удалось подтвердить запуск рендера. Проверьте соединение.")
  if (Date.now() + delay >= deadline) throw new Error("Не удалось дождаться статуса рендера вовремя.")
  throw new Error(failure)
}

export function verifiedMotionResult(result: RenderedMotion, duration: number) {
  if (!/^\/api\/media\/asset\/[a-f0-9-]{36}\?file=motion\.mp4$/i.test(result.videoUrl || "")) {
    throw new Error("Malik Motion не вернул проверенный MP4.")
  }
  const format = result.format
  if (!format || !Number.isSafeInteger(format.fps) || format.fps <= 0 || format.frames !== duration * format.fps) {
    throw new Error("Длительность полученного видео не подтверждена.")
  }
  return result
}

export async function requestMotionVideo(options: {
  prompt: string
  duration: number
  quality?: MotionQuality
  signal?: AbortSignal
  onUpdate: (update: MotionUpdate) => void
}): Promise<RenderedMotion> {
  const requestId = crypto.randomUUID()
  const signal = options.signal
  let jobUrl = ENDPOINT + "?job=" + requestId
  let cancelled = false
  const cancel = () => {
    if (cancelled) return
    cancelled = true
    void fetch(jobUrl, { method: "DELETE", keepalive: true }).catch(() => {})
  }
  signal?.throwIfAborted()
  signal?.addEventListener("abort", cancel, { once: true })
  try {
    const submitted = await submitMotionWithRetry({
      signal,
      onWaiting: () => options.onUpdate({ stage: "queued" }),
      onSubmit: () => {},
      submit: async () => {
        const response = await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(signal ? [signal] : [])]),
          body: JSON.stringify({ prompt: options.prompt, duration: options.duration, quality: options.quality, requestId, delivery: "chat-job" }),
        }).catch(() => null)
        signal?.throwIfAborted()
        if (response?.status === 202) {
          const accepted = await response.json().catch(() => null)
          signal?.throwIfAborted()
          if (typeof accepted?.jobId === "string" && JOB_ID.test(accepted.jobId) && MOTION_STAGES.includes(accepted.stage)) {
            return Response.json(accepted, { status: 202 })
          }
        } else if (response) {
          if (response.status < 500) return response
          // Known pre-admission errors (e.g. a disabled runtime) are final.
          const failure = await response.json().catch(() => null)
          signal?.throwIfAborted()
          if (failure?.ok === false && typeof failure.error === "string") return Response.json(failure, { status: response.status })
        }
        const recovered = await readMotionStatus(requestId, signal, Date.now() + 15_000, true)
        return Response.json(recovered, { status: 202 })
      },
    })
    let result = submitted.result
    if (submitted.response.status !== 202 || !JOB_ID.test(result?.jobId || "")) {
      throw new Error(result?.error || "Malik Motion не принял задачу.")
    }
    jobUrl = ENDPOINT + "?job=" + result.jobId
    const jobId = result.jobId
    const deadline = Date.now() + 360_000
    for (;;) {
      signal?.throwIfAborted()
      if (result.stage === "ready") {
        return verifiedMotionResult(result, options.duration)
      }
      if (result.stage === "failed" || result.stage === "cancelled") {
        throw new Error(result.error || "Рендер остановлен.")
      }
      const queuePosition = result.stage === "queued" && Number.isSafeInteger(result.queuePosition) && result.queuePosition > 0 ? result.queuePosition : undefined
      options.onUpdate({ stage: result.stage, mode: result.mode, previewUrl: result.previewUrl, queuePosition })
      result = await readMotionStatus(jobId, signal, deadline)
    }
  } finally {
    signal?.removeEventListener("abort", cancel)
    if (signal?.aborted) cancel()
  }
}
