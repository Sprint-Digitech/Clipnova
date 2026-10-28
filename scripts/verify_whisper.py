import os
import sys
import json
import subprocess
import numpy as np
from faster_whisper import WhisperModel

FFMPEG_BIN = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "bin", "ffmpeg.exe"))

def load_audio_ffmpeg(file_path: str, sampling_rate: int = 16000) -> np.ndarray:
    """Decode any video/audio file into a 16kHz mono float32 numpy array using FFmpeg."""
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
        raise RuntimeError(f"FFmpeg audio extraction error: {process.stderr.decode('utf-8', errors='ignore')}")
    audio = np.frombuffer(process.stdout, np.int16).flatten().astype(np.float32) / 32768.0
    return audio

def verify_whisper_local():
    wav_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "test_speech.wav"))
    assert os.path.exists(wav_path), f"Audio file not found: {wav_path}"
    assert os.path.exists(FFMPEG_BIN), f"FFmpeg not found: {FFMPEG_BIN}"
    
    print(f"[*] Testing local faster-whisper on {wav_path}...")
    print("[*] Decoding audio using verified local FFmpeg binary to 16kHz float32 numpy array...")
    audio_data = load_audio_ffmpeg(wav_path)
    print(f"[+] Decoded {len(audio_data)} audio samples ({len(audio_data)/16000:.2f}s)")
    
    print("[*] Loading 'tiny' model locally on CPU...")
    model = WhisperModel("tiny", device="cpu", compute_type="int8")
    
    print("[*] Running local transcription with word_timestamps=True on audio numpy array...")
    segments, info = model.transcribe(audio_data, word_timestamps=True)
    
    print(f"[+] Detected language: '{info.language}' with probability {info.language_probability:.2f}")
    
    words_collected = []
    for segment in segments:
        print(f"    Segment [{segment.start:.2f}s -> {segment.end:.2f}s]: \"{segment.text.strip()}\"")
        if segment.words:
            for w in segment.words:
                words_collected.append({
                    "word": w.word,
                    "start": round(w.start, 2),
                    "end": round(w.end, 2),
                    "probability": round(w.probability, 2)
                })
                print(f"      Word: '{w.word}' ({w.start:.2f}s - {w.end:.2f}s, prob: {w.probability:.2f})")
                
    assert len(words_collected) > 0, "No words transcribed!"
    print(f"\n[SUCCESS] Local transcription succeeded with {len(words_collected)} words extracted with timestamps!")
    
    # Save test output
    output_json = os.path.join(os.path.dirname(__file__), "test_transcription_result.json")
    with open(output_json, "w", encoding="utf-8") as f:
        json.dump(words_collected, f, indent=2)
    print(f"[+] Saved sample transcription result to {output_json}")

if __name__ == "__main__":
    try:
        verify_whisper_local()
        print("\n=== ALL FASTER-WHISPER CHECKS PASSED ===")
        sys.exit(0)
    except Exception as e:
        print(f"\n[FAILURE] {e}")
        import traceback
        traceback.print_exc()
        sys.exit(1)
