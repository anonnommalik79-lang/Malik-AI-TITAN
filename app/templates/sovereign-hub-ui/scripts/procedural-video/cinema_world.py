"""Camera rig and baked environments ("sets") for the Malik Motion cinema engine."""
import math

import numpy as np
import skia

from cinema_core import (H, TAU, W, baked, clamp01, color, draw_layer, draw_sprite, ease_in, ease_in_out,
                         ease_out, fbm, gradient_rows, hexmix, image_from, lerp, paint, rgb3, ridge_line,
                         sprite, streak)

OVER = 1.24  # overscan of full-frame layers so camera moves never expose an edge

# ---------------------------------------------------------------- camera ----
CAMERAS = ("dolly_in", "dolly_out", "push_in", "pan_left", "pan_right", "crane_up", "crane_down",
           "orbit", "drift", "flyover", "reveal", "tilt_up")


def camera(name, u, t, seed=0):
    """Return (dx, dy, zoom): content offset in design px and zoom for a near layer."""
    e = ease_in_out(u)
    s = seed % 7
    hx = 2.6 * math.sin(t * .83 + s) + 1.3 * math.sin(t * 2.07 + 2 * s)
    hy = 2.2 * math.sin(t * 1.13 + .7 * s) + 1.0 * math.sin(t * 2.71 + s)
    if name == "dolly_in":
        return hx, hy - 10 * e, lerp(1.0, 1.17, e)
    if name == "dolly_out":
        return hx, hy + 10 * e, lerp(1.2, 1.0, e)
    if name == "push_in":
        return hx * .6, hy * .6 - 18 * e, lerp(1.0, 1.34, .35 * ease_in(u) + .65 * e)
    if name == "pan_left":
        return lerp(-62, 62, e) + hx, hy, 1.1
    if name == "pan_right":
        return lerp(62, -62, e) + hx, hy, 1.1
    if name == "crane_up":
        return hx, lerp(-66, 66, e) + hy, lerp(1.08, 1.12, e)
    if name == "crane_down":
        return hx, lerp(66, -66, e) + hy, lerp(1.12, 1.08, e)
    if name == "tilt_up":
        return hx, lerp(-52, 58, ease_out(u)) + hy, 1.09
    if name == "orbit":
        a = TAU * .42 * u - 1.1
        return 54 * math.sin(a) + hx, 14 * math.cos(a) + hy, 1.1 + .04 * math.sin(a * 1.3)
    if name == "flyover":
        return hx * .8, hy * .8 + 8 * e, lerp(1.04, 1.12, e)
    if name == "reveal":
        return hx * .5, hy * .5 + lerp(24, 0, ease_out(u)), lerp(1.36, 1.02, ease_out(u))
    return hx + 16 * math.sin(t * .4 + s), hy, lerp(1.05, 1.1, e)  # drift


def place(cam, depth):
    dx, dy, zoom = cam
    factor = .1 + .9 * depth
    return dx * factor, dy * factor, 1 + (zoom - 1) * (.22 + .78 * depth)


def project(cam, depth, x, y):
    """World design point at a depth -> screen point and size multiplier."""
    ox, oy, z = place(cam, depth)
    return W / 2 + (x - W / 2) * z + ox, H / 2 + (y - H / 2) * z + oy, z


def draw_band(canvas, img, cam, depth, center_y, height, alpha=1., width=W * OVER, x_shift=0.):
    """A layer spanning the width (sky, ridges, sea bands), positioned by its world centre."""
    ox, oy, z = place(cam, depth)
    cx = W / 2 + ox + x_shift * z
    cy = H / 2 + (center_y - H / 2) * z + oy
    draw_layer(canvas, img, cx, cy, width * z, height * z, alpha)


def draw_tiled(canvas, img, cam, depth, center_y, height, tile_w, offset, alpha=1.):
    """Horizontally wrapping band (clouds, waves): offset in design px."""
    ox, oy, z = place(cam, depth)
    cy = H / 2 + (center_y - H / 2) * z + oy
    span = tile_w * z
    start = (W / 2 + ox - W * OVER * z / 2) - ((offset * z) % span) - span
    x = start
    while x < W + span:
        draw_layer(canvas, img, x + span / 2, cy, span + 1, height * z, alpha)
        x += span


# ------------------------------------------------------------ palettes ----
SKIES = {
    "night": ("02040C", "0A1230", "18224A", "E6EEFF"),
    "dawn": ("1A2350", "6A4E8C", "FFB98A", "FFD9A8"),
    "day": ("2B67C2", "7DB2EA", "D6EAFA", "FFF6DA"),
    "sunset": ("1B1640", "8A3466", "FF9A55", "FFD27A"),
    "dusk": ("0B1030", "33306A", "C26F78", "FFC08A"),
}
TIMES = tuple(SKIES)


def sky_colors(scene):
    top, mid, horizon, sun = SKIES[scene["time"]]
    pal = scene.get("palette") or []
    if len(pal) >= 1:
        top = pal[0]
        mid = hexmix(pal[0], pal[1] if len(pal) > 1 else horizon, .5)
    if len(pal) >= 2:
        horizon = pal[1]
    return top, mid, horizon, sun


def accent(scene, fallback):
    pal = scene.get("palette") or []
    return pal[2] if len(pal) >= 3 else fallback


def sky_image(top, mid, horizon, horizon_at=.62, below=None, seed=1):
    stops = [(0, top), (horizon_at * .55, mid), (horizon_at, horizon), (1, below or horizon)]
    return gradient_rows(256, stops, dither_seed=seed)


def star_layer(scene, count, scale, seed, big=0, tint="DDE6FF", height=H * OVER, max_y=None):
    rng = np.random.default_rng(seed)
    w, h = W * OVER * scale, height * scale

    def draw(c, iw, ih):
        lim = ih if max_y is None else ih * max_y
        for _ in range(count):
            x, y = rng.random() * iw, rng.random() * lim
            r = (.35 + rng.random() ** 3 * 1.1) * scale
            c.drawCircle(x, y, r, paint(hexmix(tint, "FFFFFF", rng.random()), 70 + rng.random() * 185))
        glow = sprite(tint, 64, 2.6)
        for _ in range(big):
            x, y = rng.random() * iw, rng.random() * lim
            s = (10 + rng.random() * 18) * scale
            c.drawImageRect(glow, skia.Rect.MakeXYWH(x - s / 2, y - s / 2, s, s), skia.SamplingOptions(skia.FilterMode.kLinear), None)
            c.drawCircle(x, y, 1.3 * scale, paint("FFFFFF"))
    return baked(w, h, draw)


def ridge_image(width_px, height_px, profile, top_frac, color_top, color_bottom, rim=None, snow=None,
                shade=.18, seed=0):
    """Fill below a 1D profile with vertical gradient, slope shading and optional snow."""
    w, h = int(width_px), int(height_px)
    xs = np.linspace(0, len(profile) - 1, w)
    prof = np.interp(xs, np.arange(len(profile)), profile).astype(np.float32)
    top = (1 - prof) * h * top_frac  # y of the crest in px
    ys = np.arange(h, dtype=np.float32)[:, None]
    depth = (ys - top[None, :])
    alpha = np.clip(depth + .5, 0, 1)  # anti-aliased crest
    t = np.clip(depth / max(1., h - top.min()), 0, 1)
    c0, c1 = np.array(rgb3(color_top), np.float32) / 255, np.array(rgb3(color_bottom), np.float32) / 255
    rgb = c0[None, None, :] * (1 - t[..., None]) + c1[None, None, :] * t[..., None]
    slope = np.gradient(top)
    slope = np.clip(slope / (np.abs(slope).max() + 1e-6), -1, 1)
    light = 1 + shade * slope[None, :, None] * np.exp(-depth[..., None] / (h * .25))
    if seed:
        grain = fbm(h, w, max(4, w / 40), 3, seed)
        light = light * (.94 + .12 * grain[..., None])
    rgb = rgb * light
    if snow:
        cap = np.exp(-np.clip(depth, 0, None) / (h * .07)) * np.clip((prof[None, :] - .55) * 3, 0, 1)
        rgb = rgb * (1 - cap[..., None] * .85) + np.array(rgb3(snow), np.float32)[None, None, :] / 255 * cap[..., None] * .85
    if rim:
        edge = np.exp(-np.clip(depth, 0, None) / 1.6)
        rgb = rgb * (1 - edge[..., None] * .7) + np.array(rgb3(rim), np.float32) / 255 * edge[..., None] * .7
    arr = np.concatenate([np.clip(rgb, 0, 1), alpha[..., None]], -1)
    return image_from(arr.astype(np.float32))


