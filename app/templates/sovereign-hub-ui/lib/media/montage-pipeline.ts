/**
 * Malik Montage job: brief -> EDL -> frames -> voice -> scene render -> checks.
 * Projects are kept on disk per owner so later phrases edit the same video and
 * only changed scenes are drawn again.
 */
import { createHash, randomUUID } from "node:crypto"
import { access, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises"
import { isAbsolute, join, resolve } from "node:path"
import type { AIPlan } from "@/lib/ai/types"
import { renderResponseBudgetBytes } from "@/lib/server/render-bandwidth"
import { isCloudStorageConfigured, uploadMediaAsset } from "@/lib/storage/cloud-upload"
import { mediaAssetDirectory, readMediaAsset, saveMediaAssetAsync, isValidMediaAssetId } from "./asset-store"
import { routeImageGeneration } from "./image-router"
import { MONTAGE_SIZES, montageBrief, type MontageBrief } from "./montage-brief"
import { applyMontageEdit, type MontageSettings } from "./montage-edit"
import { type MontageEdl, type MontageUpload, moodOf, styleLook } from "./montage-edl"
import { planMontage } from "./montage-planner"
import { synthesizeMontageVoice } from "./montage-voice"
import { transcribeClipWords, type TimedWord } from "./montage-transcribe"
import { motionRuntime, runMotion, type MotionRuntime } from "./motion-runtime"

export type MontageStage = "queued" | "script" | "frames" | "voice" | "montage" | "verify" | "ready" | "failed" | "cancelled"
export type MontageOwner = { userId: string; plan: AIPlan }
export type MontageUploadFile = { path: string; kind: "image" | "video"; mime: string; name: string }
export type MontageInput = { request: string; uploads: MontageUploadFile[]; projectId?: string }
export type MontageUpdate = { stage?: MontageStage; progress?: number; detail?: string; previewUrl?: string }
export type MontageResult = {
  projectId: string; videoUrl: string; previewUrl?: string; srtUrl?: string; vttUrl?: string; bytes: number
  report: Record<string, unknown>; mode: "ai" | "local" | "edit"; notes: string[]
}

type Project = {
  id: string
  ownerUserId: string
  createdAt: number
  request: string
  brief: MontageBrief
  edl: MontageEdl
  settings: MontageSettings
  uploads: (MontageUpload & { file: string; mime: string; name: string })[]
  generated: Record<string, string>
  voices: Record<string, { file: string; words?: [number, number, string][] }>
  hashes?: Record<string, string>
  history: { at: number; request: string }[]
}

export class MontageError extends Error {}

const SAFE_ID = /^[0-9a-f-]{36}$/u
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 20)

