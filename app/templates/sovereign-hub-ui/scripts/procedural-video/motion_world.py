"""CPU-rendered environments and materials for validated Motion scene programs."""
import math
from functools import lru_cache
from pathlib import Path

import numpy as np
import skia

WORLDS = {"alpine", "clouds", "earth", "lunar", "solar", "galaxy", "ocean", "city", "studio"}
LIGHTS = {"dawn", "day", "dusk", "night", "studio"}
FRAMINGS = {"wide", "close", "macro"}
MATERIALS = {"steel", "ceramic", "glass", "stone", "wood", "fabric"}
RESAMPLE = skia.SamplingOptions(skia.FilterMode.kLinear)
TAU = math.tau


def smooth(value):
    value = np.clip(value, 0, 1)
    return value * value * (3 - 2 * value)


def mix(a, b, factor):
    return np.asarray(a, dtype=np.float32) * (1 - factor[..., None]) + np.asarray(b, dtype=np.float32) * factor[..., None]


def lattice(x, y, seed):
    value = (x.astype(np.uint32) * np.uint32(374761393) ^ y.astype(np.uint32) * np.uint32(668265263)) ^ np.uint32(seed)
    value = (value ^ (value >> 13)) * np.uint32(1274126177)
    return ((value ^ (value >> 16)) & 65535).astype(np.float32) / 65535


def noise(x, y, seed):
    ix, iy = np.floor(x).astype(np.int32), np.floor(y).astype(np.int32)
    tx, ty = smooth(x - ix), smooth(y - iy)
    top = lattice(ix, iy, seed) * (1 - tx) + lattice(ix + 1, iy, seed) * tx
    bottom = lattice(ix, iy + 1, seed) * (1 - tx) + lattice(ix + 1, iy + 1, seed) * tx
    return (top * (1 - ty) + bottom * ty).astype(np.float32)


def fractal(x, y, seed, octaves=4):
    field, weight = 0, .53
    for octave in range(octaves):
        field += weight * noise(x, y, seed + octave * 137)
        x, y, weight = x * 1.94 + 7.3, y * 2.07 - 2.1, weight * .51
    return field


def grid(w, h):
    return np.meshgrid(np.linspace(-1, 1, w, dtype=np.float32), np.linspace(0, 1, h, dtype=np.float32))


def image(colors, opacity=None):
    colors = np.clip(colors, 0, 255).astype(np.uint8)
    alpha = np.full(colors.shape[:2], 255, dtype=np.uint8) if opacity is None else np.clip(opacity * 255, 0, 255).astype(np.uint8)
    return skia.Image.fromarray(np.dstack((colors, alpha)), colorType=skia.ColorType.kRGBA_8888_ColorType,
                                alphaType=skia.AlphaType.kUnpremul_AlphaType)


def rgb(red, green, blue):
    return skia.Color(int(red), int(green), int(blue))


def sky(x, y, light, seed):
    top, horizon, sun = {
        "dawn": ((23, 43, 71), (171, 119, 91), (255, 194, 126)),
        "day": ((34, 83, 135), (166, 195, 210), (255, 244, 213)),
        "dusk": ((25, 24, 53), (143, 82, 84), (253, 168, 99)),
        "night": ((4, 8, 20), (27, 42, 64), (111, 155, 206)),
        "studio": ((12, 14, 20), (48, 61, 70), (181, 217, 241)),
    }[light]
    result = mix(top, horizon, smooth(y * 1.8))
    light_x = .57 if seed % 2 else -.57
    distance = np.sqrt(((x - light_x) * .8) ** 2 + ((y - .30) * 1.55) ** 2)
    glow = np.exp(-distance * 7.5) * .69 + np.exp(-(distance * 48) ** 2) * .89
    return mix(result, sun, np.clip(glow, 0, .96))


def star_sky(w, h, x, y, seed):
    dust = fractal(x * 3 + y * 2, y * 6 - x, seed) ** 3
    canvas = mix((3, 6, 14), (45, 54, 88), dust)
    random = np.random.default_rng(seed)
    xx, yy = random.integers(1, w - 1, 1050), random.integers(1, h - 1, 1050)
    grains = random.power(.32, len(xx)).astype(np.float32)
    for channel, strength in enumerate((174, 185, 211)):
        np.maximum.at(canvas[..., channel], (yy, xx), grains * strength)
        np.maximum.at(canvas[..., channel], (yy - 1, xx), grains ** 3 * strength * .37)
        np.maximum.at(canvas[..., channel], (yy, xx + 1), grains ** 4 * strength * .32)
    return canvas


