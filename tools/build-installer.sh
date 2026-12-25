#!/usr/bin/env bash
# Builds the single-file installer from the source code.
#   Usage:  bash tools/build-installer.sh [output folder]      (default: ./dist)
# Requires: bash, tar, base64 (GNU), sha256sum, Node.js.  On Windows: "Git Bash" (ships with Git for Windows) or WSL.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))"
OUT="${1:-$ROOT/dist}"
mkdir -p "$OUT"
VER="$(node -p "require('$ROOT/package.json').version")"
STAMP="$(date +%Y%m%d-%H%M)"
FILES=(LICENSE src public package.json)
[ -f "$ROOT/package-lock.json" ] && FILES+=(package-lock.json)
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
tar -C "$ROOT" --exclude='.DS_Store' -czf "$TMP/payload.tgz" "${FILES[@]}"
base64 -w 76 "$TMP/payload.tgz" > "$TMP/payload.b64"
SHA="$(sha256sum "$TMP/payload.b64" | cut -d' ' -f1)"
NAME="$OUT/stasiscore-afk-setup-v$VER-$STAMP.sh"
sed "s/__SHA__/$SHA/" "$ROOT/installer/linux/header.sh" > "$NAME"
cat "$TMP/payload.b64" >> "$NAME"
chmod +x "$NAME"
# Paste variant (for pasting via an SSH app without a file transfer)
PASTE="$OUT/stasiscore-afk-paste-v$VER-$STAMP.txt"
{ echo "cat > ~/stasiscore-afk-setup.sh <<'STASIS_PASTE_EOF'"; cat "$NAME"; echo "STASIS_PASTE_EOF"; echo "bash ~/stasiscore-afk-setup.sh"; } > "$PASTE"
echo "Done:"; echo "  $NAME"; echo "  $PASTE"
