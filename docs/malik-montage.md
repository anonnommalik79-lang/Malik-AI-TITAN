# Malik Montage

Malik Montage turns material and a request into an edited video:

- **Own material.** Photos and videos attached in chat plus «смонтируй», «сделай ролик из этих фото», «склей с переходами», «оживи фото», «нарежь лучшие моменты», «вырежи паузы», «сделай вертикальным для TikTok» or `/montage …`.
- **Topic videos.** «сделай видео про чёрные дыры, 40 сек, мужской голос, реалистично», «промо Malik AI в стиле Apple». One photorealistic frame is generated per scene, then animated, narrated, captioned and scored.
- **Edits by phrase.** «сделай короче», «поменяй музыку», «убери субтитры», «третью сцену замени», «добавь мой логотип». Only the changed scenes are drawn again.

Malik Motion («видео кодом») is a separate engine and stays as it is.

## Pipeline

| Stage (chat card) | What happens | Code |
|---|---|---|
| Сценарий | Brief (format, length, voice, language, captions, music, style, watermark) is parsed; uploads are analysed (duration, size, sound, pauses, motion energy, point of interest); the planner writes an EDL | `lib/media/montage-brief.ts`, `montage-planner.ts`, `montage-edl.ts`, `scripts/montage/montage_render.py analyze` |
| Кадры | Each `generate` scene gets one image from the existing image router (free providers), with one shared style line, so all shots match; people must be fully rendered | `lib/media/montage-pipeline.ts` → `routeImageGeneration` |
| Голос | ElevenLabs with word timings if `ELEVENLABS_API_KEY` is set, otherwise the Motion voices (Azure F0, Piper, Kokoro). For the user's own clips, captions come from Groq Whisper word timings (`GROQ_API_KEY`) | `montage-voice.ts`, `montage-transcribe.ts` |
| Монтаж | Python renderer draws every scene at the output size and 30 fps, one H.264 file per scene, then concat + sound | `scripts/montage/` |
| Проверка | Every frame is decoded; checks for size, fps, duration, blank frames, audio stream and loudness; MP4, SRT/VTT and preview are delivered | `montage_render.py verify` |

The planner (an LLM from the shared pool) only writes JSON. The schema is strict zod: allow-listed operations, bounded numbers, no unknown keys, never code. A repair pass drops missing uploads, clamps the total length, adds a hook in the first 1–2 s, varies consecutive camera moves and keeps Shorts cuts at 2–4 s. If no planner answers, or the request is a plain assembly of own material, the local template montage is used.

## Render rules (scripts/montage)

- Frames are drawn directly at the output size: 720×1280, 1280×720 or 720×720, at 30 fps.
- One encoded file per scene, all with the same size, fps and codec settings: H.264 veryfast, yuv420p, `-g 60`, same timescale.
- Each scene is written to `scene-NN-<hash>.tmp.mp4` and renamed only after FFmpeg exits 0.
- Scenes are joined with the concat demuxer and `-c copy`. Sound is added with `-c:v copy`, as AAC at 48 kHz, with `+faststart`.
- A transition lives inside the incoming scene's file: its first 0.3–0.5 s blend the outgoing shot, which keeps moving, with the new one. Changing a scene therefore re-draws it and the next scene, if that scene blends from it.
- The scene hash covers the scene, the previous scene (when blended), the look, captions, watermark, size and source file. A music-only change re-draws no scenes.
- A freeze frame without zoom is FFmpeg's `loop` filter in the clip decode. Speed, speed ramp and reverse are a time map over the decoded frames.
- Ken Burns is drawn with Skia float rectangles and linear sampling, sub-pixel and without zoompan jitter. A photo is pre-scaled once close to 1:1, so per-frame blits stay on Skia's fast path.

## Catalogue in the engine

