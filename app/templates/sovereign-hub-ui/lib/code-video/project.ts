import { z } from "zod"

export const VIDEO_FPS = 30
export const VIDEO_SIZES = { "9:16": [1080, 1920], "16:9": [1920, 1080], "1:1": [1080, 1080] } as const
export const VIDEO_MAX_SECONDS = 30

const sceneId = z.string().regex(/^s[1-8]$/)
const frame = z.number().int().min(0).max(VIDEO_MAX_SECONDS * VIDEO_FPS)
const sceneSchema = z.object({
  id: sceneId,
  title: z.string().trim().min(1).max(100),
  direction: z.string().trim().min(1).max(520),
  engine: z.enum(["canvas", "three"]),
  startFrame: frame,
  endFrame: frame,
  previewFrame: frame,
}).strict()

export const planSchema = z.object({
  title: z.string().trim().min(1).max(100),
  aspect: z.enum(["9:16", "16:9", "1:1"]),
  fps: z.literal(VIDEO_FPS),
  totalFrames: frame.min(VIDEO_FPS),
  scenes: z.array(sceneSchema).min(1).max(8),
}).strict().refine(({ scenes, totalFrames }) => scenes.at(-1)?.endFrame === totalFrames
  && new Set(scenes.map(({ id }) => id)).size === scenes.length
  && scenes.every((scene, i) => scene.startFrame === (scenes[i - 1]?.endFrame ?? 0)
    && scene.endFrame > scene.startFrame && scene.previewFrame >= scene.startFrame && scene.previewFrame < scene.endFrame),
{ message: "Scenes must cover the timeline without gaps, overlaps, or repeated IDs." })

// Each scene owns its setup, animation and code. A revision can reuse any
// unchanged scene verbatim, including its renderer and seeded animation.
export const sceneCodeSchema = z.string().trim().min(16).max(18_000)
export const codeSchema = z.record(sceneId, sceneCodeSchema)
export const designSchema = z.object({ plan: planSchema, changed: z.array(sceneId).min(1).max(8) }).strict()
export const projectSchema = z.object({
  version: z.literal(1),
  plan: planSchema,
  code: codeSchema,
}).strict().refine(({ plan, code }) => Object.keys(code).length === plan.scenes.length
  && plan.scenes.every(({ id }) => Object.hasOwn(code, id)))

export type VideoPlan = z.infer<typeof planSchema>
export type VideoScene = z.infer<typeof sceneSchema>
export type VideoDesign = z.infer<typeof designSchema>
export type VideoProject = z.infer<typeof projectSchema>
export type VideoLocale = "ru" | "kk" | "en"
export type VideoMetadata = { width: number; height: number; fps: number; duration: number }
export type VideoMessage = {
  status: "running" | "ready" | "failed" | "cancelled"
  locale: VideoLocale
  project?: VideoProject
  metadata?: VideoMetadata
  error?: string
}

export type VideoPreview = { frame: number; image: Blob }
export type VideoAssets = { video: Blob; previews: VideoPreview[] }

// The editor and history use the same project contract for future backends.
export interface VideoRenderer {
  frame(scene: VideoScene, index: number): Promise<{ bitmap: ImageBitmap; textOutside: number }>
  close(): void
}

export function videoLocale(prompt: string, previous?: VideoLocale): VideoLocale {
  if (/[әіңғүұқөһ]/iu.test(prompt) || /\b(?:жаса|жасашы|қазақша)\b/iu.test(prompt)) return "kk"
  if (/\p{Script=Cyrillic}/u.test(prompt)) return "ru"
  if (/[a-z]{3}/i.test(prompt)) return "en"
  return previous ?? "ru"
}

export function readVideoMessage(input: unknown): VideoMessage | undefined {
  if (!input || typeof input !== "object") return
  const value = input as Partial<VideoMessage>
  if (!["ru", "kk", "en"].includes(value.locale ?? "") || !["running", "ready", "failed", "cancelled"].includes(value.status ?? "")) return
  const parsed = projectSchema.safeParse(value.project)
  const metadata = value.metadata
  return {
    status: value.status === "running" ? "cancelled" : value.status!,
    locale: value.locale!,
    project: parsed.success ? parsed.data : undefined,
    metadata: metadata && [metadata.width, metadata.height, metadata.fps, metadata.duration].every(n => typeof n === "number" && n > 0 && Number.isFinite(n)) ? metadata : undefined,
    error: typeof value.error === "string" ? value.error.slice(0, 80) : undefined,
  }
}

export function validateDesign(design: VideoDesign, previous?: VideoProject): VideoDesign | null {
  const changes = new Set(design.changed)
  if (changes.size !== design.changed.length || design.changed.some(id => !design.plan.scenes.some(s => s.id === id))) return null
  for (const scene of design.plan.scenes) {
    const original = previous?.plan.scenes.find(item => item.id === scene.id)
    if (!changes.has(scene.id) && (!original || JSON.stringify(scene) !== JSON.stringify(original))) return null
  }
  return design
}
