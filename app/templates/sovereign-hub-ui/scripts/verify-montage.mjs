/**
 * Malik Montage guarantees without a renderer: chat routing (with and without
 * attachments, questions and follow-up edits), brief parsing, strict EDL
 * validation and repair, edit phrases, upload signatures and API limits.
 * Run: node --experimental-strip-types --no-warnings scripts/verify-montage.mjs
 */
import assert from "node:assert/strict"
import { register } from "node:module"

process.env.TS_RESOLVE_STUBS = JSON.stringify({
  "@/lib/server/request-entitlement": "./scripts/stubs/switchable-entitlement.mjs",
  "server-only": "./scripts/stubs/server-only.mjs",
})
register(new URL("./ts-resolve-hooks.mjs", import.meta.url), import.meta.url)

const { resolveMontage, isMontageQuestion } = await import("../lib/ai/montage-intent.ts")
const { resolveCodeVideo } = await import("../lib/ai/code-video-intent.ts")
const { montageBrief, montageSeconds } = await import("../lib/media/montage-brief.ts")
const edlModule = await import("../lib/media/montage-edl.ts")
const { parseMontageEdl, repairMontageEdl, localMontageEdl } = edlModule
const { applyMontageEdit, montageEditKinds, sceneNumber } = await import("../lib/media/montage-edit.ts")
const { sniffMontageFile, MONTAGE_LIMITS } = await import("../lib/media/montage-files.ts")

let passed = 0
const check = (name, fn) => { fn(); passed++; console.log("PASS", name) }
const photos = n => Array.from({ length: n }, () => "image")
const finished = [{ role: "user", content: "смонтируй ролик" }, { role: "assistant", content: "", generatedMedia: { kind: "video", provider: "Malik Montage", montageProjectId: "11111111-2222-4333-8444-555555555555", status: "ready" } }]
const motionDone = [{ role: "assistant", content: "", generatedMedia: { kind: "video", provider: "Malik Motion", prompt: "x" } }]

check("routing: attachments + montage phrases start a montage (ru/kk/en)", () => {
  const create = [
    ["смонтируй", photos(5)],
    ["Смонтируй динамичный ролик под музыку, 9:16", photos(5)],
    ["сделай ролик из этих фото", photos(3)],
    ["склей с переходами и субтитрами", ["video", "video"]],
    ["оживи фото", ["image"]],
    ["нарежь лучшие моменты", ["video"]],
    ["сделай вертикальным для TikTok", ["video"]],
    ["вырежи паузы", ["video"]],
    ["сделай слайд-шоу", photos(4)],
    ["make a reel from these photos", photos(6)],
    ["stitch these clips with transitions", ["video", "video", "video"]],
    ["edit a TikTok from my videos", ["video", "video"]],
    ["осы фотолардан бейне жаса", photos(3)],
    ["/montage", photos(2)],
    ["/montage промо кофейни", ["image", "video"]],
    ["добавь субтитры и музыку", ["video"]],
    ["сделай замедление и стоп-кадр", ["video"]],
    ["create a slideshow video", photos(8)],
  ]
  for (const [text, kinds] of create) assert.deepEqual(resolveMontage(text, { attachmentKinds: kinds })?.kind, "create", text)
})

check("routing: topic videos that need realism, voice or promo go to Montage", () => {
  for (const text of [
    "сделай видео про чёрные дыры, 40 сек, мужской голос, реалистично",
    "Создай промо Malik AI в стиле Apple, glow-текст, ролик 20 секунд",
    "сделай реалистичный ролик про океан с озвучкой",
    "make a photorealistic video about Mars with a voiceover",
    "создай ролик для TikTok про кофе с субтитрами",
    "сделай документальный ролик про пирамиды",
  ]) assert.equal(resolveMontage(text, {})?.kind, "create", text)
})

check("routing: questions get a text answer, never a render", () => {
  for (const text of ["как смонтировать видео?", "можешь смонтировать видео?", "что такое джамп-кат?", "how do I edit a video with transitions?",
    "Ты можешь склеить мои видео?", "какие программы для монтажа лучше?"]) {
    assert.equal(resolveMontage(text, { attachmentKinds: ["video"] }), null, text)
    assert.ok(isMontageQuestion(text), text)
  }
})

