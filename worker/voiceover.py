"""
Local text-to-speech voice-over with the Kokoro model (ONNX, runs offline).

Model files live in worker/models/kokoro/ (kokoro-v1.0.onnx, voices-v1.0.bin).
Prints PROGRESS:<pct>:<msg> lines and, on success, RESULT:{"duration": <sec>}.

  --text-file      plain script, read top to bottom with natural pauses
  --segments-file  timed script (JSON [{start, end, text}] in seconds): every line is
                   placed at its own start time so the voice follows the video. A line
                   that does not fit before the next one starts is spoken faster.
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

    from gpu_guard import gpu_allowed

    if (
        os.environ.get("VOICEOVER_DEVICE", "auto") != "cpu"
        and "CUDAExecutionProvider" in ort.get_available_providers()
        and gpu_allowed("voice model")
    ):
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


# Same joins as misaki's EspeakG2P, the G2P Kokoro's non-English voices were trained
# with: espeak runs with tie="^" and these sounds become single phoneme tokens.
MISAKI_E2M = sorted({
    "a^ɪ": "I", "a^ʊ": "W",
    "d^z": "ʣ", "d^ʒ": "ʤ",
    "e^ɪ": "A",
    "o^ʊ": "O", "ə^ʊ": "Q",
    "s^s": "S",
    "t^s": "ʦ", "t^ʃ": "ʧ",
    "ɔ^ɪ": "Y",
}.items())

# English words inside a Hindi line, said the way Indians say them in Hinglish
# instead of with an American accent: hard retroflex t/d ("ड"), tapped r, v for w,
# pure long e/o instead of diphthongs. Applied in order to en-us espeak phonemes
# (after MISAKI_E2M, so A = eɪ, O = oʊ).
INDIAN_ENGLISH = [
    ("ɾ", "ʈ"),          # American flap in "data", "matter" -> ट
    ("t", "ʈ"), ("d", "ɖ"),
    ("θ", "t"), ("ð", "d"),
    ("ɚ", "əɾ"), ("ɝ", "əɾ"), ("ɜː", "əɾ"), ("ɜ", "ə"),
    ("ɹ", "ɾ"),
    ("æ", "ɛ"), ("ɑː", "aː"), ("ɑ", "aː"), ("ɒ", "ɔ"),
    ("A", "eː"), ("O", "oː"), ("Q", "oː"),
    ("w", "ʋ"), ("v", "ʋ"),
    ("ᵻ", "ɪ"), ("ɐ", "ə"),
]

# A run of Latin-script words (with the spaces / hyphens between them)
LATIN_RUN = re.compile(r"[A-Za-z][A-Za-z'’]*(?:[\s\-]+[A-Za-z][A-Za-z'’]*)*")

_backends = {}


def _espeak(text, lang):
    """Raw espeak phonemes in misaki's form (tie joins applied)."""
    from phonemizer.backend import EspeakBackend
    from kokoro_onnx.tokenizer import _espeak_lock

    text = text.replace("«", "“").replace("»", "”").replace("(", "«").replace(")", "»")
    with _espeak_lock:
        backend = _backends.get(lang)
        if backend is None:
            backend = EspeakBackend(
                language=lang, preserve_punctuation=True, with_stress=True,
                tie="^", language_switch="remove-flags",
            )
            _backends[lang] = backend
        out = backend.phonemize([text])
    ps = out[0].strip() if out else ""
    for old, new in MISAKI_E2M:
        ps = ps.replace(old, new)
    return ps.replace("^", "").replace("-", "").replace("«", "(").replace("»", ")")


def _indian_english(ps):
    for old, new in INDIAN_ENGLISH:
        ps = ps.replace(old, new)
    # A weak final "uh" is said as a clear "a" in Hinglish: data -> डेटा, camera -> कैमरा
    # (only on words of 3+ sounds, so "the" / "a" stay as they are)
    return re.sub(r"(?<=[^\s,.!?;:]{3})ə(?=[\s,.!?;:]|$)", "a", ps)


