import assert from "node:assert/strict"
import fs from "node:fs"

/**
 * The mobile layout uses the approved artwork with live actions.
 * The browser walkthrough checks the rendered layout and card actions.
 */

let failures = 0
function check(name, fn) {
  try { fn(); console.log(`  ok  ${name}`) } catch (error) { failures += 1; console.error(`  FAIL ${name}\n       ${error.message.split("\n")[0]}`) }
}
const read = (file) => fs.readFileSync(file, "utf8")
/** A selector list split on its top-level commas (not those inside :is(…)). */
function splitSelectors(list) {
  const parts = []
  let depth = 0, current = ""
  for (const char of list) {
    if (char === "(") depth += 1
    if (char === ")") depth -= 1
    if (char === "," && depth === 0) { parts.push(current); current = ""; continue }
    current += char
  }
  return [...parts, current].filter((part) => part.trim())
}
function artworkScopeIsSafe(part, declarations) {
  const selector = part.trim()
  const rooted = /^html(?:\[data-malik-chat-home="1"\]|(?:\[data-malik-mobile-viewport\]|\[data-malik-keyboard="open"\])?:has\(#malik-root \.thome-mobile-hero\)) body:has\(#malik-root\) #malik-root(?=\s|$|[.:#>+~]|\[)/u
  if (rooted.test(selector)) return true
  // iOS needs a document/body reset while the home keyboard is open. It
  // must still require the mobile hero, and must not put artwork on body.
  if (!/^html\[data-malik-keyboard="open"\]:has\(#malik-root \.thome-mobile-hero\)(?: body)?$/u.test(selector)) return false
  const normalized = declarations.split(";").map(line => line.trim()).filter(Boolean)
  return normalized.length > 0 && normalized.every(line =>
    /^(?:position:\s*static|inset:\s*auto|transform:\s*none|background:\s*#000|overscroll-behavior:\s*none)\s*!important$/u.test(line))
}
const home = read("components/sovereign/hybrid/MalikHybridHome.tsx")
const css = read("app/malik-cosmos-home.css")

check("the desktop and mobile artwork ship within the asset budget", () => {
  const desktop = fs.readFileSync("public/backgrounds/malik-chat-desktop.webp")
  assert.equal(desktop.subarray(8, 12).toString("ascii"), "WEBP")
  assert.ok(desktop.length < 400_000)
  const mobile = fs.readFileSync("public/images/malik-mobile-home-lunar-reference.jpg")
  assert.equal(mobile.subarray(0, 3).toString("hex"), "ffd8ff")
  assert.ok(mobile.length < 400_000)
})

check("both layouts render their headings and mobile shortcuts as HTML", () => {
  assert.match(home, /<h1 className="sr-only" id="malik-mobile-home-heading">Malik AI<\/h1>/)
  assert.match(home, /<button type="button" className="thome-mobile-card"[^>]*>/)
  assert.match(home, /aria-label=\{\x60\$\{title\} — \$\{description\}\x60\}/)
  assert.match(home, /<h1 aria-label="Malik AI">/)
  assert.match(home, /Ваш универсальный ИИ-ассистент/)
  assert.match(home, /Задавайте любые вопросы, получайте идеи, тексты, изображения, анализ, решения и многое другое\./)
  assert.match(home, /<span>More than AI<\/span><span>A brighter tomorrow<\/span>/)
})

check("every chip does something real", () => {
  // A mode chip switches its mode and starts the request in an empty composer.
  assert.match(home, /aria-pressed=\{webOn\} onClick=\{pressWeb\}/)
  assert.match(home, /aria-pressed=\{deepOn\} onClick=\{pressDeep\}/)
  assert.match(home, /aria-pressed=\{codeOn\} onClick=\{pressCode\}/)
  assert.match(home, /const pressWeb = \(\) => \{[\s\S]*?onToggleWeb\(\)\s*seedPrompt\(CHIP_SEEDS\.web, !webOn\)/)
  assert.match(home, /const pressDeep = \(\) => \{ onToggleDeep\?\.\(\); seedPrompt\(CHIP_SEEDS\.deep, !deepOn\) \}/)
  assert.match(home, /const pressCode = \(\) => \{ onToggleCode\(\); seedPrompt\(CHIP_SEEDS\.code, !codeOn\) \}/)
  assert.match(home, /if \(on && !prompt\.trim\(\)\) onPromptChange\(seed\)/, "a seed never overwrites the person's own text")
  assert.match(home, /onClick=\{\(\) => allInputRef\.current\?\.click\(\)\} className="thome-chip"[^>]*>[\s\S]{0,60}Файлы/)
  // FORGE IDE is not ready: it says so instead of opening anything.
  assert.match(home, /art: "forge", Icon: Code2, action: \(\) => setForgeNoticeOpen\(true\), enabled: true, pro: true/)
  assert.match(home, /onToggleCode=\{toggleCode\}/)
  assert.match(home, /const toggleCode = \(\) => \{\s*setCodeOn\(\(current\) => !current\)/)
  assert.match(home, /codeMode: codeOn/)
  assert.match(home, /onClick=\{onCreateImage\}/)
  assert.match(home, /onClick=\{onOpenVideo\}/)
  assert.match(home, /onClick=\{onOpenMusic\}/)
  assert.match(home, /onSourcePlugin\?\.\(plugin\.prompt\)/)
  assert.match(home, /role="menuitemcheckbox" aria-checked=\{memoryOn\}/)
  // Deep analysis needs the web.
  assert.match(home, /if \(next\) setWebOn\(true\)/)
  assert.match(read("components/sovereign/dashboard.tsx"), /onOpenMusic=\{\(\) => safeOpenView\("music-generation", "welcome"\)\}/)
})

check("the artwork is shown only while the home is on screen", () => {
  assert.match(home, /root\.dataset\.malikChatHome = "1"/)
  assert.match(home, /delete root\.dataset\.malikChatHome/)
  for (const rule of css.split("}").filter((part) => part.includes("{") && !part.trim().startsWith("@") && !part.includes("/*"))) {
    const selector = rule.split("{")[0].trim()
    if (!selector || selector.startsWith("@media")) continue
    for (const part of splitSelectors(selector)) {
      assert.ok(artworkScopeIsSafe(part, rule.slice(rule.indexOf("{") + 1)), `unscoped: ${part.trim().slice(0, 80)}`)
    }
  }
  const keyboardReset = 'html[data-malik-keyboard="open"]:has(#malik-root .thome-mobile-hero) body'
  assert.ok(artworkScopeIsSafe(keyboardReset, "position: static !important; background: #000 !important;"))
  assert.equal(artworkScopeIsSafe(keyboardReset, "background: url(/image.webp) !important;"), false)
  assert.equal(artworkScopeIsSafe('html[data-malik-keyboard="open"] body', "position: static !important;"), false)
  assert.match(css, /malik-chat-desktop\.webp/)
  assert.match(css, /\.thome-mobile-hero\s*\{\s*display:\s*none\s*;\s*\}/)
  assert.match(css, /@media \(max-width: 767px\) \{[^@]*\.thome-mobile-poster::before\s*\{[^}]*url\("\/images\/malik-mobile-home-lunar-reference\.jpg"\)/s)
  assert.doesNotMatch(css, /url\("\/backgrounds\/malik-chat-mobile\.webp"\)/)
})

check("the stylesheet loads after the other home sheets and before the monochrome pass", () => {
  const layout = read("app/layout.tsx")
  const imports = [...layout.matchAll(/^import "\.\/([^"]+\.css)"/gm)].map((match) => match[1])
  assert.equal(imports.at(-1), "chat-monochrome-final.css")
  // The request-motion recovery pass intentionally follows the cosmos Home
  // sheet so spinner/caret animations survive mobile low-motion overrides.
  assert.equal(imports.at(-2), "request-motion-final.css")
  assert.equal(imports.at(-3), "malik-cosmos-home.css")
})

console.log(failures ? `\n${failures} failing\n` : "\nall chat home checks passed\n")
process.exit(failures ? 1 : 0)
