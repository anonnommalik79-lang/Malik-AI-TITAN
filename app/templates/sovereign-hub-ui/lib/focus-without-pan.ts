/** Leave the real editor in the layout, including during IME composition.
 * The fixed mobile shell follows visualViewport resize and scroll directly. */
export function focusWithoutPan(field: HTMLTextAreaElement) {
  if (field.ownerDocument.activeElement === field) return
  field.focus({ preventScroll: true })
  field.setSelectionRange(field.value.length, field.value.length)
}

/** Only intercept a tap on an empty field. Native taps position the cursor in a draft. */
export function guardFieldFromPan(field: HTMLTextAreaElement, enabled: () => boolean) {
  let start: { id: number; x: number; y: number; at: number } | null = null
  const touchStart = (event: TouchEvent) => {
    const touch = event.touches[0]
    start = event.touches.length === 1 && touch ? { id: touch.identifier, x: touch.clientX, y: touch.clientY, at: Date.now() } : null
  }
  const cancel = () => { start = null }
  const touchMove = (event: TouchEvent) => {
    if (!start) return
    const touch = event.touches[0]
    // Once a drag or pinch has started, returning to the origin isn't a tap.
    if (event.touches.length !== 1 || !touch || touch.identifier !== start.id ||
        Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 8) cancel()
  }
  const touchEnd = (event: TouchEvent) => {
    const touch = event.changedTouches[0]
    const begun = start
    start = null
    if (!begun || !event.cancelable || event.touches.length || event.changedTouches.length !== 1 ||
        !touch || touch.identifier !== begun.id || !enabled()) return
    if (field.ownerDocument.activeElement === field || field.disabled || field.readOnly || field.value) return
    // A drag or a long press (text selection, paste) stays native.
    if (Math.hypot(touch.clientX - begun.x, touch.clientY - begun.y) > 8 || Date.now() - begun.at > 600) return
    event.preventDefault()
    focusWithoutPan(field)
  }
  field.addEventListener("touchstart", touchStart, { passive: true })
  field.addEventListener("touchmove", touchMove, { passive: true })
  field.addEventListener("touchcancel", cancel, { passive: true })
  field.addEventListener("touchend", touchEnd, { passive: false })
  return () => {
    field.removeEventListener("touchstart", touchStart)
    field.removeEventListener("touchmove", touchMove)
    field.removeEventListener("touchcancel", cancel)
    field.removeEventListener("touchend", touchEnd)
  }
}
