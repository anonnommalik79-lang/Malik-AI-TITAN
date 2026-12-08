# Malik Motion

In chat, request a video made with code or begin the prompt with `/motion`. Include the topic, duration, aspect, and whether to add narration, subtitles or music. The standalone `/procedural-video` page also supports manual storyboards. Both use the same bounded CPU slot as the legacy renderer.

## Audit and implementation

The original renderer already produced distinct animation frames and MP4 files, but the planner and render contract had no narration timing, the native Full HD mode only accepted portrait, and final verification did not enforce the requested audio and frame-rate contract. The new path carries those options from the chat brief through to the final file.

1. `lib/media/motion-brief.ts` resolves explicit aspect, speech language, caption mode and sound requests. `motion-storyboard.ts` uses the existing seven-provider free planning pool to build a validated program with shot weights, drawing operations, titles, camera keyframes and per-scene narration. A few known topics retain their labeled local storyboard on planner failure.
2. `motion-pipeline.ts`, `motion-queue.ts` and `motion-runtime.ts` stage the program in a per-job directory, keep the existing authorization and resource controls, and run a cancellable Python child process with an allowlisted environment. The interpreter accepts only the drawing and motion operations in the schema. User and model text cannot request arbitrary executable code, file access or network access.
3. `motion-voice.ts` and `scripts/procedural-video/motion_voice_worker.py` synthesize one consistent voice per job. `motion_audio.py` trims and fits complete utterances, attenuates music under speech and produces SRT, VTT and ASS from the rendered audio. With an aligned Piper model, karaoke uses real phoneme durations grouped into words. If timings cannot be preserved, it uses sentence cues. Cinematic and Shorts captions fade in and out.
4. `scripts/procedural-video/render.py` and `motion_timeline.py` stream individual Skia frames to FFmpeg. The renderer checks for repeating compositions, frozen sequences and accidental blank frames, decodes every delivered frame, and checks dimensions, frame rate, codec, pixel format and the audio stream. Replanning after failure is bounded.
5. `app/api/procedural-video/route.ts` reports the verified result. The media asset route delivers owner-scoped MP4 byte ranges and matching subtitle files. `chat-view.tsx` and `dashboard.tsx` show actual job stages, verified media dimensions and frame rate, and subtitle downloads in the existing card.

## Export and hosting

| Profile | Format | Duration |
| --- | --- | --- |
| Standard on Render | 16:9, 9:16, 1:1, 4:3, 21:9. The long edge is 768 or 960 px and the rate is 10–18 FPS, based on duration and byte budget. | 4–30 s |
| Native Full HD when enabled | 1920×1080 landscape or 1080×1920 portrait, drawn directly at full resolution, 15 FPS | 4–6 s |
| Local Studio with a larger file budget | Native Full HD, 24, 30 or 60 FPS. The benchmark uses 16:9, 30 FPS and an allowed budget of 15 MB. | Up to 60 s |

Native Full HD through the public API requires `MALIK_MOTION_HD=1`, at least 850,000 response bytes and sufficient available memory. The default response allowance is 900,000 bytes. The API rejects incompatible duration, aspect and FPS requests before rendering. The Studio profile runs through the trusted local renderer and is outside the public endpoint's budget.

The queue and rendered assets are scoped to the active Render instance. Replacing an ephemeral instance removes them. The existing temporary usage-counter fallback preserves local rate limits when persistent storage returns PostgreSQL `53000` or HTTP `402`. It does not recreate prior history or resume jobs across instances.

## Narration

