"""Hero subjects for the Malik Motion cinema engine.

Each subject bakes its expensive look once (shaded sprites, textures, rotation
frames) and per frame only places sprites, numpy-shaded spheres and a few
opaque vector shapes.
"""
import math

import numpy as np
import skia

from cinema_core import (BOLD, H, LINEAR, TAU, W, baked, clamp01, color, draw_layer, draw_sprite, ease_in,
                         ease_in_out, ease_out, ease_out_back, fbm, hexmix, image_from, lerp, paint, rgb3, seg,
                         sprite, streak, text_image)

# ------------------------------------------------------------- spheres ----
SPHERE_MAX_PX = 380


class Sphere:
    """Numpy-lit rotating sphere from an equirectangular texture."""

    def __init__(self, texture, diameter_px, light=(-.55, -.45, .7), ambient=.06, spec=0., night=None,
                 atmosphere=None, rim=.0):
        d = int(max(24, min(SPHERE_MAX_PX, diameter_px)))
        self.d = d
        yy, xx = np.mgrid[:d, :d].astype(np.float32)
        nx = (xx + .5 - d / 2) / (d / 2)
        ny = (yy + .5 - d / 2) / (d / 2)
        r2 = nx * nx + ny * ny
        self.alpha = np.clip((1 - np.sqrt(r2)) * d / 2 + .5, 0, 1).astype(np.float32)
        inside = r2 < 1.02
        self.idx = np.nonzero(inside.ravel())[0]
        nx, ny = nx.ravel()[self.idx], ny.ravel()[self.idx]
        nz = np.sqrt(np.clip(1 - nx * nx - ny * ny, 0, 1))
        lat = np.arcsin(np.clip(ny, -1, 1))
        self.lon = (np.arctan2(nx, nz) / TAU).astype(np.float32)
        th, tw = texture.shape[:2]
        self.tex, self.tw = texture, tw
        self.v = np.clip(((lat / math.pi + .5) * (th - 1)).astype(np.int32), 0, th - 1)
        L = np.array(light, np.float32)
        L /= np.linalg.norm(L)
        lam = np.clip(nx * L[0] + ny * L[1] + nz * L[2], -1, 1)
        day = np.clip((lam + .08) / .35, 0, 1)
        self.shade = (ambient + (1 - ambient) * np.clip(lam, 0, 1) ** .85)[:, None].astype(np.float32)
        self.day = day[:, None].astype(np.float32)
        rim_term = (1 - nz) ** 3
        self.add = np.zeros((len(self.idx), 3), np.float32)
        if atmosphere:
            a = np.array(rgb3(atmosphere), np.float32) / 255
            self.add += a[None, :] * (rim_term * (.25 + .75 * np.clip(lam + .3, 0, 1)) * .9)[:, None]
        if spec:
            hv = L + np.array([0, 0, 1], np.float32)
            hv /= np.linalg.norm(hv)
            self.spec = (np.clip(nx * hv[0] + ny * hv[1] + nz * hv[2], 0, 1) ** 40 * spec)[:, None].astype(np.float32)
        else:
            self.spec = None
        self.night = night
        self.cache = (None, None)

    def image(self, rotation):
        key = round(rotation * self.tw * 2) / (self.tw * 2)
        if self.cache[0] == key:
            return self.cache[1]
        u = (((self.lon + key) % 1) * (self.tw - 1)).astype(np.int32)
        texel = self.tex[self.v, u]
        rgb = texel[:, :3] * self.shade
        if self.spec is not None:
            rgb += self.spec * texel[:, 3:4]  # texture alpha channel = specular mask (oceans)
        if self.night is not None:
            rgb += self.night[self.v, u][:, None] * (1 - self.day) * np.array([1., .78, .4], np.float32)
        rgb += self.add
        out = np.zeros((self.d * self.d, 4), np.float32)
        out[self.idx, :3] = np.clip(rgb, 0, 1)
        out[:, 3] = self.alpha.ravel()
        img = image_from(out.reshape(self.d, self.d, 4))
        self.cache = (key, img)
        return img


def earth_texture(seed, th=256, tw=512):
    lat = np.linspace(-1, 1, th, dtype=np.float32)[:, None]
    n = fbm(th, tw, 70, 6, seed, wrap_x=True)
    n = n + .08 * (1 - np.abs(lat) * 1.2)
    land = np.clip((n - .53) * 18, 0, 1)
    dry = fbm(th, tw, 40, 4, seed + 1, wrap_x=True)
    desert = np.clip((dry - .5) * 4, 0, 1) * np.exp(-((np.abs(lat) - .28) / .14) ** 2)
    green = np.array(rgb3("3C7A3A"), np.float32) / 255
    forest = np.array(rgb3("1F4D2B"), np.float32) / 255
    sand = np.array(rgb3("C9A76A"), np.float32) / 255
    landc = green * (1 - dry[..., None]) + forest * dry[..., None]
    landc = landc * (1 - desert[..., None]) + sand * desert[..., None]
    shallow = np.clip(1 - (.53 - n) * 9, 0, 1)
    ocean = np.array(rgb3("0A2A66"), np.float32) / 255 * (1 - shallow[..., None]) + np.array(rgb3("1F6FB8"), np.float32) / 255 * shallow[..., None]
    rgb = ocean * (1 - land[..., None]) + landc * land[..., None]
    ice = np.clip((np.abs(lat) - .78) * 9, 0, 1)
    rgb = rgb * (1 - ice[..., None]) + .95 * ice[..., None]
    clouds = fbm(th, tw, 46, 6, seed + 2, gain=.55, wrap_x=True)
    cl = np.clip((clouds - .5) * 3.2, 0, 1) * .85
    rgb = rgb * (1 - cl[..., None]) + np.array([.97, .98, 1.], np.float32) * cl[..., None]
    tex = np.concatenate([rgb, ((1 - land) * (1 - cl))[..., None]], -1).astype(np.float32)
    lights = (np.random.default_rng(seed + 3).random((th, tw)) > .965).astype(np.float32) * land * (1 - cl) * (1 - ice)
    return tex, lights * .9


def rocky_texture(seed, base="9A9890", dark="4A4A50", th=192, tw=384, craters=120):
    n = fbm(th, tw, 50, 6, seed, wrap_x=True)
    maria = np.clip((fbm(th, tw, 90, 3, seed + 1, wrap_x=True) - .55) * 5, 0, 1)
    v = n * .55 + .45 - maria * .35
    rng = np.random.default_rng(seed + 2)
    yy, xx = np.mgrid[:th, :tw].astype(np.float32)
    for _ in range(craters):
        cy, cx, r = rng.random() * th, rng.random() * tw, 2 + rng.random() ** 3 * 14
        dx = np.minimum(np.abs(xx - cx), tw - np.abs(xx - cx))
        dist = np.hypot(dx, (yy - cy) * 1.0) / r
        bowl = np.where(dist < 1, -.22 * (1 - dist ** 2), 0) + np.where((dist >= .85) & (dist < 1.25), .12 * (1 - np.abs(dist - 1.05) / .2), 0)
        v = v + bowl
    b, d = np.array(rgb3(base), np.float32) / 255, np.array(rgb3(dark), np.float32) / 255
    v = np.clip(v, 0, 1)[..., None]
    rgb = d * (1 - v) + b * v
    return np.concatenate([rgb, np.zeros((th, tw, 1), np.float32)], -1).astype(np.float32)


def mars_texture(seed):
    tex = rocky_texture(seed, "D27A48", "6A2E1C", craters=60)
    lat = np.linspace(-1, 1, tex.shape[0], dtype=np.float32)[:, None]
    cap = np.clip((np.abs(lat) - .85) * 12, 0, 1)
    tex[..., :3] = tex[..., :3] * (1 - cap[..., None]) + .95 * cap[..., None]
    return tex


def gas_texture(seed, base="D9A066", th=192, tw=384):
    lat = np.linspace(-1, 1, th, dtype=np.float32)[:, None]
    turb = fbm(th, tw, 30, 5, seed, wrap_x=True)
    bands = np.sin(lat * 22 + turb * 3.2) * .5 + .5
    c0 = np.array(rgb3(base), np.float32) / 255
    c1 = np.array(rgb3(hexmix(base, "FFF2DC", .6)), np.float32) / 255
    c2 = np.array(rgb3(hexmix(base, "6A3A22", .5)), np.float32) / 255
    rgb = c0 * (1 - bands[..., None]) + c1 * bands[..., None]
    dark = np.clip((np.sin(lat * 9 + 1) - .6) * 2, 0, 1)[..., None]
    rgb = rgb * (1 - dark * .6) + c2 * dark * .6
    yy, xx = np.mgrid[:th, :tw].astype(np.float32)
    spot = np.exp(-(((xx - tw * .3) / (tw * .035)) ** 2 + ((yy - th * .62) / (th * .03)) ** 2))[..., None]
    rgb = rgb * (1 - spot * .8) + np.array(rgb3("B5462A"), np.float32) / 255 * spot * .8
    return np.concatenate([rgb, np.zeros((th, tw, 1), np.float32)], -1).astype(np.float32)


