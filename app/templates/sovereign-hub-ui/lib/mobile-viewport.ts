/** Keep the app inside the visible viewport without moving its scrollable panes.
 * Safari pans the layout viewport and resizes only visualViewport for the OSK.
 * Ignore pinch zoom: reflowing to the zoomed width/height would fight the user.
 */
export function observeMobileViewport(win: Window = window, doc: Document = document) {
  const root = doc.documentElement
  const mobile = win.matchMedia("(max-width: 767px)")
  const viewport = win.visualViewport
  let frame = 0
  let fullHeight = win.innerHeight
  let layoutWidth = win.innerWidth
  let keyboardOpen = false
  const clear = () => {
    root.removeAttribute("data-malik-mobile-viewport")
    root.removeAttribute("data-malik-keyboard")
    root.style.removeProperty("--malik-viewport-height")
    root.style.removeProperty("--malik-viewport-full-height")
    root.style.removeProperty("--malik-viewport-top")
    root.style.removeProperty("--malik-viewport-page-top")
  }

  const update = () => {
    frame = 0
    if (!mobile.matches) {
      clear()
      keyboardOpen = false
      fullHeight = win.innerHeight
      return
    }
    if (viewport && Math.abs(viewport.scale - 1) > 0.01) return

    if (layoutWidth !== win.innerWidth) {
      layoutWidth = win.innerWidth
      fullHeight = win.innerHeight
      keyboardOpen = false
    }
    // Ignore invalid transitional geometry rather than publishing a collapsed shell.
    const rawHeight = viewport?.height ?? win.innerHeight
    if (!Number.isFinite(rawHeight) || rawHeight < 1) return
    const height = Math.round(rawHeight)
    const focused = doc.activeElement
    const editing = Boolean(focused?.matches("textarea, input:not([type=button]):not([type=submit]), [contenteditable=true]"))
    fullHeight = Math.max(fullHeight, win.innerHeight, height)
    keyboardOpen = (editing || keyboardOpen) && fullHeight - height > 120
    if (!keyboardOpen && !editing) fullHeight = win.innerHeight

    root.setAttribute("data-malik-mobile-viewport", "true")
    root.setAttribute("data-malik-keyboard", keyboardOpen ? "open" : "closed")
    root.style.setProperty("--malik-viewport-height", `${height}px`)
    // The height before the keyboard opened: the phone home keeps it, so the
    // design does not move or shrink while the person types.
    root.style.setProperty("--malik-viewport-full-height", `${Math.max(fullHeight, height)}px`)
    root.style.setProperty("--malik-viewport-top", `${Math.max(0, viewport?.offsetTop || 0)}px`)
    // iOS may scroll the document itself while visualViewport.offsetTop stays
    // zero. An absolute home shell needs document coordinates, not just offsetTop.
    const pageTop = viewport?.pageTop ?? ((win.scrollY || 0) + (viewport?.offsetTop || 0))
    root.style.setProperty("--malik-viewport-page-top", `${Math.max(0, pageTop)}px`)
  }
  const schedule = () => {
    if (!frame) frame = win.requestAnimationFrame(update)
  }

  update()
  viewport?.addEventListener("resize", schedule)
  viewport?.addEventListener("scroll", schedule)
  win.addEventListener("resize", schedule)
  win.addEventListener("scroll", schedule, { passive: true })
  win.addEventListener("pageshow", schedule)
  doc.addEventListener("focusin", schedule)
  doc.addEventListener("focusout", schedule)
  mobile.addEventListener("change", schedule)

  return () => {
    if (frame) win.cancelAnimationFrame(frame)
    viewport?.removeEventListener("resize", schedule)
    viewport?.removeEventListener("scroll", schedule)
    win.removeEventListener("resize", schedule)
    win.removeEventListener("scroll", schedule)
    win.removeEventListener("pageshow", schedule)
    doc.removeEventListener("focusin", schedule)
    doc.removeEventListener("focusout", schedule)
    mobile.removeEventListener("change", schedule)
    clear()
  }
}
