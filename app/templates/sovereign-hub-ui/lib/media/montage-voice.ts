/**
 * Narration for Malik Montage: ElevenLabs (with real word timings) when
 * ELEVENLABS_API_KEY is set, otherwise the free Motion voices (Azure F0,
 * Piper, Kokoro). A local system voice is available only for development
 * (MALIK_MONTAGE_SYSTEM_TTS=1). Every failure degrades to "no voice", never
 * to a failed video.
 */
import { execFile } from "node:child_process"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"
import type { MotionLocale } from "./motion-brief"
import type { MotionRuntime } from "./motion-runtime"
import { synthesizeMotionVoice } from "./motion-voice"

const run = promisify(execFile)
export type MontageVoiceLine = { scene: number; text: string }
export type MontageVoiceResult = { provider: string; files: Record<number, { file: string; words?: [number, number, string][] }> }

const ELEVEN_VOICES = { male: "pNInz6obpgDQGcFmaJgB", female: "21m00Tcm4TlvDq8Ikz6M" }

function wordsFromAlignment(alignment: { characters?: string[]; character_start_times_seconds?: number[]; character_end_times_seconds?: number[] } | undefined) {
  const chars = alignment?.characters || []
  const starts = alignment?.character_start_times_seconds || []
  const ends = alignment?.character_end_times_seconds || []
  const words: [number, number, string][] = []
  let current = "", begin = 0, end = 0
  chars.forEach((ch, i) => {
    if (/\s/u.test(ch)) {
      if (current) words.push([begin, end, current])
      current = ""
      return
    }
    if (!current) begin = starts[i] ?? end
    current += ch
    end = ends[i] ?? end
  })
  if (current) words.push([begin, end, current])
  return words
}

async function elevenLabs(lines: MontageVoiceLine[], gender: "male" | "female" | "auto", dir: string, signal: AbortSignal) {
  const key = process.env.ELEVENLABS_API_KEY
  if (!key) return null
  const voice = process.env.ELEVENLABS_VOICE_ID || ELEVEN_VOICES[gender === "female" ? "female" : "male"]
  const files: MontageVoiceResult["files"] = {}
  for (const line of lines) {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(25_000)])
    const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}/with-timestamps?output_format=mp3_44100_128`, {
      method: "POST", redirect: "error", signal: deadline,
      headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ text: line.text, model_id: process.env.ELEVENLABS_MODEL_ID || "eleven_multilingual_v2" }),
    })
    if (!response.ok) throw new Error("ElevenLabs " + response.status)
    const payload = await response.json() as { audio_base64?: string; alignment?: Parameters<typeof wordsFromAlignment>[0] }
    const audio = Buffer.from(payload.audio_base64 || "", "base64")
    if (audio.length < 512 || audio.length > 4_000_000) throw new Error("ElevenLabs audio invalid")
    const file = `voice-${line.scene}.mp3`
    await writeFile(join(/* turbopackIgnore: true */ dir, file), audio, { mode: 0o600 })
    files[line.scene] = { file, words: wordsFromAlignment(payload.alignment) }
  }
  return files
}

async function systemVoice(lines: MontageVoiceLine[], locale: MotionLocale, gender: string, dir: string) {
  if (process.env.MALIK_MONTAGE_SYSTEM_TTS !== "1") return null
  const files: MontageVoiceResult["files"] = {}
  for (const line of lines) {
    const file = `voice-${line.scene}.wav`
    const target = join(/* turbopackIgnore: true */ dir, file)
    if (process.platform === "win32") {
      const culture = locale.slice(0, 2)
      const script = [
        "Add-Type -AssemblyName System.Speech",
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
        `$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like '${culture}*' } | Sort-Object { if ($_.VoiceInfo.Gender -eq '${gender === "female" ? "Female" : "Male"}') { 0 } else { 1 } } | Select-Object -First 1`,
        "if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }",
        "$s.Rate = 1",
        `$s.SetOutputToWaveFile($env:MONTAGE_TTS_OUT)`,
        "$s.Speak($env:MONTAGE_TTS_TEXT)",
        "$s.Dispose()",
      ].join("; ")
      await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
        env: { ...process.env, MONTAGE_TTS_OUT: target, MONTAGE_TTS_TEXT: line.text }, timeout: 30_000, windowsHide: true,
      })
    } else {
      await run("espeak-ng", ["-v", locale.slice(0, 2), "-w", target, line.text], { timeout: 30_000 })
    }
    files[line.scene] = { file }
  }
  return { provider: "system", files }
}

export async function synthesizeMontageVoice(lines: MontageVoiceLine[], options: { locale: MotionLocale; gender: "male" | "female" | "auto" },
  runtime: MotionRuntime | null, dir: string, signal: AbortSignal): Promise<MontageVoiceResult | null> {
  const spoken = lines.filter(line => line.text.trim()).map(line => ({ ...line, text: line.text.trim().slice(0, 240) }))
  if (!spoken.length) return null
  try {
    const files = await elevenLabs(spoken, options.gender, dir, signal)
    if (files) return { provider: "elevenlabs", files }
  } catch (error) {
    signal.throwIfAborted()
    console.warn("[Malik Montage] ElevenLabs unavailable", error instanceof Error ? error.message.slice(0, 80) : "")
  }
  if (runtime) {
    try {
      const sparse: { narration?: string }[] = []
      for (const line of spoken) sparse[line.scene] = { narration: line.text }
      const track = await synthesizeMotionVoice({ locale: options.locale, voice: options.gender, pace: 1.04, captions: "karaoke" },
        Array.from(sparse, scene => scene || {}), runtime, dir, signal)
      const files: MontageVoiceResult["files"] = {}
      for (const segment of track.segments) files[segment.scene] = { file: segment.file }
      return { provider: track.provider, files }
    } catch {
      signal.throwIfAborted()
    }
  }
  try {
    return await systemVoice(spoken, options.locale, options.gender, dir)
  } catch (error) {
    console.warn("[Malik Montage] system voice unavailable", error instanceof Error ? error.message.slice(0, 80) : "")
    return null
  }
}
