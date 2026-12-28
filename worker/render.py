import os
import sys
import json
import argparse
import subprocess
import re

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
FFMPEG_BIN = os.path.join(PROJECT_ROOT, "bin", "ffmpeg.exe")
FFPROBE_BIN = os.path.join(PROJECT_ROOT, "bin", "ffprobe.exe")

FONTS_DIR = os.path.abspath(os.path.join(PROJECT_ROOT, "fonts"))
PUBLIC_AUDIO_DIR = os.path.abspath(os.path.join(PROJECT_ROOT, "public", "audio"))
SHUTTER_SFX = os.path.join(PUBLIC_AUDIO_DIR, "shutter.wav")

# ---------------------------------------------------------------------------
# Layout constants shared with the editor preview (lib/captionLayout.ts).
# Keep both files in sync so the export matches the preview.
# ---------------------------------------------------------------------------
REFERENCE_SHORT_SIDE = 1080  # style sizes are authored for a 1080px short side
CAPTION_MARGIN_PCT = 4       # left/right wrap margin, % of frame width
SHADOW_OFFSET = 3            # style px, hard drop shadow below the text
SHADOW_ALPHA = 0.6
BOX_PADDING = 12             # style px around text when the background box is on
HOOK_DURATION = 2.0
HOOK_FONT = "Outfit"
HOOK_FONT_SIZE = 80
HOOK_PADDING = 28
HOOK_COLORS = {
    # style: (box colour, text colour)
    "knockout": ("#FACC15", "#0F172A"),
    "prompt": ("#FACC15", "#0F172A"),
    "flicker": ("#FACC15", "#0F172A"),
    "press": ("#F43F5E", "#FFFFFF"),
}
HOOK_PROMPT_CHAR_SEC = 0.05
HOOK_FLICKER_STEPS_MS = [80, 160, 240, 320]  # visibility toggles (starts visible)
SNAPPY_START_OFFSET = 0.3

# libass sizes text so that (winAscent + winDescent) == font size, while CSS sizes
# the em box. ratio = (winAscent + winDescent) / unitsPerEm, read from fonts/*.ttf.
# bold=True means the bundled file is the 700 weight (preview renders weight 700).
FONT_METRICS = {
    "Anton": {"ratio": 1.7334, "bold": False},
    "Bebas Neue": {"ratio": 1.3000, "bold": False},
    "Inter": {"ratio": 1.4302, "bold": True},
    "Montserrat": {"ratio": 1.5620, "bold": True},
    "Outfit": {"ratio": 1.2600, "bold": True},
    "Permanent Marker": {"ratio": 1.4268, "bold": False},
    "Poppins": {"ratio": 1.7620, "bold": True},
    "Kanit": {"ratio": 1.5800, "bold": True},
    "Hind": {"ratio": 1.6010, "bold": True},
    "Archivo Black": {"ratio": 1.3470, "bold": False},
    "Bangers": {"ratio": 1.7570, "bold": False},
    "Luckiest Guy": {"ratio": 1.2256, "bold": False},
    "Bungee": {"ratio": 2.5740, "bold": False},
    "Righteous": {"ratio": 1.2417, "bold": False},
    "Black Ops One": {"ratio": 1.4263, "bold": False},
    "Titan One": {"ratio": 1.1450, "bold": False},
    "Alfa Slab One": {"ratio": 1.5650, "bold": False},
    "Pacifico": {"ratio": 1.9350, "bold": False},
    "Lobster": {"ratio": 1.4900, "bold": False},
    "Press Start 2P": {"ratio": 1.3740, "bold": False},
}
DEFAULT_FONT = "Outfit"

DEFAULT_STYLE = {
    "fontFamily": "Outfit",
    "overallSize": 85,
    "fontSize": 72,
    "textColor": "#F3EEE8",
    "highlightColor": "#FF6845",
    "outlineColor": "#000000",
    "outlineWidth": 6,
    "bgBoxColor": "#000000",
    "bgBoxOpacity": 0,
    "letterSpacing": 0,
    "textCase": "auto",
    "positionX": 50,
    "positionY": 75,
}


def log(msg):
    print(f"[RENDER_WORKER] {msg}", flush=True)


def report_progress(percent: int, message: str = ""):
    print(f"PROGRESS:{percent}:{message}", flush=True)


def num(value, default):
    try:
        if value is None:
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


