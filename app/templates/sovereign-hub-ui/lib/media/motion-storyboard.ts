import { z } from "zod"
import { providersForTask } from "@/lib/ai/providers"
import { applyFreeModeRequest } from "@/lib/ai/free-mode"
import { checkUsageLimit, recordChatUsage } from "@/lib/limits/rate-limit"
import type { AIPlan, AIRequest, AIResponse } from "@/lib/ai/types"
import { isBareApolloLandingTitle, motionBrief, motionStoryMinimum, type MotionBrief } from "./motion-brief"

const fraction = z.number().finite().min(0).max(1)
const color = z.string().transform(value => value.replace(/^#/, "")).pipe(z.string().regex(/^[0-9A-Fa-f]{6}$/))
const angle = z.number().finite().min(-720).max(720)
const drawableTypes = ["circle", "ellipse", "rect", "ring", "line", "glow", "text", "polygon", "particles", "orb", "wave", "grid", "starfield", "ribbon", "spiral", "wireframe", "flare", "orbits", "bars", "arrow", "path", "dial", "shadow", "lunar_lander", "lunar_astronaut"] as const
const environments = ["alpine", "clouds", "earth", "lunar", "solar", "galaxy", "ocean", "city", "studio"] as const
const lights = ["dawn", "day", "dusk", "night", "studio"] as const
const framings = ["wide", "close", "macro"] as const
const materials = ["steel", "ceramic", "glass", "stone", "wood", "fabric"] as const
const transitions = ["fade", "cut", "wipe", "flash"] as const
const cutSounds = ["lead-in", "impact", "breath"] as const
const interpolation = ["linear", "smooth", "spline"] as const
const keyframes = z.array(z.object({ at: fraction, x: fraction, y: fraction }).strict()).min(2).max(8)
  .refine(keys => keys[0].at === 0 && keys.at(-1)?.at === 1 && keys.every((key, index) => index === 0 || key.at > keys[index - 1].at))
const object = z.object({
  type: z.enum(drawableTypes),
  x: fraction, y: fraction, w: fraction, h: fraction, color,
  toX: fraction.optional(), toY: fraction.optional(),
  opacity: fraction.optional(), endOpacity: fraction.optional(),
  endScale: z.number().finite().min(0.1).max(2).optional(),
  rotation: angle.optional(), spin: angle.optional(),
  orbit: z.number().finite().min(0).max(0.4).optional(),
  count: z.number().int().min(3).max(64).optional(),
  points: z.array(z.tuple([fraction, fraction])).min(2).max(24).optional(),
  keyframes: keyframes.optional(),
  interpolation: z.enum(interpolation).optional(),
  material: z.enum(materials).optional(),
  text: z.string().max(80).optional(),
}).strict().refine(shape => shape.w > 0 && shape.h > 0 && (
  shape.type === "text" ? Boolean(shape.text?.trim()) : shape.type === "polygon" ? (shape.points?.length ?? 0) >= 3 : shape.type !== "path" || Boolean(shape.points)
))
const schema = z.object({
  scenes: z.array(z.object({
    caption: z.string().trim().min(1).max(100),
    headline: z.string().trim().min(1).max(54).optional(),
    narration: z.string().trim().min(1).max(200).optional(),
    background: color,
    weight: z.number().finite().min(1).max(8).optional(),
    world: z.object({
      environment: z.enum(environments), light: z.enum(lights), framing: z.enum(framings), seed: z.number().int().min(0).max(100000),
    }).strict().optional(),
    camera: z.object({ x: fraction, y: fraction, zoom: z.number().finite().min(1).max(1.5), keyframes: keyframes.optional(), interpolation: z.enum(interpolation).optional() }).strict().optional(),
    transition: z.enum(transitions).optional(),
    cutSound: z.enum(cutSounds).optional(),
    objects: z.array(object).max(18),
  }).strict().refine(scene => {
    if (scene.objects.some(shape => shape.type === "lunar_lander" || shape.type === "lunar_astronaut")
      && scene.world?.environment !== "lunar") return false
    if (!scene.world) return scene.objects.length >= 2
    if (scene.world.environment !== "studio") return true
    return scene.objects.some(obj => obj.w * obj.h >= .018 && (obj.opacity ?? 1) >= .22
      && (obj.type === "dial" || (obj.material && ["rect", "polygon", "ellipse", "circle"].includes(obj.type))))
  })).min(1).max(8),
  audio: z.enum(["ambient", "pulse", "bright", "cinematic", "silent"]).optional(),
}).strict()

function withoutTrailingCommas(json: string) {
  return json.replace(/"(?:[^"\\]|\\[\s\S])*"|,(?=\s*[}\]])/g, token => token === "," ? "" : token)
}

// A deliberately small constrained wire format for the GPT-OSS planner.
const wireNumber = { type: "number" }
const wireString = { type: "string" }
const nullable = (field: Record<string, unknown>) => ({ anyOf: [field, { type: "null" }] })
const nullableNumber = nullable(wireNumber)
const nullableString = nullable(wireString)
const wireObject = (properties: Record<string, unknown>) => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false,
})
const wirePath = {
  keyframes: nullable({ type: "array", items: wireObject({ at: wireNumber, x: wireNumber, y: wireNumber }) }),
  interpolation: nullable({ type: "string", enum: interpolation }),
}
const motionWireSchema = wireObject({
  audio: { type: "string", enum: ["ambient", "pulse", "bright", "cinematic", "silent"] },
  scenes: { type: "array", items: wireObject({
    caption: wireString, background: wireString, headline: nullableString, weight: nullableNumber, narration: nullableString,
    world: nullable(wireObject({
      environment: { type: "string", enum: environments }, light: { type: "string", enum: lights },
      framing: { type: "string", enum: framings }, seed: { type: "integer" },
    })),
    camera: nullable(wireObject({ x: wireNumber, y: wireNumber, zoom: wireNumber, ...wirePath })),
    transition: nullable({ type: "string", enum: transitions }),
    cutSound: nullable({ type: "string", enum: cutSounds }),
    objects: { type: "array", items: wireObject({
      type: { type: "string", enum: drawableTypes },
      x: wireNumber, y: wireNumber, w: wireNumber, h: wireNumber, color: wireString,
      toX: nullableNumber, toY: nullableNumber, endScale: nullableNumber,
      spin: nullableNumber, text: nullableString, rotation: nullableNumber, opacity: nullableNumber,
      endOpacity: nullableNumber, orbit: nullableNumber, count: nullable({ type: "integer" }),
      material: nullable({ type: "string", enum: materials }),
      points: nullable({ type: "array", items: { type: "array", items: wireNumber } }),
      ...wirePath,
    }) },
  }) },
})
const nullableWireKeys = new Set(["toX", "toY", "endScale", "spin", "text", "rotation", "opacity", "endOpacity", "orbit", "count", "points", "keyframes", "interpolation", "material"])
const nullableSceneKeys = new Set(["headline", "weight", "camera", "transition", "cutSound", "narration", "world"])
const stripWireNulls = (input: object, keys: Set<string>) =>
  Object.fromEntries(Object.entries(input).filter(([key, value]) => value !== null || !keys.has(key)))