def soft_band(color_hex, height=64, peak=.5, alpha=1.):
    ys = np.linspace(0, 1, height, dtype=np.float32)
    a = np.exp(-((ys - peak) / .28) ** 2) * alpha
    arr = np.zeros((height, 8, 4), np.float32)
    arr[..., :3] = np.array(rgb3(color_hex), np.float32) / 255
    arr[..., 3] = a[:, None]
    return image_from(arr)


def cloud_strip(scale, width, height, seed, lit="FFFFFF", shadow="9FB0C8", density=.5, wrap=True):
    w, h = int(width * scale / 2), int(height * scale / 2)  # half resolution, upscaled at draw
    n = fbm(h, w, max(6, w / 7), 5, seed, wrap_x=wrap)
    yy = np.linspace(0, 1, h, dtype=np.float32)[:, None]
    body = np.clip((n - (1 - density) + .35 * (yy - .45)) * 3.2, 0, 1) * np.clip(yy * 4, 0, 1)
    light = np.clip(1.2 - yy * 1.4 + (n - .5), 0, 1)
    c0, c1 = np.array(rgb3(shadow), np.float32) / 255, np.array(rgb3(lit), np.float32) / 255
    rgb = c0 * (1 - light[..., None]) + c1 * light[..., None]
    return image_from(np.concatenate([rgb, body[..., None]], -1).astype(np.float32))


def diagonal_sweep(scale, color_hex, peak_alpha):
    """A soft diagonal light band baked at its angle, so a frame only translates it."""
    w, h = int(W * .9 * scale * .5), int(H * 1.1 * scale * .5)
    yy, xx = np.mgrid[:h, :w].astype(np.float32)
    d = (xx / w - .5) + (yy / h - .5) * .55
    a = np.exp(-(d / .09) ** 2) * peak_alpha / 255 + np.exp(-((d - .14) / .02) ** 2) * peak_alpha / 255 * .6
    arr = np.zeros((h, w, 4), np.float32)
    arr[..., :3] = np.array(rgb3(color_hex), np.float32) / 255
    arr[..., 3] = a
    return image_from(arr)


def wedge_rays(scale, origin, count, color_hex, seed, spread=1.1, length=1.25, alpha=.55):
    rng = np.random.default_rng(seed)
    w, h = W * scale * .5, H * scale * .5

    def draw(c, iw, ih):
        ox, oy = origin[0] * iw / W, origin[1] * ih / H
        blur = skia.Paint(AntiAlias=True, ImageFilter=skia.ImageFilters.Blur(6 * scale, 6 * scale))
        c.saveLayer(None, blur)
        base = math.atan2(ih - oy, iw / 2 - ox)
        for i in range(count):
            a = base + (rng.random() - .5) * spread
            width = .02 + rng.random() * .05
            reach = ih * length * (.6 + .4 * rng.random())
            path = skia.Path()
            path.moveTo(ox, oy)
            path.lineTo(ox + math.cos(a - width) * reach, oy + math.sin(a - width) * reach)
            path.lineTo(ox + math.cos(a + width) * reach, oy + math.sin(a + width) * reach)
            path.close()
            p = skia.Paint(AntiAlias=True)
            p.setShader(skia.GradientShader.MakeRadial((ox, oy), reach, [color(color_hex, int(255 * alpha * (.4 + .6 * rng.random()))), color(color_hex, 0)]))
            c.drawPath(path, p)
        c.restore()
    return baked(w, h, draw)


# ------------------------------------------------------------------ sets ----
class Set:
    horizon = .62
    subject_depth = .55

    def __init__(self, scene, scale, seed):
        self.scene, self.scale, self.seed = scene, scale, seed
        self.h = scene.get("horizon") or self.horizon
        self.hy = H * self.h
        self.bake()

    def bake(self):
        pass

    def sky(self, c, cam, t, u):
        pass

    def ground(self, c, cam, t, u):
        pass

    def front(self, c, cam, t, u):
        pass


class Space(Set):
    horizon = .6

    def bake(self):
        sc = self.scene
        top, mid, hor, _ = sky_colors({**sc, "time": "night"})
        a = accent(sc, "7B4DFF")
        b = (sc.get("palette") or [None, None, None, "FF5E9C"])[3] if len(sc.get("palette") or []) > 3 else hexmix(a, "FF6AA0", .7)
        self.bg = gradient_rows(256, [(0, hexmix(top, "000000", .35)), (.5, hexmix(top, "050816", .4)), (1, hexmix(top, "000000", .45))], dither_seed=self.seed)
        h, w = 384, 216
        n1 = fbm(h, w, 70, 5, self.seed + 1)
        n2 = fbm(h, w, 46, 4, self.seed + 2)
        yy, xx = np.mgrid[:h, :w].astype(np.float32)
        band = np.exp(-(((yy / h - .45) - (xx / w - .5) * .7) / .32) ** 2)
        dens = np.clip((n1 - .38) * 2.4, 0, 1) ** 1.5 * (.35 + .65 * band)
        mixf = np.clip((n2 - .3) * 1.8, 0, 1)[..., None]
        ca, cb = np.array(rgb3(a), np.float32) / 255, np.array(rgb3(b), np.float32) / 255
        rgb = ca * (1 - mixf) + cb * mixf
        rgb = rgb * (.55 + .9 * dens[..., None])
        self.nebula = image_from(np.concatenate([np.clip(rgb, 0, 1), (dens * .82)[..., None]], -1))
        self.far = star_layer(sc, 520, self.scale, self.seed + 3)
        self.near = star_layer(sc, 70, self.scale, self.seed + 4, big=12)
        rng = np.random.default_rng(self.seed + 5)
        self.twinkle = [(rng.random() * W, rng.random() * H, 10 + rng.random() * 16, rng.random() * TAU) for _ in range(10)]
        self.glint = sprite("EAF1FF", 64, 2.4, .12)

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        draw_band(c, self.nebula, cam, .06, H / 2, H * OVER, .95, x_shift=-12 * u)
        draw_band(c, self.far, cam, .1, H / 2, H * OVER)
        draw_band(c, self.near, cam, .24, H / 2, H * OVER)
        for x, y, s, ph in self.twinkle:
            sx, sy, z = project(cam, .3, x, y)
            draw_sprite(c, self.glint, sx, sy, s * z, alpha=.35 + .65 * (.5 + .5 * math.sin(t * 2.3 + ph)))


