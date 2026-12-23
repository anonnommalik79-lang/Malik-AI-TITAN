/** Opens the keyboard for the phone home composer without the page moving.
 *
 * The composer sits at the bottom of the screen, where the keyboard will be.
 * When a field there gains focus, iOS Safari (and Chrome on Android) pan the
 * whole page up so the keyboard does not cover it, and pan it back when the
 * keyboard closes; on the home that drags the design up and down.
 *
 * Here the field is focused while it sits near the top of the screen
 * (invisible, with a still copy of its text left in its place), so the
 * browser has nothing to reveal and the page never moves. The composer then
 * rises above the keyboard on its own (CSS, from the viewport variables), and
 * the field returns to its place inside it.
 */

const KEYBOARD_KEY = "malik:keyboard-height"
// Without a keyboard (a hardware one, or none at all) nothing ever opens.
const NO_KEYBOARD_MS = 1500
// The composer's rise (CSS transition) before the field returns to it.
const RISE_MS = 320

type Lift = { field: HTMLTextAreaElement; finish: () => void }
let active: Lift | null = null

function storedKeyboardHeight(win: Window) {
  try {
    const value = Number(win.localStorage.getItem(KEYBOARD_KEY))
    if (Number.isFinite(value) && value >= 150 && value <= win.innerHeight * 0.7) return Math.round(value)
  } catch {}
  return 0
}

function rememberKeyboardHeight(win: Window, root: HTMLElement) {
  const full = parseFloat(root.style.getPropertyValue("--malik-viewport-full-height"))
  const visible = parseFloat(root.style.getPropertyValue("--malik-viewport-height"))
  const height = Math.round(full - visible)
  if (!Number.isFinite(height) || height < 150) return
  try { win.localStorage.setItem(KEYBOARD_KEY, String(height)) } catch {}
}

/** A still copy of the field's text, left in its place while the field is lifted. */
function makeGhost(field: HTMLTextAreaElement, win: Window, doc: Document) {
  const host = field.parentElement
  if (!host) return null
  const style = win.getComputedStyle(field)
  const ghost = doc.createElement("div")
  ghost.className = "malik-field-ghost"
  ghost.setAttribute("aria-hidden", "true")
  const fieldBox = field.getBoundingClientRect()
  const hostBox = host.getBoundingClientRect()
  const placedHost = win.getComputedStyle(host).position === "static"
  if (placedHost) host.style.setProperty("position", "relative")
  const copied = [
    "font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing", "word-spacing",
    "text-align", "text-indent", "text-transform", "padding-top", "padding-right", "padding-bottom", "padding-left",
    "border-top-width", "border-right-width", "border-bottom-width", "border-left-width", "border-style",
    "border-color", "border-radius", "background-color", "box-sizing",
  ]
  for (const name of copied) ghost.style.setProperty(name, style.getPropertyValue(name))
  Object.assign(ghost.style, {
    position: "absolute",
    left: `${fieldBox.left - hostBox.left - host.clientLeft}px`,
    top: `${fieldBox.top - hostBox.top - host.clientTop}px`,
    width: `${fieldBox.width}px`,
    height: `${fieldBox.height}px`,
    margin: "0",
    overflow: "hidden",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    pointerEvents: "none",
    zIndex: "1",
  })
  let placeholderColor = ""
  try { placeholderColor = win.getComputedStyle(field, "::placeholder").color } catch {}
  let shown: string | null = null
  const paint = () => {
    const empty = !field.value
    const text = empty ? field.placeholder : field.value
    if (text === shown) return
    shown = text
    ghost.textContent = text
    ghost.style.color = empty && placeholderColor && placeholderColor !== style.color ? placeholderColor : empty ? "#aaa" : style.color
    ghost.scrollTop = ghost.scrollHeight
  }
  paint()
  host.appendChild(ghost)
  const remove = () => {
    ghost.remove()
    if (placedHost) host.style.removeProperty("position")
  }
  return { remove, paint }
}

