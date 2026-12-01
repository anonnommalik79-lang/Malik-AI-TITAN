"use client"

import { useCallback, useEffect, useState, useSyncExternalStore } from "react"
import { Download, Film, Maximize, Square } from "lucide-react"
import { loadVideoAssets } from "@/lib/code-video/assets"
import { codeVideoActivity, type VideoStage } from "@/lib/code-video/client"
import { VIDEO_FPS, type VideoAssets, type VideoMessage, type VideoPreview } from "@/lib/code-video/project"
import "./code-video.css"

const labels = {
  ru: {
    title: "Видео кодом", analysis: "Анализирую запрос", plan: "Пишу сценарий", code: "Пишу код", preview: "Рендерю превью",
    check: "Проверяю кадры", repair: "Исправляю сцены", export: "Собираю видео", verify: "Проверяю MP4",
    frame: "Кадр", of: "из", cancel: "Отменить", cancelled: "Рендер остановлен.", download: "Скачать MP4", full: "На весь экран", restore: "Собрать MP4 на этом устройстве",
    errors: {
      model: "Модель не вернула рабочий план или код. Попробуйте отправить запрос ещё раз.",
      rate: "Лимит запросов к модели исчерпан. Попробуйте позже.",
      duration: "Выберите длительность от 1 до 30 секунд.",
      input: "Добавьте описание видео длиной до 6000 символов.",
      attachments: "Опишите сцену текстом. В этой версии видео кодом работает без файлов.",
      sandbox: "Браузер не смог запустить изолированный рендер. Попробуйте актуальный Chrome, Edge или Safari.",
      quality: "В кадрах остались ошибки после проверки. Упростите сцену или измените запрос.",
      codec: "В этом браузере нет подходящего видеокодека. Попробуйте актуальный Chrome, Edge или Safari.",
      "frame-drop": "Браузер пропустил кадры при записи. Сократите или упростите ролик и повторите.",
      playback: "Браузер не смог воспроизвести собранный файл. Попробуйте другой браузер.",
      export: "Не удалось собрать и проверить MP4. Попробуйте снова.",
    },
  },
  en: {
    title: "Code video", analysis: "Analyzing the request", plan: "Writing the storyboard", code: "Writing animation code", preview: "Rendering previews",
    check: "Checking frames", repair: "Fixing scenes", export: "Encoding video", verify: "Verifying MP4",
    frame: "Frame", of: "of", cancel: "Cancel", cancelled: "Rendering stopped.", download: "Download MP4", full: "Full screen", restore: "Render MP4 on this device",
    errors: {
      model: "The model did not return a usable plan or code. Try sending the request again.",
      rate: "The model request limit has been reached. Try again later.",
      duration: "Choose a duration from 1 to 30 seconds.",
      input: "Add a video description of up to 6000 characters.",
      attachments: "Describe the scene in text. This version of Code Video accepts text prompts.",
      sandbox: "The isolated renderer could not start. Try a current version of Chrome, Edge, or Safari.",
      quality: "Some frames still have errors after checking. Simplify the scene or change the prompt.",
      codec: "This browser has no supported video encoder. Try a current version of Chrome, Edge, or Safari.",
      "frame-drop": "The browser dropped frames while recording. Shorten or simplify the clip and try again.",
      playback: "This browser could not play the exported video. Try another browser.",
      export: "The MP4 could not be exported and verified. Try again.",
    },
  },
  kk: {
    title: "Кодпен бейне", analysis: "Сұрауды талдап жатырмын", plan: "Сценарий жазып жатырмын", code: "Код жазып жатырмын", preview: "Алдын ала кадрларды жасап жатырмын",
    check: "Кадрларды тексеріп жатырмын", repair: "Көріністерді түзетіп жатырмын", export: "Бейнені жинап жатырмын", verify: "MP4 тексеріп жатырмын",
    frame: "Кадр", of: "/", cancel: "Тоқтату", cancelled: "Бейне жасау тоқтатылды.", download: "MP4 жүктеп алу", full: "Толық экран", restore: "MP4 файлын осы құрылғыда жасау",
    errors: {
      model: "Модель жарамды жоспар немесе код бермеді. Сұрауды қайталаңыз.",
      rate: "Модель сұрауларының лимиті таусылды. Кейінірек қайталаңыз.",
      duration: "1–30 секунд аралығындағы ұзақтықты таңдаңыз.",
      input: "Бейне сипаттамасын 6000 таңбаға дейін жазыңыз.",
      attachments: "Көріністі мәтінмен сипаттаңыз. Бұл нұсқа мәтіндік сұрауларды қабылдайды.",
      sandbox: "Браузер оқшауланған рендерді іске қоса алмады. Chrome, Edge немесе Safari браузерін жаңартыңыз.",
      quality: "Тексеруден кейін кейбір кадрларда қателер қалды. Көріністі жеңілдетіңіз немесе сұрауды өзгертіңіз.",
      codec: "Браузерде бейне кодегі жоқ. Chrome, Edge немесе Safari браузерін жаңартыңыз.",
      "frame-drop": "Жазу кезінде кадрлар түсіп қалды. Бейнені қысқартып немесе жеңілдетіп, қайта көріңіз.",
      playback: "Браузер MP4 файлын ойната алмады. Басқа браузерді қолданып көріңіз.",
      export: "MP4 файлын жасау және тексеру мүмкін болмады. Қайталап көріңіз.",
    },
  },
}

