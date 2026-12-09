"""Clipnova video worker: LTX-2.5 (video + audio) on the shared A100.

One job at a time. For each job the HR model (vLLM, 127.0.0.1:8000) is put to sleep to free
the GPU, the LTX pipeline runs as a subprocess (its exit frees every byte of GPU memory),
and vLLM is woken again in a `finally`, whatever happened. On startup vLLM is woken too,
in case a previous worker died mid-job.

API (JSON, needs header `Authorization: Bearer <WORKER_TOKEN>`):
  POST   /jobs              {prompt, durationSeconds, aspectRatio "16:9"|"9:16", resolution "720p"|"1080p",
                             images?: [{data (base64), mimeType, role "start"|"end"|"ref"}], seed?}
  GET    /jobs/{id}         {status queued|running|done|failed|cancelled, progress 0-100, error?, position?}
  GET    /jobs/{id}/video   the mp4 (video + audio)
  DELETE /jobs/{id}         cancel a job / delete its file
  GET    /health
"""

import base64
import collections
import logging
import os
import re
import secrets
import signal
import subprocess
import threading
import time
import uuid
from pathlib import Path

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

log = logging.getLogger("worker")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

MODELS = Path(os.environ.get("LTX_MODELS", "/models/ltx-2.5"))
DATA = Path(os.environ.get("WORKER_DATA", "/data"))
VLLM_URL = os.environ.get("VLLM_URL", "http://127.0.0.1:8000")
HR_HEALTH_URL = os.environ.get("HR_HEALTH_URL", "https://127.0.0.1:8443/health")
VLLM_ENV_FILE = os.environ.get("VLLM_ENV_FILE", "/secrets/vllm.env")
QUANTIZATION = os.environ.get("LTX_QUANTIZATION", "fp8-cast")  # "" = none
OFFLOAD = os.environ.get("LTX_OFFLOAD", "none")
FPS = 24
CHUNK_OVER_FRAMES = 257  # longer clips are made in overlapping windows (--chunked)
MAX_JOB_SECONDS = int(os.environ.get("MAX_JOB_SECONDS", "2400"))
KEEP_FILES_SECONDS = 3600
MAX_QUEUE = 5

(DATA / "jobs").mkdir(parents=True, exist_ok=True)


def _token() -> str:
    """Shared secret the Clipnova app sends; kept in /data/token (created once)."""
    env = os.environ.get("WORKER_TOKEN")
    if env:
        return env
    f = DATA / "token"
    if not f.exists():
        f.write_text(secrets.token_urlsafe(32))
        f.chmod(0o600)
    return f.read_text().strip()


TOKEN = _token()


def _vllm_key() -> str:
    try:
        for line in Path(VLLM_ENV_FILE).read_text().splitlines():
            m = re.match(r"\s*(?:export\s+)?VLLM_API_KEY\s*=\s*['\"]?([^'\"\s]+)", line)
            if m:
                return m.group(1)
    except OSError:
        pass
    return os.environ.get("VLLM_API_KEY", "")


VLLM_KEY = _vllm_key()


# ---------------------------------------------------------------- vLLM sleep / wake
def _vllm(method: str, path: str, timeout: float = 60):
    headers = {"Authorization": f"Bearer {VLLM_KEY}"} if VLLM_KEY else {}
    return httpx.request(method, VLLM_URL + path, headers=headers, timeout=timeout)


def vllm_busy() -> bool:
    text = _vllm("GET", "/metrics", 10).text
    total = 0.0
    for line in text.splitlines():
        if line.startswith(("vllm:num_requests_running", "vllm:num_requests_waiting")):
            try:
                total += float(line.rsplit(" ", 1)[1])
            except ValueError:
                pass
    return total > 0


def vllm_sleeping() -> bool:
    return bool(_vllm("GET", "/is_sleeping", 10).json().get("is_sleeping"))


