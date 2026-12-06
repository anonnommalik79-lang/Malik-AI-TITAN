import { access, writeFile } from "node:fs/promises"
import { dirname, isAbsolute, join, resolve } from "node:path"
import type { MotionLocale, MotionNarration } from "./motion-brief"
import { runMotion, type MotionRuntime } from "./motion-runtime"

const azureVoices: Record<MotionLocale, { female: string; male: string }> = {
  "en-US": { female: "en-US-JennyNeural", male: "en-US-GuyNeural" },
  "en-GB": { female: "en-GB-SoniaNeural", male: "en-GB-RyanNeural" },
  "ru-RU": { female: "ru-RU-SvetlanaNeural", male: "ru-RU-DmitryNeural" },
  "kk-KZ": { female: "kk-KZ-AigulNeural", male: "kk-KZ-DauletNeural" },
}

export type MotionVoiceTrack = {
  locale: MotionLocale
  provider: "azure-f0" | "piper" | "kokoro-kk"
  voice: string
  captions: MotionNarration["captions"]
  segments: Array<{ scene: number; text: string; file: string }>
}

export class MotionVoiceUnavailable extends Error {}

function azureConfig() {
  const key = process.env.MALIK_MOTION_AZURE_KEY
  const region = process.env.MALIK_MOTION_AZURE_REGION?.toLowerCase()
  if (process.env.MALIK_MOTION_AZURE_TIER !== "F0" || !key || !region || !/^[a-z0-9]{3,24}$/u.test(region)) return
  return { key, origin: "https://" + region + ".tts.speech.microsoft.com" }
}

const xmlEscape = (value: string) => value.replace(/[<>&"']/gu, character =>
  ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[character] || character))

async function readWav(response: Response, signal: AbortSignal) {
  const maxBytes = 700_000
  if (!response.ok || !response.body || Number(response.headers.get("content-length") || 0) > maxBytes) throw new Error("Speech unavailable")
  const reader = response.body.getReader()
  const onAbort = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener("abort", onAbort, { once: true })
  const chunks: Buffer[] = []
  let bytes = 0
  try {
    for (;;) {
      signal.throwIfAborted()
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.byteLength
      if (bytes > maxBytes) throw new Error("Speech segment exceeds the byte limit")
      chunks.push(Buffer.from(part.value))
    }
  } finally {
    signal.removeEventListener("abort", onAbort)
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  signal.throwIfAborted()
  const wav = Buffer.concat(chunks)
  if (wav.length < 1024 || wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") throw new Error("Speech response is not WAV")
  return wav
}

async function azureNarration(track: MotionVoiceTrack, config: NonNullable<ReturnType<typeof azureConfig>>, pace: number, dir: string, signal: AbortSignal) {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(33_000)])
  const speed = Math.round((pace - 1) * 100)
  for (const segment of track.segments) {
    const deadline = AbortSignal.any([limit, AbortSignal.timeout(6_000)])
    const speech = '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="' + track.locale + '"><voice name="' + track.voice
      + '"><prosody rate="' + (speed >= 0 ? "+" : "") + speed + '%">' + xmlEscape(segment.text) + "</prosody></voice></speak>"
    const response = await fetch(config.origin + "/cognitiveservices/v1", {
      method: "POST", redirect: "error", signal: deadline,
      headers: {
        "Ocp-Apim-Subscription-Key": config.key,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "riff-24khz-16bit-mono-pcm",
      },
      body: speech,
    })
    await writeFile(join(/* turbopackIgnore: true */ dir, segment.file), await readWav(response, deadline), { mode: 0o600 })
  }
}

