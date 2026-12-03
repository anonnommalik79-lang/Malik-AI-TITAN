import assert from "node:assert/strict"
import { access, readFile, stat } from "node:fs/promises"
import path from "node:path"
import { createHash } from "node:crypto"
import sharp from "sharp"

const root = process.cwd()
const asset = path.join(root, "public/images/malik-mobile-home-lunar-reference.jpg")
const css = await readFile(path.join(root, "app/mobile-unicorn-home-final.css"), "utf8")
const cosmos = await readFile(path.join(root, "app/malik-cosmos-home.css"), "utf8")
const layout = await readFile(path.join(root, "app/layout.tsx"), "utf8")
const topBar = await readFile(path.join(root, "components/sovereign/TitanTopBar.tsx"), "utf8")
const dashboard = await readFile(path.join(root, "components/sovereign/dashboard.tsx"), "utf8")
const home = await readFile(path.join(root, "components/sovereign/hybrid/MalikHybridHome.tsx"), "utf8")

await access(asset)
const metadata = await sharp(asset).metadata()

assert.equal(metadata.format, "jpeg")
assert.ok((await stat(asset)).size < 200_000, "mobile art should stay within budget")
assert.equal(createHash("sha256").update(await readFile(asset)).digest("hex"), "8a168df6feb773b80c61418ab9f1068270844321b06dde489a36c7efdb593b8e", "use the untouched second reference")
assert.equal(metadata.width, 707)
assert.equal(metadata.height, 1536)
assert.match(cosmos, /aspect-ratio:\s*707 \/ 1042/)
assert.match(cosmos, /malik-mobile-home-lunar-reference\.jpg/)
assert.match(layout, /malik-mobile-home-lunar-reference\.jpg" type="image\/jpeg" media="\(max-width: 767px\)"/)
assert.match(css, /\.titan-mobile-signin/)
assert.match(css, /\.thome-mobile-exact-layer/)
assert.match(topBar, /data-testid="mobile-guest-signin"/)
assert.match(dashboard, /guestMode=\{guestMode\}/)
assert.match(home, /data-testid="mobile-exact-interactive-layer"/)
assert.match(home, /Создай изображение уровня мирового продукта/)
assert.match(home, /Проведи глубокое исследование/)

console.log("PASS mobile guest home: exact supplied reference; mobile-only image preload; live navigation retained")
