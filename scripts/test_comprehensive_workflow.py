import requests
import subprocess
import os
import sys
import time
import json

BASE_URL = "http://localhost:3000"
PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
FFMPEG_BIN = os.path.join(PROJECT_ROOT, "bin", "ffmpeg.exe")
FFPROBE_BIN = os.path.join(PROJECT_ROOT, "bin", "ffprobe.exe")

def log(msg):
    print(f"[*] {msg}", flush=True)

def run_comprehensive_test():
    log("Starting Comprehensive End-to-End Workflow & Feature Verification")
    session = requests.Session()

    test_email = f"director_{int(time.time())}@studio.local"
    test_password = "MasterPassword2026!"

    # 1. Register & Verify Session
    log("1. Testing User Registration & Session Cookie...")
    res = session.post(f"{BASE_URL}/api/auth/register", json={
        "email": test_email,
        "password": test_password,
        "name": "Creative Director"
    })
    assert res.status_code == 200, f"Registration failed: {res.text}"
    user = res.json()["user"]
    log(f"   Registered user: {user['email']} (ID: {user['id']})")

    # 2. Create Project
    log("2. Creating 9:16 Short-Form Video Project...")
    res = session.post(f"{BASE_URL}/api/projects", json={
        "title": "Viral Hook Studio Test",
        "aspectRatio": "9:16"
    })
    assert res.status_code == 201, f"Create project failed: {res.text}"
    project = res.json()["project"]
    project_id = project["id"]
    log(f"   Created project: {project['title']} (ID: {project_id})")

    # 3. Synthesize Video with Clear Audio Speech
    log("3. Generating Real Video Asset with Speech & Tone...")
    temp_wav = os.path.join(PROJECT_ROOT, "temp_speech.wav")
    temp_video = os.path.join(PROJECT_ROOT, "temp_reel.mp4")

    # Generate spoken voice via Windows SAPI PowerShell synthesizer
    ps_script = os.path.join(PROJECT_ROOT, "scripts", "generate_speech.ps1")
    subprocess.run([
        "powershell", "-ExecutionPolicy", "Bypass", "-File", ps_script,
        "-OutputFile", temp_wav,
        "-Text", "Welcome to ClipCaption. Build viral videos in minutes."
    ], check=True)

    # Combine synthetic 1080x1920 video with speech audio
    subprocess.run([
        FFMPEG_BIN, "-y",
        "-f", "lavfi", "-i", "testsrc=size=1080x1920:rate=30",
        "-i", temp_wav,
        "-c:v", "libx264", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k",
        "-shortest",
        temp_video
    ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    # 4. Upload Video & Extract Metadata
    log("4. Uploading Video to Studio API...")
    with open(temp_video, "rb") as f:
        res = session.post(
            f"{BASE_URL}/api/projects/{project_id}/upload",
            files={"file": ("viral_reel.mp4", f, "video/mp4")}
        )
    assert res.status_code == 200, f"Upload failed: {res.text}"
    meta = res.json()["metadata"]
    log(f"   Video uploaded: {meta['width']}x{meta['height']} ({meta['aspectRatio']}), duration: {meta['duration']:.2f}s")
    assert meta["width"] == 1080 and meta["height"] == 1920
    assert meta["hasAudio"] is True

    # 5. Language Detection
    log("5. Testing Offline Language Detection via faster-whisper...")
    res = session.post(f"{BASE_URL}/api/projects/{project_id}/detect-language")
    assert res.status_code == 200, f"Detect language failed: {res.text}"
    raw_det = res.json()
    det = raw_det.get("detection", raw_det)
    log(f"   Detected language: {det['language']} (confidence: {det['probability']:.2f})")
    assert det["language"] == "en"

    # 6. Local Speech Transcription
    log("6. Running Local Offline faster-whisper Speech Recognition...")
    res = session.post(f"{BASE_URL}/api/projects/{project_id}/transcribe", json={
        "modelSize": "tiny",
        "wordsPerLine": 3
    })
    assert res.status_code == 200, f"Trigger transcribe failed: {res.text}"
    job_id = res.json()["jobId"]

    # Poll until transcription completes
    while True:
        res = session.get(f"{BASE_URL}/api/jobs/{job_id}")
        assert res.status_code == 200
        job = res.json()["job"]
        if job["status"] == "COMPLETED":
            log("   Speech transcription completed successfully!")
            break
        elif job["status"] == "FAILED":
            raise RuntimeError(f"Transcription job failed: {job.get('error')}")
        time.sleep(1)

    # 7. Fetch Captions & Word Timestamps
    log("7. Verifying Word-Level Timestamps & Captions...")
    res = session.get(f"{BASE_URL}/api/projects/{project_id}/captions")
    assert res.status_code == 200
    caps = res.json()["segments"]
    log(f"   Received {len(caps)} caption segments.")
    assert len(caps) > 0, "No segments returned"

    first_seg = caps[0]
    log(f"   Segment 1 text: '{first_seg['text']}' [{first_seg['startTime']:.2f}s -> {first_seg['endTime']:.2f}s]")
    assert len(first_seg["words"]) > 0
    log(f"   Words: {[w['word'] for w in first_seg['words']]}")

    # 8. Test Dynamic Word Edit & Per-Segment Style Override
    log("8. Testing Word Edit & Per-Segment Style Overrides...")
    first_seg["words"][0]["word"] = "WELCOME!"
    first_seg["styleOverrides"] = {
        "fontFamily": "Anton",
        "textColor": "#FF2E93",
        "highlightColor": "#00F5D4",
        "outlineWidth": 10
    }
    res = session.put(f"{BASE_URL}/api/projects/{project_id}/captions", json={
        "segments": caps
    })
    assert res.status_code == 200
    log("   Captions and per-segment style overrides saved successfully.")

    # 9. Update Project Editor State (Hook + Audio Config + Preset)
    log("9. Updating Project Editor State (Hook Opener, Shutter SFX, Music)...")
    res = session.patch(f"{BASE_URL}/api/projects/{project_id}", json={
        "editorState": {
            "style": {
                "preset": "editorial_depth",
                "fontFamily": "Montserrat",
                "fontSize": 72,
                "overallSize": 85,
                "textColor": "#FACC15",
                "highlightColor": "#FFFFFF",
                "outlineColor": "#000000",
                "outlineWidth": 6,
                "positionY": 75,
                "textCase": "uppercase",
                "wordsPerLine": 3
            },
            "hook": {
                "enabled": True,
                "style": "knockout",
                "text": "STOP SCROLLING!",
                "snappyStart": False,
                "shutterSound": True
            },
            "audio": {
                "musicUrl": "/audio/lofi_sample.mp3",
                "musicName": "Lo-Fi Beats",
                "musicVolume": 0.25,
                "autoDucking": True
            }
        }
    })
    assert res.status_code == 200
    log("   Editor state persisted to database.")

    # 10. Trigger Video Export with Baked Captions & Audio Mixing
    log("10. Triggering Final Video Render via FFmpeg Worker...")
    res = session.post(f"{BASE_URL}/api/projects/{project_id}/export", json={
        "resolution": "1080p",
        "fps": 30
    })
    assert res.status_code == 200, f"Trigger export failed: {res.text}"
    export_job_id = res.json()["jobId"]
    log(f"    Export job started: {export_job_id}")

    # Poll render job progress
    while True:
        res = session.get(f"{BASE_URL}/api/jobs/{export_job_id}")
        assert res.status_code == 200
        job = res.json()["job"]
        log(f"    Render progress: {job['progress']}% - {job.get('currentStep', '')}")
        if job["status"] == "COMPLETED":
            log("    Video render completed successfully!")
            break
        elif job["status"] == "FAILED":
            raise RuntimeError(f"Render job failed: {job.get('error')}")
        time.sleep(1.5)

    # 11. Verify Exported File on Disk and with FFprobe
    exported_rel_url = job.get("outputPath") or job.get("resultUrl")
    log(f"11. Validating Rendered MP4: {exported_rel_url}")
    # Convert public url to local disk path
    clean_path = exported_rel_url.lstrip("/")
    exported_disk_path = os.path.join(PROJECT_ROOT, "public", clean_path)
    assert os.path.exists(exported_disk_path), f"Exported file does not exist at {exported_disk_path}"
    file_size = os.path.getsize(exported_disk_path)
    log(f"    File size on disk: {file_size} bytes ({file_size / 1024 / 1024:.2f} MB)")
    assert file_size > 10000, "Rendered video file is suspiciously small"

    # FFprobe validation
    probe_cmd = [
        FFPROBE_BIN, "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height,codec_name,duration",
        "-of", "json",
        exported_disk_path
    ]
    p_res = subprocess.run(probe_cmd, stdout=subprocess.PIPE, text=True, check=True)
    p_data = json.loads(p_res.stdout)
    v_stream = p_data["streams"][0]
    log(f"    FFprobe Stream: codec={v_stream['codec_name']}, {v_stream['width']}x{v_stream['height']}, duration={float(v_stream['duration']):.2f}s")
    assert v_stream["width"] == 1080 and v_stream["height"] == 1920
    assert v_stream["codec_name"] == "h264"

    # Clean up temp assets
    if os.path.exists(temp_wav):
        os.remove(temp_wav)
    if os.path.exists(temp_video):
        os.remove(temp_video)

    log("\n=======================================================")
    log("ALL 11 END-TO-END WORKFLOW INTEGRATION TESTS PASSED 100%!")
    log("=======================================================")

if __name__ == "__main__":
    try:
        run_comprehensive_test()
        sys.exit(0)
    except Exception as e:
        print(f"\n[TEST FAILURE] {e}")
        import traceback
        traceback.print_exc()
        sys.exit(1)
