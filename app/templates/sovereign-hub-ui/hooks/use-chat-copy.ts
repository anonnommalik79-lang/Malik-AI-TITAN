"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { copyChatText } from "@/lib/ui/chat-clipboard"

/** One feedback timer per mounted control (or message list), latest click wins. */
export function useChatCopy() {
  const [result, setResult] = useState<{ key: string; ok: boolean } | null>(null)
  const sequence = useRef(0)
  const timer = useRef(0)
  useEffect(() => () => {
    sequence.current++
    window.clearTimeout(timer.current)
  }, [])
  const copy = useCallback(async (key: string, text: string) => {
    const attempt = ++sequence.current
    window.clearTimeout(timer.current)
    setResult(null)
    const ok = await copyChatText(text)
    if (attempt !== sequence.current) return
    setResult({ key, ok })
    timer.current = window.setTimeout(() => setResult(null), ok ? 1600 : 5000)
  }, [])
  return { copy, result }
}
