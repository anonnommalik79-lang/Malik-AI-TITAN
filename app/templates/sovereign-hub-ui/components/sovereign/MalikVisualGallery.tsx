"use client"

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react"
import { preconnect } from "react-dom"
import { isReferenceImageRequest } from "@/lib/ai/image-intent"

import { latinBrandTopic, planReferenceVisuals, referenceSearchTopic, type ReferenceVisualPlan } from "@/lib/ai/reference-visual-policy"
import { isSafeVisualUrl, type MalikVisualImage } from "@/lib/media/reference-catalog"
import { invalidateReferenceImages, referenceCacheKey, reportReferenceImageFailure, subscribeReferenceImages } from "@/lib/media/client-reference-cache"
import { sourceReferencePhoto, sourceReferencePhotos } from "@/lib/media/source-reference-photos"
import type { MalikCitation } from "@/lib/ai/citation-names"
import "./answer-blocks.css"
export { isSafeVisualUrl, type MalikVisualImage } from "@/lib/media/reference-catalog"
const NO_SOURCES: readonly MalikCitation[] = []
export const ReferencePhotoSources = createContext<readonly MalikCitation[]>(NO_SOURCES)

function safeSourceUrl(value?: string): string {
  if (!value) return ""
  try {
    const url = new URL(value)
    return url.protocol === "https:" && !url.username && !url.password ? url.href : ""
  } catch {
    return ""
  }
}

function markReferenceImageLoaded(image: HTMLImageElement) {
  image.setAttribute("data-loaded", "")
  image.toggleAttribute("data-malik-small-image", image.naturalWidth < image.width || image.naturalHeight < image.height)
}

function ReferenceCard({ image, portrait, label, caption, contain = false, onOpen, onFailure }: { image: MalikVisualImage; portrait: boolean; label?: string; caption?: string; contain?: boolean; onOpen: () => void; onFailure?: (url: string) => void }) {
  const [failed, setFailed] = useState(false)
  const source = safeSourceUrl(image.sourceUrl) || image.url
  // A picture that cannot load leaves no empty frame behind: the gallery
  // asks for a replacement, and without one the slot simply disappears.
  if (failed) return null
  return (
    <figure className="min-w-0 overflow-hidden rounded-2xl border border-white/15 bg-black">
      <button type="button" onClick={onOpen} aria-label={"Увеличить изображение: " + image.alt} className={"block w-full overflow-hidden " + (image.role === "logo" ? "bg-white " : "bg-black ") + "focus-visible:outline focus-visible:outline-2 focus-visible:outline-white " + (portrait ? "aspect-[3/4]" : "aspect-[4/3]")}>
        <img
          src={image.url}
          alt={image.alt || "Визуальный референс"}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className={"malik-ref-img h-full w-full " + (image.role === "logo" ? "object-contain p-4" : portrait || contain ? "object-contain" : "object-cover")}
          onLoad={(event) => markReferenceImageLoaded(event.currentTarget)}
          onError={() => { setFailed(true); onFailure?.(image.url) }}
        />
      </button>
      <figcaption className="min-w-0 border-t border-white/10 px-2.5 py-2">
        <span className="block text-sm font-semibold leading-5 text-zinc-100" title={label || image.alt}>{label || image.alt || "Изображение"}</span>
        {caption ? <span className="mt-0.5 block text-xs leading-4 text-zinc-300" data-malik-photo-caption>{caption}</span> : null}
        <a href={source} target="_blank" rel="noopener noreferrer" className="mt-1 flex min-w-0 items-center gap-1 text-xs text-zinc-400 hover:text-white" aria-label={"Источник изображения: " + (image.credit || image.alt)}>
          <span className="truncate">{[image.credit, image.license].filter(Boolean).join(" · ") || "Источник фото"}</span>
          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
        </a>
      </figcaption>
    </figure>
  )
}

