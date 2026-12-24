#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.cargo/bin:$PATH"
TARGET_DIR="${CARGO_TARGET_DIR:-${TMPDIR:-/tmp}/ji-desktop-target}"

CARGO_TARGET_DIR="$TARGET_DIR" cargo build --release -p ji-app --manifest-path "$ROOT/apps/desktop/Cargo.toml"

OUT_DIR="$ROOT/build-outputs/ji-desktop-linux"
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

cp "$TARGET_DIR/release/ji-desktop" "$OUT_DIR/ji-desktop"
chmod +x "$OUT_DIR/ji-desktop"
cp "$ROOT/apps/desktop/assets/AppIcon.png" "$OUT_DIR/ji.png"

cat > "$OUT_DIR/ji.desktop" << 'EOF'
[Desktop Entry]
Type=Application
Name=记
GenericName=个人记录与规律发现
Exec=ji-desktop
Icon=ji
Terminal=false
Categories=Utility;
EOF

echo "Linux desktop bundle ready: $OUT_DIR"
ls -lh "$OUT_DIR"
