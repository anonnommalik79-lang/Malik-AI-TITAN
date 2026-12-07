/**
 * Word-timed transcript of a user's clip for TikTok-style captions.
 * Uses Groq Whisper (free tier) when GROQ_API_KEY is set; otherwise null.
 */
import { readFile, stat } from "node:fs/promises"

export type TimedWord = [number, number, string]

export async function transcribeClipWords(path: string, mime: string, signal: AbortSignal, language?: string): Promise<TimedWord[] | null> {
  const key = process.env.GROQ_API_KEY?.trim()
  if (!key) return null
  try {
    if ((await stat(path)).size > 24_000_000) return null
    const form = new FormData()
    form.append("file", new Blob([new Uint8Array(await readFile(path))], { type: mime }), mime.includes("webm") ? "clip.webm" : "clip.mp4")
    form.append("model", process.env.GROQ_WHISPER_MODEL?.trim() || "whisper-large-v3")
    form.append("response_format", "verbose_json")
    form.append("timestamp_granularities[]", "word")
    if (language) form.append("language", language)
    const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST", headers: { authorization: `Bearer ${key}` }, body: form,
      signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
    })
    if (!response.ok) return null
    const payload = await response.json() as { words?: { start?: number; end?: number; word?: string }[] }
    const words = (payload.words || []).filter(w => typeof w.start === "number" && typeof w.end === "number" && w.word?.trim())
      .map(w => [Number(w.start), Number(w.end), String(w.word).trim()] as TimedWord)
    return words.length ? words : null
  } catch {
    signal.throwIfAborted()
    return null
  }
}
