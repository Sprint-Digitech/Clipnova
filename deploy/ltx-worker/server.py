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
import numpy as np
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
CHUNK_OVER_FRAMES = 481  # up to 20 s is one pass; longer clips use overlapping windows
CHUNK_FRAMES = 241  # 10 s windows (the default 4 s windows give visible seams and weak audio)
CHUNK_CARRY = 25
MAX_JOB_SECONDS = int(os.environ.get("MAX_JOB_SECONDS", "2400"))
# 1080p: render at 720p and upscale with ffmpeg (several times faster than a native 1080p pass,
# which may also run out of GPU memory and fall back to slow CPU offload). "1" = native 1080p.
NATIVE_1080P = os.environ.get("LTX_NATIVE_1080P", "") == "1"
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


class ScreenTime(BaseModel):
    start: float = Field(ge=0)
    end: float = Field(gt=0)
    image: int | None = Field(default=None, ge=0)


class JobIn(BaseModel):
    prompt: str = Field(min_length=3, max_length=4000)
    durationSeconds: float = Field(default=8, ge=2, le=30)
    aspectRatio: str = "16:9"
    resolution: str = "720p"
    images: list[ImageIn] = []
    seed: int | None = None
    # When the screenshots are on screen, from the script: [{start, end, image?}] (seconds; image =
    # 0-based screenshot index). Set by the app (prompt planner or the brief's own timings).
    screenTimes: list[ScreenTime] | None = None
    # Older apps: screenshots from this second to the end.
    screenFrom: float | None = Field(default=None, ge=0)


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
    """Size LTX renders at (divisible by 64; stage 1 renders at half). 1080p renders at 720p
    unless NATIVE_1080P, and is upscaled afterwards (see output_size)."""
    native = spec.resolution == "1080p" and NATIVE_1080P
    long_side, short_side = (1920, 1088) if native else (1280, 704)
    return (short_side, long_side) if spec.aspectRatio == "9:16" else (long_side, short_side)


def output_size(spec: JobIn) -> tuple[int, int] | None:
    """Final size when the render is upscaled (1080p from a 720p render), else None."""
    if spec.resolution != "1080p" or NATIVE_1080P:
        return None
    return (1080, 1920) if spec.aspectRatio == "9:16" else (1920, 1080)


def upscale(job: Job) -> None:
    """720p render -> 1080p (lanczos + light sharpening), before screenshots go in so they stay crisp."""
    size = output_size(job.spec)
    if not size:
        return
    out = job.dir / "up.mp4"
    r = subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(job.video),
         "-vf", f"scale={size[0]}:{size[1]}:flags=lanczos,unsharp=5:5:0.6:5:5:0.0",
         "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p",
         "-c:a", "copy", "-movflags", "+faststart", str(out)],
        capture_output=True, text=True, timeout=900)
    if r.returncode == 0 and out.exists() and out.stat().st_size > 10_000:
        out.replace(job.video)
        log.info("job %s: upscaled to %dx%d", job.id, *size)
    else:
        out.unlink(missing_ok=True)
        log.error("job %s: upscale failed, keeping 720p: %s", job.id, r.stderr[-800:])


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
        "--prompt", final_prompt(spec),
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
        cmd += ["--chunk-pixel-frames", str(CHUNK_FRAMES), "--chunk-carry-frames", str(CHUNK_CARRY)]
    # Images: start = first frame; end = keyframe on the last frame; references guide the
    # video loosely (the first one at the opening frame when there is no start image, the
    # rest as soft keyframes spread through the clip). Screenshots are not given to the model
    # at all: it cannot reproduce UI text, so they are composited on top afterwards.
    has_start = any(i.role == "start" for i in spec.images)
    refs = [n for n, i in enumerate(spec.images) if i.role == "ref"]
    for n, img in enumerate(spec.images):
        path = image_path(job, n, img)
        path.write_bytes(base64.b64decode(img.data))
        if img.role == "start":
            cmd += ["--image", str(path), "0", "1.0"]
        elif img.role == "end":
            cmd += ["--image", str(path), str(frames - 1), "1.0", "guide"]
        elif img.role == "ref":
            k = refs.index(n)
            if not has_start and k == 0:
                cmd += ["--image", str(path), "0", "0.6", "guide"]
            else:
                slots = len(refs) - (0 if has_start else 1)
                pos = k + (1 if has_start else 0)
                frame = int((frames - 1) * pos / (slots + 1))
                cmd += ["--image", str(path), str(max(1, frame)), "0.45", "guide"]
    return cmd


