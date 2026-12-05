"""Authored QA fixtures for the scene interpreter. Production never imports these."""


def shape(kind, x, y, w, h, color, **motion):
    return {"type": kind, "x": x, "y": y, "w": w, "h": h, "color": color, **motion}


def field(color="BCCFF8"):
    return shape("starfield", .5, .5, .97, .96, color, count=56, opacity=.68)


def orb(x, y, width, color, **motion):
    return shape("orb", x, y, width, width, color, **motion)


def polygon(x, y, width, height, color, points, **motion):
    return shape("polygon", x, y, width, height, color, points=points, **motion)


def shot(caption, color, *objects, speech=None, transition="fade", camera=.53):
    scene = {"kind": "storyboard", "caption": caption, "background": color, "objects": list(objects),
             "camera": {"x": camera, "y": .47, "zoom": 1.11}, "transition": transition, "weight": 1}
    if speech:
        scene["narration"] = speech
    return scene


GROUND = [[0, .88], [.14, .55], [.30, .70], [.51, .19], [.66, .43], [.85, .26], [1, .54], [1, 1], [0, 1]]
ARROWHEAD = [[0, .22], [.77, .46], [1, .50], [.77, .54], [0, .78], [.26, .50]]
MOUNTAIN = [[0, 1], [.24, .52], [.40, .67], [.63, .04], [1, 1]]

JOURNEY = [
    shot("01 · У поверхности Земли", "3F728A",
         polygon(.50, .78, 1, .57, "23453F", GROUND, toX=.45),
         polygon(.42, .69, .86, .43, "61847C", MOUNTAIN, toX=.48),
         shape("glow", .67, .35, .43, .29, "FFE4A5", toY=.28),
         shape("ribbon", .51, .39, .94, .21, "D7EEF4", opacity=.44, toX=.43)),
    shot("02 · Выше облаков", "203E66",
         shape("ribbon", .44, .67, .98, .32, "F1F5FD", toY=.79, opacity=.8),
         shape("ribbon", .66, .43, .93, .19, "8BBED8", toX=.53),
         shape("glow", .21, .28, .54, .52, "FFD388", endScale=1.25),
         shape("wave", .45, .75, .97, .16, "ADC6E9", opacity=.57), transition="wipe"),
    shot("03 · Земля с орбиты", "060B25", field(),
         orb(.45, .73, .60, "428ECE", toY=.55, endScale=1.13),
         shape("ribbon", .47, .67, .46, .11, "7DE0A2", toY=.51, opacity=.64),
         shape("ring", .49, .57, .79, .70, "AFDFFF", spin=60, opacity=.45)),
    shot("04 · Луна и восход Земли", "130D29", field("C4B8EA"),
         orb(.73, .40, .24, "5CBDFF", toX=.61, toY=.28),
         polygon(.50, .86, 1, .45, "8D8EAB", GROUND, toX=.45),
         polygon(.51, .92, 1, .47, "42435D", GROUND, toX=.56),
         shape("ellipse", .41, .83, .36, .09, "AFAEC0", toX=.36), transition="cut"),
    shot("05 · За пределами Солнечной системы", "080B1D", field("BCEBFF"),
         shape("orbits", .51, .53, .74, .65, "6995D3", count=9, spin=-55),
         orb(.53, .48, .12, "FFC968", toX=.47),
         orb(.72, .51, .074, "7ACCE9", toX=.25, toY=.36),
         shape("grid", .53, .71, .95, .29, "535FA0", opacity=.37), transition="wipe"),
    shot("06 · Далёкая галактика", "241128", field("FFC3AC"),
         shape("spiral", .49, .56, .87, .72, "FFA0D2", count=60, spin=115, endScale=1.15),
         shape("glow", .51, .53, .77, .40, "EF8E58", endScale=1.25),
         shape("particles", .48, .61, .94, .73, "FFE3AB", count=64),
         shape("flare", .51, .54, .95, .16, "FFE2B6", opacity=.55)),
]

