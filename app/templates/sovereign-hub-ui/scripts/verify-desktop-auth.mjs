import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import ts from "typescript"

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8")
const auth = read("components/sovereign/SovereignVideoAuth.tsx")
const isolation = read("app/auth/auth-isolation.css")
const guard = read("components/sovereign/NoBlueUiGuard.tsx")

// Desktop: the Malik AI mark rising from the water, the words and buttons on its dark side.
const desktop = read("components/sovereign/SovereignDesktopAuth.tsx")
assert.match(auth, /<SovereignMobileRegister\s*\/>\s*<SovereignDesktopAuth\s*\/>/)
assert.match(desktop, /<main className="mda-root" data-preserve-brand-color="true"/)
for (const asset of ["public/videos/malik-auth-water.webm", "public/videos/malik-auth-water.mp4", "public/images/malik-auth-water-poster.jpg", "public/images/malik-auth-water-still.jpg"]) {
  assert.ok(existsSync(new URL(`../${asset}`, import.meta.url)), asset)
  assert.ok(desktop.includes(asset.replace(/^public/u, "")), "the screen uses " + asset)
}
assert.match(desktop, /<video[\s\S]*?muted[\s\S]*?loop[\s\S]*?playsInline/)
assert.doesNotMatch(desktop, /\bautoPlay\b/, "The hidden desktop scene must not autoplay on phones")
assert.match(desktop, /preload="none"/)
assert.match(read("components/sovereign/SovereignMobileRegister.tsx"), /preload="none"/)
// Every button opens the same AuthKit flow as the phone screen.
assert.match(desktop, /go\("google", "\/sign-in\?provider=google"\)/)
assert.match(desktop, /go\("apple", "\/sign-in\?provider=apple"\)/)
assert.match(desktop, /go\("login", "\/sign-in"\)/)
assert.match(desktop, /go\("guest", "\/guest"\)/)

assert.doesNotMatch(desktop, /href="\/(?:terms|privacy)"/, "no links to pages that do not exist")
// The phone and desktop screens never show together.
assert.match(desktop, /@media \(max-width: 980px\) \{\s*#malik-root \.mda-root, \.mda-root \{ display: none !important; \}/)
assert.match(isolation, /@media \(min-width: 981px\) \{\s*#malik-root:has\(\.malik-auth-page\) \.sma-root \{\s*display: none !important;/)
assert.doesNotMatch(isolation, /\.sva-/, "the old desktop scene is gone")
assert.match(desktop, /prefers-reduced-motion: reduce/)

// Exercise the real guard in memory. No browser, credentials or network needed.
const compiled = ts.transpileModule(`${guard}\nexport { neutralizeElement };`, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
class TestElement {
  constructor(protectedScene) {
    this.protectedScene = protectedScene
    this.writes = new Map()
    this.style = { setProperty: (name, value) => this.writes.set(name, value) }
  }
  closest(selector) {
    return this.protectedScene && selector.includes("[data-preserve-brand-color='true']") ? this : null
  }
}
class TestSvgElement extends TestElement {}
const aura = {
  backgroundColor: "rgba(0, 0, 0, 0)",
  backgroundImage: "radial-gradient(rgba(80, 180, 255, 0.08), transparent)",
  boxShadow: "none",
  textShadow: "none",
  getPropertyValue: () => "",
}
let computedReads = 0
const module = { exports: {} }
new Function("require", "module", "exports", "window", "HTMLElement", "SVGElement", compiled)(
  (name) => { assert.equal(name, "react"); return { useEffect() {} } },
  module, module.exports,
  { getComputedStyle: () => { computedReads++; return aura } },
  TestElement, TestSvgElement,
)

const dragonAura = new TestElement(true)
module.exports.neutralizeElement(dragonAura)
assert.equal(computedReads, 0, "Desktop brand layers must be skipped before recoloring")
assert.equal(dragonAura.writes.size, 0, "The dragon must not get an opaque gray overlay")

const normalUi = new TestElement(false)
module.exports.neutralizeElement(normalUi)
assert.equal(normalUi.writes.get("background-image"), "none")
assert.equal(normalUi.writes.get("background-color"), "#1b1b1d", "The neutral guard must still work outside desktop auth")
console.log("PASS desktop auth: water video, Google/Apple/log-in/guest flows, mobile boundary, brand-safe guard")
