import os
import sys
import numpy as np
import subprocess
from scipy.io import wavfile

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
AUDIO_DIR = os.path.join(PROJECT_ROOT, "public", "audio")
FFMPEG_BIN = os.path.join(PROJECT_ROOT, "bin", "ffmpeg.exe")

os.makedirs(AUDIO_DIR, exist_ok=True)

def generate_shutter_sfx():
    """Synthesize a crisp, realistic mechanical camera shutter click."""
    sr = 44100
    dur = 0.35
    t = np.linspace(0, dur, int(sr * dur), False)
    
    # 1. First click (mirror flip up) at t=0.02s
    c1_env = np.exp(-np.maximum(0, t - 0.02) * 90) * (t >= 0.02)
    c1 = (np.sin(2 * np.pi * 1200 * t) + np.random.normal(0, 0.4, len(t))) * c1_env
    
    # 2. Second click (shutter curtain) at t=0.10s
    c2_env = np.exp(-np.maximum(0, t - 0.10) * 60) * (t >= 0.10)
    c2 = (np.sin(2 * np.pi * 650 * t) + np.sin(2 * np.pi * 320 * t) + np.random.normal(0, 0.6, len(t))) * c2_env
    
    # 3. Third mechanical recoil at t=0.18s
    c3_env = np.exp(-np.maximum(0, t - 0.18) * 80) * (t >= 0.18)
    c3 = (np.sin(2 * np.pi * 850 * t) + np.random.normal(0, 0.3, len(t))) * c3_env
    
    sig = c1 * 0.7 + c2 * 1.0 + c3 * 0.5
    sig = sig / (np.max(np.abs(sig)) + 1e-6) * 0.9
    wav_int16 = (sig * 32767).astype(np.int16)
    
    out_path = os.path.join(AUDIO_DIR, "shutter.wav")
    wavfile.write(out_path, sr, wav_int16)
    print(f"[+] Generated shutter SFX: {out_path}")

def generate_whoosh_sfx():
    """Synthesize a smooth whoosh transition sound."""
    sr = 44100
    dur = 0.5
    t = np.linspace(0, dur, int(sr * dur), False)
    
    # Frequency sweep
    freq = 150 + 800 * np.sin(np.pi * t / dur)
    env = np.sin(np.pi * t / dur) ** 2
    noise = np.random.normal(0, 0.6, len(t))
    sig = (np.sin(2 * np.pi * freq * t) * 0.4 + noise * 0.6) * env
    sig = sig / (np.max(np.abs(sig)) + 1e-6) * 0.85
    wav_int16 = (sig * 32767).astype(np.int16)
    
    out_path = os.path.join(AUDIO_DIR, "whoosh.wav")
    wavfile.write(out_path, sr, wav_int16)
    print(f"[+] Generated whoosh SFX: {out_path}")

def generate_pop_sfx():
    """Synthesize a clean pop sound."""
    sr = 44100
    dur = 0.15
    t = np.linspace(0, dur, int(sr * dur), False)
    freq = 700 * np.exp(-t * 25)
    env = np.exp(-t * 30)
    sig = np.sin(2 * np.pi * freq * t) * env
    sig = sig / (np.max(np.abs(sig)) + 1e-6) * 0.9
    wav_int16 = (sig * 32767).astype(np.int16)
    
    out_path = os.path.join(AUDIO_DIR, "pop.wav")
    wavfile.write(out_path, sr, wav_int16)
    print(f"[+] Generated pop SFX: {out_path}")

