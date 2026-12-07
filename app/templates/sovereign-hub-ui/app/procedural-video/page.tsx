"use client"
import {useEffect,useRef,useState} from "react"
import {MOTION_HD_MAX_SECONDS, type MotionQuality} from "@/lib/media/motion-quality"
const options=[["blackhole","Чёрная дыра"],["magnetar","Магнетар"],["orbit","Космос"],["football","Футбол"],["graphic","Инфографика"]]
export default function MotionPage(){
 const [prompt,setPrompt]=useState("Создай динамичное видео о TON 618: масштаб чёрной дыры, аккреционный диск и сравнение с Землёй.")
 const [manual,setManual]=useState(false)
 const [kind,setKind]=useState("blackhole"),[duration,setDuration]=useState(15)
 const [quality,setQuality]=useState<MotionQuality>("standard")
 const [hd,setHd]=useState(false)
 const maxDuration=quality==="1080p"?MOTION_HD_MAX_SECONDS:30
 const [busy,setBusy]=useState(false),[error,setError]=useState("")
 const [video,setVideo]=useState<{url:string;resolution:string}|null>(null)
 const resultUrl=useRef("")
 const renderRequest=useRef<AbortController|null>(null)
 useEffect(()=>()=>{
  renderRequest.current?.abort()
  renderRequest.current=null
  if(resultUrl.current)URL.revokeObjectURL(resultUrl.current)
  resultUrl.current=""
 },[])
 useEffect(()=>{
  const controller=new AbortController()
  fetch("/api/procedural-video",{signal:controller.signal,cache:"no-store"})
   .then(async res=>{if(res.ok){const capabilities=await res.json();if(!controller.signal.aborted)setHd(capabilities.nativeHd===true)}})
   .catch(()=>{})
  return ()=>controller.abort()
 },[])
 async function generate(){
  if(renderRequest.current)return
  const scenes=prompt.split(/\n+/).map(x=>x.trim()).filter(Boolean).slice(0,8).map(caption=>({caption:caption.slice(0,100),kind}))
  if(!prompt.trim()||(manual&&!scenes.length)){setError("Добавьте сценарий.");return}
  const controller=new AbortController()
  renderRequest.current=controller
  setBusy(true);setError("")
  try{
   const res=await fetch("/api/procedural-video",{
    method:"POST",signal:controller.signal,headers:{"Content-Type":"application/json"},
    body:JSON.stringify(manual?{scenes,duration,quality}:{prompt,duration,quality}),
   })
   if(!res.ok){const j=await res.json().catch(()=>({}));throw Error(j.error||"Ошибка рендера")}
   if(res.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="video/mp4")throw Error("Сервер не вернул MP4")
   const mp4=await res.blob()
   // Match the API's container sanity check. A mislabeled proxy response
   // must not replace the last completed clip or its download.
   if(mp4.size<1024||await mp4.slice(4,8).text()!=="ftyp")throw Error("Сервер вернул повреждённый MP4")
   if(controller.signal.aborted)return
   const next=URL.createObjectURL(mp4),previous=resultUrl.current
   resultUrl.current=next
   setVideo({url:next,resolution:res.headers.get("x-motion-resolution")?.replace("x","×")||""})
   if(previous)URL.revokeObjectURL(previous)
  }catch(e){
   if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Ошибка сети")
  }finally{
   if(renderRequest.current===controller){
    renderRequest.current=null
    setBusy(false)
   }
  }
 }
 return <main style={{minHeight:"100dvh",background:"#0a0d14",color:"#f2f5ff",padding:"32px 20px",fontFamily:"system-ui"}}>
 <section style={{maxWidth:680,margin:"auto",display:"grid",gap:18}}>
 <a href="/" style={{color:"#9db2d4"}}>← Malik AI</a>
 <h1 style={{fontSize:36,margin:0}}>Malik Motion</h1>
 <p style={{color:"#a7b5ce",margin:0}}>ИИ создаёт собственную раскадровку и анимированные векторные сцены. Skia · вертикальный MP4. Экономный CPU-рендер, без API видеогенерации. Не фотореалистичная модель.</p>
 <label><input type="checkbox" checked={manual} onChange={e=>setManual(e.target.checked)} disabled={busy}/> Ручной шаблонный режим</label>
 {manual&&<label>Визуальная тема <select value={kind} onChange={e=>setKind(e.target.value)} style={{display:"block",width:"100%",padding:12,background:"#171d29",color:"white",borderRadius:10}}>{options.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>}
 <label>{manual?"Сценарий — одна подпись на строку (1–8 сцен)":"Опишите видео, которое хотите создать"}<textarea value={prompt} onChange={e=>setPrompt(e.target.value)} rows={6} maxLength={manual?800:1600} style={{display:"block",boxSizing:"border-box",width:"100%",padding:14,background:"#171d29",color:"white",borderRadius:12}}/></label>
 {hd&&<label>Качество <select value={quality} disabled={busy} onChange={e=>{
  const next=e.target.value==="1080p"?"1080p":"standard"
  setQuality(next);if(next==="1080p")setDuration(seconds=>Math.min(seconds,MOTION_HD_MAX_SECONDS))
 }} style={{display:"block",width:"100%",padding:12,background:"#171d29",color:"white",borderRadius:10}}>
  <option value="standard">Стандартное</option><option value="1080p">Нативные 1080×1920 (4–6 сек)</option>
 </select></label>}
 <label>Длительность: {duration} сек <input type="range" min={4} max={maxDuration} disabled={busy} value={duration} onChange={e=>setDuration(Number(e.target.value))} style={{width:"100%"}}/></label>
 <button disabled={busy} onClick={generate} style={{padding:15,borderRadius:12,background:"#e4edff",color:"#0b1323",fontWeight:700,border:0}}>{busy?(manual?"Рендер на сервере…":"ИИ создаёт сцены и рендерит…"):"Создать MP4"}</button>
 {error&&<p role="alert" style={{color:"#ff9999"}}>{error}</p>}
 {video&&<>{video.resolution&&<p>Разрешение MP4: {video.resolution}</p>}<video controls playsInline src={video.url} style={{width:"100%",maxHeight:"70vh",background:"black"}}/><a href={video.url} download="malik-motion.mp4" style={{color:"#a9c9ff"}}>Скачать MP4</a></>}
 </section></main>
}