function ReferenceLightbox({ image, images = [], onSelect, onClose }: { image: MalikVisualImage; images?: MalikVisualImage[]; onSelect?: (image: MalikVisualImage) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const index = images.findIndex((item) => item.url === image.url)
  const move = (direction: number) => { if (images.length > 1 && onSelect) onSelect(images[(Math.max(0, index) + direction + images.length) % images.length]) }
  useEffect(() => {
    const node = dialog.current
    node?.showModal()
    return () => { if (node?.open) node.close() }
  }, [])
  return (
    <dialog ref={dialog} onCancel={onClose} onKeyDown={(event) => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); move(event.key === "ArrowLeft" ? -1 : 1) } }} onClick={(event) => { if (event.target === event.currentTarget) onClose() }} aria-label={image.alt} className="fixed inset-0 m-auto w-[94vw] max-w-[960px] rounded-2xl border border-white/20 bg-black p-4 text-white backdrop:bg-black/90">
      <button type="button" onClick={onClose} aria-label="Закрыть изображение" autoFocus className="absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-full border border-white/20 bg-black"><X className="h-5 w-5" /></button>
      <img src={image.url} alt={image.alt} decoding="async" referrerPolicy="no-referrer" className={"mx-auto max-h-[75dvh] w-full object-contain " + (image.role === "logo" ? "bg-white p-6" : "")} />
      {images.length > 1 && onSelect ? <div className="mt-3 flex items-center justify-center gap-4">
        <button type="button" onClick={() => move(-1)} aria-label="Предыдущее фото" className="rounded-full border border-white/20 p-2"><ChevronLeft className="h-5 w-5" /></button>
        <span className="text-xs text-zinc-400" aria-live="polite">{Math.max(0, index) + 1} / {images.length}</span>
        <button type="button" onClick={() => move(1)} aria-label="Следующее фото" className="rounded-full border border-white/20 p-2"><ChevronRight className="h-5 w-5" /></button>
      </div> : null}
      <p className="mt-3 text-sm">{image.alt}</p>
      <a href={safeSourceUrl(image.sourceUrl) || image.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-white">Источник · {image.credit || "Фото"}<ExternalLink className="h-3 w-3" /></a>
    </dialog>
  )
}

export function MalikVisualGallery({ images, title, portrait = false, onFailure }: { images: MalikVisualImage[]; title?: string; portrait?: boolean; onFailure?: (url: string) => void }) {
  const sources = useContext(ReferencePhotoSources)
  const [selected, setSelected] = useState<MalikVisualImage | null>(null)
  const visible = images.filter((image) => isSafeVisualUrl(image.url) || sourceReferencePhoto({ topic: image.alt, queries: [], explicit: true, layout: "landscape" }, sources)?.url === image.url).slice(0, 3)
  if (!visible.length) return null
  return (
    <section data-malik-reference-gallery className="my-5 w-full min-w-0" aria-label={title || "Изображения в ответе"}>
      {title ? <h3 className="mb-3 text-base font-semibold text-white">{title}</h3> : null}
      <div className="grid w-full grid-cols-1 gap-4">
        {visible.map((image) => <ReferenceCard key={image.url} image={image} portrait={portrait} onOpen={() => setSelected(image)} onFailure={(url) => { setSelected(null); onFailure?.(url) }} />)}
      </div>
      {selected ? <ReferenceLightbox image={selected} onClose={() => setSelected(null)} /> : null}
    </section>
  )
}


/** Existing callers can still test explicit reference intent. */
export function wantsReferenceImages(question: string): boolean {
  return isReferenceImageRequest(question)
}

/** Open the catalogue and image connections early: the first photo arrives sooner. */
let warmed = false
function warmReferenceHosts() {
  if (warmed || typeof window === "undefined") return
  warmed = true
  for (const host of ["https://upload.wikimedia.org", "https://commons.wikimedia.org", "https://ru.wikipedia.org", "https://en.wikipedia.org"]) {
    try { preconnect(host, { crossOrigin: "anonymous" }) } catch { /* Optional optimisation. */ }
  }
}

/** The site a photograph comes from, for its small source chip. */
function sourceHost(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./u, "") } catch { return "" }
}

/** Numbered place in an editorial gallery: 01 is wide, then pairs side by side. */
export type EditorialPlace = { number: number; wide: boolean; left: boolean }

