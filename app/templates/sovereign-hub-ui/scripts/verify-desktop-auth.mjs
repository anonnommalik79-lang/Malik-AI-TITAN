import "./prepare-auth-video.mjs"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import ts from "typescript"

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8")
const auth = read("components/sovereign/SovereignVideoAuth.tsx")
const guard = read("components/sovereign/NoBlueUiGuard.tsx")
assert.match(auth, /<SovereignMobileRegister\s*\/>[\s\S]*?<main className="malik-cinema-auth" data-preserve-brand-color="true"/)
assert.match(auth, /href="\/sign-in\?provider=google"/)
assert.match(auth, /href="\/sign-in\?provider=apple"/)
assert.equal([...auth.matchAll(/href="\/sign-in\?provider=/g)].length, 2)
assert.match(auth, /desktop && !failed && <video/)
assert.match(auth, /loop muted playsInline/)
assert.match(auth, /prefers-reduced-motion: reduce/)
assert.match(auth, /\.malik-cinema-auth\{display:none\}/)
assert.match(auth, /@media\(min-width:981px\)/)
assert.match(auth, /filter:none/)
const video = readFileSync(new URL("../public/videos/malik-auth-original.mp4", import.meta.url))
assert.equal(video.length, 13164104)
assert.equal(createHash("sha256").update(video).digest("hex"), "e6871d4fca30f70965c32ee9cae2a64326fa4adfcbabeb3ec2fcc13244825874", "Original MP4 bytes must not change")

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
console.log("PASS desktop auth: original video SHA-256, desktop-only media, Google/Apple, brand-safe guard")