def ass_color(hex_color: str, default: str = "#FFFFFF") -> str:
    """Convert #RRGGBB to the ASS &HBBGGRR& colour form (alpha is set separately)."""
    clean = str(hex_color or default).lstrip("#")
    if len(clean) == 3:
        clean = "".join(c * 2 for c in clean)
    if not re.fullmatch(r"[0-9a-fA-F]{6}", clean):
        clean = default.lstrip("#")
    r, g, b = clean[0:2], clean[2:4], clean[4:6]
    return f"&H{b}{g}{r}&".upper()


def ass_alpha(opacity: float) -> str:
    """Opacity 0..1 -> ASS alpha (&H00& opaque, &HFF& transparent)."""
    opacity = max(0.0, min(1.0, opacity))
    return f"&H{int(round((1 - opacity) * 255)):02X}&"


def cs(seconds: float) -> int:
    return int(round(max(0.0, seconds) * 100))


def format_ass_time(centis: int) -> str:
    """Format centiseconds as H:MM:SS.cc."""
    centis = max(0, int(centis))
    hrs, rem = divmod(centis, 360000)
    mins, rem = divmod(rem, 6000)
    secs, cc = divmod(rem, 100)
    return f"{hrs}:{mins:02d}:{secs:02d}.{cc:02d}"


def escape_ass_text(text: str) -> str:
    """Neutralise characters that ASS treats as override syntax."""
    return (
        str(text)
        .replace("\\", "⧵")
        .replace("{", "(")
        .replace("}", ")")
        .replace("\r", "")
        .replace("\n", " ")
    )


def apply_case(word: str, text_case: str, is_first: bool) -> str:
    if text_case == "uppercase":
        return word.upper()
    if text_case == "lowercase":
        return word.lower()
    if text_case == "title":
        return word[:1].upper() + word[1:].lower()
    if text_case == "sentence":
        return word[:1].upper() + word[1:].lower() if is_first else word.lower()
    return word


def font_info(family: str):
    return FONT_METRICS.get(family) or FONT_METRICS[DEFAULT_FONT]


def resolve_font(family: str) -> str:
    return family if family in FONT_METRICS else DEFAULT_FONT


def active_word_at(words, t):
    """Same rule as the editor store: first enabled word with start <= t <= end."""
    for w in words:
        if num(w.get("start"), 0) <= t <= num(w.get("end"), 0):
            return w
    return None


