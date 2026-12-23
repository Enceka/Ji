#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-release}" # release | debug
ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT_DIR"

# 自动探测 Homebrew OpenJDK 17 / 21
if [ -z "${JAVA_HOME:-}" ]; then
  if [ -d "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home" ]; then
    export JAVA_HOME="/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home"
    export PATH="$JAVA_HOME/bin:$PATH"
  elif [ -d "/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home" ]; then
    export JAVA_HOME="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"
    export PATH="$JAVA_HOME/bin:$PATH"
  fi
fi

# 自动探测 Android SDK
if [ -z "${ANDROID_HOME:-}" ]; then
  if [ -d "$HOME/Library/Android/sdk" ]; then
    export ANDROID_HOME="$HOME/Library/Android/sdk"
  elif [ -d "/opt/homebrew/share/android-commandlinetools" ]; then
    export ANDROID_HOME="/opt/homebrew/share/android-commandlinetools"
  fi
fi

if ! java -version >/dev/null 2>&1; then
  echo "❌ 未检测到可用 JDK（推荐 JDK 17）。请先运行：npm run build:doctor"
  exit 1
fi

if [ -z "${ANDROID_HOME:-}" ] || [ ! -d "$ANDROID_HOME" ]; then
  echo "❌ 未检测到 Android SDK（ANDROID_HOME）。请先运行：npm run build:doctor"
  exit 1
fi

export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$ANDROID_HOME/platform-tools:$PATH"

ARCHS="${ANDROID_ARCHS:-arm64-v8a}"

# 若工作区所在分区剩余空间不足 4GB，自动借用系统盘临时目录完成编译，避免 CMake/NDK 撑满工作盘
AVAIL_KB=$(df -k "$ROOT_DIR" | awk 'NR==2 {print $4}')
WORK_DIR="$ROOT_DIR"
CLEANUP_STAGE=""

if [ "${AVAIL_KB:-0}" -lt 4194304 ]; then
  STAGE_DIR="${TMPDIR:-/tmp}/ji-android-stage"
  echo "ℹ️ 工作区所在卷可用空间不足 4GB，自动在系统盘临时目录构建：$STAGE_DIR"
  rm -rf "$STAGE_DIR"
  mkdir -p "$STAGE_DIR"
  rsync -a \
    --exclude '/.git' \
    --exclude '/ios' \
    --exclude '/android' \
    --exclude '/build-outputs' \
    --exclude '/dist' \
    "$ROOT_DIR/" "$STAGE_DIR/"
  WORK_DIR="$STAGE_DIR"
  CLEANUP_STAGE="$STAGE_DIR"
  trap 'if [ -n "$CLEANUP_STAGE" ]; then rm -rf "$CLEANUP_STAGE"; fi' EXIT
fi

cd "$WORK_DIR"

echo "▶ [1/3] 生成 Android 原生工程 (expo prebuild)..."
if [ ! -d "$WORK_DIR/android" ]; then
  npx expo prebuild --platform android --no-install
fi

printf "sdk.dir=%s\n" "$ANDROID_HOME" > "$WORK_DIR/android/local.properties"

cd "$WORK_DIR/android"
chmod +x ./gradlew

if [ "$MODE" = "debug" ]; then
  echo "▶ [2/3] 编译 Android Debug APK ($ARCHS)..."
  ./gradlew assembleDebug --no-daemon -PreactNativeArchitectures="$ARCHS"
  APK_PATH="$WORK_DIR/android/app/build/outputs/apk/debug/app-debug.apk"
else
  echo "▶ [2/3] 编译 Android Release APK ($ARCHS)..."
  ./gradlew assembleRelease --no-daemon -PreactNativeArchitectures="$ARCHS"
  APK_PATH="$WORK_DIR/android/app/build/outputs/apk/release/app-release.apk"
fi

OUT_DIR="$ROOT_DIR/build-outputs"
mkdir -p "$OUT_DIR"
DEST="$OUT_DIR/ji-android-${MODE}.apk"
cp "$APK_PATH" "$DEST"

echo "✅ [3/3] Android 本地打包完成：$DEST"
ls -lh "$DEST"