def ball_texture(seed, th=128, tw=256):
    yy, xx = np.mgrid[:th, :tw].astype(np.float32)
    lat = (yy / th - .5) * math.pi
    lon = xx / tw * TAU
    v = np.stack([np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)], -1)
    phi = (1 + 5 ** .5) / 2
    centers = np.array([(0, 1, phi), (0, -1, phi), (0, 1, -phi), (0, -1, -phi), (1, phi, 0), (-1, phi, 0),
                        (1, -phi, 0), (-1, -phi, 0), (phi, 0, 1), (-phi, 0, 1), (phi, 0, -1), (-phi, 0, -1)], np.float32)
    centers /= np.linalg.norm(centers, axis=1, keepdims=True)
    dots = (v[..., None, :] * centers[None, None]).sum(-1).max(-1)
    black = (dots > .93).astype(np.float32)[..., None]
    seams = np.clip(1 - np.abs(dots - .8) * 40, 0, 1)[..., None] * .4
    rgb = np.ones((th, tw, 3), np.float32) * .96 * (1 - black) + .08 * black
    rgb = rgb * (1 - seams)
    return np.concatenate([rgb, np.zeros((th, tw, 1), np.float32)], -1).astype(np.float32)


# --------------------------------------------------------------- helpers ----
def rotations(img, count):
    """Pre-rotate a sprite: per-frame rotation is the slow raster path."""
    w, h = img.width(), img.height()
    side = int(math.ceil(math.hypot(w, h)))
    frames = []
    for k in range(count):
        def draw(c, iw, ih, k=k):
            c.translate(iw / 2, ih / 2)
            c.rotate(360 * k / count)
            c.drawImage(img, -w / 2, -h / 2, LINEAR, None)
        frames.append(baked(side, side, draw))
    return frames, side


def draw_rotated(c, frames, side_px, content_px, x, y, size, angle, alpha=1.):
    """angle in turns; crossfade neighbouring pre-rotated frames for smoothness.
    size is the design-space width of the unrotated content."""
    n = len(frames)
    pos = (angle % 1) * n
    k = int(pos) % n
    f = pos - int(pos)
    box = size * side_px / content_px
    draw_layer(c, frames[k], x, y, box, box, alpha)
    if f > .02:
        draw_layer(c, frames[(k + 1) % n], x, y, box, box, alpha * f)


def lin_grad(x0, y0, x1, y1, stops):
    p = skia.Paint(AntiAlias=True)
    p.setShader(skia.GradientShader.MakeLinear([(x0, y0), (x1, y1)], [color(c) for c in stops]))
    return p


def rad_grad(x, y, r, stops, alpha=255):
    p = skia.Paint(AntiAlias=True)
    p.setShader(skia.GradientShader.MakeRadial((x, y), r, [color(c, alpha) for c in stops]))
    return p


# --------------------------------------------------------------- subject ----
class Subject:
    size = .5
    pos = (.5, .44)
    action = "float"
    celestial = False
    tint = "8FB8FF"

    def __init__(self, spec, scene, scale, seed, horizon):
        self.spec, self.scene, self.s, self.seed, self.horizon = spec, scene, scale, seed, horizon
        self.size = spec.get("size") or self.size
        self.x = W * (spec.get("x") if spec.get("x") is not None else self.pos[0])
        self.y = H * (spec.get("y") if spec.get("y") is not None else self.pos[1])
        self.col = spec.get("color") or self.tint
        self.act = spec.get("action") or self.action
        self.px = self.size * W  # design px width
        self.glow = None
        self.bake()

    def bake(self):
        pass

    def motion(self, t, u):
        """Returns (x, y, scale, alpha, turn) for the subject centre in world design space."""
        x, y, k, a, turn = self.x, self.y, 1., 1., 0.
        e = ease_in_out(u)
        act = self.act
        if act == "float":
            y += 9 * math.sin(t * 1.1)
            x += 4 * math.sin(t * .7)
        elif act == "rise":
            start = max(self.y + self.px * .9, self.horizon + self.px * .55)
            y = lerp(start, self.y, ease_out(seg(u, 0, .85)))
        elif act == "set":
            end = max(self.y + self.px * .9, self.horizon + self.px * .55)
            y = lerp(self.y, end, ease_in(seg(u, .15, 1)))
        elif act == "fly_across":
            x = lerp(-self.px * .7, W + self.px * .7, seg(u, 0, 1))
            y += 26 * math.sin(u * math.pi * 1.4)
        elif act == "approach":
            k = lerp(.45, 1.12, ease_in_out(u))
        elif act == "recede":
            k = lerp(1.15, .5, ease_in_out(u))
        elif act == "pulse":
            k = 1 + .045 * math.sin(t * 5.2) ** 8 + .02 * math.sin(t * 1.3)
        elif act == "orbit":
            x += self.px * .55 * math.cos(TAU * .5 * u)
            y += self.px * .16 * math.sin(TAU * .5 * u)
        elif act == "reveal":
            k = lerp(.72, 1, ease_out_back(seg(u, 0, .45)))
            a = ease_out(seg(u, 0, .3))
        elif act == "launch":
            lift = ease_in(seg(u, .12, 1))
            y = lerp(self.y, -self.px * 2.2, lift)
            x += 2 * math.sin(t * 40) * (1 - lift) * seg(u, .05, .15)
        elif act == "drive":
            x = lerp(-self.px * .6, W + self.px * .6, seg(u, 0, 1))
        elif act == "spin":
            y += 6 * math.sin(t * 1.2)
        turn = t * .06
        return x, y, k, a, turn

    def depth(self, set_depth):
        return .14 if self.celestial else set_depth

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        pass

    def shadow(self, c, sx, sy, z, k, a):
        pass


def _glow(c, img, sx, sy, size, a):
    draw_sprite(c, img, sx, sy, size, alpha=a)


class Earth(Subject):
    size, pos, action, celestial, tint = .62, (.5, .42), "float", True, "6FB4FF"

    def bake(self):
        tex, lights = earth_texture(self.seed)
        lx = -.55 if (self.spec.get("lightX") or .3) < .5 else .55
        self.sphere = Sphere(tex, self.px * self.s * 1.25, light=(lx, -.35, .65), ambient=.03, spec=.55, night=lights, atmosphere="7FC4FF")
        self.halo = sprite("5AA8FF", 128, 1.8)
        self.ring = baked(160 * self.s, 160 * self.s, lambda cv, iw, ih: [cv.drawCircle(iw / 2, ih / 2, iw * .315 + i * .6 * self.s, paint("8FD0FF", 70 - i * 11, 1.6 * self.s)) for i in range(6)])

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        d = self.px * z * k
        _glow(c, self.halo, sx, sy, d * 1.55, a * .8)
        draw_layer(c, self.sphere.image(turn * .25 + .2), sx, sy, d, d, a)
        draw_layer(c, self.ring, sx, sy, d * 1.6, d * 1.6, a * .8)


class Moon(Subject):
    size, pos, action, celestial, tint = .5, (.62, .3), "float", True, "D8D4CC"

    def bake(self):
        self.sphere = Sphere(rocky_texture(self.seed), self.px * self.s * 1.2, light=(-.6, -.3, .7), ambient=.04)
        self.halo = sprite("E9E4D8", 128, 2.2)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        d = self.px * z * k
        _glow(c, self.halo, sx, sy, d * 1.6, a * .45)
        draw_layer(c, self.sphere.image(turn * .1), sx, sy, d, d, a)


