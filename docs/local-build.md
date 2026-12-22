# 「记 (Ji)」Android & iOS 本地打包指南

本仓库采用 Expo CNG（Continuous Native Generation）方式：`ios/` 与 `android/` 均为按需生成的构建产物（不提交入 Git），本地一条命令即可还原并编译安装包，最终产物输出至 `build-outputs/`。

## 1. 先检查本机打包环境

```bash
npm run build:doctor
```

它会检测本机 JDK 17+、Android SDK、Xcode 与 CocoaPods 状态，并给出缺失项的一键安装命令。

---

## 2. Android 本地打 APK（发手机直接安装）

### 首次环境准备（macOS Homebrew）

```bash
brew install openjdk@17 android-commandlinetools
mkdir -p ~/Library/Android/sdk
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=~/Library/Android/sdk
yes | sdkmanager --sdk_root="$ANDROID_HOME" --licenses
sdkmanager --sdk_root="$ANDROID_HOME" "platform-tools" "platforms;android-35" "build-tools;35.0.0"
```

### 编译 APK

```bash
# 生成可直接安装的 Release APK -> build-outputs/ji-android-release.apk
npm run build:android:apk

# 或生成 Debug APK -> build-outputs/ji-android-debug.apk
npm run build:android:debug
```

若手机已连 USB 调试，可直接安装：

```bash
adb install -r build-outputs/ji-android-release.apk
```

---

## 3. iOS 本地打包（Xcode）

### 首次环境准备

```bash
brew install cocoapods
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
```

### 编译 iOS 包

```bash
# 1. 生成 iOS 模拟器包 -> build-outputs/ji-ios-simulator.app
npm run build:ios:sim

# 2. 生成真机签名归档 -> build-outputs/ji-ios.xcarchive
#    （首次真机运行建议先打开 Xcode 选一下自己的 Apple ID 个人免费证书签名）
npm run build:ios:archive
```

真机直接 USB 运行（支持免费 Apple ID 7 天自签）：

```bash
npm run prebuild:ios
open ios/*.xcworkspace
```

在 Xcode 顶部选择你的 iPhone → Signing & Capabilities 选自己的 Apple ID → 点击运行（`⌘R`）即可安装到真机。