/** Direct browser catalogue requests: no image proxy, no generation credits. */
export function MalikReferenceImages({ question, previousQuestion = "", hasAttachment = false, isLatest = false, planOverride, row = false, compact = false, hero = false, cover = false, lineup = false, editorial, heading, children }: { question: string; previousQuestion?: string; hasAttachment?: boolean; isLatest?: boolean; planOverride?: ReferenceVisualPlan; row?: boolean; compact?: boolean; hero?: boolean; cover?: boolean; lineup?: boolean; editorial?: EditorialPlace; heading?: ReactNode; children?: ReactNode }) {
  const sources = useContext(ReferencePhotoSources)
  const candidate = useMemo(() => planOverride || planReferenceVisuals(question, previousQuestion, hasAttachment), [planOverride, question, previousQuestion, hasAttachment])
  // The answer grows while streaming. Keep subscriptions stable for identical queries.
  const serializedPlan = candidate ? JSON.stringify(candidate) : ""
  const plan = useMemo<ReferenceVisualPlan | null>(() => serializedPlan ? JSON.parse(serializedPlan) : null, [serializedPlan])
  const container = useRef<HTMLDivElement>(null)
  const [nearViewport, setNearViewport] = useState(false)
  const [result, setResult] = useState<{ key: string; images: MalikVisualImage[] } | null>(null)
  const [selected, setSelected] = useState<MalikVisualImage | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [failedSourceUrls, setFailedSourceUrls] = useState<string[]>([])
  const [loadedUrl, setLoadedUrl] = useState("")
  useEffect(() => { if (plan) warmReferenceHosts() }, [plan])
  const key = plan ? referenceCacheKey(plan) : ""
  const active = isLatest || nearViewport
  const collection = Boolean(plan?.subjects?.length)
  // A hero shows a grid like a search answer: the photos of the articles read.
  const sourcePhotos = plan && !collection ? sourceReferencePhotos(plan, sources.filter((source) => !failedSourceUrls.includes(source.image || "")), hero ? 3 : 1) : []
  const sourcePhoto = sourcePhotos[0] || null
  const sourcePhotoUrl = sourcePhoto?.url || ""
  useEffect(() => {
    const node = container.current
    if (!plan || !node || active || collection) return
    if (typeof IntersectionObserver === "undefined") { queueMicrotask(() => setNearViewport(true)); return }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { setNearViewport(true); observer.disconnect() }
    }, { rootMargin: "160px" })
    observer.observe(node)
    return () => observer.disconnect()
  }, [plan, active, collection])
  useEffect(() => {
    if (!plan || !active || collection || sourcePhotoUrl) return
    return subscribeReferenceImages(plan, (images) => setResult({ key: referenceCacheKey(plan), images }))
  }, [plan, active, collection, attempt, sourcePhotoUrl])
  useEffect(() => {
    if (typeof window === "undefined" || !plan || !active || collection || result?.key !== key || result.images.length) return
    const recover = () => { invalidateReferenceImages(plan); setResult(null); setAttempt((value) => value + 1) }
    window.addEventListener("online", recover)
    return () => window.removeEventListener("online", recover)
  }, [plan, active, collection, result, key])
  if (!plan) return children || null
  const images = sourcePhotos.length ? sourcePhotos : result?.key === key ? result.images : null
  const shown = (url?: string) => Boolean(url && loadedUrl === url)
  // The newest answer's first photo is fetched at once, not when scrolled to.
  const priority = isLatest ? { loading: "eager" as const, fetchPriority: "high" as const } : { loading: "lazy" as const }
  const retry = () => { invalidateReferenceImages(plan); setResult(null); setAttempt((value) => value + 1) }
  const failed = (url: string) => {
    setSelected(null)
    if (sourcePhotos.some((photo) => photo.url === url)) { setFailedSourceUrls((current) => [...new Set([...current, url])].slice(-12)); return }
    if (reportReferenceImageFailure(plan, url)) retry()
    else setResult((current) => current?.key === key ? { key, images: current.images.filter((image) => image.url !== url) } : current)
  }
  const status = images === null
    ? active ? <div className="malik-reference-loading" role="status" aria-label={"Загрузка изображения: " + plan.topic}><span /><span /><span /></div> : null
    // Nothing relevant was found: show nothing rather than an empty frame or
    // an error line. The answer stays complete without a picture; a network
    // return still retries quietly (see the "online" listener above).
    : null
  if (collection) return <div className="min-w-0" data-malik-reference-topic={plan.topic}>
    {children}
    <section className="my-5 space-y-4" aria-label={"Фотографии · " + plan.topic} data-malik-reference-collection>
      {plan.subjects!.slice(0, 60).map((subject, index) => <MalikReferenceImages key={subject} question="" row isLatest={isLatest && index < 10}
        planOverride={{ topic: subject, queries: [...new Set([referenceSearchTopic(subject), subject])], explicit: true, entity: true, kind: "reference", layout: "portrait" }}>
        <p className="text-sm font-medium text-zinc-100">{subject}</p>
      </MalikReferenceImages>)}
    </section>
  </div>
  // One numbered subject of a gallery answer (see EditorialPlace). The
  // caption and description always stay; only a photo that cannot be found
  // or loaded is left out, so the text never depends on the picture.
  if (editorial) {
    const image = images?.[0]
    const href = image ? safeSourceUrl(image.sourceUrl) || image.url : ""
    const host = sourceHost(href)
    const source = image ? <a href={href} target="_blank" rel="noopener noreferrer" className="malik-editorial__source"
      title={[image.credit, image.license, host].filter(Boolean).join(" · ")} aria-label={"Источник фото: " + (image.credit || host || plan.topic)}>
      {host ? <img src={`https://www.google.com/s2/favicons?domain_url=${encodeURIComponent("https://" + host)}&sz=32`} alt="" aria-hidden="true" width={14} height={14} loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : null}
      <span>{image.credit || host || "Источник фото"}</span>
    </a> : null
    const first = isLatest && editorial.number === 1 ? { loading: "eager" as const, fetchPriority: "high" as const } : { loading: "lazy" as const }
    return (
      // A div, not <article>: global mobile shell rules stretch every article to 100%.
      <div ref={container} role="group" aria-label={plan.topic} className={"malik-editorial " + (editorial.wide ? "is-wide" : editorial.left ? "is-half is-left" : "is-half is-right")}
        data-malik-reference-topic={plan.topic} data-malik-editorial={editorial.number}>
        {image ? <button type="button" className="malik-editorial__media" data-malik-fit={image.role === "logo" || plan.kind === "tutorial" ? "contain" : "cover"}
          onClick={() => setSelected(image)} aria-label={"Увеличить: " + plan.topic}>
          <img key={image.url} src={image.url} alt={plan.topic} {...first} decoding="async" referrerPolicy="no-referrer" className="malik-ref-img"
            data-loaded={shown(image.url) ? "" : undefined} onLoad={() => setLoadedUrl(image.url)} onError={() => failed(image.url)} />
        </button> : images === null && active ? <div className="malik-editorial__media is-pending" role="status" aria-label={"Загрузка изображения: " + plan.topic} /> : null}
        <div className="malik-editorial__head">
          <div className="malik-editorial__title"><span className="malik-editorial__num">{String(editorial.number).padStart(2, "0")}</span><span className="malik-editorial__slash" aria-hidden="true">/</span>{heading}</div>
          {editorial.wide ? source : null}
        </div>
        {children ? <div className="malik-editorial__body">{children}</div> : null}
        {!editorial.wide && source ? <div className="malik-editorial__chips">{source}</div> : null}
        {selected ? <ReferenceLightbox image={selected} images={images || []} onSelect={setSelected} onClose={() => setSelected(null)} /> : null}
      </div>
    )
  }
  // A comparison lineup keeps every contender in place: with no photo the
  // card still names it and says what it is, so the row never loses a member.
  if (compact) return <div ref={container} className="min-w-0" hidden={!lineup && images !== null && !images.length} data-malik-reference-topic={plan.topic}>
    {images?.[0] ? <ReferenceCard key={images[0].url} image={images[0]} portrait={!lineup && plan.layout === "portrait"} contain={lineup} label={plan.topic} caption={plan.caption} onOpen={() => setSelected(images[0])} onFailure={failed} />
      : <div className={"flex flex-col justify-center rounded-2xl border border-white/15 px-3 text-center " + (lineup ? "aspect-[4/3]" : "aspect-[3/4]")}><span className="text-sm font-medium text-white">{plan.topic}</span>{lineup && plan.caption ? <span className="mt-1 text-xs leading-4 text-zinc-300">{plan.caption}</span> : null}{status}</div>}
    {selected ? <ReferenceLightbox image={selected} onClose={() => setSelected(null)} /> : null}
  </div>
  // One concrete subject deserves a generous, readable photograph and its own caption.
  if (hero && plan.kind !== "tutorial") return (
    <section ref={container} className="malik-answer-photo-hero min-w-0" hidden={cover && images !== null && !images.length} data-malik-reference-topic={plan.topic} data-malik-hero-visual>
      {images?.[0] ? <figure className="malik-answer-photo-hero__figure" data-malik-layout={plan.layout} data-malik-fit={images[0].role === "logo" || plan.layout === "portrait" ? "contain" : "cover"}>
        <button type="button" onClick={() => setSelected(images[0])} aria-label={"Увеличить: " + plan.topic}
          className={"block w-full overflow-hidden rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-white " + (images[0].role === "logo" ? "bg-white" : "bg-black")}>
          <img src={images[0].url} alt={plan.topic} {...priority} decoding="async" referrerPolicy="no-referrer"
            data-loaded={shown(images[0].url) ? "" : undefined}
            className={"malik-ref-img mx-auto block h-auto w-full object-contain " + (images[0].role === "logo" ? "max-w-[250px] p-6" : "")}
            onLoad={(event) => { markReferenceImageLoaded(event.currentTarget); setLoadedUrl(images[0].url) }} onError={() => failed(images[0].url)} />
        </button>
        <figcaption className="malik-answer-photo-hero__caption">
          <strong>{latinBrandTopic(plan.topic) || plan.topic}</strong>
          <a href={safeSourceUrl(images[0].sourceUrl) || images[0].url} target="_blank" rel="noopener noreferrer"
            className="malik-answer-photo-hero__source" aria-label={"Источник фото: " + (images[0].credit || plan.topic)}>
            <span className="truncate">{[images[0].credit, images[0].license].filter(Boolean).join(" · ") || "Источник фото"}</span><ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
          </a>
        </figcaption>
        {plan.caption ? <p className="mt-2 text-sm leading-6 text-zinc-300" data-malik-photo-caption>{plan.caption}</p> : null}
      </figure> : null}
      {cover && images && images.length > 1 ? <div className="malik-answer-photo-thumbs" aria-label="Другие фотографии">
        {images.slice(1, 3).map((image) => <ReferenceCard key={image.url} image={image} portrait={false} onOpen={() => setSelected(image)} onFailure={failed} />)}
      </div> : null}
      {children ? <div className="min-w-0">{children}</div> : null}
      {!images?.length && active ? status : null}
      {selected ? <ReferenceLightbox image={selected} images={images || []} onSelect={setSelected} onClose={() => setSelected(null)} /> : null}
    </section>
  )
  if (row) return (
    <div ref={container} className="malik-answer-photo-row min-w-0" data-malik-reference-topic={plan.topic} data-malik-inline-visual>
      <div className="malik-answer-photo-stack">
        {images?.[0] ? <figure className={"malik-answer-photo-row__image shrink-0 overflow-hidden rounded-xl " + (plan.kind === "tutorial" || images[0].role === "logo" ? "bg-white" : "bg-black")} data-malik-layout={plan.layout} data-malik-fit={plan.kind === "tutorial" || images[0].role === "logo" ? "contain" : "cover"}>
          <button type="button" onClick={() => setSelected(images[0])} aria-label={"Увеличить: " + images[0].alt} className="block w-full focus-visible:outline focus-visible:outline-white">
            <img src={images[0].url} alt={images[0].alt} {...priority} decoding="async" referrerPolicy="no-referrer"
              data-loaded={shown(images[0].url) ? "" : undefined}
              className={"malik-ref-img block h-auto w-full object-contain " + (images[0].role === "logo" ? "max-h-[250px] p-3" : "")}
              onLoad={(event) => { markReferenceImageLoaded(event.currentTarget); setLoadedUrl(images[0].url) }}
              onError={() => failed(images[0].url)} />
          </button>
          <figcaption className="bg-black px-1.5 py-1 text-xs leading-4 text-zinc-400">
            <strong className="mb-1 block break-words text-base font-bold text-zinc-100">{plan.topic}</strong>
            {plan.caption ? <span className="mb-1 block text-sm leading-6 text-zinc-300" data-malik-photo-caption>{plan.caption}</span> : null}
            <a href={safeSourceUrl(images[0].sourceUrl) || images[0].url} target="_blank" rel="noopener noreferrer" className="block truncate underline-offset-2 hover:underline" title={[images[0].credit, images[0].license].filter(Boolean).join(" · ")}>{images[0].credit || "Источник фото"}</a>
          </figcaption>
        </figure> : null}
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      {images?.length && plan.kind === "tutorial" ? <p className="mt-2 text-xs leading-5 text-zinc-400">Пример экрана из источника. Вид меню зависит от версии приложения.</p> : null}
      {!images?.length && active ? status : null}
      {selected ? <ReferenceLightbox image={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  )
  return (
    <div ref={container} className="min-w-0" data-malik-reference-topic={plan.topic}>
      {children}
      {images?.length ? <>
        <MalikVisualGallery title={plan.kind === "tutorial" ? "Примеры экранов · " + plan.topic : plan.topic} images={plan.kind === "tutorial" ? images.slice(0, 2) : images} portrait={plan.layout === "portrait"} onFailure={failed} />
        {plan.kind === "tutorial" ? <p className="mb-4 text-xs leading-5 text-zinc-400">Иллюстрации из открытых источников. Названия пунктов и вид меню могут отличаться в вашей версии приложения.</p> : null}
      </>
        : active || plan.explicit ? status : null}
    </div>
  )
}