def build_caption_events(segments, base_style, frame_w, frame_h, timing):
    """
    One Dialogue per (segment, active word) interval so exactly one word is
    highlighted at a time, matching the preview. A second layer underneath draws
    the optional background box.
    """
    unit = min(frame_w, frame_h) / REFERENCE_SHORT_SIDE
    events = []

    for seg in segments:
        if seg.get("enabled", True) is False:
            continue
        words = [w for w in (seg.get("words") or []) if w.get("enabled", True) is not False and str(w.get("word", "")).strip()]
        if not words:
            continue

        style = dict(DEFAULT_STYLE)
        style.update({k: v for k, v in (base_style or {}).items() if v is not None})
        style.update({k: v for k, v in (seg.get("styleOverrides") or {}).items() if v is not None})

        font = resolve_font(style.get("fontFamily"))
        metrics = font_info(font)
        font_px = num(style.get("fontSize"), 72) * num(style.get("overallSize"), 85) / 100 * unit
        ass_fs = font_px * metrics["ratio"]
        # CSS -webkit-text-stroke is centred on the glyph edge and painted under the
        # fill, so only half of it is visible; \bord is drawn fully outside.
        bord = max(0.0, num(style.get("outlineWidth"), 6) * unit / 2)
        spacing = num(style.get("letterSpacing"), 0) * unit
        pos_x = frame_w * num(style.get("positionX"), 50) / 100
        pos_y = frame_h * num(style.get("positionY"), 75) / 100
        text_case = style.get("textCase", "auto")

        text_col = ass_color(style.get("textColor"), DEFAULT_STYLE["textColor"])
        hi_col = ass_color(style.get("highlightColor"), DEFAULT_STYLE["highlightColor"])
        out_col = ass_color(style.get("outlineColor"), DEFAULT_STYLE["outlineColor"])

        header = (
            f"{{\\an5\\pos({pos_x:.0f},{pos_y:.0f})\\fn{font}\\fs{ass_fs:.1f}"
            f"\\b{1 if metrics['bold'] else 0}\\fsp{spacing:.1f}"
            f"\\bord{bord:.1f}\\xshad0\\yshad{SHADOW_OFFSET * unit:.1f}"
            f"\\1c{text_col}\\3c{out_col}\\4c&H000000&\\4a{ass_alpha(SHADOW_ALPHA)}}}"
        )

        display = [escape_ass_text(apply_case(str(w["word"]).strip(), text_case, i == 0)) for i, w in enumerate(words)]

        seg_start = num(seg.get("startTime"), num(words[0].get("start"), 0))
        seg_end = num(seg.get("endTime"), num(words[-1].get("end"), seg_start))
        if seg_end <= seg_start:
            continue

        # Interval boundaries inside the segment
        points = {seg_start, seg_end}
        for w in words:
            for key in ("start", "end"):
                t = num(w.get(key), seg_start)
                if seg_start < t < seg_end:
                    points.add(t)
        points = sorted(points)

        intervals = []  # (start, end, active index or None)
        for a, b in zip(points, points[1:]):
            if b - a <= 0:
                continue
            active = active_word_at(words, (a + b) / 2)
            idx = words.index(active) if active is not None else None
            if intervals and intervals[-1][2] == idx and abs(intervals[-1][1] - a) < 1e-9:
                intervals[-1] = (intervals[-1][0], b, idx)
            else:
                intervals.append((a, b, idx))

        box_opacity = num(style.get("bgBoxOpacity"), 0) / 100
        for a, b, idx in intervals:
            # Source timeline -> export timeline (trim, snappy start, speed)
            start_cs = cs(timing.to_out(a))
            end_cs = min(cs(timing.to_out(b)), cs(timing.out_duration))
            if end_cs <= start_cs:
                continue
            parts = []
            for i, txt in enumerate(display):
                if i == idx:
                    parts.append(f"{{\\1c{hi_col}}}{txt}{{\\1c{text_col}}}")
                else:
                    parts.append(txt)
            line = join_words(parts, words)
            events.append((1, start_cs, end_cs, "Caption", header + line))

            if box_opacity > 0:
                box_header = (
                    f"{{\\an5\\pos({pos_x:.0f},{pos_y:.0f})\\fn{font}\\fs{ass_fs:.1f}"
                    f"\\b{1 if metrics['bold'] else 0}\\fsp{spacing:.1f}"
                    f"\\bord{BOX_PADDING * unit:.1f}\\shad0\\1a&HFF&"
                    f"\\3c{ass_color(style.get('bgBoxColor'), '#000000')}\\3a{ass_alpha(box_opacity)}}}"
                )
                events.append((0, start_cs, end_cs, "CaptionBox", box_header + join_words(display, words)))

    return events


def join_words(parts, words):
    """Words joined by spaces, with a new line (\\N) after a word marked lineBreak (as in the preview)."""
    out = []
    for i, txt in enumerate(parts):
        out.append(txt)
        if i < len(parts) - 1:
            out.append("\\N" if words[i].get("lineBreak") else " ")
    return "".join(out)


def build_hook_event(hook, frame_w, frame_h):
    if not hook or not hook.get("enabled", False) or not str(hook.get("text", "")).strip():
        return None

    unit = min(frame_w, frame_h) / REFERENCE_SHORT_SIDE
    hook_style = hook.get("style", "knockout")
    if hook_style not in HOOK_COLORS:
        hook_style = "knockout"
    box_hex, text_hex = HOOK_COLORS[hook_style]
    metrics = font_info(HOOK_FONT)
    text = escape_ass_text(str(hook.get("text", "")).strip())

    tags = (
        f"\\an5\\pos({frame_w / 2:.0f},{frame_h / 2:.0f})\\fn{HOOK_FONT}"
        f"\\fs{HOOK_FONT_SIZE * unit * metrics['ratio']:.1f}\\b{1 if metrics['bold'] else 0}"
        f"\\bord{HOOK_PADDING * unit:.1f}\\shad0"
        f"\\1c{ass_color(text_hex)}\\3c{ass_color(box_hex)}"
    )

    if hook_style == "knockout":
        tags += "\\fscx60\\fscy60\\t(0,180,\\fscx100\\fscy100)"
        body = text
    elif hook_style == "press":
        tags += "\\fscx120\\fscy120\\t(0,150,\\fscx100\\fscy100)"
        body = text
    elif hook_style == "flicker":
        tags += "\\alpha&H00&"
        visible = True
        for ms in HOOK_FLICKER_STEPS_MS:
            visible = not visible
            tags += f"\\t({ms},{ms + 1},\\alpha{'&H00&' if visible else '&HFF&'})"
        body = text
    else:  # prompt: characters type in one by one on a fixed box
        tags += f"\\2c{ass_color(text_hex)}\\2a&HFF&"
        step = max(1, int(round(HOOK_PROMPT_CHAR_SEC * 100)))
        body = "".join(f"{{\\k{step}}}{ch}" for ch in text)

    return (2, 0, cs(HOOK_DURATION), "Hook", f"{{{tags}}}{body}")


