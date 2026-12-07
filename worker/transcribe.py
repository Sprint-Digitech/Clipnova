import os
import sys
import json
import glob
import argparse
import subprocess
import numpy as np


def _register_cuda_dlls():
    """Make pip-installed CUDA libraries (nvidia-cublas-cu12, nvidia-cudnn-cu12) loadable on Windows."""
    try:
        import nvidia  # namespace package provided by the nvidia-* wheels
    except ImportError:
        return
    for base in list(getattr(nvidia, "__path__", [])):
        for dll_dir in glob.glob(os.path.join(base, "*", "bin")):
            try:
                os.add_dll_directory(dll_dir)
            except (AttributeError, OSError):
                pass
            os.environ["PATH"] = dll_dir + os.pathsep + os.environ.get("PATH", "")


_register_cuda_dlls()

from faster_whisper import WhisperModel  # noqa: E402  (must load after the DLL paths)
from gpu_guard import gpu_allowed  # noqa: E402

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
FFMPEG_BIN = os.path.join(PROJECT_ROOT, "bin", "ffmpeg.exe")

# Best accuracy for Hindi / Hinglish / English among the models that fit a 4GB GPU.
# Override with the WHISPER_MODEL environment variable (e.g. "small" for speed).
DEFAULT_MODEL = os.environ.get("WHISPER_MODEL", "large-v3-turbo")
# "auto" tries the GPU first and falls back to the CPU; "cpu" or "cuda" forces one.
WHISPER_DEVICE = os.environ.get("WHISPER_DEVICE", "auto")

LANGUAGE_NAMES = {
    "en": "English",
    "hi": "Hindi",
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "it": "Italian",
    "pt": "Portuguese",
    "ja": "Japanese",
    "ko": "Korean",
    "zh": "Chinese",
    "ar": "Arabic",
    "ru": "Russian",
    "ur": "Urdu",
    "bn": "Bengali",
    "pa": "Punjabi",
    "mr": "Marathi",
    "ta": "Tamil",
    "te": "Telugu",
    "gu": "Gujarati",
}


def log(msg):
    print(f"[WORKER] {msg}", flush=True)


def report_progress(percent: int, message: str = ""):
    print(f"PROGRESS:{percent}:{message}", flush=True)


def extract_audio_numpy(file_path: str, sampling_rate: int = 16000, max_duration_sec: float = None) -> np.ndarray:
    """Decode video/audio to 16kHz mono float32 numpy array using bundled FFmpeg."""
    if not os.path.exists(FFMPEG_BIN):
        raise FileNotFoundError(f"FFmpeg binary not found at {FFMPEG_BIN}")

    duration_args = ["-t", str(max_duration_sec)] if max_duration_sec else []

    cmd = [
        FFMPEG_BIN,
        "-y",
        "-nostdin",
        "-threads", "0",
        *duration_args,
        "-i", file_path,
        "-f", "s16le",
        "-ac", "1",
        "-acodec", "pcm_s16le",
        "-ar", str(sampling_rate),
        "-"
    ]
    process = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if process.returncode != 0:
        raise RuntimeError(f"FFmpeg audio extraction failed: {process.stderr.decode('utf-8', errors='ignore')}")

    audio = np.frombuffer(process.stdout, np.int16).flatten().astype(np.float32) / 32768.0
    if audio.size == 0:
        raise RuntimeError("The video has no audio track to transcribe.")
    return audio


def resolve_model_name(model_size: str) -> str:
    if not model_size or model_size == "auto":
        return DEFAULT_MODEL
    return model_size


def load_model(model_name: str, device: str):
    if device == "cuda":
        return WhisperModel(model_name, device="cuda", compute_type="int8_float16")
    return WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=os.cpu_count() or 4)


