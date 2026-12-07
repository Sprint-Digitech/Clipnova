"""
Audio clean-up worker for the editor's "Vocal remover" and "Reduce noise" tools.

Produces a processed copy of the source video's audio on the SOURCE timeline
(same length, no trim/speed applied). The editor preview plays this file in
place of the video's own audio, and the render worker mixes it into the export.

  Vocal remover : UVR MDX-Net (Inst HQ 3) ONNX model -> instrumental / background
  Reduce noise  : FFmpeg FFT denoiser (afftdn) with noise tracking
"""
import os
import sys
import argparse
import subprocess
import tempfile
import urllib.request

import numpy as np

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
FFMPEG_BIN = os.environ.get("FFMPEG_PATH") or os.path.join(PROJECT_ROOT, "bin", "ffmpeg.exe")
if not os.path.isabs(FFMPEG_BIN):
    FFMPEG_BIN = os.path.abspath(os.path.join(PROJECT_ROOT, FFMPEG_BIN))
FFPROBE_BIN = os.environ.get("FFPROBE_PATH") or os.path.join(PROJECT_ROOT, "bin", "ffprobe.exe")
if not os.path.isabs(FFPROBE_BIN):
    FFPROBE_BIN = os.path.abspath(os.path.join(PROJECT_ROOT, FFPROBE_BIN))

MODELS_DIR = os.path.join(SCRIPT_DIR, "models")
MDX_MODEL_NAME = "UVR-MDX-NET-Inst_HQ_3.onnx"
MDX_MODEL_URL = (
    "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/" + MDX_MODEL_NAME
)

# MDX-Net Inst HQ 3 parameters (from the UVR model registry)
SAMPLE_RATE = 44100
N_FFT = 6144
HOP = 1024
DIM_F = 3072
DIM_T = 256
COMPENSATE = 1.022

# afftdn noise reduction amount (dB) per strength
NOISE_LEVELS = {"low": 8, "medium": 14, "high": 24}


def log(msg):
    print(f"[AUDIO_FX] {msg}", flush=True)


def report_progress(percent: int, message: str = ""):
    print(f"PROGRESS:{int(percent)}:{message}", flush=True)


def run_ffmpeg(args):
    res = subprocess.run(
        [FFMPEG_BIN, "-y", "-nostdin", "-hide_banner", "-loglevel", "error", *args],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if res.returncode != 0:
        raise RuntimeError(f"FFmpeg failed: {res.stderr.strip()[-600:]}")


def has_audio_stream(path):
    res = subprocess.run(
        [FFPROBE_BIN, "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", path],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    return res.returncode == 0 and res.stdout.strip() != ""


# ---------------------------------------------------------------------------
# STFT / iSTFT matching torch.stft(center=True, reflect pad, periodic Hann)
# ---------------------------------------------------------------------------
WINDOW = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(N_FFT) / N_FFT)).astype(np.float32)


def stft(x):
    """x: (channels, samples) -> complex (channels, bins, frames)."""
    pad = N_FFT // 2
    xp = np.pad(x, ((0, 0), (pad, pad)), mode="reflect")
    frames = 1 + (xp.shape[1] - N_FFT) // HOP
    idx = np.arange(N_FFT)[None, :] + HOP * np.arange(frames)[:, None]
    segs = xp[:, idx] * WINDOW  # (ch, frames, n_fft)
    return np.fft.rfft(segs, axis=-1).transpose(0, 2, 1)


def istft(spec, length):
    """spec: complex (channels, bins, frames) -> (channels, length)."""
    frames = spec.shape[2]
    segs = np.fft.irfft(spec.transpose(0, 2, 1), n=N_FFT, axis=-1).astype(np.float32) * WINDOW
    total = N_FFT + HOP * (frames - 1)
    out = np.zeros((spec.shape[0], total), dtype=np.float32)
    norm = np.zeros(total, dtype=np.float32)
    win_sq = WINDOW ** 2
    for f in range(frames):
        s = f * HOP
        out[:, s:s + N_FFT] += segs[:, f]
        norm[s:s + N_FFT] += win_sq
    norm[norm < 1e-8] = 1.0
    out /= norm
    pad = N_FFT // 2
    return out[:, pad:pad + length]


def ensure_model():
    os.makedirs(MODELS_DIR, exist_ok=True)
    path = os.path.join(MODELS_DIR, MDX_MODEL_NAME)
    if os.path.isfile(path) and os.path.getsize(path) > 1_000_000:
        return path
    log(f"Downloading vocal separation model to {path}")
    report_progress(8, "Downloading vocal remover model (first use only)")
    tmp = path + ".part"
    urllib.request.urlretrieve(MDX_MODEL_URL, tmp)
    os.replace(tmp, path)
    return path