def vllm_sleep(job) -> None:
    """Wait (up to 3 min) until the HR model has no requests in flight, then put it to sleep."""
    deadline = time.time() + 180
    while vllm_busy():
        if job.cancel.is_set():
            raise Cancelled()
        if time.time() > deadline:
            raise RuntimeError("The HR assistant is busy; try the video again in a few minutes.")
        time.sleep(2)
    r = _vllm("POST", "/sleep?level=1", 120)
    r.raise_for_status()
    log.info("vLLM asleep")


def vllm_wake() -> None:
    """Wake the HR model and check it answers. Retries; never raises."""
    for attempt in range(10):
        try:
            if vllm_sleeping():
                _vllm("POST", "/wake_up", 120).raise_for_status()
            if not vllm_sleeping():
                ok = httpx.get(HR_HEALTH_URL, verify=False, timeout=15).status_code
                log.info("vLLM awake (HR health %s)", ok)
                return
        except Exception as e:  # noqa: BLE001
            log.warning("wake attempt %d failed: %s", attempt + 1, e)
        time.sleep(3)
    log.error("COULD NOT WAKE vLLM - check fovestta-llm")


def gpu_free_mib() -> int:
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=20,
        ).stdout
        return int(out.split()[0])
    except Exception:  # noqa: BLE001
        return -1


# ---------------------------------------------------------------- jobs
class Cancelled(Exception):
    pass


class ImageIn(BaseModel):
    data: str
    mimeType: str = "image/jpeg"
    role: str = "start"


class JobIn(BaseModel):
    prompt: str = Field(min_length=3, max_length=4000)
    durationSeconds: float = Field(default=8, ge=2, le=30)
    aspectRatio: str = "16:9"
    resolution: str = "720p"
    images: list[ImageIn] = []
    seed: int | None = None


class Job:
    def __init__(self, spec: JobIn):
        self.id = uuid.uuid4().hex
        self.spec = spec
        self.status = "queued"
        self.progress = 0
        self.error: str | None = None
        self.created = time.time()
        self.finished: float | None = None
        self.cancel = threading.Event()
        self.proc: subprocess.Popen | None = None
        self.dir = DATA / "jobs" / self.id
        self.video = self.dir / "out.mp4"


jobs: dict[str, Job] = {}
queue: collections.deque[Job] = collections.deque()
cv = threading.Condition()
sec_per_frame = {"value": 1.2}  # learned from finished jobs, for the progress bar


def size_for(spec: JobIn) -> tuple[int, int]:
    """Final output size (divisible by 64; stage 1 renders at half)."""
    long_side, short_side = (1920, 1088) if spec.resolution == "1080p" else (1280, 704)
    return (short_side, long_side) if spec.aspectRatio == "9:16" else (long_side, short_side)


def frames_for(seconds: float) -> int:
    return 8 * max(1, round(seconds * FPS / 8)) + 1


def build_cmd(job: Job, offload: str) -> list[str]:
    spec = job.spec
    width, height = size_for(spec)
    frames = frames_for(spec.durationSeconds)
    cmd = [
        "python", "-m", "ltx_pipelines.distilled",
        "--transformer-path", str(MODELS / "diffusion_models/ltx-2.5-22b-distilled-transformer-bf16.safetensors"),
        "--text-encoder-path", str(MODELS / "text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors"),
        "--video-vae-path", str(MODELS / "vae/ltx-2.5-video-vae-bf16.safetensors"),
        "--audio-vae-path", str(MODELS / "vae/ltx-2.5-audio-vae-bf16.safetensors"),
        "--spatial-upsampler-path", str(MODELS / "latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors"),
        "--prompt", spec.prompt,
        "--output-path", str(job.video),
        "--seed", str(spec.seed if spec.seed is not None else secrets.randbelow(2**31)),
        "--num-frames", str(frames),
        "--frame-rate", str(FPS),
        "--width", str(width),
        "--height", str(height),
        "--offload", offload,
    ]
    if QUANTIZATION:
        cmd += ["--quantization", QUANTIZATION]
    if frames > CHUNK_OVER_FRAMES:
        cmd += ["--chunked"]
    # Images: start = first frame; end = keyframe on the last frame; a reference (no direct
    # equivalent in LTX) guides the opening frame loosely when there is no start image.
    has_start = any(i.role == "start" for i in spec.images)
    used_ref = False
    for n, img in enumerate(spec.images):
        ext = "png" if "png" in img.mimeType else "jpg"
        path = job.dir / f"img{n}.{ext}"
        path.write_bytes(base64.b64decode(img.data))
        if img.role == "start":
            cmd += ["--image", str(path), "0", "1.0"]
        elif img.role == "end":
            cmd += ["--image", str(path), str(frames - 1), "1.0", "guide"]
        elif img.role == "ref" and not has_start and not used_ref:
            cmd += ["--image", str(path), "0", "0.6", "guide"]
            used_ref = True
    return cmd


