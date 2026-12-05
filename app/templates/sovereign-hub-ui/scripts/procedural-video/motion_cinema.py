"""Malik Motion cinema scenes: defensive validation, self-repair and frame composition.

A cinema scene is a directed shot: an environment ("set"), an optional hero
subject with an action, a camera move, light, particles, kinetic typography
and a grade. Every value is coerced to the supported vocabulary here, so an
imperfect AI storyboard degrades to a sensible choice instead of failing.
"""
import json
import re

from cinema_core import H, W, hexmix, rng_for
from cinema_fx import GRADES, LIGHTS, PARTICLES, POSITIONS, TEXT_STYLES, Light, Particles, Typography, finish
from cinema_subjects import ACTIONS, SUBJECTS
from cinema_world import CAMERAS, SETS, TIMES, camera, project

TRANSITIONS = ("fade", "cut", "wipe", "flash", "dip", "whip", "zoom", "light_leak")
GROUND_SETS = {"moon_surface", "mars_surface", "mountains", "ocean", "desert", "clouds", "forest", "city_night",
               "neon_grid", "aurora"}

SET_DEFAULTS = {
    "space": ("night", "dolly_in", "soft", "stars", "cold", "7B4DFF"),
    "moon_surface": ("night", "flyover", "lens_flare", "dust", "cold", "B9B6B0"),
    "mars_surface": ("dusk", "flyover", "sunrise", "dust", "warm", "C46A3C"),
    "mountains": ("dawn", "crane_up", "god_rays", "birds", "teal_orange", "4A3A66"),
    "ocean": ("sunset", "drift", "lens_flare", "none", "teal_orange", "1A2340"),
    "city_night": ("night", "pan_left", "neon", "bokeh", "teal_orange", "FF9A5A"),
    "neon_grid": ("night", "flyover", "neon", "stars", "neon", "FF3DA0"),
    "studio": ("night", "orbit", "rim", "dust", "natural", "6CCBFF"),
    "abstract": ("night", "drift", "soft", "dust", "natural", "5B5BFF"),
    "forest": ("dawn", "dolly_in", "god_rays", "fireflies", "warm", "1E3A2E"),
    "desert": ("sunset", "pan_right", "sunrise", "dust", "warm", "D89A5B"),
    "aurora": ("night", "tilt_up", "soft", "snow", "cold", "A45CFF"),
    "clouds": ("sunset", "flyover", "sunrise", "none", "warm", "FFB070"),
    "underwater": ("day", "drift", "god_rays", "bubbles", "cold", "2BB3C9"),
    "tech": ("night", "dolly_in", "soft", "dust", "cold", "38D6FF"),
    "warp": ("night", "push_in", "soft", "none", "cold", "9FC8FF"),
    "cafe": ("night", "dolly_in", "soft", "dust", "warm", "FFB060"),
}
SUBJECT_HOME = {
    "earth": "space", "moon": "space", "planet": "space", "mars": "space", "gas_giant": "space", "sun": "space",
    "black_hole": "space", "galaxy": "space", "rocket": "mountains", "paper_plane": "clouds", "airplane": "clouds",
    "car": "city_night", "lighthouse": "ocean", "coffee_cup": "cafe", "phone": "studio", "product": "studio",
    "emblem": "abstract", "crystal": "studio", "orb": "abstract", "heart": "abstract", "globe": "tech",
    "network": "tech", "dna": "tech", "chart": "tech", "tree": "forest", "ball": "studio",
}
_HEX = re.compile(r"^#?([0-9A-Fa-f]{6})$")


def _hex(value):
    m = _HEX.match(str(value or "").strip())
    return m.group(1).upper() if m else None


def _num(value, lo, hi, default=None):
    try:
        v = float(value)
    except (TypeError, ValueError):
        return default
    if v != v:
        return default
    return max(lo, min(hi, v))


def _text(value, limit):
    s = re.sub(r"\s+", " ", str(value or "")).strip()
    return s[:limit].rstrip()