def run_with_device_fallback(model_name: str, fn):
    """
    Run fn(model) on the GPU when available, otherwise (or if CUDA fails at any
    point, e.g. missing DLLs or out of memory) rerun it on the CPU.
    """
    devices = ["cuda", "cpu"] if WHISPER_DEVICE == "auto" else [WHISPER_DEVICE]
    if "cuda" in devices and len(devices) > 1 and not gpu_allowed("Whisper"):
        devices = ["cpu"]
    last_error = None
    for device in devices:
        try:
            log(f"Loading Whisper model '{model_name}' on {device}...")
            model = load_model(model_name, device)
            return fn(model, device)
        except Exception as e:  # CUDA problems surface lazily during decoding
            last_error = e
            if device == "cuda" and len(devices) > 1:
                log(f"GPU transcription unavailable ({e}); falling back to CPU.")
                continue
            raise
    raise last_error


# ---------------------------------------------------------------------------
# Devanagari -> casual Roman script ("Hinglish")
# ---------------------------------------------------------------------------
DEVANAGARI_LANGUAGES = {"hi", "mr"}

_CONSONANTS = {
    "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n",
    "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
    "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
    "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
    "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
    "य": "y", "र": "r", "ल": "l", "ळ": "l", "व": "v",
    "श": "sh", "ष": "sh", "स": "s", "ह": "h",
    # precomposed nukta letters
    "क़": "q", "ख़": "kh", "ग़": "g", "ज़": "z", "ड़": "r", "ढ़": "rh", "फ़": "f", "य़": "y",
}
_NUKTA_FORMS = {"क": "q", "ख": "kh", "ग": "g", "ज": "z", "ड": "r", "ढ": "rh", "फ": "f", "य": "y"}
_INDEPENDENT_VOWELS = {
    "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ऋ": "ri",
    "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o", "ऍ": "e",
}
# vowel sign -> (open/final spelling, closed-syllable spelling)
_MATRAS = {
    "ा": ("a", "aa"), "ि": ("i", "i"), "ी": ("i", "ee"), "ु": ("u", "u"), "ू": ("u", "oo"),
    "ृ": ("ri", "ri"), "े": ("e", "e"), "ै": ("ai", "ai"), "ो": ("o", "o"), "ौ": ("au", "au"),
    "ॉ": ("o", "o"), "ॅ": ("e", "e"),
}
_VIRAMA = "्"
_NUKTA = "़"
_ANUSVARA = {"ं", "ँ"}
_VISARGA = "ः"
_LABIALS = ("p", "ph", "b", "bh", "m")


def _parse_aksharas(word: str):
    """Split a Devanagari word into units: {cons, vowel, matra, nasal, independent}."""
    units = []
    i = 0
    while i < len(word):
        ch = word[i]
        if ch in _CONSONANTS:
            cons = _CONSONANTS[ch]
            i += 1
            if i < len(word) and word[i] == _NUKTA:
                cons = _NUKTA_FORMS.get(ch, cons)
                i += 1
            unit = {"cons": cons, "matra": None, "virama": False, "nasal": False, "visarga": False, "independent": None}
            if i < len(word) and word[i] in _MATRAS:
                unit["matra"] = word[i]
                i += 1
            elif i < len(word) and word[i] == _VIRAMA:
                unit["virama"] = True
                i += 1
            units.append(unit)
        elif ch in _INDEPENDENT_VOWELS:
            units.append({"cons": "", "matra": None, "virama": False, "nasal": False, "visarga": False, "independent": ch})
            i += 1
        elif ch in _ANUSVARA and units:
            units[-1]["nasal"] = True
            i += 1
        elif ch == _VISARGA and units:
            units[-1]["visarga"] = True
            i += 1
        else:
            # Unknown mark: keep it literally as its own unit
            units.append({"literal": ch})
            i += 1
    return units


def _has_vowel(unit) -> bool:
    if "literal" in unit:
        return False
    return unit["independent"] is not None or unit["matra"] is not None or unit.get("schwa", False)