function normalizeWire(document: unknown) {
  if (!document || typeof document !== "object") return document
  const root = document as { scenes?: unknown[] }
  if (!Array.isArray(root.scenes)) return document
  return { ...root, scenes: root.scenes.map(scene => {
    if (!scene || typeof scene !== "object") return scene
    const s = scene as { objects?: unknown[]; camera?: unknown }
    if (!Array.isArray(s.objects)) return scene
    const camera = s.camera && typeof s.camera === "object" && !Array.isArray(s.camera) ? stripWireNulls(s.camera, nullableWireKeys) : undefined
    return { ...stripWireNulls(s, nullableSceneKeys), ...(camera ? { camera } : {}), objects: s.objects.map(shape => {
      if (!shape || typeof shape !== "object" || Array.isArray(shape)) return shape
      return stripWireNulls(shape, nullableWireKeys)
    }) }
  }) }
}
type MotionProgram = { audio?: z.infer<typeof schema>["audio"]; scenes: (z.infer<typeof schema>["scenes"][number] & { kind: "storyboard" })[] }
type ParseResult = { program: MotionProgram; reason?: never } | { program: null; reason: string }
function validateProgram(document: unknown): ParseResult {
  const parsed = schema.safeParse(normalizeWire(document))
  if (!parsed.success) return { program: null, reason: "schema:" + parsed.error.issues.slice(0, 6).map(issue => issue.path.join(".") + ":" + issue.code).join(",") }
  return { program: { audio: parsed.data.audio, scenes: parsed.data.scenes.map(scene => ({ ...scene, kind: "storyboard" })) } }
}
function inspectProgram(raw: string): ParseResult {
  if (!raw.trim()) return { program: null, reason: "empty" }
  if (raw.length > 36000) return { program: null, reason: "oversize" }
  const start = raw.indexOf("{"), end = raw.lastIndexOf("}")
  if (start < 0 || end < start) return { program: null, reason: "missing-json" }
  try { return validateProgram(JSON.parse(withoutTrailingCommas(raw.slice(start, end + 1)))) }
  catch { return { program: null, reason: "syntax-or-truncated" } }
}
function parseProgram(raw: string) { return inspectProgram(raw).program }

