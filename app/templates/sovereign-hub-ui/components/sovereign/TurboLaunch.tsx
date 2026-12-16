"use client"

import { useEffect, useRef, useState } from "react"

const POSTER = "/malikllm-turbo-launch.webp"
const GUEST_KEY = "malikllm-turbo-v1-launch:guest"
let guestClaimed = false

function claimGuest(): boolean {
  if (guestClaimed) return false
  try {
    if (localStorage.getItem(GUEST_KEY)) return false
    localStorage.setItem(GUEST_KEY, "1")
  } catch { /* guest storage may be blocked; keep the in-memory guard */ }
  guestClaimed = true
  return true
}

async function claim(guest: boolean): Promise<boolean> {
  if (guest) {
    if (navigator.locks) return navigator.locks.request(GUEST_KEY, claimGuest)
    return claimGuest()
  }
  const response = await fetch("/api/launch/turbo", {
    method: "POST", credentials: "same-origin", cache: "no-store",
    headers: { "X-Malik-Launch": "1" },
  })
  return response.ok && (await response.json()).show === true
}

function loadPoster(): Promise<boolean> {
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => resolve(true)
    img.onerror = () => resolve(false)
    img.src = POSTER
  })
}

export function TurboLaunch({ enabled, guest, accountScope, onTry }: {
  enabled: boolean
  guest: boolean
  accountScope: string
  onTry: () => void
}) {
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const pending = useRef<{ scope: string; result: Promise<boolean> } | null>(null)
  const generation = useRef(0)
  const presented = useRef(new Set<string>())

  useEffect(() => {
    const run = ++generation.current
    if (!enabled || !accountScope) { setOpen(false); return }
    if (presented.current.has(accountScope)) return
    if (pending.current?.scope !== accountScope) {
      setOpen(false)
      pending.current = {
        scope: accountScope,
        result: loadPoster().then(ok => ok ? claim(guest) : false).catch(() => false),
      }
    }
    pending.current.result.then(show => {
      if (generation.current === run && show && !presented.current.has(accountScope)) {
        presented.current.add(accountScope)
        setOpen(true)
      }
    })
    return () => { generation.current++ }
  }, [enabled, guest, accountScope])

  useEffect(() => {
    const node = dialog.current
    if (open && node && !node.open) node.showModal()
    return () => { if (node?.open) node.close() }
  }, [open])

  function close(tryTurbo: boolean) {
    setOpen(false)
    if (tryTurbo) onTry()
  }

  if (!open || !enabled) return null
  return (
    <dialog ref={dialog} aria-label="Представляем MalikLLM Turbo V1.0"
      onCancel={event => { event.preventDefault(); close(false) }}
      className="malik-turbo-launch">
      <button type="button" className="turbo-launch-close" aria-label="Закрыть" onClick={() => close(false)}>×</button>
      {/* Original launch artwork; preserve aspect ratio and all copy. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={POSTER} alt="MalikLLM Turbo V1.0 — презентация новой модели" />
      <div className="turbo-launch-actions">
        <button type="button" className="turbo-launch-try" onClick={() => close(true)}>Попробовать MalikLLM Turbo <span aria-hidden="true">→</span></button>
        <button type="button" className="turbo-launch-later" onClick={() => close(false)}>Позже</button>
      </div>
      <style>{`
        dialog.malik-turbo-launch{position:fixed;inset:0;margin:auto;width:min(940px,calc(100vw - 24px));max-width:none;max-height:calc(100dvh - 24px);padding:0;overflow:auto;overscroll-behavior:contain;background:#080808;color:#fff;border:1px solid #36302a;border-radius:22px;box-shadow:0 24px 100px #000b;}
        dialog.malik-turbo-launch[open]{animation:turbo-launch-in .25s ease-out}
        dialog.malik-turbo-launch::backdrop{background:rgba(0,0,0,.82)}
        .malik-turbo-launch img{display:block;width:100%;height:auto;max-height:calc(100dvh - 150px);object-fit:contain;background:#000}
        .malik-turbo-launch .turbo-launch-close{position:absolute;top:10px;right:10px;z-index:1;width:36px;height:36px;border:1px solid #ffffff38;border-radius:50%;background:#050505bf;color:#fff;font-size:26px;line-height:1;cursor:pointer}
        .turbo-launch-actions{display:grid;justify-items:center;gap:8px;padding:16px 20px 12px}
        .malik-turbo-launch .turbo-launch-try{display:flex;align-items:center;justify-content:center;gap:12px;width:min(100%,460px);min-height:50px;border:0;border-radius:13px;padding:10px 14px;background:linear-gradient(100deg,#ffda77,#ffb91d);color:#14100a;font-size:16px;font-weight:700;cursor:pointer}
        .malik-turbo-launch .turbo-launch-later{background:transparent;border:0;color:#aaa;font-size:13px;padding:8px 20px;cursor:pointer}
        .malik-turbo-launch button:focus-visible{outline:2px solid #fff;outline-offset:3px}
        @keyframes turbo-launch-in{from{opacity:0;transform:translateY(8px) scale(.985)}to{opacity:1;transform:none}}
        @media(max-width:480px){dialog.malik-turbo-launch{border-radius:15px}.turbo-launch-actions{padding:12px}.malik-turbo-launch .turbo-launch-try{font-size:14px}}
        @media(prefers-reduced-motion:reduce){dialog.malik-turbo-launch[open]{animation:none}}
      `}</style>
    </dialog>
  )
}