def to_phonemes(kokoro, text, lang):
    """
    Text -> phonemes the way Kokoro's Hindi (and other non-English) voices were trained,
    mirroring misaki.espeak.EspeakG2P. kokoro_onnx's plain espeak call made Hindi sound
    wrong: mixed lines got "(en)" / "(hi)" flags the voice spoke out, and sounds like
    ज (dʒ) / च (tʃ) came out as two tokens instead of the single ones the model learned.

    For Hindi, English words (Latin script) are phonemized separately and given an
    Indian accent, so Hinglish sounds like Hinglish and not like an American reading.
    """
    if lang != "hi":
        ps = _espeak(text, lang)
    else:
        parts = []
        pos = 0
        for m in LATIN_RUN.finditer(text):
            if text[pos:m.start()].strip():
                parts.append(_espeak(text[pos:m.start()], "hi"))
            parts.append(_indian_english(_espeak(m.group(0), "en-us")))
            pos = m.end()
        if text[pos:].strip():
            parts.append(_espeak(text[pos:], "hi"))
        ps = " ".join(p for p in parts if p)
    vocab = kokoro.tokenizer.vocab
    return "".join(p for p in ps if p in vocab).strip()


def speak(kokoro, text, voice, lang, speed):
    # English voices were trained on misaki's own English G2P; kokoro_onnx's default is closer there
    if lang.startswith("en"):
        return kokoro.create(text, voice=voice, speed=speed, lang=lang)
    phonemes = to_phonemes(kokoro, text, lang)
    if not phonemes:
        return np.zeros(0, dtype=np.float32), 24000
    return kokoro.create(phonemes, voice=voice, speed=speed, lang=lang, is_phonemes=True)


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
            audio, sample_rate = speak(kokoro, chunk, voice, lang, speed)
            pieces.append(np.asarray(audio, dtype=np.float32))
            last_in_para = c_index == len(chunks) - 1
            pause = PARAGRAPH_PAUSE_SEC if last_in_para and p_index < len(paragraphs) - 1 else SENTENCE_PAUSE_SEC
            pieces.append(np.zeros(int(sample_rate * pause), dtype=np.float32))
            done += 1
            report_progress(10 + 80 * done / total, f"Speaking ({done}/{total})")

    return np.concatenate(pieces), sample_rate


# Timed mode: how much faster than the chosen speed a line may be spoken to fit its slot
MAX_FIT_SPEED = 1.9
# The steady pace of the whole script may go up to this much faster than the chosen speed
MAX_BASE_SPEEDUP = 1.2
# The last line may run this far past its own end time
LAST_LINE_TAIL_SEC = 1.5
# Short fade so a line that still had to be cut does not click
CUT_FADE_SEC = 0.06


def trim_silence(audio, sample_rate, threshold=0.01):
    """Drop the quiet lead-in / tail Kokoro adds, so a line starts right on its time."""
    loud = np.flatnonzero(np.abs(audio) > threshold)
    if loud.size == 0:
        return audio[:0]
    pad = int(sample_rate * 0.03)
    return audio[max(0, loud[0] - pad): min(len(audio), loud[-1] + pad)]


