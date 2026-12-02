# Malik Motion

In chat, request a video made with code or start the prompt with `/motion`. The standalone `/procedural-video` page also supports manual storyboards. Both use the same CPU slot as the legacy renderer.

Motion makes a validated animation program with a seven-provider free planning pool. It interprets the program in a separate Python child process with a per-job temporary directory and an allowlisted environment. The program can describe drawing operations, motion, camera and audio. It has no operations for filesystem access, network access, imports or Python evaluation.

If planning is unavailable, TON 618, magnetars, football, orbital motion, waveforms and product promos can use a labeled local storyboard. Other subjects require a usable AI response. Generated shots are sampled before encoding and can be replanned after a failed visual check. Fade now blends two real frames; wipe reveals the incoming picture rather than masking it with black. Timed titles use measured wrapping and a phone-safe area. FFmpeg decodes the complete output, checks the frame count and dimensions, and rejects isolated black or white frames before release.

Chat jobs use an authenticated status endpoint, a preview frame, a private MP4 and a bounded queue on one Render instance. The player uses the media asset endpoint with byte-range support. The encoder targets the host's existing response budget so full downloads work under the Render bandwidth guard. On the free instance, the renderer outputs vertical H.264/AAC up to 30 seconds, with resolution and bitrate limited by the video duration and delivery budget. Jobs and local media are lost when an ephemeral Render instance is replaced.

## Native 1080p portrait

The standard quality still targets 432×768 or 540×960 with 4–30 second clips. The separate native Full HD option draws each frame in Skia at **1080×1920**, then encodes and decodes it at **15 fps**. The software does not upscale the standard image or silently fall back to it. Landscape and 30-second 1080p are not supported by this option.

To make it available on a render instance that has enough CPU and memory, set `MALIK_MOTION_HD=1` and keep the response budget at **at least 850,000 bytes**. The default 900,000-byte cap and per-job render deadline remain unchanged. Leave HD disabled on instances that have not been load-tested. The cap keeps files playable but limits compression quality in high-detail scenes; HD here is a native-resolution mode, not a premium bitrate guarantee.

On a capable instance, choose native 1080p on `/procedural-video`, add “1080p” to a 4–6 second Motion request in chat (6 seconds if unspecified), or send `quality: "1080p"` in a POST. The public readiness response exposes `nativeHd`; ready job JSON exposes the verified `format`; direct MP4 responses expose `X-Motion-Resolution`.

`npm run build` installs the Skia environment after building the app. `GET /api/procedural-video` checks whether the installed runtime is available. From the Next app directory, run `npm run test:motion-render` with FFmpeg and FFprobe installed to exercise ten real MP4 outputs, the render queue and asset delivery. The test uses local provider and identity fixtures. Set `MALIK_MOTION_QA_OUTPUT` to retain the MP4 files and their checksums.

For a Shorts-style explainer, ask for a short opening hook, distinct visual beats and readable captions. The planner can compose polygon silhouettes, animated pointers, paths, camera framing and scene changes through the same validated schema, including constrained providers. A native top title leaves room for a separate in-scene caption. The evidence suite runs different non-template topics through the actual queue and MP4 renderer using storyboard fixtures; this is not a guarantee that a live planner can direct every subject or produce realistic footage.