class Planet(Subject):
    size, pos, action, celestial, tint = .55, (.5, .44), "float", True, "D9A066"
    kind = "rocky"

    def bake(self):
        col = self.col
        if self.kind == "mars":
            tex = mars_texture(self.seed)
            atm = "FFB08A"
        elif self.kind == "gas":
            tex = gas_texture(self.seed, col)
            atm = hexmix(col, "FFFFFF", .5)
        else:
            tex = rocky_texture(self.seed, hexmix(col, "FFFFFF", .2), hexmix(col, "101018", .6))
            atm = hexmix(col, "FFFFFF", .4)
        self.sphere = Sphere(tex, self.px * self.s * 1.2, light=(-.55, -.35, .7), ambient=.04, atmosphere=atm)
        self.halo = sprite(atm, 128, 2.)
        self.rings = None
        if self.kind == "gas" and self.spec.get("subject") in ("gas_giant",):
            w, h = int(self.px * 2.3 * self.s), int(self.px * 2.3 * self.s * .3)
            yy, xx = np.mgrid[:h, :w].astype(np.float32)
            r = np.hypot((xx - w / 2) / (w / 2), (yy - h / 2) / (h / 2))
            band = np.clip(np.sin(r * 60) * .3 + .7, 0, 1) * ((r > .58) & (r < .98)) * np.clip((r - .58) * 30, 0, 1) * np.clip((.98 - r) * 30, 0, 1)
            gap = np.clip(1 - np.exp(-((r - .8) / .012) ** 2), 0, 1)
            arr = np.zeros((h, w, 4), np.float32)
            arr[..., :3] = np.array(rgb3(hexmix(col, "FFF6E6", .55)), np.float32) / 255
            arr[..., 3] = band * gap * .85
            self.rings = image_from(arr)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        d = self.px * z * k
        _glow(c, self.halo, sx, sy, d * 1.5, a * .5)
        if self.rings is not None:
            rw, rh = d * 2.3, d * 2.3 * .3
            c.save()
            c.clipRect(skia.Rect.MakeXYWH(sx - rw, sy - rh, rw * 2, rh))
            draw_layer(c, self.rings, sx, sy, rw, rh, a)
            c.restore()
        draw_layer(c, self.sphere.image(turn * .5), sx, sy, d, d, a)
        if self.rings is not None:
            c.save()
            c.clipRect(skia.Rect.MakeXYWH(sx - rw, sy, rw * 2, rh))
            draw_layer(c, self.rings, sx, sy, rw, rh, a)
            c.restore()


class Mars(Planet):
    kind, tint = "mars", "D27A48"


class GasGiant(Planet):
    kind, tint, size = "gas", "D9A066", .5


class Sun(Subject):
    size, pos, action, celestial, tint = .42, (.5, .4), "pulse", True, "FFB347"

    def bake(self):
        d = int(min(SPHERE_MAX_PX, self.px * self.s * 1.1))
        yy, xx = np.mgrid[:d, :d].astype(np.float32)
        r = np.hypot(xx + .5 - d / 2, yy + .5 - d / 2) / (d / 2)
        gran = fbm(d, d, max(3, d / 30), 4, self.seed)
        limb = np.clip(1 - r, 0, 1) ** .35
        c0 = np.array(rgb3(hexmix(self.col, "FFFFFF", .75)), np.float32) / 255
        c1 = np.array(rgb3(self.col), np.float32) / 255
        rgb = c1 * (1 - limb[..., None]) + c0 * limb[..., None]
        rgb *= (.85 + .3 * gran[..., None])
        alpha = np.clip((1 - r) * d / 2 + .5, 0, 1)
        self.disc = image_from(np.concatenate([np.clip(rgb, 0, 1), alpha[..., None]], -1))
        self.corona = sprite(self.col, 128, 1.2)
        self.inner = sprite(hexmix(self.col, "FFFFFF", .5), 128, 2.2)
        self.ray = streak(hexmix(self.col, "FFFFFF", .5), 256, 16)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        d = self.px * z * k
        _glow(c, self.corona, sx, sy, d * 3.6 * (1 + .04 * math.sin(t * 1.7)), a * .75)
        _glow(c, self.inner, sx, sy, d * 1.7, a)
        draw_layer(c, self.ray, sx, sy, d * 4.2, d * .1, a * .55)
        draw_layer(c, self.disc, sx, sy, d, d, a)


class BlackHole(Subject):
    size, pos, action, celestial, tint = .78, (.5, .45), "float", True, "FF8A3D"

    def bake(self):
        w = int(min(560, self.px * self.s * 1.35))
        h = int(w * .36)
        yy, xx = np.mgrid[:h, :w].astype(np.float32)
        nx, ny = (xx - w / 2) / (w / 2), (yy - h / 2) / (h / 2)
        r = np.hypot(nx, ny)
        ang = np.arctan2(ny, nx)
        self.disks = []
        for v in range(2):
            streaks = fbm(64, 256, 6, 3, self.seed + v, wrap_x=True)
            ai = (((ang / TAU) % 1) * 255).astype(np.int32)
            ri = np.clip(r * 63, 0, 63).astype(np.int32)
            st = streaks[ri, ai]
            band = np.clip((r - .36) * 9, 0, 1) * np.clip((1 - r) * 4, 0, 1)
            heat = np.clip(1.25 - r, 0, 1)
            dop = .55 + .45 * np.clip(-nx * 1.2, -1, 1) * .8 + .2
            hot = np.array(rgb3("FFF4D6"), np.float32) / 255
            mid = np.array(rgb3(self.col), np.float32) / 255
            cool = np.array(rgb3(hexmix(self.col, "8A1A10", .6)), np.float32) / 255
            rgb = cool * (1 - heat[..., None]) + mid * heat[..., None]
            rgb = rgb * (1 - heat[..., None] ** 3) + hot * heat[..., None] ** 3
            alpha = np.clip(band * (.45 + .75 * st) * dop, 0, 1)
            self.disks.append(image_from(np.concatenate([np.clip(rgb * (.8 + .5 * st[..., None]), 0, 1), alpha[..., None]], -1)))
        aw = int(w * .62)
        ah = int(aw * .62)

        def arc(cv, iw, ih):
            blur = skia.Paint(ImageFilter=skia.ImageFilters.Blur(3 * self.s, 3 * self.s))
            cv.saveLayer(None, blur)
            for i in range(5):
                rr = iw * (.3 + i * .035)
                cv.drawArc(skia.Rect.MakeXYWH(iw / 2 - rr, ih * .82 - rr, rr * 2, rr * 2), 192, 156, False,
                           paint(hexmix("FFE6B8", self.col, i / 5), 200 - i * 30, (4 - i * .5) * self.s))
            cv.restore()
        self.arc = baked(aw, ah, arc)
        self.glow = sprite(self.col, 128, 1.6)
        self.dot = sprite("FFE9C4", 32, 1.4)
        rng = np.random.default_rng(self.seed + 7)
        self.parts = [(rng.random() * TAU, .4 + rng.random() * .55, .6 + rng.random()) for _ in range(46)]
        self.W, self.H = w / self.s, h / self.s

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        sc = self.px * z * k / (self.W * .74)
        dw, dh = self.W * sc, self.H * sc
        _glow(c, self.glow, sx, sy, dw * 1.5, a * .7)
        mixf = .5 + .5 * math.sin(t * 1.3)
        c.save()
        c.clipRect(skia.Rect.MakeXYWH(sx - dw, sy - dh, dw * 2, dh))
        draw_layer(c, self.disks[0], sx, sy, dw, dh, a)
        draw_layer(c, self.disks[1], sx, sy, dw, dh, a * mixf)
        c.restore()
        aw = dw * .62
        draw_layer(c, self.arc, sx, sy - dh * .2, aw, aw * .62, a * .95)
        hr = dw * .155
        c.drawCircle(sx, sy, hr, paint("000000", 255 * a))
        c.drawCircle(sx, sy, hr * 1.02, paint("FFDDA8", 220 * a, max(1., 2 * z)))
        c.save()
        c.clipRect(skia.Rect.MakeXYWH(sx - dw, sy, dw * 2, dh))
        draw_layer(c, self.disks[0], sx, sy, dw, dh, a)
        draw_layer(c, self.disks[1], sx, sy, dw, dh, a * mixf)
        c.restore()
        for ang, rr, sp in self.parts:
            th = ang + t * .9 * sp / rr
            px = sx + math.cos(th) * dw * .5 * rr
            py = sy + math.sin(th) * dh * .5 * rr
            if math.sin(th) < 0 and abs(math.cos(th)) * dw * .5 * rr < hr * 1.1:
                continue
            draw_sprite(c, self.dot, px, py, (5 + 4 * (1 - rr)) * z, alpha=a * .85)


class Galaxy(Subject):
    size, pos, action, celestial, tint = .9, (.5, .45), "spin", True, "9FB6FF"

    def bake(self):
        d = int(min(420, self.px * self.s))
        yy, xx = np.mgrid[:d, :d].astype(np.float32)
        nx, ny = (xx - d / 2) / (d / 2), (yy - d / 2) / (d / 2)
        r = np.hypot(nx, ny)
        ang = np.arctan2(ny, nx)
        arms = np.cos(2 * (ang - np.log(r + 1e-3) * 2.4)) * .5 + .5
        n = fbm(d, d, max(4, d / 18), 4, self.seed)
        dens = np.clip(arms ** 2.2 * (.6 + .6 * n) * np.exp(-r * 2.4) * 2.2 + np.exp(-(r / .12) ** 2) * 1.2, 0, 1)
        core = np.array(rgb3("FFE9C4"), np.float32) / 255
        arm = np.array(rgb3(self.col), np.float32) / 255
        pink = np.array(rgb3("FF7AB8"), np.float32) / 255
        k = np.clip(r * 2.2, 0, 1)[..., None]
        rgb = core * (1 - k) + arm * k
        rgb = rgb * (1 - (n[..., None] > .62) * .5) + pink * (n[..., None] > .62) * .5 * arms[..., None]
        img = image_from(np.concatenate([np.clip(rgb, 0, 1), (dens * np.clip((1 - r) * 3, 0, 1))[..., None]], -1))
        self.content = d
        self.frames, self.side = rotations(img, 16)
        self.core = sprite("FFF1D6", 64, 1.6)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        d = self.px * z * k
        c.save()
        c.translate(sx, sy)
        c.scale(1, .55)
        draw_rotated(c, self.frames, self.side, self.content, 0, 0, d, t * .02, a)
        c.restore()
        _glow(c, self.core, sx, sy, d * .35, a)


