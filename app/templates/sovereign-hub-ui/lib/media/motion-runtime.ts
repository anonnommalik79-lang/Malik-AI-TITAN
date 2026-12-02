import {spawn} from "node:child_process"
import {access,readFile} from "node:fs/promises"
import {resolve,join,delimiter} from "node:path"

type MotionRuntime={python:string;script:string;env:NodeJS.ProcessEnv}
const shared=globalThis as typeof globalThis & {malikMotionRenderBusy?:boolean}
export function acquireMotionSlot(){
  if(shared.malikMotionRenderBusy)return null
  shared.malikMotionRenderBusy=true
  return ()=>{shared.malikMotionRenderBusy=false}
}

export async function motionRuntime(kind:"legacy"|"motion"):Promise<MotionRuntime|null>{
  if(process.env.MALIK_MOTION_ENABLED==="0"||process.env.VERCEL==="1")return null
  const root=resolve(process.cwd(),".malik-motion")
  const python=join(root,"bin","python")
  const script=resolve(process.cwd(),kind==="legacy"?"video-engine/render.py":"scripts/procedural-video/render.py")
  const arch=process.arch==="arm64"?"aarch64-linux-gnu":"x86_64-linux-gnu"
  try{
    if((await readFile(join(root,"ready"),"utf8")).trim()!=="skia-runtime-v1")return null
    await access(python);await access(script)
  }catch{return null}
  return {python,script,env:{
    NODE_ENV:process.env.NODE_ENV||"production",
    PATH:process.env.PATH,HOME:process.env.HOME,LANG:process.env.LANG||"C.UTF-8",TMPDIR:process.env.TMPDIR,
    LD_LIBRARY_PATH:[join(root,"gl","usr","lib",arch),join(root,"gl","lib",arch),process.env.LD_LIBRARY_PATH].filter(Boolean).join(delimiter),
    OPENBLAS_NUM_THREADS:"1",OMP_NUM_THREADS:"1",PYTHONUNBUFFERED:"1",
  }}
}
export function runMotion(runtime:MotionRuntime,args:string[],timeout:number,input?:string,signal?:AbortSignal){
  return new Promise<void>((resolve,reject)=>{
    if(signal?.aborted){reject(new Error("Render cancelled"));return}
    const child=spawn(runtime.python,[runtime.script,...args],{stdio:["pipe","ignore","pipe"],shell:false,detached:process.platform!=="win32",env:runtime.env})
    let stderr="",timedOut=false,cancelled=false
    child.stderr.on("data",chunk=>{stderr=(stderr+String(chunk)).slice(-3000)})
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
