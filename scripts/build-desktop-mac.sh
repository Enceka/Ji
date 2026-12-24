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

cat > "$APP_DIR/Contents/Info.plist" << 'EOF'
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
  <string>2.0.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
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