check("routing: code video stays in Motion; plain chat and single photos stay out", () => {
  const motion = "Создай 8-секундное видео кодом в Malik Motion: полёт камеры над Луной"
  assert.equal(resolveMontage(motion, {}), null)
  assert.ok(resolveCodeVideo(motion))
  for (const [text, kinds] of [["что на этом фото?", ["image"]], ["опиши видео", ["video"]], ["привет", []], ["сделай видео про кота", []],
    ["переведи текст на английский", []], ["улучши это фото", ["image"]], ["сделай видео кодом из этой картинки", ["image"]]]) {
    assert.equal(resolveMontage(text, { attachmentKinds: kinds }), null, text)
  }
})

check("routing: short follow-ups edit the last montage, not a Motion video", () => {
  for (const text of ["сделай короче", "поменяй музыку", "убери субтитры", "третью сцену замени", "добавь мой логотип", "make it shorter", "change the music"]) {
    const intent = resolveMontage(text, { history: finished, attachmentKinds: text.includes("логотип") ? ["image"] : [] })
    assert.equal(intent?.kind, "edit", text)
    assert.equal(intent.projectId, "11111111-2222-4333-8444-555555555555")
  }
  assert.equal(resolveMontage("сделай короче", { history: motionDone }), null)
  assert.equal(resolveMontage("сделай короче", { history: [] }), null)
})

check("brief: format, length, voice, captions, music, style and watermark", () => {
  const b = montageBrief("чёрные дыры, 40 сек, мужской голос, реалистично")
  assert.equal(b.seconds, 40); assert.equal(b.voice?.gender, "male"); assert.equal(b.realism, true); assert.equal(b.locale, "ru-RU")
  assert.equal(b.style, "space"); assert.equal(b.captions, "tiktok")
  const apple = montageBrief("промо Malik AI в стиле Apple, glow-текст, 16:9, водяной знак «MALIK»")
  assert.equal(apple.style, "apple"); assert.equal(apple.aspect, "16:9"); assert.deepEqual(apple.watermark, { text: "MALIK" })
  assert.equal(montageBrief("динамичный ролик под музыку, 9:16", [{ kind: "image" }]).music, "energetic")
  assert.equal(montageBrief("без музыки и без субтитров", [{ kind: "video" }]).music, "none")
  assert.equal(montageBrief("без музыки и без субтитров", [{ kind: "video" }]).captions, "none")
  assert.equal(montageSeconds("ролик на 1,5 минуты"), 90)
  assert.ok(montageBrief("сделай вертикальным для TikTok", [{ kind: "video", width: 1920, height: 1080 }]).operations.includes("reframe"))
  assert.equal(montageBrief("make a video in English about the ocean").locale, "en-US")
})

const edl = { scenes: [
  { source: { kind: "upload", index: 0 }, duration: 3, camera: "zoom_in", transition: "cut" },
  { source: { kind: "generate", prompt: "a black hole over a planet" }, duration: 4, line: "Чёрная дыра.", transition: "crossfade", sfx: ["whoosh"] },
  { source: { kind: "title" }, duration: 2.5, text: { title: "Malik AI", style: "glow" } },
], music: "epic", captions: "tiktok" }

check("EDL: strict zod validation rejects code, unknown keys and out-of-range numbers", () => {
  assert.ok(parseMontageEdl(JSON.stringify(edl)))
  assert.ok(parseMontageEdl("Here is the plan:\n" + JSON.stringify(edl) + "\nDone"))
  assert.ok(parseMontageEdl(JSON.stringify(edl).replace(/}$/, ",}")), "trailing comma repaired")
  const bad = [
    { ...edl, scenes: [{ ...edl.scenes[0], exec: "rm -rf /" }] },
    { ...edl, scenes: [{ ...edl.scenes[0], duration: 999 }] },
    { ...edl, scenes: [{ ...edl.scenes[0], camera: "spin_eval" }] },
    { ...edl, scenes: [{ source: { kind: "shell", cmd: "ls" }, duration: 2 }] },
    { ...edl, scenes: [] },
    { ...edl, scenes: Array.from({ length: 25 }, () => edl.scenes[2]) },
    { ...edl, scenes: [{ ...edl.scenes[1], source: { kind: "generate", prompt: "x".repeat(500) } }] },
    { ...edl, ffmpeg: "-i /etc/passwd" },
  ]
  for (const value of bad) assert.equal(parseMontageEdl(JSON.stringify(value)), null, JSON.stringify(value).slice(0, 80))
  assert.equal(parseMontageEdl("not json"), null)
})

