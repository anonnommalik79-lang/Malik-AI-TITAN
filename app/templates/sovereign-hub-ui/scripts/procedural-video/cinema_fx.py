"""Light, particles, kinetic typography and finishing for the cinema engine."""
import math
from functools import lru_cache

import numpy as np
import skia

from cinema_core import (BOLD, H, LINEAR, REGULAR, TAU, W, baked, clamp01, color, draw_layer, draw_sprite,
                         ease_out, ease_out_back, fit_size, hexmix, image_from, lerp, paint, rgb3, seg, sprite,
                         streak, text_image, wrap_words)
from cinema_world import project, wedge_rays

LIGHTS = ("soft", "rim", "god_rays", "sunrise", "lens_flare", "spotlight", "neon", "backlight")
PARTICLES = ("none", "dust", "stars", "embers", "snow", "rain", "bokeh", "sparks", "fireflies", "bubbles",
             "birds", "confetti")
TEXT_STYLES = ("cinematic", "kinetic", "lower_third", "minimal", "typewriter")
POSITIONS = ("center", "top", "bottom")


# ----------------------------------------------------------------- light ----
class Light:
    def __init__(self, kind, scene, scale, seed, source):
        self.kind, self.scene, self.s = kind, scene, scale
        self.src = source
        a = scene.get("accent") or "FFD9A0"
        self.a = a
        if kind == "god_rays":
            self.rays = wedge_rays(scale, source, 10, hexmix(a, "FFFFFF", .5), seed, spread=1.25, length=1.25, alpha=.42)
        if kind == "spotlight":
            self.rays = wedge_rays(scale, (W * .5, -H * .08), 3, hexmix(a, "FFFFFF", .6), seed, spread=.26, length=1.05, alpha=.4)
        if kind in ("lens_flare", "sunrise"):
            self.streak = streak(hexmix(a, "FFFFFF", .55), 256, 24)
            self.ghost = sprite(hexmix(a, "9FD0FF", .5), 64, 1.1, 0, .5)
            self.ring = baked(64 * scale, 64 * scale, lambda c, w, h: c.drawCircle(w / 2, h / 2, w * .42, paint(hexmix(a, "FFFFFF", .4), 80, 2 * scale)))
            self.core = sprite(hexmix(a, "FFFFFF", .7), 128, 1.4)
        if kind in ("rim", "backlight", "sunrise"):
            self.halo = sprite(hexmix(a, "FFFFFF", .25), 128, 1.3)
        if kind == "neon":
            self.left = sprite("FF2D95", 128, 1.4, 0, .9)
            self.right = sprite("2DE2FF", 128, 1.4, 0, .9)

    def behind(self, c, cam, t, u, subject_pos):
        """Light drawn behind the subject (halo / backlight)."""
        if self.kind in ("rim", "backlight") and subject_pos:
            sx, sy, size = subject_pos
            draw_sprite(c, self.halo, sx, sy, size * (2.6 if self.kind == "backlight" else 1.9), alpha=.65 + .12 * math.sin(t * 1.5))
        if self.kind == "sunrise":
            sx, sy, _ = project(cam, .08, *self.src)
            draw_sprite(c, self.halo, sx, sy, W * 1.4, alpha=.55)

    def front(self, c, cam, t, u):
        k = self.kind
        if k in ("god_rays", "spotlight"):
            ox, oy, z = project(cam, .25, W / 2, H / 2)
            draw_layer(c, self.rays, ox, oy, W * z, H * z, .55 + .2 * math.sin(t * .9))
        elif k in ("lens_flare", "sunrise"):
            sx, sy, _ = project(cam, .08, *self.src)
            draw_sprite(c, self.core, sx, sy, 180, alpha=.8)
            draw_layer(c, self.streak, sx, sy, W * 1.5, 16, .75)
            vx, vy = W / 2 - sx, H * .5 - sy
            for f, size, kind in ((.45, 46, 0), (.75, 90, 1), (1.15, 30, 0), (1.5, 140, 1), (1.85, 60, 0)):
                img = self.ghost if kind == 0 else self.ring
                draw_sprite(c, img, sx + vx * f * 2, sy + vy * f * 2, size, alpha=.35)
        elif k == "neon":
            draw_sprite(c, self.left, W * .02, H * (.45 + .1 * math.sin(t * .7)), W * 1.1, alpha=.35 + .1 * math.sin(t * 2.1))
            draw_sprite(c, self.right, W * .98, H * (.55 + .1 * math.cos(t * .6)), W * 1.1, alpha=.35 + .1 * math.cos(t * 1.7))


