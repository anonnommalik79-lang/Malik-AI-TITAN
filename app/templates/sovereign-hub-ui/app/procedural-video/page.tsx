"use client"
import {useEffect,useRef,useState} from "react"
const options=[["blackhole","Чёрная дыра"],["magnetar","Магнетар"],["orbit","Космос"],["football","Футбол"],["graphic","Инфографика"]]
export default function MotionPage(){
 const [prompt,setPrompt]=useState("Создай динамичное видео о TON 618: масштаб чёрной дыры, аккреционный диск и сравнение с Землёй.")
 const [manual,setManual]=useState(false)
 const [kind,setKind]=useState("blackhole"),[duration,setDuration]=useState(15)
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[url,setUrl]=useState("")
 const ref=useRef("")
 useEffect(()=>()=>{if(ref.current)URL.revokeObjectURL(ref.current)},[])
 async function generate(){
  if(busy)return
  const scenes=prompt.split(/\n+/).map(x=>x.trim()).filter(Boolean).slice(0,8).map(caption=>({caption:caption.slice(0,100),kind}))
  if(!prompt.trim()||(manual&&!scenes.length)){setError("Добавьте сценарий.");return}
  setBusy(true);setError("");if(ref.current)URL.revokeObjectURL(ref.current);ref.current="";setUrl("")
  try{
   const res=await fetch("/api/procedural-video",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(manual?{scenes,duration}:{prompt,duration})})
   if(!res.ok){const j=await res.json().catch(()=>({}));throw Error(j.error||"Ошибка рендера")}
   if(!res.headers.get("content-type")?.startsWith("video/mp4"))throw Error("Сервер не вернул MP4")
   ref.current=URL.createObjectURL(await res.blob());setUrl(ref.current)
  }catch(e){setError(e instanceof Error?e.message:"Ошибка сети")}finally{setBusy(false)}
 }
 return <main style={{minHeight:"100dvh",background:"#0a0d14",color:"#f2f5ff",padding:"32px 20px",fontFamily:"system-ui"}}>
 <section style={{maxWidth:680,margin:"auto",display:"grid",gap:18}}>
 <a href="/" style={{color:"#9db2d4"}}>← Malik AI</a>
 <h1 style={{fontSize:36,margin:0}}>Malik Motion</h1>
 <p style={{color:"#a7b5ce",margin:0}}>ИИ создаёт собственную раскадровку и анимированные векторные сцены. Skia · MP4 · 720×1280. Экономный CPU-рендер, без API видеогенерации. Не фотореалистичная модель.</p>
 <label><input type="checkbox" checked={manual} onChange={e=>setManual(e.target.checked)} disabled={busy}/> Ручной шаблонный режим</label>
 {manual&&<label>Визуальная тема <select value={kind} onChange={e=>setKind(e.target.value)} style={{display:"block",width:"100%",padding:12,background:"#171d29",color:"white",borderRadius:10}}>{options.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>}
 <label>{manual?"Сценарий — одна подпись на строку (1–8 сцен)":"Опишите видео, которое хотите создать"}<textarea value={prompt} onChange={e=>setPrompt(e.target.value)} rows={6} maxLength={manual?800:1600} style={{display:"block",boxSizing:"border-box",width:"100%",padding:14,background:"#171d29",color:"white",borderRadius:12}}/></label>
 <label>Длительность: {duration} сек <input type="range" min={4} max={30} value={duration} onChange={e=>setDuration(Number(e.target.value))} style={{width:"100%"}}/></label>
 <button disabled={busy} onClick={generate} style={{padding:15,borderRadius:12,background:"#e4edff",color:"#0b1323",fontWeight:700,border:0}}>{busy?(manual?"Рендер на сервере…":"ИИ создаёт сцены и рендерит…"):"Создать MP4"}</button>
 {error&&<p role="alert" style={{color:"#ff9999"}}>{error}</p>}
 {url&&<><video controls playsInline src={url} style={{width:"100%",maxHeight:"70vh",background:"black"}}/><a href={url} download="malik-motion.mp4" style={{color:"#a9c9ff"}}>Скачать MP4</a></>}
 </section></main>
}
