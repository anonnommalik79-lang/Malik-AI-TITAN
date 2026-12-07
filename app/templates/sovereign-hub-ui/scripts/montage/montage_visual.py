"""Malik Montage pictures: sources, camera, transitions and overlays.

All drawing happens at the output size on a Skia CPU surface. Costly looks
(scaled photos, blur fills, gradients, vignette, grain, glyph sprites) are
baked once per scene; a frame only blits rasters with translate/scale, which
is the fast path of this Skia build (see cinema_core).
"""
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
import skia

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "procedural-video"))
from cinema_core import (BOLD, LINEAR, REGULAR, baked, clamp01, color, ease_in_out, ease_out,  # noqa: E402
                         ease_out_back, fbm, fit_size, hexmix, image_from, measure, paint, rgb3, seg, sprite,
                         streak, text_image, wrap_words)

CUBIC = skia.SamplingOptions(skia.CubicResampler.Mitchell())
GRADES = {
    "teal_orange": ("FFB060", "1C8CA8", .07),
    "cold_space": ("9FC8FF", "2A3A8A", .08),
    "warm": ("FFB070", "B0603A", .07),
    "clean": ("FFFFFF", "D8E4F0", .03),
    "mono": ("FFFFFF", "202020", .0),
    "neon": ("FF3DA0", "35E8FF", .08),
}
MOVES = ("zoom_in", "zoom_out", "pan_left", "pan_right", "pan_up", "pan_down", "parallax", "breathe", "static")
TRANSITIONS = ("cut", "crossfade", "dip_black", "dip_white", "flash", "zoom_punch", "whip", "slide", "push",
               "light_leak", "match_cut")


# --------------------------------------------------------------- loading ----
def load_image(path, max_side=2600):
    """Decode a still, apply its EXIF orientation and cap its size."""
    data = skia.Data.MakeWithCopy(Path(path).read_bytes())
    img = skia.Image.MakeFromEncoded(data)
    if img is None:
        raise ValueError("MONTAGE_SOURCE: unsupported image")
    codec = skia.Codec.MakeFromData(data)
    origin = codec.getOrigin() if codec is not None and hasattr(codec, "getOrigin") else None
    turns = {getattr(skia.EncodedOrigin, "kRightTop_EncodedOrigin", None): 90,
             getattr(skia.EncodedOrigin, "kBottomRight_EncodedOrigin", None): 180,
             getattr(skia.EncodedOrigin, "kLeftBottom_EncodedOrigin", None): 270}.get(origin, 0)
    w, h = img.width(), img.height()
    k = min(1., max_side / max(w, h))
    sw, sh = w * k, h * k
    ow, oh = (sh, sw) if turns in (90, 270) else (sw, sh)

    def draw(c, iw, ih):
        c.translate(iw / 2, ih / 2)
        c.rotate(turns)
        c.drawImageRect(img, skia.Rect.MakeXYWH(-sw / 2, -sh / 2, sw, sh), CUBIC, None)
    return baked(ow, oh, draw)


def interest_point(img):
    """Centre of visual interest: edges, saturation and skin tones on a small proxy."""
    small = baked(96, max(16, int(96 * img.height() / img.width())), lambda c, w, h: c.drawImageRect(img, skia.Rect.MakeWH(w, h), LINEAR, None))
    arr = small.toarray(colorType=skia.ColorType.kRGBA_8888_ColorType).astype(np.float32) / 255
    rgb = arr[..., :3]
    gray = rgb.mean(-1)
    gy, gx = np.gradient(gray)
    edges = np.hypot(gx, gy)
    sat = rgb.max(-1) - rgb.min(-1)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    skin = ((r > .35) & (r > g) & (g > b) & (r - b > .08)).astype(np.float32)
    weight = edges * 3 + sat * .6 + skin * .9 + 1e-4
    h, w = weight.shape
    yy, xx = np.mgrid[:h, :w].astype(np.float32)
    cx = float((weight * xx).sum() / weight.sum() / max(1, w - 1))
    cy = float((weight * yy).sum() / weight.sum() / max(1, h - 1))
    return min(.75, max(.25, cx)), min(.7, max(.3, cy))