/** Focus the home composer field so the page does not pan to reveal it. */
export function focusWithoutPan(field: HTMLTextAreaElement, options: { rise?: boolean } = {}) {
  const doc = field.ownerDocument
  const win = doc.defaultView
  if (!win) return
  if (doc.activeElement === field) return
  active?.finish()
  const root = doc.documentElement
  const end = field.value.length

  // Rise with the keyboard when its height is known from an earlier opening.
  const guess = options.rise === false ? 0 : storedKeyboardHeight(win)
  const box = field.getBoundingClientRect()
  // Where the hidden field waits: high on the screen, and still on screen
  // after the composer (its parent) has risen by the expected keyboard height.
  const top = Math.max(0, win.visualViewport?.offsetTop ?? 0) +
    (guess ? Math.max(64, Math.min(guess + 8, win.innerHeight - guess - box.height - 8)) : 64)
  const lift = Math.round(top - box.top)
  if (lift >= 0) {
    // Already high on the screen: nothing would be revealed anyway.
    field.focus({ preventScroll: true })
    field.setSelectionRange(end, end)
    return
  }

  const copy = makeGhost(field, win, doc)
  field.style.setProperty("transform", `translate3d(0, ${lift}px, 0)`, "important")
  field.style.setProperty("opacity", "0", "important")
  field.style.setProperty("transition", "none", "important")

  if (guess) {
    root.style.setProperty("--malik-keyboard-guess", `${guess}px`)
    root.setAttribute("data-malik-keyboard-guess", "")
  }

  let landTimer = 0
  let noKeyboardTimer = 0
  let paintFrame = 0
  // React may set the value after this call (a card fills the prompt): keep
  // the copy in step with the field until it is back in place.
  const repaint = () => {
    copy?.paint()
    paintFrame = win.requestAnimationFrame(repaint)
  }
  const clearGuess = () => {
    root.removeAttribute("data-malik-keyboard-guess")
    root.style.removeProperty("--malik-keyboard-guess")
  }
  const observer = new MutationObserver(() => {
    if (root.getAttribute("data-malik-keyboard") !== "open") return
    observer.disconnect()
    win.clearTimeout(noKeyboardTimer)
    rememberKeyboardHeight(win, root)
    clearGuess()
    landTimer = win.setTimeout(finish, RISE_MS)
  })
  const finish = () => {
    if (active?.field !== field) return
    active = null
    observer.disconnect()
    win.clearTimeout(landTimer)
    win.clearTimeout(noKeyboardTimer)
    win.cancelAnimationFrame(paintFrame)
    field.removeEventListener("blur", finish)
    clearGuess()
    // Back in place at once: the field's own CSS transition must not fly it
    // down from the top or fade it in, so it stays off until the move is laid out.
    field.style.removeProperty("transform")
    field.style.removeProperty("opacity")
    copy?.remove()
    void field.offsetHeight
    void win.getComputedStyle(field).transform
    field.style.removeProperty("transition")
  }
  active = { field, finish }

  if (copy) paintFrame = win.requestAnimationFrame(repaint)
  field.addEventListener("blur", finish)
  observer.observe(root, { attributes: true, attributeFilter: ["data-malik-keyboard"] })
  noKeyboardTimer = win.setTimeout(finish, NO_KEYBOARD_MS)
  if (root.getAttribute("data-malik-keyboard") === "open") {
    // The keyboard is already up (focus came from another field).
    observer.disconnect()
    win.clearTimeout(noKeyboardTimer)
    clearGuess()
    landTimer = win.setTimeout(finish, RISE_MS)
  }

  field.focus({ preventScroll: true })
  field.setSelectionRange(end, end)
}

/** Taps on the phone home composer field open the keyboard without the page moving. */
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
    if (field.ownerDocument.activeElement === field || field.disabled || field.readOnly) return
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
    if (active?.field === field) active.finish()
  }
}