class Moon(Set):
    """Cratered regolith in perspective; the camera can glide over it."""
    horizon = .62

    def bake(self):
        sc, s = self.scene, self.scale
        tint = accent(sc, "B9B6B0") if sc["set"] != "mars_surface" else accent(sc, "C46A3C")
        self.tint = tint
        self.dark = hexmix(tint, "141418", .78)
        self.light = hexmix(tint, "FFFFFF", .18)
        self.haze = hexmix(tint, "2A2C36", .45) if sc["set"] != "mars_surface" else hexmix(tint, "E8A070", .3)
        top = "010208" if sc["set"] != "mars_surface" else "2A1A18"
        hor = "0B0F1E" if sc["set"] != "mars_surface" else "B9785A"
        self.bg = sky_image(top, hexmix(top, hor, .4), hor, self.h)
        self.stars = star_layer(sc, 380 if sc["set"] != "mars_surface" else 90, s, self.seed + 1, big=6, max_y=self.h * .98)
        # Ground: a tileable noise texture resampled once in true perspective.
        tex = fbm(512, 512, 90, 6, self.seed + 2, gain=.55, wrap_x=True, wrap_y=True)
        gh = int((H * (1 - self.h) + 40) * OVER * s * .6)
        gw = int(W * OVER * s * .6)
        rows = np.arange(gh, dtype=np.float32) + 1.5
        z = 160. / rows  # depth per screen row
        xs = (np.arange(gw, dtype=np.float32) - gw / 2) / gw
        ty = (z * 90).astype(np.int32) % 512
        tx = ((xs[None, :] * z[:, None] * 300 + 256).astype(np.int32)) % 512
        v = tex[ty[:, None], tx]
        far = np.clip(1 - rows / (gh * .35), 0, 1)[:, None]
        v = v * (1 - far * .6) + .5 * far * .6
        lit = np.clip((v - .3) * 1.6, 0, 1) ** 1.2
        cd, cl, ch = (np.array(rgb3(x), np.float32) / 255 for x in (self.dark, self.light, self.haze))
        rgb = cd * (1 - lit[..., None]) + cl * lit[..., None]
        fog = np.exp(-rows / (gh * .09))[:, None, None]
        rgb = rgb * (1 - fog * .75) + ch * fog * .75
        self.ground_img = image_from(np.concatenate([rgb, np.ones((gh, gw, 1), np.float32)], -1))
        self.ground_h = gh / (s * .6)
        prof = ridge_line(256, self.seed + 3, .5, 6)
        self.ridge = ridge_image(W * OVER * s, 90 * s, prof, .9, hexmix(self.light, self.haze, .35), self.dark, seed=self.seed + 4, shade=.35)
        rng = np.random.default_rng(self.seed + 5)
        self.craters = [(rng.uniform(-1.4, 1.4), rng.uniform(.0, 1.), rng.uniform(.05, .16)) for _ in range(34)]
        self.rocks = [(rng.uniform(-1.1, 1.1), rng.uniform(0, 1), rng.uniform(.02, .05), rng.random()) for _ in range(14)]
        self.horizon_glow = soft_band(hexmix(self.haze, "8FA7D8", .4), 64, .5, .55)
        self.fly = 1. if sc["camera"] == "flyover" else .18

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        draw_band(c, self.stars, cam, .08, H / 2, H * OVER)

    def ground(self, c, cam, t, u):
        hy = self.hy
        draw_band(c, self.ridge, cam, .3, hy - 30, 90)
        ox, oy, z = place(cam, .5)
        top = H / 2 + (hy - H / 2) * z + oy
        travel = t * .055 * self.fly
        grow = 1 + .2 * ((travel * 3) % 1) * 0  # base texture stays; craters carry motion
        draw_layer(c, self.ground_img, W / 2 + ox, top + self.ground_h * z * grow / 2 - 2, W * OVER * z, self.ground_h * z * grow)
        # Craters and rocks: projected 3D billboards, opaque two-tone fills (fast path).
        horizon_px = top
        span = H - horizon_px + 60
        items = []
        for x, d, r in self.craters:
            depth = ((d - travel) % 1.) * .97 + .03
            items.append((depth, "c", x, r, 0))
        for x, d, r, k in self.rocks:
            depth = ((d - travel * 1.0) % 1.) * .97 + .03
            items.append((depth, "r", x, r, k))
        items.sort(key=lambda item: -item[0])
        for depth, kind, x, r, k in items:
            persp = .06 / depth  # 0.06 .. 2
            sy = horizon_px + span * min(1.2, persp * .55)
            if sy > H + 80:
                continue
            sx = W / 2 + ox + x * W * .5 * persp * 1.1
            fade = clamp01((persp - .07) / .5)
            rad = r * W * persp * .9
            if rad < 1.2 or sx < -rad * 2 or sx > W + rad * 2:
                continue
            base = hexmix(self.haze, hexmix(self.dark, self.light, .55), fade)
            if kind == "c":
                ry = rad * (.22 + .1 * min(1, persp))
                c.drawOval(skia.Rect.MakeXYWH(sx - rad * 1.08, sy - ry * 1.12, rad * 2.16, ry * 2.24), paint(hexmix(base, self.light, .35)))
                c.drawOval(skia.Rect.MakeXYWH(sx - rad, sy - ry, rad * 2, ry * 2), paint(hexmix(base, self.dark, .55 * fade + .2)))
                c.drawOval(skia.Rect.MakeXYWH(sx - rad * .82, sy - ry * .55, rad * 1.7, ry * 1.55), paint(hexmix(base, self.dark, .25 * fade)))
            else:
                hgt = rad * (1.1 + k)
                path = skia.Path()
                path.moveTo(sx - rad, sy)
                path.lineTo(sx - rad * .6, sy - hgt * .8)
                path.lineTo(sx + rad * .1, sy - hgt)
                path.lineTo(sx + rad, sy - hgt * .35)
                path.lineTo(sx + rad * 1.1, sy)
                path.close()
                c.drawPath(path, paint(hexmix(base, self.dark, .5 * fade + .1)))
                lit = skia.Path()
                lit.moveTo(sx - rad, sy)
                lit.lineTo(sx - rad * .6, sy - hgt * .8)
                lit.lineTo(sx + rad * .1, sy - hgt)
                lit.lineTo(sx - rad * .1, sy)
                lit.close()
                c.drawPath(lit, paint(hexmix(base, self.light, .45 * fade)))
        draw_band(c, self.horizon_glow, cam, .45, hy, 70, .8)


