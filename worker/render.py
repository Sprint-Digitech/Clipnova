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

def log(msg):
    print(f"[RENDER_WORKER] {msg}", flush=True)

def report_progress(percent: int, message: str = ""):
    print(f"PROGRESS:{percent}:{message}", flush=True)

def hex_to_ass_color(hex_color: str, alpha: str = "00") -> str:
    """Convert #RRGGBB hex color to ASS format: &HAABBGGRR&"""
    clean_hex = hex_color.lstrip("#")
    if len(clean_hex) == 6:
        r, g, b = clean_hex[0:2], clean_hex[2:4], clean_hex[4:6]
        return f"&H{alpha}{b}{g}{r}&"
    return "&H00FFFFFF&"

def format_ass_time(seconds: float) -> str:
    """Format seconds into H:MM:SS.cc for ASS dialogues."""
    hrs = int(seconds // 3600)
    mins = int((seconds % 3600) // 60)
    secs = int(seconds % 60)
    centis = int(round((seconds - int(seconds)) * 100))
    if centis >= 100:
        centis = 99
    return f"{hrs}:{mins:02d}:{secs:02d}.{centis:02d}"

def generate_ass_file(segments, style, output_ass_path, play_res_x=1080, play_res_y=1920):
    """Generate Advanced SubStation Alpha (.ass) with word-by-word karaoke highlighting."""
    font_name = style.get("fontFamily", "Arial")
    raw_font_size = style.get("fontSize", 72)
    overall_size = style.get("overallSize", 85)
    font_size = int(round((raw_font_size * overall_size) / 100))
    
    primary_col = hex_to_ass_color(style.get("textColor", "#F7F3E9"))
    highlight_col = hex_to_ass_color(style.get("highlightColor", "#00F5D4"))
    outline_col = hex_to_ass_color(style.get("outlineColor", "#000000"))
    outline_width = int(style.get("outlineWidth", 6))
    
    pos_y_percent = style.get("positionY", 75)
    margin_v = int(round((play_res_y * (100 - pos_y_percent)) / 100))
    if margin_v < 40:
        margin_v = 40

    ass_header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {play_res_x}
PlayResY: {play_res_y}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: CaptionStyle,{font_name},{font_size},{primary_col},{highlight_col},{outline_col},&H80000000,-1,0,0,0,100,100,0,0,1,{outline_width},2,2,40,40,{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    dialogues = []
    text_case = style.get("textCase", "auto")

    def format_text(w_str):
        if text_case == "uppercase":
            return w_str.upper()
        elif text_case == "lowercase":
            return w_str.lower()
        elif text_case == "title":
            return w_str.capitalize()
        return w_str

    for seg in segments:
        if not seg.get("enabled", True):
            continue
        words = seg.get("words", [])
        if not words:
            continue

        start_time_str = format_ass_time(seg["startTime"])
        end_time_str = format_ass_time(seg["endTime"])

        # Construct Karaoke string: {\k<centis>}Word {\k<centis>}Word
        karaoke_parts = []
        for w in words:
            if w.get("enabled", True) is False:
                continue
            dur_centis = max(1, int(round((w["end"] - w["start"]) * 100)))
            clean_word = format_text(w["word"])
            karaoke_parts.append(f"{{\\k{dur_centis}}}{clean_word}")

        full_karaoke_text = " ".join(karaoke_parts)
        dialogues.append(f"Dialogue: 0,{start_time_str},{end_time_str},CaptionStyle,,0,0,0,,{full_karaoke_text}")

    with open(output_ass_path, "w", encoding="utf-8") as f:
        f.write(ass_header + "\n".join(dialogues))

    log(f"Generated ASS subtitle file: {output_ass_path} ({len(dialogues)} dialogues)")

def render_final_video(video_path, captions_json_path, output_mp4_path, options):
    log(f"Starting render for {video_path} -> {output_mp4_path}")
    report_progress(5, "Preparing render assets")

    with open(captions_json_path, "r", encoding="utf-8") as f:
        captions_data = json.load(f)

    segments = captions_data.get("segments", [])
    style = captions_data.get("style", {})
    hook = captions_data.get("hook", {})
    audio_cfg = captions_data.get("audio", {})

    temp_ass = output_mp4_path + ".temp.ass"
    generate_ass_file(segments, style, temp_ass)

    # Windows safe path for FFmpeg subtitles filter
    escaped_ass = temp_ass.replace("\\", "/").replace(":", "\\:")

    # Build filter complex
    snappy_start = hook.get("snappyStart", False)
    ss_arg = ["-ss", "0.3"] if snappy_start else []

    # Probing video total duration to track progress
    probe_cmd = [FFPROBE_BIN, "-v", "quiet", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", video_path]
    probe_res = subprocess.run(probe_cmd, stdout=subprocess.PIPE, text=True)
    try:
        total_dur_sec = float(probe_res.stdout.strip())
    except:
        total_dur_sec = 10.0

    cmd = [
        FFMPEG_BIN, "-y",
        "-nostdin",
        *ss_arg,
        "-i", video_path,
    ]

    has_music = audio_cfg.get("musicUrl") and os.path.exists(audio_cfg["musicUrl"])
    if has_music:
        cmd.extend(["-i", audio_cfg["musicUrl"]])

    # Compose filter
    video_filter = f"subtitles='{escaped_ass}'"
    
    if has_music:
        vol = audio_cfg.get("musicVolume", 0.3)
        filter_complex = f"[0:v]{video_filter}[vout];[1:a]volume={vol}[bgm];[0:a][bgm]amix=inputs=2:duration=first:dropout_transition=2[aout]"
        cmd.extend([
            "-filter_complex", filter_complex,
            "-map", "[vout]",
            "-map", "[aout]",
        ])
    else:
        cmd.extend([
            "-vf", video_filter,
            "-c:a", "aac", "-b:a", "192k",
        ])

    cmd.extend([
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "20",
        "-pix_fmt", "yuv420p",
        "-progress", "pipe:1",
        output_mp4_path
    ])

    log(f"Running FFmpeg: {' '.join(cmd)}")
    report_progress(15, "Rendering video with baked captions")

    process = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)

    time_pattern = re.compile(r"out_time_ms=(\d+)")

    while True:
        line = process.stdout.readline()
        if not line and process.poll() is not None:
            break
        if line:
            match = time_pattern.search(line)
            if match:
                out_ms = int(match.group(1))
                out_sec = out_ms / 1_000_000.0
                pct = min(98, max(15, int((out_sec / total_dur_sec) * 100)))
                report_progress(pct, f"Rendering video ({pct}%)")

    rc = process.poll()
    if os.path.exists(temp_ass):
        try:
            os.remove(temp_ass)
        except:
            pass

    if rc != 0:
        log(f"FFmpeg exited with error code {rc}")
        raise RuntimeError(f"FFmpeg render failed with code {rc}")

    report_progress(100, "Render complete")
    log("Render successfully completed!")

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--video-path", required=True)
    parser.add_argument("--captions-json", required=True)
    parser.add_argument("--output-mp4", required=True)

    args = parser.parse_args()

    try:
        render_final_video(
            video_path=args.video_path,
            captions_json_path=args.captions_json,
            output_mp4_path=args.output_mp4,
            options={}
        )
        print("COMPLETED", flush=True)
        sys.exit(0)
    except Exception as e:
        log(f"Error during render: {e}")
        import traceback
        traceback.print_exc()
        sys.exit(1)

if __name__ == "__main__":
    main()
