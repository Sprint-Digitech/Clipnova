import requests
import subprocess
import os
import sys
import time

BASE_URL = "http://localhost:3000"
FFMPEG_BIN = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "bin", "ffmpeg.exe"))

def run_phase2_tests():
    print(f"[*] Starting Phase 2 Integration Tests against {BASE_URL}...")
    session = requests.Session()

    test_email = f"test_creator_{int(time.time())}@example.com"
    test_password = "SecurePassword123!"
    test_name = "Clip Creator"

    # 1. Test Registration
    print("\n[1] Testing User Registration...")
    reg_res = session.post(f"{BASE_URL}/api/auth/register", json={
        "email": test_email,
        "password": test_password,
        "name": test_name
    })
    assert reg_res.status_code == 200, f"Registration failed: {reg_res.text}"
    user_data = reg_res.json()["user"]
    assert user_data["email"] == test_email
    assert "clipcaption_session" in session.cookies
    print(f"[+] User registered successfully: {user_data['id']} ({user_data['email']})")

    # 2. Test Duplicate Registration (Should return 409)
    print("\n[2] Testing Duplicate Registration Prevention...")
    dup_res = requests.post(f"{BASE_URL}/api/auth/register", json={
        "email": test_email,
        "password": test_password,
    })
    assert dup_res.status_code == 409, f"Expected 409 Conflict, got {dup_res.status_code}"
    print("[+] Duplicate email blocked as expected.")

    # 3. Test Auth Check (/api/auth/me)
    print("\n[3] Testing Session Verification (/api/auth/me)...")
    me_res = session.get(f"{BASE_URL}/api/auth/me")
    assert me_res.status_code == 200, f"Session check failed: {me_res.text}"
    assert me_res.json()["user"]["email"] == test_email
    print("[+] Session verified with secure cookie.")

    # 4. Test Create Project
    print("\n[4] Testing Project Creation...")
    proj_res = session.post(f"{BASE_URL}/api/projects", json={
        "title": "Viral Reels Intro",
        "aspectRatio": "9:16"
    })
    assert proj_res.status_code == 201, f"Project creation failed: {proj_res.text}"
    project = proj_res.json()["project"]
    project_id = project["id"]
    assert project["title"] == "Viral Reels Intro"
    assert project["aspectRatio"] == "9:16"
    print(f"[+] Project created: {project_id} ('{project['title']}')")

    # 5. Test Ownership Protection (Unauthenticated request should fail)
    print("\n[5] Testing Strict Ownership Enforcement...")
    unauth_res = requests.get(f"{BASE_URL}/api/projects/{project_id}")
    assert unauth_res.status_code == 401, f"Expected 401 Unauthorized, got {unauth_res.status_code}"
    print("[+] Unauthorized access correctly rejected with 401.")

    # 6. Test Synthetic Video Generation & Upload
    print("\n[6] Testing Video Upload & FFmpeg Validation...")
    temp_video = os.path.join(os.path.dirname(__file__), "temp_upload_sample.mp4")
    # Generate 2-second 1080x1920 test video
    subprocess.run([
        FFMPEG_BIN, "-y",
        "-f", "lavfi", "-i", "testsrc=size=1080x1920:rate=30",
        "-f", "lavfi", "-i", "sine=frequency=1000:duration=2",
        "-t", "2",
        "-c:v", "libx264", "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        temp_video
    ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    with open(temp_video, "rb") as f:
        upload_res = session.post(
            f"{BASE_URL}/api/projects/{project_id}/upload",
            files={"file": ("sample_reel.mp4", f, "video/mp4")}
        )
    assert upload_res.status_code == 200, f"Upload failed: {upload_res.text}"
    upload_data = upload_res.json()
    metadata = upload_data["metadata"]
    
    assert metadata["width"] == 1080
    assert metadata["height"] == 1920
    assert metadata["aspectRatio"] == "9:16"
    assert metadata["hasAudio"] == True
    assert upload_data["project"]["thumbnailUrl"] is not None
    print(f"[+] Video uploaded & probed: {metadata['width']}x{metadata['height']}, duration: {metadata['duration']:.2f}s")
    print(f"[+] Poster thumbnail generated: {upload_data['project']['thumbnailUrl']}")

    # Clean up test temp file
    if os.path.exists(temp_video):
        os.remove(temp_video)

    # 7. Test Fetch Updated Project
    print("\n[7] Testing Fetch Project Detail...")
    detail_res = session.get(f"{BASE_URL}/api/projects/{project_id}")
    assert detail_res.status_code == 200
    p_detail = detail_res.json()["project"]
    assert p_detail["status"] == "READY"
    assert p_detail["sourceVideo"] is not None
    print(f"[+] Project detail verified: status is '{p_detail['status']}'")

    print("\n=== ALL PHASE 2 INTEGRATION TESTS PASSED ===")

if __name__ == "__main__":
    try:
        run_phase2_tests()
        sys.exit(0)
    except Exception as e:
        print(f"\n[FAILURE] {e}")
        import traceback
        traceback.print_exc()
        sys.exit(1)
