# Malik Motion

In chat, request a video made with code or start the prompt with `/motion`. The standalone `/procedural-video` page also supports manual storyboards. Both use the same CPU slot as the legacy renderer.

Motion makes a validated animation program with a seven-provider free planning pool. It interprets the program in a separate Python child process with a per-job temporary directory and an allowlisted environment. The program can describe drawing operations, motion, camera and audio. It has no operations for filesystem access, network access, imports or Python evaluation.

If planning is unavailable, TON 618, magnetars, football, orbital motion, waveforms and product promos can use a labeled local storyboard. Other subjects require a usable AI response. Generated shots are sampled before encoding and can be replanned after a failed visual check. FFmpeg then decodes the complete output and checks the frame count before release.

Chat jobs use an authenticated status endpoint, a preview frame, a private MP4 and a bounded queue on one Render instance. The player uses the media asset endpoint with byte-range support. The encoder targets the host's existing response budget so full downloads work under the Render bandwidth guard. On the free instance, the renderer outputs vertical H.264/AAC up to 30 seconds, with resolution and bitrate limited by the video duration and delivery budget. Jobs and local media are lost when an ephemeral Render instance is replaced.

`npm run build` installs the Skia environment after building the app. `GET /api/procedural-video` checks whether the installed runtime is available. From the Next app directory, run `npm run test:motion-render` with FFmpeg and FFprobe installed to exercise six real MP4 outputs, the render queue and asset delivery. The test uses local provider and identity fixtures. Set `MALIK_MOTION_QA_OUTPUT` to retain the MP4 files and their checksums.