def _hinglish_word(word: str) -> str:
    units = _parse_aksharas(word)
    if not units:
        return word

    # Every consonant without a vowel sign or virama carries an inherent "a"
    for u in units:
        if "literal" not in u:
            u["schwa"] = bool(u["cons"]) and u["matra"] is None and not u["virama"]

    # Schwa deletion (Hindi): drop the final inherent vowel ...
    last = units[-1]
    if len(units) > 1 and last.get("schwa") and not last["nasal"]:
        last["schwa"] = False
    # ... and medial ones in a V C(a) C V context, scanning right to left
    for idx in range(len(units) - 2, 0, -1):
        u = units[idx]
        if not u.get("schwa") or u["nasal"] or u["visarga"]:
            continue
        prev_u, next_u = units[idx - 1], units[idx + 1]
        # Keep it after a nasal (ज़िंदगी -> zindagi) to avoid a three-consonant cluster
        if prev_u.get("nasal") or prev_u.get("visarga"):
            continue
        if _has_vowel(prev_u) and next_u.get("cons") and _has_vowel(next_u):
            u["schwa"] = False

    out = []
    for idx, u in enumerate(units):
        if "literal" in u:
            out.append(u["literal"])
            continue
        nxt = units[idx + 1] if idx + 1 < len(units) else None
        # A syllable is "closed" when the next consonant has no vowel of its own
        closed = nxt is not None and nxt.get("cons") and not _has_vowel(nxt)
        is_last = nxt is None

        out.append(u["cons"])
        if u["independent"]:
            vowel = _INDEPENDENT_VOWELS[u["independent"]]
            if is_last and vowel in ("aa", "ee", "oo"):
                vowel = vowel[0]
            out.append(vowel)
        elif u["matra"]:
            open_form, closed_form = _MATRAS[u["matra"]]
            out.append(closed_form if closed else open_form)
        elif u.get("schwa"):
            out.append("a")

        if u["nasal"]:
            following = nxt.get("cons", "") if nxt else ""
            out.append("m" if following.startswith(_LABIALS) else "n")
        if u["visarga"]:
            out.append("h")
    return "".join(out).replace("chchh", "chh")


# Very common words whose everyday Hinglish spelling differs from the regular rules
_COMMON_WORDS = {
    "में": "mein", "मैं": "main", "नहीं": "nahi", "हूँ": "hoon", "हूं": "hoon",
    "यह": "yeh", "वह": "woh", "ये": "ye", "वो": "wo", "कहीं": "kahin", "हैं": "hain",
}


def _convert_token(token: str) -> str:
    return _COMMON_WORDS.get(token) or _hinglish_word(token)


def transliterate_to_hinglish(text: str) -> str:
    """Convert Devanagari text (Hindi/Marathi) to casual Roman script; other text is kept as is."""
    if not any("ऀ" <= char <= "ॿ" for char in text):
        return text
    try:
        out = []
        token = ""
        for ch in text:
            if "ऀ" <= ch <= "ॣ" or "॰" <= ch <= "ॿ":
                token += ch
                continue
            if token:
                out.append(_convert_token(token))
                token = ""
            out.append("." if ch in ("।", "॥") else ch)
        if token:
            out.append(_convert_token(token))
        return "".join(out)
    except Exception:
        return text


# ---------------------------------------------------------------------------
# Caption grouping
# ---------------------------------------------------------------------------
def group_words_into_segments(words, target_words_per_line=4, max_gap=0.5):
    """Group word-level transcription into readable short-form video caption segments."""
    segments = []
    current = []

    def flush():
        if not current:
            return
        segments.append({
            "id": f"seg_{len(segments)}",
            "index": len(segments),
            "startTime": round(current[0]["start"], 2),
            "endTime": round(current[-1]["end"], 2),
            "text": " ".join(item["word"].strip() for item in current),
            "enabled": True,
            "words": list(current),
        })

    for w in words:
        if not w["word"].strip():
            continue
        if current:
            prev = current[-1]["word"].rstrip()
            gap = w["start"] - current[-1]["end"]
            ends_sentence = prev.endswith((".", "!", "?", "।"))
            # Clause breaks read better as line breaks once the line has some words
            ends_clause = prev.endswith((",", ";", ":")) and len(current) >= 2
            if ends_sentence or ends_clause or len(current) >= target_words_per_line or gap >= max_gap:
                flush()
                current = []
        current.append(w)
    flush()
    return segments


