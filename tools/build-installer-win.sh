#!/usr/bin/env bash
# Builds the single-file Windows installer (.ps1) from the source code.
#   Usage:  bash tools/build-installer-win.sh [output folder]      (default: ./dist)
# Requires: bash, tar, base64 (GNU), sha256sum, Node.js.  On Windows: "Git Bash" or WSL.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/dist}"
mkdir -p "$OUT"
VER="$(cd "$ROOT" && node -p "require('./package.json').version")"
STAMP="$(date +%Y%m%d-%H%M)"
FILES=(LICENSE src public package.json installer/windows/mkcert.js)
[ -f "$ROOT/package-lock.json" ] && FILES+=(package-lock.json)
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
tar -C "$ROOT" --exclude='.DS_Store' -czf "$TMP/payload.tgz" "${FILES[@]}"
base64 -w 76 "$TMP/payload.tgz" > "$TMP/payload.b64"
SHA="$(sha256sum "$TMP/payload.b64" | cut -d' ' -f1)"
NAME="$OUT/stasiscore-afk-setup-windows-v$VER-$STAMP.ps1"
sed "s/__SHA__/$SHA/" "$ROOT/installer/windows/header.ps1" > "$NAME"
cat "$TMP/payload.b64" >> "$NAME"
echo '#>' >> "$NAME"
echo "Done:"; echo "  $NAME"