def terrain(w, h, x, y, seed, light, lunar):
    # Perspective heightfield. Deferred column writes keep shadowed slopes
    # and occlusion coherent without tracing a ray per output pixel.
    canvas = star_sky(w, h, x, y, seed) if lunar else sky(x, y, light, seed)
    depth = np.geomspace(.65, 36, 235, dtype=np.float32)[:, None]
    wx = x[:1] * depth * .88 + (seed % 23) * .17
    wy = depth + (seed % 19) * .37
    base = fractal(wx * .75, wy * .51 + wx * .16, seed)
    if lunar:
        elevation = .38 * base
        rng = np.random.default_rng(seed)
        for cx, cy, radius in zip(rng.uniform(-12, 12, 24), rng.uniform(2, 27, 24), rng.uniform(.24, 1.9, 24)):
            distance = np.sqrt((wx - cx) ** 2 + (wy - cy) ** 2) / radius
            elevation += radius * (.37 * np.exp(-((distance - .93) * 6) ** 2) - .34 * np.exp(-distance ** 2 * 2.9))
        altitude, horizon = 1.62, .59
    else:
        ridge = 1 - np.abs(noise(wx * .27 + base * .51, wy * .19, seed + 7) * 2 - 1)
        range_height = smooth((depth - 3) / 6) * (1 - .53 * smooth((depth - 15) / 21))
        elevation = range_height * (ridge ** 2.2 * 3.4 + base * 2.0) + base * .62
        altitude, horizon = 2.66, .53
    dx = np.gradient(elevation, axis=1) / (depth * 1.76 / (w - 1))
    dy = np.gradient(elevation, axis=0) / np.gradient(depth[:, 0])[:, None]
    sun_side = -.72 if seed % 2 else .72
    normal_light = np.clip((sun_side * dx + .32 * dy + .54) / np.sqrt(1 + dx ** 2 + dy ** 2), 0, 1)
    grit = noise(wx * 31.0, wy * 34.0, seed + 11)
    layers = smooth(fractal(wx * 3 + wy * .4, wy * 2 - elevation * 8, seed + 19) + .27 * grit)
    if lunar:
        albedo = mix((49, 45, 48), (151, 142, 133), layers)
        color = albedo * (.23 + normal_light[..., None] * 1.25)
    else:
        albedo = mix((35, 49, 54), (127, 100, 85), layers)
        snow = smooth((elevation - 1.95 + layers * .85) * 1.12) * smooth(1.64 - np.abs(dx) * .48 - np.abs(dy) * .47)
        albedo = mix(albedo, (217, 216, 213), snow)
        dark = (.27 + normal_light[..., None] * .95)
        color = mix(albedo * dark, (133, 151, 170), np.broadcast_to(1 - np.exp(-depth * .033), normal_light.shape))
    projection = np.clip(((horizon + (altitude - elevation) * .83 / depth) * h).astype(np.int32), 0, h)
    covered = np.full(w, h, dtype=np.int32)
    previous = canvas[-1].copy()
    scanlines = np.arange(h)[:, None]
    for row, shade in zip(projection, color):
        if not np.any(row < covered):
            continue
        py, px = np.nonzero((scanlines >= row) & (scanlines < covered))
        distance = (py - row[px]) / np.maximum(1, covered[px] - row[px])
        canvas[py, px] = mix(shade[px], previous[px], smooth(distance))
        previous = np.where((row < covered)[:, None], shade, previous)
        covered = np.minimum(covered, row)
    return canvas