STAR = [
    shot("Cold molecular cloud", "160C2C", field("DBB5FA"),
         shape("ribbon", .43, .54, .98, .37, "A251AA", toX=.51),
         shape("glow", .40, .53, .79, .51, "754EDE", endScale=1.22),
         shape("particles", .55, .48, .89, .78, "FFD8E9", count=52),
         speech="A star begins inside a cold cloud of gas and dust."),
    shot("Gravity concentrates the gas", "092A36", field("98DEFA"),
         shape("spiral", .45, .60, .92, .78, "62DCE6", count=54, endScale=.65),
         orb(.50, .48, .13, "D5F5EE", endScale=1.7),
         shape("ring", .51, .50, .71, .57, "AEEBAD", endScale=.62, opacity=.67),
         speech="Gravity draws denser pockets together. The core starts to heat."),
    shot("A protostar forms", "422135", orb(.47, .47, .28, "FFD08C", endScale=1.25),
         shape("orbits", .50, .53, .90, .50, "E56277", spin=47, count=9),
         shape("ribbon", .52, .65, 1, .17, "FFAD6C", toY=.57),
         speech="A hot protostar grows, fed by a spinning disk.", transition="cut"),
    shot("Jets clear a path", "112844", field("B2D7FF"),
         polygon(.47, .25, .29, .38, "84CBFD", ARROWHEAD, rotation=-84, toY=.12, endScale=1.25),
         polygon(.59, .74, .39, .31, "EA89C9", ARROWHEAD, rotation=96, toY=.88),
         orb(.53, .51, .23, "FDF4BF", orbit=.06),
         speech="Some young stars fire narrow jets along their poles."),
    shot("Fusion turns on", "50250F", orb(.55, .52, .50, "FFAB35", endScale=1.17),
         shape("flare", .51, .52, .96, .23, "FFDD8B", opacity=.8),
         shape("ring", .52, .55, .88, .77, "FFF5C2", endOpacity=.31, endScale=1.14),
         speech="With enough heat and pressure, hydrogen nuclei begin to fuse.", transition="wipe"),
    shot("A star shines", "131329", field("DAD4F6"), orb(.38, .55, .30, "FFD78A", toX=.59),
         orb(.76, .33, .10, "7CD6F2", toX=.62),
         shape("orbits", .51, .55, .88, .66, "8E83BC", count=5, spin=-36),
         speech="Fusion provides the steady energy of the newborn star."),
]

NEUTRON = [
    shot("Массивная звезда", "291639", field("EED7FA"), orb(.43, .50, .52, "EE7361", endScale=.7),
         shape("ring", .51, .55, .91, .81, "EDA589", endScale=.64),
         speech="Ядро массивной звезды остаётся без топлива, способного поддерживать давление."),
    shot("Гравитационный коллапс", "0C2D3A",
         shape("orbits", .52, .51, .93, .83, "83C4FF", count=10, endScale=.56, spin=-64),
         orb(.49, .52, .16, "C1F6FF", endScale=.57),
         shape("grid", .49, .64, .98, .61, "51B3CB", opacity=.53),
         speech="Гравитация быстро сжимает ядро, создавая сверхплотный остаток."),
    shot("Вспышка сверхновой", "481D36",
         shape("particles", .53, .51, .95, .87, "FFC389", count=64, endScale=1.45),
         shape("flare", .53, .52, .95, .29, "FFF8D1", endOpacity=.44),
         shape("ring", .54, .50, .47, .61, "E371B9", endScale=1.67),
         orb(.51, .51, .14, "FFF0A6", endScale=.54),
         speech="Внешние слои могут разлететься, образуя остаток сверхновой.", transition="cut"),
    shot("Нейтронная звезда", "0B142D", field("94DDFB"),
         orb(.56, .49, .27, "8E8BE8", orbit=.07),
         shape("orbits", .52, .49, .76, .83, "AB86ED", count=8, spin=85),
         shape("wireframe", .55, .51, .59, .43, "58B6FF", opacity=.5),
         speech="Плотная нейтронная звезда может быстро вращаться благодаря сжатию."),
    shot("Радиоимпульсы", "271E49",
         shape("wave", .51, .69, .91, .20, "63DCEB"),
         shape("ribbon", .56, .36, .95, .20, "C18DF5", toX=.41),
         orb(.49, .40, .17, "E7D4FF", toX=.56),
         speech="Если луч пересекает Землю, мы наблюдаем повторяющиеся импульсы.", transition="wipe"),
    shot("Пульсар как маяк", "102A33", field("A8D6EB"),
         orb(.48, .53, .20, "B7E9EF", toX=.55),
         polygon(.39, .32, .60, .23, "B3B1F7", ARROWHEAD, rotation=-52, spin=72, opacity=.73),
         shape("ring", .46, .57, .58, .59, "81C5E8", spin=110, endScale=1.16),
         speech="Так пульсар превращается в космический маяк, который изучают астрономы."),
]