class Rocket(Subject):
    size, pos, action, tint = .22, (.5, .62), "launch", "E8EEF5"

    def bake(self):
        s = self.s
        w, h = 120, 360

        def body(cv, iw, ih):
            cv.scale(s, s)
            hull = skia.Path()
            hull.moveTo(60, 0)
            hull.cubicTo(96, 60, 100, 150, 96, 300)
            hull.lineTo(24, 300)
            hull.cubicTo(20, 150, 24, 60, 60, 0)
            cv.drawPath(hull, lin_grad(20, 0, 100, 0, ["7A8494", "F4F7FB", "C9D0DA", "5A6270"]))
            nose = skia.Path()
            nose.moveTo(60, 0)
            nose.cubicTo(80, 25, 88, 50, 90, 70)
            nose.lineTo(30, 70)
            nose.cubicTo(32, 50, 40, 25, 60, 0)
            cv.drawPath(nose, lin_grad(30, 0, 90, 0, ["8A1E1E", "FF5A4A", "A82424"]))
            for side in (-1, 1):
                fin = skia.Path()
                fin.moveTo(60 + side * 36, 230)
                fin.lineTo(60 + side * 60, 320)
                fin.lineTo(60 + side * 34, 300)
                fin.close()
                cv.drawPath(fin, paint("B52A2A"))
            cv.drawCircle(60, 130, 15, paint("2A3A55"))
            cv.drawCircle(60, 130, 11, lin_grad(50, 120, 70, 140, ["9FD8FF", "2D5C8A"]))
            cv.drawRect(skia.Rect.MakeXYWH(30, 300, 60, 14), paint("3A3F48"))
        self.body = baked(w * s, 320 * s, body)
        self.bw, self.bh = w, 320

        def flame(variant):
            def draw(cv, iw, ih):
                cv.scale(s, s)
                for k, (col, wid) in enumerate((("FF6A1A", 1.), ("FFB43A", .7), ("FFF4D0", .38))):
                    p = skia.Path()
                    L = 200 * (1 - .18 * k) * (1 + .1 * variant)
                    ww = 26 * wid
                    p.moveTo(60 - ww, 0)
                    p.cubicTo(60 - ww * 1.1, L * .4, 60 - ww * .3 * (1 + variant * .4), L * .8, 60, L)
                    p.cubicTo(60 + ww * .3, L * .8, 60 + ww * 1.1, L * .4, 60 + ww, 0)
                    p.close()
                    cv.drawPath(p, paint(col, 235))
            return baked(120 * s, 240 * s, draw)
        self.flames = [flame(0), flame(1)]
        self.flare = sprite("FFB050", 128, 1.4)
        self.smoke = sprite("C9C4C0", 64, 1.2, 0, .9)
        rng = np.random.default_rng(self.seed)
        self.puffs = [(rng.random(), rng.normal(0, 1), rng.random()) for _ in range(26)]

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        sc = self.px * z * k / self.bw
        bw, bh = self.bw * sc, self.bh * sc
        base_y = sy + bh / 2
        lift = seg(u, .12, 1)
        for age0, spread, kk in self.puffs:
            age = (age0 + t * .5) % 1
            px = sx + spread * (14 + 140 * age) * sc
            py = base_y + 20 * sc + age * (90 + 260 * lift) * sc
            draw_sprite(c, self.smoke, px, py, (40 + 220 * age) * sc, alpha=(1 - age) * .55)
        f = self.flames[int(t * 24) % 2]
        flick = 1 + .12 * math.sin(t * 47) + .3 * lift
        draw_sprite(c, self.flare, sx, base_y + 40 * sc, 240 * sc * flick, alpha=.75)
        draw_layer(c, f, sx, base_y + 115 * sc * flick - 8 * sc, 120 * sc, 240 * sc * flick, a)
        draw_layer(c, self.body, sx, sy, bw, bh, a)


class PaperPlane(Subject):
    size, pos, action, tint = .34, (.5, .45), "fly_across", "F4F8FF"

    def bake(self):
        s = self.s

        def draw(cv, iw, ih):
            cv.scale(s, s)
            top = skia.Path()
            top.moveTo(0, 40)
            top.lineTo(200, 60)
            top.lineTo(70, 70)
            top.close()
            cv.drawPath(top, paint(self.col))
            fold = skia.Path()
            fold.moveTo(70, 70)
            fold.lineTo(200, 60)
            fold.lineTo(60, 110)
            fold.close()
            cv.drawPath(fold, paint(hexmix(self.col, "6A7A99", .35)))
            under = skia.Path()
            under.moveTo(0, 40)
            under.lineTo(70, 70)
            under.lineTo(60, 110)
            under.close()
            cv.drawPath(under, paint(hexmix(self.col, "3A4766", .55)))
            cv.drawLine(70, 70, 200, 60, paint("FFFFFF", 200, 1.2))
        self.img = baked(205 * s, 115 * s, draw)
        self.trail = sprite("FFFFFF", 32, 1.4)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        w = self.px * z * k
        bank = .75 + .25 * math.cos(t * 1.6)
        for i in range(14):
            back = (i + 1) * w * .09
            draw_sprite(c, self.trail, sx - w * .45 - back, sy + w * .05 + math.sin(t * 1.4 - i * .3) * 4, w * .05, alpha=.35 * (1 - i / 14) * a)
        draw_layer(c, self.img, sx, sy, w, w * .56 * bank, a)


class Airplane(Subject):
    size, pos, action, tint = .5, (.5, .36), "fly_across", "E9EEF4"

    def bake(self):
        s = self.s

        def draw(cv, iw, ih):
            cv.scale(s, s)
            body = skia.Path()
            body.moveTo(10, 50)
            body.cubicTo(40, 38, 220, 38, 268, 46)
            body.cubicTo(282, 49, 282, 56, 268, 58)
            body.cubicTo(220, 64, 40, 62, 10, 54)
            body.close()
            cv.drawPath(body, lin_grad(0, 38, 0, 64, ["FFFFFF", self.col, "8A96A8"]))
            wing = skia.Path()
            wing.moveTo(120, 52)
            wing.lineTo(170, 52)
            wing.lineTo(110, 98)
            wing.lineTo(92, 98)
            wing.close()
            cv.drawPath(wing, paint(hexmix(self.col, "5A6678", .4)))
            tail = skia.Path()
            tail.moveTo(18, 48)
            tail.lineTo(4, 14)
            tail.lineTo(18, 14)
            tail.lineTo(48, 46)
            tail.close()
            cv.drawPath(tail, paint(hexmix(self.col, "2F6FD0", .55)))
            for i in range(12):
                cv.drawCircle(80 + i * 13, 47, 2.2, paint("2A3850"))
        self.img = baked(290 * s, 105 * s, draw)
        self.trail = streak("FFFFFF", 256, 16)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        w = self.px * z * k
        draw_layer(c, self.trail, sx - w * 1.3, sy + w * .02, w * 2.0, w * .05, .5 * a)
        draw_layer(c, self.trail, sx - w * 1.3, sy - w * .02, w * 2.0, w * .04, .4 * a)
        draw_layer(c, self.img, sx, sy, w, w * .36, a)