const watchSubject = /(?:наручн\p{L}*\s+час\p{L}*|механическ\p{L}*\s+(?:наручн\p{L}*\s+)?час\p{L}*|титанов\p{L}*\s+час\p{L}*|циферблат\p{L}*|\b(?:wristwatch|watch dial|mechanical watch|titanium watch)\b|қол\s*сағат)/iu
const headphoneSubject = /(?:наушник\p{L}*|\bheadphones?\b|құлаққап)/iu

export function isDetailedProductRequest(prompt: string) {
  return (watchSubject.test(prompt) || headphoneSubject.test(prompt)) &&
    !/(?:прост\p{L}*\s+схем|векторн\p{L}*|\b(?:simple diagram|vector illustration|flat vector)\b)/iu.test(prompt)
}

// A bounded, semantic composition from existing renderer capabilities. Never
// substitute generic advertising or a diagram for an unsupported realistic subject.
export function composeDetailedMotion(prompt: string, brief: MotionBrief = motionBrief(prompt)): MotionProgram | null {
  if ((!brief.realism && !isDetailedProductRequest(prompt)) || brief.narration) return null
  const seed = Array.from(prompt).reduce((n, ch) => (n * 31 + ch.codePointAt(0)!) % 100001, 17)
  type Shape = z.infer<typeof object>
  type World = NonNullable<z.infer<typeof schema>["scenes"][number]["world"]>
  const shape = (type: Shape["type"], x: number, y: number, w: number, h: number, color: string, extra: Partial<Shape> = {}): Shape => ({ type, x, y, w, h, color, ...extra })
  const landscape = brief.aspect === "16:9" || brief.aspect === "21:9"
  const aspectRatio = ({ "16:9": 16/9, "21:9": 21/9, "9:16": 9/16, "4:3": 4/3, "1:1": 1 })[brief.aspect]
  const squareW = (h: number) => h / aspectRatio
  const world = (environment: World["environment"], light: World["light"], framing: World["framing"]): World => ({ environment, light, framing, seed })
  const shot = (caption: string, environment: World["environment"], light: World["light"], framing: World["framing"], objects: Shape[], x: number, y: number, zoom: number) => ({
    caption, background: "17212D", world: world(environment, light, framing), objects,
    camera: { x, y, zoom }, transition: "cut" as const,
  })
  const lang = /[әғқңөұүһі]/iu.test(prompt) ? "kk" : /\p{Script=Cyrillic}/u.test(prompt) ? "ru" : "en"
  const labels = (en: string[], ru: string[], kk: string[]) => lang === "ru" ? ru : lang === "kk" ? kk : en
  let scenes: ReturnType<typeof shot>[]
  if (watchSubject.test(prompt) && !headphoneSubject.test(prompt)) {
    const tint = /титан|titanium/iu.test(prompt) ? "92999F" : "B3BCC4"
    const text = labels(["Mechanical watch", "Dial and moving hands", "Case and glass"], ["Механические часы", "Циферблат и стрелки", "Корпус и стекло"], ["Механикалық сағат", "Циферблат пен тілдер", "Корпус пен шыны"])
    const face = (x: number, y: number, h: number) => shape("dial", x, y, squareW(h), h, tint)
    const strap = (x: number, y: number, w: number, h: number) => shape("rect", x, y, w, h, "353D47", { material: "fabric" })
    scenes = [
      shot(text[0], "studio", "studio", "wide", [
        shape("shadow", .5, .77, squareW(.68), .22, "04070B", { opacity: .72 }),
        strap(.50,.29,squareW(.25),.35),strap(.50,.72,squareW(.25),.38),
        face(.50,.50,.49),shape("rect", .5+squareW(.265), .5, squareW(.045), .10, tint, { material:"steel" }),
        shape("ellipse", .48,.40,squareW(.35),.07,"D9ECFF",{ material:"glass",opacity:.16,toX:.54,toY:.46 })
      ], .52,.48,1.22),
      shot(text[1], "studio", "studio", "macro", [
        face(.50,.51,landscape ? .83 : .49),
        shape("ellipse", .46,.32,squareW(.42),.09,"D2E9FF",{material:"glass",opacity:.14,toX:.56,toY:.39})
      ], .54,.52,1.23),
      shot(text[2], "studio", "studio", "close", [
        shape("shadow",.5,.72,.77,.15,"04070B",{opacity:.75}),
        shape("rect",.26,.57,.28,.14,"39434E",{material:"fabric"}),
        shape("rect",.74,.57,.28,.14,"39434E",{material:"fabric"}),
        shape("rect",.50,.56,.48,.23,tint,{material:"steel"}),
        shape("ellipse",.50,.45,.49,.17,"8C9CA9",{material:"steel"}),
        shape("ellipse",.50,.42,.45,.13,"2B465B",{material:"glass"}),
        shape("rect",.73,.55,.08,.11,tint,{material:"steel"}),
        shape("ellipse",.38,.43,.18,.035,"EDF6FF",{material:"glass",opacity:.36,toX:.64})
      ], .48,.55,1.20),
    ]
  } else if (headphoneSubject.test(prompt) && !watchSubject.test(prompt)) {
    const ceramic = /(?:керами[кч]\p{L}*|\bceramic\b|керамикал\p{L}*)/iu.test(prompt)
    const mat = ceramic ? "ceramic" as const : "steel" as const
    const tint = ceramic ? "E0E0DB" : "798795"
    const title = labels(["Headphones","Ear cup detail","Material and form"],["Наушники","Детали чашки","Материал и форма"],["Құлаққап","Бөлшектері","Материалы мен пішіні"])
    const cup = (x:number,y:number,w:number,h:number) => [shape("ellipse",x,y,w,h,tint,{material:mat}),shape("ellipse",x,y,w*.74,h*.76,"242932",{material:"fabric"})]
    const band = shape("path",.5,.39,.45,.44,tint,{points:[[0,1],[.08,.35],[.27,.08],[.5,0],[.73,.08],[.92,.35],[1,1]]})
    scenes=[
      shot(title[0],"studio","studio","wide",[shape("shadow",.5,.8,.62,.12,"05080B"),band,...cup(.29,.58,.20,.35),...cup(.71,.58,.20,.35)],.51,.52,1.16),
      shot(title[1],"studio","studio","macro",[...cup(.50,.50,.57,.66),shape("ellipse",.40,.33,.22,.06,"FFFFFF",{material:"glass",opacity:.15,toX:.55})],.53,.50,1.26),
      shot(title[2],"studio","studio","close",[shape("shadow",.5,.78,.65,.12,"05080B"),shape("rect",.50,.48,.55,.13,tint,{material:mat}),...cup(.28,.52,.22,.49),...cup(.72,.52,.22,.49)],.47,.55,1.15)
    ]
  } else {
    const matches: [World["environment"],RegExp][] = [
      ["ocean", /океан|морск\p{L}*\s+волны|\bocean\b|\bcoastal\b|\bsea\b|мұхит/iu],
      ["city", /город\p{L}*|мегаполис|\bcity\b|\bcityscape\b|қала/iu],
      ["alpine", /горн\p{L}*\s+(?:пейзаж|ландшафт)|\bmountain landscape\b|таулы\s+пейзаж/iu],
      ["clouds", /над\s+облаками|\babove the clouds\b|бұлттар/iu],
      ["earth", /земл\p{L}*\s+с\s+орбит|\bearth from orbit\b|жер\s+орбит/iu],
      ["lunar", /лун\p{L}*\s+поверхност|поверхност\p{L}*\s+лун|\blunar surface\b|\bmoon surface\b/iu],
      ["solar", /солнечн\p{L}*\s+систем|\bsolar system\b|күн\s+жүйес/iu],
      ["galaxy", /спиральн\p{L}*\s+галактик|\bspiral galaxy\b|спиральды\s+галактика/iu],
    ]
    const selected = matches.filter(([,pattern])=>pattern.test(prompt))
    // An unsupported specific subject must not be replaced by a background.
    if (selected.length !== 1 || /(?:TON\s*618|ч[её]рн\p{L}*\s+дыр|black hole|истори|history|человек|person|people|car|автомоб|самол[её]т|airplane|животн|animal)/iu.test(prompt)) return null
    const environment = selected[0][0]
    const light: World["light"] = /закат|sunset|dusk|кеш/iu.test(prompt) ? "dusk" : /рассвет|sunrise|dawn/iu.test(prompt) ? "dawn" : /ноч|night/iu.test(prompt) || ["earth","lunar","solar","galaxy"].includes(environment) ? "night" : "day"
    const name = labels(["Wide view","Closer view","Detail"],["Общий план","Приближение","Детали"],["Жалпы көрініс","Жақын көрініс","Бөлшектер"])
    scenes = [shot(name[0],environment,light,"wide",[],.49,.5,1.1),shot(name[1],environment,light,"close",[],.55,.49,1.2),shot(name[2],environment,light,"macro",[],.45,.52,1.22)]
  }
  const program = validateProgram({ scenes, audio: brief.music ? "ambient" : "silent" }).program
  return program
}

