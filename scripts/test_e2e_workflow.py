import requests
import subprocess
import os
import sys
import time
import json

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

BASE_URL = "http://localhost:3000"
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
FFMPEG_BIN = os.path.join(PROJECT_ROOT, "bin", "ffmpeg.exe")
FFPROBE_BIN = os.path.join(PROJECT_ROOT, "bin", "ffprobe.exe")
SPEECH_WAV = os.path.join(SCRIPT_DIR, "test_speech.wav")

def run_e2e_workflow():
    print("==========================================================")
    print("  CLIPCAPTION AI VIDEO EDITOR - FULL E2E WORKFLOW TEST   ")
    print("==========================================================")
    
    session = requests.Session()
    test_email = f"director_{int(time.time())}@clipcaption.local"
    test_password = "EditorPassword2026!"
    test_name = "Chief Creative"

    # 1. Register User
    print("\n[Step 1] Registering Creator Account...")
    res = session.post(f"{BASE_URL}/api/auth/register", json={
        "email": test_email,
        "password": test_password,
        "name": test_name,
    })
    assert res.status_code == 200, f"Registration failed: {res.text}"
    user = res.json()["user"]
    print(f"  ✓ User created: {user['id']} ({user['email']})")

    # 2. Synthesize Real 9:16 Spoken Video
    print("\n[Step 2] Synthesizing 9:16 Test Reel with Spoken Dialogue...")
    assert os.path.exists(SPEECH_WAV), f"Speech audio not found at {SPEECH_WAV}"
    reel_path = os.path.join(SCRIPT_DIR, "e2e_spoken_reel.mp4")

    # Combine 1080x1920 test card with test_speech.wav
    subprocess.run([
        FFMPEG_BIN, "-y",
        "-f", "lavfi", "-i", "color=c=0x0B0F17:s=1080x1920:r=30",
        "-i", SPEECH_WAV,
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-shortest",
        "-c:a", "aac", "-b:a", "192k",
        reel_path
    ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    assert os.path.exists(reel_path), "Failed to generate reel video"
    print(f"  ✓ Video synthesized: {reel_path}")

    # 3. Create Project
    print("\n[Step 3] Creating Project...")
    proj_res = session.post(f"{BASE_URL}/api/projects", json={
        "title": "Viral AI Hook Reel",
        "aspectRatio": "9:16"
    })
    assert proj_res.status_code == 201, f"Project creation failed: {proj_res.text}"
    project_id = proj_res.json()["project"]["id"]
    print(f"  ✓ Project created: {project_id}")

    # 4. Upload Video
    print("\n[Step 4] Uploading Video to Studio...")
    with open(reel_path, "rb") as f:
        upload_res = session.post(
            f"{BASE_URL}/api/projects/{project_id}/upload",
            files={"file": ("spoken_reel.mp4", f, "video/mp4")}
        )
    assert upload_res.status_code == 200, f"Upload failed: {upload_res.text}"
    up_data = upload_res.json()
    print(f"  ✓ Video uploaded. Duration: {up_data['metadata']['duration']:.2f}s, Thumbnail: {up_data['project']['thumbnailUrl']}")

    # 5. Trigger Local AI Speech Transcription
    print("\n[Step 5] Triggering Local faster-whisper Speech Recognition...")
    t_res = session.post(f"{BASE_URL}/api/projects/{project_id}/transcribe", json={
        "modelSize": "tiny",
        "wordsPerLine": 3
    })
    assert t_res.status_code == 200, f"Transcription dispatch failed: {t_res.text}"
    job_id = t_res.json()["jobId"]
    print(f"  ✓ Transcription job dispatched: {job_id}")

    # Poll Transcription Job
    print("  [..] Polling transcription worker progress...")
    max_wait = 60
    start_t = time.time()
    t_completed = False

    while time.time() - start_t < max_wait:
        job_res = session.get(f"{BASE_URL}/api/jobs/{job_id}")
        assert job_res.status_code == 200
        job_data = job_res.json()["job"]
        print(f"       Progress: {job_data['progress']}% | Status: {job_data['status']}")

        if job_data["status"] == "COMPLETED":
            t_completed = True
            break
        elif job_data["status"] == "FAILED":
            raise RuntimeError(f"Transcription failed: {job_data.get('error')}")
        time.sleep(1.5)

    assert t_completed, "Transcription job timed out!"
    print("  ✓ Local speech transcription completed!")

    # 6. Verify Extracted Captions
    print("\n[Step 6] Verifying Word-Level Caption Segments...")
    cap_res = session.get(f"{BASE_URL}/api/projects/{project_id}/captions")
    assert cap_res.status_code == 200
    segments = cap_res.json()["segments"]
    assert len(segments) > 0, "No caption segments found!"
    print(f"  ✓ Found {len(segments)} caption segments:")
    for s in segments:
        words_preview = " ".join([w["word"] for w in s["words"]])
        print(f"       [{s['startTime']:.2f}s - {s['endTime']:.2f}s]: \"{words_preview}\"")

    # 7. Edit Word & Style (Testing Split / Word Edit / Styling)
    print("\n[Step 7] Testing Caption Editing & Styling Updates...")
    # Modify first word of first segment
    segments[0]["words"][0]["word"] = "🔥 WELCOME"
    segments[0]["text"] = " ".join([w["word"] for w in segments[0]["words"]])

    update_caps_res = session.put(
        f"{BASE_URL}/api/projects/{project_id}/captions",
        json={"segments": segments}
    )
    assert update_caps_res.status_code == 200
    print("  ✓ Caption text updated successfully.")

    # Save editor state style
    save_style_res = session.patch(f"{BASE_URL}/api/projects/{project_id}", json={
        "editorState": {
            "style": {
                "preset": "outline_depth",
                "fontFamily": "Outfit",
                "fontSize": 72,
                "overallSize": 90,
                "textColor": "#FFFFFF",
                "highlightColor": "#00F5D4",
                "outlineColor": "#000000",
                "outlineWidth": 8,
                "textCase": "uppercase",
                "positionY": 75
            },
            "hook": {
                "enabled": True,
                "style": "knockout",
                "text": "VIRAL INTRO!",
                "snappyStart": False,
                "shutterSound": True
            }
        }
    })
    assert save_style_res.status_code == 200
    print("  ✓ Editor styling & hook configuration saved.")

    # 8. Trigger Video Rendering Worker (Phase 5)
    print("\n[Step 8] Triggering FFmpeg Video Render & Export Worker...")
    export_res = session.post(f"{BASE_URL}/api/projects/{project_id}/export", json={
        "resolution": "1080p",
        "fps": 30
    })
    assert export_res.status_code == 200, f"Export failed: {export_res.text}"
    render_job_id = export_res.json()["jobId"]
    print(f"  ✓ Render job dispatched: {render_job_id}")

    # Poll Render Job
    print("  [..] Polling FFmpeg video render progress...")
    start_t = time.time()
    render_completed = False
    output_mp4_url = None

    while time.time() - start_t < max_wait:
        job_res = session.get(f"{BASE_URL}/api/jobs/{render_job_id}")
        assert job_res.status_code == 200
        job_data = job_res.json()["job"]
        print(f"       Render Progress: {job_data['progress']}% | Status: {job_data['status']}")

        if job_data["status"] == "COMPLETED":
            render_completed = True
            output_mp4_url = job_data["outputPath"]
            break
        elif job_data["status"] == "FAILED":
            raise RuntimeError(f"Render failed: {job_data.get('error')}")
        time.sleep(1.5)

    assert render_completed, "Render job timed out!"
    assert output_mp4_url is not None, "Output MP4 URL missing!"
    print(f"  ✓ Render completed! Output URL: {output_mp4_url}")

    # 9. Verify Final Rendered MP4 File
    print("\n[Step 9] Probing Rendered Video File with ffprobe...")
    rendered_file_local = os.path.join(PROJECT_ROOT, "public", output_mp4_url.lstrip("/"))
    assert os.path.exists(rendered_file_local), f"Exported file not found at {rendered_file_local}"
    file_size_mb = os.path.getsize(rendered_file_local) / (1024 * 1024)
    print(f"  ✓ Rendered file exists on disk: {file_size_mb:.2f} MB")

    probe_out = subprocess.run([
        FFPROBE_BIN, "-v", "quiet",
        "-print_format", "json",
        "-show_format", "-show_streams",
        rendered_file_local
    ], stdout=subprocess.PIPE, text=True, check=True)
    probe_info = json.loads(probe_out.stdout)

    v_stream = next(s for s in probe_info["streams"] if s["codec_type"] == "video")
    a_stream = next(s for s in probe_info["streams"] if s["codec_type"] == "audio")

    assert v_stream["width"] == 1080 and v_stream["height"] == 1920, f"Dimensions mismatch: {v_stream['width']}x{v_stream['height']}"
    assert v_stream["codec_name"] == "h264", f"Video codec mismatch: {v_stream['codec_name']}"
    assert a_stream["codec_name"] == "aac", f"Audio codec mismatch: {a_stream['codec_name']}"
    print(f"  ✓ Stream verified: {v_stream['width']}x{v_stream['height']} 9:16 Vertical, H.264 Video, AAC Audio")

    # 10. Verify Download Accessibility via HTTP
    print("\n[Step 10] Verifying Download Accessibility via HTTP...")
    dl_res = session.get(f"{BASE_URL}{output_mp4_url}", stream=True)
    assert dl_res.status_code == 200, f"Failed to download rendered video: {dl_res.status_code}"
    chunk = next(dl_res.iter_content(chunk_size=1024))
    assert len(chunk) > 0
    print("  ✓ Video download verified accessible over HTTP!")

    # Cleanup temp reel
    if os.path.exists(reel_path):
        os.remove(reel_path)

    print("\n==========================================================")
    print("  🏆 ALL 10 END-TO-END WORKFLOW CHECKS PASSED 100%! 🏆  ")
    print("==========================================================")

if __name__ == "__main__":
    try:
        run_e2e_workflow()
        sys.exit(0)
    except Exception as e:
        print(f"\n[FAILURE] {e}")
        import traceback
        traceback.print_exc()
        sys.exit(1)
