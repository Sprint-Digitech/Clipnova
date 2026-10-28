import os
import sys
import json
import argparse
import subprocess
import numpy as np
from faster_whisper import WhisperModel

# Ensure root bin directory is found
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
FFMPEG_BIN = os.path.join(PROJECT_ROOT, "bin", "ffmpeg.exe")

def log(msg):
    print(f"[WORKER] {msg}", flush=True)

def report_progress(percent: int, message: str = ""):
    print(f"PROGRESS:{percent}:{message}", flush=True)

def extract_audio_numpy(file_path: str, sampling_rate: int = 16000) -> np.ndarray:
    """Decode video/audio to 16kHz mono float32 numpy array using bundled FFmpeg."""
    if not os.path.exists(FFMPEG_BIN):
        raise FileNotFoundError(f"FFmpeg binary not found at {FFMPEG_BIN}")

    cmd = [
        FFMPEG_BIN,
        "-y",
        "-nostdin",
        "-threads", "0",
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
    return audio

def group_words_into_segments(words, target_words_per_line=4, max_gap=0.5):
    """
    Group word-level transcription into readable short-form video caption segments
    inspired by ClipCaption.
    """
    if not words:
        return []

    segments = []
    current_segment_words = []
    seg_idx = 0

    for i, w in enumerate(words):
        word_text = w["word"].strip()
        if not word_text:
            continue

        if not current_segment_words:
            current_segment_words.append(w)
            continue

        prev_w = current_segment_words[-1]
        gap = w["start"] - prev_w["end"]

        # Check if we should split:
        # 1. We reached target words per line
        # 2. Significant pause/silence between words
        # 3. Punctuation break
        has_break_punctuation = prev_w["word"].rstrip().endswith((".", "!", "?"))
        reached_target = len(current_segment_words) >= target_words_per_line
        has_large_gap = gap >= max_gap

        if has_break_punctuation or reached_target or has_large_gap:
            # Finalize current segment
            start_t = current_segment_words[0]["start"]
            end_t = current_segment_words[-1]["end"]
            text_str = " ".join(item["word"].strip() for item in current_segment_words)
            segments.append({
                "id": f"seg_{seg_idx}",
                "index": seg_idx,
                "startTime": round(start_t, 2),
                "endTime": round(end_t, 2),
                "text": text_str,
                "enabled": True,
                "words": current_segment_words
            })
            seg_idx += 1
            current_segment_words = [w]
        else:
            current_segment_words.append(w)

    if current_segment_words:
        start_t = current_segment_words[0]["start"]
        end_t = current_segment_words[-1]["end"]
        text_str = " ".join(item["word"].strip() for item in current_segment_words)
        segments.append({
            "id": f"seg_{seg_idx}",
            "index": seg_idx,
            "startTime": round(start_t, 2),
            "endTime": round(end_t, 2),
            "text": text_str,
            "enabled": True,
            "words": current_segment_words
        })

    return segments

def transcribe_video(video_path, model_size="tiny", target_words_per_line=4):
    log(f"Extracting audio from {video_path}...")
    report_progress(10, "Extracting audio")
    audio = extract_audio_numpy(video_path)
    
    duration_sec = len(audio) / 16000.0
    log(f"Audio decoded: {duration_sec:.2f} seconds.")
    report_progress(30, f"Loading speech model ({model_size})")

    model = WhisperModel(model_size, device="cpu", compute_type="int8")
    report_progress(50, "Transcribing speech")

    log("Transcribing with local faster-whisper...")
    segments_gen, info = model.transcribe(
        audio,
        word_timestamps=True,
        vad_filter=True,
        vad_parameters=dict(min_silence_duration_ms=400)
    )

    log(f"Detected language: {info.language} ({info.language_probability:.2f})")
    report_progress(80, "Aligning word timestamps")

    raw_words = []
    word_counter = 0

    for seg in segments_gen:
        if seg.words:
            for w in seg.words:
                raw_words.append({
                    "id": f"w_{word_counter}",
                    "word": w.word.strip(),
                    "start": round(w.start, 2),
                    "end": round(w.end, 2),
                    "probability": round(w.probability, 2),
                    "enabled": True
                })
                word_counter += 1

    log(f"Extracted {len(raw_words)} words. Grouping into segments...")
    caption_segments = group_words_into_segments(raw_words, target_words_per_line=target_words_per_line)
    
    report_progress(100, "Transcription complete")
    return {
        "language": info.language,
        "languageProbability": round(info.language_probability, 2),
        "duration": round(duration_sec, 2),
        "totalWords": len(raw_words),
        "segments": caption_segments,
        "rawWords": raw_words
    }

def main():
    parser = argparse.ArgumentParser(description="Local AI Speech Transcription Worker")
    parser.add_argument("--video-path", required=True, help="Path to input video file")
    parser.add_argument("--output-json", required=True, help="Path to save transcription output JSON")
    parser.add_argument("--model-size", default="tiny", help="Whisper model size: tiny, base, small")
    parser.add_argument("--words-per-line", type=int, default=4, help="Target words per caption segment")

    args = parser.parse_args()

    try:
        result = transcribe_video(
            video_path=args.video_path,
            model_size=args.model_size,
            target_words_per_line=args.words_per_line
        )

        with open(args.output_json, "w", encoding="utf-8") as f:
            json.dump(result, f, indent=2)

        log(f"Saved results to {args.output_json}")
        print("COMPLETED", flush=True)
        sys.exit(0)
    except Exception as e:
        log(f"Error during transcription: {e}")
        import traceback
        traceback.print_exc()
        sys.exit(1)

if __name__ == "__main__":
    main()