class Mountains(Set):
    horizon = .64

    def bake(self):
        sc, s = self.scene, self.scale
        top, mid, hor, sun = sky_colors(sc)
        self.sun_color = sun
        self.bg = sky_image(top, mid, hor, self.h * .98)
        night = sc["time"] in ("night", "dusk")
        if night:
            self.stars = star_layer(sc, 260, s, self.seed + 9, big=4, max_y=self.h * .8)
        else:
            self.stars = None
        base = accent(sc, {"night": "1E2A4A", "dawn": "4A3A66", "day": "36506E", "sunset": "4A2A4E", "dusk": "2A2648"}[sc["time"]])
        snow = "E8F0FF" if sc["time"] in ("day", "dawn") else "C9B8E8"
        self.ridges = []
        heights = (.30, .24, .2, .17)
        for i in range(4):
            k = (i + 1) / 4
            c_top = hexmix(hor, base, .3 + .55 * k)
            c_bottom = hexmix(hor, hexmix(base, "05060C", .5), .55 + .45 * k)
            prof = ridge_line(256, self.seed + 20 + i, .52 - i * .05, 6)
            hpx = H * heights[i] * 1.9
            img = ridge_image(W * OVER * s, hpx * s, prof, .55, c_top, c_bottom, snow=snow if i < 2 else None,
                              seed=self.seed + 30 + i, shade=.22 + .05 * i)
            self.ridges.append((img, hpx, self.hy - hpx * .5 + i * H * .055 + H * .02, .16 + .23 * i))
        self.fog = soft_band(hexmix(hor, "FFFFFF", .25), 64, .5, .55)
        self.sun_glow = sprite(sun, 128, 1.6)
        self.sun_core = sprite("FFFFFF", 64, .9, .55)
        self.sunpos = (W * (.68 if sc.get("lightX") is None else sc["lightX"]), self.hy - H * (.13 if sc["time"] in ("sunset", "dawn") else .3))
        self.clouds = cloud_strip(s, W * 2, H * .22, self.seed + 40, lit=hexmix(sun, "FFFFFF", .5), shadow=hexmix(mid, hor, .5), density=.42)

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        if self.stars:
            draw_band(c, self.stars, cam, .05, H / 2, H * OVER)
        sx, sy, z = project(cam, .05, *self.sunpos)
        draw_sprite(c, self.sun_glow, sx, sy, 560 * z, alpha=.75)
        if self.scene["time"] != "night":
            draw_sprite(c, self.sun_core, sx, sy, 120 * z, alpha=.95)
        draw_tiled(c, self.clouds, cam, .1, self.hy - H * .3, H * .22, W * 2, t * 6, .55)

    def ground(self, c, cam, t, u):
        for i, (img, hpx, cy, depth) in enumerate(self.ridges):
            draw_band(c, img, cam, depth, cy, hpx)
            if i in (1, 2):
                draw_band(c, self.fog, cam, depth + .05, cy - hpx * .1, H * .12, .55, x_shift=12 * math.sin(t * .3 + i))


class Ocean(Set):
    horizon = .56

    def bake(self):
        sc, s = self.scene, self.scale
        top, mid, hor, sun = sky_colors(sc)
        self.sun = sun
        self.bg = sky_image(top, mid, hor, self.h)
        deep = accent(sc, {"night": "030814", "dawn": "1A2340", "day": "0E3A66", "sunset": "2A1530", "dusk": "0E1430"}[sc["time"]])
        self.sea = gradient_rows(128, [(0, hexmix(hor, deep, .35)), (.25, hexmix(hor, deep, .7)), (1, hexmix(deep, "000000", .35))], dither_seed=self.seed)
        self.sunpos = (W * (sc.get("lightX") or .5), self.hy - H * (.07 if sc["time"] in ("sunset", "dawn", "dusk") else .28))
        self.sun_glow = sprite(sun, 128, 1.5)
        self.sun_core = sprite("FFFFFF", 64, .8, .6)
        # Tileable wave highlights for three depths.
        self.waves = []
        for i, (rows, amp, alpha) in enumerate(((22, 1.2, .45), (14, 2.4, .55), (8, 4.5, .65))):
            w, h = int(W * s), int(H * .16 * s)
            hl = hexmix(hor, "FFFFFF", .35)

            def draw(cv, iw, ih, rows=rows, amp=amp, alpha=alpha, i=i):
                rng = np.random.default_rng(self.seed + 50 + i)
                for r in range(rows):
                    y = (r + .5) / rows * ih
                    path = skia.Path()
                    phase = rng.random() * TAU
                    freq = 2 + rng.integers(0, 3)
                    for k in range(65):
                        x = k / 64 * iw
                        yy = y + amp * s * math.sin(TAU * freq * k / 64 + phase)
                        (path.moveTo if k == 0 else path.lineTo)(x, yy)
                    cv.drawPath(path, paint(hl, 255 * alpha * (.4 + .6 * rng.random()), (.6 + .5 * i) * s))
            self.waves.append(baked(w, h, draw))
        self.glint = sprite(hexmix(sun, "FFFFFF", .5), 32, 1.2)
        rng = np.random.default_rng(self.seed + 60)
        self.glints = [(rng.normal(0, .06 + .1 * r), r, rng.random() * TAU, rng.random()) for r in rng.random(70)]
        self.reflect = streak(hexmix(sun, "FFFFFF", .3), 128, 32)
        prof = ridge_line(128, self.seed + 70, .45, 4)
        self.island = ridge_image(W * OVER * s, 40 * s, prof ** 3, .95, hexmix(hor, "10121C", .7), hexmix(hor, "10121C", .8))

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        sx, sy, z = project(cam, .05, *self.sunpos)
        draw_sprite(c, self.sun_glow, sx, sy, 620 * z, alpha=.8)
        draw_sprite(c, self.sun_core, sx, sy, 110 * z)

    def ground(self, c, cam, t, u):
        hy = self.hy
        draw_band(c, self.island, cam, .2, hy - 18, 40, .9)
        sea_h = H - hy + 120
        draw_band(c, self.sea, cam, .35, hy + sea_h / 2, sea_h)
        sx, _, z = project(cam, .3, self.sunpos[0], hy)
        _, top, _ = project(cam, .35, 0, hy)
        for i, img in enumerate(self.waves):
            band_y = hy + sea_h * (.08 + .3 * i)
            draw_tiled(c, img, cam, .4 + .2 * i, band_y, H * .16 * (1 + .6 * i), W, t * (8 + 10 * i) * (1 if i % 2 else -1), .85)
        for dx, r, ph, k in self.glints:
            y = top + (H - top) * (r ** 1.6) * .9 + 6
            x = sx + dx * W * (1 + 2.5 * r)
            a = max(0., math.sin(t * (3 + 4 * k) + ph)) ** 3
            draw_layer(c, self.reflect, x, y, (18 + 60 * r) * z, (3 + 6 * r) * z, a * .9)