# ------------------------------------------------------------- particles ----
class Particles:
    def __init__(self, kind, scene, scale, seed):
        self.kind = kind
        rng = np.random.default_rng(seed)
        a = scene.get("accent") or "FFFFFF"
        self.a = a
        counts = {"dust": 46, "stars": 40, "embers": 60, "snow": 90, "rain": 120, "bokeh": 16, "sparks": 40,
                  "fireflies": 26, "bubbles": 28, "birds": 9, "confetti": 46}
        n = counts.get(kind, 0)
        self.p = rng.random((n, 6))
        tint = {"dust": hexmix(a, "FFF2D8", .7), "stars": "EAF2FF", "embers": "FF8A3A", "snow": "F4F8FF",
                "bokeh": hexmix(a, "FFE0B8", .5), "sparks": "FFE29A", "fireflies": "D9FF7A", "bubbles": "DFFFFF",
                "confetti": a}.get(kind, "FFFFFF")
        self.sprite = sprite(tint, 64, 2.2 if kind in ("dust", "stars", "snow") else 1.4, .25 if kind in ("fireflies", "sparks", "embers", "stars") else 0)
        self.rain = paint("CFE3FF", 120, 1, aa=False)
        self.bird = paint("10141C", 255, 1.6)
        self.conf = [paint(hexmix(a, col, .5)) for col in ("FF4F7A", "FFD34F", "4FE3C1", "6C8CFF", "FFFFFF")]

    def draw(self, c, cam, t, u):
        k = self.kind
        if k == "none" or not len(self.p):
            return
        ox, oy, z = project(cam, .9, W / 2, H / 2)
        dx, dy = ox - W / 2, oy - H / 2
        for i, (a, b, cc, d, e, f) in enumerate(self.p):
            if k == "dust":
                x = (a * W + math.sin(t * .3 + f * 9) * 30 + t * 6 * (e - .5)) % (W + 40) - 20
                y = (b * H - t * 8 * (.3 + cc)) % (H + 40) - 20
                draw_sprite(c, self.sprite, x + dx * (.5 + d), y + dy * (.5 + d), 3 + 9 * d ** 2, alpha=.15 + .45 * d)
            elif k == "stars":
                draw_sprite(c, self.sprite, a * W + dx * .3, b * H * .8 + dy * .3, 3 + 7 * d, alpha=max(0., math.sin(t * (1 + 2 * e) + f * 9)) ** 3)
            elif k == "embers":
                life = (b + t * (.12 + .2 * cc)) % 1
                x = a * W + math.sin(t * 2 + f * 9) * 18 + life * 40 * (e - .5)
                y = H * (1.02 - life * 1.1)
                draw_sprite(c, self.sprite, x + dx, y + dy, 4 + 8 * d, alpha=math.sin(math.pi * life) * (.5 + .5 * math.sin(t * 9 + f * 20)))
            elif k == "snow":
                y = (b * H + t * (30 + 60 * d)) % (H + 30) - 15
                x = (a * W + math.sin(t * .8 + f * 9) * 22 + t * 8) % (W + 30) - 15
                draw_sprite(c, self.sprite, x + dx * d, y + dy * d, 3 + 10 * d ** 2, alpha=.5 + .5 * d)
            elif k == "rain":
                y = (b * H + t * (900 + 500 * d)) % (H + 80) - 40
                x = (a * W + y * .12) % W
                L = 18 + 30 * d
                c.drawLine(x, y, x + L * .12, y + L, self.rain)
            elif k == "bokeh":
                x = a * W + math.sin(t * .25 + f * 6) * 40
                y = b * H + math.cos(t * .2 + f * 6) * 30
                draw_sprite(c, self.sprite, x + dx * 1.4, y + dy * 1.4, 40 + 120 * d, alpha=.1 + .16 * d)
            elif k == "sparks":
                life = (b + t * (.5 + cc)) % 1
                ang = a * TAU
                r = life * (120 + 260 * d)
                draw_sprite(c, self.sprite, W / 2 + math.cos(ang) * r + dx, H * .45 + math.sin(ang) * r + life * life * 160 + dy, 3 + 6 * (1 - life), alpha=(1 - life))
            elif k == "fireflies":
                x = a * W + math.sin(t * (.4 + cc) + f * 9) * 50
                y = H * (.35 + .55 * b) + math.cos(t * (.5 + d) + e * 9) * 40
                draw_sprite(c, self.sprite, x + dx, y + dy, 6 + 8 * d, alpha=max(0., math.sin(t * (1.2 + e) + f * 12)) ** 2)
            elif k == "bubbles":
                y = (b - t * (.05 + .08 * d)) % 1.1
                draw_sprite(c, self.sprite, a * W + math.sin(t * 2 + f * 9) * 8 + dx, y * H + dy, 4 + 10 * d, alpha=.5)
            elif k == "birds":
                x = (a * W * .6 + t * (40 + 20 * cc)) % (W + 120) - 60
                y = H * (.18 + .2 * b) + math.sin(t * .9 + f * 6) * 12
                s = 7 + 7 * d
                flap = math.sin(t * (7 + 3 * e) + f * 9) * s * .6
                path = skia.Path()
                path.moveTo(x - s, y - flap)
                path.quadTo(x - s * .4, y - s * .2, x, y)
                path.quadTo(x + s * .4, y - s * .2, x + s, y - flap)
                c.drawPath(path, self.bird)
            elif k == "confetti":
                y = (b * H + t * (90 + 120 * d)) % (H + 40) - 20
                x = a * W + math.sin(t * 2 + f * 9) * 30
                ang = t * (3 + 5 * e) + f * 9
                s = 5 + 6 * d
                ca, sa = math.cos(ang), math.sin(ang)
                path = skia.Path()
                for j, (px, py) in enumerate(((-1, -.5), (1, -.5), (1, .5), (-1, .5))):
                    (path.moveTo if j == 0 else path.lineTo)(x + (px * ca - py * sa * abs(math.cos(ang * .7))) * s, y + (px * sa + py * ca) * s * .6)
                path.close()
                c.drawPath(path, self.conf[i % 5])