def synthesize_timed(segments, voice, lang, speed):
    """segments: [{start, end, text}]. Returns one track with every line at its own time."""
    if not os.path.isfile(MODEL_PATH) or not os.path.isfile(VOICES_PATH):
        raise FileNotFoundError(f"Voice model files are missing in {MODEL_DIR}")

    segments = sorted(
        (s for s in segments if str(s.get("text", "")).strip()),
        key=lambda s: float(s["start"]),
    )
    if not segments:
        raise ValueError("The script is empty.")

    report_progress(5, "Loading voice model")
    kokoro = load_kokoro()
    if voice not in kokoro.get_voices():
        raise ValueError(f"Unknown voice: {voice}")

    sample_rate = 24000
    total = len(segments)
    texts, starts, slots = [], [], []
    for i, seg in enumerate(segments):
        start = max(0.0, float(seg["start"]))
        end = max(start, float(seg["end"]))
        # The line may use the silence after it, up to where the next line starts
        if i + 1 < total:
            limit = max(end, float(segments[i + 1]["start"]))
        else:
            limit = end + LAST_LINE_TAIL_SEC
        texts.append(" ".join(str(seg["text"]).split()))
        starts.append(start)
        slots.append(max(0.3, limit - start))

    # Pass 1: every line at the chosen speed, to see how long each one runs
    first = []
    for i in range(total):
        audio, sample_rate = speak(kokoro, texts[i], voice, lang, speed)
        first.append(trim_silence(np.asarray(audio, dtype=np.float32), sample_rate))
        report_progress(10 + 45 * (i + 1) / total, f"Speaking ({i + 1}/{total})")

    # One steady pace for the whole script: fast enough for most lines to fit, so only
    # a few lines need an extra push and the voice does not keep changing speed
    ratios = np.array([len(a) / sample_rate / slots[i] for i, a in enumerate(first)])
    base = speed * float(np.clip(np.percentile(ratios, 75) * 1.02, 1.0, MAX_BASE_SPEEDUP))
    if base > speed * 1.01:
        log(f"Whole script spoken at {base / speed:.2f}x the chosen speed to keep up with the video")

    placed = []  # (start_sample, audio)
    squeezed = 0
    for i in range(total):
        needed = speed * ratios[i] * 1.03
        line_speed = min(speed * MAX_FIT_SPEED, max(base, needed))
        audio = first[i]
        max_len = int(slots[i] * sample_rate)
        if line_speed > speed * 1.01:
            audio, sample_rate = speak(kokoro, texts[i], voice, lang, line_speed)
            audio = trim_silence(np.asarray(audio, dtype=np.float32), sample_rate)
        # Kokoro's speed is not proportional (pauses shrink less than words), so
        # push a little more until the line fits or the speed limit is reached
        for _ in range(4):
            if len(audio) <= max_len or line_speed >= speed * MAX_FIT_SPEED - 1e-6:
                break
            line_speed = min(speed * MAX_FIT_SPEED, line_speed * (len(audio) / max_len) * 1.04)
            audio, sample_rate = speak(kokoro, texts[i], voice, lang, line_speed)
            audio = trim_silence(np.asarray(audio, dtype=np.float32), sample_rate)
        if line_speed > base * 1.01:
            squeezed += 1
        if len(audio) > max_len:
            log(f"Line {i + 1} is too long for its {slots[i]:.1f}s slot even when spoken fast; its end is cut")
            audio = audio[:max_len].copy()
            fade = min(len(audio), int(CUT_FADE_SEC * sample_rate))
            if fade:
                audio[-fade:] *= np.linspace(1.0, 0.0, fade, dtype=np.float32)

        placed.append((int(round(starts[i] * sample_rate)), audio))
        report_progress(55 + 35 * (i + 1) / total, f"Fitting to the video ({i + 1}/{total})")

    length = max(pos + len(a) for pos, a in placed)
    length = max(length, int(round(float(segments[-1]["end"]) * sample_rate)))
    track = np.zeros(length, dtype=np.float32)
    for pos, a in placed:
        track[pos: pos + len(a)] += a
    if squeezed:
        log(f"{squeezed} of {total} lines were spoken faster to stay on time")
    return track, sample_rate, squeezed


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
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--text-file")
    source.add_argument("--segments-file")
    parser.add_argument("--output", required=True)
    parser.add_argument("--voice", required=True)
    parser.add_argument("--lang", default="en-us")
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--pitch", type=float, default=1.0)
    args = parser.parse_args()

    try:
        speed = min(1.6, max(0.6, args.speed))
        pitch = min(1.4, max(0.8, args.pitch))
        squeezed = 0
        if args.segments_file:
            with open(args.segments_file, "r", encoding="utf-8") as f:
                segments = json.load(f)
            audio, sr, squeezed = synthesize_timed(segments, args.voice, args.lang, speed)
        else:
            with open(args.text_file, "r", encoding="utf-8") as f:
                text = f.read()
            audio, sr = synthesize(text, args.voice, args.lang, speed)
        report_progress(93, "Saving MP3")
        encode_mp3(audio, sr, pitch, args.output)
        print("RESULT:" + json.dumps({"duration": round(len(audio) / sr, 2), "squeezed": squeezed}), flush=True)
        print("COMPLETED", flush=True)
        sys.exit(0)
    except Exception as e:
        log(f"Error: {e}")
        print(f"Voiceover error: {e}", file=sys.stderr, flush=True)
        sys.exit(1)


if __name__ == "__main__":
    main()
