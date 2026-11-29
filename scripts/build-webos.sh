#!/usr/bin/env bash
# Reempacota o app webOS (LG) em dist/*.ipk
# Antes de rodar, edite webos/index.html (constante APP_URL) se necessário.
# Requer ares-package (npm i -g @webos-tools/cli).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist

if command -v ares-package >/dev/null 2>&1; then
  ares-package webos -o dist </dev/null
else
  ARES="${ARES_BIN:-/tmp/node_modules/.bin/ares-package}"
  if [ ! -f "$ARES" ]; then
    echo "ares-package não encontrado. Instale com: npm install -g @webos-tools/cli" >&2
    exit 1
  fi
  node "$ARES" webos -o dist </dev/null
fi

echo "OK: $(ls -1 dist/*.ipk | tail -1)"
