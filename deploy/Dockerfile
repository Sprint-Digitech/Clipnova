# ---------- build the Next.js app ----------
FROM node:22-bookworm-slim AS builder
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npx prisma generate && npm run build

# ---------- runtime: CUDA + Python workers + ffmpeg + Node ----------
FROM nvidia/cuda:12.6.3-cudnn-runtime-ubuntu24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-venv ffmpeg fontconfig openssl ca-certificates tini \
    && rm -rf /var/lib/apt/lists/*

# Python workers in their own venv. kokoro-onnx pulls the CPU onnxruntime; swap it for the GPU build.
COPY deploy/requirements.txt /tmp/requirements.txt
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir -r /tmp/requirements.txt \
    && /opt/venv/bin/pip uninstall -y onnxruntime \
    && /opt/venv/bin/pip install --no-cache-dir "onnxruntime-gpu>=1.20,<1.23"
# (1.23+ wheels are built for CUDA 13; this image ships CUDA 12.6 + cuDNN 9)

COPY --from=builder /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=builder /app /app

# The workers look for bin/ffmpeg.exe and worker/models; point them at Linux ffmpeg and the data volume.
RUN mkdir -p bin \
    && ln -sf /usr/bin/ffmpeg bin/ffmpeg.exe && ln -sf /usr/bin/ffprobe bin/ffprobe.exe \
    && rm -rf worker/models && ln -s /data/models worker/models \
    && mkdir -p /usr/share/fonts/truetype/clipnova && cp fonts/*.ttf /usr/share/fonts/truetype/clipnova/ && fc-cache -f

ENV NODE_ENV=production \
    PYTHON_PATH=/opt/venv/bin/python \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    FFPROBE_PATH=/usr/bin/ffprobe \
    UPLOAD_DIR=/data/uploads \
    EXPORT_DIR=/data/exports \
    TEMP_DIR=/data/temp \
    KOKORO_MODEL_DIR=/data/models/kokoro \
    HF_HOME=/data/hf-cache \
    GPU_LOCK_FILE=/data/gpu.lock \
    NEXT_TELEMETRY_DISABLED=1 \
    NVIDIA_DRIVER_CAPABILITIES=compute,utility

EXPOSE 3000
ENTRYPOINT ["tini", "--", "/app/deploy/entrypoint.sh"]
