"""Bounded editor: fixed local files, allow-listed demuxers and fixed filters."""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import imageio_ffmpeg


def main():
    spec = json.loads(Path(sys.argv[1]).read_text())
    output = Path(sys.argv[2])
    clips = spec["clips"]
    width, height = (540, 960) if spec["layout"] == "portrait" else (960, 540)
    duration = sum(clip["end"] - clip["start"] for clip in clips)
    rate = int(spec["maxBytes"] * 8 * .78 / duration)
    audio_rate = 0 if spec["mute"] else 48000
    video_rate = max(24000, rate - audio_rate)
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    base = [ffmpeg, "-nostdin", "-hide_banner", "-max_alloc", "100663296"]
    # Fit the displayed picture, not the stored pixel grid. Resetting the SAR
    # after fitting iw/ih would squeeze anamorphic footage. Use an even,
    # bounded size so the square-pixel encode also fits extreme input ratios.
    ratio = "if(gt(sar,0),dar,a)"
    # Seek to the prior keyframe and let the CFR filter choose the frame
    # active at time zero. FFmpeg's default accurate input seek discards that
    # earlier picture even if it is still on screen (e.g. a held slide).
    # Round a transition up to the first output frame at or after its time.
    shape = (f"fps=24:start_time=0:round=up,scale=w='max(2,2*round(min({width},{height}*{ratio})/2))':"
             f"h='max(2,2*round(min({height},{width}/{ratio})/2))',setsar=1,"
             f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p")

    def invoke(args, marker):
        result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if result.returncode:
            raise RuntimeError(marker)
        return result

    for i, clip in enumerate(clips):
        start, end = clip["start"], clip["end"]
        length = f"{end - start:.3f}"
        # Explicit demuxers avoid accepting arbitrary playlists as local uploads.
        # MOV external data references are explicitly disabled.
        demuxer = clip["format"]
        demux = ["-format_whitelist", demuxer, "-protocol_whitelist", "file",
                 "-probesize", "2097152", "-analyzeduration", "2000000",
                 "-f", demuxer]
        if demuxer == "mov":
            demux += ["-enable_drefs", "0"]
        filename = clip["name"]
        def inspect(path):
            info = subprocess.run([*base, "-v", "info", *demux, "-i", path],
                                  capture_output=True, text=True, errors="replace").stderr
            duration_match = re.search(r"^  Duration: (\d+):(\d+):(\d+\.\d+)", info, re.MULTILINE)
            return info, duration_match

        info, ts = inspect(filename)
        if not ts and demuxer == "matroska" and re.search(r"^  Duration: N/A", info, re.MULTILINE):
            # Live WebM (e.g. MediaRecorder) need not contain duration or cues.
            # Rebuild these by stream copy, never by decoding the full recording.
            # The public API caps source end at 180s and all inputs at 12 MiB.
            # Keep only the selected streams, then use the normal range checks
            # and seek path; do not invent a duration from the requested cut.
            seekable = f"seekable-{i}.mkv"
            invoke([*base, "-v", "error", "-xerror", "-y", *demux, "-i", filename,
                    "-map", "0:V:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1",
                    "-c", "copy", "-t", "181", "-f", "matroska", seekable], "EDIT_INPUT")
            filename = seekable
            info, ts = inspect(filename)
        if not ts:
            raise RuntimeError("EDIT_INPUT")
        if end > int(ts[1]) * 3600 + int(ts[2]) * 60 + float(ts[3]) + .03:
            raise RuntimeError("EDIT_RANGE")
        videos = [line for line in info.splitlines() if "Stream #" in line and "Video:" in line and "attached pic" not in line]
        resolution = re.search(r"\b(\d{2,5})x(\d{2,5})\b", videos[0]) if videos else None
        if not resolution or int(resolution[1]) * int(resolution[2]) > 3840 * 2160:
            raise RuntimeError("EDIT_INPUT")
        audio = re.search(r"^\s*Stream #[^\n]+Audio:", info, re.MULTILINE)
        trim = [*base, "-v", "error", "-xerror", "-y", "-threads", "1", *demux,
                "-noaccurate_seek", "-ss", f"{start:.3f}", "-i", filename]
        if not spec["mute"] and not audio:
            trim += ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]
        trim += ["-t", length, "-map", "0:V:0", "-map_metadata", "-1", "-map_chapters", "-1",
                 "-vf", shape, "-filter_threads", "1", "-c:v", "libx264", "-threads:v", "1",
                 "-preset", "veryfast", "-pix_fmt", "yuv420p", "-crf", "23",
                 "-maxrate", str(video_rate), "-bufsize", str(video_rate // 2)]
        if spec["mute"]:
            trim += ["-an"]
        else:
            # Keep the original audio clock but discard negative seek preroll.
            trim += ["-map", "0:a:0" if audio else "1:a:0", "-af", "atrim=start=0,apad",
                     "-ar", "48000", "-ac", "2", "-c:a", "aac", "-b:a", str(audio_rate)]
        trim += [f"cut-{i}.mp4"]
        invoke(trim, "EDIT_INPUT")

    if len(clips) == 1:
        # Remux for fast-start so the download/player gets the metadata first.
        args = ["-i", "cut-0.mp4"]
    else:
        Path("sequence.txt").write_text("".join(f"file cut-{i}.mp4\n" for i in range(len(clips))))
        args = ["-f", "concat", "-safe", "1", "-i", "sequence.txt"]
    invoke([*base, "-v", "error", "-y", *args, "-c", "copy", "-movflags", "+faststart", str(output)], "EDIT_RENDER")
    if not 1024 <= output.stat().st_size <= spec["maxBytes"]:
        raise RuntimeError("EDIT_SIZE")
    verified = invoke([*base, "-v", "error", "-xerror", "-threads", "1", "-i", str(output),
                       "-map", "0:v:0", "-progress", "pipe:1", "-f", "null", "-"], "EDIT_RENDER")
    actual = [int(frame) for frame in re.findall(rb"^frame=(\d+)", verified.stdout, re.MULTILINE)]
    if not actual or abs(actual[-1] - round(duration * 24)) > len(clips) + 1:
        raise RuntimeError("EDIT_RANGE")


if __name__ == "__main__":
    if hasattr(os, "nice"):
        os.nice(5)
    main()