class Car(Subject):
    size, pos, action, tint = .7, (.5, .72), "drive", "D62E3A"

    def bake(self):
        s = self.s

        def draw(cv, iw, ih):
            cv.scale(s, s)
            body = skia.Path()
            body.moveTo(10, 120)
            body.cubicTo(8, 92, 30, 82, 80, 78)
            body.cubicTo(120, 46, 170, 34, 230, 38)
            body.cubicTo(270, 40, 300, 62, 330, 78)
            body.cubicTo(380, 82, 392, 96, 390, 120)
            body.close()
            cv.drawPath(body, lin_grad(0, 34, 0, 125, [hexmix(self.col, "FFFFFF", .45), self.col, hexmix(self.col, "000000", .55)]))
            glass = skia.Path()
            glass.moveTo(98, 78)
            glass.cubicTo(130, 52, 170, 44, 225, 46)
            glass.cubicTo(258, 48, 280, 62, 300, 78)
            glass.close()
            cv.drawPath(glass, lin_grad(100, 44, 300, 80, ["9FC6E8", "1A2638", "6A8AA8"]))
            cv.drawRect(skia.Rect.MakeXYWH(196, 46, 6, 34), paint(hexmix(self.col, "000000", .4)))
            cv.drawLine(40, 98, 360, 96, paint("FFFFFF", 110, 1.5))
            cv.drawRoundRect(skia.Rect.MakeXYWH(370, 90, 18, 9), 4, 4, paint("FFF6D0"))
            cv.drawRoundRect(skia.Rect.MakeXYWH(10, 92, 12, 9), 3, 3, paint("FF3B3B"))
            for wx in (95, 305):
                cv.drawCircle(wx, 122, 32, paint("101014"))
                cv.drawCircle(wx, 122, 20, lin_grad(wx - 20, 102, wx + 20, 142, ["D8DEE6", "5A6270"]))
                cv.drawCircle(wx, 122, 7, paint("2A2E36"))
        self.img = baked(400 * s, 160 * s, draw)
        self.beam = streak("FFF2C8", 256, 48)
        self.shadow_img = sprite("000000", 64, 1.2, 0, .8)

    def shadow(self, c, sx, sy, z, k, a):
        w = self.px * z * k
        draw_layer(c, self.shadow_img, sx, sy + w * .16, w * 1.05, w * .1, a * .8)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        w = self.px * z * k
        draw_layer(c, self.beam, sx + w * .75, sy + w * .1, w * .9, w * .2, a * .55)
        draw_layer(c, self.img, sx, sy, w, w * .4, a)
        for wx in (95, 305):
            cx, cy = sx + (wx - 200) / 400 * w, sy + (122 - 80) / 400 * w
            r = 18 / 400 * w
            ang = t * 9
            for kk in range(3):
                aa = ang + kk * TAU / 3
                c.drawLine(cx, cy, cx + math.cos(aa) * r, cy + math.sin(aa) * r, paint("3A3F48", 255, 0, aa=False))


class Lighthouse(Subject):
    size, pos, action, tint = .2, (.5, .5), "pulse", "FFF1B8"

    def bake(self):
        s = self.s

        def draw(cv, iw, ih):
            cv.scale(s, s)
            tower = skia.Path()
            tower.moveTo(30, 380)
            tower.lineTo(46, 80)
            tower.lineTo(74, 80)
            tower.lineTo(90, 380)
            tower.close()
            cv.save()
            cv.clipPath(tower, True)
            for i in range(7):
                cv.drawRect(skia.Rect.MakeXYWH(0, 80 + i * 43, 120, 43), paint("F2F2EE" if i % 2 == 0 else "C8323A"))
            cv.drawRect(skia.Rect.MakeXYWH(60, 80, 40, 300), paint("000000", 70))
            cv.restore()
            cv.drawRect(skia.Rect.MakeXYWH(36, 72, 48, 10), paint("2A2E36"))
            cv.drawRect(skia.Rect.MakeXYWH(44, 40, 32, 32), paint("FFE9A8"))
            cv.drawRect(skia.Rect.MakeXYWH(44, 40, 32, 32), paint("2A2E36", 255, 3))
            dome = skia.Path()
            dome.moveTo(40, 40)
            dome.cubicTo(44, 14, 76, 14, 80, 40)
            dome.close()
            cv.drawPath(dome, paint("2A2E36"))
            rock = skia.Path()
            rock.moveTo(0, 400)
            rock.cubicTo(10, 370, 30, 372, 40, 376)
            rock.cubicTo(70, 366, 100, 372, 120, 400)
            rock.close()
            cv.drawPath(rock, paint("1A1C22"))
        self.img = baked(120 * s, 400 * s, draw)

        def beam(cv, iw, ih):
            p = skia.Paint(AntiAlias=True)
            p.setShader(skia.GradientShader.MakeLinear([(0, 0), (iw, 0)], [color(self.col, 190), color(self.col, 0)]))
            path = skia.Path()
            path.moveTo(0, ih / 2 - 4 * s)
            path.lineTo(iw, 0)
            path.lineTo(iw, ih)
            path.lineTo(0, ih / 2 + 4 * s)
            path.close()
            cv.drawPath(path, p)
        self.beam = baked(420 * s, 120 * s, beam)
        self.lamp = sprite(self.col, 128, 1.6)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        w = self.px * z * k
        hgt = w * 400 / 120
        lamp_x, lamp_y = sx, sy - hgt / 2 + hgt * 56 / 400
        cosv = math.cos(t * 1.3)
        length = w * 4.2
        if abs(cosv) > .03:
            c.save()
            c.translate(lamp_x, lamp_y)
            c.scale(cosv, 1)
            draw_layer(c, self.beam, length / 2, 0, length, w * 1.2, a * (.35 + .65 * abs(cosv)))
            c.restore()
        draw_layer(c, self.img, sx, sy, w, hgt, a)
        draw_sprite(c, self.lamp, lamp_x, lamp_y, w * (1.4 + .8 * max(0, cosv) ** 6), alpha=a * .9)


class CoffeeCup(Subject):
    size, pos, action, tint = .56, (.5, .58), "float", "F2EDE6"

    def bake(self):
        s = self.s

        def draw(cv, iw, ih):
            cv.scale(s, s)
            cv.drawOval(skia.Rect.MakeXYWH(10, 236, 380, 74), lin_grad(10, 0, 390, 0, ["A8A29A", "F6F2EC", "C9C2B8", "8A847C"]))
            cv.drawOval(skia.Rect.MakeXYWH(60, 246, 280, 44), paint("D9D2C8"))
            cv.drawOval(skia.Rect.MakeXYWH(90, 254, 220, 30), paint("BFB7AC"))
            handle = skia.Path()
            handle.addCircle(312, 150, 46)
            handle.addCircle(312, 150, 28)
            handle.setFillType(skia.PathFillType.kEvenOdd)
            cv.drawPath(handle, lin_grad(270, 100, 360, 200, ["E8E2D8", "9A948A"]))
            body = skia.Path()
            body.moveTo(80, 70)
            body.lineTo(320, 70)
            body.cubicTo(318, 170, 300, 250, 240, 268)
            body.lineTo(160, 268)
            body.cubicTo(100, 250, 82, 170, 80, 70)
            body.close()
            cv.drawPath(body, lin_grad(80, 0, 320, 0, ["9C958B", self.col, "FFFFFF", "D6CFC4", "7E776E"]))
            cv.drawOval(skia.Rect.MakeXYWH(80, 52, 240, 40), paint(hexmix(self.col, "FFFFFF", .4)))
            cv.drawOval(skia.Rect.MakeXYWH(90, 58, 220, 30), rad_grad(200, 73, 120, ["C98A55", "7A4424", "3A1C0E"]))
            heart = skia.Path()
            heart.moveTo(200, 86)
            heart.cubicTo(170, 74, 172, 60, 186, 62)
            heart.cubicTo(194, 63, 198, 68, 200, 72)
            heart.cubicTo(202, 68, 206, 63, 214, 62)
            heart.cubicTo(228, 60, 230, 74, 200, 86)
            cv.drawPath(heart, paint("F3DEC2", 230))
        self.img = baked(400 * s, 320 * s, draw)
        self.steam = sprite("FFFFFF", 64, 1.5, 0, .7)
        self.shadow_img = sprite("000000", 64, 1.2, 0, .85)

    def shadow(self, c, sx, sy, z, k, a):
        w = self.px * z * k
        draw_layer(c, self.shadow_img, sx, sy + w * .34, w * 1.1, w * .16, a * .7)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        w = self.px * z * k
        draw_layer(c, self.img, sx, sy, w, w * .8, a)
        top = sy - w * .4 + w * 73 / 400
        for wisp in range(3):
            for i in range(16):
                f = ((i / 16) + t * .22 + wisp * .33) % 1
                px = sx + (wisp - 1) * w * .12 + math.sin(f * 7 + t * 1.3 + wisp * 2) * w * .07 * (.3 + f)
                py = top - f * w * .95
                draw_sprite(c, self.steam, px, py, w * (.07 + .2 * f), alpha=a * .22 * math.sin(math.pi * f) ** 1.2)