async function installedVoice(options: MotionNarration) {
  const configuredRoot = process.env.MALIK_MOTION_PIPER_DIR
  const bundledRoot = resolve(/* turbopackIgnore: true */ process.cwd(), ".malik-motion", "voices-ru")
  const piperRoots: Array<{ root: string; bundled: boolean }> = []
  if (configuredRoot && isAbsolute(configuredRoot)) piperRoots.push({ root: configuredRoot, bundled: false })
  if (options.locale === "ru-RU" && options.voice !== "female" && process.env.MALIK_MOTION_BUNDLED_RU === "1") {
    try {
      await access(join(/* turbopackIgnore: true */ bundledRoot, "ready"))
      piperRoots.push({ root: bundledRoot, bundled: true })
    } catch { /* The install did not complete. Do not advertise the voice. */ }
  }
  for (const { root: piperRoot, bundled } of piperRoots) {
    const genders = options.voice === "auto" ? ["female", "male"] : [options.voice]
    for (const gender of genders) {
      const voice = options.locale + "-" + gender
      const model = join(/* turbopackIgnore: true */ piperRoot, voice + ".onnx")
      try {
        await Promise.all([access(model), access(model + ".json")])
        return { provider: "piper" as const, model, voice, bundled }
      } catch { /* The requested voice is optional on this instance. */ }
    }
  }
  const kokoroRoot = process.env.MALIK_MOTION_KOKORO_KK_DIR
  if (options.locale === "kk-KZ" && options.voice !== "female" && kokoroRoot && isAbsolute(kokoroRoot)) {
    const available = process.availableMemory?.()
    if (typeof available === "number" && available < 1_800_000_000) return
    try {
      await Promise.all(["config.json", "kokoro_kazakh.pth", "km_m1.pt"].map(file => access(join(/* turbopackIgnore: true */ kokoroRoot, file))))
      return { provider: "kokoro-kk" as const, model: kokoroRoot, voice: "km_m1" }
    } catch { /* An incomplete install is unavailable. */ }
  }
}

export async function isMotionVoiceConfigured(options: MotionNarration): Promise<boolean> {
  return Boolean(azureConfig() || await installedVoice(options))
}

export async function configuredMotionVoiceLocales(): Promise<MotionLocale[]> {
  const locales = Object.keys(azureVoices) as MotionLocale[]
  const configured = await Promise.all(locales.map(locale => isMotionVoiceConfigured({ locale, voice: "auto", pace: 1, captions: "none" })))
  return locales.filter((_, index) => configured[index])
}

export async function synthesizeMotionVoice(options: MotionNarration, scenes: readonly { narration?: string }[], runtime: MotionRuntime, dir: string, signal: AbortSignal): Promise<MotionVoiceTrack> {
  signal.throwIfAborted()
  const segments = scenes.flatMap((scene, index) => {
    const text = scene.narration?.trim()
    return text ? [{ scene: index, text, file: "voice-" + index + ".wav" }] : []
  })
  if (!segments.length) throw new MotionVoiceUnavailable("Не получен дикторский сценарий для озвучки.")
  const config = azureConfig()
  const voice = azureVoices[options.locale][options.voice === "male" ? "male" : "female"]
  const shared = { locale: options.locale, captions: options.captions, segments }
  if (config) {
    const track: MotionVoiceTrack = { ...shared, provider: "azure-f0", voice }
    try {
      await azureNarration(track, config, options.pace, dir, signal)
      return track
    } catch {
      signal.throwIfAborted()
      console.warn("[Malik Motion] Azure F0 narration unavailable", options.locale)
    }
  }
  const local = await installedVoice(options)
  signal.throwIfAborted()
  if (local) {
    const python = process.env[local.provider === "kokoro-kk" ? "MALIK_MOTION_KOKORO_PYTHON" : "MALIK_MOTION_PIPER_PYTHON"]
    const timeout = local.provider === "kokoro-kk" ? 88_000 : 38_000
    try {
      await runMotion({
        ...runtime, python: !("bundled" in local && local.bundled) && python && isAbsolute(python) ? python : runtime.python,
        script: join(/* turbopackIgnore: true */ dirname(runtime.script), "motion_voice_worker.py"),
      }, [], timeout, JSON.stringify({ ...local, segments, pace: options.pace, align: options.captions === "karaoke" }), signal, { cwd: dir, onEvent: () => {} })
      return { ...shared, provider: local.provider, voice: local.voice }
    } catch {
      signal.throwIfAborted()
      console.warn("[Malik Motion] local narration unavailable", options.locale, local.provider)
    }
  }
  throw new MotionVoiceUnavailable("Нейросетевая озвучка " + options.locale + " сейчас недоступна.")
}
