"use client"

import { useState } from "react"
import type { ScreenshotMark } from "@/lib/ai/screenshot-tutorial"
import "./screenshot-tutorial.css"

/** Marks are separate CSS boxes; image pixels are never edited or regenerated. */
export default function MalikScreenshotTutorial({src,name,marks,locale = "ru"}: {
  src: string; name?: string; marks: ScreenshotMark[]; locale?: "ru" | "kk" | "en"
}) {
  const [zoom, setZoom] = useState(false)
  const [decoded, setDecoded] = useState("")
  const [failed, setFailed] = useState("")
  const [selected, setSelected] = useState<number | null>(null)
  const labels = {
    ru: {heading:"Отметки на вашем скриншоте", zoom:"Увеличить", reset:"Уменьшить", original:"Исходный скриншот"},
    kk: {heading:"Скриншотыңыздағы белгілер", zoom:"Үлкейту", reset:"Кішірейту", original:"Түпнұсқа скриншот"},
    en: {heading:"Marks on your screenshot", zoom:"Zoom in", reset:"Zoom out", original:"Original screenshot"},
  }[locale]
  if (!src || failed === src || !marks.length) return null
  const ready = decoded === src
  return <figure className="malik-screenshot-tutorial" data-malik-screenshot-tutorial>
    <div className="malik-screenshot-title">
      <figcaption>{labels.heading}</figcaption>
      {ready ? <button type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}
        className="malik-screenshot-control">{zoom ? labels.reset : labels.zoom}</button> : null}
    </div>
    <div className="malik-screenshot-viewport">
      <div className="malik-screenshot-image-box" style={{width: zoom ? "200%" : "100%"}}>
        <img src={src} alt={name || labels.original} className="malik-screenshot-image" decoding="async" loading="lazy"
          onLoad={() => setDecoded(src)} onError={() => setFailed(src)} />
        {ready ? marks.map(({box:[x,y,w,h]},index) => <span key={index} aria-hidden="true"
          className="malik-screenshot-mark"
          data-malik-screenshot-box={index + 1}
          style={{left:`${x*100}%`,top:`${y*100}%`,width:`${w*100}%`,height:`${h*100}%`,
            opacity:selected === null || selected === index ? 1 : .35}}>
          <span className="malik-screenshot-number">{index + 1}</span>
        </span>) : null}
      </div>
    </div>
    {ready ? <ol className="malik-screenshot-steps">
      {marks.map(({label},index) => <li key={label}>
        <button type="button" aria-pressed={selected === index} onClick={() => setSelected(selected === index ? null : index)}
          className="malik-screenshot-control">{index + 1}. {label}</button>
      </li>)}
    </ol> : null}
  </figure>
}