def image_path(job: Job, n: int, img: ImageIn) -> Path:
    return job.dir / f"img{n}.{'png' if 'png' in img.mimeType else 'jpg'}"


VOICE_HINT = (
    " Audio: any speech is a real human voice recorded on a good microphone in a quiet room - "
    "natural, relaxed conversational delivery with real breaths, small pauses, varied pitch and "
    "emotion, clear diction; not robotic, not synthetic, not monotone, no echo, no hiss."
)
# Screenshots without a green screen in the prompt are shown on a wall display on the left
# (see postprocess), so keep the people out of that area.
PANEL_HINT = (
    " Composition: the presenter stays in the right third of the frame for the whole shot, facing "
    "the camera and now and then turning to gesture toward a large plain wall display that fills "
    "the left half of the frame; nothing stands in front of that display."
)
PROMPT_LIMIT = 4000


def has_green_screen(prompt: str) -> bool:
    return bool(re.search(r"chroma|green ?screen|green-screen|solid (?:pure |bright )*green", prompt, re.I))


def wants_presenter(prompt: str) -> bool:
    """A presenter beside the screen (panel mode); otherwise screenshots take over the end ("full" mode)."""
    return bool(re.search(r"\bpresenter|\bspokes(?:person|man|woman)|\bnews ?anchor|\bhost\b", prompt, re.I))


def screen_start(spec: JobIn, total: float) -> float:
    """Default start when the script gives no windows: screenFrom, else "final/last N seconds"
    in the prompt, else the last third of the clip."""
    start = spec.screenFrom
    if start is None:
        m = re.search(r"(?:final|last)\s+(\d+(?:\.\d+)?)\s*(?:s\b|sec|second)", spec.prompt, re.I)
        start = total - float(m.group(1)) if m else total * 2 / 3
    return min(max(0.5, start), max(0.5, total - 1.5))


def screen_schedule(spec: JobIn, total: float, n: int, default_start: float) -> list[dict]:
    """When each screenshot shows: segments {start, end, k, ws, we, prev} where [ws, we] is the
    window the segment belongs to (fades happen at window edges, cross-fades inside a window).
    Windows come from the script (spec.screenTimes); without them, one window from
    default_start to the end. A window without a chosen screenshot takes the next one in order;
    a single window with several screenshots is shared between them."""
    windows = []
    for w in spec.screenTimes or []:
        ws, we = max(0.0, min(w.start, total)), max(0.0, min(w.end, total))
        if we - ws >= 0.5:
            windows.append((ws, we, w.image if w.image is not None and w.image < n else None))
    windows.sort()
    merged = []  # drop overlaps
    for ws, we, k in windows:
        if merged and ws < merged[-1][1]:
            ws = merged[-1][1]
        if we - ws >= 0.5:
            merged.append((ws, we, k))
    if not merged:
        merged = [(default_start, total, None)]
    segments: list[dict] = []
    if len(merged) == 1 and merged[0][2] is None and n > 1:
        ws, we, _ = merged[0]
        span = (we - ws) / n
        for k in range(n):
            segments.append({"start": ws + k * span, "end": ws + (k + 1) * span, "k": k, "ws": ws, "we": we,
                             "prev": k - 1 if k else None})
        return segments
    nxt = 0
    for ws, we, k in merged:
        if k is None:
            k, nxt = nxt % n, nxt + 1
        segments.append({"start": ws, "end": we, "k": k, "ws": ws, "we": we, "prev": None})
    return segments


def _segment_at(segments: list[dict], t: float):
    for seg in segments:
        if seg["start"] <= t < seg["end"]:
            return seg
    return None


def _window_alpha(seg: dict, t: float, total: float, fade: float) -> float:
    """1 inside the window, fading in/out at its edges (no fade at the very start or end of the clip)."""
    a = 1.0
    if seg["ws"] > 0.05:
        a = min(a, (t - seg["ws"]) / fade)
    if seg["we"] < total - 0.05:
        a = min(a, (seg["we"] - t) / fade)
    return max(0.0, min(1.0, a))


def tidy_prompt(prompt: str) -> str:
    """Drop repeated paragraphs (pasted master blocks are often in twice) and extra blank lines."""
    seen: set[str] = set()
    out: list[str] = []
    for para in re.split(r"\n\s*\n", prompt.strip()):
        key = re.sub(r"\W+", " ", para.lower()).strip()
        if key and key not in seen:
            seen.add(key)
            out.append(para.strip())
    return "\n\n".join(out)


