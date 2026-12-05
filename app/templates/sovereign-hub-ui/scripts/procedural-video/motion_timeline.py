"""Small Skia compositor for frame transitions and stable, safe-area titles."""
from bisect import bisect_right

import skia

from motion_draw import FONT, paint


def draw_in_caption(canvas, text, width, height):
    """Measured wrapping, not character counts. Never shrink a title to dust."""
    words = text.split()
    if not words:
        return
    max_width = width * .77
    font = skia.Font(FONT, 36)
    # Use a lower size only for long titles; reserve room for real descenders.
    if font.measureText(" ".join(words)) > max_width * 2:
        font.setSize(30)
    lines, current = [], ""
    for word in words:
        proposed = f"{current} {word}" if current else word
        if font.measureText(proposed) <= max_width:
            current = proposed
            continue
        if current:
            lines.append(current)
        current = ""
        # Split one very wide token by glyph width instead of shrinking the
        # entire title or pushing text outside the frame.
        for char in word:
            if current and font.measureText(current + char) > max_width:
                lines.append(current)
                current = ""
            current += char
        if len(lines) >= 3:
            break
    if current:
        lines.append(current)
    if len(lines) > 3:
        lines = lines[:3]
        while lines[-1] and font.measureText(lines[-1] + "…") > max_width:
            lines[-1] = lines[-1][:-1]
        lines[-1] = lines[-1].rstrip() + "…"
    pitch = font.getSize() * 1.22
    last_baseline = height * .846
    first_baseline = last_baseline - pitch * (len(lines) - 1)
    panel_width = max(font.measureText(row) for row in lines) + 48
    bounds = skia.Rect.MakeXYWH((width - panel_width) / 2, first_baseline - font.getSize(),
                                panel_width, last_baseline - first_baseline + font.getSize() + 19)
    canvas.drawRoundRect(bounds, 16, 16, paint("090D17", 223))
    for i, row in enumerate(lines):
        canvas.drawString(row, (width - font.measureText(row)) / 2, first_baseline + i * pitch,
                          font, paint("FFFFFF"))


def draw_short_headline(canvas, title, width, height):
    """Top hook with a warm accent, independent of the animated camera."""
    words = title.upper().split()
    if not words:
        return
    font = skia.Font(FONT, 56)
    span = width * .77
    # Choose a balanced split by pixel width, not by count of characters.
    if len(words) > 1:
        pairs = [(" ".join(words[:i]), " ".join(words[i:])) for i in range(1, len(words))]
        lines = min(pairs, key=lambda pair: (max(map(font.measureText, pair)), abs(font.measureText(pair[0]) - font.measureText(pair[1]))))
    else:
        lines = (words[0],)
    size = min(56, max(34, 56 * span / max(font.measureText(row) for row in lines)))
    font.setSize(size)
    y = height * .136
    gap = size * 1.07
    for index, row in enumerate(lines):
        if font.measureText(row) > span:
            row = row.rstrip()
            while row and font.measureText(row + "…") > span:
                row = row[:-1]
            row = row.rstrip() + "…"
        x = (width - font.measureText(row)) / 2
        outline = paint("080A12", 230, 9)
        outline.setStrokeJoin(skia.Paint.kRound_Join)
        canvas.drawString(row, x, y + index * gap, font, outline)
        canvas.drawString(row, x, y + index * gap, font, paint("FFD465" if index == len(lines) - 1 else "FFFFFF"))


def _ease(value):
    value = max(0., min(1., value))
    return value * value * (3. - 2. * value)


def motion_path(keys, progress, interpolation="smooth"):
    segment = min(len(keys) - 2, max(0, bisect_right([key["at"] for key in keys], progress) - 1))
    first, last = keys[segment:segment + 2]
    phase = min(1., max(0., (progress - first["at"]) / (last["at"] - first["at"])))
    if interpolation == "smooth":
        phase = _ease(phase)
    if interpolation != "spline":
        return tuple(first[axis] + (last[axis] - first[axis]) * phase for axis in ("x", "y"))
    before, after = keys[max(0, segment - 1)], keys[min(len(keys) - 1, segment + 2)]
    coordinates = []
    for axis in ("x", "y"):
        a, b, c, d = before[axis], first[axis], last[axis], after[axis]
        point = .5 * (2*b + (-a+c)*phase + (2*a-5*b+4*c-d)*phase**2 + (-a+3*b-3*c+d)*phase**3)
        coordinates.append(min(1., max(0., point)))
    return tuple(coordinates)


def _blend(primary, incoming, style, value):
    canvas = primary.getCanvas()
    width, height = primary.width(), primary.height()
    snap = incoming.makeImageSnapshot()
    if style == "wipe":
        canvas.save()
        canvas.clipRect(skia.Rect.MakeWH(width * value, height))
        canvas.drawImage(snap, 0, 0)
        canvas.restore()
    else:
        opacity = skia.Paint(Alphaf=value)
        canvas.drawImage(snap, 0, 0, skia.SamplingOptions(), opacity)
        if style == "flash":
            # An accent, not a solid white strobe.
            canvas.drawRect(skia.Rect.MakeWH(width, height), paint("EDDCFF", 46 * 4 * value * (1 - value)))


def timeline_frames(surface, scenes, times, fps, frame_count, draw_scene, pixels):
    width, height = surface.width(), surface.height()
    spare = skia.Surface(width, height) if len(scenes) > 1 else None
    windows = [
        min(.22, (times[i] - times[i - 1]) * .22, (times[i + 1] - times[i]) * .22)
        for i in range(1, len(scenes))
    ]

    def draw(target, idx, time, decorative=True):
        start, stop = times[idx:idx + 2]
        sample = min(stop, max(start, time))
        draw_scene(target, scenes[idx], idx, sample, (sample - start) / (stop - start), art_only=not decorative)

    for n in range(frame_count):
        time = n / fps
        idx = min(len(scenes) - 1, bisect_right(times, time) - 1)
        boundary_idx = None
        if idx and time - times[idx] < windows[idx - 1]:
            boundary_idx = idx
        elif idx + 1 < len(scenes) and times[idx + 1] - time < windows[idx]:
            boundary_idx = idx + 1
        if boundary_idx is None or scenes[boundary_idx - 1].get("transition") == "cut":
            draw(surface, idx, time)
        else:
            midpoint = times[boundary_idx]
            half = windows[boundary_idx - 1]
            value = _ease((time - midpoint + half) / (2. * half))
            # Only the dominant shot owns the text. No title-over-title ghosting.
            draw(surface, boundary_idx - 1, time, value <= .5)
            draw(spare, boundary_idx, time, value > .5)
            _blend(surface, spare, scenes[boundary_idx - 1].get("transition", "fade"), value)
        yield pixels(surface)