def detect_language_only(video_path, model_size="auto"):
    model_name = resolve_model_name(model_size)
    log(f"Extracting preview audio for language detection from {video_path}...")
    audio = extract_audio_numpy(video_path, max_duration_sec=30)

    def detect(model, device):
        detected_lang, prob, _all = model.detect_language(audio)
        return detected_lang, float(prob)

    detected_lang, prob = run_with_device_fallback(model_name, detect)
    prob_val = round(prob, 2)
    log(f"Detected language: {detected_lang} ({LANGUAGE_NAMES.get(detected_lang, detected_lang)}) with prob {prob_val}")
    return {
        "language": detected_lang,
        "languageName": LANGUAGE_NAMES.get(detected_lang, detected_lang.capitalize()),
        "probability": prob_val,
        "isNonLatin": detected_lang in ["hi", "ja", "ko", "zh", "ar", "ru", "ur", "bn", "pa", "mr", "ta", "te", "gu"]
    }


# No real word lasts this long. When Whisper reports one, it has skipped the speech in
# that stretch and stretched a single word over it (seen: one word across 12-14s).
LONG_WORD_SEC = 2.0
# How long a word that is followed by a pause is kept on screen
PAUSED_WORD_SEC = 1.0


def repair_skipped_speech(model, audio, words, language):
    """
    words: [(word, start, end, probability)]. Every word longer than LONG_WORD_SEC is
    transcribed again on its own window (where Whisper does hear the speech) and
    replaced by the words found there. Without this the caption of that word stays on
    screen for the whole stretch and everything said in it is missing.
    """
    kwargs = {
        "word_timestamps": True,
        "beam_size": 5,
        "vad_filter": False,
        "condition_on_previous_text": False,
    }
    if language:
        kwargs["language"] = language

    repaired = 0
    # A second pass catches a long word left inside a window that was just re-checked
    for _ in range(2):
        out = []
        changed = False
        for word, start, end, prob in words:
            if end - start <= LONG_WORD_SEC:
                out.append((word, start, end, prob))
                continue
            window = audio[int(start * 16000): int(end * 16000)]
            found = []
            try:
                segs, _ = model.transcribe(window, **kwargs)
                for seg in segs:
                    for w in seg.words or []:
                        if w.word.strip():
                            found.append((w.word, start + w.start, min(end, start + w.end), w.probability))
            except Exception as e:
                log(f"Could not re-check {start:.1f}-{end:.1f}s: {e}")
            if len(found) > 1:
                out.extend(found)
                repaired += 1
                changed = True
            else:
                out.append((word, start, end, prob))
        words = out
        if not changed:
            break

    # Still too long: a pause after the word (music, silence). End the word early so its
    # caption is not left on screen through the pause.
    words = [(w, s, min(e, s + PAUSED_WORD_SEC), p) for w, s, e, p in words]
    if repaired:
        log(f"Recovered speech Whisper had skipped in {repaired} place(s)")
    return words


