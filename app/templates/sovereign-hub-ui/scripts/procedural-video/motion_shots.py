"""Distinct, bounded local motion shots. No external assets or generated Python."""
import math
import random
import skia

from motion_draw import disc, ellipse, glow, line, paint, rect, rgb, ring
from motion_fx import starfield, ribbon, flare, orbits, wireframe, grid, bars

TAU = math.tau


def field(c, t, color="9AB8FF"):
    c.save()
    c.translate(360, 570)
    starfield(c, 720, 1150, color, 130, t * .45, 0, 54, 17)
    c.restore()


def magnetar_shot(c, t, u, shot):
    c.clear(rgb(("090A24", "100A35", "24102E")[shot]))
    field(c, t)
    if shot == 0:
        # Wide view: rotating magnetic loops around a compact stellar surface.
        x, y = 360, 540
        glow(c, x, y, 245, "6455E8", 180)
        c.save()
        c.translate(x, y)
        c.rotate(25 * math.sin(t * .8))
        for j in range(7):
            ellipse(c, 0, 0, 74 + j * 23, 155 + j * 27, "91B7FF", 180 - j * 17, 3)
        c.restore()
        disc(c, x, y, 94 + 5 * math.sin(t * 3), "7061E8")
        glow(c, x - 20, y - 30, 85, "D3D7FF", 210)
        ring(c, x, y, 96, "D2BEFF", 220, 4)
    elif shot == 1:
        # Technical field-line diagram: a different framing, not a zoomed copy.
        c.save()
        c.translate(360, 590)
        grid(c, 620, 760, "576C9E", 80, t, u, 24, 1)
        c.rotate(18 * math.sin(t))
        for j in range(6):
            radius = 105 + j * 41
            ellipse(c, 0, 0, radius * .66, radius, "91CFFF", 170 - j * 15, 3)
            a = t * 1.9 + j * .8
            disc(c, radius * .66 * math.cos(a), radius * math.sin(a), 5, "F2E8FF")
        disc(c, 0, 0, 56, "9B8AFF")
        line(c, 0, -300, 0, 300, "E2C5FF", 170, 2)
        c.restore()
    else:
        # Close flare: a bright expanding wave and a different composition.
        x, y = 125, 610
        glow(c, x, y, 310, "9E51DB", 185)
        disc(c, x, y, 160, "5C3AA6")
        ring(c, x, y, 161, "D8BAFF", 220, 5)
        c.save()
        c.translate(380, 540)
        c.rotate(-28)
        ribbon(c, 620, 280, "FFB9EE", 225, t, u, 30, 2)
        flare(c, 540, 210, "F6D5FF", 135, t, u, 10, 2)
        c.restore()
        for j in range(4):
            radius = 185 + ((u * 240 + j * 57) % 230)
            c.drawArc(skia.Rect.MakeXYWH(x - radius, y - radius, radius * 2, radius * 2),
                      -68, 135, False, paint("E8BAFF", 160 - j * 25, 4))


def orbit_shot(c, t, u, shot):
    c.clear(rgb(("071526", "091A22", "10172F")[shot]))
    field(c, t, "91D7FF")
    if shot == 0:
        c.save()
        c.translate(360, 570)
        orbits(c, 560, 420, "83C8FF", 200, t, u, 4, 0)
        glow(c, 0, 0, 105, "F7AC52", 170)
        disc(c, 0, 0, 40, "FFE3A0")
        c.restore()
    elif shot == 1:
        c.save()
        c.translate(360, 545)
        c.rotate(-22)
        ellipse(c, 0, 0, 283, 95, "75C7DC", 220, 4)
        line(c, -300, 0, 300, 0, "BDE6FF", 105)
        glow(c, -75, 0, 89, "FFB762", 175)
        disc(c, -75, 0, 38, "FFE0A3")
        a = t * .8
        x, y = 283 * math.cos(a), 95 * math.sin(a)
        disc(c, x, y, 27, "78B9ED")
        ring(c, x, y, 31, "D3E9FF", 180)
        c.restore()
    else:
        c.save()
        c.translate(360, 570)
        grid(c, 600, 720, "536EAA", 105, t, u, 25, 0)
        path = skia.Path()
        for j in range(65):
            angle = j / 64 * TAU
            px, py = 265 * math.cos(angle), 195 * math.sin(angle)
            (path.moveTo if j == 0 else path.lineTo)(px, py)
        c.drawPath(path, paint("B3A7FF", 190, 4))
        a = t * 1.1
        x, y = 265 * math.cos(a), 195 * math.sin(a)
        for j in range(9):
            angle = a - .08 * j
            disc(c, 265 * math.cos(angle), 195 * math.sin(angle), max(1, 7 - j * .5), "B9F3FF", 230 - j * 21)
        disc(c, x, y, 20, "B6F4FF")
        line(c, x, y, x - 65 * math.sin(a), y + 48 * math.cos(a), "FFFFFF", 200, 3)
        c.restore()