def generate_ass_file(segments, style, hook, output_ass_path, frame_w, frame_h, timing):
    margin = int(round(frame_w * CAPTION_MARGIN_PCT / 100))
    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {frame_w}
PlayResY: {frame_h}
WrapStyle: 1
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,{DEFAULT_FONT},60,&H00FFFFFF,&H00FFFFFF,&H00000000,&H99000000,-1,0,0,0,100,100,0,0,1,3,2,5,{margin},{margin},0,1
Style: CaptionBox,{DEFAULT_FONT},60,&HFF000000,&HFF000000,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,3,10,0,5,{margin},{margin},0,1
Style: Hook,{HOOK_FONT},80,&H00FFFFFF,&H00FFFFFF,&H0015CCFA,&H00000000,-1,0,0,0,100,100,0,0,3,20,0,5,{margin},{margin},0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    events = build_caption_events(segments, style, frame_w, frame_h, timing)
    hook_event = build_hook_event(hook, frame_w, frame_h)
    if hook_event:
        events.append(hook_event)

    events.sort(key=lambda e: (e[1], e[0]))
    lines = [
        f"Dialogue: {layer},{format_ass_time(start)},{format_ass_time(end)},{style_name},,0,0,0,,{text}"
        for layer, start, end, style_name, text in events
    ]

    with open(output_ass_path, "w", encoding="utf-8") as f:
        f.write(header + "\n".join(lines) + "\n")

    log(f"Generated ASS subtitle file: {output_ass_path} ({len(lines)} dialogues)")


def probe_video(video_path):
    cmd = [
        FFPROBE_BIN, "-v", "quiet", "-print_format", "json",
        "-show_format", "-show_streams", video_path,
    ]
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8")
    if res.returncode != 0:
        raise RuntimeError(f"ffprobe failed: {res.stderr.strip()}")
    data = json.loads(res.stdout or "{}")
    streams = data.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    if not video:
        raise RuntimeError("No video stream found in source file")

    width, height = int(video.get("width", 1080)), int(video.get("height", 1920))
    rotation = 0
    for side in video.get("side_data_list", []) or []:
        if "rotation" in side:
            rotation = int(num(side["rotation"], 0))
    if not rotation and video.get("tags", {}).get("rotate"):
        rotation = int(num(video["tags"]["rotate"], 0))
    if abs(rotation) % 180 == 90:
        width, height = height, width  # ffmpeg auto-rotates while decoding

    duration = num(data.get("format", {}).get("duration"), 0) or num(video.get("duration"), 0)
    has_audio = any(s.get("codec_type") == "audio" for s in streams)
    return {"width": width, "height": height, "duration": duration, "has_audio": has_audio}


def output_size(width, height, resolution):
    """Scale so the short side equals the target (1080 or 720), keeping even dimensions."""
    target = 720 if resolution == "720p" else 1080
    if width <= height:
        out_w = target
        out_h = int(round(height * target / width / 2)) * 2
    else:
        out_h = target
        out_w = int(round(width * target / height / 2)) * 2
    return out_w, out_h


def resolve_music_path(raw_url):
    """Only allow bundled tracks from public/audio."""
    if not raw_url:
        return None
    candidate = os.path.abspath(os.path.join(PROJECT_ROOT, "public", str(raw_url).lstrip("/\\")))
    if not candidate.startswith(PUBLIC_AUDIO_DIR + os.sep) or not os.path.isfile(candidate):
        log(f"Ignoring music track outside public/audio or missing: {raw_url}")
        return None
    return candidate


def ffmpeg_filter_path(path):
    return path.replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