class Phone(Subject):
    size, pos, action, tint = .42, (.5, .46), "float", "6C8CFF"

    def bake(self):
        s = self.s
        brand = (self.spec.get("label") or "MALIK")[:14]
        self.label = brand

        def draw(cv, iw, ih):
            cv.scale(s, s)
            body = skia.RRect.MakeRectXY(skia.Rect.MakeXYWH(4, 4, 292, 592), 44, 44)
            cv.drawRRect(body, lin_grad(0, 0, 300, 0, ["4A505C", "C9CED8", "5A606C", "2A2E36"]))
            screen = skia.RRect.MakeRectXY(skia.Rect.MakeXYWH(16, 16, 268, 568), 34, 34)
            cv.save()
            cv.clipRRect(screen, True)
            cv.drawPaint(lin_grad(0, 16, 0, 584, [hexmix(self.col, "05060C", .65), hexmix(self.col, "0A0E1E", .85), "05060C"]))
            cv.drawCircle(150, 210, 150, rad_grad(150, 210, 150, [hexmix(self.col, "FFFFFF", .2), self.col, hexmix(self.col, "05060C", .9)], 200))
            for i in range(3):
                cv.drawRoundRect(skia.Rect.MakeXYWH(36, 360 + i * 66, 228, 52), 14, 14, paint("FFFFFF", 26 + i * 6))
                cv.drawCircle(64, 386 + i * 66, 13, paint(hexmix(self.col, "FFFFFF", .3), 220))
                cv.drawRoundRect(skia.Rect.MakeXYWH(88, 376 + i * 66, 120 - i * 20, 9), 4, 4, paint("FFFFFF", 150))
                cv.drawRoundRect(skia.Rect.MakeXYWH(88, 392 + i * 66, 80, 7), 3, 3, paint("FFFFFF", 70))
            font = skia.Font(BOLD, 34)
            tw = font.measureText(brand)
            if tw > 220:
                font.setSize(34 * 220 / tw)
                tw = font.measureText(brand)
            cv.drawString(brand, 150 - tw / 2, 224, font, paint("FFFFFF"))
            cv.drawRoundRect(skia.Rect.MakeXYWH(110, 30, 80, 22), 11, 11, paint("000000"))
            cv.restore()
        self.img = baked(300 * s, 600 * s, draw)
        self.halo = sprite(self.col, 128, 1.8)
        self.sweep = streak("FFFFFF", 128, 64)
        self.shadow_img = sprite("000000", 64, 1.2, 0, .8)

    def shadow(self, c, sx, sy, z, k, a):
        w = self.px * z * k
        draw_layer(c, self.shadow_img, sx, sy + w * 1.1, w * 1.1, w * .14, a * .6)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        w = self.px * z * k
        turnx = .9 + .1 * math.cos(t * .8)
        _glow(c, self.halo, sx, sy - w * .2, w * 2.2, a * .55)
        draw_layer(c, self.img, sx, sy, w * turnx, w * 2, a)
        c.save()
        c.clipRect(skia.Rect.MakeXYWH(sx - w * turnx * .45, sy - w * .95, w * turnx * .9, w * 1.9))
        p = (t * .35) % 1.6 - .3
        draw_layer(c, self.sweep, sx - w * .6 + p * w * 1.2, sy - w + p * w * 2, w * 1.6, w * .25, a * .25)
        c.restore()


class Product(Subject):
    size, pos, action, tint = .3, (.5, .5), "reveal", "2FB37A"

    def bake(self):
        s = self.s
        brand = (self.spec.get("label") or "MALIK")[:12]

        def draw(cv, iw, ih):
            cv.scale(s, s)
            bottle = skia.Path()
            bottle.moveTo(80, 0)
            bottle.lineTo(120, 0)
            bottle.lineTo(122, 70)
            bottle.cubicTo(122, 110, 196, 130, 196, 200)
            bottle.lineTo(196, 530)
            bottle.cubicTo(196, 552, 180, 560, 160, 560)
            bottle.lineTo(40, 560)
            bottle.cubicTo(20, 560, 4, 552, 4, 530)
            bottle.lineTo(4, 200)
            bottle.cubicTo(4, 130, 78, 110, 78, 70)
            bottle.close()
            cv.drawPath(bottle, lin_grad(0, 0, 200, 0, [hexmix(self.col, "000000", .6), self.col, hexmix(self.col, "FFFFFF", .45), hexmix(self.col, "000000", .5)]))
            cv.drawRect(skia.Rect.MakeXYWH(76, -4, 48, 44), lin_grad(76, 0, 124, 0, ["1A1C22", "6A707C", "1A1C22"]))
            cv.drawRect(skia.Rect.MakeXYWH(4, 260, 192, 180), paint("F6F2EA"))
            cv.drawRect(skia.Rect.MakeXYWH(4, 272, 192, 4), paint(hexmix(self.col, "000000", .3)))
            font = skia.Font(BOLD, 36)
            tw = font.measureText(brand)
            if tw > 170:
                font.setSize(36 * 170 / tw)
                tw = font.measureText(brand)
            cv.drawString(brand, 100 - tw / 2, 360, font, paint(hexmix(self.col, "000000", .45)))
            cv.drawRect(skia.Rect.MakeXYWH(30, 380, 140, 3), paint(hexmix(self.col, "000000", .3)))
            cv.drawRect(skia.Rect.MakeXYWH(40, 180, 14, 360), paint("FFFFFF", 110))
        self.img = baked(200 * s, 564 * s, draw)
        self.halo = sprite(hexmix(self.col, "FFFFFF", .3), 128, 1.7)
        self.shadow_img = sprite("000000", 64, 1.2, 0, .8)

    def shadow(self, c, sx, sy, z, k, a):
        w = self.px * z * k
        draw_layer(c, self.shadow_img, sx, sy + w * 1.4, w * 1.4, w * .2, a * .7)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        w = self.px * z * k
        _glow(c, self.halo, sx, sy, w * 3, a * .5)
        draw_layer(c, self.img, sx, sy, w, w * 2.82, a)


class Emblem(Subject):
    size, pos, action, tint = .56, (.5, .44), "reveal", "FFC857"

    def bake(self):
        s = self.s
        label = (self.spec.get("label") or "M")[:3].upper()

        def draw(cv, iw, ih):
            cv.scale(s, s)
            cv.drawCircle(200, 200, 196, lin_grad(0, 0, 400, 400, [hexmix(self.col, "FFFFFF", .5), self.col, hexmix(self.col, "000000", .55)]))
            cv.drawCircle(200, 200, 176, paint("0B0E18"))
            cv.drawCircle(200, 200, 166, lin_grad(0, 40, 0, 360, ["1A2036", "06080F"]))
            cv.drawCircle(200, 200, 150, paint(self.col, 255, 3))
            font = skia.Font(BOLD, 150 if len(label) == 1 else 96 if len(label) == 2 else 70)
            tw = font.measureText(label)
            cv.drawString(label, 200 - tw / 2, 200 + font.getSize() * .36, font, lin_grad(0, 120, 0, 280, [hexmix(self.col, "FFFFFF", .6), self.col, hexmix(self.col, "000000", .3)]))
        self.img = baked(400 * s, 400 * s, draw)
        self.halo = sprite(self.col, 128, 1.6)
        self.tick = paint(hexmix(self.col, "FFFFFF", .3), 255, 0, aa=False)
        self.sweep = streak("FFFFFF", 128, 64)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        d = self.px * z * k
        _glow(c, self.halo, sx, sy, d * 2.1, a * (.55 + .2 * math.sin(t * 2)))
        draw_layer(c, self.img, sx, sy, d, d, a)
        r0, r1 = d * .54, d * .6
        for i in range(48):
            ang = i / 48 * TAU + t * .35
            if i % 4 == 0:
                c.drawLine(sx + math.cos(ang) * r0, sy + math.sin(ang) * r0, sx + math.cos(ang) * r1, sy + math.sin(ang) * r1, self.tick)
        c.save()
        c.clipRect(skia.Rect.MakeXYWH(sx - d * .44, sy - d * .44, d * .88, d * .88))
        p = (t * .4) % 1.8 - .4
        draw_layer(c, self.sweep, sx - d + p * d * 2, sy - d * .2 + p * d * .4, d * 1.2, d * .3, a * .3)
        c.restore()