def final_prompt(spec: JobIn) -> str:
    prompt = tidy_prompt(spec.prompt)
    if any(i.role == "screen" for i in spec.images) and not has_green_screen(prompt) and wants_presenter(prompt):
        if len(prompt) + len(PANEL_HINT) <= PROMPT_LIMIT:
            prompt += PANEL_HINT
    if len(prompt) + len(VOICE_HINT) <= PROMPT_LIMIT:
        prompt += VOICE_HINT
    return prompt


# ---------------------------------------------------------------- post-processing
# Screenshots are put into the finished video here, because the model cannot draw real UI.
#  - "green" mode: the prompt asked for chroma-green device screens. Every frame's green area
#    is found and the screenshot is keyed into it (follows the camera, hands in front stay).
#  - "panel" mode: no green found and the prompt has a presenter. The screenshots appear on a sharp
#    wall display on the left, one after another, while the presenter stays visible on the right.
#  - "full" mode: no green and no presenter (explainers, animations). The real screenshots fade in
#    full screen, with a slow push-in, exactly when the script wants them (screenTimes: start,
#    middle or end, several times if needed); without timings, for the end of the clip.
def _probe(path: Path) -> tuple[int, int, float]:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration",
         "-of", "default=nw=1", str(path)], capture_output=True, text=True, timeout=60).stdout
    vals = dict(l.split("=", 1) for l in out.splitlines() if "=" in l)
    return int(vals["width"]), int(vals["height"]), float(vals.get("duration", 0) or 0)