# ------------------------------------------------------------ typography ----
class Typography:
    """Bakes glyph / word sprites once; animates them per frame."""

    def __init__(self, text, scene, scale):
        self.title = (text.get("title") or "").strip()
        self.subtitle = (text.get("subtitle") or "").strip()
        self.style = text.get("style") or "cinematic"
        self.pos = text.get("position") or {"cinematic": "center", "kinetic": "center", "lower_third": "bottom",
                                              "minimal": "bottom", "typewriter": "center"}[self.style]
        self.accent = scene.get("accent") or "FFD465"
        self.s = scale
        self.glow = self.accent if scene.get("set") in ("neon_grid", "tech", "warp") else None
        self.items = []
        self.sub_items = []
        self.bars = []
        self.baked = False

    def _y(self):
        return {"top": H * .19, "center": H * .43, "bottom": H * .74}[self.pos]

    def bake(self):
        if self.baked:
            return
        self.baked = True
        st, s = self.style, self.s
        if not self.title and not self.subtitle:
            return
        if st in ("cinematic", "typewriter"):
            title = self.title.upper() if st == "cinematic" else self.title
            face = BOLD if st == "cinematic" else REGULAR
            tracking = .16 if st == "cinematic" else .02
            size = 62 if st == "cinematic" else 46
            lines = wrap_words(title, size, W * .84, face, tracking, 2)
            size = fit_size(lines, size, W * .84, face, tracking)
            y0 = self._y() - (len(lines) - 1) * size * .62
            order = 0
            for li, line in enumerate(lines):
                font = skia.Font(face, size)
                widths = [font.measureText(ch) for ch in line]
                total = sum(widths) + tracking * size * (len(line) - 1)
                x = W / 2 - total / 2
                for ch, cw in zip(line, widths):
                    if ch.strip():
                        img, iw, ih, base, pad = text_image(ch, size, "FFFFFF", face, 0, .7, self.glow, s)
                        self.items.append((img, x - pad, y0 + li * size * 1.24 - base, iw, ih, order, x + cw / 2 - W / 2))
                    order += 1
                    x += cw + tracking * size
            self.line_y = (y0 - size * 1.05, y0 + (len(lines) - 1) * size * 1.24 + size * .5)
            self.n = max(1, order)
            self.size = size
        elif st == "kinetic":
            size = 76
            lines = wrap_words(self.title, size, W * .86, BOLD, 0, 3)
            size = fit_size(lines, size, W * .86, BOLD)
            y0 = self._y() - (len(lines) - 1) * size * .58
            words = sum(len(line.split()) for line in lines)
            order = 0
            for li, line in enumerate(lines):
                font = skia.Font(BOLD, size)
                parts = line.split()
                gap = font.measureText(" ")
                total = sum(font.measureText(p) for p in parts) + gap * (len(parts) - 1)
                x = W / 2 - total / 2
                for p in parts:
                    order += 1
                    col = self.accent if order == words and words > 1 else "FFFFFF"
                    img, iw, ih, base, pad = text_image(p, size, col, BOLD, 0, .75, self.glow, s)
                    pw = font.measureText(p)
                    self.items.append((img, x - pad, y0 + li * size * 1.16 - base, iw, ih, order - 1, 0))
                    x += pw + gap
            self.n = max(1, order)
            self.size = size
            self.line_y = (y0 - size, y0 + (len(lines) - 1) * size * 1.16 + size * .4)
        elif st == "lower_third":
            size = 50
            lines = wrap_words(self.title, size, W * .78, BOLD, 0, 2)
            size = fit_size(lines, size, W * .78, BOLD)
            y0 = self._y() - (len(lines) - 1) * size * 1.12
            for li, line in enumerate(lines):
                img, iw, ih, base, pad = text_image(line, size, "FFFFFF", BOLD, 0, .7, None, s)
                self.items.append((img, W * .12 - pad, y0 + li * size * 1.12 - base, iw, ih, li, 0))
            self.n = len(lines)
            self.size = size
            self.line_y = (y0 - size, y0 + (len(lines) - 1) * size * 1.12 + size * .3)
        else:  # minimal
            size = 46
            lines = wrap_words(self.title, size, W * .84, BOLD, 0, 2)
            size = fit_size(lines, size, W * .84, BOLD)
            y0 = self._y() - (len(lines) - 1) * size * .6
            for li, line in enumerate(lines):
                img, iw, ih, base, pad = text_image(line, size, "FFFFFF", BOLD, 0, .7, None, s)
                self.items.append((img, W / 2 - (iw - 2 * pad) / 2 - pad, y0 + li * size * 1.2 - base, iw, ih, li, 0))
            self.n = len(lines)
            self.size = size
            self.line_y = (y0 - size, y0 + (len(lines) - 1) * size * 1.2 + size * .3)
        if self.subtitle:
            size = 27 if st != "lower_third" else 26
            face = REGULAR
            lines = wrap_words(self.subtitle, size, W * .8, face, .04, 2)
            size = fit_size(lines, size, W * .8, face, .04, 16)
            top = (self.line_y[1] + size * 1.6) if self.title else self._y()
            for li, line in enumerate(lines):
                img, iw, ih, base, pad = text_image(line, size, "E8ECF4", face, .04, .75, None, s)
                x = W * .12 - pad if st == "lower_third" else W / 2 - (iw - 2 * pad) / 2 - pad
                self.sub_items.append((img, x, top + li * size * 1.35 - base, iw, ih))

    def draw(self, c, u, t, last):
        if not self.title and not self.subtitle:
            return
        self.bake()
        st = self.style
        out = 1. if last else 1 - seg(u, .86, .96)
        if out <= 0:
            return
        if st == "cinematic":
            for img, x, y, iw, ih, order, rel in self.items:
                start = .06 + .32 * order / self.n
                e = ease_out(seg(u, start, start + .2))
                if e <= 0:
                    continue
                spread = rel * .22 * (1 - e)
                draw_layer(c, img, x + iw / 2 + spread, y + ih / 2 + 16 * (1 - e), iw, ih, e * out)
            e = ease_out(seg(u, .18, .55))
            if e > 0 and self.title:
                half = W * .17 * e
                for yy in self.line_y:
                    c.drawRect(skia.Rect.MakeXYWH(W / 2 - half, yy, half * 2, 2.2), paint(self.accent, 230 * out))
        elif st == "kinetic":
            for img, x, y, iw, ih, order, rel in self.items:
                start = .05 + .4 * order / self.n
                g = seg(u, start, start + .16)
                if g <= 0:
                    continue
                k = ease_out_back(g, 2.2)
                draw_layer(c, img, x + iw / 2, y + ih / 2 + 26 * (1 - ease_out(g)), iw * k, ih * k, min(1, g * 2.5) * out)
        elif st == "typewriter":
            shown = int(seg(u, .05, .62) * self.n + .5)
            cursor_x, cursor_y = None, None
            for img, x, y, iw, ih, order, rel in self.items:
                if order < shown:
                    draw_layer(c, img, x + iw / 2, y + ih / 2, iw, ih, out)
                    cursor_x, cursor_y = x + iw * .75, y + ih * .55
            if cursor_x is not None and (int(t * 2.4) % 2 == 0 or shown < self.n):
                c.drawRect(skia.Rect.MakeXYWH(cursor_x, cursor_y - self.size * .45, self.size * .08, self.size * .85), paint(self.accent, 255 * out))
        elif st == "lower_third":
            bar = ease_out(seg(u, .05, .3))
            if bar > 0 and self.title:
                top, bottom = self.line_y
                hgt = (bottom - top + (len(self.sub_items) * 40)) * bar
                c.drawRect(skia.Rect.MakeXYWH(W * .085, top, 7, hgt), paint(self.accent, 255 * out))
            for img, x, y, iw, ih, order, rel in self.items:
                e = ease_out(seg(u, .14 + order * .06, .4 + order * .06))
                draw_layer(c, img, x + iw / 2 - 40 * (1 - e), y + ih / 2, iw, ih, e * out)
        else:
            for img, x, y, iw, ih, order, rel in self.items:
                e = ease_out(seg(u, .08 + order * .08, .4 + order * .08))
                draw_layer(c, img, x + iw / 2, y + ih / 2 + 22 * (1 - e), iw, ih, e * out)
        for li, (img, x, y, iw, ih) in enumerate(self.sub_items):
            e = ease_out(seg(u, .34 + li * .06, .6 + li * .06))
            dx = -24 * (1 - e) if st == "lower_third" else 0
            draw_layer(c, img, x + iw / 2 + dx, y + ih / 2 + (0 if st == "lower_third" else 10 * (1 - e)), iw, ih, e * out)


