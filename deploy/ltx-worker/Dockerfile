FROM python:3.12-slim
ENV PIP_NO_CACHE_DIR=1 PYTHONUNBUFFERED=1 HF_HUB_OFFLINE=1
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgl1 libglib2.0-0 git && rm -rf /var/lib/apt/lists/*
RUN pip install --index-url https://download.pytorch.org/whl/cu130 torch torchvision torchaudio
RUN pip install "nvidia-cudnn-cu13==9.24.0.43" || true
COPY LTX-2/packages /src/packages
RUN pip install -e /src/packages/ltx-core -e /src/packages/ltx-pipelines "transformers>=5.8.0,<5.15" fastapi "uvicorn[standard]" httpx python-multipart
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server.py /app/server.py
CMD ["uvicorn", "server:app", "--host", "127.0.0.1", "--port", "8090"]