# ---------------------------------------------------------------------------
# Video edits (lib/videoEdit.ts holds the same geometry/timing for the preview)
# ---------------------------------------------------------------------------
MIN_SPEED, MAX_SPEED = 0.25, 4.0
MIN_CLIP_DURATION = 0.5
DEFAULT_LOGO = {"x": 0.68, "y": 0.04, "w": 0.28, "h": 0.08}


def clampf(v, lo, hi):
    return max(lo, min(hi, v))


def norm_rect(raw, default=None, min_size=0.02):
    if not isinstance(raw, dict):
        return default
    w = clampf(num(raw.get("w"), 1), min_size, 1)
    h = clampf(num(raw.get("h"), 1), min_size, 1)
    return {
        "x": clampf(num(raw.get("x"), 0), 0, 1 - w),
        "y": clampf(num(raw.get("y"), 0), 0, 1 - h),
        "w": w,
        "h": h,
    }


def normalize_video_edit(raw):
    """Same rules as normalizeVideoEdit() in lib/videoEdit.ts."""
    v = raw if isinstance(raw, dict) else {}
    rotation = v.get("rotation") if v.get("rotation") in (0, 90, 180, 270) else 0
    crop = norm_rect(v.get("crop"))
    if crop and crop["x"] <= 1e-4 and crop["y"] <= 1e-4 and crop["w"] >= 0.9999 and crop["h"] >= 0.9999:
        crop = None
    rc = v.get("removeColor") if isinstance(v.get("removeColor"), dict) else {}
    color = str(rc.get("color") or "#00FF00")
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
        color = "#00FF00"
    logo_raw = v.get("logo") if isinstance(v.get("logo"), dict) else {}
    logo = dict(DEFAULT_LOGO)
    logo.update({k: logo_raw[k] for k in ("x", "y", "w", "h") if k in logo_raw})
    logo = norm_rect(logo, DEFAULT_LOGO, 0.01)
    logo["enabled"] = bool(logo_raw.get("enabled"))
    trim_start = max(0.0, num(v.get("trimStart"), 0))
    trim_end = v.get("trimEnd")
    trim_end = None if trim_end is None else (max(0.0, num(trim_end, 0)) or None)
    if trim_end is not None and trim_end <= trim_start:
        trim_end = None
    return {
        "fit": "fill" if v.get("fit") == "fill" else "fit",
        "rotation": rotation,
        "flipH": bool(v.get("flipH")),
        "flipV": bool(v.get("flipV")),
        "crop": crop,
        "trimStart": trim_start,
        "trimEnd": trim_end,
        "speed": clampf(num(v.get("speed"), 1), MIN_SPEED, MAX_SPEED),
        "opacity": clampf(num(v.get("opacity"), 100), 0, 100),
        "removeColor": {
            "enabled": bool(rc.get("enabled")),
            "color": color,
            "similarity": clampf(num(rc.get("similarity"), 30), 1, 100),
            "smoothness": clampf(num(rc.get("smoothness"), 10), 0, 100),
        },
        "logo": logo,
        "volume": clampf(num(v.get("volume"), 1), 0, 2),
        "fadeIn": clampf(num(v.get("fadeIn"), 0), 0, 10),
        "fadeOut": clampf(num(v.get("fadeOut"), 0), 0, 10),
    }


class ClipTiming:
    """Same as clipTiming() in lib/videoEdit.ts."""

    def __init__(self, edit, duration, snappy_start):
        total = max(0.0, duration or 0.0)
        trim_end = total if edit["trimEnd"] is None else min(edit["trimEnd"], total or edit["trimEnd"])
        trim_start = min(edit["trimStart"], max(0.0, trim_end - MIN_CLIP_DURATION))
        if trim_end <= trim_start:
            trim_start, trim_end = 0.0, total
        offset = SNAPPY_START_OFFSET if snappy_start else 0.0
        self.trim_start = trim_start
        self.trim_end = trim_end
        self.effective_start = min(trim_start + offset, max(trim_start, trim_end - 0.1))
        self.speed = edit["speed"] or 1.0
        self.src_span = max(0.1, trim_end - self.effective_start)
        self.out_duration = self.src_span / self.speed

    def to_out(self, t):
        return (t - self.effective_start) / self.speed


