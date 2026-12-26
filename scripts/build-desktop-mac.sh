#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.cargo/bin:$PATH"
TARGET_DIR="${CARGO_TARGET_DIR:-${TMPDIR:-/tmp}/ji-desktop-target}"

CARGO_TARGET_DIR="$TARGET_DIR" cargo build --release -p ji-app --manifest-path "$ROOT/apps/desktop/Cargo.toml"

APP_DIR="$ROOT/build-outputs/Ji.app"
rm -rf "$APP_DIR"
mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources"

cp "$TARGET_DIR/release/ji-desktop" "$APP_DIR/Contents/MacOS/ji-desktop"
chmod +x "$APP_DIR/Contents/MacOS/ji-desktop"
if [ -f "$ROOT/apps/desktop/assets/AppIcon.icns" ]; then
  cp "$ROOT/apps/desktop/assets/AppIcon.icns" "$APP_DIR/Contents/Resources/AppIcon.icns"
fi

RAW_VERSION="${JI_APP_VERSION:-$(sed -n 's/^version = "\([^"]*\)"/\1/p' "$ROOT/apps/desktop/Cargo.toml" | head -n 1)}"
RAW_VERSION="${RAW_VERSION:-2.0.0}"
SHORT_VERSION="${RAW_VERSION%%-*}"
IFS='.' read -r V_MAJ V_MIN V_PAT <<< "$SHORT_VERSION"
BUILD_NUMBER=$(( ${V_MAJ:-2} * 10000 + ${V_MIN:-0} * 100 + ${V_PAT:-0} ))

cat > "$APP_DIR/Contents/Info.plist" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>记</string>
  <key>CFBundleExecutable</key>
  <string>ji-desktop</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon.icns</string>
  <key>CFBundleIdentifier</key>
  <string>app.ji.desktop</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Ji</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${SHORT_VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${BUILD_NUMBER}</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
EOF

# Ad-hoc sign the full .app bundle so Info.plist & AppIcon.icns are properly sealed on macOS,
# then refresh LaunchServices cache so Finder & Dock display the icon immediately.
codesign --force --deep --sign - "$APP_DIR"
touch "$APP_DIR"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP_DIR" >/dev/null 2>&1 || true

du -sh "$APP_DIR"
ls -lh "$APP_DIR/Contents/MacOS/ji-desktop"