# ---------------------------------------------------------------- camera ----
def camera_curve(move, strength, u, t, shakes=()):
    """(zoom, pan_x, pan_y) with pan in [-1, 1] of the available margin."""
    e = ease_in_out(u) if 0 <= u <= 1 else (u if u < 0 else 1 + (u - 1) * .6)
    s = max(.02, min(.35, strength))
    z, px, py = 1.0, 0., 0.
    if move == "zoom_in":
        z = 1 + s * e
    elif move == "zoom_out":
        z = 1 + s * (1 - e)
    elif move == "pan_left":
        z, px = 1 + s * .7, lerp_(.85, -.85, e)
    elif move == "pan_right":
        z, px = 1 + s * .7, lerp_(-.85, .85, e)
    elif move == "pan_up":
        z, py = 1 + s * .7, lerp_(.85, -.85, e)
    elif move == "pan_down":
        z, py = 1 + s * .7, lerp_(-.85, .85, e)
    elif move == "parallax":
        z, px = 1 + s * .5 + s * .3 * e, lerp_(-.5, .5, e)
    elif move == "breathe":
        z = 1 + s * .45 + s * .2 * math.sin(t * 1.1)
    else:
        z = 1 + s * .2
    # Subtle hand-held breathing on every move except a static lock-off.
    if move != "static":
        px += .04 * math.sin(t * .9) + .02 * math.sin(t * 2.3)
        py += .04 * math.sin(t * .7 + 1) + .02 * math.sin(t * 1.9)
    sx = sy = 0.
    for at in shakes:
        d = t - at
        if 0 <= d < .45:
            k = math.exp(-d * 9) * 14
            sx += k * math.sin(d * 75)
            sy += k * math.cos(d * 61)
    return z, px, py, sx, sy


def lerp_(a, b, t):
    return a + (b - a) * t


# --------------------------------------------------------------- sources ----
class PhotoLayer:
    """A still photo with Ken Burns, cover/blur-fill/smart crop and 2.5D parallax."""

    def __init__(self, path, width, height, fit="smart"):
        self.W, self.H = width, height
        src = load_image(path)
        self.focus = interest_point(src)
        aspect_src = src.width() / src.height()
        aspect_out = width / height
        self.fit = fit
        if fit == "smart" and abs(math.log(aspect_src / aspect_out)) > .45:
            self.fit = "blur_fill"
        margin = 1.1  # close to 1:1 keeps the per-frame blit on the fast path
        if self.fit == "blur_fill":
            # Contained foreground over its own blurred, darkened cover.
            k = min(width / src.width(), height / src.height()) * 1.06
            self.fg = baked(src.width() * k, src.height() * k, lambda c, w, h: c.drawImageRect(src, skia.Rect.MakeWH(w, h), CUBIC, None))
            kb = max(width / src.width(), height / src.height()) * 1.06
            bw, bh = src.width() * kb, src.height() * kb

            def blur(c, w, h):
                p = skia.Paint(ImageFilter=skia.ImageFilters.Blur(10, 10))
                c.drawImageRect(src, skia.Rect.MakeWH(w, h), LINEAR, p)
                c.drawRect(skia.Rect.MakeWH(w, h), paint("000000", 95))
            self.bg = baked(bw, bh, blur)
            self.bg_size = (src.width() * kb, src.height() * kb)
            sw, sh = self.fg.width() * 1.1, self.fg.height() * 1.1
            soft = sprite("000000", 64, 1.2, 0, .7)
            self.shadow = baked(sw, sh, lambda c, w, h: c.drawImageRect(soft, skia.Rect.MakeWH(w, h), LINEAR, None))
        else:
            k = max(width / src.width(), height / src.height()) * margin
            k = min(k, 1.0) if src.width() * k > 4000 else k
            self.img = baked(src.width() * k, src.height() * k, lambda c, w, h: c.drawImageRect(src, skia.Rect.MakeWH(w, h), CUBIC, None))
            self.cover = max(width / self.img.width(), height / self.img.height())

    def draw(self, c, move, strength, u, t, shakes=()):
        W, H = self.W, self.H
        z, px, py, sx, sy = camera_curve(move, strength, u, t, shakes)
        if self.fit == "blur_fill":
            bw, bh = self.bg_size
            zb = 1.04 + (z - 1) * .25
            c.drawImageRect(self.bg, skia.Rect.MakeXYWH(W / 2 - bw * zb / 2 - px * 20 + sx * .4, H / 2 - bh * zb / 2 - py * 20 + sy * .4, bw * zb, bh * zb), LINEAR, None)
            fw, fh = self.fg.width() * z / 1.06, self.fg.height() * z / 1.06
            cx, cy = W / 2 + px * W * .03 + sx, H / 2 + py * H * .02 + sy
            c.drawImageRect(self.shadow, skia.Rect.MakeXYWH(cx - fw * .55, cy - fh * .55 + 12, fw * 1.1, fh * 1.1), LINEAR, None)
            c.drawImageRect(self.fg, skia.Rect.MakeXYWH(cx - fw / 2, cy - fh / 2, fw, fh), LINEAR, None)
            return
        k = self.cover * z
        dw, dh = self.img.width() * k, self.img.height() * k
        fx, fy = self.focus
        # Centre the point of interest, clamp to cover, then pan inside the margin.
        x = W / 2 - fx * dw
        y = H / 2 - fy * dh
        x = min(0., max(W - dw, x))
        y = min(0., max(H - dh, y))
        mx, my = (dw - W) / 2, (dh - H) / 2
        x += px * mx * .9
        y += py * my * .9
        x = min(0., max(W - dw, x)) + sx
        y = min(0., max(H - dh, y)) + sy
        c.drawImageRect(self.img, skia.Rect.MakeXYWH(x, y, dw, dh), LINEAR, None)