def content_layout(edit, src_w, src_h, canvas_w, canvas_h):
    """Same as contentLayout() in lib/videoEdit.ts (source px -> canvas px)."""
    if edit["rotation"] in (90, 270):
        o_w, o_h = src_h, src_w
    else:
        o_w, o_h = src_w, src_h
    c = edit["crop"] or {"x": 0, "y": 0, "w": 1, "h": 1}
    crop = {"x": c["x"] * o_w, "y": c["y"] * o_h, "w": max(1.0, c["w"] * o_w), "h": max(1.0, c["h"] * o_h)}
    sx, sy = canvas_w / crop["w"], canvas_h / crop["h"]
    scale = max(sx, sy) if edit["fit"] == "fill" else min(sx, sy)
    w, h = crop["w"] * scale, crop["h"] * scale
    return {"o_w": o_w, "o_h": o_h, "crop": crop, "w": w, "h": h}


def even(v, minimum=2):
    return max(minimum, int(round(v / 2.0)) * 2)


def atempo_chain(speed):
    """atempo accepts 0.5..2.0 per instance; chain for larger changes."""
    parts = []
    s = speed
    while s > 2.0:
        parts.append("atempo=2.0")
        s /= 2.0
    while s < 0.5:
        parts.append("atempo=0.5")
        s /= 0.5
    if abs(s - 1.0) > 1e-4:
        parts.append(f"atempo={s:.5f}")
    return parts


def build_video_chain(edit, info, out_w, out_h, fps, timing, ass_path):
    """[0:v] -> [vout]: speed, rotate/flip, crop, fit/fill, colour key, opacity, logo, captions."""
    lay = content_layout(edit, info["width"], info["height"], out_w, out_h)
    filters = []

    fg = ["setpts=(PTS-STARTPTS)/{:.6f}".format(timing.speed), f"fps={fps}"]
    rot = edit["rotation"]
    if rot == 90:
        fg.append("transpose=clock")
    elif rot == 270:
        fg.append("transpose=cclock")
    elif rot == 180:
        fg += ["hflip", "vflip"]
    if edit["flipH"]:
        fg.append("hflip")
    if edit["flipV"]:
        fg.append("vflip")

    if edit["crop"]:
        c = lay["crop"]
        max_w = int(lay["o_w"]) // 2 * 2
        max_h = int(lay["o_h"]) // 2 * 2
        cw = min(even(c["w"]), max_w)
        ch = min(even(c["h"]), max_h)
        cx = int(clampf(round(c["x"]), 0, lay["o_w"] - cw))
        cy = int(clampf(round(c["y"]), 0, lay["o_h"] - ch))
        fg.append(f"crop={cw}:{ch}:{cx}:{cy}")

    dw, dh = even(lay["w"]), even(lay["h"])
    fg.append(f"scale={dw}:{dh}:flags=lanczos,setsar=1")

    rc = edit["removeColor"]
    opacity = edit["opacity"] / 100.0
    if rc["enabled"] or opacity < 0.999:
        fg.append("format=rgba")
        if rc["enabled"]:
            fg.append(
                "colorkey=color=0x{}:similarity={:.4f}:blend={:.4f}".format(
                    rc["color"].lstrip("#").upper(), rc["similarity"] / 100.0, rc["smoothness"] / 100.0
                )
            )
        if opacity < 0.999:
            fg.append(f"colorchannelmixer=aa={opacity:.4f}")
    filters.append("[0:v]" + ",".join(fg) + "[fg]")

    # Black canvas at export size; content centred on it (negative offsets crop for "fill")
    x = int(round((out_w - dw) / 2))
    y = int(round((out_h - dh) / 2))
    filters.append(f"color=c=black:s={out_w}x{out_h}:r={fps}:d={timing.out_duration + 1:.3f}[bg]")

    post = [f"overlay=x={x}:y={y}:shortest=1", "format=yuv420p"]
    logo = edit["logo"]
    if logo["enabled"]:
        lx = int(round(logo["x"] * out_w))
        ly = int(round(logo["y"] * out_h))
        lw = int(round(logo["w"] * out_w))
        lh = int(round(logo["h"] * out_h))
        # delogo needs the box strictly inside the frame
        lx = int(clampf(lx, 1, out_w - 6))
        ly = int(clampf(ly, 1, out_h - 6))
        lw = int(clampf(lw, 4, out_w - 1 - lx))
        lh = int(clampf(lh, 4, out_h - 1 - ly))
        post.append(f"delogo=x={lx}:y={ly}:w={lw}:h={lh}")
    post.append(f"subtitles='{ffmpeg_filter_path(ass_path)}':fontsdir='{ffmpeg_filter_path(FONTS_DIR)}'")
    filters.append("[bg][fg]" + ",".join(post) + "[vout]")
    return filters


