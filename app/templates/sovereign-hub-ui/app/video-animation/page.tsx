"use client"
import { useEffect,useState } from "react"

const themes = [
  ["blackhole","Чёрная дыра"],
  ["magnetar","Магнетар"],
  ["neutron","Нейтронная звезда"],
  ["football","Футбол"],
] as const

export default function VideoAnimationPage(){
  const [theme,setTheme]=useState("blackhole")
  const [title,setTitle]=useState("TON 618")
  const [seconds,setSeconds]=useState(5)
  const [busy,setBusy]=useState(false)
  const [url,setUrl]=useState("")
  const [error,setError]=useState("")
  useEffect(()=>()=>{if(url)URL.revokeObjectURL(url)},[url])
  async function generate(){
    if(busy)return
    setBusy(true);setError("");setUrl("")
    try{
      const response=await fetch("/api/media/procedural-video",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({theme,title,seconds})})
      if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||"Не удалось создать видео.")}
      if(!response.headers.get("content-type")?.startsWith("video/mp4"))throw new Error("Сервер не вернул MP4.")
      setUrl(URL.createObjectURL(await response.blob()))
    }catch(e){setError(e instanceof Error?e.message:"Ошибка генерации.")}
    finally{setBusy(false)}
  }
  return <main className="min-h-screen bg-[#080b13] px-4 py-8 text-white">
    <div className="mx-auto max-w-lg space-y-5">
      <a href="/" className="text-sm text-slate-400">← Malik AI</a>
      <div><p className="text-xs font-semibold tracking-widest text-violet-300">MALIK VIDEO ENGINE · FREE BETA</p><h1 className="mt-2 text-3xl font-bold">Анимация из кода</h1><p className="mt-2 text-sm text-slate-400">Skia + FFmpeg. Оригинальные 2D-сцены, движение, музыка и MP4 без платного видео API.</p></div>
      <div className="space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-5">
        <label className="block text-sm">Сцена<select className="mt-2 w-full rounded-lg border border-slate-600 bg-slate-950 p-3" value={theme} disabled={busy} onChange={e=>{setTheme(e.target.value);setTitle(themes.find(t=>t[0]===e.target.value)?.[1]||"")}}>{themes.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
        <label className="block text-sm">Название<input className="mt-2 w-full rounded-lg border border-slate-600 bg-slate-950 p-3" maxLength={64} value={title} disabled={busy} onChange={e=>setTitle(e.target.value)}/></label>
        <label className="block text-sm">Длительность<select className="mt-2 w-full rounded-lg border border-slate-600 bg-slate-950 p-3" value={seconds} disabled={busy} onChange={e=>setSeconds(Number(e.target.value))}><option value={5}>5 секунд</option><option value={10}>10 секунд</option></select></label>
        <button type="button" onClick={generate} disabled={busy||!title.trim()} className="w-full rounded-xl bg-white p-3 font-bold text-black disabled:opacity-50">{busy?"Рендер кадров…":"Создать MP4"}</button>
        <p className="text-xs text-slate-400">540×960 · 24 FPS · без голоса · 2 видео в день на аккаунт (тестовый лимит). Пока только четыре готовые сцены, не универсальная генерация по промпту.</p>
      </div>
      {error&&<p role="alert" className="rounded-xl border border-red-800 p-3 text-red-300">{error}</p>}
      {url&&<div className="space-y-3"><video src={url} controls playsInline className="mx-auto max-h-[65vh] w-full rounded-xl"/><a download="malik-animation.mp4" href={url} className="block rounded-xl bg-white p-3 text-center font-bold text-black">Скачать MP4</a></div>}
    </div>
  </main>
}
