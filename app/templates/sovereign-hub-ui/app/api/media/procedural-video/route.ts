import { motionRuntime, runMotion, acquireMotionSlot } from "@/lib/media/motion-runtime"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { resolveRequestEntitlement } from "@/lib/server/request-entitlement"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

type Limits = { day: string; total: number; users: Map<string, number>; active: boolean }
const shared = globalThis as typeof globalThis & { malikProceduralLimits?: Limits }
const limits = shared.malikProceduralLimits ??= { day: "", total: 0, users: new Map(), active: false }
const themes = new Set(["blackhole", "magnetar", "neutron", "football"])
const json = (error: string, status: number) => Response.json({ok:false,error}, {status,headers:{"Cache-Control":"no-store"}})

async function body(req: Request) {
  const reader = req.body?.getReader()
  if (!reader) throw new Error("Missing input")
  let size=0
  const decoder=new TextDecoder()
  let value=""
  try {
    for (;;) {
      const chunk=await reader.read()
      if (chunk.done) break
      size+=chunk.value.byteLength
      if (size>4096) { await reader.cancel(); throw new Error("Input too large") }
      value+=decoder.decode(chunk.value,{stream:true})
    }
    return JSON.parse(value+decoder.decode())
  } finally { reader.releaseLock() }
}

export async function POST(req: Request) {
  if(req.headers.get("sec-fetch-site")==="cross-site") return json("Forbidden",403)
  const user=await resolveRequestEntitlement(req).catch(()=>null)
  if(!user?.authenticated) return json("Войдите в Malik AI.",401)
  let input: any
  try { input=await body(req) } catch { return json("Некорректный запрос.",400) }
  const theme=input?.theme
  const seconds=input?.seconds
  const title=typeof input?.title==="string"?input.title.trim():""
  if(typeof theme!=="string"||!themes.has(theme)||!(seconds===5||seconds===10)||!title||title.length>64||/(?![\u007f-\u009f])\p{Cc}/u.test(title)) return json("Выберите сцену, длительность 5 или 10 секунд и заголовок до 64 символов.",400)
  const motion=await motionRuntime("legacy")
  if(!motion) return json("Skia недоступен на этом сервере. Используйте Render с установленным CPU-движком.",503)
  const day=new Date().toISOString().slice(0,10)
  if(limits.day!==day) { limits.day=day;limits.total=0;limits.users.clear() }
  if(limits.active) return json("Рендер занят. Попробуйте чуть позже.",429)
  if(limits.total>=12||(limits.users.get(user.userId)??0)>=2) return json("Дневной лимит тестового CPU-рендера исчерпан.",429)
  const release=acquireMotionSlot()
  if(!release) return json("Рендер занят. Попробуйте чуть позже.",429)
  limits.active=true
  limits.total++
  limits.users.set(user.userId,(limits.users.get(user.userId)??0)+1)
  let dir:string|undefined
  try {
    dir=await mkdtemp(join(tmpdir(),"malik-video-"))
    const output=join(dir,"animation.mp4")
    await runMotion(motion,["--output",output],45000,JSON.stringify({theme,seconds,title}))
    const data=await readFile(output)
    if(data.length<1000||data.length>20*1024*1024||data.toString("ascii",4,8)!=="ftyp") throw new Error("Invalid MP4")
    return new Response(new Uint8Array(data),{headers:{"Content-Type":"video/mp4","Content-Disposition":'inline; filename="malik-animation.mp4"',"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}})
  } catch(e) {
    console.error("procedural video failed",e instanceof Error?e.message.slice(-2000):"unknown")
    return json("Skia не смог завершить рендер. Видео не создано.",503)
  } finally {
    if(dir) await rm(dir,{recursive:true,force:true}).catch(()=>{})
    limits.active=false
    release()
  }
}