class Crystal(Subject):
    size, pos, action, tint = .4, (.5, .45), "float", "7FE7FF"

    def bake(self):
        s = self.s
        pts = [(100, 0), (170, 70), (150, 260), (100, 300), (50, 260), (30, 70)]
        mid = (100, 120)

        def draw(cv, iw, ih):
            cv.scale(s, s)
            for i in range(len(pts)):
                a, b = pts[i], pts[(i + 1) % len(pts)]
                p = skia.Path()
                p.moveTo(*mid)
                p.lineTo(*a)
                p.lineTo(*b)
                p.close()
                shade = .25 + .6 * ((math.sin(i * 1.7) + 1) / 2)
                cv.drawPath(p, paint(hexmix(hexmix(self.col, "05060C", .5), hexmix(self.col, "FFFFFF", .6), shade)))
            for a in pts:
                cv.drawLine(*mid, *a, paint("FFFFFF", 120, 1.2))
        self.img = baked(200 * s, 300 * s, draw)
        self.halo = sprite(self.col, 128, 1.6)
        self.spark = sprite("FFFFFF", 32, 2.4, .2)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        w = self.px * z * k
        _glow(c, self.halo, sx, sy, w * 2.6, a * .6)
        draw_layer(c, self.img, sx, sy, w * (.8 + .2 * abs(math.cos(t * .7))), w * 1.5, a)
        for i in range(5):
            ph = t * 1.4 + i * 1.3
            draw_sprite(c, self.spark, sx + math.cos(i * 2.4) * w * .4, sy + math.sin(i * 1.7) * w * .6, w * .18, alpha=a * max(0, math.sin(ph)) ** 4)


class Orb(Subject):
    size, pos, action, tint = .4, (.5, .45), "pulse", "8A7CFF"

    def bake(self):
        d = int(min(SPHERE_MAX_PX, self.px * self.s))
        yy, xx = np.mgrid[:d, :d].astype(np.float32)
        nx, ny = (xx + .5 - d / 2) / (d / 2), (yy + .5 - d / 2) / (d / 2)
        r = np.hypot(nx, ny)
        n = fbm(d, d, max(4, d / 10), 4, self.seed)
        swirl = np.sin(np.arctan2(ny, nx) * 3 + r * 9 + n * 4) * .5 + .5
        c0 = np.array(rgb3(hexmix(self.col, "000000", .7)), np.float32) / 255
        c1 = np.array(rgb3(self.col), np.float32) / 255
        c2 = np.array(rgb3(hexmix(self.col, "FFFFFF", .7)), np.float32) / 255
        k = (swirl * (1 - r) * 1.3)[..., None]
        rgb = c0 * (1 - k) + c1 * k
        spec = np.exp(-(((nx + .35) / .22) ** 2 + ((ny + .4) / .16) ** 2))[..., None]
        rim = np.clip(r - .7, 0, 1)[..., None] * 2.5
        rgb = rgb + c2 * spec * .9 + c1 * rim * .6
        alpha = np.clip((1 - r) * d / 2 + .5, 0, 1)
        self.img = image_from(np.concatenate([np.clip(rgb, 0, 1), alpha[..., None]], -1))
        self.halo = sprite(self.col, 128, 1.5)
        self.spark = sprite(hexmix(self.col, "FFFFFF", .6), 32, 1.8)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        d = self.px * z * k
        _glow(c, self.halo, sx, sy, d * 2.6, a * (.6 + .2 * math.sin(t * 3)))
        draw_layer(c, self.img, sx, sy, d, d, a)
        for i in range(10):
            ang = t * (.8 + .1 * i) + i * .63
            rr = d * (.62 + .08 * math.sin(t + i))
            draw_sprite(c, self.spark, sx + math.cos(ang) * rr, sy + math.sin(ang) * rr * .35, d * .07, alpha=a * .8)


class Heart(Subject):
    size, pos, action, tint = .46, (.5, .45), "pulse", "FF3D6E"

    def bake(self):
        s = self.s

        def draw(cv, iw, ih):
            cv.scale(s, s)
            p = skia.Path()
            p.moveTo(200, 360)
            p.cubicTo(60, 260, 0, 180, 30, 100)
            p.cubicTo(60, 20, 170, 20, 200, 100)
            p.cubicTo(230, 20, 340, 20, 370, 100)
            p.cubicTo(400, 180, 340, 260, 200, 360)
            cv.drawPath(p, rad_grad(150, 110, 300, [hexmix(self.col, "FFFFFF", .45), self.col, hexmix(self.col, "000000", .55)]))
            hl = skia.Path()
            hl.addOval(skia.Rect.MakeXYWH(80, 70, 70, 40))
            cv.drawPath(hl, paint("FFFFFF", 110))
        self.img = baked(400 * s, 380 * s, draw)
        self.halo = sprite(self.col, 128, 1.6)
        self.mini = baked(40 * s, 38 * s, lambda cv, iw, ih: (cv.scale(.1, .1), cv.drawImage(self.img, 0, 0, LINEAR, None)))

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        w = self.px * z * k
        _glow(c, self.halo, sx, sy, w * 2.4, a * .6)
        for i in range(8):
            f = (t * .25 + i / 8) % 1
            draw_layer(c, self.mini, sx + math.sin(i * 2.1 + t) * w * .7, sy + w * .3 - f * w * 1.4, w * .12, w * .114, a * math.sin(math.pi * f) * .8)
        draw_layer(c, self.img, sx, sy, w, w * .95, a)


class Globe(Subject):
    size, pos, action, celestial, tint = .66, (.5, .44), "spin", False, "38D6FF"

    def bake(self):
        self.halo = sprite(self.col, 128, 1.7)
        d = int(min(SPHERE_MAX_PX, self.px * self.s))
        yy, xx = np.mgrid[:d, :d].astype(np.float32)
        r = np.hypot(xx + .5 - d / 2, yy + .5 - d / 2) / (d / 2)
        rgb = np.ones((d, d, 3), np.float32) * np.array(rgb3(hexmix(self.col, "03060E", .82)), np.float32) / 255
        rgb += np.clip(r - .6, 0, 1)[..., None] * np.array(rgb3(self.col), np.float32) / 255 * .8
        self.disc = image_from(np.concatenate([rgb, (np.clip((1 - r) * d / 2, 0, 1) * .92)[..., None]], -1))
        self.dot = sprite(hexmix(self.col, "FFFFFF", .5), 32, 1.6, .3)
        rng = np.random.default_rng(self.seed)
        self.cities = [(rng.uniform(-1.1, 1.1), rng.random() * TAU) for _ in range(16)]
        self.links = [(rng.integers(0, 16), rng.integers(0, 16), rng.random()) for _ in range(7)]
        self.line = paint(self.col, 255, 0)

    def _proj(self, lat, lon, rot, sx, sy, r):
        x = math.cos(lat) * math.sin(lon + rot)
        zz = math.cos(lat) * math.cos(lon + rot)
        y = math.sin(lat)
        tilt = .38
        y2 = y * math.cos(tilt) - zz * math.sin(tilt)
        z2 = y * math.sin(tilt) + zz * math.cos(tilt)
        return sx + x * r, sy + y2 * r, z2

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        d = self.px * z * k
        r = d / 2
        rot = t * .35
        _glow(c, self.halo, sx, sy, d * 1.9, a * .55)
        draw_layer(c, self.disc, sx, sy, d, d, a)
        line = self.line
        for m in range(12):
            lon = m / 12 * math.pi
            path = skia.Path()
            for i in range(33):
                lat = -math.pi / 2 + i / 32 * math.pi
                px, py, pz = self._proj(lat, lon, rot, sx, sy, r)
                (path.moveTo if i == 0 else path.lineTo)(px, py)
            line.setAlphaf(.45 * a)
            c.drawPath(path, line)
        for p in range(1, 6):
            lat = -math.pi / 2 + p / 6 * math.pi
            path = skia.Path()
            for i in range(49):
                px, py, pz = self._proj(lat, i / 48 * TAU, rot, sx, sy, r)
                (path.moveTo if i == 0 else path.lineTo)(px, py)
            line.setAlphaf(.35 * a)
            c.drawPath(path, line)
        pts = []
        for lat, lon in self.cities:
            px, py, pz = self._proj(lat, lon, rot, sx, sy, r * 1.01)
            pts.append((px, py, pz))
            if pz > 0:
                draw_sprite(c, self.dot, px, py, d * .05, alpha=a * (.5 + .5 * pz))
        for i, j, ph in self.links:
            (x0, y0, z0), (x1, y1, z1) = pts[i], pts[j]
            if z0 > 0 and z1 > 0:
                mx, my = (x0 + x1) / 2 + (sx - (x0 + x1) / 2) * -.25, (y0 + y1) / 2 - d * .12
                f = (t * .5 + ph) % 1
                bx = (1 - f) ** 2 * x0 + 2 * (1 - f) * f * mx + f * f * x1
                by = (1 - f) ** 2 * y0 + 2 * (1 - f) * f * my + f * f * y1
                path = skia.Path()
                path.moveTo(x0, y0)
                path.quadTo(mx, my, x1, y1)
                line.setAlphaf(.7 * a * min(z0, z1))
                c.drawPath(path, line)
                draw_sprite(c, self.dot, bx, by, d * .06, alpha=a)