export function parseMotionStoryboard(raw: string) {
  return parseProgram(raw)?.scenes ?? null
}

const SYSTEM = `You direct original vertical 2D / projected 3D motion graphics for Malik Motion.
Return ONE JSON object, { "scenes": [...], "audio": "ambient" | "pulse" | "bright" | "cinematic" | "silent" }.
Use the requested number of visually distinct shots; otherwise 3 to 6 for a 15-30s video. Use a wide shot, a detail, then a different angle or a diagram when appropriate. An identical picture with different text fails visual QA. At least half the total playback time must have visible motion in the artwork itself, excluding text and transitions. Plan a visible action and a second layer of motion (camera, foreground or background) in each substantial shot, rather than relying on the transition to create movement. Do not use text-only animations. Draw the actual subjects with motion, using the user's language for brief readable text. Preserve the requested canvas aspect. For a Shorts/Reels/social explainer, build a visual story: hook, show the subject, reveal a cause/contrast, finish with a payoff. Use a short optional headline (max 54 chars) in the opening scene for the top of the frame; each scene caption is a different brief bottom beat. Keep objects and labels away from the headline and bottom safe zone; do not duplicate the caption in a text object. Change staging, not just text or color. Draw the subject with recognizable geometry and use foreground/background overlap when it clarifies the story. Use a vector arrow or path for comparisons, never as a substitute for the actual subject. Do not add watermarks or imitate a reference creator's identity. Keep important text short and in the safe area, with high contrast. Keep key graphics away from the outer 8% of the image. Vary pacing around the action: get to the hook quickly, linger on the decisive beat, and stop on the payoff. Cut on an action when continuing it from another angle: keep the object in a compatible screen position and moving in the same screen direction. Use fade for connected ideas; use a hard cut for a new viewpoint. On a scored video, optionally set cutSound on the OUTGOING shot for an important boundary: "lead-in" anticipates a reveal, "impact" punctuates a clear on-screen event, and "breath" drops the music briefly so the decisive moment can land without drowning out narration. Use at most one or two intentional accents, never on the last shot and never if the user wants silence. Omit cutSound on routine cuts.
A scene has caption (1-100 chars), background (six hex digits), objects ordered back to front, optional weight (1-8 proportional duration), optional transition ("fade", "cut", "wipe", "flash"), and optional camera: {x,y,zoom} with normalized target and zoom 1-1.5.
Each object has type (circle,ellipse,rect,ring,line,glow,text,polygon,particles,orb,wave,grid,starfield,ribbon,spiral,wireframe,flare,orbits,bars,arrow,path,dial,shadow,lunar_lander,lunar_astronaut), normalized x,y center and positive w,h, and color (six hex digits).
Optional keys: toX,toY for movement; opacity,endOpacity (0-1); endScale (0.1-2); rotation and spin in degrees; orbit (0 to 0.4); count (3-64 for particles); points (2-24 normalized [x,y] pairs for an open path, at least 3 for a polygon; required for those types); text (required for text, max 80 chars: y is baseline, w is max width and h controls font).
orb produces a shaded sphere with a rim light. wave is an animated sine trace. particles provide moving depth. Use wireframe for a rotating perspective cube, spiral for rotating particle arms, starfield for a dolly effect, ribbon for flowing light, flare for lens light, grid for a technical overlay, orbits for a moving orbital diagram, and bars for animated columns. Use shifts in framing, light and colors to establish progression.
arrow points right and follows rotation; it can point to whichever detail the scene actually draws. Example minimal shot: {"caption":"Orbit","background":"080E1B","objects":[{"type":"orb","x":0.5,"y":0.4,"w":0.25,"h":0.14,"color":"FF9933","toX":0.58},{"type":"text","x":0.5,"y":0.8,"w":0.8,"h":0.04,"color":"FFFFFF","text":"Orbit"}]}.
Do not add keys outside the schema. Output JSON only.`