class VideoLayer:
    """Frames of an uploaded clip, pre-fitted to the output by FFmpeg, sampled on a time map."""

    def __init__(self, ffmpeg, path, width, height, start, end, folder, fit="smart", focus_x=.5, fps=30,
                 freeze=None):
        self.W, self.H = width, height
        folder = Path(folder)
        folder.mkdir(parents=True, exist_ok=True)
        if fit == "blur_fill":
            vf = (f"split=2[a][b];[a]scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height},"
                  f"boxblur=20:2,eq=brightness=-0.08[bg];[b]scale={width}:{height}:force_original_aspect_ratio=decrease[fg];"
                  f"[bg][fg]overlay=(W-w)/2:(H-h)/2")
        else:
            # Cover crop centred on the measured point of interest.
            vf = (f"scale={width}:{height}:force_original_aspect_ratio=increase,"
                  f"crop={width}:{height}:(iw-{width})*{focus_x:.3f}:(ih-{height})/2")
        if freeze:
            # A still hold without zoom: repeat one decoded frame with FFmpeg's loop filter.
            hold = max(1, int(round(freeze["hold"] * fps)))
            at = max(0, int(round((freeze["at"] - start) * fps)))
            vf += f",loop=loop={hold}:size=1:start={at}"
        vf += f",fps={fps}"
        cmd = [ffmpeg, "-v", "error", "-nostdin", "-ss", f"{start:.3f}", "-t", f"{max(.1, end - start):.3f}", "-i", str(path),
               "-filter_complex" if fit == "blur_fill" else "-vf", vf, "-an", "-q:v", "3", "-threads", "1", str(folder / "f%05d.jpg")]
        subprocess.run(cmd, check=True, capture_output=True, timeout=120)
        self.frames = sorted(folder.glob("f*.jpg"))
        if not self.frames:
            raise ValueError("MONTAGE_SOURCE: no frames decoded")
        self.cache = (None, None)

    def frame(self, index):
        index = max(0, min(len(self.frames) - 1, index))
        if self.cache[0] != index:
            data = skia.Data.MakeWithCopy(self.frames[index].read_bytes())
            self.cache = (index, skia.Image.MakeFromEncoded(data).makeRasterImage())
        return self.cache[1]

    def draw(self, c, source_time, fps, move, strength, u, t, shakes=()):
        img = self.frame(int(source_time * fps))
        z, px, py, sx, sy = camera_curve(move if move in ("zoom_in", "zoom_out", "breathe", "static") else "static", min(strength, .1), u, t, shakes)
        W, H = self.W, self.H
        dw, dh = W * z, H * z
        c.drawImageRect(img, skia.Rect.MakeXYWH(W / 2 - dw / 2 + sx, H / 2 - dh / 2 + sy, dw, dh), LINEAR, None)


class TitleLayer:
    """Designed background for title cards: drifting light, gradient and sweep."""

    def __init__(self, width, height, colors, seed=1, kind="glow"):
        self.W, self.H = width, height
        cols = (list(colors) + ["0A0B14", "4C5BFF", "B44CFF", "2FD6C8"])[:4]
        self.kind = kind
        self.base = cols[0]
        top, bottom = hexmix(cols[0], "000000", .15), hexmix(cols[0], "000000", .55)
        ys = np.linspace(0, 1, 256, dtype=np.float32)
        a, b = np.array(rgb3(top), np.float32) / 255, np.array(rgb3(bottom), np.float32) / 255
        arr = np.ones((256, 4, 4), np.float32)
        arr[..., :3] = (a * (1 - ys[:, None]) + b * ys[:, None])[:, None, :]
        self.bg = image_from(arr)
        self.blobs = [sprite(col, 128, 1.5, 0, .8) for col in cols[1:]]
        rng = np.random.default_rng(seed)
        self.paths = [(rng.random() * 6.28, .2 + rng.random() * .25, .12 + rng.random() * .18) for _ in self.blobs]
        self.sweep = streak("FFFFFF", 256, 64)
        if kind == "space":
            def stars(c, w, h):
                for _ in range(420):
                    c.drawCircle(rng.random() * w, rng.random() * h, .4 + rng.random() ** 3 * 1.4, paint("E6EEFF", 60 + rng.random() * 195))
            self.stars = baked(width * 1.1, height * 1.1, stars)
        else:
            self.stars = None

    def draw(self, c, u, t):
        W, H = self.W, self.H
        c.drawImageRect(self.bg, skia.Rect.MakeWH(W, H), LINEAR, None)
        if self.stars is not None:
            c.drawImageRect(self.stars, skia.Rect.MakeXYWH(-W * .05 - t * 3, -H * .05, W * 1.1, H * 1.1), LINEAR, None)
        side = max(W, H)
        for img, (ph, rx, ry) in zip(self.blobs, self.paths):
            x = W * (.5 + rx * math.sin(t * .35 + ph))
            y = H * (.45 + ry * math.cos(t * .28 + ph * 1.3))
            s = side * (.95 + .12 * math.sin(t * .5 + ph))
            p = skia.Paint()
            p.setAlphaf(.55 if self.kind != "space" else .35)
            c.drawImageRect(img, skia.Rect.MakeXYWH(x - s / 2, y - s / 2, s, s), LINEAR, p)
        x = (t * .22 % 1.6 - .3) * W
        p = skia.Paint()
        p.setAlphaf(.1)
        c.drawImageRect(self.sweep, skia.Rect.MakeXYWH(x - W * .4, H * .3, W * .8, H * .16), LINEAR, p)