class City(Set):
    horizon = .66

    def bake(self):
        sc, s = self.scene, self.scale
        time = sc["time"] if sc["time"] != "day" else "dusk"
        top, mid, hor, sun = sky_colors({**sc, "time": time})
        glow = accent(sc, "FF9A5A")
        self.bg = sky_image(top, mid, hexmix(hor, glow, .25), self.h)
        self.stars = star_layer(sc, 120, s, self.seed + 1, max_y=.4)
        self.layers = []
        warm, cool = "FFD08A", "9FD4FF"
        for i in range(3):
            rng = np.random.default_rng(self.seed + 10 + i)
            hgt = H * (.26 + .14 * i)
            body = hexmix(hexmix(top, "05060C", .55), hor, .4 - .13 * i)
            lit_frac = .18 + .1 * i

            def draw(cv, iw, ih, i=i, rng=rng, body=body, lit_frac=lit_frac):
                x = -20 * s
                while x < iw:
                    bw = (28 + rng.random() * (38 + 18 * i)) * s
                    bh = ih * (.25 + rng.random() * .72)
                    cv.drawRect(skia.Rect.MakeXYWH(x, ih - bh, bw, bh), paint(body))
                    if rng.random() < .3:
                        cv.drawRect(skia.Rect.MakeXYWH(x + bw * .4, ih - bh - 18 * s, 2 * s, 18 * s), paint(body))
                        cv.drawCircle(x + bw * .4 + s, ih - bh - 18 * s, 1.6 * s, paint("FF5555"))
                    if rng.random() < .25:
                        cv.drawRect(skia.Rect.MakeXYWH(x + bw * .15, ih - bh - 10 * s, bw * .7, 10 * s), paint(body))
                    step_x, step_y = (5.5 + i) * s, (8 + i * 1.5) * s
                    wx = x + 3 * s
                    while wx < x + bw - 4 * s:
                        wy = ih - bh + 8 * s
                        while wy < ih - 4 * s:
                            if rng.random() < lit_frac:
                                col = warm if rng.random() < .7 else cool
                                cv.drawRect(skia.Rect.MakeXYWH(wx, wy, (2.2 + .6 * i) * s, (3 + i) * s), paint(hexmix(body, col, .45 + .4 * rng.random())))
                            wy += step_y
                        wx += step_x
                    x += bw + rng.random() * 6 * s
            img = baked(W * OVER * s, hgt * s, draw)
            self.layers.append((img, hgt, .2 + .3 * i))
        self.haze = soft_band(hexmix(hor, glow, .45), 64, .55, .6)
        self.bokeh = [sprite(col, 64, 1.1, .7, .9) for col in ("FFB46A", "FF7A9A", "8FD0FF")]
        rng = np.random.default_rng(self.seed + 30)
        self.bokeh_pos = [(rng.random() * W, H * (.78 + rng.random() * .3), 30 + rng.random() * 70, rng.integers(0, 3), rng.random() * TAU) for _ in range(16)]
        self.trail = [streak("FFE2B0", 128, 12), streak("FF6A5A", 128, 12)]
        self.cars = [(rng.random(), rng.integers(0, 2), .6 + rng.random() * .8) for _ in range(18)]
        self.blink = sprite("FF4040", 32, 1.4)

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        draw_band(c, self.stars, cam, .05, H / 2, H * OVER)
        x = (t * 18) % (W * 1.4) - W * .2
        draw_sprite(c, self.blink, *project(cam, .1, x, H * .18)[:2], 14, alpha=.5 + .5 * (math.sin(t * 6) > 0))

    def ground(self, c, cam, t, u):
        hy = self.hy
        draw_band(c, self.haze, cam, .15, hy - H * .08, H * .3, .8)
        for i, (img, hgt, depth) in enumerate(self.layers):
            draw_band(c, img, cam, depth, hy + H * .06 * i - hgt / 2 + H * .1, hgt)
        road_y = hy + H * .2
        ox, oy, z = place(cam, .85)
        c.drawRect(skia.Rect.MakeXYWH(-50, H / 2 + (road_y - H / 2) * z + oy, W + 100, H), paint("07080E"))
        for k, (p, lane, speed) in enumerate(self.cars):
            img = self.trail[lane]
            pos = (p + t * .09 * speed * (1 if lane == 0 else -1)) % 1.2 - .1
            sx, sy, zz = project(cam, .85, pos * W, road_y + 8 + lane * 14)
            draw_layer(c, img, sx, sy, 90 * zz, 7 * zz, .85)

    def front(self, c, cam, t, u):
        for x, y, r, k, ph in self.bokeh_pos:
            sx, sy, z = project(cam, 1., x + 10 * math.sin(t * .5 + ph), y)
            draw_sprite(c, self.bokeh[k], sx, sy, r * z, alpha=.22 + .12 * math.sin(t + ph))


class NeonGrid(Set):
    horizon = .6

    def bake(self):
        sc, s = self.scene, self.scale
        a1 = accent(sc, "FF3DA0")
        pal = sc.get("palette") or []
        top = pal[0] if pal else "090320"
        self.a1, self.a2 = a1, "35E8FF"
        self.bg = sky_image(top, hexmix(top, "3A0B5A", .7), hexmix(a1, "FF8A5A", .3), self.h)
        self.stars = star_layer(sc, 160, s, self.seed + 1, max_y=.5)
        r = 150

        def sun(cv, iw, ih):
            p = skia.Paint(AntiAlias=True)
            p.setShader(skia.GradientShader.MakeLinear([(0, 0), (0, ih)], [color("FFE45A"), color(a1)]))
            cv.save()
            for k in range(7):
                gap_y = ih * (.55 + k * .07)
                cv.clipRect(skia.Rect.MakeXYWH(0, gap_y, iw, (1.5 + k * 1.6) * s), skia.ClipOp.kDifference)
            cv.drawCircle(iw / 2, ih / 2, iw / 2 - 2, p)
            cv.restore()
        self.sun = baked(2 * r * s, 2 * r * s, sun)
        self.sun_r = r
        self.sun_glow = sprite(a1, 128, 1.5)
        prof = ridge_line(200, self.seed + 3, .5, 5)
        self.mount = ridge_image(W * OVER * s, H * .16 * s, prof, .9, "1A0A33", "0A0418", rim=self.a2)
        fh = int(H * (1 - self.h) * s * .5)
        fw = int(W * OVER * s * .5)

        def floor(cv, iw, ih):
            cv.clear(color("0A0418"))
            p = paint(self.a2, 150, 1.2 * s)
            for k in range(-16, 17):
                cv.drawLine(iw / 2 + k * iw * .012, 0, iw / 2 + k * iw * .16, ih, p)
        self.floor = baked(fw, fh, floor)
        self.floor_h = fh / (s * .5)
        self.line = streak(self.a2, 256, 8)
        self.horizon_glow = soft_band(a1, 64, .5, .9)

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        draw_band(c, self.stars, cam, .05, H / 2, H * OVER)
        sx, sy, z = project(cam, .1, W / 2, self.hy - self.sun_r * .55)
        draw_sprite(c, self.sun_glow, sx, sy, self.sun_r * 4.4 * z, alpha=.7)
        draw_layer(c, self.sun, sx, sy, self.sun_r * 2 * z, self.sun_r * 2 * z)

    def ground(self, c, cam, t, u):
        hy = self.hy
        draw_band(c, self.mount, cam, .2, hy - H * .08 + 2, H * .16)
        ox, oy, z = place(cam, .6)
        top = H / 2 + (hy - H / 2) * z + oy
        draw_layer(c, self.floor, W / 2 + ox, top + self.floor_h * z / 2, W * OVER * z, self.floor_h * z)
        speed = .6 if self.scene["camera"] == "flyover" else .25
        for k in range(14):
            d = ((k / 14) + t * speed * .25) % 1
            y = top + (H - top) * d ** 2.2
            draw_layer(c, self.line, W / 2 + ox, y, W * OVER * z * 1.3, (1.5 + 5 * d) * z, .35 + .6 * d)
        draw_band(c, self.horizon_glow, cam, .5, hy, 60, .9)


class Studio(Set):
    horizon = .72
    subject_depth = .7

    def bake(self):
        sc, s = self.scene, self.scale
        a = accent(sc, "6CCBFF")
        pal = sc.get("palette") or []
        base = pal[0] if pal else "0B1020"
        self.accent = a
        h, w = 160, 90
        yy, xx = np.mgrid[:h, :w].astype(np.float32)
        r = np.hypot((xx / w - .5) * 1.1, yy / h - .42)
        k = np.clip(1 - r * 1.6, 0, 1) ** 1.6
        c0 = np.array(rgb3(hexmix(base, "000000", .5)), np.float32) / 255
        c1 = np.array(rgb3(hexmix(base, a, .35)), np.float32) / 255
        rgb = c0 * (1 - k[..., None]) + c1 * k[..., None]
        self.bg = image_from(np.concatenate([rgb, np.ones((h, w, 1), np.float32)], -1))
        self.floor = gradient_rows(64, [(0, hexmix(base, a, .25)), (.15, hexmix(base, "000000", .2)), (1, hexmix(base, "000000", .7))])
        self.floor_edge = soft_band(hexmix(a, "FFFFFF", .3), 32, .5, .5)
        self.spot = wedge_rays(s, (W * .5, -H * .05), 3, hexmix(a, "FFFFFF", .55), self.seed + 2, spread=.22, length=1.0, alpha=.35)
        self.sweep = diagonal_sweep(s, "FFFFFF", 60)
        self.ped = None
        if sc.get("subject") in ("product", "bottle", "phone", "device", "crystal", "emblem", "logo", "coffee_cup", "orb", "heart", "car"):
            def ped(cv, iw, ih):
                p = skia.Paint(AntiAlias=True)
                p.setShader(skia.GradientShader.MakeLinear([(0, 0), (iw, 0)], [color(hexmix(base, "000000", .4)), color(hexmix(base, a, .45)), color(hexmix(base, "000000", .5))]))
                cv.drawRect(skia.Rect.MakeXYWH(0, ih * .25, iw, ih * .75), p)
                cv.drawOval(skia.Rect.MakeXYWH(0, 0, iw, ih * .5), paint(hexmix(base, a, .5)))
                cv.drawOval(skia.Rect.MakeXYWH(iw * .03, ih * .02, iw * .94, ih * .46), paint(hexmix(base, a, .25)))
            self.ped = baked(320 * s, 120 * s, ped)

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, .05, H / 2, H * OVER)
        draw_band(c, self.spot, cam, .1, H / 2, H, .9)

    def ground(self, c, cam, t, u):
        hy = self.hy
        floor_h = H - hy + 140
        draw_band(c, self.floor, cam, .6, hy + floor_h / 2, floor_h)
        draw_band(c, self.floor_edge, cam, .6, hy, 22, .6)
        if self.ped:
            sx, sy, z = project(cam, .7, W / 2, hy + 6)
            draw_layer(c, self.ped, sx, sy + 40 * z, 320 * z, 120 * z)

    def front(self, c, cam, t, u):
        x = lerp(-W * .6, W * 1.6, (t * .16) % 1.5 / 1.5)
        draw_layer(c, self.sweep, x, H / 2, W * .9, H * 1.1, .5)