def cloud_layer(w, h, x, y, light, seed, foreground):
    horizon = .43 if foreground else .29
    z = 2 / np.maximum(.085, y - horizon + .065)
    X, Y = x * z * .83, z * 1.30
    warp = noise(X * .91, Y * .69, seed + 13)
    volume = fractal(X + warp * 1.28, Y - warp * 1.8, seed, 5)
    opacity = smooth((volume - (.38 if foreground else .32)) * 5.1) * smooth((y - horizon) * 14)
    gradient = volume - np.roll(np.roll(volume, -3, axis=0), 3, axis=1)
    lit = smooth(.31 + gradient * 7 + (volume - .37) * 2.4)
    shades = ((57, 77, 113), (236, 207, 176)) if light in {"dawn", "dusk"} else ((60, 101, 139), (235, 242, 249))
    return image(mix(*shades, lit), opacity * (.94 if foreground else .81))


def galaxy(w, h, x, y, seed):
    background = star_sky(w, h, x, y, seed)
    p, q = x * .88 + (y - .51) * .66, (y - .51) * 2.23 - x * .48
    q *= 1.67
    radius = np.sqrt(p ** 2 + q ** 2)
    angle = np.arctan2(q, p)
    warp = fractal(p * 6, q * 6, seed + 11, 5)
    phase = 2 * angle - 5.2 * np.log(radius + .11) + warp * 1.8
    arms = (.5 + .5 * np.cos(phase)) ** 4 * np.exp(-radius * 2.1)
    dust_lanes = (.5 + .5 * np.cos(phase + .69)) ** 12 * smooth(warp * 1.6)
    bubbles = smooth(fractal(p * 44, q * 44, seed + 8, 3) * 1.7)
    stellar_gas = arms * (.15 + .85 * warp) * (1 - .73 * dust_lanes)
    warm = np.exp(-radius * 10.3)
    core = np.exp(-(radius * 22) ** 1.45)
    blue = mix((109, 122, 172), (224, 169, 181), bubbles)
    background += blue * (stellar_gas * 2.4)[..., None] + np.array((183, 126, 65)) * warm[..., None] + 165 * core[..., None]
    knots = (noise(p * 295, q * 305, seed + 23) ** 13) * np.sqrt(arms)
    background += knots[..., None] * (238, 198, 209)
    return background


@lru_cache(maxsize=1)
def earth_atlas():
    # NASA/GSFC Blue Marble. See materials/SOURCES.md.
    path = Path(__file__).resolve().with_name("materials") / "earth-blue-marble.jpg"
    if not path.is_file():
        raise ValueError("the credited Earth map is missing")
    texture = skia.Image.open(str(path))
    return texture.toarray(colorType=skia.ColorType.kRGBA_8888_ColorType)[..., :3].copy()


@lru_cache(maxsize=5)
def sphere_mesh(size):
    x, layout_y = grid(size, size)
    y = (layout_y - .5) * 2
    squared = x * x + y * y
    z = np.sqrt(np.maximum(0, 1 - squared))
    longitude = np.arctan2(x, z)
    latitude = np.arcsin(np.clip(y * .976 + z * .22, -1, 1))
    cloud = smooth((fractal(longitude * 4 + x, latitude * 7, 366833, 5) - .46) * 4.2)
    return x, y, z, longitude, latitude, cloud, smooth((1 - squared) * size * .28)


PLANET_STEPS = 12


@lru_cache(maxsize=24)
def planet_texture(size, world, step):
    x, y, z, longitude, latitude, cloud, coverage = sphere_mesh(size)
    spin = step / PLANET_STEPS * .64 - .27
    if world == "earth":
        texture = earth_atlas()
        tx = ((longitude + spin + .43) / TAU + .5) * texture.shape[1]
        ty = np.minimum(texture.shape[0] - 1, ((latitude / math.pi + .5) * texture.shape[0]).astype(np.int32))
        indices = tx.astype(np.int32)
        color = mix(texture[ty, indices % texture.shape[1]], texture[ty, (indices + 1) % texture.shape[1]], tx % 1)
        color = mix(color, (240, 246, 253), cloud * .77)
        halo = (1 - z) ** 3 * .62
        color = mix(color, (76, 155, 244), halo)
    else:
        band = np.sin(latitude * 41 + longitude * .48 + cloud * 2.2 + spin) * .16
        band += np.sin(latitude * 22 + cloud * 1.25) * .09
        colors = ((88, 62, 54), (204, 169, 129)) if world == "gas" else ((55, 30, 24), (177, 89, 53))
        color = mix(*colors, smooth(.44 + cloud * .37 + band))
    terminator = .80 * z - .65 * x - .35 * y
    sun = smooth((terminator + .04) * 1.37) * .97 + .045
    lighting = color * sun[..., None]
    if world == "earth":
        lighting += (1 - z)[..., None] ** 4 * sun[..., None] * np.array((12, 44, 97))
    return image(lighting, coverage)