def _read_frames(path: Path, w: int, h: int, vf: str | None = None):
    cmd = ["ffmpeg", "-v", "error", "-i", str(path), *(["-vf", vf] if vf else []),
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    size = w * h * 3
    try:
        while True:
            buf = p.stdout.read(size)  # type: ignore[union-attr]
            if len(buf) < size:
                break
            yield np.frombuffer(buf, np.uint8).reshape(h, w, 3)
    finally:
        p.stdout.close()  # type: ignore[union-attr]
        p.wait()


def _green(frame: np.ndarray) -> np.ndarray:
    f = frame.astype(np.int16)
    r, g, b = f[..., 0], f[..., 1], f[..., 2]
    return (g > 100) & (g - r > 40) & (g - b > 40)


def _green_box(frame: np.ndarray, min_frac: float = 0.012):
    """Bounding box (x0, y0, x1, y1) of the largest solid green region, or None."""
    from scipy import ndimage

    small = _green(frame[::4, ::4])
    if small.mean() < min_frac:
        return None
    small = ndimage.binary_opening(small, iterations=1)
    labels, n = ndimage.label(small)
    if n == 0:
        return None
    sizes = ndimage.sum(small, labels, range(1, n + 1))
    k = int(np.argmax(sizes))
    if sizes[k] < min_frac * small.size:
        return None
    sl = ndimage.find_objects(labels)[k]
    y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
    if sizes[k] < 0.45 * (y1 - y0) * (x1 - x0):  # not screen-like (e.g. scattered foliage)
        return None
    h, w = frame.shape[:2]
    return max(0, x0 * 4 - 4), max(0, y0 * 4 - 4), min(w, x1 * 4 + 4), min(h, y1 * 4 + 4)


def _fit(img, bw: int, bh: int) -> np.ndarray:
    """Screenshot scaled to fit bw x bh without cropping, on its own edge colour."""
    from PIL import Image

    bw, bh = max(2, bw), max(2, bh)
    bg = img.getpixel((2, 2))
    scale = min(bw / img.width, bh / img.height)
    sw, sh = max(1, round(img.width * scale)), max(1, round(img.height * scale))
    canvas = Image.new("RGB", (bw, bh), bg)
    canvas.paste(img.resize((sw, sh), Image.LANCZOS), ((bw - sw) // 2, (bh - sh) // 2))
    return np.asarray(canvas)


def _panel_layers(shots: list, w: int, h: int):
    """Full-frame RGBA layers: soft shadow + dark bezel + screenshot, one per screenshot."""
    from PIL import Image, ImageDraw, ImageFilter

    if w >= h:  # wall display on the left
        bx, by, bw, bh = int(w * 0.035), int(h * 0.12), int(w * 0.57), int(h * 0.70)
    else:  # vertical video: display across the top
        bx, by, bw, bh = int(w * 0.05), int(h * 0.07), int(w * 0.90), int(h * 0.40)
    bez = max(6, w // 160)
    sx, sy, sw, sh = bx + bez, by + bez, bw - 2 * bez, bh - 2 * bez
    shadow = Image.new("L", (w, h), 0)
    ImageDraw.Draw(shadow).rectangle([bx + bez, by + 2 * bez, bx + bw + bez, by + bh + 2 * bez], fill=110)
    shadow = shadow.filter(ImageFilter.GaussianBlur(bez * 2))
    layers = []
    for img in shots:
        layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        layer.putalpha(shadow)
        ImageDraw.Draw(layer).rounded_rectangle([bx, by, bx + bw, by + bh], radius=bez, fill=(24, 24, 27, 255))
        layer.paste(Image.fromarray(_fit(img, sw, sh)), (sx, sy))
        a = np.asarray(layer).astype(np.float32)
        layers.append((a[..., :3], a[..., 3:] / 255.0))
    pad = bez * 6
    rect = (max(0, bx - pad), max(0, by - pad), min(w, bx + bw + pad), min(h, by + bh + pad))
    return layers, rect


def _full_layers(shots: list, w: int, h: int) -> list:
    """Each screenshot fitted to the whole frame, as a PIL image (for the push-in)."""
    from PIL import Image

    return [Image.fromarray(_fit(img, w, h)) for img in shots]


def _pushed(img, w: int, h: int, zoom: float) -> np.ndarray:
    """Centre crop of `img` zoomed by `zoom`, back at w x h."""
    from PIL import Image

    cw, ch = w / zoom, h / zoom
    x0, y0 = (w - cw) / 2, (h - ch) / 2
    return np.asarray(img.resize((w, h), Image.BILINEAR, box=(x0, y0, x0 + cw, y0 + ch))).astype(np.float32)


def _composite(job: Job, shots: list, w: int, h: int, total: float, writer) -> str:
    """Stream composited frames to `writer`; returns the mode used."""
    from scipy import ndimage

    n = len(shots)
    # Decide the mode on a quick low-res pass (2 frames a second).
    sw, sh = 320, (320 * h // w) // 2 * 2
    samples = [_green_box(f, 0.012) is not None for f in _read_frames(job.video, sw, sh, f"fps=2,scale={sw}:{sh}")]
    mode = "green" if samples and sum(samples) >= max(1, 0.15 * len(samples)) else (
        "panel" if wants_presenter(job.spec.prompt) else "full")

    if mode == "full":
        fulls = _full_layers(shots, w, h)
        segments = screen_schedule(job.spec, total, n, screen_start(job.spec, total))
        fade, xf, push = 0.5, 0.4, 0.05
        for i, frame in enumerate(_read_frames(job.video, w, h)):
            t = i / FPS
            seg = _segment_at(segments, t)
            if seg is None:
                writer.write(frame.tobytes())
                continue
            span = max(0.5, seg["end"] - seg["start"])
            into = t - seg["start"]
            shot = _pushed(fulls[seg["k"]], w, h, 1 + push * min(1.0, into / span))
            if seg["prev"] is not None and into < xf:  # cross-fade from the previous screenshot
                prev = _pushed(fulls[seg["prev"]], w, h, 1 + push)
                c = into / xf
                shot = prev * (1 - c) + shot * c
            a = _window_alpha(seg, t, total, fade)
            out = frame.astype(np.float32) * (1 - a) + shot * a
            writer.write(np.clip(out, 0, 255).astype(np.uint8).tobytes())
        return mode

    if mode == "panel":
        layers, (x0, y0, x1, y1) = _panel_layers(shots, w, h)
        segments = screen_schedule(job.spec, total, n, min(0.5, total * 0.05))
        fade, xf = 0.45, 0.35
        for i, frame in enumerate(_read_frames(job.video, w, h)):
            t = i / FPS
            seg = _segment_at(segments, t)
            a = _window_alpha(seg, t, total, fade) if seg else 0.0
            if a <= 0:
                writer.write(frame.tobytes())
                continue
            k = seg["k"]
            out = frame.copy()
            region = out[y0:y1, x0:x1].astype(np.float32)
            rgb, al = layers[k][0][y0:y1, x0:x1], layers[k][1][y0:y1, x0:x1] * a
            region = region * (1 - al) + rgb * al
            into = t - seg["start"]  # cross-fade from the previous screenshot
            if seg["prev"] is not None and into < xf:
                c = 1 - into / xf
                p = seg["prev"]
                rgb, al = layers[p][0][y0:y1, x0:x1], layers[p][1][y0:y1, x0:x1] * a * c
                region = region * (1 - al) + rgb * al
            out[y0:y1, x0:x1] = np.clip(region, 0, 255).astype(np.uint8)
            writer.write(out.tobytes())
        return mode

    # green mode: key the current screenshot into the green area of every frame
    green_times = [i / 2 for i, s in enumerate(samples) if s]
    g0, g1 = green_times[0], green_times[-1] + 0.5
    prev = None
    for i, frame in enumerate(_read_frames(job.video, w, h)):
        t = i / FPS
        box = _green_box(frame, 0.004)
        if box is None:
            prev = None
            writer.write(frame.tobytes())
            continue
        if prev is not None:  # steady the box a little between frames
            box = tuple(int(0.5 * a + 0.5 * b) for a, b in zip(box, prev))
        prev = box
        bx0, by0, bx1, by1 = box
        k = min(n - 1, max(0, int(n * (t - g0) / max(0.5, g1 - g0))))
        out = frame.copy()
        sub = out[by0:by1, bx0:bx1]
        mask = ndimage.binary_dilation(_green(sub), iterations=2)
        shot = _fit(shots[k], bx1 - bx0, by1 - by0)
        sub[mask] = shot[mask]
        # remove green spill on the edges around the screen
        s16 = sub.astype(np.int16)
        cap = np.maximum(s16[..., 0], s16[..., 2]) + 20
        spill = (~mask) & (s16[..., 1] > cap)
        sub[..., 1][spill] = np.minimum(cap[spill], 255).astype(np.uint8)
        writer.write(out.tobytes())
    return mode


def postprocess(job: Job) -> None:
    """Put the real screenshots into the video and clean up the audio. Never fatal:
    if anything fails, the plain generated video is kept."""
    from PIL import Image

    spec = job.spec
    try:
        upscale(job)
    except Exception as e:  # noqa: BLE001
        log.exception("job %s: upscale error: %s", job.id, e)
    shots = []
    for n, img in enumerate(spec.images):
        if img.role == "screen":
            try:
                shots.append(Image.open(image_path(job, n, img)).convert("RGB"))
            except Exception as e:  # noqa: BLE001
                log.warning("job %s: bad screenshot %d: %s", job.id, n, e)
    audio = ("highpass=f=70,afftdn=nf=-28,acompressor=threshold=-20dB:ratio=2.5:attack=8:release=120,"
             "loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000")
    out = job.dir / "post.mp4"
    errlog = job.dir / "post.log"
    try:
        if not shots:
            cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", str(job.video), "-map", "0:v", "-map", "0:a",
                   "-af", audio, "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(out)]
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
            ok, mode = r.returncode == 0, "audio only"
            if not ok:
                errlog.write_text(r.stderr[-3000:])
        else:
            w, h, dur = _probe(job.video)
            total = dur or frames_for(spec.durationSeconds) / FPS
            with open(errlog, "w") as ef:
                enc = subprocess.Popen(
                    ["ffmpeg", "-y", "-loglevel", "error",
                     "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(FPS), "-i", "-",
                     "-i", str(job.video), "-map", "0:v", "-map", "1:a", "-af", audio,
                     "-c:v", "libx264", "-preset", "fast", "-crf", "17", "-pix_fmt", "yuv420p",
                     "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", str(out)],
                    stdin=subprocess.PIPE, stderr=ef)
                try:
                    mode = _composite(job, shots, w, h, total, enc.stdin)
                finally:
                    enc.stdin.close()  # type: ignore[union-attr]
                    ok = enc.wait(timeout=600) == 0
        if ok and out.exists() and out.stat().st_size > 10_000:
            out.replace(job.video)
            log.info("job %s: post-processed (%s, %d screenshot(s))", job.id, mode, len(shots))
        else:
            log.error("job %s: post-process failed: %s", job.id,
                      errlog.read_text()[-1500:] if errlog.exists() else "")
    except Exception as e:  # noqa: BLE001
        log.exception("job %s: post-process error: %s", job.id, e)
    finally:
        out.unlink(missing_ok=True)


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
        job.progress = 97
        postprocess(job)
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
        if img.role not in ("start", "end", "ref", "screen"):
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