def run_ltx(job: Job, cmd: list[str], expected: float) -> tuple[int, str]:
    """Run the pipeline; move the progress bar from 10 to 95 meanwhile. Returns (exit code, log tail)."""
    tail: collections.deque[str] = collections.deque(maxlen=60)
    logf = open(job.dir / "ltx.log", "w")
    job.proc = subprocess.Popen(
        cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1,
        start_new_session=True, env={**os.environ, "PYTORCH_CUDA_ALLOC_CONF": "expandable_segments:True"},
    )
    started = time.time()

    def reader():
        for line in job.proc.stdout:  # type: ignore[union-attr]
            logf.write(line)
            logf.flush()
            tail.append(line.rstrip())

    t = threading.Thread(target=reader, daemon=True)
    t.start()
    while job.proc.poll() is None:
        elapsed = time.time() - started
        job.progress = min(95, 10 + int(85 * elapsed / max(expected, 30)))
        if job.cancel.is_set() or elapsed > MAX_JOB_SECONDS:
            os.killpg(job.proc.pid, signal.SIGKILL)
            job.proc.wait()
            t.join(5)
            logf.close()
            if job.cancel.is_set():
                raise Cancelled()
            raise RuntimeError("Video generation took too long and was stopped.")
        time.sleep(2)
    t.join(10)
    logf.close()
    return job.proc.returncode, "\n".join(tail)


def run_job(job: Job) -> None:
    job.dir.mkdir(parents=True, exist_ok=True)
    frames = frames_for(job.spec.durationSeconds)
    w, h = size_for(job.spec)
    expected = 60 + sec_per_frame["value"] * frames * (w * h) / (1280 * 704)
    slept = False
    try:
        job.progress = 3
        vllm_sleep(job)
        slept = True
        time.sleep(2)
        log.info("job %s: GPU free %s MiB, %d frames %dx%d", job.id, gpu_free_mib(), frames, w, h)
        job.progress = 8
        started = time.time()
        code, tail = run_ltx(job, build_cmd(job, OFFLOAD), expected)
        if code != 0 and "out of memory" in tail.lower() and OFFLOAD == "none":
            log.warning("job %s: out of GPU memory, retrying with CPU offload", job.id)
            job.video.unlink(missing_ok=True)
            started = time.time()
            code, tail = run_ltx(job, build_cmd(job, "cpu"), expected * 2)
        if code != 0 or not job.video.exists():
            log.error("job %s failed (exit %s):\n%s", job.id, code, tail[-3000:])
            last = next((l for l in reversed(tail.splitlines()) if "Error" in l or "error" in l), "")
            raise RuntimeError(f"Video generation failed. {last[-300:]}".strip())
        took = time.time() - started
        sec_per_frame["value"] = 0.5 * sec_per_frame["value"] + 0.5 * (took - 60) / frames * (1280 * 704) / (w * h)
        log.info("job %s done in %.0fs (%.1f MB)", job.id, took, job.video.stat().st_size / 1e6)
        job.status, job.progress = "done", 100
    except Cancelled:
        job.status = "cancelled"
    except Exception as e:  # noqa: BLE001
        job.status, job.error = "failed", str(e)[:500]
    finally:
        job.proc = None
        job.finished = time.time()
        for f in job.dir.glob("img*"):
            f.unlink(missing_ok=True)
        # Always make sure the HR model is awake, even if sleep failed halfway.
        log.info("job %s finished (%s, slept=%s); waking vLLM", job.id, job.status, slept)
        vllm_wake()


