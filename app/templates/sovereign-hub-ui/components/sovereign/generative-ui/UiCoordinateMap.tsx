"use client"

import { useId, useMemo, useState } from "react"
import { projectCoordinateMap } from "@/lib/generative-ui/coordinate-map"
import type { CoordinateMapBlock } from "@/lib/generative-ui/protocol"

const ZOOMS = [1, 2, 4] as const
const COPY = {
  ru: { plain: "WGS84 · широта, долгота · без картографической подложки", closer: "Увеличить карту", farther: "Уменьшить карту", fit: "Показать все точки", wrap: "Долготы показаны через линию перемены дат.", off: "Точка вне кадра. Уменьшите масштаб.", list: "Точки на карте" },
  en: { plain: "WGS84 · latitude, longitude · no basemap tiles", closer: "Zoom in", farther: "Zoom out", fit: "Fit all points", wrap: "Longitudes are shown across the antimeridian.", off: "This point is outside the frame. Zoom out.", list: "Points on the map" },
  kk: { plain: "WGS84 · ендік, бойлық · карта қабаты жоқ", closer: "Картаны үлкейту", farther: "Картаны кішірейту", fit: "Барлық нүктені көрсету", wrap: "Бойлықтар күн ауысу сызығы арқылы көрсетілген.", off: "Нүкте кадрдан тыс. Картаны кішірейтіңіз.", list: "Картадағы нүктелер" },
}

export function UiCoordinateMap({ block }: { block: CoordinateMapBlock }) {
  const [zoomIndex, setZoomIndex] = useState(0)
  const [active, setActive] = useState<number | null>(null)
  const titleId = useId()
  const copy = COPY[block.language]
  const view = useMemo(() => projectCoordinateMap(block.points, 480, 260, { padding: 26, zoom: ZOOMS[zoomIndex] }), [block.points, zoomIndex])
  if (!view) return null
  const outside = (point: { x: number; y: number }) => point.x < 10 || point.y < 10 || point.x > view.width - 10 || point.y > view.height - 10
  const selected = active === null ? undefined : view.points[active]
  return <figure className="mgu-coordinate-map" aria-labelledby={titleId}>
    <figcaption>
      <strong id={titleId}>{block.title}</strong>
      <small>{copy.plain}{view.crossesAntimeridian ? " " + copy.wrap : ""}</small>
    </figcaption>
    <div className="mgu-coordinate-map__toolbar">
      <button type="button" aria-label={copy.farther} disabled={zoomIndex === 0} onClick={() => setZoomIndex(i => Math.max(0, i - 1))}>−</button>
      <output aria-live="polite">{ZOOMS[zoomIndex]}×</output>
      <button type="button" aria-label={copy.closer} disabled={zoomIndex === ZOOMS.length - 1} onClick={() => setZoomIndex(i => Math.min(ZOOMS.length - 1, i + 1))}>+</button>
      {zoomIndex ? <button type="button" className="mgu-coordinate-map__fit" onClick={() => setZoomIndex(0)}>{copy.fit}</button> : null}
    </div>
    <svg aria-hidden="true" viewBox={`0 0 ${view.width} ${view.height}`} className="mgu-coordinate-map__grid">
      {Array.from({ length: 7 }, (_, i) => <line key={`w${i}`} x1={i * 80} x2={i * 80} y1={0} y2={260} />)}
      {Array.from({ length: 6 }, (_, i) => <line key={`h${i}`} x1={0} x2={480} y1={i * 52} y2={i * 52} />)}
      {view.points.map((point, index) => outside(point) ? null : (
        <g key={point.label} data-coordinate-marker={String(index + 1)} transform={`translate(${point.x} ${point.y})`} className={index === active ? "is-active" : undefined}>
          <circle r={11} /><text textAnchor="middle" y={4}>{index + 1}</text>
        </g>
      ))}
    </svg>
    {selected && outside(selected) ? <p role="status" className="mgu-note">{copy.off}</p> : null}
    <ol className="mgu-coordinate-map__points" aria-label={copy.list}>
      {view.points.map((point, index) => <li key={point.label}>
        <button type="button" aria-pressed={index === active} onClick={() => setActive(index === active ? null : index)}>
          <span>{index + 1}. {point.label}</span><small>{point.lat}, {point.lon}</small>
        </button>
      </li>)}
    </ol>
  </figure>
}
