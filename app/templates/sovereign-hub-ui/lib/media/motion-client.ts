import type { MotionCaptionUrls, MotionFormat, MotionQuality } from "./motion-quality"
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
export async function submitMotionWithRetry(options:Options){
  const now=options.now||Date.now
  const pause=options.pause||abortablePause
  const deadline=now()+150000
  for(let attempt=0;attempt<=30;attempt++){
    options.signal?.throwIfAborted()
    options.onSubmit()
    const response=await options.submit()
    const result=await response.json().catch(()=>({}))
    options.signal?.throwIfAborted()
    if(response.status!==429||!["MOTION_BUSY","video_queue_full"].includes(result?.code))return {response,result}
    const hint = response.headers.get("Retry-After")?.trim()
    const ms = !hint ? 5000 : /^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - now()
    const delay = Number.isFinite(ms) ? Math.max(3000, ms) : 5000
    if(attempt===30||now()+delay>deadline)throw new Error("Движок всё ещё занят. Попробуйте позднее.")
    options.onWaiting()
    await pause(delay,options.signal)
  }
  throw new Error("Движок занят.")
}


const ENDPOINT = "/api/procedural-video"
type RenderedMotion = { videoUrl: string; previewUrl?: string; mode?: MotionUpdate["mode"]; bytes?: number; format?: MotionFormat; captionUrls?: MotionCaptionUrls }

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
          if (accepted?.jobId && accepted?.stage) return Response.json(accepted, { status: 202 })
        } else if (response && response.status < 500) return response
        // An interrupted POST may already have started a render. Look up the
        // original idempotency key once, never submit a second render blindly.
        const recovered = await fetch(jobUrl, {
          cache: "no-store",
          signal: AbortSignal.any([AbortSignal.timeout(12_000), ...(signal ? [signal] : [])]),
        }).catch(() => null)
        signal?.throwIfAborted()
        if (recovered?.ok) {
          const job = await recovered.json().catch(() => null)
          if (job?.jobId === requestId) return Response.json(job, { status: 202 })
        }
        if (response && !response.bodyUsed) return response
        throw new Error("Не удалось подтвердить запуск рендера. Проверьте соединение.")
      },
    })
    let result = submitted.result
    if (submitted.response.status !== 202 || !/^[a-f0-9-]{36}$/i.test(result?.jobId || "")) {
      throw new Error(result?.error || "Malik Motion не принял задачу.")
    }
    jobUrl = ENDPOINT + "?job=" + result.jobId
    const jobId = result.jobId
    const deadline = Date.now() + 360_000
    let transientErrors = 0
    for (;;) {
      signal?.throwIfAborted()
      if (Date.now() >= deadline) throw new Error("Malik Motion не завершил задачу вовремя.")
      if (result) {
        if (result.jobId !== jobId || !result.stage) throw new Error("Получен неверный статус задачи Malik Motion.")
        if (result.stage === "ready") {
          return verifiedMotionResult(result, options.duration)
        }
        if (result.stage === "failed" || result.stage === "cancelled") {
          throw new Error(result.error || "Рендер остановлен.")
        }
        const queuePosition = result.stage === "queued" && Number.isSafeInteger(result.queuePosition) && result.queuePosition > 0 ? result.queuePosition : undefined
        options.onUpdate({ stage: result.stage, mode: result.mode, previewUrl: result.previewUrl, queuePosition })
      }
      await abortablePause(2000, signal)
      const response = await fetch(jobUrl, {
        cache: "no-store",
        signal: AbortSignal.any([AbortSignal.timeout(12_000), ...(signal ? [signal] : [])]),
      }).catch(() => null)
      if (!response || response.status === 502 || response.status === 503 || response.status === 504) {
        if (++transientErrors > 4) throw new Error("Malik Motion потерял соединение с сервером.")
        result = null
        continue
      }
      result = await response.json().catch(() => null)
      signal?.throwIfAborted()
      if (!response.ok) throw new Error(result?.error || "Malik Motion не нашёл задачу.")
      if (!result) {
        if (++transientErrors > 4) throw new Error("Не удалось прочитать статус рендера.")
        continue
      }
      transientErrors = 0
    }
  } finally {
    signal?.removeEventListener("abort", cancel)
    if (signal?.aborted) cancel()
  }
}