def worker_loop() -> None:
    while True:
        with cv:
            while not queue:
                cv.wait(60)
                cleanup()
            job = queue.popleft()
        if job.cancel.is_set():
            job.status = "cancelled"
            continue
        job.status = "running"
        run_job(job)


def cleanup() -> None:
    now = time.time()
    for jid, job in list(jobs.items()):
        if job.finished and now - job.finished > KEEP_FILES_SECONDS:
            for f in job.dir.glob("*"):
                f.unlink(missing_ok=True)
            try:
                job.dir.rmdir()
            except OSError:
                pass
            jobs.pop(jid, None)


# ---------------------------------------------------------------- HTTP
app = FastAPI()


def auth(authorization: str = Header(default="")) -> None:
    if not secrets.compare_digest(authorization, f"Bearer {TOKEN}"):
        raise HTTPException(401, "Unauthorized")


@app.on_event("startup")
def startup() -> None:
    threading.Thread(target=vllm_wake, daemon=True).start()
    threading.Thread(target=worker_loop, daemon=True).start()


@app.get("/health")
def health():
    models_ok = all(
        (MODELS / p).exists()
        for p in (
            "diffusion_models/ltx-2.5-22b-distilled-transformer-bf16.safetensors",
            "text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors",
            "vae/ltx-2.5-video-vae-bf16.safetensors",
            "vae/ltx-2.5-audio-vae-bf16.safetensors",
        )
    )
    running = any(j.status == "running" for j in jobs.values())
    return {"ok": True, "models": models_ok, "busy": running, "queued": len(queue)}


@app.post("/jobs", dependencies=[Depends(auth)])
def create_job(spec: JobIn):
    if spec.aspectRatio not in ("16:9", "9:16") or spec.resolution not in ("720p", "1080p"):
        raise HTTPException(400, "Bad aspect ratio or resolution")
    if len(spec.images) > 6:
        raise HTTPException(400, "Too many images")
    for img in spec.images:
        if img.role not in ("start", "end", "ref"):
            raise HTTPException(400, "Bad image role")
    with cv:
        if len(queue) >= MAX_QUEUE:
            raise HTTPException(429, "Too many videos waiting; try again later.")
        job = Job(spec)
        jobs[job.id] = job
        queue.append(job)
        cv.notify()
    return {"id": job.id, "status": job.status}


@app.get("/jobs/{job_id}", dependencies=[Depends(auth)])
def get_job(job_id: str):
    job = jobs.get(job_id)
    if not job:
        raise HTTPException(404, "No such job")
    out = {"id": job.id, "status": job.status, "progress": job.progress, "error": job.error}
    if job.status == "queued":
        out["position"] = next((i + 1 for i, j in enumerate(queue) if j.id == job.id), None)
    return out


@app.get("/jobs/{job_id}/video", dependencies=[Depends(auth)])
def get_video(job_id: str):
    job = jobs.get(job_id)
    if not job or job.status != "done" or not job.video.exists():
        raise HTTPException(404, "Video not ready")
    return FileResponse(job.video, media_type="video/mp4", filename="video.mp4")


@app.delete("/jobs/{job_id}", dependencies=[Depends(auth)])
def delete_job(job_id: str):
    job = jobs.get(job_id)
    if not job:
        return {"ok": True}
    job.cancel.set()
    if job.status in ("done", "failed", "cancelled"):
        job.finished = 0  # cleaned up on the next pass
    return {"ok": True}