def football_shot(c, t, u, shot):
    c.clear(rgb(("071B25", "143C32", "0B162A")[shot]))
    if shot == 0:
        # Top-down approach: pitch geometry, player and ball move together.
        rect(c, 70, 175, 580, 830, "14583C")
        for i in range(8):
            rect(c, 70, 175 + i * 103.75, 580, 103.75, "1C6848" if i % 2 else "195B40")
        ring(c, 360, 590, 88, "DCEBDD", 220, 3)
        line(c, 70, 590, 650, 590, "DCEBDD", 210, 3)
        for x in (245, 475):
            line(c, x, 175, x, 315, "DCEBDD", 220, 3)
        line(c, 245, 315, 475, 315, "DCEBDD", 220, 3)
        x, y = 360 + 50 * math.sin(u * math.pi), 850 - 220 * u
        disc(c, x, y, 33, "73B9FF")
        disc(c, x, y + 8, 13, "E9BE99")
        disc(c, x, y - 53, 16, "FFFFFF")
        disc(c, x + 2, y - 51, 5, "172333")
    elif shot == 1:
        # Side close-up: visible kick and curved ball flight.
        rect(c, 0, 790, 720, 280, "24654B")
        line(c, 0, 830, 720, 830, "E9FAE8", 170, 4)
        hip = (175, 635)
        knee = (260 + 55 * math.sin(math.pi * u), 745 - 65 * math.sin(math.pi * u))
        foot = (315 + 110 * u, 820 - 175 * math.sin(math.pi * u))
        line(c, *hip, *knee, "73B9FF", 255, 42)
        line(c, *knee, *foot, "F6E5D3", 255, 29)
        ellipse(c, foot[0] + 17, foot[1], 34, 18, "182638")
        k = min(1, max(0, (u - .2) / .8))
        bx, by = 410 + 330 * k, 815 - 250 * math.sin(k * math.pi / 2)
        for j in range(8):
            disc(c, bx - j * 13, by + j * 6, 4, "FFFFFF", 140 - j * 15)
        disc(c, bx, by, 29, "FFFFFF")
        disc(c, bx + 3, by - 3, 9, "253347")
    else:
        # Goal view: net, incoming ball and celebration particles.
        rect(c, 0, 730, 720, 310, "154E3B")
        for x in range(115, 606, 35):
            line(c, x, 320, x, 760, "A3C9C8", 90, 2)
        for y in range(320, 761, 35):
            line(c, 115, y, 605, y, "A3C9C8", 90, 2)
        line(c, 115, 320, 605, 320, "FFFFFF", 255, 10)
        line(c, 115, 320, 115, 760, "FFFFFF", 255, 10)
        line(c, 605, 320, 605, 760, "FFFFFF", 255, 10)
        bx, by = 360 + 128 * u, 875 - 370 * min(1, u * 2)
        disc(c, bx, by, 35 - 15 * u, "FFFFFF")
        disc(c, bx, by, 9 - 4 * u, "263344")
        if u > .4:
            rng = random.Random(61)
            for j in range(46):
                x = 360 + (rng.random() - .5) * 630
                y = 190 + rng.random() * 450 + (u - .4) * 240
                rect(c, x, y, 5, 12, ("BCE9FF", "F7D884", "F1FFF1")[j % 3], 205)


def wave_shot(c, t, u, shot):
    c.clear(rgb(("0A172B", "11142B", "0C2430")[shot]))
    c.save()
    c.translate(360, 580)
    grid(c, 600, 690, "42678A", 110, t, u, 24, 0)
    if shot == 0:
        for j in range(4):
            path = skia.Path()
            for i in range(65):
                f = i / 64
                x, y = (f - .5) * 570, math.sin(TAU * f * 2 - t * 2 + j * .22) * 120
                (path.moveTo if i == 0 else path.lineTo)(x, y)
            c.drawPath(path, paint("74E6FF", 230 - j * 44, 5))
    elif shot == 1:
        radius = 140 + 20 * math.sin(t * 2)
        ring(c, -135, 0, radius, "B5A4FF", 210, 3)
        x, y = -135 + radius * math.cos(t * 2), radius * math.sin(t * 2)
        line(c, -135, 0, x, y, "F7CEFF", 230, 4)
        disc(c, x, y, 9, "FFFFFF")
        line(c, x, y, 260, y, "D1B5FF", 170, 3)
        line(c, 190, -220, 190, 220, "B5C6FF", 180, 3)
        disc(c, 190, y, 9, "FCEBFF")
    else:
        bars(c, 560, 290, "65E2CB", 225, t, u, 12, 0)
        ribbon(c, 570, 100, "D1FFF2", 180, t, u, 20, 0)
    c.restore()


SHOTS = {"magnetar": magnetar_shot, "orbit": orbit_shot,
         "football": football_shot, "wave": wave_shot}
