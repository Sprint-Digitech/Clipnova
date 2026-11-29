# Vocalix Studio - Self-Hosted AI Video Editor

An open-source, self-hosted web-based AI video editor inspired by **ClipCaption**. Create viral 9:16 vertical and 16:9 landscape short-form videos with word-level animated subtitles, hook openers, custom typography presets, audio mixing, and high-definition MP4 rendering—**100% locally with zero paid APIs or cloud dependencies**.

---

## Key Features

1. **User Authentication & Studio Dashboard**:
   - Secure account registration, bcrypt password hashing, and HttpOnly session cookies.
   - Project management: create and delete projects with automatic media cleanup (source video, thumbnail and rendered exports). The aspect ratio (`9:16`, `16:9`, `1:1`) is detected from the uploaded video.
2. **Video Upload & Analysis**:
   - Up to 500MB video uploads with MIME validation and path-traversal security.
   - Automatic metadata extraction (`ffprobe`) for resolution, frame rate, duration, and audio detection.
   - High-quality video poster thumbnail extraction (`ffmpeg`).
3. **Local AI Speech Recognition**:
   - Powered by open-source `faster-whisper` (CTranslate2 Whisper) with the `large-v3-turbo` model, which handles Hindi, English and mixed Hinglish speech.
   - Optional "Show in English letters" mode writes Hindi/Marathi words in Roman script (e.g. `कितने दिन बाद` → `kitne din baad`) while keeping English words as spoken.
   - Generates high-precision word-level timestamps (`start`, `end`, `probability`).
   - Automatic sentence and pause-based segment grouping with customizable target words per line (default: 4 words/line).
4. **Interactive Word-Level Subtitle Editor**:
   - Click any word pill to edit text or timestamps inline.
   - Split subtitle lines on gaps or words.
   - Merge adjacent subtitle segments with one click.
   - Enable/disable individual words or entire subtitle lines.
5. **Caption Styling & Typography Presets**:
   - Curated presets: *Outline Depth*, *Editorial Depth*, *Pixel Depth*, *Flank Minimal*, *Neon Glow*.
   - Fine adjustments: Overall size, font size, outline width, text case (`Auto`, `UPPERCASE`, `lowercase`, `Title`, `Sentence`), custom text colors, highlight colors, and outline colors.
   - Vertical alignment (Top, Center, Bottom) and direct click-and-drag positioning over the preview canvas.
6. **Viral Hook Opener**:
   - Scroll-stopping opener templates: *Knockout*, *Press*, *Prompt*, *Flicker*.
   - Customizable hook headline text.
   - *Snappy Start* toggle (skips initial silence).
   - *Shutter Sound* toggle (plays camera shutter SFX as hook lands).
7. **Audio Mixing & Enhancement**:
   - Royalty-free background music tracks with volume sliders.
   - Voice-aware auto-ducking (lowers background music during speech).
8. **Video Tools (Video panel)** — previewed live and rendered identically in the export:
   - *Fit / Fill* framing, *Rotate* 90°, *Flip* horizontal / vertical.
   - *Crop* with an on-video crop box and aspect presets (Free, Original, 9:16, 1:1, 4:5, 16:9).
   - *Trim* start/end and *Speed* 0.25x–4x (pitch preserved, captions stay in sync).
   - *Opacity*, *Remove color* (chroma key / green screen, WebGL preview, FFmpeg `colorkey` export).
   - *Remove logo* (mark the area on the video; FFmpeg `delogo` fills it from the surrounding pixels).
   - *Vocal remover* (UVR MDX-Net Inst HQ 3 ONNX model) and *Reduce noise* (FFT denoiser tuned to the measured noise floor). Processed in the background, cached per video and setting.
   - Clip audio *Volume* (0–200%) and *Fade in / out*.
9. **Multi-Track Synchronized Timeline**:
   - Zoomable time ruler with playhead scrubbing locked to 60fps video transport.
   - Synchronized tracks: Captions track, SFX track, and Music track.
10. **FFmpeg Video Export Engine**:
   - Compiles caption state into Advanced SubStation Alpha (`.ass`) karaoke subtitles (`{\k...}`).
   - Bakes subtitles and mixes audio tracks using `ffmpeg` with H.264 video and AAC audio encoding.
   - Live progress percentage streaming (0% - 100%) and direct one-click downloadable MP4 output.
11. **Autosave & Undo/Redo**:
    - Full undo/redo history stacks (`Ctrl+Z`, `Ctrl+Y`).
    - Debounced persistent autosave to database.

---

## Architecture Overview