# ------------------------------------------------------------------ post ----
@lru_cache(maxsize=8)
def vignette(width_px, height_px, strength, warm, cool):
    """Vignette with a gentle warm/cool split tone, baked once per output size."""
    h, w = int(height_px // 2), int(width_px // 2)
    yy, xx = np.mgrid[:h, :w].astype(np.float32)
    nx, ny = (xx / w - .5) * 1.25, (yy / h - .5)
    r = np.hypot(nx, ny)
    a = np.clip((r - .32) / .6, 0, 1) ** 1.7 * strength
    tone = np.clip(ny + .5, 0, 1)[..., None]
    wc, cc = np.array(rgb3(warm), np.float32) / 255, np.array(rgb3(cool), np.float32) / 255
    tint = wc * (1 - tone) + cc * tone
    # One srcover layer: black vignette of alpha a plus a constant 4.5% tint.
    alpha = np.clip(a + .045, 0, 1)
    rgb = tint * (.045 / np.maximum(alpha, .045))[..., None]
    arr = np.concatenate([rgb, alpha[..., None]], -1)
    return image_from(np.clip(arr, 0, 1).astype(np.float32))


GRADES = {
    "natural": ("FFD9A8", "8FB8FF", .55),
    "teal_orange": ("FFB060", "1FA0B8", .62),
    "warm": ("FFB070", "C06A50", .55),
    "cold": ("A8D8FF", "3A5AA8", .6),
    "neon": ("FF3DA0", "35E8FF", .6),
    "noir": ("FFFFFF", "202020", .75),
}


def finish(c, grade, width_px, height_px):
    warm, cool, strength = GRADES.get(grade, GRADES["natural"])
    img = vignette(int(width_px), int(height_px), strength, warm, cool)
    c.drawImageRect(img, skia.Rect.MakeWH(W, H), LINEAR, None)