export async function montageRuntime(): Promise<MotionRuntime | null> {
  const script = resolve(/* turbopackIgnore: true */ process.cwd(), "scripts/montage/montage_render.py")
  const override = process.env.MALIK_MONTAGE_PYTHON
  if (override && isAbsolute(override) && process.env.NODE_ENV !== "production") {
    try {
      await access(override)
      await access(script)
      return { python: override, script, env: { ...process.env, PYTHONUTF8: "1", PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" } }
    } catch {
      return null
    }
  }
  const motion = await motionRuntime("motion")
  if (!motion) return null
  try {
    await access(script)
    // Written by the install gate only after scripts/montage/verify_montage.py passed on this host.
    if ((await readFile(resolve(/* turbopackIgnore: true */ process.cwd(), ".malik-motion", "montage-ready"), "utf8")).trim() !== "montage-v1") return null
  } catch {
    return null
  }
  return { ...motion, script, env: { ...motion.env, PYTHONIOENCODING: "utf-8" } }
}

export function projectRoot() {
  return join(/* turbopackIgnore: true */ mediaAssetDirectory(), "montage")
}

function projectDir(id: string) {
  if (!SAFE_ID.test(id)) throw new MontageError("Проект монтажа не найден.")
  return join(/* turbopackIgnore: true */ projectRoot(), id)
}

export async function loadProject(id: string, ownerUserId: string): Promise<Project | null> {
  try {
    const project = JSON.parse(await readFile(join(/* turbopackIgnore: true */ projectDir(id), "project.json"), "utf8")) as Project
    return project.ownerUserId === ownerUserId ? project : null
  } catch {
    return null
  }
}

async function saveProject(project: Project) {
  const dir = projectDir(project.id)
  const tmp = join(/* turbopackIgnore: true */ dir, `project.${process.pid}.tmp`)
  await writeFile(tmp, JSON.stringify(project), { mode: 0o600 })
  await rename(tmp, join(/* turbopackIgnore: true */ dir, "project.json"))
}

function python(runtime: MotionRuntime, args: string[], timeout: number, signal: AbortSignal, cwd: string, onEvent: (event: Record<string, unknown>) => void) {
  return runMotion(runtime, args, timeout, undefined, signal, {
    cwd, onEvent(line) {
      try { onEvent(JSON.parse(line)) } catch { /* progress lines are advisory */ }
    },
  })
}

async function analyzeUploads(runtime: MotionRuntime, dir: string, uploads: MontageUploadFile[], signal: AbortSignal): Promise<MontageUpload[]> {
  const listing = join(/* turbopackIgnore: true */ dir, "analyze.json")
  await writeFile(listing, JSON.stringify(uploads.map(u => ({ path: u.path }))), { mode: 0o600 })
  let result: Record<string, unknown>[] = []
  await python(runtime, ["analyze", listing], 90_000, signal, dir, event => {
    if (Array.isArray(event)) result = event as Record<string, unknown>[]
  })
  return uploads.map((upload, index) => {
    const info = result[index] || {}
    return {
      kind: upload.kind,
      width: Number(info.width) || undefined, height: Number(info.height) || undefined,
      duration: Number(info.duration) || undefined, audio: Boolean(info.audio),
      interestX: typeof info.interestX === "number" ? info.interestX : undefined,
      energy: Array.isArray(info.energy) ? info.energy as number[] : undefined,
      energyStep: typeof info.energyStep === "number" ? info.energyStep : undefined,
      silences: Array.isArray(info.silences) ? info.silences as [number, number][] : undefined,
    }
  })
}

async function imageBytes(url: string, signal: AbortSignal): Promise<Buffer | null> {
  const data = /^data:image\/[a-z+.-]+;base64,(.+)$/iu.exec(url)
  if (data) return Buffer.from(data[1], "base64")
  const local = /\/api\/media\/asset\/([0-9a-f-]{36})/iu.exec(url)
  if (local && isValidMediaAssetId(local[1])) return readMediaAsset(local[1])?.buffer || null
  if (!/^https:\/\//iu.test(url)) return null
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), redirect: "follow" })
  if (!response.ok) return null
  const buffer = Buffer.from(await response.arrayBuffer())
  return buffer.length > 200 && buffer.length < 25_000_000 ? buffer : null
}

async function generateFrames(project: Project, owner: MontageOwner, dir: string, signal: AbortSignal, update: (u: MontageUpdate) => void, notes: string[]) {
  const scenes = project.edl.scenes
  const todo = scenes.map((scene, index) => ({ scene, index })).filter(({ scene }) => scene.source.kind === "generate")
  let done = 0
  const style = project.edl.style || (project.brief.realism ? "photorealistic, natural cinematic light, consistent look" : "")
  const work = async ({ scene, index }: (typeof todo)[number]) => {
    if (scene.source.kind !== "generate") return
    const prompt = [scene.source.prompt, style,
      "people fully and realistically rendered with natural faces, hands and full figures, never black silhouettes, no text, no watermark"].filter(Boolean).join(". ")
    const key = hash({ prompt, aspect: project.settings.aspect })
    if (!project.generated[key]) {
      for (let attempt = 0; attempt < 2 && !project.generated[key]; attempt++) {
        signal.throwIfAborted()
        try {
          const result = await routeImageGeneration({ prompt, aspectRatio: project.settings.aspect, mode: "realistic", quality: "balanced",
            userId: owner.userId, plan: owner.plan, seed: 1000 + index * 7 + attempt }, { signal })
          const bytes = result.ok ? await imageBytes(result.imageUrl, signal) : null
          if (bytes) {
            const file = `gen-${key}.${/^\x89PNG/u.test(bytes.subarray(0, 4).toString("latin1")) ? "png" : "jpg"}`
            await writeFile(join(/* turbopackIgnore: true */ dir, file), bytes, { mode: 0o600 })
            project.generated[key] = file
          }
        } catch {
          signal.throwIfAborted()
        }
      }
    }
    done++
    update({ stage: "frames", progress: .1 + .3 * done / Math.max(1, todo.length), detail: `${done}/${todo.length}` })
  }
  for (let i = 0; i < todo.length; i += 2) await Promise.all(todo.slice(i, i + 2).map(work))
  const missing = todo.filter(({ scene }) => scene.source.kind === "generate" && !project.generated[hash({ prompt: [scene.source.prompt, style,
    "people fully and realistically rendered with natural faces, hands and full figures, never black silhouettes, no text, no watermark"].filter(Boolean).join(". "), aspect: project.settings.aspect })])
  if (missing.length) notes.push(`Генерация кадров недоступна для ${missing.length} из ${todo.length} сцен: там стоят оформленные титры.`)
  return (index: number) => {
    const scene = scenes[index]
    if (scene.source.kind !== "generate") return null
    const prompt = [scene.source.prompt, style, "people fully and realistically rendered with natural faces, hands and full figures, never black silhouettes, no text, no watermark"].filter(Boolean).join(". ")
    return project.generated[hash({ prompt, aspect: project.settings.aspect })] || null
  }
}