def planet(canvas, cx, cy, radius, size, u, world):
    # Dome normals stay stable. Interpolate a bounded atlas of projected
    # poses while moving the optical footprint on every frame.
    cursor = max(0, min(1, u)) * PLANET_STEPS
    index = int(cursor)
    area = skia.Rect.MakeLTRB(cx - radius, cy - radius, cx + radius, cy + radius)
    canvas.drawImageRect(planet_texture(size, world, index), area, RESAMPLE)
    if index < PLANET_STEPS and cursor - index > .001:
        canvas.drawImageRect(planet_texture(size, world, index + 1), area, RESAMPLE, skia.Paint(Alphaf=cursor - index))


def coastal(w, h, x, y, seed, light):
    canvas = sky(x, y, light, seed)
    depth = .99 / np.maximum(.043, y - .47)
    U, V = x * depth, depth * .88
    height = fractal(U * 3, V * 6, seed) + .19 * np.sin(V * 8 + noise(U, V, seed + 3) * 11)
    glint = smooth((height - .49) * 3.3) * np.exp(-np.abs(x - .47) * (2.3 + 8 * (1 - y)))
    water = mix((17, 41, 54), (77, 140, 151), smooth(height))
    water = mix(water, (230, 182, 125), glint)
    return mix(canvas, water, smooth((y - .495) * 62))


def put_city(base, w, h, seed):
    surface = skia.Surface(w, h)
    canvas = surface.getCanvas()
    canvas.drawImage(base, 0, 0)
    rand = np.random.default_rng(seed)
    for level in range(3):
        line = int(h * (.61 + level * .12))
        for left in range(-18, w, 28 + level * 9):
            width = int(rand.integers(16, 29 + level * 9))
            height = int(rand.integers(int(h * .065), int(h * (.25 + level * .056))))
            top = line - height
            r = int(rand.integers(27, 42)) + (2 - level) * 14
            paint = skia.Paint(Color=rgb(r, r + 12, r + 19), AntiAlias=True)
            canvas.drawRect(skia.Rect.MakeXYWH(left, top, width, height), paint)
            side = skia.Path()
            side.moveTo(left + width, top)
            side.lineTo(left + width + 8 + level * 3, top - 4)
            side.lineTo(left + width + 8 + level * 3, line - 4)
            side.lineTo(left + width, line)
            side.close()
            paint.setColor(rgb(r * .71, r * .82, r))
            canvas.drawPath(side, paint)
            for row in range(top + 5, line - 4, 6 + level * 2):
                for col in range(left + 3, left + width - 4, 6):
                    warm = rand.random() > .56
                    paint.setColor(rgb(194, 151, 93) if warm else rgb(r + 18, r + 22, r + 27))
                    canvas.drawRect(skia.Rect.MakeXYWH(col, row, 2 + level, 2 + level), paint)
    return surface.makeImageSnapshot()


@lru_cache(maxsize=8)
def environment(name, light, seed, w, h):
    x, y = grid(w, h)
    cloud_layers = ()
    if name in {"alpine", "lunar"}:
        colors = terrain(w, h, x, y, seed, light, name == "lunar")
    elif name == "galaxy":
        colors = galaxy(w, h, x, y, seed)
    elif name in {"earth", "solar"}:
        colors = star_sky(w, h, x, y, seed)
    elif name == "ocean":
        colors = coastal(w, h, x, y, seed, light)
    elif name == "studio":
        grain = .35 * noise(x * 740, y * 78, seed) + .65 * fractal(x * 4, y * 4, seed, 3)
        softboxes = np.exp(-((x + .42) ** 2 * 2 + (y - .28) ** 2 * 9)) + .62 * np.exp(-((x - .42) ** 2 * 2 + (y - .86) ** 2 * 5))
        colors = mix((7, 12, 17), (76, 87, 96), smooth(grain * .42 + softboxes * .67))
    else:
        colors = sky(x, y, light, seed)
        if name == "clouds":
            cloud_layers = (cloud_layer(w, h, x, y, light, seed, False),
                            cloud_layer(w, h, x, y, light, seed + 22, True))
    painted = image(colors)
    return (put_city(painted, w, h, seed) if name == "city" else painted), cloud_layers


