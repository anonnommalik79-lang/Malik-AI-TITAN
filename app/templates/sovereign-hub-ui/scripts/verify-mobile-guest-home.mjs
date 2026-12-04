import assert from "node:assert/strict"
import { access, readFile, stat } from "node:fs/promises"
import path from "node:path"
import sharp from "sharp"

const root = process.cwd()
const asset = path.join(root, "public/backgrounds/malik-chat-mobile.webp")
const css = await readFile(path.join(root, "app/mobile-unicorn-home-final.css"), "utf8")
const cosmos = await readFile(path.join(root, "app/malik-cosmos-home.css"), "utf8")
const layout = await readFile(path.join(root, "app/layout.tsx"), "utf8")
const topBar = await readFile(path.join(root, "components/sovereign/TitanTopBar.tsx"), "utf8")
const dashboard = await readFile(path.join(root, "components/sovereign/dashboard.tsx"), "utf8")
const home = await readFile(path.join(root, "components/sovereign/hybrid/MalikHybridHome.tsx"), "utf8")

await access(asset)
const metadata = await sharp(asset).metadata()

assert.equal(metadata.format, "webp")
assert.ok(metadata.height > metadata.width, "mobile artwork must be portrait")
assert.ok((await stat(asset)).size < 250_000, "mobile art should stay within budget")
assert.match(cosmos, /malik-chat-mobile\.webp/)
assert.match(layout, /malik-chat-mobile\.webp" type="image\/webp" media="\(max-width: 767px\)"/)
assert.match(css, /\.titan-mobile-signin/)
assert.match(css, /\.thome-mobile-exact-layer/)
assert.match(topBar, /data-testid="mobile-guest-signin"/)
assert.match(dashboard, /guestMode=\{guestMode\}/)
assert.match(home, /data-testid="mobile-exact-interactive-layer"/)
assert.match(home, /Создай изображение уровня мирового продукта/)
assert.match(home, /Проведи глубокое исследование/)

console.log("PASS mobile guest home: portrait artwork, mobile-only preload and live navigation")