- Azure Speech routes en-US, en-GB, ru-RU and kk-KZ to locale-specific male and female voices. It requires a verified F0 resource configured as `MALIK_MOTION_AZURE_TIER=F0`, `MALIK_MOTION_AZURE_REGION` and `MALIK_MOTION_AZURE_KEY`. The Kazakh voices are Aigul and Daulet. Both routes were tested with HTTP fixtures. [Voice availability](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support?tabs=text-to-speech), [Speech pricing](https://azure.microsoft.com/en-in/pricing/details/speech/).
- For a CPU-only deployment without a speech API, set `MALIK_MOTION_BUNDLED_RU=1` at build and runtime, then rebuild. Motion's existing postbuild script installs Piper, checksums and smoke-tests the pinned [Dmitri medium](https://huggingface.co/rhasspy/piper-voices/blob/a6a610ca99eea18a5730d7db5b46ad129b80d5ac/ru/ru_RU/dmitri/medium/MODEL_CARD) model. This adds Russian automatic/male speech, not a female voice. It does not require an API key or download models at runtime. Check `configuredNarrationLocales` at `GET /api/procedural-video` after deploying, and smoke-test a narrated render under the instance's memory limit.
- Piper uses an installed `<locale>-<female|male>.onnx` model and its `.onnx.json` config in `MALIK_MOTION_PIPER_DIR`. With an absolute `MALIK_MOTION_PIPER_PYTHON` path it can use a dedicated environment. Install the optional alignment dependencies for word timings and confirm the selected voice's redistribution terms. [Piper voice licensing](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/COMMERCIAL_USE.md).
- Kazakh Kokoro uses an installed `config.json`, `kokoro_kazakh.pth` and `km_m1.pt` in `MALIK_MOTION_KOKORO_KK_DIR`. It provides one local male voice and requires at least 1.8 GB of available process memory. `MALIK_MOTION_KOKORO_PYTHON` can point to its dedicated CPU PyTorch environment. [TilLabs Kazakh checkpoint](https://huggingface.co/TilLabs/kokoro-tts-kazakh).

If the requested language and voice are not configured, both queued and direct requests return `503 MOTION_VOICE_UNAVAILABLE` before starting a render or calling the storyboard model. An explicit female voice is never replaced with the bundled male voice. Configuration does not guarantee provider uptime: if synthesis or verification fails after admission, the job does not return a silent substitute. `GET /api/procedural-video` reports `configuredNarrationLocales` based on configuration.

AI-generated narration must cover the main shots. The planner checks the weighted timeline before synthesis, and it can repair an incomplete plan once. Short opening or closing shots may be intentionally quiet. Manual storyboards keep their explicitly entered narration. The chat labels the language only when the finished MP4 has a verified narration receipt and audio; background music by itself does not count.

The standalone Motion page keeps the previous export and download available during a new render and after a failed one. A valid new MP4 response replaces it. Object URLs are session-local; download a clip before leaving or reloading the page.

The storyboard schema also offers two lunar-only procedural subjects, `lunar_lander` and `lunar_astronaut`. They render the separate cabin and foil stage, landing gear, visor, suit, backpack and moving limbs as code, without downloading any assets. Visual proportions are stylized, not exact engineering imagery; see [NASA’s Apollo 11 press-kit illustrations](https://science.nasa.gov/wp-content/uploads/2023/09/Apollo_11.pdf#page=13) for the historical reference.

## Verification and reproduction

Run from the Next.js app directory. The route test needs the Skia environment, FFmpeg and FFprobe. It drives the real render, queue, auth boundary and downloads using local provider and account fixtures. `MALIK_MOTION_QA_OUTPUT` retains its output.

```sh
node --experimental-strip-types --no-warnings scripts/verify-motion-planner.mjs
node --experimental-strip-types --no-warnings --import ./scripts/ts-resolve.mjs --test scripts/verify-motion-voice.mjs scripts/verify-motion-resilience.mjs
npm run test:motion-render
npm run build
```

Use `scripts/procedural-video/benchmark_infinity.py --help` to reproduce the local matrix. Its authored programs isolate the rendering and speech engines from live model variability. Four 30-second clips used 1920×1080, 30 FPS, exactly 900 decoded frames and H.264/AAC. The three narrated files each had six verified subtitle cues. Twenty separate topics passed the standard 6-second profile. A matched standard-profile A/B produced byte-identical output. Under this single measurement, renderer wall time was 7.304 s before and 7.096 s after, and sampled peak memory was 162.4 MiB before and 101.5 MiB after. These are local observations.

Live provider response quality, automatic alternate-language tracks, durable cross-deploy project editing, partial-shot rerendering, and public 30-second Full HD require separate validation or implementation.
