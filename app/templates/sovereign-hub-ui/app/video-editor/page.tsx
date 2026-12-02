"use client"

import { useEffect, useRef, useState } from "react"
import type { CSSProperties, FormEvent } from "react"
import { VIDEO_EDITOR_MAX_CLIPS, VIDEO_EDITOR_MAX_INPUT, videoEditSpec } from "@/lib/media/video-editor-contract"

type Clip = { file: File; start: string; end: string; id: string }
const box: CSSProperties = { border: "1px solid #414141", borderRadius: 12, padding: "10px 12px", background: "#191919", color: "white" }

export default function VideoEditor() {
  const [clips, setClips] = useState<Clip[]>([])
  const [layout, setLayout] = useState<"portrait" | "landscape">("portrait")
  const [mute, setMute] = useState(false)
  const [error, setError] = useState("")
  const [url, setUrl] = useState("")
  const [busy, setBusy] = useState(false)
  const current = useRef<AbortController | null>(null)
  const output = useRef("")
  useEffect(() => () => { current.current?.abort(); if (output.current) URL.revokeObjectURL(output.current) }, [])
  function select(files: File[]) {
    setError("")
    if (files.length > VIDEO_EDITOR_MAX_CLIPS || files.reduce((sum, file) => sum + file.size, 0) > VIDEO_EDITOR_MAX_INPUT) {
      setError("Выберите до 3 исходников общим размером до 12 МБ.")
      return
    }
    setClips(files.map(file => ({ file, id: crypto.randomUUID(), start: "0", end: "" })))
  }
  function move(i: number, d: number) {
    const at = i + d
    if (at < 0 || at >= clips.length) return
    const next = clips.slice()
    ;[next[i], next[at]] = [next[at], next[i]]
    setClips(next)
  }
  function update(id: string, key: "start" | "end", value: string) {
    setClips(previous => previous.map(clip => clip.id === id ? { ...clip, [key]: value } : clip))
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (current.current) return
    const spec = videoEditSpec({ clips: clips.map(clip => ({ start: +clip.start, end: +clip.end })), layout, mute })
    if (!spec) { setError("Проверьте интервалы. Каждый клип от 0,5 секунды, весь монтаж до 20 секунд."); return }
    const controller = new AbortController()
    current.current = controller
    setBusy(true)
    setError("")
    const body = new FormData()
    body.set("spec", JSON.stringify(spec))
    for (const clip of clips) body.append("clips", clip.file)
    try {
      const response = await fetch("/api/media/video/edit", { method: "POST", body, signal: controller.signal })
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "Не удалось завершить монтаж.")
      if (response.headers.get("content-type") !== "video/mp4") throw new Error("Сервер не вернул MP4.")
      const video = await response.blob()
      controller.signal.throwIfAborted()
      if (output.current) URL.revokeObjectURL(output.current)
      output.current = URL.createObjectURL(video)
      setUrl(output.current)
    } catch (err) {
      setError(controller.signal.aborted ? "Монтаж отменён." : err instanceof Error ? err.message : "Не удалось завершить монтаж.")
    } finally {
      if (current.current === controller) current.current = null
      setBusy(false)
    }
  }

  return <main style={{ minHeight: "100dvh", background: "#101010", color: "#fff", padding: "28px 16px" }}>
    <div style={{ maxWidth: 620, margin: "auto", display: "grid", gap: 18 }}>
      <a href="/" style={{ color: "#bbb" }}>← Назад в Malik AI</a>
      <header>
        <h1 style={{ fontSize: 32, fontWeight: 650, marginBottom: 6 }}>Монтаж видео</h1>
        <p style={{ color: "#bbb" }}>Обрежьте, переставьте и склейте до трёх видео. Готовый результат можно посмотреть и скачать в MP4.</p>
      </header>
      <form onSubmit={submit}>
        <fieldset disabled={busy} style={{ margin: 0, minWidth: 0, border: 0, padding: 0, display: "grid", gap: 14 }}>
          <label htmlFor="editor-clips" style={{ display: "grid", gap: 8 }}>
            Исходники MP4, MOV или WebM · до 12 МБ вместе
            <input id="editor-clips" type="file" accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm" multiple
              onChange={e => select(Array.from(e.currentTarget.files || []))} style={{ ...box, width: "100%" }} />
          </label>
          {clips.map((clip, i) => <section key={clip.id} style={{ ...box, display: "grid", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <strong style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{i + 1}. {clip.file.name}</strong>
              <button type="button" aria-label={`Поднять клип ${i + 1}`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button type="button" aria-label={`Опустить клип ${i + 1}`} disabled={i === clips.length - 1} onClick={() => move(i, 1)}>↓</button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {(["start", "end"] as const).map(key => <label key={key}>{key === "start" ? "Начало, с" : "Конец, с"}
                <input required type="number" min="0" max="180" step="0.001" inputMode="decimal" value={clip[key]} onChange={e => update(clip.id, key, e.target.value)} style={{ ...box, width: "100%" }} />
              </label>)}
            </div>
          </section>)}
          <label style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>Кадр
            <select value={layout} onChange={e => setLayout(e.target.value === "landscape" ? "landscape" : "portrait")} style={box}>
              <option value="portrait">Вертикальный · 9:16</option>
              <option value="landscape">Горизонтальный · 16:9</option>
            </select>
          </label>
          <label><input type="checkbox" checked={mute} onChange={e => setMute(e.target.checked)} /> Убрать звук</label>
          <button type="submit" disabled={!clips.length} style={{ ...box, background: "#fff", color: "#111", fontWeight: 600, opacity: clips.length ? 1 : .55 }}>Экспортировать MP4</button>
        </fieldset>
        {busy && <p role="status" style={{ marginTop: 12 }}>Монтирую и проверяю MP4… <button type="button" onClick={() => current.current?.abort()} style={box}>Отменить</button></p>}
      </form>
      {error && <p role="alert" style={{ color: "#ffaca5" }}>{error}</p>}
      {url && <section aria-label="Результат монтажа" style={{ display: "grid", gap: 10 }}>
        <video key={url} src={url} controls playsInline style={{ width: "100%", maxHeight: "65dvh", background: "#080808" }} />
        <a href={url} download="malik-edit.mp4" style={box}>Скачать MP4</a>
      </section>}
      <small style={{ color: "#999" }}>До 20 секунд за экспорт. Скачайте результат перед закрытием страницы.</small>
    </div>
  </main>
}
