import assert from "node:assert/strict"
import fs from "node:fs"
import ts from "typescript"
import postcss from "postcss"

let failures = 0
function check(name, fn) {
  try {
    fn()
    console.log(`  ok  ${name}`)
  } catch (error) {
    failures += 1
    console.error(`  FAIL ${name}\n       ${String(error.message).split("\n")[0]}`)
  }
}

const css = fs.readFileSync("app/chat-monochrome-final.css", "utf8")
const layout = fs.readFileSync("app/layout.tsx", "utf8")
const view = fs.readFileSync("components/sovereign/chat-view.tsx", "utf8")

console.log("\nMALIK — black and white, one layer")

check("the fact panel is the same black as the page behind it", () => {
  // A dark-grey card on a black screen is a second surface, not a panel.
  assert.match(view, /malik-fact-audit[^"]*\bbg-black\b/)
  assert.doesNotMatch(view, /malik-fact-audit[^"]*bg-\[#[0-9a-f]{6}\]/i)
})

check("the mobile sign-in screen is one flat black surface", () => {
  // The hairline across the sheet drew an outline under the buttons, which
  // reads as a second layer laid over the page.
  for (const file of ["app/malik-pure-black-final.css", "components/sovereign/sovereign-mobile-auth-black.css"]) {
    const css = fs.readFileSync(file, "utf8")
    const block = css.slice(css.indexOf(".sma-auth-panel {"))
    assert.doesNotMatch(block.slice(0, 260), /border(?:-top)?:\s*1px/, `${file} draws a sheet edge again`)
  }
})

check("the monochrome pass is the final surface authority; only motion may follow", () => {
  const imports = [...layout.matchAll(/^import "\.\/([^"]+\.css)"/gm)].map((match) => match[1])
  const authority = imports.lastIndexOf("chat-monochrome-final.css")
  assert.ok(authority >= 0, "monochrome authority must be imported")
  const after = imports.slice(authority + 1)
  // The mobile request animation landed after this test. It must stay last
  // to override old animation freezes, but must never override surface paint.
  assert.ok(after.length <= 1 && after.every(file => file === "request-motion-final.css"), `unexpected final sheets: ${after}`)
  for (const file of after) {
    const motion = fs.readFileSync(`app/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "")
    assert.doesNotMatch(motion, /@import|url\s*\(/i, "motion cannot import or fetch new surface styles")
    const declarations = [...motion.matchAll(/([-\w]+)\s*:\s*([^;{}]+);/g)]
    assert.ok(declarations.length > 0, "motion authority cannot be an empty placeholder")
    for (const [, property] of declarations) {
      assert.ok(["animation", "transform", "opacity"].includes(property), `${file} changes ${property} after monochrome`)
    }
  }
})

check("loading, progress and status chrome stays monochrome", () => {
  for (const surface of [
    ".malik-thinking-line",
    ".malik-thinking-dots",
    ".malik-thinking-card",
    ".malik-ai-avatar.is-working",
    ".malik-canvas-progress",
    ".malik-art-progress",
    ".malik-image-loading-pc-final",
    ".malik-image-loading-mobile-final",
    ".malik-video-analysis-pulse",
    ".malik-response-model",
    ".malik-composer-context-row",
    ".malik-fact-audit",
    ".malik-user-lightning-reaction",
  ]) {
    assert.ok(css.includes(`#malik-root ${surface}`), `not covered: ${surface}`)
  }
  assert.equal((css.match(/filter: grayscale\(1\) !important/g) || []).length >= 4, true)
})

check("source favicon colours survive monochrome chrome", () => {
  const chrome = css.slice(css.indexOf("/* --- while the answer is being produced"), css.indexOf("/* --- progress bars and generation status"))
  assert.doesNotMatch(chrome, /(?:malik-activity|malik-live-source-icons|malik-research|malik-source-inline|malik-source-pill|malik-source-icon)[\s\S]*?\{[^}]*filter:\s*grayscale\(1\)/)
  assert.match(chrome, /#malik-root \.malik-source-icon img \{[^}]*filter: none !important;/)
  assert.match(chrome, /#malik-root \.malik-source-pill \{[^}]*height: 36px !important;/)
  assert.match(chrome, /#malik-root \.malik-source-pill \{[^}]*width: fit-content !important;/)
  assert.match(view, /className="malik-source-pill(?:\s[^"]*)?"/)
  assert.match(view, /onClick=\{\(\) => setDrawerOpen\(true\)\}/)
})

check("the composer loses its gold without being filtered", () => {
  // A filtered element becomes the containing block for fixed children, and
  // the model menu and attachment sheet open out of this shell.
  const block = css.slice(css.indexOf("#malik-root .malik-composer-panel"))
  assert.doesNotMatch(block, /malik-composer-panel[^{]*\{[^}]*grayscale/)
  assert.match(css, /#malik-root \.malik-composer-panel::before/)
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /rgba\(\s*(?:177|201|228|232|243)\s*,/)
})

check("no overlay or drawer is filtered, so nothing fixed gets re-anchored", () => {
  postcss.parse(css).walkDecls(/^(?:-webkit-)?(?:backdrop-)?filter$/, ({ value, parent }) => {
    if (value.trim() === "none") return
    for (const portal of ["sources-drawer", "attachment-menu", "-backdrop", "-layer"]) {
      assert.ok(!parent.selector?.includes(portal), `filtering ${portal} would tear the overlay off the viewport`)
    }
  })
})

check("grey type is grey to the pixel, not fringed by subpixel rendering", () => {
  assert.match(css, /#malik-root,\s*\n#malik-root \* \{[^}]*-webkit-font-smoothing: antialiased/)
  assert.match(css, /-moz-osx-font-smoothing: grayscale/)
})

check("the chat uses neutral greys, never Tailwind's blue-tinted slate", () => {
  // slate-600 is rgb(71, 85, 105): a grey with 34 points of blue in it.
  assert.doesNotMatch(view, /\b(?:text|bg|border)-slate-\d{2,3}\b/)
})

check("the fact panel itself is written without a single colour", () => {
  const start = view.indexOf("function FactClaimRow")
  const end = view.indexOf("function MalikActionPlanCard")
  assert.ok(start > 0 && end > start)
  const panel = view.slice(start, end)
  assert.doesNotMatch(
    panel,
    /\b(?:text|bg|border|ring|from|to|via)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/,
    "the verification panel must read the same on a grayscale screen",
  )
})


check("tap navigator has black surfaces and white outlines, including its current step", () => {
  const guide = fs.readFileSync("components/sovereign/MalikTapGuide.tsx", "utf8")
  assert.match(guide, /data-malik-tap-guide className="[^"]*border-white bg-black/)
  assert.match(guide, /border-2 border-white bg-black/)
  assert.match(guide, /border-white bg-black p-3/)
  assert.doesNotMatch(guide, /bg-zinc-|bg-gray-|bg-white\/\[|bg-\[#0a0a0a\]/)
})

check("workspace mode has a black track and visible white active choice", () => {
  const work = fs.readFileSync("app/workspace-mode.css", "utf8")
  const track = work.slice(work.indexOf("> .malik-workspace-switch {"))
  assert.match(track.slice(0, 950), /border: 1px solid #fff !important;[\s\S]*background: #000 !important;/)
  const active = work.slice(work.indexOf(".malik-workspace-switch > button.is-active {"))
  assert.match(active.slice(0, 120), /background: #fff !important;[\s\S]*color: #000 !important;/)
})

check("chat input and its three controls no longer use grey fills", () => {
  const block = css.slice(css.indexOf("Chat chrome only: a black canvas"))
  for (const cls of ["malik-inline-composer", "malik-model-selector__trigger", "malik-voice-entry", "malik-inline-action", "malik-inline-send"]) {
    assert.ok(block.includes(cls), `not covered: ${cls}`)
  }
  assert.match(block, /malik-inline-composer \{[\s\S]*?background: #000 !important;/)
  assert.match(block, /malik-inline-send \{[\s\S]*?background: #fff !important;/)
  assert.doesNotMatch(block, /filter: grayscale/)
})

check("image generator has no grey header, footer or metadata strip", () => {
  const motion = fs.readFileSync("components/sovereign/image-generation-motion.tsx", "utf8")
  const legacy = fs.readFileSync("app/image-ultra-stack.css", "utf8")
  assert.doesNotMatch(motion, /className="malik-art-report"/, "metadata strip must be removed from DOM")
  assert.doesNotMatch(legacy, /\.malik-photo-motion\[data-malik-image-ready="1"\] \.malik-art-report\s*\{/, "legacy CSS must not resurrect the metadata")
  assert.match(motion, /malik-photo-final__gif/, "preserve the loading animation")
  assert.match(motion, /malik-photo-final__result/, "preserve the finished photo")
  for (const surface of [
    ".malik-photo-final__heading",
    ".malik-photo-final__title-row",
    ".malik-photo-final__steps",
    ".malik-photo-final__timer",
    ".malik-photo-final__progress",
    ".malik-photo-final__status",
    ".malik-photo-final__failure",
  ]) assert.ok(css.includes(`#malik-root ${surface}`), `missing OLED override: ${surface}`)
  const block = css.slice(css.indexOf("Image chat: one genuine #000 canvas"))
  assert.ok(block.length > 1500, "image cleanup is the final override")
  assert.match(block, /background: #000 !important;/, "surfaces must match the black chat")
  assert.match(block, /\.malik-photo-final__track > span\s*\{[\s\S]*?background: #fff !important;/, "white progress remains visible")
  assert.match(block, /\.malik-photo-final \.malik-art-report\s*\{\s*display: none !important;/, "receipt never reappears")
  assert.match(block, /\.malik-photo-final__frame\s*\{\s*border: 0 !important;/, "frame loses fake outline")
})

check("one complete answer, no duplicate A/B answer cards", () => {
  const runtime = fs.readFileSync("components/sovereign/MalikCognitiveResponseRuntime.tsx", "utf8")
  const cognitiveCss = fs.readFileSync("app/malik-cognitive-response-final.css", "utf8")
  assert.match(runtime, /function restoreSingleAnswer\(/, "legacy A/B markup must be cleaned up after hot reload")
  assert.match(runtime, /restoreSingleAnswer\(row\)/, "every assistant turn must retain the original answer")
  assert.match(runtime, /markdown\.classList\.remove\("malik-dual-source-hidden"\)/, "full Markdown must remain visible")
  assert.match(runtime, /querySelectorAll\("\.malik-dual-answer"\)/, "legacy comparison cards must be removed")
  assert.doesNotMatch(runtime, /function (?:addDualAnswer|focusedClone|makeCandidate)\(/, "no A/B candidates may be created")
  assert.doesNotMatch(runtime, /markdown\.cloneNode\(|const DUAL_COPY/, "do not clone or shorten the finished answer")
  assert.doesNotMatch(cognitiveCss, /malik-dual-/, "legacy double-answer CSS must not hide the original response")
})

check("mnemonic and test codes get direct UI treatment, not programming mode", () => {
  const source = fs.readFileSync("components/sovereign/MalikCognitiveResponseRuntime.tsx", "utf8")
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const mod = { exports: {} }
  new Function("require", "module", "exports", js)((name) => {
    if (name === "react") return { useEffect() {} }
    throw new Error("Unexpected import " + name)
  }, mod, mod.exports)
  const classify = mod.exports.classifyRequest
  assert.equal(typeof classify, "function")
  for (const message of [
    "Запомни проверочный код: ALPHA927. Ответь только: принято.",
    "Какой проверочный код я дал?",
    "Напомни код доступа",
  ]) assert.equal(classify(message), "direct", message)
  for (const message of ["Напиши код на Python", "Исправь JavaScript код"]) {
    assert.equal(classify(message) === "direct", false, message)
  }
})

console.log(failures ? `\n${failures} check(s) failed\n` : "\nchat monochrome: all checks passed\n")
process.exit(failures ? 1 : 0)