```
                      ┌──────────────────────────────────────┐
                      │    Next.js 15+ App Router Frontend   │
                      │   (React 19, Tailwind CSS, Zustand)   │
                      └──────────────────┬───────────────────┘
                                         │ REST API / Session Cookie
                      ┌──────────────────▼───────────────────┐
                      │     Next.js Backend API Endpoints    │
                      │    /api/auth, /api/projects, /api/   │
                      └───────┬──────────────────────┬───────┘
                              │                      │
                 Job Dispatch │         Prisma ORM   │ Storage Service
                              ▼                      ▼
           ┌─────────────────────────────┐   ┌───────────────┐
           │     Python Background       │   │  PostgreSQL / │
           │         Subsystems          │   │  dev.db SQLite│
           ├─────────────────────────────┤   └───────────────┘
           │ 1. worker/transcribe.py     │
           │    (faster-whisper, CPU/GPU)│
           │ 2. worker/render.py         │
           │    (FFmpeg, ASS Karaoke)    │
           │ 3. worker/audio_fx.py       │
           │    (vocal remover, denoise) │
           └─────────────────────────────┘
```

---

## Development Environment & Setup

### Prerequisites
- **Node.js**: `v18.0.0` or higher (`v24.14.1` recommended)
- **Python**: `3.10` or higher (`3.13` verified)
- **FFmpeg & FFprobe** in `./bin/ffmpeg.exe` and `./bin/ffprobe.exe`. They are not stored in git (each is over GitHub's 100 MB limit); install them with:
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\setup-ffmpeg.ps1
  ```
- **Environment**: copy `.env.example` to `.env` and fill in the values (`.env` holds secrets and is not committed).

### 1. Install Node Dependencies
```bash
npm install
```

### 2. Install Python Dependencies
```bash
python -m pip install faster-whisper ctranslate2 numpy onnxruntime
# NVIDIA GPU acceleration (optional, recommended): CUDA 12 cuBLAS + cuDNN 9
python -m pip install nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*"
```

Transcription uses Whisper **large-v3-turbo** by default (about 1.6 GB, downloaded on first use into the Hugging Face cache). It runs on the GPU when available (int8/float16, fits in 4 GB VRAM) and falls back to the CPU automatically. Optional environment variables:
- `WHISPER_MODEL` – e.g. `small` for faster but less accurate transcription
- `WHISPER_DEVICE` – `auto` (default), `cuda` or `cpu`

The **Vocal remover** downloads its model (`UVR-MDX-NET-Inst_HQ_3.onnx`, about 65 MB) into `worker/models/` the first time it is used (not committed to git). It runs on the CPU via `onnxruntime`; roughly 2x real time on a typical laptop.

### 3. Configure Database
By default, the application is pre-configured with local zero-setup SQLite (`file:./dev.db` in `prisma/dev.db`).

To switch to **PostgreSQL** (Production target):
1. In `.env`, set:
   ```env
   DATABASE_URL="postgresql://username:password@localhost:5432/clipcaption?schema=public"
   ```
2. Run the database switch script:
   ```bash
   node scripts/switch-db.js postgresql
   ```
3. Push schema to PostgreSQL:
   ```bash
   npx prisma db push
   npx prisma generate
   ```

### 4. Run Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Verification & Automated Test Suites

The project includes automated verification test scripts:

1. **Verify FFmpeg & Codecs**:
   ```bash
   python scripts/verify_ffmpeg.py
   ```
   *Verifies `libass` subtitle burning, `amix` audio mixing, `libx264`, and `aac`.*

2. **Verify Local Speech Recognition**:
   ```bash
   python scripts/verify_whisper.py
   ```
   *Verifies `faster-whisper` speech transcription and word-level timestamp extraction.*

3. **Verify Auth, Projects & Upload API**:
   ```bash
   python scripts/test_phase2.py
   ```
   *Verifies user registration, bcrypt hashing, project creation, and video upload.*

4. **Verify Full End-to-End Workflow**:
   ```bash
   python scripts/test_e2e_workflow.py
   ```
   *Runs the entire pipeline: Upload -> Local AI Transcription -> Word Editing -> Style Baking -> FFmpeg Render -> MP4 Download.*

---

## Limitations & Future Enhancements

- **Subject Depth Matting**: Real-time canvas preview displays 3D layered text. For production video matting behind human subjects, an optional local open-source `rembg` / `RVM` (Robust Video Matting) model can be toggled in the worker pipeline.
- **Hardware Acceleration**: Transcription automatically uses an NVIDIA GPU when the CUDA pip packages above are installed (a 43 s clip transcribes in about 15 s on a GTX 1650, versus about 90 s on a 6-core CPU).
- **Object Storage**: Media files are stored in `public/uploads/` and `public/exports/` and are served to their owner through `/api/media/*` (rewritten from `/uploads/*` and `/exports/*`), so they also work under `next start`. The `StorageService` abstraction in `lib/storage.ts` can be mapped directly to MinIO / AWS S3 buckets in containerized clusters.
