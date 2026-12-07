/**
 * Edits of a finished montage by plain phrases ("сделай короче", "поменяй
 * музыку", "убери субтитры", "третью сцену замени", "добавь мой логотип").
 * Pure: returns a new EDL plus project settings; the renderer then re-draws
 * only the scenes whose content hash changed.
 */
import type { MontageBrief, MontageMood } from "./montage-brief"
import { montageAspect, montageSeconds } from "./montage-brief"
import type { MontageEdl } from "./montage-edl"

export type MontageSettings = {
  aspect: MontageBrief["aspect"]
  musicSeed: number
  watermark: { text?: string; logoUpload?: number } | null
  voiceGender: "male" | "female" | "auto" | null
}
export type MontageEditKind = "shorter" | "longer" | "music" | "no-music" | "captions-off" | "captions-on" | "replace-scene"
  | "logo" | "watermark" | "no-watermark" | "voice" | "format" | "faster" | "title"
export type MontageEditResult = { edl: MontageEdl; settings: MontageSettings; changes: MontageEditKind[]; regenerate: number[] }

const ORDINALS: Record<string, number> = {
  перв: 1, втор: 2, трет: 3, четв: 4, пят: 5, шест: 6, седьм: 7, восьм: 8, девят: 9, десят: 10, последн: -1,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, last: -1,
  бірінші: 1, екінші: 2, үшінші: 3, төртінші: 4, бесінші: 5, соңғы: -1,
}

export function sceneNumber(text: string, count: number): number | null {
  const digit = /(?:сцен\p{L}*|кадр\p{L}*|scene|shot|көрініс)\s*(?:№\s*)?(\d{1,2})|(\d{1,2})\s*(?:-?(?:ю|ую|я|й|ая))?\s*(?:сцен\p{L}*|кадр\p{L}*|scene|shot)/iu.exec(text)
  if (digit) {
    const n = Number(digit[1] || digit[2])
    return n >= 1 && n <= count ? n - 1 : null
  }
  const word = /(перв|втор|трет|четв|пят|шест|седьм|восьм|девят|десят|последн|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|бірінші|екінші|үшінші|төртінші|бесінші|соңғы)\p{L}*\s+(?:сцен\p{L}*|кадр\p{L}*|scene|shot|көрініс\p{L}*)/iu.exec(text)
    || /(?:сцен\p{L}*|кадр\p{L}*|scene|shot)\s+(перв|втор|трет|четв|пят|шест|седьм|восьм|девят|десят|последн|first|second|third|fourth|fifth|last)\p{L}*/iu.exec(text)
  if (!word) return null
  const n = ORDINALS[word[1].toLowerCase()]
  const index = n === -1 ? count - 1 : n - 1
  return index >= 0 && index < count ? index : null
}