def skyline(tints, count=9):
    buildings = []
    for index in range(count):
        height = .13 + (index * 31 % 53) / 145
        buildings.append(shape("rect", .06 + index * .88 / count, .70 - height / 2, .077, height,
                               tints[index % len(tints)], toY=.74 - height * .69, endScale=1.16))
    return buildings


KAZAKH = [
    shot("Таза қуат", "1C4D60", polygon(.52, .82, 1, .40, "558164", GROUND, toX=.47),
         shape("ribbon", .46, .42, .96, .19, "A4DAEA", toY=.32),
         shape("orbits", .61, .46, .58, .44, "FFE28D", spin=32, count=7),
         speech="Күн мен жел Қазақстанның өңірлеріне таза қуат бере алады."),
    shot("Энергияны сақтау", "43272E",
         shape("bars", .46, .55, .82, .59, "FFA86B", count=8),
         shape("wave", .50, .73, .90, .14, "FFF0C8", toY=.58),
         shape("grid", .45, .48, .95, .84, "D98383", opacity=.35),
         speech="Қуат қоры жел бәсеңдегенде де желіні тұрақты ұстайды.", transition="wipe"),
    shot("Дәл егіншілік", "102F32",
         shape("grid", .51, .58, .98, .80, "73CA79", count=12, spin=5),
         polygon(.52, .43, .37, .21, "DAE9BC", ARROWHEAD, toX=.24, toY=.30, rotation=-26),
         shape("bars", .59, .75, .77, .29, "93D0D2", count=12),
         speech="Датчиктер топырақты өлшеп, суды үнемдеуге көмектеседі."),
    shot("Ғарыштан бақылау", "19162E", field(), orb(.45, .64, .48, "6B97E2", toX=.51, toY=.56),
         shape("wireframe", .65, .33, .36, .33, "FBDBA5", spin=82),
         shape("ring", .52, .50, .76, .57, "9DE2EA", spin=52),
         speech="Серіктер дала мен өзендердің өзгерісін жоғарыдан бақылайды.", transition="cut"),
    shot("Ақылды қала", "142841",
         *skyline(("2C768E", "4976AD", "707EC3")),
         shape("ribbon", .50, .63, 1, .15, "97DBEA", toX=.63),
         shape("particles", .50, .48, .92, .82, "FFE93B", count=38),
         speech="Ақылды көлік пен деректер қаланың қозғалысын жақсарта алады."),
    shot("Болашақ адамдардан басталады", "312045",
         shape("orbits", .52, .50, .90, .73, "EBA7E4", count=14, spin=-81),
         orb(.47, .49, .29, "FFD894", toX=.54),
         shape("glow", .56, .46, .71, .44, "C18CF2", endScale=1.2),
         speech="Болашақ технология біліммен және ортақ еңбекпен дамиды."),
]


def two_shots(label, colors, lead, detail):
    return [
        shot(label, colors[0], *lead, camera=.44),
        shot(label + " · детали", colors[1], *detail, camera=.59, transition="wipe"),
    ]


