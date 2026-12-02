"""Built-in Skia effects for validated Malik Motion scene programs."""

import math
import random

import skia

from motion_draw import disc, ellipse, glow, line, paint, rect, rgb, ring, text

TAU = math.tau


def mix(start, end, t):
    return start + (end - start) * t


def grid(c, w, h, color, alpha, t, u, count, seed):
    divisions = max(4, min(14, count // 3))
    for idx in range(divisions + 1):
        ratio = idx / divisions
        x = mix(-w / 2, w / 2, ratio)
        y = mix(-h / 2, h / 2, ratio)
        line(c, x, -h / 2, x, h / 2, color, alpha * .5)
        line(c, -w / 2, y, w / 2, y, color, alpha * .5)
    radar = (t * .25) % 1
    line(c, -w / 2, (radar - .5) * h, w / 2, (radar - .5) * h, color, alpha, 2.5)


def starfield(c, w, h, color, alpha, t, u, count, seed):
    rng = random.Random(seed)
    for index in range(count):
        depth = (rng.random() + t * .15) % 1
        angle = rng.random() * TAU
        spread = .05 + depth ** 2
        x, y = math.cos(angle) * w * spread, math.sin(angle) * h * spread
        a = alpha * (.15 + .85 * depth)
        if index % 3 == 0:
            line(c, x * .91, y * .91, x, y, color, a, 1 + depth * 2)
        else:
            disc(c, x, y, .6 + depth * 2, color, a)


def ribbon(c, w, h, color, alpha, t, u, count, seed):
    for strand in range(5):
        path = skia.Path()
        for i in range(27):
            point = i / 26
            x = (point - .5) * w
            y = math.sin(point * TAU * 1.1 - t * 2 + strand * .14) * h * .42
            (path.moveTo if i == 0 else path.lineTo)(x, y)
        c.drawPath(path, paint(color, alpha * (1 - strand * .12), 1.5 + strand * 2))


def spiral(c, w, h, color, alpha, t, u, count, seed):
    points = []
    for arm in range(4):
        for index in range(count):
            fraction = index / max(1, count - 1)
            angle = arm * TAU / 4 + fraction * TAU * 1.4 + t * .9
            radius = .12 + .39 * fraction
            points.append(skia.Point(w * radius * math.cos(angle), h * radius * math.sin(angle)))
    c.drawPoints(skia.Canvas.kPoints_PointMode, points, paint(color, alpha, 2.5))


def wireframe(c, w, h, color, alpha, t, u, count, seed):
    points = []
    for x, y, z in ((-1,-1,-1),(-1,-1,1),(-1,1,-1),(-1,1,1),(1,-1,-1),(1,-1,1),(1,1,-1),(1,1,1)):
        angle = t * .7
        dx = x * math.cos(angle) - z * math.sin(angle)
        dz = x * math.sin(angle) + z * math.cos(angle)
        dy = y * .90 - dz * .44
        scale = 1 / (4 + y * .44 + dz * .90)
        points.append((dx * w * scale, dy * h * scale))
    for index in range(8):
        for bit in (1, 2, 4):
            other = index ^ bit
            if other > index:
                line(c, *points[index], *points[other], color, alpha, 3)


def flare(c, w, h, color, alpha, t, u, count, seed):
    strength = .55 + .45 * math.sin(t * 2.5) ** 2
    glow(c, 0, 0, max(1, h * .44), color, alpha * strength)
    for j in range(4):
        ellipse(c, 0, 0, w * (.12 + .09 * j), max(1, h * (.035 - j * .007)),
                color, alpha * strength * (.72 - .16 * j))


def orbits(c, w, h, color, alpha, t, u, count, seed):
    sizes = (.16, .27, .36, .47)
    for index, ratio in enumerate(sizes):
        x, y = w * ratio, h * ratio
        ellipse(c, 0, 0, x, y, color, alpha * .48, 2)
        angle = t / (1 + index) + index * 2.4
        disc(c, x * math.cos(angle), y * math.sin(angle), 3 + index * 1.3, color, alpha)


def bars(c, w, h, color, alpha, t, u, count, seed):
    count = min(12, count)
    spacing = w / count
    line(c, -w / 2, h / 2, w / 2, h / 2, color, alpha * .55)
    for index in range(count):
        height = h * (.2 + .8 * math.sin(index * 1.7 + t * 1.9) ** 2)
        rect(c, -w / 2 + index * spacing, h / 2 - height, spacing * .62, height, color, alpha)


EFFECTS = {
    "grid": grid,
    "starfield": starfield,
    "ribbon": ribbon,
    "spiral": spiral,
    "wireframe": wireframe,
    "flare": flare,
    "orbits": orbits,
    "bars": bars,
}


def disk(c, x, y, radius, flatten, tilt, t, cool=False):
    primary, highlight = ("8D93FF", "D9DEFF") if cool else ("FF7C30", "FFF0BC")
    c.save()
    c.translate(x, y)
    c.rotate(tilt)
    glow(c, 0, 0, radius * 2.15, primary, 125)
    for j in range(9):
        width = radius * (.66 + j * .137)
        ellipse(c, 0, 0, width, width * flatten, primary, 145 - j * 11, 4 + j * .7)
    spiral(c, radius * 3.6, radius * 3.6 * flatten, highlight, 220, t, 0, 25, 0)
    c.restore()
    horizon = radius * .49
    disc(c, x, y, horizon, "03040A")
    ring(c, x, y, horizon, highlight, 225, max(2, radius * .021))
    c.save()
    c.translate(x, y)
    c.rotate(tilt)
    for j in range(3):
        width = radius * (1.28 + j * .14)
        c.drawArc(skia.Rect.MakeXYWH(-width, -width * flatten, width * 2, width * flatten * 2),
                  11, 133, False, paint(highlight, 175 - 30 * j, 3))
    c.restore()


def solar_comparison(c, t, u, labels, art_only):
    c.clear(rgb("091325"))
    for x in range(56, 700, 38):
        line(c, x, 165, x, 928, "223952", 100, 1)
    for y in range(165, 945, 38):
        line(c, 56, y, 664, y, "223952", 100, 1)
    c.save()
    c.translate(360, 520)
    large = mix(148, 235, min(1, u * 2))
    glow(c, 0, 0, large * 1.3, "3765A6", 85)
    disc(c, 0, 0, large, "020616")
    ring(c, 0, 0, large, "7FB5F6", 188, 3)
    # Main diagram shows the relative radii. The second diagram enlarges the
    # tiny planetary orbits so they are visible on a phone.
    neptune_to_shadow_radius = .01
    ring(c, 0, 0, large * neptune_to_shadow_radius, "FFCF78", 255, 2)
    line(c, 5, 5, 137, 223, "BDD9F7", 195, 2)
    c.restore()
    c.save()
    c.translate(505, 808)
    disc(c, 0, 0, 115, "0B2036", 255)
    ring(c, 0, 0, 116, "8DC6F6", 220, 3)
    orbits(c, 209, 209, "91E2FF", 215, t, u, 4, 0)
    glow(c, 0, 0, 42, "FFAF50", 200)
    disc(c, 0, 0, 9, "FFF0A8")
    c.restore()
    if not art_only:
        text(c, labels[0], 360, 225, 33, "BDDCF7")
        text(c, labels[1], 360, 979, 30, "BDDCF7")


def ton_frame(c, shot, t, u, caption, labels, art_only):
    c.clear(rgb(("04081C", "1B0D18", "060E27", "240B15", "091325", "08071C")[shot]))
    if shot != 4:
        c.save()
        c.translate(360, 590)
        starfield(c, 720, 1180, "B5CFFF", 150, t * (.28 if shot else 1.4), u, 58, 11 + shot)
        c.restore()
    if shot == 0:
        disk(c, 355, 580, mix(53, 149, u), .29, -18, t)
        c.save()
        c.translate(365, 564)
        flare(c, 660, 176, "F3A764", 90, t, u, 0, 0)
        c.restore()
    elif shot == 1:
        disk(c, mix(303, 361, u), 595, mix(171, 215, u), mix(.83, .65, u), mix(10, -16, u), t)
    elif shot == 2:
        disk(c, 357, 590, 201, .14, 7, t, cool=True)
        for index in range(3):
            radius = 121 + index * 39
            c.drawArc(skia.Rect.MakeXYWH(357 - radius, 508 - radius * .6, radius * 2, radius * 1.2),
                      199 + 9 * index, 152, False, paint("A3ACFF", 175 - index * 35, 4))
    elif shot == 3:
        c.save()
        c.translate(mix(28, 400, u), 595)
        c.rotate(-34)
        glow(c, 0, 0, 520, "B33841", 180)
        ribbon(c, 1210, 205, "FF7C5B", 210, t, u, 0, 0)
        c.restore()
        disc(c, 628, 295, 253, "09020D", 250)
        ring(c, 628, 295, 253, "FFB77E", 220, 6)
    elif shot == 4:
        solar_comparison(c, t, u, labels, art_only)
    elif shot == 5:
        disk(c, 360, 526, mix(241, 64, u), .34, -29, t, cool=True)
        c.save()
        c.translate(360, 526)
        orbits(c, 510, 435, "727CE4", 140 * (1 - u * .7), t, u, 4, 0)
        c.restore()
    if not art_only:
        text(c, caption, 360, 1107 if shot == 4 else 1034, 53, "F6F5FF", 625)
