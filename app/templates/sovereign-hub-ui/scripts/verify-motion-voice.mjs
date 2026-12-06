import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { motionBrief } from "../lib/media/motion-brief.ts"
import { isMotionCaptionUrl, requestsMotionHd } from "../lib/media/motion-quality.ts"
import { isMotionVoiceConfigured, synthesizeMotionVoice } from "../lib/media/motion-voice.ts"

test("the brief distinguishes explicit speech, silence, typography and aspect", () => {
  const quiet = motionBrief("Море без звука и без надписей, 16:9. Диктор не нужен.")
  assert.deepEqual(quiet, { aspect: "16:9", titles: false, music: false, scoreRequested: false })
  assert.ok(!motionBrief("Ролик с музыкой, без диктора").narration)
  assert.equal(motionBrief("С озвучкой русского языка сделай один исторический ролик").narration?.locale, "ru-RU")
  assert.equal(motionBrief("С озвучкой руского языка сделай видео о Қазақстане").narration?.locale, "ru-RU")
  assert.equal(motionBrief("Ролик с голосом на русском").narration?.locale, "ru-RU")
  assert.equal(motionBrief("Сделай видео с русским голосом").narration?.locale, "ru-RU")
  assert.ok(!motionBrief("Видео с музыкой, но без голоса").narration)
  assert.ok(!motionBrief("Видео с музыкой без озвучки по-русски").narration)
  assert.equal(motionBrief("Квадратное видео с озвучкой по-русски, без музыки").aspect, "1:1")
  assert.equal(motionBrief("Квадратное видео с озвучкой по-русски, без музыки").music, false)
  assert.equal(motionBrief("30 секунд, қазақша дыбыстау, әйел дауысы, музыка").narration?.locale, "kk-KZ")
  assert.equal(motionBrief("30 секунд, қазақша дыбыстау, әйел дауысы, музыка").narration?.voice, "female")
  assert.equal(motionBrief("British English voice-over, without subtitles").narration?.locale, "en-GB")
  assert.equal(motionBrief("British English voice-over, without subtitles").narration?.captions, "none")
  assert.equal(motionBrief("30-second English documentary with narration").narration?.captions, "cinematic")
  assert.equal(motionBrief("Озвучь ролик и сделай пословные субтитры").narration?.captions, "karaoke")
  assert.equal(requestsMotionHd("1920×1080 16:9"), true)
})

test("caption downloads accept only a typed same-origin asset", () => {
  const url = "/api/media/asset/321dc618-8f08-4eb4-8565-a4dafb1ae555?file=motion.vtt"
  assert.equal(isMotionCaptionUrl(url, "vtt"), true)
  assert.equal(isMotionCaptionUrl(url, "ass"), false)
  assert.equal(isMotionCaptionUrl("https://elsewhere.example" + url, "vtt"), false)
})

test("F0 language/voice routing escapes SSML and skips unverified billing or regions", async () => {
  const names = ["MALIK_MOTION_AZURE_KEY", "MALIK_MOTION_AZURE_REGION", "MALIK_MOTION_AZURE_TIER",
    "MALIK_MOTION_PIPER_DIR", "MALIK_MOTION_KOKORO_KK_DIR"]
  const originalEnv = Object.fromEntries(names.map(name => [name, process.env[name]]))
  const originalFetch = globalThis.fetch
  const dir = await mkdtemp(join(tmpdir(), "motion-voice-"))
  const runtime = { python: "fixture", script: "fixture", env: {} }
  const options = { locale: "kk-KZ", voice: "female", pace: 1, captions: "minimal" }
  const text = { narration: "Әуен & <мәтін> \"қазақша\"." }
  const wav = Buffer.alloc(2048)
  wav.write("RIFF", 0)
  wav.write("WAVE", 8)
  const calls = []
  try {
    names.forEach(name => delete process.env[name])
    process.env.MALIK_MOTION_AZURE_KEY = "fixture-only"
    process.env.MALIK_MOTION_AZURE_REGION = "eastus"
    globalThis.fetch = async (url, request) => {
      calls.push([url, request])
      return new Response(wav, { headers: { "Content-Type": "audio/wav" } })
    }
    await assert.rejects(synthesizeMotionVoice(options, [text], runtime, dir, new AbortController().signal), /недоступна/u)
    assert.equal(calls.length, 0)
    assert.equal(await isMotionVoiceConfigured(options), false)
    process.env.MALIK_MOTION_AZURE_TIER = "F0"
    assert.equal(await isMotionVoiceConfigured(options), true)
    assert.equal(calls.length, 0)
    for (const [gender, expected] of [["female", "kk-KZ-AigulNeural"], ["male", "kk-KZ-DauletNeural"]]) {
      const track = await synthesizeMotionVoice({ ...options, voice: gender }, [text], runtime, dir, new AbortController().signal)
      assert.equal(track.voice, expected)
      assert.equal(track.provider, "azure-f0")
      assert.deepEqual(await readFile(join(dir, track.segments[0].file)), wav)
      assert.equal(calls.at(-1)[0], "https://eastus.tts.speech.microsoft.com/cognitiveservices/v1")
      assert.equal(calls.at(-1)[1].redirect, "error")
      assert.match(calls.at(-1)[1].body, /^<speak version="1.0" xmlns="http:\/\/www\.w3\.org\/2001\/10\/synthesis" xml:lang="kk-KZ">/u)
      assert.match(calls.at(-1)[1].body, /&amp; &lt;мәтін&gt; &quot;қазақша&quot;/u)
    }
    process.env.MALIK_MOTION_AZURE_REGION = "evil.example/user"
    await assert.rejects(synthesizeMotionVoice(options, [text], runtime, dir, new AbortController().signal), /недоступна/u)
    assert.equal(calls.length, 2)
    const stop = new AbortController()
    stop.abort()
    await assert.rejects(synthesizeMotionVoice(options, [text], runtime, dir, stop.signal), /abort/i)
    assert.equal(calls.length, 2)
  } finally {
    globalThis.fetch = originalFetch
    for (const name of names) {
      if (originalEnv[name] === undefined) delete process.env[name]
      else process.env[name] = originalEnv[name]
    }
    await rm(dir, { recursive: true, force: true })
  }
})
