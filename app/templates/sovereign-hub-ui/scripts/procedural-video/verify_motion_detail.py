"""Render real control frames and export CPU videos from the new scene schema."""
import argparse
import json
import sys
from pathlib import Path

import skia

from benchmark_infinity import SCRIPTS, inspect, monitored, sound_levels


def world(environment, light, framing, seed, subject, objects=()):
    return {"kind": "storyboard", "caption": subject, "background": "101420",
            "world": {"environment": environment, "light": light, "framing": framing, "seed": seed},
            "transition": "fade", "objects": list(objects)}


def shape(kind, x, y, w, h, color, material=None, **motion):
    return {"type": kind, "x": x, "y": y, "w": w, "h": h, "color": color,
            **({"material": material} if material else {}), **motion}


JOURNEY = [
    world("alpine", "dawn", "wide", 32, "Горный хребет на рассвете"),
    world("clouds", "dawn", "wide", 105, "Над облаками"),
    world("earth", "day", "close", 37, "Земля с орбиты"),
    world("lunar", "night", "wide", 67, "Восход Земли над Луной"),
    world("solar", "night", "wide", 318, "Внешняя Солнечная система"),
    world("galaxy", "night", "close", 916, "Спиральная галактика"),
]

WATCH = [
    world("studio", "studio", "wide", 44, "Сталь и матовый ремешок", [
        shape("shadow", .53, .70, .49, .22, "090B10", opacity=.86),
        shape("rect", .49, .51, .16, .86, "59636D", "fabric", rotation=25, spin=-7),
        shape("rect", .49, .55, .185, .33, "B3BAC3", "steel", rotation=-10, spin=-5),
        shape("rect", .59, .49, .063, .071, "C9AA84", "steel", toX=.603),
        shape("dial", .49, .50, .36, .55, "D0C6B8", toX=.526, toY=.46, rotation=9, spin=-16, endScale=1.10),
    ]),
    world("studio", "studio", "macro", 44, "Секундная шкала крупным планом", [
        shape("rect", .36, .66, .28, .76, "485563", "fabric", rotation=57),
        shape("rect", .70, .37, .14, .16, "B48655", "steel", rotation=11, toY=.42),
        shape("dial", .44, .58, .76, 1, "B9BBC0", toX=.38, toY=.47, rotation=-23, spin=9, endScale=1.13),
    ]),
    world("studio", "studio", "close", 106, "Механика в движении", [
        shape("rect", .59, .57, .48, .22, "5D6874", "fabric", rotation=-22, spin=12),
        shape("rect", .63, .46, .22, .39, "A6A8B0", "steel", rotation=4),
        shape("rect", .73, .47, .097, .052, "B48655", "steel", rotation=7, toY=.51),
        shape("dial", .60, .49, .41, .68, "CDB485", toX=.53, toY=.49, rotation=29, spin=-20, endScale=.89),
    ]),
]


def contact_sheet(shots, target, full=False):
    paths = sorted(shots.glob("shot-*-2.png")) if not full else sorted(shots.glob("shot-*.png"))
    assert paths
    cols = 3
    rows = (len(paths) + cols - 1) // cols
    surface = skia.Surface(cols * 320, rows * 180)
    canvas = surface.getCanvas()
    canvas.clear(skia.ColorBLACK)
    for index, path in enumerate(paths):
        view = skia.Image.open(str(path))
        canvas.drawImageRect(view, skia.Rect.MakeXYWH(index % cols * 320 + 3, index // cols * 180 + 3, 314, 174),
                             skia.SamplingOptions(skia.FilterMode.kLinear))
    surface.makeImageSnapshot().save(str(target), skia.kJPEG, 92)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--preview-only", action="store_true")
    parser.add_argument("--studio-journey", action="store_true")
    parser.add_argument("--case", choices=("journey", "watch"))
    args = parser.parse_args()
    root = args.output.resolve()
    root.mkdir(parents=True, exist_ok=True)
    results = []
    for name, scenes, standard_seconds in (("journey", JOURNEY, 12), ("watch", WATCH, 8)):
        if args.case and args.case != name:
            continue
        directory = root / name
        directory.mkdir(exist_ok=True)
        studio = args.studio_journey and name == "journey"
        seconds = 30 if studio else standard_seconds
        spec = {"duration": seconds, "scenes": scenes, "quality": "studio" if studio else "standard",
                "aspect": "16:9", "audio": "cinematic", "titles": False, "realism": True,
                "maxBytes": 15000000 if studio else 900000}
        source, final = directory / "spec.json", directory / "malik-motion.mp4"
        source.write_text(json.dumps(spec, ensure_ascii=False), encoding="utf-8")
        base = [sys.executable, str(SCRIPTS / "render.py"), str(source), str(final)]
        stages = monitored([*base, "--preview-only"], directory, directory / "preview.log", deadline=90)
        frame_dir = directory / "contact-frames"
        assert len(list(frame_dir.glob("shot-*.png"))) == len(scenes) * 3
        contact_sheet(frame_dir, directory / "storyboard.jpg")
        contact_sheet(frame_dir, directory / "all-control-frames.jpg", full=True)
        result = {"case": name, "controlFrames": len(scenes) * 3, "preview": stages}
        if not args.preview_only:
            result["render"] = monitored(base, directory, directory / "render.log", deadline=455 if studio else 130)
            result["media"] = inspect(final, seconds, (1920, 1080) if studio else (960, 540), 30 if studio else 18, True)
            result["media"].update(sound_levels(final))
        results.append(result)
        print(json.dumps(result), flush=True)
    report = "metrics-" + args.case + ".json" if args.case else "metrics.json"
    (root / report).write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
