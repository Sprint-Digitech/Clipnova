"""
Local text-to-speech voice-over with the Kokoro model (ONNX, runs offline).

Model files live in worker/models/kokoro/ (kokoro-v1.0.onnx, voices-v1.0.bin).
Prints PROGRESS:<pct>:<msg> lines and, on success, RESULT:{"duration": <sec>}.
"""
import os
import re
import sys
import json
import argparse
import subprocess

import numpy as np

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
FFMPEG_BIN = os.path.join(PROJECT_ROOT, "bin", "ffmpeg.exe")
MODEL_DIR = os.environ.get("KOKORO_MODEL_DIR", os.path.join(SCRIPT_DIR, "models", "kokoro"))
MODEL_PATH = os.path.join(MODEL_DIR, "kokoro-v1.0.onnx")
VOICES_PATH = os.path.join(MODEL_DIR, "voices-v1.0.bin")

MAX_CHUNK_CHARS = 280
SENTENCE_PAUSE_SEC = 0.12
PARAGRAPH_PAUSE_SEC = 0.5


def log(msg):
    print(f"[VOICEOVER] {msg}", flush=True)


def report_progress(percent, message=""):
    print(f"PROGRESS:{int(percent)}:{message}", flush=True)


def split_text(text):
    """Paragraphs -> chunks of whole sentences that fit MAX_CHUNK_CHARS."""
    paragraphs = []
    for para in re.split(r"\n\s*\n|\r\n\s*\r\n", text):
        para = " ".join(para.split())
        if not para:
            continue
        sentences = [s.strip() for s in re.split(r"(?<=[.!?।])\s+", para) if s.strip()]
        chunks, current = [], ""
        for sentence in sentences:
            # Very long sentences are cut at commas / spaces
            while len(sentence) > MAX_CHUNK_CHARS:
                cut = max(sentence.rfind(",", 0, MAX_CHUNK_CHARS), sentence.rfind(" ", 0, MAX_CHUNK_CHARS))
                cut = cut if cut > 0 else MAX_CHUNK_CHARS
                if current:
                    chunks.append(current)
                    current = ""
                chunks.append(sentence[: cut + 1].strip())
                sentence = sentence[cut + 1 :].strip()
            if current and len(current) + 1 + len(sentence) > MAX_CHUNK_CHARS:
                chunks.append(current)
                current = sentence
            else:
                current = f"{current} {sentence}".strip()
        if current:
            chunks.append(current)
        if chunks:
            paragraphs.append(chunks)
    return paragraphs


def load_kokoro():
    """Kokoro on the GPU (CUDA) when onnxruntime-gpu can use it, otherwise on the CPU."""
    import onnxruntime as ort
    from kokoro_onnx import Kokoro

    if os.environ.get("VOICEOVER_DEVICE", "auto") != "cpu" and "CUDAExecutionProvider" in ort.get_available_providers():
        try:
            # Loads the CUDA / cuDNN DLLs installed by the nvidia-* pip packages
            if hasattr(ort, "preload_dlls"):
                ort.preload_dlls()
            # Every chunk has a different length; an exhaustive cuDNN search per new shape costs more
            # than it saves. Measured on a GTX 1650: HEURISTIC + max workspace is the fastest.
            ort.set_default_logger_severity(3)  # hide per-layer "fallback mode" warnings
            cuda_options = {"cudnn_conv_algo_search": "HEURISTIC", "cudnn_conv_use_max_workspace": "1"}
            session = ort.InferenceSession(
                MODEL_PATH, providers=[("CUDAExecutionProvider", cuda_options), "CPUExecutionProvider"]
            )
            if "CUDAExecutionProvider" in session.get_providers():
                log("Voice model running on GPU (CUDA)")
                return Kokoro.from_session(session, VOICES_PATH)
        except Exception as e:
            log(f"GPU not usable for the voice model, using CPU: {e}")
    session = ort.InferenceSession(MODEL_PATH, providers=["CPUExecutionProvider"])
    log("Voice model running on CPU")
    return Kokoro.from_session(session, VOICES_PATH)


def synthesize(text, voice, lang, speed):
    if not os.path.isfile(MODEL_PATH) or not os.path.isfile(VOICES_PATH):
        raise FileNotFoundError(f"Voice model files are missing in {MODEL_DIR}")

    report_progress(5, "Loading voice model")
    kokoro = load_kokoro()
    if voice not in kokoro.get_voices():
        raise ValueError(f"Unknown voice: {voice}")

    paragraphs = split_text(text)
    total = sum(len(p) for p in paragraphs)
    if total == 0:
        raise ValueError("The script is empty.")

    pieces = []
    sample_rate = 24000
    done = 0
    for p_index, chunks in enumerate(paragraphs):
        for c_index, chunk in enumerate(chunks):
            audio, sample_rate = kokoro.create(chunk, voice=voice, speed=speed, lang=lang)
            pieces.append(np.asarray(audio, dtype=np.float32))
            last_in_para = c_index == len(chunks) - 1
            pause = PARAGRAPH_PAUSE_SEC if last_in_para and p_index < len(paragraphs) - 1 else SENTENCE_PAUSE_SEC
            pieces.append(np.zeros(int(sample_rate * pause), dtype=np.float32))
            done += 1
            report_progress(10 + 80 * done / total, f"Speaking ({done}/{total})")

    return np.concatenate(pieces), sample_rate


def encode_mp3(audio, sample_rate, pitch, output_path):
    """Float PCM -> MP3 through the bundled FFmpeg; pitch > 1 raises the voice without changing its length."""
    filters = []
    if abs(pitch - 1.0) > 1e-3:
        filters.append(f"asetrate={int(sample_rate * pitch)},aresample={sample_rate},atempo={1.0 / pitch:.5f}")
    filters.append("alimiter=limit=0.95")
    cmd = [
        FFMPEG_BIN, "-y", "-nostdin", "-loglevel", "error",
        "-f", "f32le", "-ar", str(sample_rate), "-ac", "1", "-i", "-",
        "-af", ",".join(filters),
        "-c:a", "libmp3lame", "-b:a", "192k",
        output_path,
    ]
    proc = subprocess.run(cmd, input=audio.astype(np.float32).tobytes(), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg encoding failed: {proc.stderr.decode('utf-8', errors='ignore')[-500:]}")


def main():
    parser = argparse.ArgumentParser(description="Local voice-over (Kokoro)")
    parser.add_argument("--text-file", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--voice", required=True)
    parser.add_argument("--lang", default="en-us")
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--pitch", type=float, default=1.0)
    args = parser.parse_args()

    try:
        with open(args.text_file, "r", encoding="utf-8") as f:
            text = f.read()
        speed = min(1.6, max(0.6, args.speed))
        pitch = min(1.4, max(0.8, args.pitch))
        audio, sr = synthesize(text, args.voice, args.lang, speed)
        report_progress(93, "Saving MP3")
        encode_mp3(audio, sr, pitch, args.output)
        print("RESULT:" + json.dumps({"duration": round(len(audio) / sr, 2)}), flush=True)
        print("COMPLETED", flush=True)
        sys.exit(0)
    except Exception as e:
        log(f"Error: {e}")
        print(f"Voiceover error: {e}", file=sys.stderr, flush=True)
        sys.exit(1)


if __name__ == "__main__":
    main()