def render_final_video(video_path, captions_json_path, output_mp4_path, resolution="1080p", fps=30):
    log(f"Starting render for {video_path} -> {output_mp4_path}")
    report_progress(5, "Preparing render assets")

    with open(captions_json_path, "r", encoding="utf-8") as f:
        captions_data = json.load(f)

    segments = captions_data.get("segments", [])
    style = captions_data.get("style", {}) or {}
    hook = captions_data.get("hook", {}) or {}
    audio_cfg = captions_data.get("audio", {}) or {}
    edit = normalize_video_edit(captions_data.get("video"))
    processed_audio = captions_data.get("processedAudio")
    if processed_audio and not os.path.isfile(processed_audio):
        raise RuntimeError("Processed audio (vocal remover / noise reduction) is missing; toggle it again and wait")
    voiceover_audio = captions_data.get("voiceoverAudio")
    if voiceover_audio and not os.path.isfile(voiceover_audio):
        log(f"Voice-over file missing, exporting without it: {voiceover_audio}")
        voiceover_audio = None

    info = probe_video(video_path)
    src_w, src_h = info["width"], info["height"]
    timing = ClipTiming(edit, info["duration"], bool(hook.get("snappyStart", False)))
    out_duration = timing.out_duration
    out_w, out_h = output_size(src_w, src_h, resolution)

    temp_ass = output_mp4_path + ".temp.ass"
    generate_ass_file(segments, style, hook, temp_ass, src_w, src_h, timing)

    try:
        cmd = [FFMPEG_BIN, "-y", "-nostdin"]
        seek = ["-ss", f"{timing.effective_start:.3f}", "-t", f"{timing.src_span:.3f}"]
        cmd += seek + ["-i", video_path]

        hook_visible = bool(hook.get("enabled", False)) and bool(str(hook.get("text", "")).strip())
        has_shutter = hook_visible and hook.get("shutterSound", False) and os.path.isfile(SHUTTER_SFX)
        music_path = resolve_music_path(audio_cfg.get("musicUrl"))

        input_idx = 1
        shutter_idx = music_idx = voice_idx = vo_idx = None
        if processed_audio:
            cmd += seek + ["-i", processed_audio]
            voice_idx = input_idx
            input_idx += 1
        if has_shutter:
            cmd += ["-i", SHUTTER_SFX]
            shutter_idx = input_idx
            input_idx += 1
        if music_path:
            cmd += ["-stream_loop", "-1", "-i", music_path]
            music_idx = input_idx
            input_idx += 1
        if voiceover_audio:
            cmd += ["-i", voiceover_audio]
            vo_idx = input_idx
            input_idx += 1

        filters = build_video_chain(edit, info, out_w, out_h, fps, timing, temp_ass)

        # Clip audio: original (or processed) track -> speed -> volume -> fades
        has_voice = bool(processed_audio) or info["has_audio"]
        has_vo = bool(voiceover_audio)
        ducking = bool(music_path) and (has_voice or has_vo) and audio_cfg.get("autoDucking", True)
        # With a voice-over, the music ducks under the voice-over instead of the clip audio
        duck_from_vo = ducking and has_vo
        mix_inputs = []
        if has_voice:
            src = f"[{voice_idx}:a]" if processed_audio else "[0:a]"
            chain = ["asetpts=PTS-STARTPTS"] + atempo_chain(timing.speed)
            if abs(edit["volume"] - 1.0) > 1e-4:
                chain.append(f"volume={edit['volume']:.3f}")
            if edit["fadeIn"] > 0:
                chain.append(f"afade=t=in:st=0:d={min(edit['fadeIn'], out_duration):.3f}")
            if edit["fadeOut"] > 0:
                fo = min(edit["fadeOut"], out_duration)
                chain.append(f"afade=t=out:st={max(0.0, out_duration - fo):.3f}:d={fo:.3f}")
            if ducking and not duck_from_vo:
                filters.append(f"{src}{','.join(chain)},asplit=2[voice][duckkey]")
            else:
                filters.append(f"{src}{','.join(chain)}[voice]")
            mix_inputs.append("[voice]")
        if has_vo:
            vo_vol = max(0.0, min(1.0, num(audio_cfg.get("voiceoverVolume"), 1.0)))
            vo_delay = int(max(0.0, num(audio_cfg.get("voiceoverStart"), 0.0)) * 1000)
            vo_chain = f"[{vo_idx}:a]aresample=48000,volume={vo_vol:.3f},adelay={vo_delay}:all=1"
            if duck_from_vo:
                # Padded so a voice-over shorter than the clip does not cut the music off
                filters.append(f"{vo_chain},asplit=2[vo][dkraw];[dkraw]apad[duckkey]")
            else:
                filters.append(f"{vo_chain}[vo]")
            mix_inputs.append("[vo]")
        if has_shutter:
            filters.append(f"[{shutter_idx}:a]volume=1.0[sfx]")
            mix_inputs.append("[sfx]")
        if music_path:
            vol = max(0.0, min(1.0, num(audio_cfg.get("musicVolume"), 0.35)))
            filters.append(
                f"[{music_idx}:a]atrim=0:{out_duration:.3f},asetpts=PTS-STARTPTS,volume={vol:.3f}[bgmraw]"
            )
            if ducking:
                # Lower the music whenever the clip audio is active
                filters.append(
                    "[bgmraw][duckkey]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[bgm]"
                )
            else:
                filters.append("[bgmraw]anull[bgm]")
            mix_inputs.append("[bgm]")

        if mix_inputs:
            filters.append(
                f"{''.join(mix_inputs)}amix=inputs={len(mix_inputs)}:duration=longest:normalize=0,"
                f"alimiter=limit=0.95,apad,atrim=0:{out_duration:.3f}[aout]"
            )

        cmd += ["-filter_complex", ";".join(filters), "-map", "[vout]"]
        if mix_inputs:
            cmd += ["-map", "[aout]", "-c:a", "aac", "-b:a", "192k"]
        else:
            cmd += ["-an"]

        cmd += [
            "-c:v", "libx264",
            "-preset", "veryfast",
            "-crf", "20",
            "-pix_fmt", "yuv420p",
            "-movflags", "+faststart",
            "-t", f"{out_duration:.3f}",
            "-progress", "pipe:1",
            output_mp4_path,
        ]

        log(f"Running FFmpeg: {' '.join(cmd)}")
        report_progress(15, "Rendering video with baked captions")

        process = subprocess.Popen(
            cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace"
        )
        time_pattern = re.compile(r"out_time_(?:us|ms)=(\d+)")
        tail = []
        last_pct = 15
        for line in process.stdout:
            tail = (tail + [line.rstrip()])[-25:]
            match = time_pattern.search(line)
            if match:
                out_sec = int(match.group(1)) / 1_000_000.0
                pct = min(98, max(15, int(15 + (out_sec / out_duration) * 83)))
                if pct > last_pct:
                    last_pct = pct
                    report_progress(pct, f"Rendering video ({pct}%)")
        rc = process.wait()

        if rc != 0:
            for line in tail:
                if not line.startswith(("frame=", "fps=", "stream_", "bitrate=", "total_size=", "out_time", "dup_frames", "drop_frames", "speed=", "progress=")):
                    print(line, file=sys.stderr)
            raise RuntimeError(f"FFmpeg render failed with code {rc}")
    finally:
        if os.path.exists(temp_ass):
            try:
                os.remove(temp_ass)
            except OSError:
                pass

    report_progress(100, "Render complete")
    log("Render successfully completed!")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--video-path", required=True)
    parser.add_argument("--captions-json", required=True)
    parser.add_argument("--output-mp4", required=True)
    parser.add_argument("--resolution", default="1080p", choices=["1080p", "720p"])
    parser.add_argument("--fps", type=int, default=30, choices=[30, 60])

    args = parser.parse_args()

    try:
        render_final_video(
            video_path=args.video_path,
            captions_json_path=args.captions_json,
            output_mp4_path=args.output_mp4,
            resolution=args.resolution,
            fps=args.fps,
        )
        print("COMPLETED", flush=True)
        sys.exit(0)
    except Exception as e:
        print(f"Render error: {e}", file=sys.stderr, flush=True)
        import traceback
        traceback.print_exc()
        sys.exit(1)


if __name__ == "__main__":
    main()
