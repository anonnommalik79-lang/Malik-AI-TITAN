import type { MotionLocale } from "./motion-brief"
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
    if(response.status!==429||result?.code!=="MOTION_BUSY")return {response,result}
    const seconds=Number(response.headers.get("Retry-After"))||5
    const delay=Math.min(10000,Math.max(3000,seconds*1000))
    if(attempt===30||now()+delay>deadline)throw new Error("Движок всё ещё занят. Попробуйте позднее.")
    options.onWaiting()
    await pause(delay,options.signal)
  }
  throw new Error("Движок занят.")
}


const ENDPOINT = "/api/procedural-video"
type RenderedMotion = { videoUrl: string; previewUrl?: string; mode?: MotionUpdate["mode"]; bytes?: number; format?: MotionFormat; captionUrls?: MotionCaptionUrls; narration?: { locale: MotionLocale } }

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
  const cancel = () => {
    void fetch(jobUrl, { method: "DELETE", keepalive: true }).catch(() => {})
  }
  signal?.addEventListener("abort", cancel, { once: true })
  try {
    const submitted = await submitMotionWithRetry({
      signal,
      onWaiting: () => options.onUpdate({ stage: "queued" }),
      onSubmit: () => {},
      submit: () => fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(signal ? [signal] : [])]),
        body: JSON.stringify({ prompt: options.prompt, duration: options.duration, quality: options.quality, requestId, delivery: "chat-job" }),
      }),
    })
    let result = submitted.result
    if (submitted.response.status !== 202 || !/^[a-f0-9-]{36}$/i.test(result?.jobId || "")) {
      throw new Error(result?.error || "Malik Motion не принял задачу.")
    }
    jobUrl = ENDPOINT + "?job=" + result.jobId
    const deadline = Date.now() + 360_000
    let transientErrors = 0
    for (;;) {
      signal?.throwIfAborted()
      if (Date.now() >= deadline) throw new Error("Malik Motion не завершил задачу вовремя.")
      if (result) {
        if (result.stage === "ready") {
          if (!/^\/api\/media\/asset\/[a-f0-9-]{36}\?file=motion\.mp4$/i.test(result.videoUrl || "")) {
            throw new Error("Malik Motion не вернул проверенный MP4.")
          }
          return result
        }
        if (result.stage === "failed" || result.stage === "cancelled") {
          throw new Error(result.error || "Рендер остановлен.")
        }
        options.onUpdate({ stage: result.stage, mode: result.mode, previewUrl: result.previewUrl })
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
      transientErrors = 0
      result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error || "Malik Motion не нашёл задачу.")
    }
  } finally {
    signal?.removeEventListener("abort", cancel)
    if (signal?.aborted) cancel()
  }
}