class Network(Subject):
    size, pos, action, tint = .8, (.5, .45), "spin", "7C8CFF"

    def bake(self):
        rng = np.random.default_rng(self.seed)
        self.nodes = rng.normal(0, 1, (30, 3))
        self.nodes /= np.linalg.norm(self.nodes, axis=1, keepdims=True)
        self.nodes *= rng.uniform(.45, 1, (30, 1))
        dist = np.linalg.norm(self.nodes[:, None] - self.nodes[None], axis=-1)
        self.edges = [(i, j) for i in range(30) for j in range(i + 1, 30) if dist[i, j] < .62]
        self.node = sprite(hexmix(self.col, "FFFFFF", .45), 32, 1.5, .35)
        self.pulse = sprite("FFFFFF", 32, 1.8, .3)
        self.halo = sprite(self.col, 128, 1.6)
        self.line = paint(self.col, 255, 0)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        d = self.px * z * k
        rot = t * .3
        ca, sa = math.cos(rot), math.sin(rot)
        n = self.nodes
        x = n[:, 0] * ca - n[:, 2] * sa
        zz = n[:, 0] * sa + n[:, 2] * ca
        y = n[:, 1] * .9 - zz * .2
        px, py = sx + x * d * .5, sy + y * d * .5
        _glow(c, self.halo, sx, sy, d * 1.4, a * .4)
        for idx, (i, j) in enumerate(self.edges):
            self.line.setAlphaf(a * (.18 + .25 * (zz[i] + zz[j] + 2) / 4))
            c.drawLine(px[i], py[i], px[j], py[j], self.line)
            if idx % 5 == 0:
                f = (t * .6 + idx * .13) % 1
                draw_sprite(c, self.pulse, px[i] + (px[j] - px[i]) * f, py[i] + (py[j] - py[i]) * f, d * .025, alpha=a * .9)
        for i in np.argsort(zz):
            draw_sprite(c, self.node, px[i], py[i], d * (.035 + .025 * (zz[i] + 1)), alpha=a * (.55 + .45 * (zz[i] + 1) / 2))


class DNA(Subject):
    size, pos, action, tint = .5, (.5, .45), "spin", "4FE3C1"

    def bake(self):
        self.a = sprite(self.col, 32, 1.4, .4)
        self.b = sprite(hexmix(self.col, "FF6AD5", .7), 32, 1.4, .4)
        self.rung = paint("FFFFFF", 90, 0)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        w = self.px * z * k
        hgt = w * 2.2
        for i in range(26):
            f = i / 25
            ph = f * TAU * 1.6 + t * 1.2
            yy = sy - hgt / 2 + f * hgt
            x1, x2 = sx + math.sin(ph) * w * .45, sx - math.sin(ph) * w * .45
            dep = math.cos(ph)
            c.drawLine(x1, yy, x2, yy, self.rung)
            draw_sprite(c, self.a, x1, yy, w * (.07 + .03 * dep), alpha=a * (.6 + .4 * dep))
            draw_sprite(c, self.b, x2, yy, w * (.07 - .03 * dep), alpha=a * (.6 - .4 * dep))


class Chart(Subject):
    size, pos, action, tint = .78, (.5, .5), "reveal", "3DDC97"

    def bake(self):
        s = self.s
        self.bar = gradient_bar(self.col, s)
        self.tip = sprite(hexmix(self.col, "FFFFFF", .5), 64, 1.6, .25)
        self.line = paint(hexmix(self.col, "FFFFFF", .35), 255, 3)
        self.axis = paint("FFFFFF", 70, 0)
        rng = np.random.default_rng(self.seed)
        self.values = np.sort(rng.uniform(.18, 1, 7))
        self.values[-1] = 1

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        w = self.px * z
        h = w * .8
        x0, y0 = sx - w / 2, sy + h / 2
        c.drawLine(x0, y0, x0 + w, y0, self.axis)
        n = len(self.values)
        pts = []
        for i, v in enumerate(self.values):
            g = ease_out_back(seg(u, .05 + i * .06, .35 + i * .06), 1.2)
            bw = w / n * .62
            bx = x0 + (i + .5) * w / n
            bh = h * v * g
            if bh > 1:
                c.drawImageRect(self.bar, skia.Rect.MakeXYWH(bx - bw / 2, y0 - bh, bw, bh), LINEAR, None)
            pts.append((bx, y0 - h * v * min(1, g) - 18 * z))
        reach = ease_in_out(seg(u, .3, .85)) * (n - 1)
        path = skia.Path()
        path.moveTo(*pts[0])
        last = pts[0]
        for i in range(1, n):
            if reach >= i:
                path.lineTo(*pts[i])
                last = pts[i]
            elif reach > i - 1:
                f = reach - (i - 1)
                last = (pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f)
                path.lineTo(*last)
        c.drawPath(path, self.line)
        draw_sprite(c, self.tip, *last, w * .12 * (1 + .15 * math.sin(t * 6)), alpha=a)


def gradient_bar(col, s):
    def draw(cv, iw, ih):
        cv.drawRect(skia.Rect.MakeWH(iw, ih), lin_grad(0, 0, 0, ih, [hexmix(col, "FFFFFF", .45), col, hexmix(col, "000000", .5)]))
        cv.drawRect(skia.Rect.MakeWH(iw * .18, ih), paint("FFFFFF", 50))
    return baked(24 * s, 120 * s, draw)


class Tree(Subject):
    size, pos, action, tint = .7, (.5, .55), "float", "3FA34D"

    def bake(self):
        s = self.s
        rng = np.random.default_rng(self.seed)

        def branch(cv, x, y, ang, length, width, depth):
            x2, y2 = x + math.cos(ang) * length, y + math.sin(ang) * length
            cv.drawLine(x, y, x2, y2, paint("3A2A1E", 255, width))
            if depth == 0:
                return [(x2, y2)]
            tips = []
            for d in (-1, 1):
                tips += branch(cv, x2, y2, ang + d * (.35 + rng.random() * .3), length * (.68 + rng.random() * .1), width * .68, depth - 1)
            return tips

        def draw(cv, iw, ih):
            cv.scale(s, s)
            tips = branch(cv, 200, 420, -math.pi / 2, 120, 22, 6)
            for x, y in tips:
                for kk in range(2):
                    r = 16 + rng.random() * 18
                    cv.drawCircle(x + rng.normal(0, 8), y + rng.normal(0, 8), r, paint(hexmix(self.col, ["1F5A2A", "8FD46A", self.col][rng.integers(0, 3)], rng.random() * .6), 235))
        self.img = baked(400 * s, 440 * s, draw)
        self.leaf = sprite(hexmix(self.col, "FFD36A", .3), 32, 1.2, .5)

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        w = self.px * z * k
        draw_layer(c, self.img, sx + math.sin(t * .9) * 2, sy, w * (1 + .01 * math.sin(t * 1.3)), w * 1.1, a)
        for i in range(9):
            f = (t * .12 + i / 9) % 1
            draw_sprite(c, self.leaf, sx + math.sin(i * 2.3 + f * 6) * w * .45, sy - w * .3 + f * w * .9, w * .03, alpha=a * math.sin(math.pi * f))


class Ball(Subject):
    size, pos, action, tint = .3, (.5, .55), "fly_across", "FFFFFF"

    def bake(self):
        self.sphere = Sphere(ball_texture(self.seed), self.px * self.s * 1.1, light=(-.5, -.6, .65), ambient=.18)
        self.shadow_img = sprite("000000", 64, 1.2, 0, .8)
        self.trail = sprite("FFFFFF", 32, 1.4)

    def motion(self, t, u):
        x, y, k, a, turn = super().motion(t, u)
        if self.act == "fly_across":
            y = self.y - math.sin(math.pi * u) * H * .2
        return x, y, k, a, t * 1.4

    def draw(self, c, sx, sy, z, k, a, t, u, turn):
        d = self.px * z * k
        for i in range(8):
            draw_sprite(c, self.trail, sx - (i + 1) * d * .25, sy + (i + 1) * d * .06, d * .3 * (1 - i / 8), alpha=.12 * (1 - i / 8))
        draw_layer(c, self.sphere.image(turn), sx, sy, d, d, a)


SUBJECTS = {
    "earth": Earth, "moon": Moon, "planet": Planet, "mars": Mars, "gas_giant": GasGiant, "sun": Sun,
    "black_hole": BlackHole, "galaxy": Galaxy, "rocket": Rocket, "paper_plane": PaperPlane,
    "airplane": Airplane, "car": Car, "lighthouse": Lighthouse, "coffee_cup": CoffeeCup, "phone": Phone,
    "product": Product, "emblem": Emblem, "crystal": Crystal, "orb": Orb, "heart": Heart, "globe": Globe,
    "network": Network, "dna": DNA, "chart": Chart, "tree": Tree, "ball": Ball,
}
ACTIONS = ("float", "rise", "set", "fly_across", "approach", "recede", "pulse", "orbit", "reveal", "launch", "drive", "spin")
