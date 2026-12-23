import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import ts from "typescript"

const source = await readFile(new URL("../lib/mobile-viewport.ts", import.meta.url), "utf8")
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText
const { observeMobileViewport } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`)

function setup({ width = 430, height = 932, visual = true } = {}) {
  const attributes = new Map()
  const properties = new Map()
  const callbacks = new Map()
  let sequence = 0
  const root = {
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
    style: {
      setProperty: (name, value) => properties.set(name, value),
      removeProperty: (name) => properties.delete(name),
    },
  }
  const media = Object.assign(new EventTarget(), { matches: width <= 767 })
  const viewport = Object.assign(new EventTarget(), { height, offsetTop: 0, scale: 1 })
  const doc = Object.assign(new EventTarget(), { documentElement: root, activeElement: null })
  const win = Object.assign(new EventTarget(), {
    innerWidth: width, innerHeight: height,
    visualViewport: visual ? viewport : null,
    matchMedia: () => media,
    requestAnimationFrame: (fn) => { callbacks.set(++sequence, fn); return sequence },
    cancelAnimationFrame: (id) => callbacks.delete(id),
  })
  const flush = () => { const pending = [...callbacks.values()]; callbacks.clear(); pending.forEach((fn) => fn()) }
  const event = (target, name) => { target.dispatchEvent(new Event(name)); flush() }
  const stop = observeMobileViewport(win, doc)
  return { attributes, properties, callbacks, viewport, doc, win, media, stop, flush, event }
}

// Safari keeps innerHeight intact, shrinks visualViewport, and pans its top.
const phone = setup()
assert.equal(phone.properties.get("--malik-viewport-height"), "932px")
phone.doc.activeElement = { matches: () => true }
phone.event(phone.doc, "focusin")
phone.viewport.height = 510
phone.viewport.offsetTop = 86
phone.event(phone.viewport, "resize")
assert.equal(phone.attributes.get("data-malik-keyboard"), "open")
assert.equal(phone.properties.get("--malik-viewport-height"), "510px")
assert.equal(phone.properties.get("--malik-viewport-top"), "86px")
assert.equal(phone.properties.get("--malik-viewport-page-top"), "86px")

// A transient zero or invalid viewport must not collapse the last valid shell.
for (const invalid of [0, -1, NaN, Infinity]) {
  phone.viewport.height = invalid
  phone.event(phone.viewport, "resize")
  assert.equal(phone.properties.get("--malik-viewport-height"), "510px")
  assert.equal(phone.attributes.get("data-malik-keyboard"), "open")
}
phone.viewport.height = 510

// Native iOS can pan the document without changing visualViewport.offsetTop.
phone.viewport.offsetTop = 0
phone.win.scrollY = 320
phone.event(phone.win, "scroll")
assert.equal(phone.properties.get("--malik-viewport-top"), "0px")
assert.equal(phone.properties.get("--malik-viewport-page-top"), "320px")
phone.viewport.pageTop = 350
phone.event(phone.viewport, "scroll")
assert.equal(phone.properties.get("--malik-viewport-page-top"), "350px")
delete phone.viewport.pageTop
phone.win.scrollY = 0

// Sending/unmounting the home input must not move the dock below a keyboard
// that is still animating out. Restore the full canvas on the resize event.
phone.doc.activeElement = null
phone.event(phone.doc, "focusout")
assert.equal(phone.attributes.get("data-malik-keyboard"), "open")
phone.viewport.height = 932
phone.viewport.offsetTop = 0
phone.event(phone.viewport, "resize")
assert.equal(phone.attributes.get("data-malik-keyboard"), "closed")
assert.equal(phone.properties.get("--malik-viewport-height"), "932px")
assert.equal(phone.properties.get("--malik-viewport-top"), "0px")

// Deliberate zoom must not reflow the UI or be treated as the keyboard.
phone.viewport.scale = 2
phone.viewport.height = 466
phone.event(phone.viewport, "resize")
assert.equal(phone.properties.get("--malik-viewport-height"), "932px")
assert.equal(phone.attributes.get("data-malik-keyboard"), "closed")
phone.viewport.scale = 1

// Rotate to a short viewport: discard the old portrait keyboard baseline.
phone.win.innerWidth = 740
phone.win.innerHeight = 360
phone.viewport.height = 360
phone.doc.activeElement = { matches: () => true }
phone.event(phone.win, "resize")
assert.equal(phone.attributes.get("data-malik-keyboard"), "closed")
assert.equal(phone.properties.get("--malik-viewport-height"), "360px")

// Resize/scroll events share one animation frame; unmount cancels pending work.
phone.viewport.dispatchEvent(new Event("resize"))
phone.viewport.dispatchEvent(new Event("scroll"))
assert.equal(phone.callbacks.size, 1)
phone.stop()
assert.equal(phone.callbacks.size, 0)
assert.equal(phone.attributes.size, 0)
assert.equal(phone.properties.size, 0)
phone.event(phone.viewport, "resize")
assert.equal(phone.attributes.size, 0)

// No desktop variables/attributes or persistent overrides after widening.
const desktop = setup({ width: 1440, height: 900 })
assert.equal(desktop.attributes.size, 0)
assert.equal(desktop.properties.size, 0)
desktop.stop()
const widened = setup()
widened.win.innerWidth = 1440
widened.media.matches = false
widened.event(widened.media, "change")
assert.equal(widened.attributes.size, 0)
assert.equal(widened.properties.size, 0)
widened.stop()

// Older browsers fall back to innerHeight. Browser restoration refreshes it.
const fallback = setup({ visual: false })
fallback.win.innerHeight = 760
fallback.event(fallback.win, "pageshow")
assert.equal(fallback.properties.get("--malik-viewport-height"), "760px")
fallback.stop()
console.log("PASS mobile viewport: keyboard open/send/close, pan, rotation, pinch zoom, event cleanup, desktop isolation, fallback")

// The stationary mobile composer may intercept taps, never a drag or a pinch.
// Dispatch the real guard's input events; a high fixture box isolates focus
// classification from OS keyboard geometry (covered above and by browser QA).
const focusSource = await readFile(new URL("../lib/focus-without-pan.ts", import.meta.url), "utf8")
const focusJs = ts.transpileModule(focusSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText
const { guardFieldFromPan } = await import(`data:text/javascript;base64,${Buffer.from(focusJs).toString("base64")}`)
const finger = (id, x, y) => ({ identifier: id, clientX: x, clientY: y })
const here = finger(1, 20, 20), near = finger(1, 23, 22), far = finger(1, 20, 52), second = finger(2, 20, 20)
const start = ["touchstart", [here], [here]]
const end = ["touchend", [], [near]]
const gestures = [
  ["tap", [start, end], true],
  ["jitter stays a tap", [start, ["touchmove", [near], [near]], end], true],
  ["drag ending away", [start, ["touchend", [], [far]]], false],
  ["drag out and back", [start, ["touchmove", [far], [far]], ["touchmove", [near], [near]], end], false],
  ["second touch elsewhere still down", [start, ["touchend", [second], [here]]], false],
  ["pinch recorded on move", [start, ["touchmove", [here, second], [here]], end], false],
  ["different contact", [start, ["touchend", [], [second]]], false],
  ["cancel clears contact", [start, ["touchcancel", [], [here]], end], false],
  ["uncancelable native end", [start, ["touchend", [], [here], false]], false],
  ["desktop disabled", [start, end], false, false],
]
for (const [name, sequence, shouldFocus, enabled = true] of gestures) {
  let calls = 0
  const doc = { activeElement: null, defaultView: {}, documentElement: {} }
  const field = Object.assign(new EventTarget(), {
    value: "", ownerDocument: doc, getBoundingClientRect: () => ({ top: 0, height: 44 }),
    focus: () => { calls++; doc.activeElement = field }, setSelectionRange: () => {},
  })
  const stopGuard = guardFieldFromPan(field, () => enabled)
  let prevented = false
  for (const [type, touches, changedTouches, cancelable = true] of sequence) {
    const e = Object.assign(new Event(type, { cancelable }), { touches, changedTouches })
    field.dispatchEvent(e)
    prevented ||= e.defaultPrevented
  }
  stopGuard()
  assert.equal(calls, shouldFocus ? 1 : 0, name + ": focus")
  assert.equal(prevented, shouldFocus, name + ": native event")
}
console.log(`PASS mobile composer: ${gestures.length} tap/drag/pinch/cancellation/desktop scenarios`)