function budget(seconds: number) {
  if (isCloudStorageConfigured()) return { maxBytes: 40_000_000, scale: 1, audioBitrate: 128_000, cloud: true }
  // Render-local delivery is capped per response; keep honest quality by lowering the size, never by failing.
  const maxBytes = renderResponseBudgetBytes() - 20_000
  const rate = maxBytes * 8 / Math.max(1, seconds)
  return { maxBytes, scale: rate >= 900_000 ? 1 : rate >= 450_000 ? .75 : .6, audioBitrate: rate >= 450_000 ? 96_000 : 64_000, cloud: false }
}

function renderJob(project: Project, frameFor: (index: number) => string | null, voices: Record<number, { file: string; words?: [number, number, string][] }>, dir: string,
  clipWords: Record<number, TimedWord[]> = {}) {
  const size = MONTAGE_SIZES[project.settings.aspect]
  const seconds = project.edl.scenes.reduce((sum, scene) => sum + scene.duration, 0)
  const plan = budget(seconds)
  const even = (n: number) => Math.round(n * plan.scale / 2) * 2
  const look = styleLook(project.brief.style)
  const mood = moodOf(project.edl, project.brief)
  const logo = project.settings.watermark?.logoUpload
  return {
    width: even(size.width), height: even(size.height), fps: 30, maxBytes: plan.maxBytes, audioBitrate: plan.audioBitrate, assets: dir,
    look: { grade: project.edl.grade || look.grade, vignette: .42, grain: plan.cloud ? .03 : 0, letterbox: Boolean(project.edl.letterbox),
      particles: project.edl.particles || look.particles, accent: look.accent, highlight: look.accent === "FFFFFF" ? "FFD400" : look.accent },
    captions: project.edl.captions === "none" ? null : { style: project.edl.captions || project.brief.captions, position: "bottom" },
    watermark: project.settings.watermark ? {
      text: typeof logo === "number" ? "" : project.settings.watermark.text || "Malik AI",
      logo: typeof logo === "number" ? project.uploads[logo]?.file : null, size: .22, angle: -18, opacity: .24, position: "tile",
    } : null,
    music: mood ? { mood, seed: project.settings.musicSeed } : null,
    progress: Boolean(project.edl.progress),
    scenes: project.edl.scenes.map((scene, index) => {
      const src = scene.source
      let source: Record<string, unknown>
      if (src.kind === "upload") {
        const upload = project.uploads[src.index]
        source = upload.kind === "image" ? { type: "image", file: upload.file, fit: src.fit || "smart" }
          : { type: "video", file: upload.file, start: src.start ?? 0, end: src.end, speed: src.speed ?? 1, reverse: Boolean(src.reverse), ramp: Boolean(src.ramp),
              freeze: src.freeze || null, fit: src.fit || "smart", interestX: upload.interestX ?? .5, sourceDuration: upload.duration }
      } else if (src.kind === "generate" && frameFor(index)) {
        source = { type: "image", file: frameFor(index), fit: "cover" }
      } else {
        source = { type: "title", background: src.kind === "title" ? src.background || "glow" : project.brief.style === "space" ? "space" : "glow",
          colors: project.brief.style === "space" ? ["05070F", "3A4CFF", "8A3CFF", "1FA0B8"] : [] }
      }
      // A shot whose frame could not be generated becomes a designed card. Its line is
      // already in the captions; only without captions does it get a short title.
      const fallbackTitle = src.kind === "generate" && !frameFor(index) && scene.line && project.edl.captions === "none"
        ? { title: scene.line.split(/[.!?,—]/u)[0].split(/\s+/u).slice(0, 5).join(" ").slice(0, 40), style: "glow" as const } : undefined
      const text = scene.text || fallbackTitle
      return {
        source, duration: scene.duration,
        camera: { move: scene.camera || "zoom_in", strength: scene.strength ?? .12, shake: scene.shake ? [.05] : [] },
        text: text || null,
        caption: !voices[index] && project.edl.captions !== "none" ? scene.line || null : null,
        clipWords: src.kind === "upload" && !voices[index] && project.edl.captions !== "none" && clipWords[src.index] && !src.reverse && !src.ramp
          ? clipWords[src.index].filter(([a, b]) => a >= (src.start ?? 0) && b <= (src.end ?? Infinity))
            .map(([a, b, w]) => [(a - (src.start ?? 0)) / (src.speed || 1), (b - (src.start ?? 0)) / (src.speed || 1), w]) : null,
        voice: voices[index] ? { file: voices[index].file, text: scene.line || "", words: voices[index].words || null } : null,
        transition: { type: scene.transition || "crossfade", duration: scene.transitionDuration ?? (scene.transition === "cut" || scene.transition === "match_cut" ? 0 : .4) },
        sfx: scene.sfx || [],
        keepAudio: src.kind === "upload" && project.uploads[src.index]?.kind === "video" && src.keepAudio !== false,
      }
    }),
  }
}