class Abstract(Set):
    horizon = .6

    def bake(self):
        sc, s = self.scene, self.scale
        pal = list(sc.get("palette") or [])
        base = pal[0] if pal else "07081A"
        cols = (pal[1:] + ["5B5BFF", "FF4FA3", "2FD6C8", "FFB547"])[:4]
        self.bg = gradient_rows(128, [(0, hexmix(base, "000000", .2)), (1, hexmix(base, "000000", .5))])
        self.blobs = [sprite(col, 128, 1.4, 0, .85) for col in cols]
        rng = np.random.default_rng(self.seed)
        self.paths = [(rng.random() * TAU, .2 + rng.random() * .35, .15 + rng.random() * .2, .7 + rng.random() * .5) for _ in range(4)]
        w, h = int(W * s), int(H * .5 * s)
        line_col = hexmix(cols[0], "FFFFFF", .6)

        def ribbons(cv, iw, ih):
            for k in range(14):
                path = skia.Path()
                ph = k * .22
                for i in range(97):
                    x = i / 96 * iw
                    y = ih * (.5 + .32 * math.sin(TAU * i / 96 + ph) * math.cos(TAU * i / 192 + ph * .5))
                    (path.moveTo if i == 0 else path.lineTo)(x, y)
                cv.drawPath(path, paint(line_col, 30 + 10 * (k % 3), 1.1 * s))
        self.ribbons = baked(w, h, ribbons)

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        for img, (ph, rx, ry, sp) in zip(self.blobs, self.paths):
            x = W * (.5 + rx * math.sin(t * .35 * sp + ph))
            y = H * (.45 + ry * math.cos(t * .27 * sp + ph * 1.3))
            sx, sy, z = project(cam, .2, x, y)
            draw_sprite(c, img, sx, sy, W * (1.05 + .15 * math.sin(t * .5 + ph)) * z, alpha=.75)
        draw_tiled(c, self.ribbons, cam, .35, H * .55, H * .5, W, t * 22, .9)


class Forest(Set):
    horizon = .66

    def bake(self):
        sc, s = self.scene, self.scale
        top, mid, hor, sun = sky_colors(sc)
        self.bg = sky_image(top, mid, hor, self.h)
        self.sunpos = (W * (sc.get("lightX") or .62), self.hy - H * .22)
        self.sun_glow = sprite(sun, 128, 1.4)
        self.rays = wedge_rays(s, self.sunpos, 9, hexmix(sun, "FFFFFF", .4), self.seed + 1, spread=1.2, length=1.1, alpha=.4)
        base = accent(sc, "1E3A2E")
        self.layers = []
        for i in range(4):
            rng = np.random.default_rng(self.seed + 10 + i)
            k = (i + 1) / 4
            col = hexmix(hor, hexmix(base, "050806", .4 * k), .35 + .6 * k)
            hgt = H * (.2 + .07 * i)

            def draw(cv, iw, ih, rng=rng, col=col, i=i):
                x = -10 * s
                p = paint(col)
                cv.drawRect(skia.Rect.MakeXYWH(0, ih * .8, iw, ih * .2), p)
                while x < iw + 20 * s:
                    th = ih * (.45 + rng.random() * .5)
                    tw = th * (.28 + rng.random() * .1)
                    base_y = ih * (.86 + rng.random() * .08)
                    for tier in range(5):
                        f = tier / 5
                        path = skia.Path()
                        y0 = base_y - th * f * .85
                        half = tw * (1 - f * .75) * .5
                        path.moveTo(x - half, y0)
                        path.lineTo(x, y0 - th * .38)
                        path.lineTo(x + half, y0)
                        path.close()
                        cv.drawPath(path, p)
                    x += tw * (.45 + rng.random() * .4)
            img = baked(W * OVER * s, hgt * s, draw)
            self.layers.append((img, hgt, .18 + .24 * i, self.hy - hgt / 2 + H * (.03 + .065 * i)))
        self.fog = soft_band(hexmix(hor, "FFFFFF", .3), 64, .5, .7)

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        sx, sy, z = project(cam, .05, *self.sunpos)
        draw_sprite(c, self.sun_glow, sx, sy, 520 * z, alpha=.85)

    def ground(self, c, cam, t, u):
        for i, (img, hgt, depth, cy) in enumerate(self.layers):
            draw_band(c, img, cam, depth, cy, hgt)
            if i < 3:
                draw_band(c, self.fog, cam, depth + .05, cy + hgt * .25, H * .1, .5, x_shift=10 * math.sin(t * .25 + i))
        draw_band(c, self.rays, cam, .3, H / 2, H, .55 + .2 * math.sin(t * .8))


class Desert(Set):
    horizon = .6

    def bake(self):
        sc, s = self.scene, self.scale
        top, mid, hor, sun = sky_colors(sc)
        self.bg = sky_image(top, mid, hor, self.h)
        self.sunpos = (W * (sc.get("lightX") or .32), self.hy - H * (.08 if sc["time"] in ("sunset", "dawn") else .3))
        self.sun_glow = sprite(sun, 128, 1.4)
        self.sun_core = sprite("FFF3D6", 64, .7, .7)
        sand = accent(sc, "D89A5B")
        self.dunes = []
        for i in range(4):
            k = (i + 1) / 4
            prof = ridge_line(128, self.seed + 10 + i, .3, 3)
            hgt = H * (.16 + .05 * i)
            c_top = hexmix(hor, sand, .35 + .6 * k)
            c_bot = hexmix(sand, "3A1E10", .35 + .3 * k)
            img = ridge_image(W * OVER * s, hgt * s, prof, .7, c_top, c_bot, shade=.55, seed=self.seed + 20 + i)
            self.dunes.append((img, hgt, .18 + .25 * i, self.hy + H * (.0 + .085 * i)))
        self.haze = soft_band(hexmix(hor, sun, .4), 64, .5, .6)

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        sx, sy, z = project(cam, .05, *self.sunpos)
        draw_sprite(c, self.sun_glow, sx, sy, 600 * z, alpha=.85)
        draw_sprite(c, self.sun_core, sx, sy, 140 * z)

    def ground(self, c, cam, t, u):
        draw_band(c, self.haze, cam, .1, self.hy, H * .14, .7)
        for img, hgt, depth, cy in self.dunes:
            draw_band(c, img, cam, depth, cy, hgt)
        ox, oy, z = place(cam, .95)
        last = self.dunes[-1]
        c.drawRect(skia.Rect.MakeXYWH(-60, H / 2 + (last[3] + last[1] * .45 - H / 2) * z + oy, W + 120, H), paint(hexmix(accent(self.scene, "D89A5B"), "3A1E10", .62)))