def normalize(scene):
    """Return a safe cinema scene and the list of repairs that were needed."""
    fixes = []
    subject = scene.get("subject")
    if subject not in SUBJECTS:
        if subject not in (None, "", "none"):
            fixes.append(f"subject {subject!r} -> none")
        subject = None
    st = scene.get("set")
    if st not in SETS:
        st = SUBJECT_HOME.get(subject, "abstract")
        fixes.append(f"set -> {st}")
    time, cam, light, particles, grade, acc = SET_DEFAULTS[st]
    out = {
        "kind": "cinema",
        "caption": _text(scene.get("caption"), 100) or _text((scene.get("text") or {}).get("title"), 100) or "Malik Motion",
        "set": st,
        "subject": subject,
        "time": scene.get("time") if scene.get("time") in TIMES else time,
        "camera": scene.get("camera") if scene.get("camera") in CAMERAS else cam,
        "light": scene.get("light") if scene.get("light") in LIGHTS else light,
        "particles": scene.get("particles") if scene.get("particles") in PARTICLES else particles,
        "grade": scene.get("grade") if scene.get("grade") in GRADES else grade,
        "transition": scene.get("transition") if scene.get("transition") in TRANSITIONS else "fade",
        "weight": _num(scene.get("weight"), 1, 8, 1),
        "variant": int(_num(scene.get("variant"), 0, 99, 0)),
    }
    for key, allowed in (("time", TIMES), ("camera", CAMERAS), ("light", LIGHTS), ("particles", PARTICLES)):
        if scene.get(key) not in (None, "") and scene.get(key) not in allowed:
            fixes.append(f"{key} {scene.get(key)!r} -> {out[key]}")
    palette = [p for p in (_hex(v) for v in (scene.get("palette") or [])[:4]) if p]
    out["palette"] = palette
    out["accent"] = _hex(scene.get("accent")) or (palette[2] if len(palette) > 2 else None) or acc
    horizon = _num(scene.get("horizon"), .45, .85)
    if horizon is not None:
        out["horizon"] = horizon
    for key in ("lightX", "lightY"):
        v = _num(scene.get(key), .05, .95)
        if v is not None:
            out[key] = v
    if subject:
        out["action"] = scene.get("action") if scene.get("action") in ACTIONS else SUBJECTS[subject].action
        for key, lo, hi in (("x", .08, .92), ("y", .12, .88), ("size", .08, 1.4)):
            v = _num(scene.get(key), lo, hi)
            if v is not None:
                out[key] = v
        col = _hex(scene.get("color"))
        if col:
            out["color"] = col
        label = _text(scene.get("label"), 14)
        if label:
            out["label"] = label
    text = scene.get("text") if isinstance(scene.get("text"), dict) else {}
    title, subtitle = _text(text.get("title"), 60), _text(text.get("subtitle"), 90)
    if title or subtitle:
        out["text"] = {
            "title": title, "subtitle": subtitle,
            "style": text.get("style") if text.get("style") in TEXT_STYLES else "cinematic",
            "position": text.get("position") if text.get("position") in POSITIONS else None,
        }
    return out, fixes


ALT_CAMERAS = {"dolly_in": "orbit", "orbit": "crane_up", "crane_up": "push_in", "push_in": "pan_left",
               "pan_left": "dolly_out", "dolly_out": "pan_right", "pan_right": "drift", "drift": "dolly_in",
               "flyover": "crane_up", "crane_down": "orbit", "reveal": "orbit", "tilt_up": "dolly_in"}


def heal(scene, reason):
    """Self-repair a shot that failed visual QA. Returns a description of the change."""
    if reason == "repeat":
        scene["camera"] = ALT_CAMERAS.get(scene["camera"], "orbit")
        scene["variant"] = scene.get("variant", 0) + 1
        scene["time"] = {"night": "dusk", "dusk": "sunset", "sunset": "dawn", "dawn": "day", "day": "night"}[scene["time"]]
        if scene.get("subject"):
            scene["size"] = min(1.3, (scene.get("size") or SUBJECTS[scene["subject"]].size) * 1.35)
        return "changed camera, light and framing"
    if reason == "static":
        scene["camera"] = "push_in" if scene["camera"] != "push_in" else "orbit"
        if scene["particles"] == "none":
            scene["particles"] = "dust"
        return "added camera motion"
    scene["time"] = "day" if scene["time"] in ("night", "dusk") else scene["time"]
    scene["light"] = "backlight"
    scene["palette"] = []
    return "brightened the shot"


