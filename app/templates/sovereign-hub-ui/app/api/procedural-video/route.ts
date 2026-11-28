import {resolveMediaUser} from "@/lib/media/request"
import {execFile} from "node:child_process"
import {promisify} from "node:util"
import {mkdtemp,writeFile,readFile,rm,access,stat} from "node:fs/promises"
import {tmpdir} from "node:os"
import {join,resolve} from "node:path"
export const runtime="nodejs"
export const dynamic="force-dynamic"
export const maxDuration=120
const run=promisify(execFile)
const kinds=new Set(["blackhole","magnetar","orbit","football","graphic"])
let busy=false
let lastRender=0
const perUser=new Map<string,number>()
const json=(message:string,status:number)=>Response.json({ok:false,error:message},{status,headers:{"Cache-Control":"no-store"}})
export async function POST(req:Request){
  if(process.env.MALIK_MOTION_ENABLED==="0")return json("Движок отключён.",503)
  const user=await resolveMediaUser(req)
  if(!user.authenticated||user.userId==="guest")return json("Войдите в аккаунт.",401)
  if(Number(req.headers.get("content-length")||0)>12000)return json("Запрос слишком большой.",413)
  const raw=await req.text()
  if(raw.length>12000)return json("Запрос слишком большой.",413)
  let body:any
  try{body=JSON.parse(raw)}catch{return json("Некорректный JSON.",400)}
  const duration=Number(body?.duration)
  if(!Number.isInteger(duration)||duration<4||duration>30||!Array.isArray(body?.scenes)||body.scenes.length<1||body.scenes.length>8)return json("4–30 секунд, 1–8 сцен.",400)
  const scenes=body.scenes.map((s:any)=>({kind:String(s?.kind||""),caption:String(s?.caption||"").trim()}))
  if(scenes.some((s:{kind:string,caption:string})=>!kinds.has(s.kind)||!s.caption||s.caption.length>100))return json("Проверьте типы сцен и подписи (до 100 символов).",400)
  const now=Date.now()
  for(const [key,ts] of perUser)if(now-ts>86400000)perUser.delete(key)
  if(busy||now-lastRender<15000)return json("Рендер занят. Повторите чуть позже.",429)
  if(user.plan!=="owner"&&now-(perUser.get(user.userId)||0)<600000)return json("Бесплатный рендер доступен раз в 10 минут.",429)
  const python=resolve(process.cwd(),".malik-motion/bin/python")
  const script=resolve(process.cwd(),"scripts/procedural-video/render.py")
  try{await access(python);await access(script)}catch{return json("Skia не установлен на сервере. Проверьте лог сборки.",503)}
  if(busy)return json("Рендер занят.",429)
  busy=true;lastRender=now;perUser.set(user.userId,now)
  let dir:string|undefined
  try{
    dir=await mkdtemp(join(tmpdir(),"malik-motion-"))
    const input=join(dir,"input.json"),output=join(dir,"video.mp4")
    await writeFile(input,JSON.stringify({duration,scenes}),{mode:0o600})
    await run(python,[script,input,output],{timeout:90000,maxBuffer:128000,killSignal:"SIGKILL",env:{...process.env,LD_LIBRARY_PATH:[resolve(process.cwd(),".malik-motion/gl/usr/lib",process.arch==="arm64"?"aarch64-linux-gnu":"x86_64-linux-gnu"),resolve(process.cwd(),".malik-motion/gl/lib",process.arch==="arm64"?"aarch64-linux-gnu":"x86_64-linux-gnu"),process.env.LD_LIBRARY_PATH].filter(Boolean).join(":"),OPENBLAS_NUM_THREADS:"1",OMP_NUM_THREADS:"1"}})
    const info=await stat(output)
    if(info.size>32*1024*1024||info.size<1024)throw Error("Invalid output size")
    const data=await readFile(output)
    return new Response(new Uint8Array(data),{headers:{"Content-Type":"video/mp4","Content-Disposition":"attachment; filename=malik-motion.mp4","Cache-Control":"private, no-store"}})
  }catch(e){console.error("Malik Motion render failed",e instanceof Error?e.message.slice(0,500):"unknown");perUser.delete(user.userId);return json("Не удалось завершить рендер. Проверьте зависимости или сократите длительность.",503)}
  finally{busy=false;if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{})}
}
