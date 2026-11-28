# Malik Video Engine — CPU beta

Open /video-animation or use the link in the existing video studio. Authenticated free accounts can render a 5/10-second vertical MP4 using one of four procedural scenes. No paid video API. No arbitrary user-supplied Python is run. This is an independent Skia implementation inspired by the VORAYX workflow, not the full imported VORAYX archive or an LLM storyboard engine.

Build: npm run build cleans generated virtual environments before Next compilation and invokes the shared optional installer afterwards. The existing site remains available when dependencies cannot be installed. Manual: bash video-engine/install.sh. Renderer requires Linux Python, Skia, NumPy, bundled DejaVu font and imageio-ffmpeg. Smoke: use .malik-motion/bin/python video-engine/render.py --check with the shared GL library path (see Malik Motion CI).

Resource guard: 1 concurrent render per Node process, 45s timeout, 12 daily attempts per process and 2 per signed-in user. These are process-local safeguards, reset on restart; distributed persistent quotas and queue/storage are future work. CPU, RAM and hosting are not free at scale. Temporary outputs are removed and browser MP4 downloads are not persisted. No audio narration, AI storyboard generation, 30–120s output or photorealistic generation yet.
