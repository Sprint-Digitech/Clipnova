import os
import subprocess

PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
FFMPEG = os.path.join(PROJECT_ROOT, "bin", "ffmpeg.exe")
FONTS_DIR = os.path.join(PROJECT_ROOT, "fonts").replace("\\", "/").replace(":", "\\:")

ass_content = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: TestStyle,Outfit,90,&H00FFFFFF&,&H0000F5D4&,&H00000000&,&H80000000,-1,0,0,0,100,100,0,0,1,8,2,2,40,40,200,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:01.00,TestStyle,,0,0,0,,{\\k50}TEST {\\k50}FONTS
"""

ass_path = os.path.join(PROJECT_ROOT, "test_font.ass")
with open(ass_path, "w", encoding="utf-8") as f:
    f.write(ass_content)

escaped_ass = ass_path.replace("\\", "/").replace(":", "\\:")
out_mp4 = os.path.join(PROJECT_ROOT, "test_font.mp4")

cmd = [
    FFMPEG, "-y",
    "-f", "lavfi", "-i", "color=c=black:s=1080x1920:d=1",
    "-vf", f"subtitles='{escaped_ass}':fontsdir='{FONTS_DIR}'",
    "-c:v", "libx264", "-pix_fmt", "yuv420p",
    out_mp4
]

print("Running command:", " ".join(cmd))
res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
print("Return code:", res.returncode)
if res.returncode == 0:
    print(f"SUCCESS! Created {out_mp4} ({os.path.getsize(out_mp4)} bytes)")
else:
    print("OUTPUT:\n", res.stdout[-1000:])

if os.path.exists(ass_path):
    os.remove(ass_path)
if os.path.exists(out_mp4):
    os.remove(out_mp4)