def transcribe_video(video_path, model_size="auto", target_words_per_line=4, language=None, show_in_english_letters=False):
    model_name = resolve_model_name(model_size)
    log(f"Extracting audio from {video_path}...")
    report_progress(10, "Extracting audio")
    audio = extract_audio_numpy(video_path)

    duration_sec = len(audio) / 16000.0
    log(f"Audio decoded: {duration_sec:.2f} seconds.")
    report_progress(20, f"Loading speech model ({model_name})")

    transcribe_kwargs = {
        "word_timestamps": True,
        "beam_size": 5,
        "vad_filter": True,
        "vad_parameters": dict(min_silence_duration_ms=400, speech_pad_ms=200),
        # Avoid the repeated-phrase loops Whisper can fall into on music/noise
        "condition_on_previous_text": False,
    }
    if language:
        transcribe_kwargs["language"] = language

    def run(model, device):
        log(f"Transcribing on {device} (lang={language or 'auto'})...")
        report_progress(25, "Transcribing speech")
        segments_gen, info = model.transcribe(audio, **transcribe_kwargs)
        words = []
        for seg in segments_gen:
            for w in seg.words or []:
                words.append((w.word, w.start, w.end, w.probability))
            if duration_sec > 0:
                report_progress(min(92, 25 + int(67 * seg.end / duration_sec)), "Transcribing speech")
        words = repair_skipped_speech(model, audio, words, language or info.language)
        return info, words

    info, words = run_with_device_fallback(model_name, run)

    detected_lang = info.language
    log(f"Active language: {detected_lang} ({info.language_probability:.2f})")
    transliterate = show_in_english_letters and (detected_lang in DEVANAGARI_LANGUAGES or language in DEVANAGARI_LANGUAGES)

    raw_words = []
    for text, start, end, probability in words:
        word_clean = text.strip()
        if transliterate:
            word_clean = transliterate_to_hinglish(word_clean)
        if not word_clean:
            continue
        raw_words.append({
            "id": f"w_{len(raw_words)}",
            "word": word_clean,
            "start": round(start, 2),
            "end": round(max(end, start + 0.01), 2),
            "probability": round(probability, 2),
            "enabled": True
        })

    log(f"Extracted {len(raw_words)} words. Grouping into segments...")
    caption_segments = group_words_into_segments(raw_words, target_words_per_line=target_words_per_line)

    report_progress(98, "Transcription complete")
    return {
        "language": detected_lang,
        "languageName": LANGUAGE_NAMES.get(detected_lang, detected_lang.capitalize()),
        "languageProbability": round(info.language_probability, 2),
        "model": model_name,
        "duration": round(duration_sec, 2),
        "totalWords": len(raw_words),
        "segments": caption_segments,
        "rawWords": raw_words
    }


def main():
    parser = argparse.ArgumentParser(description="Local AI Speech Transcription Worker")
    parser.add_argument("--video-path", required=True, help="Path to input video file")
    parser.add_argument("--output-json", required=True, help="Path to save transcription output JSON")
    parser.add_argument("--model-size", default="auto", help=f"Whisper model; 'auto' uses {DEFAULT_MODEL}")
    parser.add_argument("--words-per-line", type=int, default=4, help="Target words per caption segment")
    parser.add_argument("--language", default=None, help="Explicit language code")
    parser.add_argument("--show-in-english-letters", action="store_true", help="Transliterate Devanagari to Hinglish Latin letters")
    parser.add_argument("--detect-language-only", action="store_true", help="Only detect language and exit")

    args = parser.parse_args()

    try:
        if args.detect_language_only:
            result = detect_language_only(video_path=args.video_path, model_size=args.model_size)
        else:
            result = transcribe_video(
                video_path=args.video_path,
                model_size=args.model_size,
                target_words_per_line=args.words_per_line,
                language=args.language,
                show_in_english_letters=args.show_in_english_letters
            )

        with open(args.output_json, "w", encoding="utf-8") as f:
            json.dump(result, f, indent=2, ensure_ascii=False)

        log(f"Saved results to {args.output_json}")
        print("COMPLETED", flush=True)
        sys.exit(0)
    except Exception as e:
        log(f"Error during worker run: {e}")
        print(f"Transcription error: {e}", file=sys.stderr, flush=True)
        import traceback
        traceback.print_exc()
        sys.exit(1)


if __name__ == "__main__":
    main()
