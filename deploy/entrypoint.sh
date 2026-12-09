#!/bin/sh
set -e
mkdir -p /data/db /data/uploads /data/exports /data/temp /data/models/kokoro /data/hf-cache
K=/data/models/kokoro
REL=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0
for f in kokoro-v1.0.onnx voices-v1.0.bin; do
  if [ ! -s "$K/$f" ]; then
    echo "Downloading $f ..."
    /opt/venv/bin/python -c "import urllib.request,sys; urllib.request.urlretrieve(sys.argv[1], sys.argv[2])" "$REL/$f" "$K/$f.part"
    mv "$K/$f.part" "$K/$f"
  fi
done
node node_modules/prisma/build/index.js db push --skip-generate
exec node node_modules/next/dist/bin/next start -p 3000 -H 0.0.0.0
