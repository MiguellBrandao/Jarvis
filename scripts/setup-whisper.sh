#!/usr/bin/env bash
#
# Instala o whisper.cpp com Metal e o modelo large-v3-turbo em resources/whisper/.
#
# Depois disto o STT passa a correr localmente: sem custo, sem rede, e com o
# português de Portugal muito melhor servido do que pelo fallback via Gemini.
#
#   npm run setup:whisper
#
# Requer: git, cmake e as Command Line Tools da Apple (`xcode-select --install`).
# Ocupa ~1,7 GB, quase tudo modelo.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$ROOT/resources/whisper"
BUILD="$ROOT/.cache/whisper.cpp"
MODEL_URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin"

for tool in git cmake; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Falta o '$tool'. Instala com: xcode-select --install && brew install cmake" >&2
    exit 1
  fi
done

mkdir -p "$DEST"

# --- binário ---
if [ -x "$DEST/whisper-server" ] && [ -x "$DEST/whisper-cli" ]; then
  echo "✓ whisper-cli já está instalado"
else
  echo "→ a compilar o whisper.cpp (Metal)…"
  mkdir -p "$(dirname "$BUILD")"
  if [ -d "$BUILD/.git" ]; then
    git -C "$BUILD" pull --ff-only
  else
    git clone --depth 1 https://github.com/ggml-org/whisper.cpp "$BUILD"
  fi

  cmake -B "$BUILD/build" -S "$BUILD" -DCMAKE_BUILD_TYPE=Release -DGGML_METAL=ON
  cmake --build "$BUILD/build" --config Release -j"$(sysctl -n hw.perflevel0.physicalcpu 2>/dev/null || echo 4)"

  cp "$BUILD/build/bin/whisper-cli" "$DEST/whisper-cli"
  # O servidor mantém o modelo em memória entre frases (~0,9 s vs ~1,8 s).
  cp "$BUILD/build/bin/whisper-server" "$DEST/whisper-server"
  # As libs partilhadas e o shader Metal têm de viajar com o binário.
  find "$BUILD/build" \( -name '*.dylib' -o -name '*.metal' -o -name '*.metallib' \) \
    -exec cp {} "$DEST/" \;
  chmod +x "$DEST/whisper-cli" "$DEST/whisper-server"
  echo "✓ binário instalado"
fi

# --- modelo ---
if [ -f "$DEST/ggml-large-v3-turbo.bin" ]; then
  echo "✓ modelo já está instalado"
else
  echo "→ a descarregar o large-v3-turbo (~1,6 GB)…"
  curl -L --fail --progress-bar -o "$DEST/ggml-large-v3-turbo.bin.part" "$MODEL_URL"
  mv "$DEST/ggml-large-v3-turbo.bin.part" "$DEST/ggml-large-v3-turbo.bin"
  echo "✓ modelo instalado"
fi

echo
echo "Pronto. O Jarvis passa a usar o whisper.cpp em vez do Gemini para transcrever."
"$DEST/whisper-cli" --help >/dev/null 2>&1 && echo "✓ o binário corre" || {
  echo "✗ o binário não corre — verifica as dylibs em $DEST" >&2
  exit 1
}