- **Camera:** zoom in/out, pan in four directions, 2.5D parallax (sharp foreground over a slower blurred background), breathing, shake on impacts. Clips get speed, ramp, freeze and reverse.
- **Transitions:** cut, match cut, crossfade, dip to black or white, flash, zoom punch with zoom blur, whip with motion-blur echoes, slide, push, light leak.
- **Text:** glow headlines; kinetic words (scale pop); scale+blur reveal; lower thirds; badges; number counters; progress bar.
- **Captions:** word by word in TikTok style. They are big and outlined, the current word is highlighted, and they are grouped per scene. Timing comes from real voice timings: ElevenLabs alignment, Piper alignment, Whisper words, or an estimate from the voiced envelope. They sit in a safe zone: 62 % height on vertical, clear of the TikTok/Shorts UI.
- **Watermark:** text or logo, with configurable size, angle and opacity. It is tiled and drifts slowly so that crops do not remove it.
- **Sound:** original procedural score in six moods, with an exact ending. Beats are detected (spectral flux + autocorrelation) and cuts snap to them. Music is ducked under the voice; there is a whoosh on transitions, an impact on hits and a riser before a reveal. Bus compression, then two-pass loudnorm with a measured trim: −14 LUFS, true peak ≤ −1 dBTP. The user's clips get denoise (`afftdn`) and level matching; jump cuts come from `silencedetect`.
- **Look:** grades (teal-orange, cold space, warm, clean, mono, neon), vignette, grain, letterbox, particles (dust, sparks, snow, stars).
- **Formats:** 9:16, 16:9 and 1:1. Horizontal to vertical is a crop around the measured point of interest, or a blurred fill.

## API

`/api/montage`:

- `POST` takes `multipart/form-data` with `request`, `requestId` (UUID), optional `projectId` (for an edit) and `files`. It returns `202` with a job.
  - File types are checked by signature: JPEG, PNG, WebP, MP4/MOV, WebM. HEIC and anything else are refused.
  - Limits: 12 files, 15 MB per photo, 60 MB per video, 64 MB in total (`MALIK_MONTAGE_MAX_UPLOAD_MB`).
  - Signed-in accounts only; cross-site requests are refused.
- `GET ?job=` returns the stage, progress, queue position, notes and, when ready, the MP4, preview and SRT/VTT links plus the measured format.
- `DELETE ?job=` cancels the job.

Jobs share Motion's CPU slot, so one render runs per instance. A free plan gets one active job and a 3-minute pause between jobs. Clients poll; no HTTP request waits for a render. Projects (EDL, uploads, generated frames, voices, scene files) live under the media data directory in `montage/<id>` for 24 hours, owner-only.

## Delivery and honest limits

- With S3/R2 configured (`MEDIA_STORAGE_*`), the MP4 goes to the bucket at up to 40 MB, 720p.
- Without it, Render delivers at most ~0.9 MB per response (the bandwidth guard), so the renderer lowers the resolution and bitrate to fit. Long videos then look soft, but they play.
- Length: up to 90 s. Measured locally, see the report: rendering takes about 2–4× real time on a desktop CPU; plan for about 3–6× on Render starter.
- Voice: on Render without Azure F0, Piper or ElevenLabs keys, videos are built with captions and no voice, and the card says so.
- Locally, `MALIK_MONTAGE_SYSTEM_TTS=1` uses the OS voice (SAPI or espeak) for development only.

## Environment

| Variable | Purpose |
|---|---|
| `ELEVENLABS_API_KEY` (sync: false) | Optional narration with word timings |
| `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL_ID` | Optional voice and model |
| `GROQ_API_KEY` | Already used. Whisper word timings for captions of the user's own clips |
| `MALIK_MONTAGE_MAX_UPLOAD_MB` | Upload budget, default 64 |
| `MALIK_MONTAGE_ENABLED=0` | Kill switch |
| `MALIK_MONTAGE_PYTHON` | Development only (ignored in production): an absolute path to a Python with skia-python, numpy and imageio-ffmpeg |

## Tests

- `npm run test:montage`: routing (40+ phrases with and without attachments, questions, follow-ups), brief, strict EDL validation and repair, the local template, edits, upload signatures and API limits (auth, CSRF, size, count, ids, kill switch). It is part of `npm run build`.
- `npm run test:montage-render`: real renders through the Python runtime. It covers five scenes, every source type, voice, captions, −14 LUFS, no `.tmp.mp4` leftovers, a music change that re-draws nothing, a scene replacement that re-draws only two scenes, and refusal of a bad spec. The Render install script runs the same gate and enables Montage only if it passes (`.malik-motion/montage-ready`).