const PROVIDERS = ["cerebras", "groq", "gemini", "mistral", "aihubmix", "modelscope", "openrouter"]
const MODELS: Record<string, string> = {
  cerebras: "gpt-oss-120b",
  groq: "openai/gpt-oss-20b",
  gemini: "gemini-flash-latest",
  mistral: "mistral-small-latest",
  aihubmix: "coding-glm-5.3-free",
  openrouter: "openrouter/free",
}
const cooldowns = new Map<string, number>()

function narrationCoverageIssue(scenes: MotionProgram["scenes"], duration: number) {
  const first = scenes.findIndex(scene => Boolean(scene.narration))
  if (first < 0) return "brief:scenes.narration missing; write a spoken line for each main shot"
  const last = scenes.findLastIndex(scene => Boolean(scene.narration))
  const weights = scenes.map(scene => scene.weight ?? 1)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  // Same weighted timeline used by render.py. A brief intro or outro can
  // breathe; a silent middle or most of the story left unvoiced cannot.
  const silent = weights.reduce((sum, weight, index) => sum + (scenes[index].narration ? 0 : weight), 0)
  const tooLong = weights.some((weight, index) => !scenes[index].narration && weight * duration / total > 2.5)
  if (3 * silent > total || tooLong || scenes.slice(first, last + 1).some(scene => !scene.narration)) {
    return "brief:scenes.narration coverage; voice every main shot. Only a short opening or closing may omit speech"
  }
  return ""
}