SCENARIOS = {
    "01-moon-earthrise": [JOURNEY[3], JOURNEY[2]],
    "02-galaxy-collision": two_shots("Столкновение галактик", ("190E2F", "3C1831"),
        [field(), shape("spiral", .29, .47, .64, .49, "C9A2FF", toX=.57), shape("spiral", .72, .56, .61, .48, "EEAC5E", toX=.43)],
        [shape("spiral", .52, .52, .96, .81, "E889B3", spin=120), shape("particles", .51, .52, .99, .91, "FFDAAF", count=64)]),
    "03-black-hole": two_shots("Чёрная дыра", ("080E29", "2B1938"),
        [field(), shape("glow", .51, .48, .73, .73, "D24880", endScale=1.17), shape("circle", .5, .5, .31, .31, "02030B")],
        [shape("ellipse", .56, .56, .94, .25, "DB7B47", spin=42), shape("ring", .53, .54, .67, .82, "F8C376", endScale=.76), shape("circle", .53, .54, .32, .32, "03050E")]),
    "04-star-formation": [STAR[0], STAR[2], STAR[4]],
    "05-future-city": [KAZAKH[4], KAZAKH[5]],
    "06-sports-car": two_shots("Ночной автотрек", ("2D2846", "221D2B"),
        [shape("grid", .49, .81, .96, .36, "60BFED", count=12), polygon(.38, .59, .56, .26, "E88270", ARROWHEAD, toX=.61), shape("ribbon", .46, .76, .90, .10, "F4AD75")],
        [shape("ring", .45, .51, .60, .78, "F1A885", spin=140), shape("wireframe", .46, .56, .65, .79, "8CB6F0", spin=90), shape("flare", .53, .49, .96, .14, "C5DFFF", toY=.55)]),
    "07-ocean": two_shots("Океан", ("172D50", "00282C"),
        [shape("ribbon", .50, .57, 1, .47, "3E9DC4", toY=.70), shape("wave", .47, .52, .91, .16, "BAF5ED"), shape("glow", .69, .24, .49, .43, "F7C790", toX=.57)],
        [shape("particles", .46, .61, .95, .92, "85D3D7", count=54), polygon(.61, .53, .34, .37, "B9B3DD", ARROWHEAD, toX=.24), shape("ribbon", .53, .71, .98, .26, "2B7178")]),
    "08-ancient-rome": two_shots("Древнеримские арки", ("5D3938", "253449"),
        [*[shape("rect", .16 + i * .17, .52, .075, .50, "D49A76", toY=.56) for i in range(5)], shape("ribbon", .48, .28, .93, .13, "FFE1B3")],
        [shape("ring", .49, .50, .71, .85, "DBAF96", endScale=1.12), shape("orb", .48, .51, .28, .29, "EAC269", toX=.57), shape("grid", .49, .78, .91, .38, "67A3B6")]),
    "09-skyscraper": two_shots("Строительство башни", ("182B40", "583B34"),
        [shape("wireframe", .52, .49, .49, .81, "78BED5", spin=55), shape("grid", .50, .75, .97, .43, "79A9A0")],
        [*skyline(("553D45", "BB8466", "826373"), 7), shape("flare", .60, .39, .67, .17, "F5C38C")]),
    "10-football": two_shots("Футбол", ("254644", "141F3E"),
        [shape("grid", .51, .58, .96, .84, "BCE8C2", count=8), orb(.34, .61, .10, "F5EEE2", toX=.77, toY=.33), shape("arrow", .51, .44, .53, .16, "F2DA91", rotation=-28)],
        [shape("ring", .57, .48, .69, .76, "8499EE", endScale=1.25), orb(.47, .56, .34, "ECEAF5", orbit=.12), shape("particles", .55, .49, .92, .86, "EDE4B9", count=55)]),
    "11-heart": two_shots("Работа сердца", ("33203D", "402536"),
        [orb(.43, .47, .34, "DE4D66", endScale=1.12), orb(.62, .50, .29, "B33C59", endScale=1.1), shape("orbits", .50, .57, .77, .65, "B26783", count=8)],
        [shape("wave", .51, .57, .96, .47, "FFB0B0", count=10), shape("particles", .51, .57, .91, .80, "FF9CBC", count=42), shape("grid", .50, .53, .96, .82, "BA829E")]),
    "12-transformer": two_shots("Transformer", ("152D43", "332A47"),
        [shape("grid", .49, .55, .89, .71, "69BBBA"), shape("bars", .39, .56, .73, .66, "87B9EB", count=10), shape("arrow", .56, .42, .46, .29, "F4D17D", toX=.62)],
        [shape("wireframe", .57, .51, .67, .67, "CFB6EE", spin=55), shape("orbits", .47, .53, .94, .79, "A5B5FF", count=8), orb(.47, .54, .16, "F2C88D", toY=.38)]),
    "13-finance": two_shots("Динамика выручки", ("152F36", "1D2747"),
        [shape("grid", .52, .54, .91, .76, "6FA8A0"), shape("bars", .58, .57, .83, .68, "81D7B2", count=7)],
        [shape("ribbon", .46, .49, .93, .46, "5EA8ED", spin=33), shape("arrow", .56, .46, .72, .32, "F5D897", rotation=-35, toY=.40), shape("ring", .55, .53, .83, .84, "837AC5")]),
    "14-mathematics": two_shots("Сумма квадратов", ("141C43", "52303B"),
        [polygon(.47, .58, .60, .60, "82BFF3", [[0, 0], [0, 1], [1, 1]], spin=22),
         shape("rect", .59, .59, .31, .31, "F6BB78", toX=.74), shape("grid", .49, .58, .94, .85, "8C96BE")],
        [shape("rect", .36, .56, .31, .53, "E58CA5", spin=-26), shape("rect", .62, .47, .27, .46, "F7D68E", spin=36), shape("wireframe", .51, .49, .89, .79, "E1BBBD")]),
    "15-cloud-flight": [JOURNEY[1], JOURNEY[0]],
    "16-tech-ad": two_shots("Новый прибор", ("102E3E", "553A4B"),
        [shape("wireframe", .54, .52, .64, .77, "ACDEF1", spin=70), shape("flare", .52, .62, .98, .19, "8BBCFF"), shape("grid", .50, .77, .95, .36, "6093C2")],
        [shape("glow", .56, .54, .76, .63, "F296AD", endScale=1.25), shape("rect", .58, .49, .36, .48, "FFE4C9", spin=-36, toX=.49), shape("orbits", .54, .54, .88, .79, "FFD390", count=7)]),
    "17-mountains": two_shots("Молодые горы", ("304F58", "3F2842"),
        [polygon(.43, .70, .86, .49, "507A6A", MOUNTAIN, toY=.48), polygon(.62, .77, .72, .31, "ABC6BF", GROUND, toY=.64)],
        [polygon(.52, .63, 1., .67, "916D93", MOUNTAIN, toX=.49), polygon(.58, .49, .71, .41, "E5C8D9", MOUNTAIN, toY=.45), shape("ribbon", .44, .26, .99, .22, "F7B997")]),
    "18-music-abstract": two_shots("Обертон", ("222052", "2E1732"),
        [shape("wave", .5, .5, .96, .54, "A8E5E2"), shape("bars", .52, .57, .92, .64, "ABC5FA", count=11)],
        [shape("spiral", .5, .5, .91, .82, "FFA9D1", spin=-95), shape("ribbon", .55, .58, .96, .45, "FFDA9F", spin=64)]),
    "19-title": two_shots("Заставка", ("161839", "3E294F"),
        [field(), shape("ribbon", .50, .55, .98, .45, "989CEC", spin=33), shape("flare", .51, .55, .95, .20, "F9CDAD")],
        [shape("ring", .51, .55, .74, .77, "DDA1CA", endScale=1.2), shape("glow", .50, .55, .71, .58, "F2BD8D", endScale=.8),
         shape("text", .50, .47, .87, .075, "FFF1DA", text="MOTION", toY=.49)]),
    "20-paper-jellyfish": two_shots("Медуза из бумаги", ("183343", "563550"),
        [polygon(.45, .44, .54, .40, "BCDFF0", [[0, 1], [.15, .39], [.51, 0], [.84, .38], [1, 1]], toY=.34),
         shape("wave", .48, .63, .42, .34, "AEE2D8", toX=.57), shape("particles", .52, .56, .95, .86, "DCF2FF", count=42)],
        [shape("ribbon", .52, .75, .98, .31, "E6A0C1"), orb(.57, .48, .29, "DED8FC", toY=.37),
         polygon(.48, .55, .73, .41, "D6BCDB", ARROWHEAD, rotation=97, spin=65, opacity=.65)]),
}
