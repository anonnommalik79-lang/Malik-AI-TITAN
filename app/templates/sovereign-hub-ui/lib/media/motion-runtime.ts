import {spawn} from "node:child_process"
import {access,readFile} from "node:fs/promises"
import {resolve,join,delimiter} from "node:path"
import type { MotionQuality } from "./motion-quality"

export type MotionRuntime={python:string;script:string;env:NodeJS.ProcessEnv}
const shared=globalThis as typeof globalThis & {malikMotionRenderBusy?:boolean}
export function acquireMotionSlot(){
  if(shared.malikMotionRenderBusy)return null
  shared.malikMotionRenderBusy=true
  return ()=>{shared.malikMotionRenderBusy=false}
}

// The six-second HD smoke observed ~84 MiB for Python + FFmpeg. Keep
// additional headroom for complexity and other work in the same container.
const MOTION_HD_HEADROOM = 128 * 1024 * 1024
// Standard still needs Skia + an encoder subprocess. Reject only severe
// pressure; keep standard available when the larger HD reserve is not met.
// These are launch floors, not guarantees of a successful render.
const MOTION_STANDARD_HEADROOM = 32 * 1024 * 1024
export function motionMemoryIsLow(quality: MotionQuality) {
  const limit = process.constrainedMemory?.()
  // Without a known OS limit, don't treat host-wide free memory as a
  // measurement of this container's headroom.
  if (!Number.isSafeInteger(limit) || limit <= 0) return false
  const available = process.availableMemory?.()
  const floor = quality === "1080p" ? MOTION_HD_HEADROOM : MOTION_STANDARD_HEADROOM
  return Number.isSafeInteger(available) && available >= 0 && available < floor
}

export async function motionRuntime(kind:"legacy"|"motion"):Promise<MotionRuntime|null>{
  if(process.env.MALIK_MOTION_ENABLED==="0"||process.env.VERCEL==="1")return null
  const root=resolve(/* turbopackIgnore: true */ process.cwd(),".malik-motion")
  const windows = process.platform === "win32"
  const python=windows ? join(root,"Scripts","python.exe") : join(root,"bin","python")
  const script=resolve(/* turbopackIgnore: true */ process.cwd(),kind==="legacy"?"video-engine/render.py":"scripts/procedural-video/render.py")
  const arch=process.arch==="arm64"?"aarch64-linux-gnu":"x86_64-linux-gnu"
  try{
    if((await readFile(join(root,"ready"),"utf8")).trim()!=="skia-runtime-v1")return null
    await access(python);await access(script)
  }catch{return null}
  return {python,script,env:{
    NODE_ENV:process.env.NODE_ENV||"production",
    ...(windows ? { SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot || "C:/Windows", "System32"), PYTHONUTF8: "1" } : { PATH: "/usr/bin:/bin" }),
    LANG:"C.UTF-8",PYTHONNOUSERSITE:"1",
    LD_LIBRARY_PATH:[join(root,"gl","usr","lib",arch),join(root,"gl","lib",arch),process.env.LD_LIBRARY_PATH].filter(Boolean).join(delimiter),
    OPENBLAS_NUM_THREADS:"1",OMP_NUM_THREADS:"1",PYTHONUNBUFFERED:"1",
  }}
}
export function runMotion(runtime:MotionRuntime,args:string[],timeout:number,input?:string,signal?:AbortSignal,options?:{cwd:string; onEvent:(line:string)=>void}){
  return new Promise<void>((resolve,reject)=>{
    if(signal?.aborted){reject(new Error("Render cancelled"));return}
    const child=spawn(runtime.python,[runtime.script,...args],{stdio:["pipe","pipe","pipe"],shell:false,detached:process.platform!=="win32",env:runtime.env,cwd:options?.cwd})
    let stderr="",timedOut=false,cancelled=false
    child.stderr.on("data",chunk=>{stderr=(stderr+String(chunk)).slice(-3000)})
    if (options) {
      let partial = ""
      child.stdout.setEncoding("utf8")
      child.stdout.on("data", (chunk: string) => {
        const lines = (partial + chunk).split("\n")
        partial = (lines.pop() || "").slice(-256)
        for (const line of lines) options.onEvent(line)
      })
    } else {
      child.stdout.resume()
    }
    child.stdin.on("error",()=>{})
    const kill=()=>{try{if(process.platform!=="win32"&&child.pid)process.kill(-child.pid,"SIGKILL");else child.kill("SIGKILL")}catch{child.kill("SIGKILL")}}
    const abort=()=>{cancelled=true;kill()}
    const timer=setTimeout(()=>{timedOut=true;kill()},timeout)
    const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener("abort",abort)}
    signal?.addEventListener("abort",abort,{once:true})
    if(signal?.aborted)abort()
    child.on("error",error=>{cleanup();reject(error)})
    child.on("close",code=>{cleanup();if(code===0&&!timedOut&&!cancelled)resolve();else reject(new Error(cancelled?"Render cancelled":timedOut?"Render timed out":stderr||"Render failed"))})
    child.stdin.end(input)
  })
}
export async function readMotionBody(req:Request,maxBytes:number){
  if(Number(req.headers.get("content-length")||0)>maxBytes)throw new Error("Input too large")
  const reader=req.body?.getReader()
  if(!reader)throw new Error("Missing input")
  let size=0,value=""
  const decoder=new TextDecoder()
  try{
    for(;;){
      const chunk=await reader.read()
      if(chunk.done)break
      size+=chunk.value.byteLength
      if(size>maxBytes){await reader.cancel();throw new Error("Input too large")}
      value+=decoder.decode(chunk.value,{stream:true})
    }
    return JSON.parse(value+decoder.decode())
  }finally{reader.releaseLock()}
}
