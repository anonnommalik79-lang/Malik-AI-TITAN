import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { renderResponseBudgetBytes } from "@/lib/server/render-bandwidth"
import { RequestSafetyError } from "@/lib/server/request-safety"
import { motionRuntime, runMotion } from "./motion-runtime"
import { VIDEO_EDITOR_MAX_INPUT, videoEditSpec } from "./video-editor-contract"

const malformed = () => new RequestSafetyError("Укажите от 1 до 3 клипов и интервалы монтажа общей длиной до 20 секунд.", 400, "VIDEO_EDIT_INVALID")
const tooLarge = () => new RequestSafetyError("Все исходники вместе должны занимать не больше 12 МБ.", 413, "VIDEO_EDIT_TOO_LARGE")

export async function readVideoEdit(req: Request, signal: AbortSignal) {
  const type = req.headers.get("content-type") || ""
  if (!/^multipart\/form-data\s*;/i.test(type)) throw malformed()
  const limit = VIDEO_EDITOR_MAX_INPUT + 16 * 1024
  if (Number(req.headers.get("content-length")) > limit) throw tooLarge()
  if (!req.body) throw malformed()
  const reader = req.body.getReader()
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener("abort", cancel, { once: true })
  let length = 0
  const chunks: Uint8Array[] = []
  try {
    for (;;) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      length += value.length
      if (length > limit) {
        await reader.cancel().catch(() => {})
        throw tooLarge()
      }
      chunks.push(value)
    }
  } finally {
    signal.removeEventListener("abort", cancel)
    reader.releaseLock()
  }
  let form: FormData
  try {
    form = await new Response(new Uint8Array(Buffer.concat(chunks, length)), {
      headers: { "Content-Type": type },
    }).formData()
  } catch { throw malformed() }
  const options = form.get("spec")
  if (typeof options !== "string" || options.length > 2000 || form.getAll("spec").length !== 1) throw malformed()
  let spec
  try { spec = videoEditSpec(JSON.parse(options)) } catch { throw malformed() }
  const files = form.getAll("clips")
  if (!spec || files.length !== spec.clips.length || !files.every(file => typeof file !== "string" && file.size > 12)) throw malformed()
  const input = files as File[]
  if (input.reduce((bytes, file) => bytes + file.size, 0) > VIDEO_EDITOR_MAX_INPUT) throw tooLarge()
  return { spec, input }
}

export async function editUploadedVideo({ spec, input }: Awaited<ReturnType<typeof readVideoEdit>>, signal: AbortSignal) {
  const runtime = await motionRuntime("motion")
  if (!runtime) throw new RequestSafetyError("Движок видеомонтажа временно недоступен.", 503, "VIDEO_EDIT_UNAVAILABLE")
  const dir = await mkdtemp(join(tmpdir(), "malik-editor-"))
  try {
    const clips = []
    for (const [index, file] of input.entries()) {
      signal.throwIfAborted()
      const bytes = Buffer.from(await file.arrayBuffer())
      const format = bytes.subarray(4, 8).toString("ascii") === "ftyp" ? "mov"
        : bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) ? "matroska" : null
      if (!format) throw new RequestSafetyError("Используйте исходники MP4, MOV или WebM.", 415, "VIDEO_EDIT_FORMAT")
      const name = `source-${index}.bin`
      await writeFile(join(dir, name), bytes, { mode: 0o600 })
      clips.push({ ...spec.clips[index], name, format })
    }
    const maxBytes = renderResponseBudgetBytes()
    await writeFile(join(dir, "spec.json"), JSON.stringify({ ...spec, clips, maxBytes }), { mode: 0o600 })
    const worker = resolve(/* turbopackIgnore: true */ process.cwd(), "scripts/video-editor/export.py")
    try {
      await runMotion({ ...runtime, script: worker }, ["spec.json", "export.mp4"], 65_000, undefined, signal, { cwd: dir, onEvent: () => {} })
    } catch (error) {
      signal.throwIfAborted()
      const message = error instanceof Error ? error.message : ""
      if (message.includes("EDIT_RANGE")) throw new RequestSafetyError("Интервал выходит за пределы исходного клипа.", 422, "VIDEO_EDIT_RANGE")
      if (message.includes("EDIT_INPUT")) throw new RequestSafetyError("Не удалось прочитать видео. Проверьте формат и дорожки файла.", 422, "VIDEO_EDIT_INPUT")
      if (message.includes("EDIT_SIZE")) throw new RequestSafetyError("Монтаж превысил лимит размера. Попробуйте более короткий экспорт.", 422, "VIDEO_EDIT_SIZE")
      throw new RequestSafetyError("Не удалось закончить монтаж. Попробуйте более короткие исходники.", 503, "VIDEO_EDIT_FAILED")
    }
    const path = join(dir, "export.mp4")
    const { size } = await stat(path)
    if (size < 1024 || size > maxBytes) throw new RequestSafetyError("Монтаж превысил лимит размера.", 422, "VIDEO_EDIT_SIZE")
    const result = await readFile(path)
    if (result.subarray(4, 8).toString("ascii") !== "ftyp") throw new Error("Invalid MP4")
    return result
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