export const EDIT_PATTERNS: [MontageEditKind, RegExp][] = [
  ["shorter", /(?:короче|сократи|укороти|урежь|покороче|shorter|trim it|make it short|қысқарт)/iu],
  ["longer", /(?:длиннее|подлиннее|удлини|продли|longer|make it long|ұзарт)/iu],
  ["no-music", /(?:убери|выключи|без)\s+(?:фоновую\s+)?музык\p{L}*|(?:remove|no)\s+(?:the\s+)?music|музыканы\s+алып\s+таста/iu],
  ["music", /(?:(?:поменяй|смени|замени|другую|другой|новую|change|swap|another|different)\s+(?:\p{L}+\s+)?(?:музык\p{L}*|трек\p{L}*|саундтрек\p{L}*|music|track|soundtrack))|музыканы\s+ауыстыр/iu],
  ["captions-off", /(?:убери|выключи|удали|без)\s+(?:все\s+)?(?:субтитр\p{L}*|титр\p{L}*|подпис\p{L}*)|(?:remove|turn off|hide|no)\s+(?:the\s+)?(?:subtitles|captions)|субтитрді\s+алып/iu],
  ["captions-on", /(?:добавь|включи|верни)\s+(?:\p{L}+\s+)?(?:субтитр\p{L}*|титр\p{L}*)|(?:add|turn on)\s+(?:\p{L}+\s+)?(?:subtitles|captions)|субтитр\s+қос/iu],
  ["replace-scene", /(?:замени|переделай|поменяй|перерисуй|другую|redo|replace|change|swap)\s+[^.!?\n]{0,24}(?:сцен\p{L}*|кадр\p{L}*|scene|shot)|(?:сцен\p{L}*|кадр\p{L}*|scene|shot)\s+[^.!?\n]{0,16}(?:замени|переделай|replace|redo)|көріністі\s+ауыстыр/iu],
  ["no-watermark", /(?:убери|удали|без)\s+(?:водян\p{L}*\s+знак\p{L}*|логотип\p{L}*|watermark)|(?:remove|no)\s+(?:the\s+)?(?:watermark|logo)/iu],
  ["logo", /(?:добавь|поставь|вставь|наложи|add|put)\s+(?:мой\s+|наш\s+|my\s+|our\s+)?(?:логотип\p{L}*|лого\b|logo)/iu],
  ["watermark", /(?:добавь|поставь|сделай|add)\s+(?:\p{L}+\s+)?(?:водян\p{L}*\s+знак\p{L}*|watermark)/iu],
  ["voice", /(?:(?:сделай|поменяй|смени)\s+(?:\p{L}+\s+)?голос\p{L}*\s+(?:на\s+)?(?:мужск|женск)\p{L}*|(?:мужск|женск)\p{L}*\s+голос\p{L}*\s+вместо|(?:male|female)\s+voice\s+instead|change\s+the\s+voice)/iu],
  ["format", /(?:сделай|переведи|переделай)\s+(?:его\s+|её\s+|ее\s+)?(?:в\s+)?(?:вертикальн\p{L}*|горизонтальн\p{L}*|квадратн\p{L}*|9\s*:\s*16|16\s*:\s*9|1\s*:\s*1)|make\s+it\s+(?:vertical|horizontal|square)/iu],
  ["faster", /(?:динамичнее|быстрее\s+(?:монтаж|темп|нарезк)|энергичнее|faster\s+(?:cuts|pace)|more\s+dynamic)/iu],
  ["title", /(?:поменяй|замени|измени|change)\s+(?:\p{L}+\s+)?(?:заголов\p{L}*|название|title)\s+(?:на\s+|to\s+)?[«"“]/iu],
]

/** Which edits does this phrase ask for? Empty when it is not an edit. */
export function montageEditKinds(text: string): MontageEditKind[] {
  return EDIT_PATTERNS.filter(([, re]) => re.test(text)).map(([kind]) => kind)
}

const NEXT_MOOD: Record<string, MontageMood> = { energetic: "epic", epic: "tech", tech: "cinematic", cinematic: "calm", calm: "warm", warm: "energetic", none: "cinematic" }

export function applyMontageEdit(text: string, edl: MontageEdl, settings: MontageSettings, uploads: { kind: string }[], newUploadIndex?: number): MontageEditResult {
  const changes = montageEditKinds(text)
  let next: MontageEdl = { ...edl, scenes: edl.scenes.map(scene => ({ ...scene })) }
  const out: MontageSettings = { ...settings, watermark: settings.watermark ? { ...settings.watermark } : null }
  const regenerate: number[] = []
  const total = () => next.scenes.reduce((sum, scene) => sum + scene.duration, 0)
  for (const change of changes) {
    if (change === "shorter" || change === "longer" || change === "faster") {
      const target = montageSeconds(text) ?? total() * (change === "longer" ? 1.3 : .65)
      if (change !== "longer" && next.scenes.length > 3 && target < total() * .7) {
        // Drop the least important middle shots first; keep the hook and the ending.
        while (next.scenes.length > 3 && total() > target * 1.12) {
          const middle = next.scenes.slice(1, -1).map((scene, i) => ({ i: i + 1, score: scene.text?.title ? 2 : scene.line ? 1 : 0 })).sort((a, b) => a.score - b.score)
          next.scenes.splice(middle[0].i, 1)
        }
      }
      const k = Math.max(.35, Math.min(2.5, target / total()))
      next.scenes = next.scenes.map(scene => ({ ...scene, duration: Math.max(1, Math.min(14, scene.duration * k)) }))
      if (change === "faster") next.music = "energetic"
    } else if (change === "music") {
      const named = /(?:спокойн|calm)/iu.test(text) ? "calm" : /(?:эпич|epic)/iu.test(text) ? "epic" : /(?:динамич|энергич|energetic)/iu.test(text) ? "energetic" : /(?:тёпл|тепл|warm)/iu.test(text) ? "warm" : null
      next.music = (named || NEXT_MOOD[next.music || "cinematic"]) as MontageEdl["music"]
      out.musicSeed = settings.musicSeed + 1
    } else if (change === "no-music") {
      next.music = "none"
    } else if (change === "captions-off") {
      next.captions = "none"
    } else if (change === "captions-on") {
      next.captions = "tiktok"
    } else if (change === "replace-scene") {
      const index = sceneNumber(text, next.scenes.length)
      if (index === null) continue
      const scene = next.scenes[index]
      if (scene.source.kind === "generate") {
        next.scenes[index] = { ...scene, source: { kind: "generate", prompt: scene.source.prompt.replace(/\s*\(take \d+\)$/u, "") + ` (take ${Date.now() % 997})` } }
        regenerate.push(index)
      } else if (scene.source.kind === "upload") {
        const others = uploads.map((u, i) => i).filter(i => i !== (scene.source as { index: number }).index)
        const used = new Set(next.scenes.flatMap(s => s.source.kind === "upload" ? [s.source.index] : []))
        const pick = typeof newUploadIndex === "number" ? newUploadIndex : others.find(i => !used.has(i)) ?? others[0]
        if (pick !== undefined) next.scenes[index] = { ...scene, source: { kind: "upload", index: pick, fit: "smart" } }
      } else {
        next.scenes[index] = { ...scene, source: { kind: "title", background: scene.source.background === "space" ? "glow" : "space" } }
      }
      next.scenes[index] = { ...next.scenes[index], camera: next.scenes[index].camera === "zoom_in" ? "pan_left" : "zoom_in" }
    } else if (change === "logo") {
      if (typeof newUploadIndex === "number") out.watermark = { ...(out.watermark || {}), logoUpload: newUploadIndex, text: undefined }
    } else if (change === "watermark") {
      const quoted = /[«"“]([^»"”\n]{1,40})[»"”]/u.exec(text)
      out.watermark = { text: quoted?.[1] || out.watermark?.text || "Malik AI" }
    } else if (change === "no-watermark") {
      out.watermark = null
    } else if (change === "voice") {
      out.voiceGender = /(?:мужск|male\b)/iu.test(text) ? "male" : "female"
    } else if (change === "format") {
      out.aspect = montageAspect(text)
    } else if (change === "title") {
      const quoted = /[«"“]([^»"”\n]{1,60})[»"”]/u.exec(text)
      if (quoted) next.scenes[0] = { ...next.scenes[0], text: { ...(next.scenes[0].text || {}), title: quoted[1] } }
    }
  }
  next = { ...next, scenes: next.scenes }
  return { edl: next, settings: out, changes, regenerate }
}
