/**
 * Malik Montage edit decision list (EDL).
 *
 * The planner (an LLM or the local template) only ever produces this JSON: a
 * list of scenes made of allow-listed operations with bounded numbers. It is
 * validated with zod, repaired where a safe default exists, and then turned
 * into the renderer's job. No model output is ever executed.
 */
import { z } from "zod"
import type { MontageBrief, MontageMood } from "./montage-brief"

export const MOVES = ["zoom_in", "zoom_out", "pan_left", "pan_right", "pan_up", "pan_down", "parallax", "breathe", "static"] as const
export const TRANSITIONS = ["cut", "crossfade", "dip_black", "dip_white", "flash", "zoom_punch", "whip", "slide", "push", "light_leak", "match_cut"] as const
export const TEXT_STYLES = ["glow", "kinetic", "lower_third", "minimal", "badge"] as const
export const GRADES = ["teal_orange", "cold_space", "warm", "clean", "mono", "neon"] as const
export const MOODS = ["energetic", "cinematic", "calm", "epic", "tech", "warm", "none"] as const
export const SFX = ["whoosh", "impact", "riser"] as const
export const MONTAGE_MAX_SCENES = 24
export const MONTAGE_MAX_SECONDS = 90

const num = (min: number, max: number) => z.number().finite().min(min).max(max)
const text = (max: number) => z.string().trim().max(max)

const uploadSource = z.object({
  kind: z.literal("upload"),
  index: z.number().int().min(0).max(11),
  start: num(0, 3600).optional(),
  end: num(0, 3600).optional(),
  speed: num(.25, 4).optional(),
  reverse: z.boolean().optional(),
  ramp: z.boolean().optional(),
  freeze: z.object({ at: num(0, 3600), hold: num(.2, 3) }).strict().optional(),
  fit: z.enum(["smart", "cover", "blur_fill"]).optional(),
  keepAudio: z.boolean().optional(),
}).strict()
const generateSource = z.object({ kind: z.literal("generate"), prompt: text(420).min(3) }).strict()
const titleSource = z.object({ kind: z.literal("title"), background: z.enum(["glow", "space"]).optional() }).strict()

export const montageSceneSchema = z.object({
  source: z.discriminatedUnion("kind", [uploadSource, generateSource, titleSource]),
  duration: num(.8, 14),
  camera: z.enum(MOVES).optional(),
  strength: num(.02, .3).optional(),
  shake: z.boolean().optional(),
  text: z.object({
    title: text(60).optional(),
    subtitle: text(90).optional(),
    style: z.enum(TEXT_STYLES).optional(),
    position: z.enum(["top", "center", "bottom"]).optional(),
    counter: z.object({ from: num(-1e9, 1e9), to: num(-1e9, 1e9), suffix: text(8).optional() }).strict().optional(),
  }).strict().optional(),
  line: text(240).optional(),
  transition: z.enum(TRANSITIONS).optional(),
  transitionDuration: num(0, 1.2).optional(),
  sfx: z.array(z.enum(SFX)).max(3).optional(),
}).strict()

export const montageEdlSchema = z.object({
  title: text(80).optional(),
  style: text(240).optional(),
  scenes: z.array(montageSceneSchema).min(1).max(MONTAGE_MAX_SCENES),
  music: z.enum(MOODS).optional(),
  captions: z.enum(["tiktok", "minimal", "none"]).optional(),
  grade: z.enum(GRADES).optional(),
  particles: z.enum(["none", "dust", "sparks", "snow", "stars"]).optional(),
  letterbox: z.boolean().optional(),
  progress: z.boolean().optional(),
}).strict()

export type MontageScene = z.infer<typeof montageSceneSchema>
export type MontageEdl = z.infer<typeof montageEdlSchema>
export type MontageUpload = { kind: "image" | "video"; width?: number; height?: number; duration?: number; audio?: boolean;
  interestX?: number; energy?: number[]; energyStep?: number; silences?: [number, number][] }

function withoutTrailingCommas(json: string) {
  return json.replace(/"(?:[^"\\]|\\[\s\S])*"|,(?=\s*[}\]])/g, token => token === "," ? "" : token)
}