const empty = () => null
function useObjectUrl(blob?: Blob) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob) { setUrl(undefined); return }
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url
}

function Preview({ item, label }: { item: VideoPreview; label: string }) {
  const url = useObjectUrl(item.image)
  if (!url) return null
  return <a href={url} target="_blank" rel="noreferrer" className="mcv-frame">
    {/* This is a browser-rendered blob, with its original resolution. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={url} alt={label} />
    <span>{(item.frame / VIDEO_FPS).toFixed(2)} s</span>
  </a>
}

export function CodeVideoCard({ id, value, onStop, onRestore }: {
  id: string
  value: VideoMessage
  onStop?: () => void
  onRestore?: () => void
}) {
  const t = labels[value.locale]
  const activity = useSyncExternalStore(
    useCallback(listener => codeVideoActivity.subscribe(id, listener), [id]),
    useCallback(() => codeVideoActivity.get(id), [id]), empty,
  )
  const [assets, setAssets] = useState<VideoAssets>()
  const videoUrl = useObjectUrl(assets?.video)
  useEffect(() => {
    let subscribed = true
    if (value.status === "ready") void loadVideoAssets(id).then(result => { if (subscribed) setAssets(result) })
    return () => { subscribed = false }
  }, [id, value.status])
  const running = value.status === "running"
  const previews = activity?.previews ?? assets?.previews ?? []
  const errorCode = value.error as keyof typeof t.errors
  const error = value.status === "failed" ? Object.hasOwn(t.errors, errorCode) ? t.errors[errorCode] : t.errors.export : null
  const title = value.project?.plan.title
  const stages = activity && t[activity.stage as VideoStage]
  return <section className="mcv-card" aria-label={t.title}>
    <header className="mcv-head">
      <Film size={17} aria-hidden="true" />
      <strong>{title || t.title}</strong>
      {running && onStop ? <button type="button" className="mcv-button" onClick={onStop}><Square size={13} aria-hidden="true" />{t.cancel}</button> : null}
    </header>
    {running && stages ? <div className="mcv-status" role="status">
      <span>{stages}{activity.attempt && activity.stage === "repair" ? ` (${activity.attempt}/2)` : ""}</span>
      {activity.stage === "export" && activity.total ? <span aria-live="off">{t.frame} {activity.frame} {t.of} {activity.total}</span> : null}
    </div> : null}
    {error ? <p role="alert">{error}</p> : null}
    {value.status === "cancelled" ? <p>{t.cancelled}</p> : null}
    {previews.length ? <div className="mcv-frames">{previews.map(item => <Preview key={item.frame} item={item} label={`${t.frame} ${item.frame + 1}`} />)}</div> : null}
    {videoUrl && value.status === "ready" ? <video src={videoUrl} controls playsInline preload="metadata" aria-label={title || t.title} /> : null}
    {videoUrl && value.status === "ready" ? <footer className="mcv-actions">
      <a className="mcv-button" download="malik-code-video.mp4" href={videoUrl}><Download size={14} aria-hidden="true" />{t.download}</a>
      <button type="button" className="mcv-button" onClick={event => {
        const video = event.currentTarget.closest("section")?.querySelector("video") as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null
        if (!video) return
        if (video.requestFullscreen) void video.requestFullscreen().catch(() => video.webkitEnterFullscreen?.())
        else video.webkitEnterFullscreen?.()
      }}><Maximize size={14} aria-hidden="true" />{t.full}</button>
      {value.metadata ? <span>{value.metadata.width}×{value.metadata.height} · {Math.round(value.metadata.fps)} fps · {Number(value.metadata.duration.toFixed(2))} s</span> : null}
    </footer> : null}
    {!running && !videoUrl && value.project && onRestore && value.status !== "failed" ? <button type="button" className="mcv-button" onClick={onRestore}>{t.restore}</button> : null}
  </section>
}
