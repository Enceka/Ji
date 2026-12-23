#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-simulator}" # simulator | archive
ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT_DIR"

XCODE_DEV="/Applications/Xcode.app/Contents/Developer"
if [ ! -x "$XCODE_DEV/usr/bin/xcodebuild" ]; then
  echo "❌ 未找到 /Applications/Xcode.app，请先从 App Store 安装 Xcode。"
  exit 1
fi
export DEVELOPER_DIR="$XCODE_DEV"

if ! command -v pod >/dev/null 2>&1; then
  echo "❌ 未检测到 CocoaPods。请先执行：brew install cocoapods"
  exit 1
fi

echo "▶ [1/4] 生成 iOS 原生工程 (expo prebuild)..."
if [ ! -d "$ROOT_DIR/ios" ]; then
  npx expo prebuild --platform ios --no-install
fi

echo "▶ [2/4] 安装 CocoaPods 原生依赖..."
(cd "$ROOT_DIR/ios" && pod install)

WORKSPACE=$(find "$ROOT_DIR/ios" -maxdepth 1 -name "*.xcworkspace" | head -n 1)
if [ -z "$WORKSPACE" ]; then
  echo "❌ 未找到 .xcworkspace，请检查 ios/ 目录。"
  exit 1
fi
SCHEME=$(basename "$WORKSPACE" .xcworkspace)
OUT_DIR="$ROOT_DIR/build-outputs"
mkdir -p "$OUT_DIR"

if [ "$MODE" = "simulator" ]; then
  echo "▶ [3/4] 编译 iOS 模拟器安装包 (.app, arm64)..."
  DERIVED="${TMPDIR:-/tmp}/ji-ios-derived"
  rm -rf "$DERIVED"
  xcodebuild \
    -workspace "$WORKSPACE" \
    -scheme "$SCHEME" \
    -configuration Release \
    -sdk iphonesimulator \
    ARCHS=arm64 \
    ONLY_ACTIVE_ARCH=YES \
    -derivedDataPath "$DERIVED" \
    build

  APP_PATH=$(find "$DERIVED/Build/Products/Release-iphonesimulator" -maxdepth 1 -name "*.app" | head -n 1)
  rm -rf "$OUT_DIR/ji-ios-simulator.app"
  cp -R "$APP_PATH" "$OUT_DIR/ji-ios-simulator.app"
  rm -rf "$DERIVED"
  echo "✅ [4/4] iOS 模拟器包已生成：$OUT_DIR/ji-ios-simulator.app"
else
  echo "▶ [3/4] 生成 iOS 真机归档 (.xcarchive)..."
  ARCHIVE_PATH="$OUT_DIR/ji-ios.xcarchive"
  rm -rf "$ARCHIVE_PATH"
  xcodebuild \
    -workspace "$WORKSPACE" \
    -scheme "$SCHEME" \
    -configuration Release \
    -sdk iphoneos \
    -archivePath "$ARCHIVE_PATH" \
    archive

  echo "✅ [4/4] iOS 归档已生成：$ARCHIVE_PATH"
  echo "ℹ️ 请在 Xcode Organizer 中打开该 .xcarchive 导出真机 IPA 或上传 TestFlight（也可直接运行：open \"$WORKSPACE\"）。"
fi
