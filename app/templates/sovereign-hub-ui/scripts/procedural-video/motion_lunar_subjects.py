"""Built-in vector subjects for historical lunar scenes. No image assets or live I/O."""
import math
import skia


class Drawing:
    def __init__(self, canvas, alpha):
        self.c = canvas
        self.alpha = alpha

    def color(self, value):
        return (self.alpha << 24) | int(value, 16)

    def paint(self, stops, start=(-38, -30), end=(34, 43)):
        if isinstance(stops, str):
            return skia.Paint(Color=self.color(stops), AntiAlias=True)
        p = skia.Paint(AntiAlias=True)
        p.setShader(skia.GradientShader.MakeLinear(
            [skia.Point(*start), skia.Point(*end)],
            [self.color(color) for color in stops],
        ))
        return p

    def poly(self, points, stops, start=(-38, -30), end=(34, 43)):
        path = skia.Path()
        path.moveTo(*points[0])
        for point in points[1:]:
            path.lineTo(*point)
        path.close()
        self.c.drawPath(path, self.paint(stops, start, end))

    def oval(self, x, y, w, h, stops):
        self.c.drawOval(skia.Rect.MakeXYWH(x, y, w, h), self.paint(stops, (x, y), (x+w, y+h)))

    def box(self, x, y, w, h, radius, stops):
        self.c.drawRoundRect(skia.Rect.MakeXYWH(x, y, w, h), radius, radius,
                             self.paint(stops, (x, y), (x+w, y+h)))

    def line(self, start, end, color, width):
        p = self.paint(color)
        p.setStrokeWidth(width)
        p.setStrokeCap(skia.Paint.kRound_Cap)
        self.c.drawLine(*start, *end, p)


def lunar_lander(canvas, w, h, tint, alpha, u):
    canvas.save()
    canvas.scale(w / 100, h / 84)
    d = Drawing(canvas, alpha)
    # Far legs first; the visible foreground struts overlap the foil stage.
    for side in (-1, 1):
        d.line((side*17, 11), (side*29, 28), "777D88", 2.6)
        d.oval(side*29-7, 26, 14, 4, ("C2BBA8", "4F4536"))
    d.poly([(-29, 3), (16, -3), (33, 7), (27, 22), (-23, 25), (-31, 16)],
           ("DBC287", tint, "4D3114"))
    d.poly([(-29, 3), (16, -3), (10, 19), (-23, 25)], ("F9D992", tint, "87602B"))
    d.poly([(10, 19), (16, -3), (33, 7), (27, 22)], (tint, "543719", "241A13"))
    for i in range(10):
        x = -26 + i*4
        y = 7 + (i*11 % 8)
        d.line((x, y), (x+3, y+3), "EED69E" if i % 2 == 0 else "8A622B", .6)
    d.poly([(-26, 3), (-30, -11), (-23, -25), (-11, -31), (13, -28), (22, -20),
            (29, -17), (28, -3), (14, 6), (-14, 8)],
           ("EEF1F3", "9DA4AC", "343D4A"))
    d.poly([(-24, -22), (-11, -31), (12, -28), (19, -20), (-15, -18)],
           ("F1F2F4", "919BA5"))
    d.poly([(6, -24), (22, -20), (29, -17), (28, -3), (14, 6), (12, -8)],
           ("8D949A", "333C47"))
    for shift in (0, 17):
        d.poly([(-19+shift, -19), (-8+shift, -18), (-12+shift, -9), (-22+shift, -11)], "87929A")
        d.poly([(-18+shift, -18), (-10+shift, -17), (-13+shift, -11), (-20+shift, -12)],
               ("465D71", "0A141E", "192630"), (-20+shift,-18),(-10+shift,-10))
    d.box(-14,-6,13,12,2,("C3C8CC","626C76"))
    for x in (-12,-8,-4):
        d.line((x, 3), (x+.7, 3), "27313F", .9)
    dish = -31 + math.sin(u*math.tau) * .8
    d.line((-19,-24),(dish,-36),"A9B4BF",1.5)
    d.oval(dish-5,-39,11,5,("D1DBE2","52616C"))
    d.line((20,-20),(25,-37),"ADB8BE",1)
    for side in (-1, 1):
        x = side*39
        d.line((side*24, 12), (x, 36), "6B6658", 3.6)
        d.line((side*23, 11), (x, 35), "BCC8D1", 1.85)
        d.line((side*22, 20), (x-side*3, 30), "8EABB7", 1.25)
        d.oval(x-8, 34, 16, 5, ("D7BD82", "7B5C32", "38281F"))
    d.line((-10,7),(-13,32),"AAB4BD",1.3)
    d.line((-4,7),(-6,32),"C3CDD2",1.3)
    for y in (11,15,19,23,27,31):
        d.line((-10-(y-7)*.12,y),(-4-(y-7)*.08,y),"9BA5AD",.8)
    canvas.restore()


def lunar_astronaut(canvas, w, h, tint, alpha, u):
    canvas.save()
    canvas.scale(w / 70, h / 100)
    d = Drawing(canvas, alpha)
    step = math.sin(math.tau * u)
    bounce = .8 * (1-math.cos(2*math.tau*u))
    canvas.translate(0, -bounce)
    suit = ("FFF9E8", tint, "777D82")
    shade = ("B1B2AA", "6D7279", "3D4650")

    def limb(points, width, back=False):
        for a,b in zip(points, points[1:]):
            d.line(a,b,"474C53",width+1.8)
            d.line(a,b,"90918C" if back else "D2CFC0",width)
            d.line((a[0]-1,a[1]),(b[0]-1,b[1]),"B3B4AD" if back else "F0EDDF",width*.35)
        for x,y in points[1:-1]:
            for rib in (-1.8, 0, 1.8):
                d.line((x-width*.32,y+rib),(x+width*.28,y+rib-.6),"74777A",.65)

    for side, back in ((1, True),(-1,False)):
        travel = side * step
        lift = max(0, travel)*4
        x = side*10 + travel*7
        y = 39-lift
        limb([(side*8, 9), (side*12+travel*4, 24-lift*.5), (x, y)], 9, back)
        d.box(x-4, y-1, 13, 6, 2.1, shade if back else suit)
        d.line((x-3,y+5),(x+7,y+5),"4E5053",1.4)
    d.box(-21,-24,16,31,3,shade)
    d.box(-20,-23,7,23,1.5,("D9D9CA","888C8E"))
    limb([(13,-18),(22,-7+step*4),(27,4+step*6)], 7, True)
    d.oval(23, 1+step*6, 7, 7, shade)
    d.poly([(-13,-23),(8,-25),(15,-17),(13,9),(7,14),(-10,12),(-16,2),(-16,-16)], suit)
    d.box(-8,-13,17,13,2,("DAD9CD","9C9D97","5C6268"))
    for x,color in [(-5,"7E311E"),(-1,"375761"),(4,"7A6F51")]:
        d.box(x,-10,2.2,2.3,.4,color)
    d.line((-7,-3),(6,-3),"E7E7D6",.85)
    limb([(-13,-17),(-20,-6-step*4),(-27,3-step*6)], 8)
    d.oval(-30,-step*6,8,8,suit)
    d.oval(-11,-29,23,6,shade)
    d.oval(-13,-46,27,24,suit)
    d.box(-12,-36,3,7,1,"3E474A")
    d.oval(-9,-43,22,17,("F2D18A","A0793C","493418","16191E"))
    d.poly([(-6,-39),(-2,-42),(6,-41),(1,-39),(-5,-36)],"FFD996")
    d.line((-6,-29),(7,-29),"977844",.8)
    canvas.restore()