check("EDL repair: missing uploads, total length, hook in the first seconds, varied camera", () => {
  const brief = montageBrief("динамичный ролик, 10 секунд", [{ kind: "image" }])
  const plan = { scenes: [
    { source: { kind: "upload", index: 0 }, duration: 6, camera: "pan_left" },
    { source: { kind: "upload", index: 3 }, duration: 6 },
    { source: { kind: "upload", index: 0 }, duration: 6, camera: "pan_left" },
  ] }
  const { edl: fixed, fixes } = repairMontageEdl(plan, brief, [{ kind: "image" }])
  assert.equal(fixed.scenes.length, 2)
  assert.ok(fixed.scenes.reduce((s, x) => s + x.duration, 0) <= 11.6)
  assert.equal(fixed.scenes[0].camera, "zoom_in", "hook punch-in")
  assert.notEqual(fixed.scenes[1].camera, fixed.scenes[0].camera)
  assert.equal(fixed.scenes[0].transition, "cut")
  assert.ok(fixes.length >= 3)
  assert.throws(() => repairMontageEdl({ scenes: [{ source: { kind: "upload", index: 7 }, duration: 2 }] }, brief, []), /MONTAGE_EMPTY/)
})

check("local template: photos, videos (jump cuts, highlights) and topic videos without a planner", () => {
  const five = localMontageEdl(montageBrief("динамичный ролик под музыку, 9:16"), Array.from({ length: 5 }, () => ({ kind: "image" })))
  assert.equal(five.scenes.length, 5)
  assert.ok(five.scenes.every(s => s.duration >= 1.6 && s.duration <= 4.5))
  assert.equal(five.music, "energetic")
  const cut = localMontageEdl(montageBrief("вырежи паузы", [{ kind: "video" }]), [{ kind: "video", duration: 10, audio: true, silences: [[2, 3], [6, 7.5]] }])
  assert.equal(cut.scenes.length, 3, "three speech segments")
  const best = localMontageEdl(montageBrief("нарежь лучшие моменты", [{ kind: "video" }]), [{ kind: "video", duration: 30, energy: Array.from({ length: 30 }, (_, i) => i % 7), energyStep: 1 }])
  assert.equal(best.scenes.length, 3)
  const topic = localMontageEdl(montageBrief("сделай реалистичный ролик про чёрные дыры, 40 сек"), [])
  assert.ok(topic.scenes.length >= 8 && topic.scenes.every(s => s.source.kind !== "upload"))
  assert.ok(parseMontageEdl(JSON.stringify(topic)), "the template itself passes the schema")
})

check("edits: phrases, scene numbers and partial changes", () => {
  assert.deepEqual(montageEditKinds("сделай короче и поменяй музыку"), ["shorter", "music"])
  assert.deepEqual(montageEditKinds("убери субтитры"), ["captions-off"])
  assert.deepEqual(montageEditKinds("привет, как дела"), [])
  assert.equal(sceneNumber("третью сцену замени", 5), 2)
  assert.equal(sceneNumber("replace scene 4", 5), 3)
  assert.equal(sceneNumber("замени последнюю сцену", 5), 4)
  assert.equal(sceneNumber("замени сцену 9", 5), null)
  const settings = { aspect: "9:16", musicSeed: 3, watermark: null, voiceGender: null }
  const base = localMontageEdl(montageBrief("про океан, 30 сек, реалистично"), [])
  const shorter = applyMontageEdit("сделай короче и поменяй музыку", base, settings, [])
  assert.ok(shorter.edl.scenes.reduce((s, x) => s + x.duration, 0) < base.scenes.reduce((s, x) => s + x.duration, 0) * .8)
  assert.equal(shorter.settings.musicSeed, 4)
  assert.notEqual(shorter.edl.music, base.music)
  const third = applyMontageEdit("третью сцену замени", base, settings, [])
  assert.deepEqual(third.regenerate, [2])
  assert.notEqual(third.edl.scenes[2].source.prompt, base.scenes[2].source.prompt)
  assert.deepEqual(third.edl.scenes[0], base.scenes[0], "other scenes are untouched")
  const logo = applyMontageEdit("добавь мой логотип", base, settings, [{ kind: "image" }], 0)
  assert.equal(logo.settings.watermark.logoUpload, 0)
  assert.equal(applyMontageEdit("убери субтитры", base, settings, []).edl.captions, "none")
})

