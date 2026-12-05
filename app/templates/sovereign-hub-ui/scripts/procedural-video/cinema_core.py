"""Shared primitives for the Malik Motion cinema engine.

Performance rule for this Skia build (measured, not assumed): blitting a
premultiplied N32 raster image with translate/scale is ~1-4 ms per 540x960
frame, while gradients, rotated images and translucent vector fills of a large
area run on the slow raster pipeline (~50-150 ms). Everything expensive is
therefore baked ONCE per scene into raster layers, and frames are composed
from those layers, small sprites and opaque vector shapes.
"""
import math
import random
from functools import lru_cache
from pathlib import Path

import numpy as np
import skia

W, H = 720, 1280  # design space shared with render.py
TAU = math.tau
LINEAR = skia.SamplingOptions(skia.FilterMode.kLinear)
NEAREST = skia.SamplingOptions()

_FONTS = Path(__file__).resolve().parents[2] / "assets" / "fonts"


def _face(name, style):
    path = _FONTS / name
    face = skia.Typeface.MakeFromFile(str(path)) if path.exists() else None
    return face or skia.Typeface.MakeFromName("DejaVu Sans", style) or skia.Typeface.MakeDefault()


BOLD = _face("DejaVuSans-Bold.ttf", skia.FontStyle.Bold())
REGULAR = _face("DejaVuSans.ttf", skia.FontStyle.Normal())


# ---------------------------------------------------------------- colour ----
@lru_cache(maxsize=1024)
def rgb3(h):
    h = str(h).lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def hexmix(a, b, t):
    ra, ga, ba = rgb3(a)
    rb, gb, bb = rgb3(b)
    t = max(0., min(1., t))
    return "%02X%02X%02X" % (round(ra + (rb - ra) * t), round(ga + (gb - ga) * t), round(ba + (bb - ba) * t))


def color(h, alpha=255):
    r, g, b = rgb3(h)
    return skia.Color(r, g, b, int(max(0, min(255, alpha))))


def paint(h, alpha=255, stroke=0., aa=True):
    p = skia.Paint(Color=color(h, alpha), AntiAlias=aa)
    if stroke:
        p.setStyle(skia.Paint.kStroke_Style)
        p.setStrokeWidth(stroke)
        p.setStrokeCap(skia.Paint.kRound_Cap)
        p.setStrokeJoin(skia.Paint.kRound_Join)
    return p


_ALPHA = skia.Paint()


def alpha_paint(a):
    _ALPHA.setAlphaf(max(0., min(1., a)))
    return _ALPHA


# ---------------------------------------------------------------- easing ----
def clamp01(x):
    return 0. if x < 0 else 1. if x > 1 else x


def seg(u, a, b):
    return clamp01((u - a) / (b - a)) if b > a else float(u >= b)


def smooth(x):
    x = clamp01(x)
    return x * x * (3 - 2 * x)


def ease_in_out(x):
    x = clamp01(x)
    return 4 * x * x * x if x < .5 else 1 - (-2 * x + 2) ** 3 / 2


def ease_out(x):
    x = clamp01(x)
    return 1 - (1 - x) ** 3


def ease_in(x):
    x = clamp01(x)
    return x * x * x


def ease_out_back(x, k=1.70158):
    x = clamp01(x)
    return 1 + (k + 1) * (x - 1) ** 3 + k * (x - 1) ** 2


def lerp(a, b, t):
    return a + (b - a) * t


# ----------------------------------------------------------------- noise ----
def value_noise(h, w, cell, rng, wrap_x=False, wrap_y=False):
    """Smooth value noise in [0, 1] sampled on an (h, w) grid."""
    gh = max(2, int(math.ceil(h / cell)) + 2)
    gw = max(2, int(math.ceil(w / cell)) + 2)
    grid = rng.random((gh, gw)).astype(np.float32)
    if wrap_x:
        gw = max(2, int(round(w / cell)))
        grid = grid[:, :gw]
    if wrap_y:
        gh = max(2, int(round(h / cell)))
        grid = grid[:gh]
    ys = np.arange(h, dtype=np.float32) / cell
    xs = np.arange(w, dtype=np.float32) / cell
    y0 = np.floor(ys).astype(np.int32)
    x0 = np.floor(xs).astype(np.int32)
    fy = ys - y0
    fx = xs - x0
    fy = fy * fy * (3 - 2 * fy)
    fx = fx * fx * (3 - 2 * fx)
    y1 = (y0 + 1) % gh if wrap_y else np.minimum(y0 + 1, gh - 1)
    x1 = (x0 + 1) % gw if wrap_x else np.minimum(x0 + 1, gw - 1)
    y0 = y0 % gh if wrap_y else np.minimum(y0, gh - 1)
    x0 = x0 % gw if wrap_x else np.minimum(x0, gw - 1)
    top = grid[y0][:, x0] * (1 - fx) + grid[y0][:, x1] * fx
    bottom = grid[y1][:, x0] * (1 - fx) + grid[y1][:, x1] * fx
    return top * (1 - fy[:, None]) + bottom * fy[:, None]