class Aurora(Set):
    horizon = .7

    def bake(self):
        sc, s = self.scene, self.scale
        pal = sc.get("palette") or []
        green, violet = (pal[1] if len(pal) > 1 else "3CFFB0"), accent(sc, "A45CFF")
        self.bg = sky_image("01030A", "061229", "0E2440", self.h)
        self.stars = star_layer(sc, 420, s, self.seed + 1, big=8, max_y=self.h)
        self.curtains = []
        for i in range(2):
            h, w = 200, 360
            xs = np.linspace(0, TAU * (1.5 + i * .4), w, dtype=np.float32)
            base = .62 + .12 * np.sin(xs + i) + .05 * np.sin(xs * 3.1 + 2 * i)
            length = .35 + .2 * fbm(1, w, 40, 3, self.seed + 5 + i)[0]
            stri = fbm(1, w, 3, 2, self.seed + 9 + i)[0]
            yy = np.linspace(0, 1, h, dtype=np.float32)[:, None]
            d = base[None, :] - yy
            inten = np.where(d > 0, np.exp(-d / length[None, :] * 2.2), np.exp(d / .015)) * (.45 + .75 * stri[None, :])
            g, v = np.array(rgb3(green), np.float32) / 255, np.array(rgb3(violet), np.float32) / 255
            mixv = np.clip(d / (length[None, :] * 1.1), 0, 1)[..., None]
            rgb = g * (1 - mixv) + v * mixv
            self.curtains.append(image_from(np.concatenate([rgb, np.clip(inten * .9, 0, 1)[..., None]], -1)))
        prof = ridge_line(160, self.seed + 20, .45, 5)
        self.hills = ridge_image(W * OVER * s, H * .2 * s, prof * .6 + .2, .9, "AFC6E8", "1A2440", rim=hexmix(green, "FFFFFF", .5), seed=self.seed + 21, shade=.4)
        self.lake = gradient_rows(64, [(0, "0A1A2E"), (1, "02050C")])

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        draw_band(c, self.stars, cam, .06, H / 2, H * OVER)
        for i, img in enumerate(self.curtains):
            breathe = .65 + .35 * math.sin(t * (.7 + .3 * i) + i * 2)
            draw_band(c, img, cam, .12 + .06 * i, H * (.3 + .06 * i), H * (.55 + .05 * math.sin(t * .5 + i)), breathe,
                      width=W * 1.6, x_shift=(-1) ** i * 40 * math.sin(t * .18 + i))

    def ground(self, c, cam, t, u):
        hy = self.hy
        draw_band(c, self.hills, cam, .45, hy - H * .05, H * .2)
        lake_h = H - hy + 140
        draw_band(c, self.lake, cam, .6, hy + H * .05 + lake_h / 2, lake_h)
        ox, oy, z = place(cam, .6)
        c.save()
        c.clipRect(skia.Rect.MakeXYWH(-50, H / 2 + (hy + H * .05 - H / 2) * z + oy, W + 100, H))
        for i, img in enumerate(self.curtains):
            c.save()
            cy = H / 2 + (hy + H * .05 - H / 2) * z + oy
            c.translate(0, cy)
            c.scale(1, -.5)
            c.translate(0, -cy)
            draw_band(c, img, cam, .12 + .06 * i, cy - H * .25, H * .5, .25 * (.65 + .35 * math.sin(t * (.7 + .3 * i) + i * 2)),
                      width=W * 1.6, x_shift=(-1) ** i * 40 * math.sin(t * .18 + i))
            c.restore()
        c.restore()


class Clouds(Set):
    horizon = .62

    def bake(self):
        sc, s = self.scene, self.scale
        top, mid, hor, sun = sky_colors(sc)
        self.bg = sky_image(top, mid, hor, self.h, below=hexmix(hor, "FFFFFF", .2))
        self.sunpos = (W * (sc.get("lightX") or .7), self.hy - H * (.12 if sc["time"] in ("sunset", "dawn") else .32))
        self.sun_glow = sprite(sun, 128, 1.3)
        self.sun_core = sprite("FFFFFF", 64, .8, .6)
        lit = hexmix(sun, "FFFFFF", .55)
        self.layers = [cloud_strip(s, W * 2, H * (.22 + .1 * i), self.seed + i, lit=lit, shadow=hexmix(mid, hor, .3 + .2 * i), density=.55 + .1 * i) for i in range(3)]

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        sx, sy, z = project(cam, .05, *self.sunpos)
        draw_sprite(c, self.sun_glow, sx, sy, 640 * z, alpha=.85)
        draw_sprite(c, self.sun_core, sx, sy, 120 * z)

    def ground(self, c, cam, t, u):
        fly = 2.2 if self.scene["camera"] == "flyover" else 1.
        for i, img in enumerate(self.layers):
            hgt = H * (.22 + .1 * i)
            draw_tiled(c, img, cam, .2 + .3 * i, self.hy + H * (.03 + .12 * i), hgt, W * 2, t * (6 + 12 * i) * fly)


class Underwater(Set):
    horizon = .8

    def bake(self):
        sc, s = self.scene, self.scale
        pal = sc.get("palette") or []
        top = pal[0] if pal else "2BB3C9"
        self.bg = gradient_rows(128, [(0, top), (.35, hexmix(top, "0A3A66", .6)), (1, "020B1E")], dither_seed=self.seed)
        self.rays = wedge_rays(s, (W * .5, -H * .15), 11, "D8FFFF", self.seed + 1, spread=.9, length=1.2, alpha=.35)
        h, w = 96, 160
        n = fbm(h, w, 14, 3, self.seed + 2, wrap_x=True)
        lines = np.clip(1 - np.abs(n - .5) * 14, 0, 1) ** 2
        self.caustic = image_from(np.concatenate([np.ones((h, w, 3), np.float32) * np.array([.85, 1, 1], np.float32), (lines * .55)[..., None]], -1))
        prof = ridge_line(160, self.seed + 3, .6, 5)
        self.floor = ridge_image(W * OVER * s, H * .22 * s, prof, .7, "1C4A5A", "03101C", seed=self.seed + 4)
        self.bubble = baked(32 * s, 32 * s, lambda cv, iw, ih: (cv.drawCircle(iw / 2, ih / 2, iw * .4, paint("E8FFFF", 190, 1.4 * s)), cv.drawCircle(iw * .4, ih * .38, iw * .09, paint("FFFFFF", 220))))
        rng = np.random.default_rng(self.seed + 5)
        self.bubbles = [(rng.random(), rng.random(), 4 + rng.random() * 12, rng.random() * TAU) for _ in range(26)]

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        draw_tiled(c, self.caustic, cam, .1, H * .12, H * .3, W * 1.2, t * 14, .7)
        draw_band(c, self.rays, cam, .15, H / 2, H, .6 + .25 * math.sin(t * .9), x_shift=18 * math.sin(t * .4))

    def ground(self, c, cam, t, u):
        draw_band(c, self.floor, cam, .6, H * .86, H * .22)

    def front(self, c, cam, t, u):
        for x, y, r, ph in self.bubbles:
            yy = (y - t * .07 * (1 + r / 10)) % 1.1
            sx, sy, z = project(cam, .8, W * (x + .02 * math.sin(t * 2 + ph)), H * yy)
            draw_sprite(c, self.bubble, sx, sy, r * z, alpha=.8)