check("uploads: formats by file signature, not by name", () => {
  const bytes = (...head) => Uint8Array.from([...head, ...new Array(32).fill(0)])
  const ascii = s => [...s].map(c => c.charCodeAt(0))
  assert.equal(sniffMontageFile(bytes(0xff, 0xd8, 0xff, 0xe0))?.kind, "image")
  assert.equal(sniffMontageFile(bytes(0x89, ...ascii("PNG")))?.mime, "image/png")
  assert.equal(sniffMontageFile(bytes(...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP")))?.mime, "image/webp")
  assert.equal(sniffMontageFile(bytes(0, 0, 0, 24, ...ascii("ftypisom")))?.kind, "video")
  assert.equal(sniffMontageFile(bytes(0, 0, 0, 24, ...ascii("ftypqt  ")))?.ext, "mov")
  assert.equal(sniffMontageFile(bytes(0x1a, 0x45, 0xdf, 0xa3))?.mime, "video/webm")
  assert.equal(sniffMontageFile(bytes(0, 0, 0, 24, ...ascii("ftypheic"))), null, "HEIC is refused, not mis-rendered")
  assert.equal(sniffMontageFile(bytes(...ascii("MZ"))), null, "executables are refused")
  assert.equal(sniffMontageFile(bytes(...ascii("<html>"))), null)
  assert.equal(sniffMontageFile(new Uint8Array(4)), null)
})

// API limits through the real route with a switchable test identity.
process.env.MALIK_MONTAGE_PYTHON = ""
const api = await import("../app/api/montage/route.ts")
const endpoint = "http://localhost/api/montage"
const form = (files = [], request = "смонтируй", requestId = crypto.randomUUID()) => {
  const body = new FormData()
  body.set("request", request)
  body.set("requestId", requestId)
  for (const [name, bytes] of files) body.append("files", new Blob([bytes]), name)
  return body
}
globalThis.__malikTestUser = "guest"
globalThis.__malikTestAuthenticated = false
assert.equal((await api.POST(new Request(endpoint, { method: "POST", body: form() }))).status, 401)
globalThis.__malikTestUser = "montage-tester"
globalThis.__malikTestAuthenticated = true
assert.equal((await api.POST(new Request(endpoint, { method: "POST", body: "{}", headers: { "content-type": "application/json" } }))).status, 415)
assert.equal((await api.POST(new Request(endpoint, { method: "POST", body: form(), headers: { "sec-fetch-site": "cross-site" } }))).status, 403)
const huge = new Request(endpoint, { method: "POST", body: form(), headers: { "content-length": String(MONTAGE_LIMITS.totalBytes + 1_000_000) } })
assert.equal((await api.POST(huge)).status, 413)
assert.equal((await api.POST(new Request(endpoint, { method: "POST", body: form([], "") }))).status, 400)
assert.equal((await api.POST(new Request(endpoint, { method: "POST", body: form([], "x", "not-a-uuid") }))).status, 400)
const many = Array.from({ length: MONTAGE_LIMITS.files + 1 }, (_, i) => [`p${i}.jpg`, Uint8Array.from([0xff, 0xd8, 0xff, ...new Array(30).fill(1)])])
assert.equal((await api.POST(new Request(endpoint, { method: "POST", body: form(many) }))).status, 400)
assert.equal((await api.GET(new Request(endpoint + "?job=" + crypto.randomUUID()))).status, 404)
assert.equal((await api.DELETE(new Request(endpoint + "?job=" + crypto.randomUUID(), { method: "DELETE" }))).status, 404)
process.env.MALIK_MONTAGE_ENABLED = "0"
assert.equal((await api.POST(new Request(endpoint, { method: "POST", body: form() }))).status, 503)
delete process.env.MALIK_MONTAGE_ENABLED
passed++
console.log("PASS API: auth, CSRF, content type, size, file count, ids, ownership and kill switch")
console.log(`Malik Montage: ${passed} checks passed`)
