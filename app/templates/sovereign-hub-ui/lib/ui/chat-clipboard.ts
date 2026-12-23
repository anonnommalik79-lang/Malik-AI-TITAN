/** Browser-only chat actions. Never report success unless a browser API confirms it. */
export const COPY_FAILED = "Не удалось скопировать. Выделите текст и скопируйте вручную."

function copySelection(text: string): boolean {
  if (typeof document === "undefined" || !document.body || typeof document.execCommand !== "function") return false
  const active = document.activeElement as HTMLElement | null
  const field = active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement ? active : null
  const caret = field && field.selectionStart !== null && field.selectionEnd !== null
    ? { start: field.selectionStart, end: field.selectionEnd, direction: field.selectionDirection } : null
  const selection = document.getSelection()
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i).cloneRange()) : []
  const anchor = selection?.anchorNode, focus = selection?.focusNode
  const anchorOffset = selection?.anchorOffset ?? 0, focusOffset = selection?.focusOffset ?? 0
  const area = document.createElement("textarea")
  try {
    area.readOnly = true // no virtual keyboard on a fallback copy
    area.tabIndex = -1
    area.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;font-size:16px"
    area.value = text
    // Textarea.value normalizes CRLF. Supply the original payload when the
    // browser provides a writable copy event; otherwise copy the selection.
    area.addEventListener("copy", (event) => {
      if (!event.clipboardData) return
      event.clipboardData.setData("text/plain", text)
      event.preventDefault()
    }, { once: true })
    document.body.appendChild(area)
    area.focus({ preventScroll: true })
    area.select()
    area.setSelectionRange(0, area.value.length)
    return document.execCommand("copy") === true
  } finally {
    area.remove()
    try {
      active?.focus?.({ preventScroll: true })
      if (field && caret) {
        field.setSelectionRange(caret.start, caret.end, caret.direction ?? undefined)
      } else if (selection) {
        selection.removeAllRanges()
        if (ranges.length === 1 && anchor && focus && typeof selection.setBaseAndExtent === "function") {
          selection.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset)
        } else {
          for (const range of ranges) selection.addRange(range)
        }
      }
    } catch { /* The previous selection may no longer exist. */ }
  }
}

/** Call directly from the click/key handler so the legacy path keeps user activation. */
export async function copyChatText(text: string): Promise<boolean> {
  try {
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined
    if (typeof clipboard?.writeText === "function") {
      await clipboard.writeText(text)
      return true
    }
  } catch { /* A webview may expose the API, then reject its use. */ }
  try { return copySelection(text) } catch { return false }
}

export type ShareAnswerResult = "shared" | "copied" | "cancelled" | "failed"

export async function shareChatAnswer(text: string): Promise<ShareAnswerResult> {
  if (!text.trim()) return "failed"
  const data = { title: "Malik AI", text }
  try {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function" &&
        (!navigator.canShare || navigator.canShare(data))) {
      await navigator.share(data)
      return "shared"
    }
  } catch (error) {
    const name = typeof error === "object" && error !== null && "name" in error ? error.name : ""
    if (name === "AbortError") return "cancelled"
    if (name !== "NotSupportedError" && name !== "DataError") return "failed"
  }
  return await copyChatText(text) ? "copied" : "failed"
}