class Tech(Set):
    horizon = .66

    def bake(self):
        sc, s = self.scene, self.scale
        pal = sc.get("palette") or []
        base = pal[0] if pal else "040A1C"
        a = accent(sc, "38D6FF")
        self.a = a
        self.bg = gradient_rows(128, [(0, hexmix(base, "000000", .3)), (.6, base), (1, hexmix(base, a, .12))], dither_seed=self.seed)

        def dots(cv, iw, ih):
            p = paint(a, 55)
            step = 26 * s
            y = 0
            while y < ih:
                x = 0
                while x < iw:
                    cv.drawCircle(x, y, .9 * s, p)
                    x += step
                y += step
        self.grid = baked(W * OVER * s * .5, H * OVER * s * .5, lambda cv, iw, ih: dots(cv, iw, ih))
        fh, fw = int(H * (1 - self.h) * s * .5), int(W * OVER * s * .5)

        def floor(cv, iw, ih):
            p = paint(a, 90, .9 * s)
            for k in range(-14, 15):
                cv.drawLine(iw / 2 + k * iw * .015, 0, iw / 2 + k * iw * .13, ih, p)
            for k in range(1, 14):
                y = ih * (k / 14) ** 2.1
                cv.drawLine(0, y, iw, y, p)
        self.floor = baked(fw, fh, floor)
        self.floor_h = fh / (s * .5)
        self.scan = streak(a, 256, 16)
        self.dot = sprite(hexmix(a, "FFFFFF", .4), 32, 1.6, .25)
        rng = np.random.default_rng(self.seed + 3)
        self.columns = [(rng.random(), rng.random(), .5 + rng.random()) for _ in range(30)]

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        draw_band(c, self.grid, cam, .15, H / 2, H * OVER, .8)
        for x, y, sp in self.columns:
            for k in range(4):
                yy = (y - t * .06 * sp - k * .025) % 1
                sx, sy, z = project(cam, .25, x * W, yy * H * self.h)
                draw_sprite(c, self.dot, sx, sy, (7 - k) * z, alpha=.8 - k * .18)

    def ground(self, c, cam, t, u):
        ox, oy, z = place(cam, .55)
        top = H / 2 + (self.hy - H / 2) * z + oy
        draw_layer(c, self.floor, W / 2 + ox, top + self.floor_h * z / 2, W * OVER * z, self.floor_h * z, .9)
        y = (t * .22 % 1.2 - .1) * H
        draw_layer(c, self.scan, W / 2, y, W * 1.4, 10, .35)


class Warp(Set):
    horizon = .5

    def bake(self):
        sc = self.scene
        pal = sc.get("palette") or []
        self.base = pal[0] if pal else "020310"
        self.col = accent(sc, "9FC8FF")
        self.bg = gradient_rows(64, [(0, self.base), (.5, hexmix(self.base, self.col, .18)), (1, self.base)])
        self.core = sprite(hexmix(self.col, "FFFFFF", .5), 128, 1.3)
        rng = np.random.default_rng(self.seed)
        self.stars = [(rng.random() * TAU, rng.random(), .4 + rng.random()) for _ in range(150)]

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        cx, cy, z = project(cam, .5, W / 2, H * .45)
        draw_sprite(c, self.core, cx, cy, (260 + 200 * u) * z, alpha=.8)
        speed = .25 + 1.1 * ease_in(u)
        for a, d, k in self.stars:
            dist = ((d + t * speed * .35 * k) % 1.) ** 2.2
            r0 = 20 + dist * H * .9
            r1 = r0 + (10 + dist * 220) * speed
            col = hexmix(self.base, hexmix(self.col, "FFFFFF", .5), min(1, .25 + dist * 1.4))
            c.drawLine(cx + math.cos(a) * r0, cy + math.sin(a) * r0, cx + math.cos(a) * r1, cy + math.sin(a) * r1,
                       paint(col, 255, .8 + 2.6 * dist))


class Cafe(Set):
    horizon = .7
    subject_depth = .7

    def bake(self):
        sc, s = self.scene, self.scale
        pal = sc.get("palette") or []
        base = pal[0] if pal else "2A160E"
        warm = accent(sc, "FFB060")
        self.bg = gradient_rows(64, [(0, hexmix(base, "000000", .45)), (.7, base), (1, hexmix(base, warm, .2))])

        def bokeh(cv, iw, ih):
            rng = np.random.default_rng(self.seed)
            blur = skia.Paint(ImageFilter=skia.ImageFilters.Blur(9 * s, 9 * s))
            cv.saveLayer(None, blur)
            for _ in range(38):
                x, y = rng.random() * iw, ih * (.1 + rng.random() * .7)
                r = (14 + rng.random() * 46) * s
                cv.drawCircle(x, y, r, paint(hexmix(warm, ["FFE2B0", "FF8A50", "FFF4E0"][rng.integers(0, 3)], rng.random()), 60 + rng.random() * 90))
            cv.restore()
        self.bokeh = baked(W * OVER * s * .5, H * OVER * s * .5, bokeh)
        th, tw = int(H * .4 * s * .5), int(W * OVER * s * .5)
        n = fbm(th, tw, 40, 4, self.seed + 1)
        rows = np.linspace(0, 1, th, dtype=np.float32)[:, None]
        streaks = fbm(th, tw, 3, 2, self.seed + 2)
        streaks = np.repeat(streaks[:, :1], tw, 1) * .5 + fbm(th, tw, 120, 2, self.seed + 3) * .5
        wood0, wood1 = np.array(rgb3("5A3220"), np.float32) / 255, np.array(rgb3("A8673E"), np.float32) / 255
        k = np.clip(streaks * .8 + n * .3 - rows * .25, 0, 1)[..., None]
        rgb = wood0 * (1 - k) + wood1 * k
        rgb *= (1.15 - rows * .55)[..., None]
        self.table = image_from(np.concatenate([np.clip(rgb, 0, 1), np.ones((th, tw, 1), np.float32)], -1))
        self.edge = soft_band("FFD9A0", 32, .5, .55)
        self.mote = sprite("FFD9A0", 32, 1.8)
        rng = np.random.default_rng(self.seed + 4)
        self.motes = [(rng.random(), rng.random() * .7, rng.random() * TAU) for _ in range(24)]

    def sky(self, c, cam, t, u):
        draw_band(c, self.bg, cam, 0, H / 2, H * OVER)
        draw_band(c, self.bokeh, cam, .12, H / 2, H * OVER, .95, x_shift=-10 * u)

    def ground(self, c, cam, t, u):
        draw_band(c, self.table, cam, .65, self.hy + H * .2, H * .4)
        draw_band(c, self.edge, cam, .65, self.hy, 14, .5)

    def front(self, c, cam, t, u):
        for x, y, ph in self.motes:
            sx, sy, z = project(cam, .8, W * (x + .03 * math.sin(t * .4 + ph)), H * ((y - t * .01) % .75))
            draw_sprite(c, self.mote, sx, sy, 6 * z, alpha=.35 + .3 * math.sin(t * 1.3 + ph))


SETS = {
    "space": Space, "moon_surface": Moon, "mars_surface": Moon, "mountains": Mountains, "ocean": Ocean,
    "city_night": City, "neon_grid": NeonGrid, "studio": Studio, "abstract": Abstract, "forest": Forest,
    "desert": Desert, "aurora": Aurora, "clouds": Clouds, "underwater": Underwater, "tech": Tech,
    "warp": Warp, "cafe": Cafe,
}
