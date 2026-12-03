import assert from "node:assert/strict"
import fs from "node:fs"

/**
 * The chat home keeps its desktop artwork and real mode chips. The supplied
 * mobile poster is decorative and scoped to its mobile home container.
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

check("desktop copy is real text and the mobile poster has real controls", () => {
  assert.match(home, /className="thome-mobile-poster-slot"/)
  for (const card of ["chat", "motion", "code"]) {
    assert.ok(home.includes(`data-card="${card}"`), `Missing mobile card: ${card}`)
  }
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
      assert.match(part.trim(), /^html(?:\[data-malik-chat-home="1"\]|:has\(#malik-root \.thome-mobile-poster-slot\)) body:has\(#malik-root\) #malik-root/, `unscoped: ${part.trim().slice(0, 80)}`)
    }
  }
  assert.match(css, /malik-chat-desktop\.webp/)
  assert.match(css, /\.thome-mobile-poster-slot\s*\{\s*display:\s*none\s*;\s*\}/)
  assert.match(css, /@media \(max-width: 767px\) \{[^@]*\.thome-mobile-poster::before\s*\{[^}]*url\("\/images\/malik-mobile-home-lunar-reference\.jpg"\)/s)
  assert.doesNotMatch(css, /url\("[^"]*malik-chat-mobile\.webp"\)/)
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
