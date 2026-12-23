import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { motionBrief } from "../lib/media/motion-brief.ts"
import { isMotionCaptionUrl, requestsMotionHd } from "../lib/media/motion-quality.ts"
import { configuredMotionVoiceLocales, requireConfiguredMotionVoice, synthesizeMotionVoice } from "../lib/media/motion-voice.ts"

test("the brief distinguishes explicit speech, silence, typography and aspect", () => {
  const quiet = motionBrief("Море без звука и без надписей, 16:9. Диктор не нужен.")
  assert.deepEqual(quiet, { aspect: "16:9", titles: false, music: false, scoreRequested: false })
  assert.ok(!motionBrief("Ролик с музыкой, без диктора").narration)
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
    process.env.MALIK_MOTION_AZURE_TIER = "F0"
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

for (const [prompt, locale, gender, music] of [
  ["Сними историю про маяк: только голос, без титров", "ru-RU", "auto", false],
  ["Сделай ролик с мужским голосом на русском", "ru-RU", "male", true],
  ["Расскажи историю женским голосом, без музыки", "ru-RU", "female", false],
  ["A lighthouse at night. Voice only.", "en-US", "auto", false],
  ["A female astronaut tells the story with a male voice", "en-US", "male", true],
  ["A lighthouse with a British female voice", "en-GB", "female", true],
  ["Қазақша бейне, әйел дауысы, музыкасыз", "kk-KZ", "female", false],
]) {
  test("explicit voice requests reach narration planning: " + prompt, () => {
    const brief = motionBrief(prompt)
    assert.equal(brief.narration?.locale, locale)
    assert.equal(brief.narration?.voice, gender)
    assert.equal(brief.music, music)
  })
}

for (const prompt of [
  "Ночной город, озвучка не нужна, оставь музыку",
  "Монтаж про космос, не озвучивай, только саундтрек",
  "Маяк без голоса, только музыка",
  "Монтаж без мужского голоса, только музыка",
  "Film without a female voice, just orchestral music",
  "Нужна анимация кнопки голосования",
  "Show a chart of the popular vote",
]) {
  test("a speech opt-out or unrelated word does not request a narrator: " + prompt, () => {
    assert.equal(motionBrief(prompt).narration, undefined)
  })
}

test("«без титров» leaves the requested voice but omits on-screen titles and captions", () => {
  const brief = motionBrief("Сделай историю с озвучкой, но без титров")
  assert.equal(brief.titles, false)
  assert.equal(brief.narration?.captions, "none")
})

test("voice readiness requires the requested gender, accepts auto, and never contacts a provider", async t => {
  const dir = await mkdtemp(join(tmpdir(), "motion-voice-registry-"))
  const keys = ["MALIK_MOTION_AZURE_TIER", "MALIK_MOTION_PIPER_DIR"]
  const original = keys.map(key => process.env[key])
  t.after(async () => {
    keys.forEach((key, i) => {
      if (original[i] === undefined) delete process.env[key]
      else process.env[key] = original[i]
    })
    await rm(dir, { recursive: true, force: true })
  })
  delete process.env.MALIK_MOTION_AZURE_TIER
  process.env.MALIK_MOTION_PIPER_DIR = dir
  const fetch = t.mock.method(globalThis, "fetch", () => { throw new Error("unexpected speech probe") })
  // Only the file registration is under test, not the ability to synthesize.
  const model = join(dir, "ru-RU-male.onnx")
  await Promise.all([writeFile(model, ""), writeFile(model + ".json", "{}")])
  const voice = requested => ({ locale: "ru-RU", voice: requested, pace: 1, captions: "none" })
  await assert.rejects(requireConfiguredMotionVoice(voice("female")), /недоступна/u)
  await requireConfiguredMotionVoice(voice("auto"))
  await requireConfiguredMotionVoice(voice("male"))
  assert.ok((await configuredMotionVoiceLocales("auto")).includes("ru-RU"))
  assert.ok((await configuredMotionVoiceLocales("male")).includes("ru-RU"))
  assert.ok(!(await configuredMotionVoiceLocales("female")).includes("ru-RU"))
  assert.equal(fetch.mock.callCount(), 0)
})