async function planMotion(prompt: string, duration: number, userId: string, plan: AIPlan, signal: AbortSignal, repair?: string, brief: MotionBrief = motionBrief(prompt), requestId?: string) {
  signal.throwIfAborted()
  const rate = await checkUsageLimit({ userId, plan, task: "chat", allowLocalChatLimit: true })
  if (!rate.ok) {
    console.warn("[Malik Motion] planner quota", rate.code)
    return null
  }
  const minimumStoryShots = motionStoryMinimum(prompt, duration)
  const needsApolloSubject = minimumStoryShots > 0 && isBareApolloLandingTitle(prompt)
  const director = [
    SYSTEM,
    "Frame the artwork for a " + brief.aspect + " canvas; compose normalized positions for that aspect.",
    minimumStoryShots ? `A short story title is a complete creative brief. Make at least ${minimumStoryShots} distinct story shots within the requested duration. Infer a visual premise without inventing real-world facts about an unknown name; if unspecified, stage an illustrative fictional scene or a silhouette, not a biography. Show subject/setting, a visible event or choice, and a consequence or reveal. The requested subject or its recognizable setting must appear in the artwork, not merely the caption; use recurring subject details or a visibly connected setting across cuts, varying action, angle and staging. No title card or floating abstract orb in place of a character or event. Keep the opening moving; balance shot weights so one shot cannot dominate the clip.` : "",
    needsApolloSubject ? "Anchor this Apollo 11 mission story with at least one lunar surface shot showing the Eagle lander or a lunar astronaut rendered in the artwork, not just in a caption. Other scenes can show earlier or later mission beats." : "",
    "A scene can render a detailed world: {environment, light, framing, seed}. Environments: alpine (textured ridges and snow), clouds (layered density and parallax), earth (mapped globe), lunar (craters and Earthrise), solar (layered planets), galaxy (structured dusty spiral), ocean (lit waves), city (layered facades), studio (product lighting). Light: dawn/day/dusk/night/studio. Framing: wide/close/macro. Seed: integer 0–100000, keep it stable between views of the same world. Use an empty objects array when a world already draws the requested subject. To draw any foreground subject, compose silhouettes and details in screen space. Optional material: steel/ceramic/glass/stone/wood/fabric on solid shapes. The dial has a metal case and moving hands. The shadow primitive draws a blurred contact shadow. Use minimal typography and omit technical scene numbers.",
    brief.realism ? "Every scene MUST use a world appropriate to the subject. A studio world must have a visible constructed subject with materials or a dial. For physical environments use the textured world itself as the subject; do not cover it with flat primitive stand-ins. Plan distant, medium and close geometry, meaningful light, and stable material detail. Skip flash transitions." : "Use detailed worlds when they serve the topic, and keep diagrams and intentional minimalism clean.",
    "For Apollo-era lunar surface scenes only, choose lunar_lander for the broad Eagle-style cabin with foil stage, two dark windows and articulated-looking landing gear; choose lunar_astronaut for a suited astronaut with a visor, pack and animated stride. Use these built-in procedural silhouettes instead of stacking generic primitives into blocky stand-ins. Use a lunar world. In 16:9 use roughly w=.28/h=.42 for a wide lander shot and w=.20/h=.55 for an astronaut close shot; adjust these to the requested aspect and composition. Do not add these subjects to unrelated scenes.",
    "For curved action or a directed camera move, an object or camera may set 2–8 keyframes [{at,x,y}] with normalized coordinates, strictly increasing times from 0 to 1, and interpolation linear, smooth or spline.",
    !brief.titles ? "Do not use text objects or headlines. The renderer will hide captions." : "",
    !brief.music ? "Set audio to silent." : "",
    brief.narration
      ? "Write the real voice-over for the shots in " + brief.narration.locale + " using the scene narration field. Use a complete, short spoken sentence per shot, typically 1.6–2 words per second of that shot. Only the opening or closing may omit narration (up to 2.5 seconds per quiet shot and at most one third of the runtime in total). Do not leave silent gaps between voiced shots. Explain only the visible subject at that moment. Use natural punctuation and speakable numbers. Put no voice directions or vendor names in the narration."
      : "Omit narration, or set it to null when the wire schema requires the key.",
  ].filter(Boolean).join("\n")
  const query = `Duration: ${duration} seconds. User video brief:\n${prompt}${repair ? "\nFix this validation failure from the previous animation: " + repair : ""}`
  const request = applyFreeModeRequest({
    task: "chat", prompt: query, userId, plan, maxTokens: 5500, temperature: 0.25,
    messages: [{ role: "system", content: director }, { role: "user", content: query }],
    metadata: { lane: "malik-motion-storyboard", requestedKind: "video-storyboard", motionJson: true },
  })
  const allowed = Array.isArray(request.metadata?.allowedProviders) ? request.metadata.allowedProviders as string[] : PROVIDERS
  const briefIssue = (program: MotionProgram) => {
    if (brief.narration) {
      const issue = narrationCoverageIssue(program.scenes, duration)
      if (issue) return issue
    }
    if (minimumStoryShots) {
      const { scenes } = program
      if (scenes.length < minimumStoryShots) return `brief:story-shots; show at least ${minimumStoryShots} different story shots, not a single intro or title card`
      if (needsApolloSubject && !scenes.some(scene => scene.world?.environment === "lunar" && scene.objects.some(obj =>
        (obj.type === "lunar_lander" || obj.type === "lunar_astronaut")
        && obj.w * obj.h >= .015 && Math.max(obj.opacity ?? 1, obj.endOpacity ?? obj.opacity ?? 1) >= .25))) {
        return "brief:apollo-subject; show the Eagle lander or a lunar astronaut on the lunar surface, not an unrelated scene or caption"
      }
      const weights = scenes.map(scene => scene.weight ?? 1)
      if (Math.max(...weights) > .64 * weights.reduce((sum, weight) => sum + weight, 0)) return "brief:story-pacing; spread the action across the shots"
      const tangible = scenes.filter(scene => scene.world || scene.objects.some(obj =>
        ["rect", "ellipse", "polygon", "path", "dial", "lunar_lander", "lunar_astronaut"].includes(obj.type)
        && obj.w * obj.h >= .015 && Math.max(obj.opacity ?? 1, obj.endOpacity ?? obj.opacity ?? 1) >= .25))
      if (tangible.length < minimumStoryShots - 1) return "brief:story-subject; show constructed subjects or physical settings, not floating orbs, text and particles"
    }
    if (brief.realism && program.scenes.some(scene => !scene.world || scene.transition === "flash")) return "brief:scenes.world/transition"
    if (isDetailedProductRequest(prompt) && watchSubject.test(prompt) && !program.scenes.some(scene => scene.world?.environment === "studio" && scene.objects.some(obj => obj.type === "dial"))) return "brief:watch-dial"
    if (/три\s+(?:разных\s+)?плана|\bthree (?:distinct |different )?shots\b/iu.test(prompt) && program.scenes.length !== 3) return "brief:three-shots"
    return ""
  }
  const candidates = providersForTask("chat", undefined, allowed).filter(provider => PROVIDERS.includes(provider.id))
  const configured = candidates.filter(provider => provider.healthCheck().configured)
  configured.sort((a, b) => PROVIDERS.indexOf(a.id) - PROVIDERS.indexOf(b.id))
  let attempted = 0
  let repairs = 0
  const trace = typeof requestId === "string" ? requestId : "untracked"
  console.info("[Malik Motion] planner configured", configured.map(provider => provider.id).join(",") || "none")
  for (let index = 0; index < configured.length && !signal.aborted; index += 2) {
    const batch = new AbortController()
    let winner = false
    const results = await Promise.all(configured.slice(index, index + 2).map(async provider => {
      if ((cooldowns.get(provider.id) ?? 0) > Date.now()) return null
      attempted++
      const attempt = AbortSignal.any([signal, batch.signal, AbortSignal.timeout(provider.id === "groq" ? 21000 : 9000)])
      const generate = (input: AIRequest, plain = false) => {
        const strict = provider.id === "groq" && !plain
        const wireInstruction = "\nUse exactly the provided JSON schema. All keys are required; set unused fields to null. Use 3-6 distinct shots unless the brief requests a different shot count or continuous take. Use no extra objects if the world already provides the requested subject, or 4-8 coordinated shapes when constructing foreground art. Return the complete program."
        const messages = strict ? input.messages?.map(message => message.role === "system" ? { ...message, content: message.content + wireInstruction } : message) : input.messages
        return boundedCompletion(provider.sendMessage({
          ...input, messages, model: MODELS[provider.id], signal: attempt,
          metadata: { ...input.metadata, ...(strict ? { motionSchema: motionWireSchema } : {}), ...(plain ? { motionPlain: true } : {}) },
        }), attempt)
      }
      try {
        let result: AIResponse
        try {
          result = await generate(request)
        } catch (error) {
          // Unsupported or failed constrained decoding is not an auth/quota
          // failure. Retry once without the provider's JSON-mode constraint.
          if (provider.id !== "groq" || (error as {status?:number})?.status !== 400 || attempt.aborted) throw error
          console.warn("[Malik Motion] Groq structured output rejected; trying plain JSON")
          result = await generate(request, true)
        }
        const inspect = (reply: AIResponse): ParseResult => {
          if (!reply.success || typeof reply.output !== "string") return { program: null, reason: "provider-no-output" }
          const checked = inspectProgram(reply.output)
          if (checked.program) {
            const issue = briefIssue(checked.program)
            if (issue) return { program: null, reason: issue }
          }
          return checked
        }
        let checked = inspect(result)
        if (!checked.program && repairs < 1 && !attempt.aborted && !winner && result.success && typeof result.output === "string" && result.output.includes("{")) {
          repairs++
          console.warn("[Malik Motion] planner repair", { trace, provider: provider.id, reason: checked.reason, attempts: repairs })
          const correction = query + "\nPrevious plan rejected: " + checked.reason + ". Return a complete corrected JSON program. Preserve the original subject, aspect, audio and shot requirements."
          result = await generate({ ...request, prompt: correction, messages: [{ role: "system", content: director }, { role: "user", content: correction }] }, provider.id === "groq")
          checked = inspect(result)
        }
        const program = checked.program
        if (!program) {
          console.warn("[Malik Motion] planner rejected", { trace, provider: provider.id, reason: checked.reason, length: typeof result.output === "string" ? result.output.length : 0 })
          return null
        }
        attempt.throwIfAborted()
        if (winner) return null
        winner = true
        batch.abort()
        const usage = result.usage || {}
        await recordChatUsage(userId, plan, "chat", Number(usage.total_tokens || usage.totalTokens || usage.totalTokenCount || 0))
          .catch(() => console.warn("[Malik Motion] usage write failed"))
        console.info("[Malik Motion] planner validated", provider.id, result.model, program.scenes.length)
        return program
      } catch (error) {
        if (batch.signal.aborted || signal.aborted) return null
        const status = (error as { status?: number })?.status
        if (status === 429) cooldowns.set(provider.id, Date.now() + 45_000)
        console.warn("[Malik Motion] planner attempt failed", provider.id, MODELS[provider.id] || "configured model", status || (attempt.aborted ? "timeout" : "transport"))
        return null
      }
    }))
    const successful = results.find(result => result !== null)
    if (successful) return successful
  }
  console.warn("[Malik Motion] planner exhausted", { trace, attempted, configured: configured.length })
  return null
}

export async function planMotionStoryboard(prompt: string, duration: number, userId: string, plan: AIPlan, signal: AbortSignal) {
  return (await planMotion(prompt, duration, userId, plan, signal))?.scenes ?? null
}

export { planMotion }

export function boundedCompletion(promise: Promise<AIResponse>, signal: AbortSignal): Promise<AIResponse> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error("Planner deadline"))
    signal.addEventListener("abort", abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
    if (signal.aborted) abort()
  })
}