def draw_world(canvas, spec, width, height, pixels, u, seed):
    name, light = spec["environment"], spec.get("light", "day")
    seed = spec.get("seed", seed)
    ratio = min(pixels, 910) / max(width, height)
    raster_w, raster_h = max(100, round(width * ratio)), max(100, round(height * ratio))
    backdrop, layers = environment(name, light, seed, raster_w, raster_h)
    eased = u * u * (3 - 2 * u)
    closer = {"wide": .035, "close": .09, "macro": .14}[spec.get("framing", "wide")]
    dx = (.5 - eased) * (.081 if name == "clouds" else .043) * width
    overscan = 1.13 + eased * (.11 + closer)
    W, H = width * overscan, height * overscan
    def pan(texture, offset=0):
        left = (width - W) / 2 + dx * (1 + offset)
        top = (height - H) / 2 + offset * .024 * height * eased
        canvas.drawImageRect(texture, skia.Rect.MakeXYWH(left, top, W, H), RESAMPLE)
    pan(backdrop)
    for index, layer in enumerate(layers, 1):
        pan(layer, index * .56)
    size = max(164, min(540, round(min(raster_w, raster_h) * .88)))
    scale = min(width, height)
    if name == "earth":
        planet(canvas, width * (.52 - .035 * eased), height * .53, scale * (.39 + closer * eased), size, u, "earth")
    elif name == "lunar":
        planet(canvas, width * (.68 - .07 * eased), height * (.37 - .10 * eased), scale * (.104 + .016 * u),
               max(145, size // 2), u * .6, "earth")
    elif name == "solar":
        planet(canvas, width * (.35 - .08 * eased), height * (.58 - .045 * eased), scale * (.275 + .03 * u),
               size, u * .81, "gas")
        planet(canvas, width * (.79 - .07 * eased), height * .31, scale * .077, max(130, size // 2), u, "dry")
        paint = skia.Paint(Color=skia.ColorSetARGB(75, 227, 192, 149), AntiAlias=True, Style=skia.Paint.kStroke_Style, StrokeWidth=scale * .013)
        canvas.save()
        canvas.translate(width * (.35 - .08 * eased), height * (.58 - .045 * eased))
        canvas.rotate(-14)
        canvas.drawArc(skia.Rect.MakeLTRB(-scale * .46, -scale * .127, scale * .46, scale * .127), 0, 180, False, paint)
        canvas.restore()


def material_color(color, factor, alpha):
    value = [max(0, min(255, round(int(color[i:i + 2], 16) * factor))) for i in (0, 2, 4)]
    return skia.ColorSetARGB(alpha, *value)


@lru_cache(maxsize=len(MATERIALS))
def material_grain(material):
    x, y = grid(224, 224)
    if material == "steel":
        grain = .37 * noise(x * 2, y * 295, 411) + .63 * fractal(x * 4, y * 94, 745, 3)
    elif material == "fabric":
        cross = np.sin(x * 106) * np.sin(y * 173)
        grain = .5 + .28 * cross + .24 * (noise(x * 106, y * 153, 18) - .5)
    elif material == "wood":
        growth = fractal(x * 5, y * 19, 203)
        grain = .51 + .36 * np.sin(y * 91 + growth * 13 + x * 3)
    else:
        scale = 10 if material == "stone" else 38
        grain = fractal(x * scale, y * scale, 511, 4)
    strength = {"steel": .34, "fabric": .42, "wood": .43, "stone": .33, "ceramic": .14, "glass": .06}[material]
    return 1 + (grain - .5) * strength


@lru_cache(maxsize=32)
def baked_material(material, color):
    # Cache the lit swatch so a moving shape needs one texture sample per
    # pixel instead of compositing multiple procedural shaders per frame.
    weights = {
        "steel": (.29, 1.21, .50, 1.68, .52), "ceramic": (.38, 1.11, .90, 1.26, .57),
        "glass": (.25, 1.12, .54, 1.33, .31), "stone": (.38, .84, .68, .93, .46),
        "wood": (.36, .92, .66, .97, .42), "fabric": (.44, .86, .63, .91, .46),
    }[material]
    x, y = grid(224, 224)
    light = np.interp((x * .5 + .5) * .62 + y * .38, [0, .25, .52, .68, 1], weights).astype(np.float32)
    base = np.array([int(color[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)
    return image(base * (light * material_grain(material))[..., None])


def material_paint(material, color, alpha, w, h):
    texture = baked_material(material, color)
    transform = skia.Matrix.Scale(w / texture.width(), h / texture.height())
    transform.postTranslate(-w * .5, -h * .5)
    shader = texture.makeShader(skia.TileMode.kClamp, skia.TileMode.kClamp, RESAMPLE, transform)
    return skia.Paint(Shader=shader, AntiAlias=True, Alphaf=alpha / 255)


@lru_cache(maxsize=8)
def dial_face(color):
    dimension = 416
    radius = (dimension - 4) / 2
    surface = skia.Surface(dimension, dimension)
    canvas = surface.getCanvas()
    canvas.clear(skia.ColorTRANSPARENT)
    canvas.translate(dimension / 2, dimension / 2)
    circle = lambda frac, fill: canvas.drawCircle(0, 0, radius * frac, fill)
    for fraction, surface_type, tint in ((1, "steel", color), (.94, "ceramic", "101923"),
                                         (.845, "steel", "304353"), (.818, "ceramic", "121F2A")):
        circle(fraction, material_paint(surface_type, tint, 255, dimension, dimension))
    for ring in range(25):
        stroke = skia.Paint(AntiAlias=True, Color=skia.ColorSetARGB(8 + ring % 3 * 7, 198, 215, 226),
                            Style=skia.Paint.kStroke_Style, StrokeWidth=max(.44, radius * .003))
        circle(.16 + ring * .024, stroke)
    for index in range(60):
        theta = index * TAU / 60
        dx, dy = math.sin(theta), -math.cos(theta)
        inner = (.684 if index % 5 == 0 else .763) * radius
        outer = .798 * radius
        tick = skia.Paint(AntiAlias=True, Color=material_color(color, 1.42 if index % 5 == 0 else .68, 255),
                          StrokeWidth=max(1.0, radius * (.024 if index % 5 == 0 else .007)))
        canvas.drawLine(dx * inner, dy * inner, dx * outer, dy * outer, tick)
    return surface.makeImageSnapshot()


def dial(canvas, w, h, color, alpha, u):
    """A reusable analogue scale for instruments, clocks and watch faces."""
    radius = max(2, min(w, h) / 2)
    center = skia.Rect.MakeLTRB(-radius, -radius, radius, radius)
    canvas.drawImageRect(dial_face(color), center, RESAMPLE, skia.Paint(Alphaf=alpha / 255))
    for theta, length, thick, tint in ((-1.2 + .08 * u, .49, .052, "D1D9DD"), (1.09 + .18 * u, .67, .039, "B0C7D5"),
                                       (-2.27 + 1.62 * u, .729, .009, "D9955F")):
        hand = skia.Paint(AntiAlias=True, Color=material_color(tint, 1, alpha), StrokeWidth=max(1.0, radius * thick))
        hand.setStrokeCap(skia.Paint.kRound_Cap)
        shadow = skia.Paint(hand)
        shadow.setColor(skia.ColorSetARGB(alpha // 2, 5, 8, 11))
        canvas.save()
        canvas.translate(radius * .022, radius * .020)
        canvas.drawLine(0, 0, math.sin(theta) * radius * length, -math.cos(theta) * radius * length, shadow)
        canvas.restore()
        canvas.drawLine(-math.sin(theta) * radius * .12, math.cos(theta) * radius * .12,
                        math.sin(theta) * radius * length, -math.cos(theta) * radius * length, hand)
    canvas.drawCircle(0, 0, radius * .058, material_paint("steel", color, alpha, w * .10, h * .10))