def remove_vocals(mix, progress_start, progress_end):
    """mix: float32 (2, samples) at 44.1 kHz -> instrumental (2, samples)."""
    import onnxruntime as ort

    model_path = ensure_model()
    from gpu_guard import gpu_allowed

    providers = [p for p in ("CUDAExecutionProvider", "DmlExecutionProvider") if p in ort.get_available_providers()]
    if "CUDAExecutionProvider" in providers and not gpu_allowed("vocal remover"):
        providers.remove("CUDAExecutionProvider")
    providers.append("CPUExecutionProvider")
    session = ort.InferenceSession(model_path, providers=providers)
    input_name = session.get_inputs()[0].name

    n_sample = mix.shape[1]
    chunk_size = HOP * (DIM_T - 1)
    trim = N_FFT // 2
    gen_size = chunk_size - 2 * trim
    pad = gen_size - n_sample % gen_size
    mix_p = np.concatenate(
        [np.zeros((2, trim), np.float32), mix, np.zeros((2, pad), np.float32), np.zeros((2, trim), np.float32)],
        axis=1,
    )

    starts = list(range(0, n_sample + pad, gen_size))
    out_chunks = []
    for n, i in enumerate(starts):
        waves = mix_p[:, i:i + chunk_size]
        spec = stft(waves)[:, :DIM_F, :]  # (2, dim_f, dim_t)
        # (ch, re/im, f, t) -> (1, 4, f, t) ordered ch0.re, ch0.im, ch1.re, ch1.im
        model_in = np.stack([spec.real, spec.imag], axis=1).reshape(1, 4, DIM_F, DIM_T).astype(np.float32)
        pred = session.run(None, {input_name: model_in})[0].reshape(2, 2, DIM_F, DIM_T)
        full = np.zeros((2, N_FFT // 2 + 1, DIM_T), dtype=np.complex64)
        full[:, :DIM_F, :] = pred[:, 0] + 1j * pred[:, 1]
        wav = istft(full, chunk_size)
        out_chunks.append(wav[:, trim:trim + gen_size])
        pct = progress_start + (progress_end - progress_start) * (n + 1) / len(starts)
        report_progress(pct, f"Removing vocals ({n + 1}/{len(starts)})")

    result = np.concatenate(out_chunks, axis=1)[:, :n_sample] * COMPENSATE
    return np.clip(result, -1.0, 1.0)


def read_wav_float(path):
    import wave

    with wave.open(path, "rb") as w:
        channels = w.getnchannels()
        frames = w.readframes(w.getnframes())
    data = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
    data = data.reshape(-1, channels).T
    if channels == 1:
        data = np.repeat(data, 2, axis=0)
    return np.ascontiguousarray(data[:2])


def write_wav_float(path, data):
    import wave

    pcm = (np.clip(data, -1.0, 1.0).T * 32767.0).astype(np.int16)
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SAMPLE_RATE)
        w.writeframes(pcm.tobytes())


def estimate_noise_floor_db(wav_path):
    """
    Background noise level for afftdn's `nf`: the quiet moments between words.
    Uses the 10th percentile of 50 ms window loudness (after a rumble high-pass).
    """
    res = subprocess.run(
        [FFMPEG_BIN, "-v", "error", "-nostdin", "-i", wav_path, "-af", "highpass=f=70",
         "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    data = np.frombuffer(res.stdout, dtype=np.float32)
    win = 800  # 50 ms at 16 kHz
    if res.returncode != 0 or len(data) < win * 4:
        return -50.0
    frames = data[: len(data) // win * win].reshape(-1, win)
    rms = np.sqrt(np.mean(frames.astype(np.float64) ** 2, axis=1))
    rms = rms[rms > 1e-7]  # ignore digital silence
    if len(rms) == 0:
        return -80.0
    # The 10th percentile sits a few dB under the average noise level
    level = 20 * np.log10(np.percentile(rms, 10)) + 5.0
    return float(max(-80.0, min(-20.0, level)))


def process(video_path, output_path, vocal_remover, noise_reduction, noise_strength):
    if not vocal_remover and not noise_reduction:
        raise RuntimeError("Nothing to process: enable vocal remover or noise reduction")
    if not has_audio_stream(video_path):
        raise RuntimeError("This video has no audio track")

    report_progress(5, "Extracting audio")
    with tempfile.TemporaryDirectory() as tmp:
        src_wav = os.path.join(tmp, "source.wav")
        run_ffmpeg(["-i", video_path, "-vn", "-ac", "2", "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le", src_wav])
        current = src_wav

        if vocal_remover:
            report_progress(10, "Loading vocal remover")
            mix = read_wav_float(src_wav)
            if mix.shape[1] == 0:
                raise RuntimeError("The audio track is empty")
            instrumental = remove_vocals(mix, 12, 85 if noise_reduction else 92)
            inst_wav = os.path.join(tmp, "instrumental.wav")
            write_wav_float(inst_wav, instrumental)
            current = inst_wav

        filters = []
        if noise_reduction:
            nr = NOISE_LEVELS.get(noise_strength, NOISE_LEVELS["medium"])
            report_progress(88 if vocal_remover else 30, "Reducing background noise")
            nf = estimate_noise_floor_db(current)
            log(f"Estimated noise floor {nf:.1f} dBFS, reduction {nr} dB")
            # Remove rumble, then FFT denoise tuned to the measured noise floor
            filters.append("highpass=f=70")
            filters.append(f"afftdn=nr={nr}:nf={nf:.1f}")

        report_progress(94, "Encoding processed audio")
        args = ["-i", current]
        if filters:
            args += ["-af", ",".join(filters)]
        args += ["-ac", "2", "-ar", str(SAMPLE_RATE), "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", output_path]
        run_ffmpeg(args)

    report_progress(99, "Done")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--video-path", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--vocal-remover", action="store_true")
    parser.add_argument("--noise-reduction", action="store_true")
    parser.add_argument("--noise-strength", default="medium", choices=list(NOISE_LEVELS))
    args = parser.parse_args()

    try:
        process(args.video_path, args.output, args.vocal_remover, args.noise_reduction, args.noise_strength)
        print("COMPLETED", flush=True)
        sys.exit(0)
    except Exception as e:  # noqa: BLE001
        print(f"Audio processing error: {e}", file=sys.stderr, flush=True)
        try:
            if os.path.exists(args.output):
                os.remove(args.output)
        except OSError:
            pass
        sys.exit(1)


if __name__ == "__main__":
    main()