async function deliver(file: string, mime: string, name: string, owner: MontageOwner) {
  const buffer = await readFile(file)
  if (isCloudStorageConfigured()) {
    const stored = await uploadMediaAsset({ userId: owner.userId, fileName: name, mime, buffer, kind: "montage" })
    if (stored.stored) return { url: stored.publicUrl, bytes: buffer.length }
  }
  if (buffer.length > renderResponseBudgetBytes()) throw new MontageError("Готовый файл не помещается в лимит отдачи сервера.")
  const asset = await saveMediaAssetAsync({ buffer, mime, ownerUserId: owner.userId })
  if (!asset) throw new MontageError("Ролик собран, но хранилище недоступно.")
  return { url: asset.url + "?file=" + encodeURIComponent(name), bytes: buffer.length }
}

export async function runMontage(input: MontageInput, owner: MontageOwner, signal: AbortSignal, update: (patch: MontageUpdate) => void): Promise<MontageResult> {
  const runtime = await montageRuntime()
  if (!runtime) throw new MontageError("Движок монтажа сейчас недоступен на этом сервере.")
  const notes: string[] = []
  update({ stage: "script", progress: .03 })
  let project: Project
  let mode: MontageResult["mode"]
  let changedText = input.request
  const existing = input.projectId ? await loadProject(input.projectId, owner.userId) : null
  if (input.projectId && !existing) throw new MontageError("Предыдущий ролик не найден — пришлите материалы ещё раз.")
  if (existing) {
    project = existing
    const dir = projectDir(project.id)
    // New files attached to an edit (e.g. a logo) join the project's uploads.
    let newIndex: number | undefined
    if (input.uploads.length) {
      const info = await analyzeUploads(runtime, dir, input.uploads, signal)
      for (const [i, upload] of input.uploads.entries()) {
        const file = `upload-${project.uploads.length}.${upload.path.split(".").pop()}`
        await rename(upload.path, join(/* turbopackIgnore: true */ dir, file))
        newIndex = project.uploads.length
        project.uploads.push({ ...info[i], file, mime: upload.mime, name: upload.name })
      }
    }
    const edited = applyMontageEdit(input.request, project.edl, project.settings, project.uploads, newIndex)
    if (!edited.changes.length) throw new MontageError("Не понял, что изменить в ролике. Например: «сделай короче», «поменяй музыку», «убери субтитры».")
    project.edl = edited.edl
    project.settings = edited.settings
    if (edited.settings.voiceGender && edited.settings.voiceGender !== existing.brief.voice?.gender) project.brief = { ...project.brief, voice: { gender: edited.settings.voiceGender } }
    if (edited.changes.includes("format")) project.brief = { ...project.brief, aspect: edited.settings.aspect }
    project.history.push({ at: Date.now(), request: input.request })
    mode = "edit"
    changedText = edited.changes.join(", ")
  } else {
    const id = randomUUID()
    const dir = projectDir(id)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const info = await analyzeUploads(runtime, dir, input.uploads, signal)
    const uploads = []
    for (const [i, upload] of input.uploads.entries()) {
      const file = `upload-${i}.${upload.path.split(".").pop()}`
      await rename(upload.path, join(/* turbopackIgnore: true */ dir, file))
      uploads.push({ ...info[i], file, mime: upload.mime, name: upload.name })
    }
    const brief = montageBrief(input.request, info.filter(u => u.kind === "image" || u.kind === "video") as { kind: "image" | "video"; width?: number; height?: number }[])
    const plan = await planMontage(input.request, brief, uploads, owner, signal)
    mode = plan.mode
    project = {
      id, ownerUserId: owner.userId, createdAt: Date.now(), request: input.request, brief, edl: plan.edl,
      settings: { aspect: brief.aspect, musicSeed: 1 + (Date.now() % 50), watermark: brief.watermark, voiceGender: brief.voice?.gender || null },
      uploads, generated: {}, voices: {}, history: [{ at: Date.now(), request: input.request }],
    }
    if (brief.voice && !plan.edl.scenes.some(scene => scene.line)) notes.push("Сценарий для озвучки сейчас недоступен: ролик собран с титрами без голоса.")
  }
  const dir = projectDir(project.id)
  update({ stage: "frames", progress: .1 })
  const frameFor = await generateFrames(project, owner, dir, signal, update, notes)
  update({ stage: "voice", progress: .42 })
  const voices: Record<number, { file: string; words?: [number, number, string][] }> = {}
  if (project.brief.voice) {
    const lines = project.edl.scenes.map((scene, index) => ({ scene: index, text: scene.line || "" })).filter(line => line.text)
    const fresh = lines.filter(line => !project.voices[hash({ t: line.text, g: project.brief.voice?.gender, l: project.brief.locale })])
    if (fresh.length) {
      const voiceDir = join(/* turbopackIgnore: true */ dir, "voice-" + Date.now())
      await mkdir(voiceDir, { recursive: true })
      const result = await synthesizeMontageVoice(fresh, { locale: project.brief.locale, gender: project.brief.voice.gender }, runtime, voiceDir, signal)
      if (!result) notes.push("Нейросетевой голос сейчас недоступен на сервере: ролик собран с субтитрами без озвучки.")
      for (const line of fresh) {
        const got = result?.files[line.scene]
        if (!got) continue
        const file = `voice-${hash({ t: line.text, g: project.brief.voice.gender, l: project.brief.locale })}.${got.file.split(".").pop()}`
        await rename(join(/* turbopackIgnore: true */ voiceDir, got.file), join(/* turbopackIgnore: true */ dir, file))
        try { await rename(join(/* turbopackIgnore: true */ voiceDir, got.file.replace(/\.\w+$/u, ".words.json")), join(/* turbopackIgnore: true */ dir, file.replace(/\.\w+$/u, ".words.json"))) } catch { /* optional */ }
        project.voices[hash({ t: line.text, g: project.brief.voice.gender, l: project.brief.locale })] = { file, words: got.words }
      }
      await rm(voiceDir, { recursive: true, force: true })
    }
    for (const line of lines) {
      const cached = project.voices[hash({ t: line.text, g: project.brief.voice.gender, l: project.brief.locale })]
      if (cached) voices[line.scene] = cached
    }
  }
  // Captions for the user's own speech: word timings from speech recognition.
  const clipWords: Record<number, TimedWord[]> = {}
  if (project.edl.captions !== "none") {
    const speaking = project.uploads.map((u, i) => ({ u, i })).filter(({ u, i }) => u.kind === "video" && u.audio
      && project.edl.scenes.some(scene => scene.source.kind === "upload" && scene.source.index === i && !voices[project.edl.scenes.indexOf(scene)]))
    for (const { u, i } of speaking) {
      const words = await transcribeClipWords(join(/* turbopackIgnore: true */ dir, u.file), u.mime, signal, project.brief.locale.slice(0, 2))
      if (words) clipWords[i] = words
    }
    if (speaking.length && !Object.keys(clipWords).length) notes.push("Распознавание речи сейчас недоступно: субтитры по речи из ваших видео не добавлены.")
  }
  update({ stage: "montage", progress: .48 })
  const job = renderJob(project, frameFor, voices, dir, clipWords)
  const renderDir = join(/* turbopackIgnore: true */ dir, "render")
  const jobFile = join(/* turbopackIgnore: true */ dir, "job.json")
  await writeFile(jobFile, JSON.stringify({ ...job, reuse: project.hashes ? { dir: renderDir, hashes: project.hashes } : undefined }), { mode: 0o600 })
  let report: Record<string, unknown> = {}
  const seconds = job.scenes.reduce((sum, scene) => sum + scene.duration, 0)
  // Honest deadline: ~6x real time on a starter CPU, never less than 3 minutes.
  await python(runtime, ["render", jobFile, renderDir], Math.max(180_000, Math.min(900_000, seconds * 6_000 + 60_000)), signal, dir, event => {
    if (event.stage === "frames" && typeof event.done === "number" && typeof event.total === "number") {
      update({ stage: "montage", progress: .48 + .44 * event.done / Math.max(1, event.total), detail: `${Number(event.scene) + 1}/${event.scenes}` })
    } else if (event.stage === "verifying") {
      update({ stage: "verify", progress: .94 })
    } else if (event.stage === "verified") {
      report = event
    }
  })
  signal.throwIfAborted()
  update({ stage: "verify", progress: .96 })
  // The full report is read from disk: a long progress line may arrive split.
  try { report = JSON.parse(await readFile(join(/* turbopackIgnore: true */ renderDir, "report.json"), "utf8")) } catch { /* keep the streamed copy */ }
  const manifest = JSON.parse(await readFile(join(/* turbopackIgnore: true */ renderDir, "manifest.json"), "utf8")) as { hashes: Record<string, string> }
  project.hashes = manifest.hashes
  await saveProject(project)
  const video = await deliver(join(/* turbopackIgnore: true */ renderDir, "montage.mp4"), "video/mp4", "malik-montage.mp4", owner)
  let previewUrl: string | undefined, srtUrl: string | undefined, vttUrl: string | undefined
  try { previewUrl = (await deliver(join(/* turbopackIgnore: true */ renderDir, "preview.jpg"), "image/jpeg", "preview.jpg", owner)).url } catch { /* optional */ }
  try {
    await stat(join(/* turbopackIgnore: true */ renderDir, "montage.srt"))
    srtUrl = (await deliver(join(/* turbopackIgnore: true */ renderDir, "montage.srt"), "text/plain", "malik-montage.srt", owner)).url
    vttUrl = (await deliver(join(/* turbopackIgnore: true */ renderDir, "montage.vtt"), "text/vtt", "malik-montage.vtt", owner)).url
  } catch { /* no narration or captions */ }
  if (mode === "edit") notes.unshift(`Изменено: ${changedText}. Перерисовано сцен: ${(report.rendered as number[] | undefined)?.length ?? "?"} из ${project.edl.scenes.length}.`)
  return { projectId: project.id, videoUrl: video.url, previewUrl, srtUrl, vttUrl, bytes: video.bytes, report, mode, notes }
}

/** Remove projects older than a day (disk on Render is small and ephemeral). */
export async function pruneMontageProjects(maxAgeMs = 24 * 3600_000) {
  try {
    const now = Date.now()
    for (const name of await readdir(projectRoot())) {
      if (!SAFE_ID.test(name)) continue
      const info = await stat(join(/* turbopackIgnore: true */ projectRoot(), name)).catch(() => null)
      if (info && now - info.mtimeMs > maxAgeMs) await rm(join(/* turbopackIgnore: true */ projectRoot(), name), { recursive: true, force: true })
    }
  } catch { /* nothing to prune */ }
}