# ------------------------------------------------------------- overlays ----
class Look:
    """Grade, vignette, grain and letterbox baked at output size."""

    def __init__(self, width, height, grade="teal_orange", vignette=.5, grain=.035, letterbox=False, seed=3):
        self.W, self.H = width, height
        warm, cool, tint = GRADES.get(grade, GRADES["teal_orange"])
        h, w = height, width
        yy, xx = np.mgrid[:h, :w].astype(np.float32)
        nx, ny = (xx / w - .5) * (1.2 if width < height else 1.0), (yy / h - .5) * (1.0 if width < height else 1.2)
        r = np.hypot(nx, ny)
        a = np.clip((r - .3) / .6, 0, 1) ** 1.8 * vignette
        tone = np.clip(ny + .5, 0, 1)[..., None]
        tint_rgb = (np.array(rgb3(warm), np.float32) * (1 - tone) + np.array(rgb3(cool), np.float32) * tone) / 255
        alpha = np.clip(a + tint, 0, 1)
        rgb = tint_rgb * (tint / np.maximum(alpha, max(tint, 1e-3)))[..., None]
        self.overlay = image_from(np.concatenate([rgb, alpha[..., None]], -1))
        self.grain = []
        if grain > 0:
            rng = np.random.default_rng(seed)
            for _ in range(3):
                g = rng.random((height, width), np.float32)
                arr = np.zeros((height, width, 4), np.float32)
                arr[..., :3] = (g > .5)[..., None].astype(np.float32)
                arr[..., 3] = np.abs(g - .5) * 2 * grain
                self.grain.append(image_from(arr))
        self.letterbox = letterbox

    def draw(self, c, frame_index):
        W, H = self.W, self.H
        # Full-resolution overlays drawn 1:1 stay on the blitter fast path (~1 ms).
        c.drawImage(self.overlay, 0, 0)
        if self.grain:
            c.drawImage(self.grain[(frame_index // 2) % len(self.grain)], 0, 0)
        if self.letterbox:
            bar = H * .1 if W < H else H * .085
            c.drawRect(skia.Rect.MakeWH(W, bar), paint("000000"))
            c.drawRect(skia.Rect.MakeXYWH(0, H - bar, W, bar), paint("000000"))


class SceneText:
    """Kinetic titles: glow headline, word pop, lower third, badge, counter, progress bar."""

    def __init__(self, spec, width, height, accent="FFD400"):
        self.W, self.H = width, height
        self.title = (spec.get("title") or "").strip()
        self.subtitle = (spec.get("subtitle") or "").strip()
        self.style = spec.get("style") or "glow"
        self.position = spec.get("position") or "center"
        self.counter = spec.get("counter")
        self.accent = accent
        self.items, self.subs = [], []
        self.ready = False

    def _y(self):
        return {"top": self.H * .2, "center": self.H * .44, "bottom": self.H * .66}[self.position]

    def bake(self):
        if self.ready:
            return
        self.ready = True
        W, H, st = self.W, self.H, self.style
        base = min(W, H)
        if self.title:
            if st == "kinetic":
                size = base * .105
                lines = wrap_words(self.title, size, W * .84, BOLD, 0, 3)
                size = fit_size(lines, size, W * .84, BOLD)
                y0 = self._y() - (len(lines) - 1) * size * .58
                total = sum(len(line.split()) for line in lines)
                n = 0
                for li, line in enumerate(lines):
                    font = skia.Font(BOLD, size)
                    words = line.split()
                    gap = font.measureText(" ")
                    width = sum(font.measureText(w) for w in words) + gap * (len(words) - 1)
                    x = W / 2 - width / 2
                    for word in words:
                        n += 1
                        col = self.accent if n == total and total > 1 else "FFFFFF"
                        img, iw, ih, baseline, pad = text_image(word, size, col, BOLD, 0, .8, None, 1)
                        self.items.append((img, x - pad, y0 + li * size * 1.16 - baseline, iw, ih, n - 1))
                        x += font.measureText(word) + gap
                self.n = max(1, n)
            else:
                upper = st in ("glow", "badge")
                text = self.title.upper() if upper else self.title
                tracking = .12 if upper else 0
                size = base * (.085 if st == "glow" else .066 if st == "lower_third" else .072)
                lines = wrap_words(text, size, W * .84, BOLD, tracking, 2)
                size = fit_size(lines, size, W * .84, BOLD, tracking)
                y0 = self._y() - (len(lines) - 1) * size * .6
                for li, line in enumerate(lines):
                    img, iw, ih, baseline, pad = text_image(line, size, "FFFFFF", BOLD, tracking, .75,
                                                             self.accent if st == "glow" else None, 1)
                    x = W * .1 - pad if st == "lower_third" else W / 2 - (iw - 2 * pad) / 2 - pad
                    self.items.append((img, x, y0 + li * size * 1.2 - baseline, iw, ih, li))
                self.n = max(1, len(lines))
                self.size = size
                self.top = y0 - size
                self.bottom = y0 + (len(lines) - 1) * size * 1.2 + size * .35
        if self.subtitle:
            size = base * .04
            lines = wrap_words(self.subtitle, size, W * .8, REGULAR, .03, 2)
            size = fit_size(lines, size, W * .8, REGULAR, .03, 14)
            y = (getattr(self, "bottom", self._y()) + size * 1.5)
            for li, line in enumerate(lines):
                img, iw, ih, baseline, pad = text_image(line, size, "E8ECF4", REGULAR, .03, .75, None, 1)
                x = W * .1 - pad if st == "lower_third" else W / 2 - (iw - 2 * pad) / 2 - pad
                self.subs.append((img, x, y + li * size * 1.35 - baseline, iw, ih))
        self.font = skia.Font(BOLD, base * .16)

    def draw(self, c, local, duration):
        if not self.title and not self.subtitle and not self.counter:
            return
        self.bake()
        u = local / max(.1, duration)
        out = 1 - seg(local, duration - .3, duration - .05)
        if out <= 0:
            return
        st = self.style
        if self.counter:
            frm, to = float(self.counter.get("from", 0)), float(self.counter.get("to", 100))
            v = frm + (to - frm) * ease_out(seg(u, .05, .7))
            label = (f"{v:,.0f}".replace(",", " ")) + str(self.counter.get("suffix", ""))
            w = self.font.measureText(label)
            y = self.H * .4
            c.drawString(label, self.W / 2 - w / 2 + 3, y + 4, self.font, paint("000000", 140 * out))
            c.drawString(label, self.W / 2 - w / 2, y, self.font, paint(self.accent, 255 * out))
        for img, x, y, iw, ih, order in self.items:
            if st == "kinetic":
                start = .04 + .4 * order / self.n
                g = seg(u, start, start + .14)
                if g <= 0:
                    continue
                k = ease_out_back(g, 2.0)
                draw_box(c, img, x + iw / 2, y + ih / 2 + 22 * (1 - ease_out(g)), iw * k, ih * k, min(1, g * 2.5) * out)
            elif st == "glow":
                e = ease_out(seg(u, .04 + order * .07, .34 + order * .07))
                k = 1.08 - .08 * e  # scale + blur-like reveal: settle from slightly large and soft
                if e > 0:
                    if e < .9:
                        draw_box(c, img, x + iw / 2, y + ih / 2, iw * (k + .06), ih * (k + .06), e * .35 * out)
                    draw_box(c, img, x + iw / 2, y + ih / 2, iw * k, ih * k, e * out)
            elif st == "lower_third":
                e = ease_out(seg(u, .1 + order * .06, .36 + order * .06))
                draw_box(c, img, x + iw / 2 - 36 * (1 - e), y + ih / 2, iw, ih, e * out)
            elif st == "badge":
                e = ease_out_back(seg(u, .05, .3), 1.6)
                if e > 0:
                    pad = self.size * .45
                    rect = skia.Rect.MakeXYWH(x + pad * .2, y + ih * .14, iw - pad * .4, ih * .72)
                    c.drawRoundRect(rect, ih * .2, ih * .2, paint(self.accent, 235 * min(1, e) * out))
                    draw_box(c, img, x + iw / 2, y + ih / 2, iw * e, ih * e, min(1, e) * out)
            else:
                e = ease_out(seg(u, .05 + order * .07, .32 + order * .07))
                draw_box(c, img, x + iw / 2, y + ih / 2 + 18 * (1 - e), iw, ih, e * out)
        if st == "lower_third" and self.items:
            e = ease_out(seg(u, .04, .28))
            c.drawRect(skia.Rect.MakeXYWH(self.W * .07, self.top, max(1., self.W * .012), (self.bottom - self.top + len(self.subs) * self.size * .7) * e), paint(self.accent, 255 * out))
        for li, (img, x, y, iw, ih) in enumerate(self.subs):
            e = ease_out(seg(u, .3 + li * .06, .55 + li * .06))
            draw_box(c, img, x + iw / 2, y + ih / 2 + 10 * (1 - e), iw, ih, e * out)


def draw_box(c, img, cx, cy, w, h, alpha):
    if alpha <= .004 or w <= 0 or h <= 0:
        return
    p = None
    if alpha < .999:
        p = skia.Paint()
        p.setAlphaf(alpha)
    c.drawImageRect(img, skia.Rect.MakeXYWH(cx - w / 2, cy - h / 2, w, h), LINEAR, p)


class Captions:
    """Word-by-word TikTok captions: large, outlined, the current word highlighted."""

    def __init__(self, words, width, height, style="tiktok", highlight="FFD400", position="bottom", breaks=()):
        self.W, self.H = width, height
        self.breaks = set(breaks)
        self.style = style
        self.highlight = highlight
        vertical = height > width
        # Safe zone: above TikTok/Shorts UI (bottom ~20%) and clear of the right rail.
        self.y = height * ((.62 if vertical else .8) if position == "bottom" else .5)
        self.max_w = width * (.74 if vertical else .7)
        base = min(width, height)
        self.size = base * (.075 if style == "tiktok" else .05)
        self.words = words  # [(start, end, word)]
        self.groups = self._group()
        self.cache = {}

    def _group(self):
        groups, current = [], []
        limit = 3 if self.style == "tiktok" else 7
        for k, w in enumerate(self.words):
            if current and (w[0] - current[-1][1] > .25 or w[0] in self.breaks):
                groups.append(current)
                current = []
            current.append(w)
            if len(current) >= limit or w[2].rstrip().endswith((".", "!", "?", ",", "…")):
                groups.append(current)
                current = []
        if current:
            groups.append(current)
        return groups

    def _img(self, text, col):
        key = (text, col)
        if key not in self.cache:
            word = text.upper() if self.style == "tiktok" else text
            size = self.size
            if measure(word, size) > self.max_w:
                size *= self.max_w / measure(word, size)
            font = skia.Font(BOLD, size)
            ascent = -font.getMetrics().fAscent
            descent = font.getMetrics().fDescent
            stroke = size * (.16 if self.style == "tiktok" else .1)
            tw = font.measureText(word)

            def draw(cv, iw, ih):
                y = stroke + ascent
                o = skia.Paint(Color=skia.Color(0, 0, 0), AntiAlias=True, Style=skia.Paint.kStroke_Style, StrokeWidth=stroke * 2)
                o.setStrokeJoin(skia.Paint.kRound_Join)
                sh = skia.Paint(Color=skia.Color(0, 0, 0, 120), AntiAlias=True, MaskFilter=skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, size * .08))
                cv.drawString(word, stroke, y + size * .06, font, sh)
                cv.drawString(word, stroke, y, font, o)
                cv.drawString(word, stroke, y, font, paint(col))
            img = baked(tw + stroke * 2, ascent + descent + stroke * 2, draw)
            self.cache[key] = (img, tw + stroke * 2, ascent + descent + stroke * 2, stroke)
        return self.cache[key]

    def draw(self, c, t):
        for group in self.groups:
            if group[0][0] - .05 <= t <= group[-1][1] + .12:
                active = next((i for i, w in enumerate(group) if w[0] <= t < w[1]), len(group) - 1 if t >= group[-1][1] else 0)
                imgs = [self._img(w[2], self.highlight if i == active and self.style == "tiktok" else "FFFFFF") for i, w in enumerate(group)]
                gap = self.size * .28
                rows, row, width = [], [], 0
                for img in imgs:
                    if row and width + img[1] - img[3] * 2 + gap > self.max_w:
                        rows.append((row, width))
                        row, width = [], 0
                    row.append(img)
                    width += img[1] - img[3] * 2 + (gap if len(row) > 1 else 0)
                rows.append((row, width))
                pop = ease_out_back(seg(t, group[0][0] - .05, group[0][0] + .12), 1.8)
                y = self.y - (len(rows) - 1) * self.size * .62
                for row, width in rows:
                    x = self.W / 2 - width / 2
                    for (img, iw, ih, stroke), w in zip(row, group):
                        k = pop
                        cx = x + (iw - stroke * 2) / 2
                        draw_box(c, img, cx, y, iw * k, ih * k, min(1, pop * 1.4))
                        x += iw - stroke * 2 + gap
                    y += self.size * 1.24
                return


class Watermark:
    """Logo or text mark; size, angle and opacity are configurable; tiled to resist re-uploads."""

    def __init__(self, spec, width, height, logo_path=None):
        self.W, self.H = width, height
        self.opacity = max(.08, min(.9, float(spec.get("opacity", .3))))
        self.size = max(.08, min(.5, float(spec.get("size", .22))))
        self.angle = max(-60., min(60., float(spec.get("angle", -18))))
        self.position = spec.get("position") or "tile"
        text = (spec.get("text") or "").strip()[:40]
        span = width * self.size

        def mark(cv, iw, ih):
            cv.translate(iw / 2, ih / 2)
            cv.rotate(self.angle)
            if logo_path:
                logo = load_image(logo_path, 600)
                k = span / logo.width()
                cv.drawImageRect(logo, skia.Rect.MakeXYWH(-span / 2, -logo.height() * k / 2, span, logo.height() * k), CUBIC, None)
            else:
                size = span / max(1, len(text)) * 1.7
                font = skia.Font(BOLD, min(size, span * .4))
                tw = font.measureText(text)
                o = skia.Paint(Color=skia.Color(0, 0, 0, 150), AntiAlias=True, Style=skia.Paint.kStroke_Style, StrokeWidth=font.getSize() * .12)
                cv.drawString(text, -tw / 2, font.getSize() * .35, font, o)
                cv.drawString(text, -tw / 2, font.getSize() * .35, font, paint("FFFFFF"))
        side = span * 1.5
        self.img = baked(side, side, mark) if (text or logo_path) else None
        self.side = side

    def draw(self, c, t):
        if self.img is None:
            return
        p = skia.Paint()
        p.setAlphaf(self.opacity)
        if self.position == "tile":
            step_x, step_y = self.W * .55, self.H * .3
            drift = (t * 6) % step_x
            y = -self.side * .2
            row = 0
            while y < self.H + self.side:
                x = -self.side * .3 + (row % 2) * step_x * .5 - drift
                while x < self.W + self.side:
                    c.drawImageRect(self.img, skia.Rect.MakeXYWH(x, y, self.side, self.side), LINEAR, p)
                    x += step_x
                y += step_y
                row += 1
        elif self.position == "corner":
            s = self.side * .7
            c.drawImageRect(self.img, skia.Rect.MakeXYWH(self.W - s - self.W * .04, self.H * .05, s, s), LINEAR, p)
        else:
            c.drawImageRect(self.img, skia.Rect.MakeXYWH(self.W / 2 - self.side / 2, self.H / 2 - self.side / 2, self.side, self.side), LINEAR, p)


class Particles:
    def __init__(self, kind, width, height, seed=5):
        self.kind, self.W, self.H = kind, width, height
        rng = np.random.default_rng(seed)
        n = {"dust": 40, "sparks": 34, "snow": 80, "stars": 46}.get(kind, 0)
        self.p = rng.random((n, 5))
        tint = {"dust": "FFF2D8", "sparks": "FFC46A", "snow": "F4F8FF", "stars": "EAF2FF"}.get(kind, "FFFFFF")
        self.sprite = sprite(tint, 64, 2 if kind != "sparks" else 1.3, .25 if kind in ("sparks", "stars") else 0)
        self.paint = skia.Paint()

    def draw(self, c, t):
        W, H, base = self.W, self.H, min(self.W, self.H)
        for a, b, cc, d, f in self.p:
            k = self.kind
            if k == "dust":
                x, y = (a * W + math.sin(t * .3 + f * 9) * 24) % W, (b * H - t * 10 * (.3 + cc)) % H
                s, al = base * (.004 + .012 * d * d), .15 + .45 * d
            elif k == "sparks":
                life = (b + t * (.3 + .4 * cc)) % 1
                x, y = a * W + math.sin(t * 2 + f * 9) * 16, H * (1.02 - life * 1.05)
                s, al = base * (.006 + .01 * d), math.sin(math.pi * life)
            elif k == "snow":
                x, y = (a * W + math.sin(t * .8 + f * 9) * 18) % W, (b * H + t * (30 + 50 * d)) % H
                s, al = base * (.005 + .012 * d * d), .5 + .5 * d
            else:
                x, y = a * W, b * H
                s, al = base * (.005 + .008 * d), max(0., math.sin(t * (1 + 2 * cc) + f * 9)) ** 3
            self.paint.setAlphaf(max(0., min(1., al)))
            c.drawImageRect(self.sprite, skia.Rect.MakeXYWH(x - s / 2, y - s / 2, s, s), LINEAR, self.paint)


class Progress:
    def __init__(self, width, height, accent):
        self.W, self.H, self.accent = width, height, accent

    def draw(self, c, t, total):
        h = max(3., self.H * .005)
        c.drawRect(skia.Rect.MakeXYWH(0, 0, self.W, h), paint("FFFFFF", 50))
        c.drawRect(skia.Rect.MakeXYWH(0, 0, self.W * clamp01(t / total), h), paint(self.accent))


# ------------------------------------------------------------ transitions ----
class Transition:
    """Blend the incoming frame (already on `dst`) with the outgoing one inside one scene file."""

    def __init__(self, width, height):
        self.W, self.H = width, height
        self.black = image_from(np.array([[[0, 0, 0, 1.]]], np.float32))
        self.white = image_from(np.array([[[1, 1, 1, 1.]]], np.float32))
        self.leak = sprite("FFB070", 128, 1.2, 0, .95)
        self.leak2 = sprite("FF5E8A", 128, 1.4, 0, .8)

    def overlay(self, c, img, alpha):
        if alpha > .004:
            p = skia.Paint()
            p.setAlphaf(min(1., alpha))
            c.drawImageRect(img, skia.Rect.MakeWH(self.W, self.H), LINEAR, p)

    def compose(self, c, kind, v, outgoing, incoming):
        """v in [0,1]; outgoing/incoming are raster snapshots of the two scenes."""
        W, H = self.W, self.H
        e = ease_in_out(v)
        p = skia.Paint()

        def img_at(img, x, y, k=1., alpha=1.):
            if alpha <= .004:
                return
            q = None
            if alpha < .999:
                q = skia.Paint()
                q.setAlphaf(alpha)
            c.drawImageRect(img, skia.Rect.MakeXYWH(x + W * (1 - k) / 2, y + H * (1 - k) / 2, W * k, H * k), LINEAR, q)
        if kind in ("cut", "match_cut"):
            img_at(incoming, 0, 0)
        elif kind == "crossfade":
            img_at(outgoing, 0, 0)
            img_at(incoming, 0, 0, 1, e)
        elif kind in ("dip_black", "dip_white"):
            cover = self.black if kind == "dip_black" else self.white
            if v < .5:
                img_at(outgoing, 0, 0)
                self.overlay(c, cover, ease_in_out(v * 2) * .8)
            else:
                img_at(incoming, 0, 0)
                self.overlay(c, cover, ease_in_out((1 - v) * 2) * .8)
        elif kind == "flash":
            img_at(outgoing if v < .5 else incoming, 0, 0)
            self.overlay(c, self.white, (1 - abs(v - .5) * 2) ** 2 * .85)
        elif kind == "zoom_punch":
            if v < .5:
                k = 1 + .5 * ease_out(v * 2)
                for i in range(4):  # cheap zoom blur: fanned scaled copies
                    img_at(outgoing, 0, 0, k * (1 + .025 * i), 1 if i == 0 else .22)
            else:
                k = 1.25 - .25 * ease_out((v - .5) * 2)
                for i in range(4):
                    img_at(incoming, 0, 0, k * (1 + .02 * i), 1 if i == 0 else .2 * (1 - (v - .5) * 2))
        elif kind == "whip":
            dx = W * e
            blur = math.sin(math.pi * v)
            img_at(outgoing, -dx, 0)
            img_at(incoming, W - dx, 0)
            for i in range(1, 4):  # motion-blur echoes along the whip
                img_at(outgoing, -dx + i * W * .04 * blur, 0, 1, .22 * blur)
                img_at(incoming, W - dx - i * W * .04 * blur, 0, 1, .22 * blur)
        elif kind == "slide":
            img_at(outgoing, 0, 0)
            img_at(incoming, W * (1 - e), 0)
        elif kind == "push":
            img_at(outgoing, -W * e, 0)
            img_at(incoming, W * (1 - e), 0)
        elif kind == "light_leak":
            img_at(outgoing, 0, 0)
            img_at(incoming, 0, 0, 1, e)
            peak = math.sin(math.pi * v)
            p.setAlphaf(.7 * peak)
            c.drawImageRect(self.leak, skia.Rect.MakeXYWH(-W * .4 + W * .6 * v, -H * .2, W * 1.4, H * 1.1), LINEAR, p)
            p.setAlphaf(.45 * peak)
            c.drawImageRect(self.leak2, skia.Rect.MakeXYWH(W * .2 - W * .3 * v, H * .3, W * 1.2, H), LINEAR, p)
        else:
            img_at(incoming, 0, 0)
