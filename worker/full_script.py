"""
Full script of a video as plain paragraphs plus timed lines (start/end of every
spoken phrase), independent of the caption segments.

  --mode original  -> spoken language as is (Hindi in Devanagari) plus a Hinglish copy
  --mode english   -> English translation (Whisper's translate task)

The captions of the project are never read or changed here.
"""
import os
import sys
import json
import argparse

from transcribe import (
    extract_audio_numpy,
    resolve_model_name,
    run_with_device_fallback,
    transliterate_to_hinglish,
    log,
    report_progress,
    LANGUAGE_NAMES,
)

# large-v3-turbo was trained for transcription only and translates poorly,
# so English uses the full large-v3 model unless overridden.
TRANSLATE_MODEL = os.environ.get("WHISPER_TRANSLATE_MODEL", "large-v3")

# A pause this long between spoken segments starts a new paragraph
PARAGRAPH_GAP_SEC = 1.5
# ...and a paragraph is also closed after this many sentences
MAX_SENTENCES_PER_PARAGRAPH = 5


def build_paragraphs(parts):
    """parts: list of (start, end, text). Returns the text split into readable paragraphs."""
    paragraphs = []
    current = []
    sentences = 0
    prev_end = None
    for start, end, text in parts:
        if not text:
            continue
        if current and (
            (prev_end is not None and start - prev_end >= PARAGRAPH_GAP_SEC)
            or sentences >= MAX_SENTENCES_PER_PARAGRAPH
        ):
            paragraphs.append(" ".join(current))
            current = []
            sentences = 0
        current.append(text)
        if text.rstrip().endswith((".", "!", "?", "।")):
            sentences += 1
        prev_end = end
    if current:
        paragraphs.append(" ".join(current))
    return "\n\n".join(paragraphs)


def build_timed_lines(parts, key, convert=None):
    """parts: list of (start, end, text). One entry per spoken phrase with its exact time."""
    lines = []
    for start, end, text in parts:
        if not text:
            continue
        lines.append({
            "start": round(float(start), 2),
            "end": round(float(end), 2),
            key: convert(text) if convert else text,
        })
    return lines


def build_script(video_path, mode, language=None):
    report_progress(5, "Extracting audio")
    audio = extract_audio_numpy(video_path)
    duration_sec = len(audio) / 16000.0

    model_name = TRANSLATE_MODEL if mode == "english" else resolve_model_name("auto")
    kwargs = {
        "beam_size": 5,
        "vad_filter": True,
        "vad_parameters": dict(min_silence_duration_ms=400, speech_pad_ms=200),
        "condition_on_previous_text": False,
    }
    if mode == "english":
        kwargs["task"] = "translate"
    if language:
        kwargs["language"] = language

    report_progress(15, f"Loading speech model ({model_name})")

    def run(model, device):
        log(f"Writing {mode} script on {device} with {model_name}...")
        report_progress(20, "Listening to the video")
        segments_gen, info = model.transcribe(audio, **kwargs)
        parts = []
        for seg in segments_gen:
            parts.append((seg.start, seg.end, seg.text.strip()))
            if duration_sec > 0:
                report_progress(min(95, 20 + int(75 * seg.end / duration_sec)), "Writing script")
        return info, parts

    info, parts = run_with_device_fallback(model_name, run)
    text = build_paragraphs(parts)

    result = {
        "mode": mode,
        "language": info.language,
        "languageName": LANGUAGE_NAMES.get(info.language, info.language.capitalize()),
        "model": model_name,
    }
    if mode == "english":
        result["english"] = text
        result["segments"] = build_timed_lines(parts, "english")
    else:
        result["original"] = text
        result["hinglish"] = transliterate_to_hinglish(text)
        segments = build_timed_lines(parts, "original")
        for seg in segments:
            seg["hinglish"] = transliterate_to_hinglish(seg["original"])
        result["segments"] = segments
    report_progress(99, "Script ready")
    return result


def main():
    parser = argparse.ArgumentParser(description="Full video script writer")
    parser.add_argument("--video-path", required=True)
    parser.add_argument("--output-json", required=True)
    parser.add_argument("--mode", choices=["original", "english"], required=True)
    parser.add_argument("--language", default=None)
    args = parser.parse_args()

    try:
        result = build_script(args.video_path, args.mode, args.language)
        with open(args.output_json, "w", encoding="utf-8") as f:
            json.dump(result, f, indent=2, ensure_ascii=False)
        print("COMPLETED", flush=True)
        sys.exit(0)
    except Exception as e:
        log(f"Error while writing script: {e}")
        print(f"Script error: {e}", file=sys.stderr, flush=True)
        sys.exit(1)


if __name__ == "__main__":
    main()
