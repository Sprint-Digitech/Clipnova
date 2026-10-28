import subprocess
import os
import json
import tempfile
import sys

FFMPEG_BIN = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "bin", "ffmpeg.exe"))
FFPROBE_BIN = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "bin", "ffprobe.exe"))

def run_cmd(cmd):
    result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if result.returncode != 0:
        print(f"Error running cmd: {' '.join(cmd)}")
        print(f"Stderr: {result.stderr}")
        raise RuntimeError(result.stderr)
    return result.stdout

def verify_ffmpeg_capabilities():
    print(f"[*] Testing FFmpeg binary: {FFMPEG_BIN}")
    print(f"[*] Testing FFprobe binary: {FFPROBE_BIN}")
    
    assert os.path.exists(FFMPEG_BIN), "ffmpeg.exe not found!"
    assert os.path.exists(FFPROBE_BIN), "ffprobe.exe not found!"
    
    # 1. Check filters
    filters_out = run_cmd([FFMPEG_BIN, "-filters"])
    assert "ass" in filters_out, "libass filter missing!"
    assert "subtitles" in filters_out, "subtitles filter missing!"
    assert "amix" in filters_out, "amix filter missing!"
    print("[+] Core filters verified: ass, subtitles, amix")
    
    # 2. Check codecs
    codecs_out = run_cmd([FFMPEG_BIN, "-codecs"])
    assert "libx264" in codecs_out, "libx264 encoder missing!"
    assert "aac" in codecs_out, "aac encoder missing!"
    print("[+] Core codecs verified: libx264, aac")
    
    # 3. Create a temporary synthetic 3-second test video
    with tempfile.TemporaryDirectory() as tmpdir:
        test_video = os.path.join(tmpdir, "test_input.mp4")
        test_ass = os.path.join(tmpdir, "test_subs.ass")
        test_music = os.path.join(tmpdir, "test_music.wav")
        test_output = os.path.join(tmpdir, "test_rendered.mp4")
        
        # Synthesize 3-second 1080x1920 (9:16 vertical) video with a 440Hz beep tone
        print("[*] Generating synthetic 9:16 test video...")
        run_cmd([
            FFMPEG_BIN, "-y",
            "-f", "lavfi", "-i", "color=c=0x0B0F17:s=1080x1920:d=3:r=30",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
            "-c:v", "libx264", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "128k",
            test_video
        ])
        
        # Synthesize a secondary background music sound (880Hz tone)
        run_cmd([
            FFMPEG_BIN, "-y",
            "-f", "lavfi", "-i", "sine=frequency=880:duration=3",
            "-c:a", "pcm_s16le",
            test_music
        ])
        
        # Create ASS subtitle file
        ass_content = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,72,&H00FFFFFF,&H0000FFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,6,2,2,40,40,250,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.50,0:00:02.50,Default,,0,0,0,,{\\k50}Clip{\\k50}Caption {\\k50}AI {\\k50}Editor
"""
        with open(test_ass, "w", encoding="utf-8") as f:
            f.write(ass_content)
            
        print("[*] Rendering video with burned ASS subtitles & amix audio mixing...")
        # Note on Windows: backslashes in filter filename must be escaped or forward slashes used
        escaped_ass_path = test_ass.replace("\\", "/").replace(":", "\\:")
        
        run_cmd([
            FFMPEG_BIN, "-y",
            "-i", test_video,
            "-i", test_music,
            "-filter_complex",
            f"[0:v]subtitles='{escaped_ass_path}'[vsub];[0:a][1:a]amix=inputs=2:duration=first:dropout_transition=2[aout]",
            "-map", "[vsub]",
            "-map", "[aout]",
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "22",
            "-c:a", "aac", "-b:a", "192k",
            test_output
        ])
        
        # Verify rendered output with ffprobe
        print("[*] Probing rendered output with ffprobe...")
        probe_json_str = run_cmd([
            FFPROBE_BIN, "-v", "quiet",
            "-print_format", "json",
            "-show_format", "-show_streams",
            test_output
        ])
        probe_data = json.loads(probe_json_str)
        
        v_streams = [s for s in probe_data.get("streams", []) if s.get("codec_type") == "video"]
        a_streams = [s for s in probe_data.get("streams", []) if s.get("codec_type") == "audio"]
        
        assert len(v_streams) > 0, "No video stream found in rendered output!"
        assert len(a_streams) > 0, "No audio stream found in rendered output!"
        
        v_stream = v_streams[0]
        a_stream = a_streams[0]
        
        assert v_stream["width"] == 1080 and v_stream["height"] == 1920, f"Unexpected dimensions: {v_stream['width']}x{v_stream['height']}"
        assert v_stream["codec_name"] == "h264", f"Unexpected video codec: {v_stream['codec_name']}"
        assert a_stream["codec_name"] == "aac", f"Unexpected audio codec: {a_stream['codec_name']}"
        
        duration = float(probe_data["format"]["duration"])
        assert 2.8 <= duration <= 3.2, f"Unexpected duration: {duration}"
        
        print(f"[SUCCESS] Rendered output verified: 1080x1920 H.264, AAC Audio, Duration: {duration:.2f}s")
        print("[SUCCESS] ASS Subtitles filter and audio mixing work perfectly!")

if __name__ == "__main__":
    try:
        verify_ffmpeg_capabilities()
        print("\n=== ALL FFMPEG & FFPROBE CHECKS PASSED ===")
        sys.exit(0)
    except Exception as e:
        print(f"\n[FAILURE] {e}")
        sys.exit(1)