def fbm(h, w, cell, octaves, seed, gain=.5, wrap_x=False, wrap_y=False):
    rng = np.random.default_rng(seed)
    total = np.zeros((h, w), np.float32)
    amplitude, norm = 1., 0.
    for _ in range(octaves):
        total += amplitude * value_noise(h, w, max(1., cell), rng, wrap_x, wrap_y)
        norm += amplitude
        amplitude *= gain
        cell /= 2
    return total / norm


def ridge_line(width, seed, roughness=.55, octaves=5):
    """1D fractal profile in [0, 1] (mountains, dunes, skylines)."""
    rng = np.random.default_rng(seed)
    xs = np.arange(width, dtype=np.float32)
    total = np.zeros(width, np.float32)
    amplitude, norm, period = 1., 0., width / 2.2
    for _ in range(octaves):
        knots = rng.random(int(width / period) + 3).astype(np.float32)
        pos = xs / period
        i = np.floor(pos).astype(np.int32)
        f = pos - i
        f = f * f * (3 - 2 * f)
        total += amplitude * (knots[i] * (1 - f) + knots[i + 1] * f)
        norm += amplitude
        amplitude *= roughness
        period /= 2.1
    return total / norm


# ---------------------------------------------------------------- images ----
def image_from(rgba):
    """float32 or uint8 straight-alpha RGBA (h, w, 4) -> premultiplied N32 skia image."""
    arr = np.asarray(rgba)
    if arr.dtype != np.uint8:
        arr = np.clip(arr * 255 + .5, 0, 255).astype(np.uint8)
    alpha = arr[..., 3:4].astype(np.uint16)
    premul = np.empty_like(arr)
    premul[..., :3] = ((arr[..., :3].astype(np.uint16) * alpha + 127) // 255).astype(np.uint8)
    premul[..., 3] = arr[..., 3]
    # N32 premul is the blitter fast path. BGRA is N32 on Windows and Linux.
    bgra = np.ascontiguousarray(premul[..., [2, 1, 0, 3]])
    return skia.Image.fromarray(bgra, colorType=skia.ColorType.kBGRA_8888_ColorType,
                                alphaType=skia.AlphaType.kPremul_AlphaType)


def baked(width, height, draw, clear=None):
    """Bake vector drawing into an N32 premultiplied raster image."""
    width, height = max(1, int(round(width))), max(1, int(round(height)))
    surface = skia.Surface(width, height)
    canvas = surface.getCanvas()
    canvas.clear(color(clear) if clear else skia.ColorTRANSPARENT)
    draw(canvas, width, height)
    return surface.makeImageSnapshot()


def gradient_rows(height, stops, width=4, dither_seed=None):
    """Vertical gradient as a narrow strip; upscaled with linear filtering at draw time."""
    pos = np.array([s[0] for s in stops], np.float32)
    cols = np.array([rgb3(s[1]) for s in stops], np.float32) / 255.
    ys = np.linspace(0, 1, height, dtype=np.float32)
    rgb = np.stack([np.interp(ys, pos, cols[:, k]) for k in range(3)], -1)
    arr = np.ones((height, width, 4), np.float32)
    arr[..., :3] = rgb[:, None, :]
    if dither_seed is not None:
        arr[..., :3] += (np.random.default_rng(dither_seed).random((height, width, 1), np.float32) - .5) / 255.
    return image_from(arr)


@lru_cache(maxsize=64)
def sprite(hexcolor, size=64, falloff=2.2, core=0., alpha=1.):
    """Soft radial light sprite, premultiplied, tinted."""
    yy, xx = np.mgrid[:size, :size].astype(np.float32)
    r = np.hypot(xx - (size - 1) / 2, yy - (size - 1) / 2) / (size / 2)
    a = np.clip(1 - r, 0, 1) ** falloff
    if core:
        a = np.maximum(a, np.clip(1 - r / core, 0, 1) ** .6)
    arr = np.zeros((size, size, 4), np.float32)
    arr[..., :3] = np.array(rgb3(hexcolor), np.float32) / 255.
    arr[..., 3] = a * alpha
    return image_from(arr)


@lru_cache(maxsize=16)
def streak(hexcolor, length=128, thickness=16):
    """Horizontal soft light streak (traffic trails, scan lines, warp, glints)."""
    yy, xx = np.mgrid[:thickness, :length].astype(np.float32)
    ax = np.sin(np.pi * (xx + .5) / length) ** 1.5
    ay = np.clip(1 - np.abs(yy - (thickness - 1) / 2) / (thickness / 2), 0, 1) ** 2
    arr = np.zeros((thickness, length, 4), np.float32)
    arr[..., :3] = np.array(rgb3(hexcolor), np.float32) / 255.
    arr[..., 3] = ax * ay
    return image_from(arr)


def draw_sprite(canvas, img, x, y, w, h=None, alpha=1.):
    h = w if h is None else h
    if alpha <= .004 or w <= 0 or h <= 0:
        return
    canvas.drawImageRect(img, skia.Rect.MakeXYWH(x - w / 2, y - h / 2, w, h), LINEAR,
                         alpha_paint(alpha) if alpha < .999 else None)


def draw_layer(canvas, img, cx, cy, w, h, alpha=1.):
    """Draw an image centred on (cx, cy) with design-space size (w, h)."""
    if alpha <= .004:
        return
    canvas.drawImageRect(img, skia.Rect.MakeXYWH(cx - w / 2, cy - h / 2, w, h), LINEAR,
                         alpha_paint(alpha) if alpha < .999 else None)


def text_image(text, size, hexcolor="FFFFFF", typeface=None, tracking=0., shadow=.65, glow=None, scale=1.):
    """Bake a text run (with soft shadow and optional glow) at device scale."""
    font = skia.Font(typeface or BOLD, size * scale)
    font.setEdging(skia.Font.Edging.kAntiAlias)
    glyphs = list(text)
    widths = [font.measureText(ch) for ch in glyphs]
    advance = sum(widths) + tracking * size * scale * max(0, len(glyphs) - 1)
    pad = size * scale * .45
    metrics = font.getMetrics()
    ascent, descent = -metrics.fAscent, metrics.fDescent
    width, height = advance + 2 * pad, ascent + descent + 2 * pad

    def draw(canvas, w, h):
        def run(p):
            x = pad
            for ch, cw in zip(glyphs, widths):
                canvas.drawString(ch, x, pad + ascent, font, p)
                x += cw + tracking * size * scale
        if shadow:
            run(skia.Paint(Color=skia.Color(0, 0, 0, int(255 * shadow)), AntiAlias=True,
                           MaskFilter=skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, size * scale * .09)))
        if glow:
            run(skia.Paint(Color=color(glow, 150), AntiAlias=True,
                           MaskFilter=skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, size * scale * .16)))
        run(skia.Paint(Color=color(hexcolor), AntiAlias=True))
    img = baked(width, height, draw)
    # Return the image and its design-space box: width, height, baseline offset.
    return img, width / scale, height / scale, (pad + ascent) / scale, pad / scale


def measure(text, size, typeface=None, tracking=0.):
    font = skia.Font(typeface or BOLD, size)
    return sum(font.measureText(ch) for ch in text) + tracking * size * max(0, len(text) - 1)


def wrap_words(text, size, max_width, typeface=None, tracking=0., max_lines=2):
    words = text.split()
    lines, current = [], ""
    for word in words:
        proposed = (current + " " + word).strip()
        if current and measure(proposed, size, typeface, tracking) > max_width:
            lines.append(current)
            current = word
        else:
            current = proposed
    if current:
        lines.append(current)
    if len(lines) > max_lines:
        head = lines[:max_lines - 1]
        lines = head + [" ".join(lines[max_lines - 1:])]
    return lines


def fit_size(lines, size, max_width, typeface=None, tracking=0., minimum=18):
    widest = max(measure(line, size, typeface, tracking) for line in lines) if lines else 0
    if widest > max_width:
        size = max(minimum, size * max_width / widest)
    return size


def rng_for(*parts):
    seed = 2166136261
    for part in parts:
        for ch in str(part):
            seed = ((seed ^ ord(ch)) * 16777619) & 0xFFFFFFFF
    return random.Random(seed), seed