/** Parse planner text into a validated EDL, or null. */
export function parseMontageEdl(raw: string): MontageEdl | null {
  if (typeof raw !== "string" || raw.length > 60_000) return null
  const start = raw.indexOf("{")
  const end = raw.lastIndexOf("}")
  if (start < 0 || end < start) return null
  try {
    const parsed = montageEdlSchema.safeParse(JSON.parse(withoutTrailingCommas(raw.slice(start, end + 1))))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

const STYLE_LOOK: Record<MontageBrief["style"], { grade: (typeof GRADES)[number]; particles: "none" | "dust" | "sparks" | "snow" | "stars"; letterbox: boolean; transitions: (typeof TRANSITIONS)[number][]; text: (typeof TEXT_STYLES)[number]; accent: string }> = {
  tiktok: { grade: "teal_orange", particles: "dust", letterbox: false, transitions: ["whip", "zoom_punch", "flash", "slide", "crossfade", "push"], text: "kinetic", accent: "FFD400" },
  apple: { grade: "clean", particles: "none", letterbox: false, transitions: ["crossfade", "dip_white", "crossfade", "slide"], text: "glow", accent: "FFFFFF" },
  cinema: { grade: "teal_orange", particles: "dust", letterbox: true, transitions: ["crossfade", "dip_black", "light_leak", "crossfade"], text: "glow", accent: "FFB060" },
  space: { grade: "cold_space", particles: "stars", letterbox: false, transitions: ["crossfade", "dip_black", "zoom_punch", "light_leak"], text: "glow", accent: "9FC8FF" },
  warm: { grade: "warm", particles: "dust", letterbox: false, transitions: ["crossfade", "light_leak", "slide"], text: "lower_third", accent: "FFB060" },
  clean: { grade: "clean", particles: "none", letterbox: false, transitions: ["crossfade", "slide"], text: "minimal", accent: "FFFFFF" },
}
export const styleLook = (style: MontageBrief["style"]) => STYLE_LOOK[style] || STYLE_LOOK.tiktok

const PHOTO_MOVES: (typeof MOVES)[number][] = ["zoom_in", "pan_left", "zoom_out", "parallax", "pan_right", "zoom_in", "pan_up"]

/**
 * Repair an EDL against the material and brief: drop missing uploads, clamp the
 * total, add a hook in the first two seconds, keep Shorts cuts at 2-4 s and
 * vary consecutive camera moves. Returns the repaired EDL and the fixes made.
 */
export function repairMontageEdl(edl: MontageEdl, brief: MontageBrief, uploads: MontageUpload[]): { edl: MontageEdl; fixes: string[] } {
  const fixes: string[] = []
  const look = styleLook(brief.style)
  let scenes = edl.scenes.filter((scene, index) => {
    if (scene.source.kind !== "upload") return true
    const ok = scene.source.index < uploads.length
    if (!ok) fixes.push(`scene ${index + 1}: upload ${scene.source.index + 1} does not exist`)
    return ok
  }).map(scene => ({ ...scene }))
  if (!scenes.length) throw new Error("MONTAGE_EMPTY")
  // Video clip bounds follow the real file.
  scenes = scenes.map(scene => {
    if (scene.source.kind !== "upload") return scene
    const upload = uploads[scene.source.index]
    if (upload.kind !== "video") {
      const { start: _s, end: _e, speed: _sp, reverse: _r, ramp: _ra, freeze: _f, keepAudio: _k, ...rest } = scene.source
      return { ...scene, source: rest }
    }
    const length = upload.duration || scene.duration
    const start = Math.min(Math.max(0, scene.source.start ?? 0), Math.max(0, length - .5))
    const end = Math.min(length, Math.max(start + .5, scene.source.end ?? Math.min(length, start + scene.duration * (scene.source.speed || 1))))
    const speed = scene.source.speed || 1
    const duration = scene.source.ramp ? scene.duration : Math.min(scene.duration, (end - start) / speed + (scene.source.freeze?.hold || 0))
    return { ...scene, duration: Math.max(.8, duration), source: { ...scene.source, start, end } }
  })
  const cap = Math.min(MONTAGE_MAX_SECONDS, brief.seconds ? brief.seconds * 1.15 : MONTAGE_MAX_SECONDS)
  let total = scenes.reduce((sum, scene) => sum + scene.duration, 0)
  if (total > cap) {
    const k = cap / total
    scenes = scenes.map(scene => ({ ...scene, duration: Math.max(.8, scene.duration * k) }))
    fixes.push(`total ${total.toFixed(1)}s scaled to ${cap.toFixed(0)}s`)
    total = cap
  }
  scenes = scenes.map((scene, index) => {
    const prev = scenes[index - 1]
    let camera = scene.camera || PHOTO_MOVES[index % PHOTO_MOVES.length]
    if (prev && (prev.camera || PHOTO_MOVES[(index - 1) % PHOTO_MOVES.length]) === camera && camera !== "static") {
      camera = PHOTO_MOVES[(PHOTO_MOVES.indexOf(camera) + 1) % PHOTO_MOVES.length]
      fixes.push(`scene ${index + 1}: varied the camera move`)
    }
    const transition = index === 0 ? "cut" : scene.transition || look.transitions[(index - 1) % look.transitions.length]
    return { ...scene, camera, transition }
  })
  // Hook: something must happen in the first 1-2 seconds.
  const first = scenes[0]
  if (!first.text?.title && !first.shake && first.camera !== "zoom_in" && first.camera !== "parallax") {
    scenes[0] = { ...first, camera: "zoom_in", strength: Math.max(first.strength || .14, .16) }
    fixes.push("scene 1: added a punch-in hook")
  }
  if (brief.aspect === "9:16" && brief.style === "tiktok") {
    scenes = scenes.map(scene => scene.line || scene.source.kind === "upload" && uploads[scene.source.index]?.kind === "video"
      ? scene : { ...scene, duration: Math.max(2, Math.min(4, scene.duration)) })
  }
  return { edl: { ...edl, scenes }, fixes }
}

function bestWindows(upload: MontageUpload, count: number, span: number): [number, number][] {
  const duration = upload.duration || span
  const energy = upload.energy || []
  const step = upload.energyStep || 1
  if (!energy.length || duration <= span * 1.2) return [[0, Math.min(duration, span)]]
  const scored = energy.map((e, i) => ({ at: i * step, e })).sort((a, b) => b.e - a.e)
  const picks: [number, number][] = []
  for (const { at } of scored) {
    const start = Math.max(0, Math.min(duration - span, at - span / 2))
    if (picks.every(([s]) => Math.abs(s - start) >= span)) picks.push([start, start + span])
    if (picks.length >= count) break
  }
  return picks.sort((a, b) => a[0] - b[0])
}

function speechSegments(upload: MontageUpload): [number, number][] {
  const duration = upload.duration || 0
  const silences = (upload.silences || []).filter(([s, e]) => e - s >= .45)
  const out: [number, number][] = []
  let cursor = 0
  for (const [s, e] of silences) {
    if (s - cursor >= .6) out.push([cursor, s + .08])
    cursor = Math.max(cursor, e - .08)
  }
  if (duration - cursor >= .6) out.push([cursor, duration])
  return out.length ? out : [[0, duration]]
}

/** Local template montage: used when no planner answered, and as the base for uploads. */
export function localMontageEdl(brief: MontageBrief, uploads: MontageUpload[], lines: string[] = []): MontageEdl {
  const look = styleLook(brief.style)
  const scenes: MontageScene[] = []
  // Own material: only a title the user actually asked for. Topic videos: the topic itself.
  const title = brief.title || (!uploads.length && brief.topic && brief.topic.length >= 3 && brief.topic.length <= 60 ? capitalise(brief.topic) : "")
  if (uploads.length) {
    const photos = uploads.filter(u => u.kind === "image").length
    const target = brief.seconds || Math.min(60, photos * 2.8 + uploads.filter(u => u.kind === "video").reduce((s, u) => s + Math.min(12, u.duration || 6), 0))
    const photoSeconds = photos ? Math.max(1.6, Math.min(4.5, (target - uploads.filter(u => u.kind === "video").reduce((s, u) => s + Math.min(12, u.duration || 6), 0)) / photos)) : 0
    uploads.forEach((upload, index) => {
      if (upload.kind === "image") {
        scenes.push({ source: { kind: "upload", index, fit: "smart" }, duration: photoSeconds || 2.8,
          camera: brief.operations.includes("animate") ? (index % 2 ? "parallax" : "zoom_in") : undefined,
          strength: brief.style === "apple" ? .08 : .14, sfx: index ? ["whoosh"] : ["impact"] })
        return
      }
      const reframe = brief.operations.includes("reframe")
      const fit = reframe && /blur|размыт/iu.test(brief.topic) ? "blur_fill" : "smart"
      let windows: [number, number][]
      if (brief.operations.includes("jumpcut") && upload.audio) windows = speechSegments(upload)
      else if (brief.operations.includes("highlights")) windows = bestWindows(upload, 3, 2.6)
      else windows = [[0, Math.min(upload.duration || 8, brief.seconds && uploads.length === 1 ? brief.seconds : 12)]]
      windows.forEach(([start, end], k) => {
        const source: MontageScene["source"] = { kind: "upload", index, start, end, fit, keepAudio: brief.music === "none" || Boolean(upload.audio) }
        if (brief.operations.includes("slowmo") && k === 0) Object.assign(source, { ramp: true })
        if (brief.operations.includes("reverse") && k === windows.length - 1) Object.assign(source, { reverse: true, keepAudio: false })
        if (brief.operations.includes("freeze") && k === 0) Object.assign(source, { freeze: { at: start + Math.min(1.2, (end - start) / 2), hold: .8 } })
        scenes.push({ source, duration: Math.max(.8, end - start), camera: "static",
          transition: brief.operations.includes("jumpcut") && k > 0 ? "cut" : undefined, sfx: k || index ? ["whoosh"] : [] })
      })
    })
    if (title) scenes[0] = { ...scenes[0], text: { title, style: look.text, position: "top" }, shake: true }
  } else {
    const seconds = brief.seconds || 30
    const count = Math.max(3, Math.min(14, Math.round(seconds / (brief.style === "tiktok" ? 3 : 4))))
    const each = seconds / count
    const subject = brief.topic || "Malik AI"
    const beats = ["hook", "context", "detail", "scale", "turn", "detail", "wonder", "detail", "reveal", "outro"]
    for (let i = 0; i < count; i++) {
      const role = i === 0 ? "hook" : i === count - 1 ? "outro" : beats[i % beats.length]
      const prompt = role === "outro" ? `${subject}, wide establishing shot, dramatic light` : `${subject}, ${shotIdea(role, i)}`
      scenes.push({ source: i === count - 1 && brief.style === "apple" ? { kind: "title", background: "glow" } : { kind: "generate", prompt }, duration: each,
        line: lines[i], sfx: i === 0 ? ["impact"] : i === count - 1 ? ["riser"] : ["whoosh"],
        text: i === 0 && title ? { title, style: look.text, position: "top" } : i === count - 1 ? { title: title || "Malik AI", subtitle: "Malik AI", style: "glow", position: "center" } : undefined })
    }
  }
  return {
    title: title || undefined,
    scenes,
    music: brief.music,
    captions: brief.captions,
    grade: look.grade,
    particles: look.particles,
    letterbox: look.letterbox,
    progress: brief.style === "tiktok" && brief.aspect === "9:16",
    style: brief.realism ? "photorealistic, natural cinematic light, true-to-life colours, consistent look across shots" : undefined,
  }
}

function shotIdea(role: string, index: number) {
  const ideas: Record<string, string> = {
    hook: "striking close-up, dramatic contrast, cinematic composition",
    context: "wide establishing shot, sense of scale",
    detail: index % 2 ? "macro detail, shallow depth of field" : "medium shot showing the key detail",
    scale: "comparison of scale, epic wide angle",
    turn: "unexpected angle, dramatic lighting",
    wonder: "awe-inspiring vista, volumetric light",
    reveal: "the big reveal, hero shot",
  }
  return ideas[role] || ideas.detail
}

function capitalise(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

/** Mood fallback for the renderer. */
export function moodOf(edl: MontageEdl, brief: MontageBrief): MontageMood | null {
  const mood = edl.music || brief.music
  return mood === "none" ? null : mood
}
