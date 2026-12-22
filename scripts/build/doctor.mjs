#!/usr/bin/env node
/**
 * 本地 Android / iOS 打包环境体检脚本
 * 检查本机 JDK、Android SDK、Xcode、CocoaPods 状态并给出精确一键补齐命令。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';

function tryCmd(cmd, env = process.env) {
  try {
    return execSync(cmd, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', env }).trim();
  } catch {
    return null;
  }
}

function findAndroidSdk() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(os.homedir(), 'Library', 'Android', 'sdk'),
    '/opt/homebrew/share/android-commandlinetools',
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

function findJavaHome() {
  const candidates = [
    process.env.JAVA_HOME,
    '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home',
    '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home',
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'bin', 'java'))) return dir;
  }
  const sysJava = tryCmd('java -version 2>&1');
  if (sysJava && !sysJava.includes('Unable to locate a Java Runtime')) {
    return 'system';
  }
  return null;
}

function main() {
  console.log('\n🔍 Ji 本地移动端打包环境体检\n');

  // --- Android ---
  const javaHome = findJavaHome();
  const androidSdk = findAndroidSdk();
  const adbPath = tryCmd('which adb');

  console.log('【Android 本地打 APK】');
  console.log(`  JDK 17+     : ${javaHome ? `✅ 已就绪 (${javaHome})` : '❌ 未安装'}`);
  console.log(`  Android SDK : ${androidSdk ? `✅ 已就绪 (${androidSdk})` : '❌ 未安装'}`);
  console.log(`  adb         : ${adbPath ? `✅ 已就绪 (${adbPath})` : '⚠️ 未找到（可选，用于 USB 安装）'}`);

  if (!javaHome || !androidSdk) {
    console.log('\n  👉 一键补齐 Android 本地打包依赖（Homebrew）：');
    console.log('     brew install openjdk@17 android-commandlinetools');
    console.log('     mkdir -p ~/Library/Android/sdk');
    console.log('     export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home');
    console.log('     export ANDROID_HOME=~/Library/Android/sdk');
    console.log('     yes | sdkmanager --sdk_root="$ANDROID_HOME" --licenses');
    console.log('     sdkmanager --sdk_root="$ANDROID_HOME" "platform-tools" "platforms;android-35" "build-tools;35.0.0"');
  }

  // --- iOS ---
  const xcodeDevDir = '/Applications/Xcode.app/Contents/Developer';
  const hasXcode = fs.existsSync(path.join(xcodeDevDir, 'usr', 'bin', 'xcodebuild'));
  const xcodeSelect = tryCmd('xcode-select -p') ?? 'unknown';
  const podPath = tryCmd('which pod');

  console.log('\n【iOS 本地打包（Xcode）】');
  console.log(`  Xcode.app   : ${hasXcode ? '✅ 已安装 (/Applications/Xcode.app)' : '❌ 未安装'}`);
  console.log(
    `  xcode-select: ${
      xcodeSelect.includes('Xcode.app')
        ? `✅ ${xcodeSelect}`
        : `⚠️ 当前指向 ${xcodeSelect}（脚本会自动注入 DEVELOPER_DIR，或运行 sudo xcode-select -s ${xcodeDevDir}）`
    }`
  );
  console.log(`  CocoaPods   : ${podPath ? `✅ 已就绪 (${podPath})` : '❌ 未安装'}`);

  if (!podPath) {
    console.log('\n  👉 一键补齐 iOS 本地打包依赖（Homebrew）：');
    console.log('     brew install cocoapods');
    console.log(`     sudo xcode-select -s ${xcodeDevDir}`);
  }

  console.log('');
}

main();
