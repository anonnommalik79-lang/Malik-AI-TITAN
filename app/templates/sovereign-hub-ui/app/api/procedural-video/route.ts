import {planMotionStoryboard} from "@/lib/media/motion-storyboard"
import {saveMediaAssetAsync} from "@/lib/media/asset-store"
import {resolveMediaUser} from "@/lib/media/request"
import {motionRuntime,runMotion,acquireMotionSlot,readMotionBody} from "@/lib/media/motion-runtime"
import {mkdtemp,writeFile,readFile,rm,stat} from "node:fs/promises"
import {tmpdir} from "node:os"
import {join} from "node:path"
export const runtime="nodejs"
export const dynamic="force-dynamic"
export const maxDuration=180
const kinds=new Set(["blackhole","magnetar","orbit","football","graphic"])
let busy=false
let lastRender=0
const perUser=new Map<string,number>()
const json=(message:string,status:number)=>Response.json({ok:false,error:message},{status,headers:{"Cache-Control":"no-store"}})
const busyResponse=()=>Response.json({ok:false,code:"MOTION_BUSY",error:"Движок занят другим видео."},{status:429,headers:{"Cache-Control":"no-store","Retry-After":"5"}})
export async function GET(){
  const available=Boolean(await motionRuntime("motion"))
  return Response.json({ok:available,engine:"Malik Motion",runtimeReady:available},{status:available?200:503,headers:{"Cache-Control":"no-store"}})
}
export async function POST(req:Request){
  if(req.headers.get("sec-fetch-site")==="cross-site")return json("Forbidden",403)
  if(process.env.MALIK_MOTION_ENABLED==="0")return json("Движок отключён.",503)
  const user=await resolveMediaUser(req)
  if(!user.authenticated||user.userId==="guest")return json("Войдите в аккаунт.",401)
  if(Number(req.headers.get("content-length")||0)>12000)return json("Запрос слишком большой.",413)
  let body:any
  try{body=await readMotionBody(req,12000)}catch(e){return json("Некорректный или слишком большой запрос.",e instanceof Error&&e.message==="Input too large"?413:400)}
  const duration=Number(body?.duration)
  if(!Number.isInteger(duration)||duration<4||duration>30)return json("Длительность: 4–30 секунд.",400)
  const prompt=typeof body?.prompt==="string"?body.prompt.trim():""
  if(prompt.length>1600)return json("Описание: до 1600 символов.",400)
  if(!prompt&&(!Array.isArray(body?.scenes)||body.scenes.length<1||body.scenes.length>8))return json("Добавьте описание или 1–8 сцен.",400)
  let scenes=prompt?[]:body.scenes.map((s:any)=>({kind:String(s?.kind||""),caption:String(s?.caption||"").trim()}))
  if(scenes.some((s:{kind:string,caption:string})=>!kinds.has(s.kind)||!s.caption||s.caption.length>100))return json("Проверьте типы сцен и подписи (до 100 символов).",400)
  const now=Date.now()
  for(const [key,ts] of perUser)if(now-ts>86400000)perUser.delete(key)
  if(busy||now-lastRender<15000)return busyResponse()
  if(user.plan!=="owner"&&now-(perUser.get(user.userId)||0)<600000)return json("Бесплатный рендер доступен раз в 10 минут.",429)
  const motion=await motionRuntime("motion")
  if(!motion)return json("Skia недоступен на этом сервере. Проверьте CPU runtime Render.",503)
  if(req.signal.aborted)return json("Запрос остановлен.",499)
  const admittedAt=Date.now()
  if(busy||admittedAt-lastRender<15000)return busyResponse()
  if(user.plan!=="owner"&&admittedAt-(perUser.get(user.userId)||0)<600000)return json("Бесплатный рендер доступен раз в 10 минут.",429)
  const release=acquireMotionSlot()
  if(!release)return busyResponse()
  busy=true;lastRender=admittedAt;perUser.set(user.userId,admittedAt)
  let dir:string|undefined
  try{
    if(prompt){
      const signal=AbortSignal.any([req.signal,AbortSignal.timeout(55000)])
      const plan=await planMotionStoryboard(prompt,duration,user.userId,user.plan,signal).catch(()=>{console.warn("[Malik Motion] planner infrastructure failure");return null})
      if(!plan){perUser.delete(user.userId);return json("ИИ не смог подготовить сцены. Повторите запрос или используйте ручной режим.",503)}
      scenes=plan
    }
    dir=await mkdtemp(join(tmpdir(),"malik-motion-"))
    const input=join(dir,"input.json"),output=join(dir,"video.mp4")
    await writeFile(input,JSON.stringify({duration,scenes}),{mode:0o600})
    await runMotion(motion,[input,output],90000,undefined,req.signal)
    const info=await stat(output)
    if(info.size>32*1024*1024||info.size<1024)throw Error("Invalid output size")
    const data=await readFile(output)
    if(data.toString("ascii",4,8)!=="ftyp")throw Error("Invalid MP4 header")
    if(body?.delivery==="chat"){
      if(req.signal.aborted)return json("Запрос остановлен.",499)
      const asset=await saveMediaAssetAsync({buffer:data,mime:"video/mp4",ownerUserId:user.userId})
      if(!asset)return json("MP4 создан, но не удалось сохранить файл. Повторите запрос.",503)
      return Response.json({ok:true,videoUrl:asset.url+"?file=motion.mp4",bytes:asset.bytes,provider:"Malik Motion"},{headers:{"Cache-Control":"private, no-store"}})
    }
    return new Response(new Uint8Array(data),{headers:{"Content-Type":"video/mp4","Content-Disposition":"attachment; filename=malik-motion.mp4","Cache-Control":"private, no-store"}})
  }catch(e){console.error("Malik Motion render failed",e instanceof Error?e.message.slice(0,500):"unknown");perUser.delete(user.userId);return json(e instanceof Error&&e.message==="Render timed out"?"Сервер не успел завершить рендер. Попробуйте более короткое видео.":"Ошибка формирования MP4. Повторите запрос.",503)}
  finally{if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});busy=false;release()}
}