def generate_music_track(name, chord_prog, bpm=90, style="lofi"):
    """Synthesize an authentic background music loop and convert to MP3 via FFmpeg."""
    sr = 44100
    dur = 30.0  # 30-second loop
    t = np.linspace(0, dur, int(sr * dur), False)
    audio = np.zeros(len(t))
    
    # 4 beats per chord
    seconds_per_beat = 60.0 / bpm
    chord_dur = seconds_per_beat * 4
    
    for i, chord in enumerate(chord_prog):
        t_start = i * chord_dur
        if t_start >= dur:
            break
        t_end = min(dur, t_start + chord_dur)
        mask = (t >= t_start) & (t < t_end)
        local_t = t[mask] - t_start
        
        # Envelope with smooth attack and release
        local_env = np.minimum(1.0, local_t / 0.1) * np.minimum(1.0, (chord_dur - local_t) / 0.2)
        
        # Synthesize harmonic chord frequencies
        chord_sig = np.zeros(len(local_t))
        for note_freq in chord:
            # Add fundamental + warm 2nd harmonic
            chord_sig += np.sin(2 * np.pi * note_freq * local_t) * 0.6
            chord_sig += np.sin(2 * np.pi * note_freq * 2 * local_t) * 0.2
            if style == "lofi":
                # Add sub-bass
                chord_sig += np.sin(2 * np.pi * (note_freq / 2) * local_t) * 0.4
        
        audio[mask] += chord_sig * local_env
    
    # Add subtle rhythmic beat
    beat_interval = int(sr * seconds_per_beat)
    for b in range(0, len(audio), beat_interval):
        # Soft kick drum every beat
        kick_len = min(int(sr * 0.15), len(audio) - b)
        if kick_len > 0:
            kt = np.linspace(0, 0.15, kick_len, False)
            kick = np.sin(2 * np.pi * (100 * np.exp(-kt * 30)) * kt) * np.exp(-kt * 20)
            audio[b:b+kick_len] += kick * 0.4
            
    # Normalize
    audio = audio / (np.max(np.abs(audio)) + 1e-6) * 0.8
    wav_int16 = (audio * 32767).astype(np.int16)
    
    temp_wav = os.path.join(AUDIO_DIR, f"{name}.temp.wav")
    mp3_path = os.path.join(AUDIO_DIR, f"{name}.mp3")
    wavfile.write(temp_wav, sr, wav_int16)
    
    # Convert to MP3 using FFmpeg
    subprocess.run([
        FFMPEG_BIN, "-y",
        "-i", temp_wav,
        "-codec:a", "libmp3lame",
        "-b:a", "192k",
        mp3_path
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    
    if os.path.exists(temp_wav):
        os.remove(temp_wav)
        
    print(f"[+] Generated music track: {mp3_path} (30s {style} track)")

if __name__ == "__main__":
    print("[*] Generating all audio assets in public/audio/...")
    generate_shutter_sfx()
    generate_whoosh_sfx()
    generate_pop_sfx()
    
    # 1. Deep Focus Lo-Fi (Cmaj7 -> Am7 -> Dm7 -> G7)
    generate_music_track("lofi_sample", [
        [261.63, 329.63, 392.00, 493.88],  # Cmaj7
        [220.00, 261.63, 329.63, 392.00],  # Am7
        [293.66, 349.23, 440.00, 523.25],  # Dm7
        [196.00, 246.94, 293.66, 349.23],  # G7
    ], bpm=80, style="lofi")
    
    # 2. Modern Cinematic (F -> G -> Am -> Em)
    generate_music_track("cinematic_sample", [
        [174.61, 220.00, 261.63],          # F
        [196.00, 246.94, 293.66],          # G
        [220.00, 261.63, 329.63],          # Am
        [164.81, 196.00, 246.94],          # Em
    ], bpm=95, style="cinematic")
    
    # 3. Viral Upbeat (C -> G -> Am -> F)
    generate_music_track("upbeat_sample", [
        [261.63, 329.63, 392.00],          # C
        [196.00, 246.94, 293.66],          # G
        [220.00, 261.63, 329.63],          # Am
        [174.61, 220.00, 261.63],          # F
    ], bpm=120, style="upbeat")
    
    print("[SUCCESS] All sound effects and background music tracks generated!")