class CinemaScene:
    def __init__(self, spec, index, total):
        self.spec = spec
        self.index = index
        self.last = index == total - 1
        self.scale = None

    def release(self):
        self.scale = None
        self.set = self.subject = self.light = self.particles = self.text = None

    def ensure(self, scale):
        if self.scale == scale:
            return
        sp = self.spec
        _, seed = rng_for(sp["set"], sp.get("subject"), self.index, sp.get("variant", 0), sp.get("caption"))
        seed %= 1_000_000
        self.seed = seed
        self.set = SETS[sp["set"]](sp, scale, seed)
        self.subject = None
        if sp.get("subject"):
            sub_spec = {k: sp.get(k) for k in ("x", "y", "size", "action", "color", "label", "subject", "lightX")}
            self.subject = SUBJECTS[sp["subject"]](sub_spec, sp, scale, seed + 1, self.set.hy)
        source = getattr(self.set, "sunpos", None) or (W * sp.get("lightX", .72), H * sp.get("lightY", .2))
        self.light = Light(sp["light"], sp, scale, seed + 2, source)
        self.particles = Particles(sp["particles"], sp, scale, seed + 3)
        self.text = Typography(sp.get("text") or {}, sp, scale)
        self.scale = scale

    def draw(self, canvas, t, u, text_on, device_w, device_h):
        sp = self.spec
        self.ensure(device_w / W)
        cam = camera(sp["camera"], u, t, self.seed)
        st = self.set
        st.sky(canvas, cam, t, u)
        sub = self.subject
        placed = None
        behind = False
        if sub:
            x, y, k, a, turn = sub.motion(t, u)
            depth = sub.depth(st.subject_depth)
            behind = sub.celestial and sp["set"] in GROUND_SETS
            sx, sy, z = project(cam, depth, x, y)
            placed = (sx, sy, z, k, a, turn)
            if behind:
                self.light.behind(canvas, cam, t, u, (sx, sy, sub.px * z * k))
                sub.draw(canvas, sx, sy, z, k, a, t, u, turn)
        st.ground(canvas, cam, t, u)
        if sub and not behind:
            sx, sy, z, k, a, turn = placed
            if sp["set"] == "studio":
                _, floor_y, _ = project(cam, st.subject_depth, W / 2, st.hy)
                canvas.save()
                canvas.translate(0, 2 * floor_y)
                canvas.scale(1, -1)
                sub.draw(canvas, sx, sy + (floor_y - sy) * 0, z, k, a * .16, t, u, turn)
                canvas.restore()
            sub.shadow(canvas, sx, sy, z, k, a)
            self.light.behind(canvas, cam, t, u, (sx, sy, sub.px * z * k))
            sub.draw(canvas, sx, sy, z, k, a, t, u, turn)
        st.front(canvas, cam, t, u)
        self.particles.draw(canvas, cam, t, u)
        self.light.front(canvas, cam, t, u)
        if text_on:
            self.text.draw(canvas, u, t, self.last)
        finish(canvas, sp["grade"], device_w, device_h)


def prepare(scenes):
    """Normalise every cinema scene in place and attach its renderer."""
    repairs = []
    total = len(scenes)
    for i, scene in enumerate(scenes):
        if scene.get("kind") != "cinema":
            continue
        clean, fixes = normalize(scene)
        scene.clear()
        scene.update(clean)
        scene["_cinema"] = CinemaScene(scene, i, total)
        repairs += [f"shot {i + 1}: {fix}" for fix in fixes]
    return repairs


def focus(scenes, idx):
    """Keep at most the current shot and its neighbours baked (memory guard)."""
    for i, scene in enumerate(scenes):
        renderer = scene.get("_cinema")
        if renderer and abs(i - idx) > 1 and renderer.scale is not None:
            renderer.release()


def registry():
    return {"sets": sorted(SETS), "subjects": sorted(SUBJECTS), "cameras": list(CAMERAS), "lights": list(LIGHTS),
            "particles": list(PARTICLES), "textStyles": list(TEXT_STYLES), "times": list(TIMES),
            "actions": list(ACTIONS), "grades": sorted(GRADES), "transitions": list(TRANSITIONS)}


if __name__ == "__main__":
    print(json.dumps(registry()))
