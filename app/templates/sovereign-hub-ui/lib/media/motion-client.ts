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
