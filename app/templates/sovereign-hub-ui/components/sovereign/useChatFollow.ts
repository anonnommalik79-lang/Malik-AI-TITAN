"use client"

import { useCallback, useEffect, useRef, useState } from "react"

const FOLLOW_EPSILON_PX = 6
const JUMP_BUTTON_THRESHOLD_PX = 200

/** Keep reader intent and programmatic animation separate from streaming layout. */
export function useChatFollow(lastUserMessageId: string | undefined, workHome: boolean) {
  const threadRef = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const workHomeRef = useRef(workHome)
  workHomeRef.current = workHome
  const smoothPending = useRef(false)
  const smoothTimer = useRef(0)
  const opened = useRef(false)
  const [showJumpButton, setShowJumpButton] = useState(false)

  const scrollToBottom = useCallback((behavior: ScrollBehavior) => {
    const thread = threadRef.current
    if (!thread || workHomeRef.current) return
    const top = Math.max(0, thread.scrollHeight - thread.clientHeight)
    if (Math.abs(thread.scrollTop - top) < 1) return
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    thread.scrollTo({ top, behavior: reduced ? "auto" : behavior })
  }, [])
  const cancelTimer = useCallback(() => {
    if (smoothTimer.current) window.clearTimeout(smoothTimer.current)
    smoothTimer.current = 0
    smoothPending.current = false
  }, [])
  const resizeThread = useCallback(() => {
    // Restarting a smooth animation on each ResizeObserver notification makes
    // long streams crawl. Catch up once at the end of the finite glide instead.
    if (follow.current && !smoothPending.current) scrollToBottom("auto")
  }, [scrollToBottom])
  const glide = useCallback(() => {
    if (!follow.current) return
    cancelTimer()
    smoothPending.current = true
    scrollToBottom("smooth")
    smoothTimer.current = window.setTimeout(() => {
      cancelTimer()
      resizeThread()
    }, 650)
  }, [cancelTimer, resizeThread, scrollToBottom])

  useEffect(() => {
    const sent = opened.current && Boolean(lastUserMessageId)
    opened.current = true
    follow.current = true
    smoothPending.current = sent
    let second = 0
    const first = window.requestAnimationFrame(() => {
      if (!follow.current) return
      if (!sent) {
        scrollToBottom("auto")
        return
      }
      // ChatTurnScrollRuntime may restore the submitted viewport first. A
      // person's input during either frame cancels this scheduled animation.
      second = window.requestAnimationFrame(glide)
    })
    return () => {
      window.cancelAnimationFrame(first)
      if (second) window.cancelAnimationFrame(second)
      cancelTimer()
    }
  }, [lastUserMessageId, cancelTimer, glide, scrollToBottom])

  useEffect(() => {
    const thread = threadRef.current
    if (!thread) return
    const list = thread.querySelector<HTMLElement>(".malik-message-list")
    let lastTop = thread.scrollTop
    let touch: { x: number; y: number } | null = null
    const distance = () => Math.max(0, thread.scrollHeight - thread.scrollTop - thread.clientHeight)
    const syncJumpButton = () => setShowJumpButton(distance() > JUMP_BUTTON_THRESHOLD_PX)
    const stopFollowing = () => {
      follow.current = false
      const wasGliding = smoothPending.current
      cancelTimer()
      // Stop an animation already running, not just the next scheduled move.
      if (wasGliding) thread.scrollTo({ top: thread.scrollTop, behavior: "auto" })
    }
    const onScroll = () => {
      const top = thread.scrollTop
      const away = distance()
      const movedUp = top < lastTop - 2
      if (performance.now() >= Number(thread.dataset.malikViewportRestoredUntil || 0)) {
        if (movedUp && away > 24) stopFollowing()
        else if (!movedUp && top > lastTop && away <= FOLLOW_EPSILON_PX) follow.current = true
      }
      lastTop = top
      syncJumpButton()
    }
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0 && Math.abs(event.deltaY) > Math.abs(event.deltaX) && !event.shiftKey) stopFollowing()
    }
    const onTouchStart = (event: TouchEvent) => {
      const point = event.touches[0]
      touch = event.touches.length === 1 && point ? { x: point.clientX, y: point.clientY } : null
    }
    const onTouchMove = (event: TouchEvent) => {
      const point = event.touches[0]
      if (!touch || event.touches.length !== 1 || !point) return
      const dy = point.clientY - touch.y
      if (dy > 4 && dy > Math.abs(point.clientX - touch.x)) stopFollowing()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.target instanceof Element &&
        event.target.closest("input, textarea, select, button, video, audio, [contenteditable], .malik-md-table-scroll")) return
      if (["ArrowUp", "PageUp", "Home"].includes(event.key) || (event.key === " " && event.shiftKey)) stopFollowing()
    }
    const onPointerDown = (event: PointerEvent) => {
      if (event.target === thread) stopFollowing()
    }
    const onResize = () => {
      resizeThread()
      syncJumpButton()
    }
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null
    observer?.observe(thread)
    if (list) observer?.observe(list)
    thread.addEventListener("scroll", onScroll, { passive: true })
    thread.addEventListener("wheel", onWheel, { passive: true })
    thread.addEventListener("touchstart", onTouchStart, { passive: true })
    thread.addEventListener("touchmove", onTouchMove, { passive: true })
    thread.addEventListener("keydown", onKeyDown)
    thread.addEventListener("pointerdown", onPointerDown)
    return () => {
      observer?.disconnect()
      thread.removeEventListener("scroll", onScroll)
      thread.removeEventListener("wheel", onWheel)
      thread.removeEventListener("touchstart", onTouchStart)
      thread.removeEventListener("touchmove", onTouchMove)
      thread.removeEventListener("keydown", onKeyDown)
      thread.removeEventListener("pointerdown", onPointerDown)
    }
  }, [cancelTimer, resizeThread])

  const jumpToNewest = useCallback(() => {
    follow.current = true
    setShowJumpButton(false)
    glide()
  }, [glide])
  return { threadRef, showJumpButton, jumpToNewest, resizeThread }
}
