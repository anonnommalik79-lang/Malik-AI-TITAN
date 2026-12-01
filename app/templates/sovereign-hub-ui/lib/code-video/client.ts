import {
  VIDEO_FPS, projectSchema, type VideoDesign, type VideoMetadata, type VideoPreview, type VideoProject,
} from "./project"
import { createBrowserRenderer, SceneFailure } from "./browser-renderer"
import { inspectVideoPreviews, type PreviewIssue } from "./preview"
import { saveVideoAssets } from "./assets"

export type VideoStage = "analysis" | "plan" | "code" | "preview" | "check" | "repair" | "export" | "verify"
type Activity = { stage: VideoStage; previews: VideoPreview[]; frame?: number; total?: number; attempt?: number }
const jobs = new Map<string, Activity>()
const listeners = new Map<string, Set<() => void>>()
export const codeVideoActivity = {
  get: (id: string) => jobs.get(id) ?? null,
  subscribe(id: string, listener: () => void) {
    const current = listeners.get(id) ?? new Set()
    current.add(listener)
    listeners.set(id, current)
    return () => { current.delete(listener); if (!current.size) listeners.delete(id) }
  },
  set(id: string, value: Activity | null) {
    if (value) jobs.set(id, value)
    else jobs.delete(id)
    listeners.get(id)?.forEach(listener => listener())
  },
}

async function model<T>(input: Record<string, unknown>, signal: AbortSignal): Promise<T> {
  const response = await fetch("/api/code-video", {
    method: "POST", body: JSON.stringify(input), headers: { "content-type": "application/json" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(72_000)]),
  }).catch(error => {
    if (signal.aborted) throw error
    throw new Error("model")
  })
  const result = await response.json().catch(() => ({ error: "model" }))
  if (!response.ok) throw new Error(result.error || "model")
  return result as T
}

export async function runCodeVideo(input: {
  id: string
  prompt: string
  signal: AbortSignal
  previous?: VideoProject
  restore?: VideoProject
  onProject(project: VideoProject): void
}): Promise<{ project: VideoProject; metadata: VideoMetadata }> {
  const { id, prompt, signal, previous, restore, onProject } = input
  const report = (stage: VideoStage, extra: Partial<Activity> = {}) => {
    const current = codeVideoActivity.get(id)
    codeVideoActivity.set(id, { ...current, previews: current?.previews ?? [], ...extra, stage })
  }

  signal.throwIfAborted()
  report("analysis")
  if (typeof OffscreenCanvas === "undefined" || typeof Worker === "undefined") throw new Error("sandbox")
  const { checkVideoExport, exportVideo } = await import("./export")
  let project = restore
  if (!project) {
    report("plan")
    const design = await model<VideoDesign>({ stage: "plan", prompt, previous }, signal)
    report("code")
    const draft = await model<{ code: VideoProject["code"] }>({
      stage: "code", prompt, plan: design.plan, ids: design.changed, previous: previous?.code,
    }, signal)
    const code = Object.fromEntries(design.plan.scenes.map(({ id }) => [id, draft.code[id] ?? previous?.code[id]]))
    project = projectSchema.parse({ version: 1, plan: design.plan, code })
  }
  onProject(project)

  for (let attempt = 0; attempt <= 2; attempt++) {
    const { plan } = project
    const previews: VideoPreview[] = []
    report("preview", { previews: [], frame: undefined, total: undefined })
    const renderer = createBrowserRenderer(project, signal)
    let issues: PreviewIssue[] = []
    try {
      issues = await inspectVideoPreviews(plan, renderer, signal, () => report("check"), preview => {
        previews.push(preview)
        report("check", { previews: [...previews] })
      })
      if (!issues.length) {
        report("export", { frame: 0, total: plan.totalFrames })
        let last = 0
        const video = await exportVideo(plan, renderer, signal, frame => {
          if (frame === 1 || frame === plan.totalFrames || frame - last >= VIDEO_FPS / 5) {
            last = frame
            report("export", { frame })
          }
        })
        report("verify")
        const metadata = await checkVideoExport(video, plan, signal)
        signal.throwIfAborted()
        await saveVideoAssets(id, { video, previews })
        return { project, metadata }
      }
    } catch (error) {
      if (!(error instanceof SceneFailure)) throw error
      issues = [{ id: error.sceneId, issue: error.message }]
    } finally { renderer.close() }
    if (attempt === 2 || restore) throw new Error("quality")
    report("repair", { attempt: attempt + 1 })
    const corrected: { code: VideoProject["code"] } = await model({ stage: "repair", prompt, project, report: issues }, signal)
    project = projectSchema.parse({ ...project, code: { ...project.code, ...corrected.code } })
    onProject(project)
  }
  throw new Error("quality")
}
