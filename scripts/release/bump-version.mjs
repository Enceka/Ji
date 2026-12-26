#!/usr/bin/env node
/**
 * Synchronize application version across all 4 platforms (Web, iOS, Android, Desktop).
 *
 * Usage:
 *   node scripts/release/bump-version.mjs <version> [--check] [--dry-run]
 * Example:
 *   node scripts/release/bump-version.mjs 2.0.0
 */

import fs from 'node:fs';
import path from 'node:path';

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

function parseArgs(argv) {
  let rawVersion = null;
  let checkOnly = false;
  let dryRun = false;

  for (const arg of argv) {
    if (arg === '--check') {
      checkOnly = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (!arg.startsWith('-')) {
      rawVersion = arg;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (!rawVersion) {
    throw new Error('Usage: node scripts/release/bump-version.mjs <version> [--check] [--dry-run]');
  }

  const match = rawVersion.trim().match(SEMVER_RE);
  if (!match) {
    throw new Error(`Invalid SemVer "${rawVersion}". Expected format like 2.0.0 or 2.1.0-rc.1`);
  }

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const prerelease = match[4] ?? null;
  const version = `${major}.${minor}.${patch}${prerelease ? `-${prerelease}` : ''}`;
  const appleShortVersion = `${major}.${minor}.${patch}`;
  const buildNumber = Math.max(1, major * 10000 + minor * 100 + patch);

  return {
    version,
    tag: `v${version}`,
    appleShortVersion,
    buildNumber,
    isPrerelease: Boolean(prerelease),
    checkOnly,
    dryRun,
  };
}

function updateJsonVersion(absPath, version, dryRun) {
  if (!fs.existsSync(absPath)) return false;
  const raw = fs.readFileSync(absPath, 'utf8');
  const parsed = JSON.parse(raw);
  parsed.version = version;
  if (parsed.packages && parsed.packages['']) {
    parsed.packages[''].version = version;
  }
  const next = `${JSON.stringify(parsed, null, 2)}\n`;
  if (!dryRun && next !== raw) {
    fs.writeFileSync(absPath, next, 'utf8');
  }
  return next !== raw;
}

function updateCargoToml(absPath, version, dryRun) {
  const raw = fs.readFileSync(absPath, 'utf8');
  const next = raw.replace(
    /(\[workspace\.package\][\s\S]*?\nversion\s*=\s*")([^"]+)(")/,
    `$1${version}$3`
  );
  if (next === raw && !raw.includes(`version = "${version}"`)) {
    throw new Error(`Failed to locate [workspace.package] version in ${absPath}`);
  }
  if (!dryRun && next !== raw) {
    fs.writeFileSync(absPath, next, 'utf8');
  }
  return next !== raw;
}

function updateCargoLock(absPath, version, dryRun) {
  if (!fs.existsSync(absPath)) return false;
  const raw = fs.readFileSync(absPath, 'utf8');
  const next = raw.replace(
    /(name = "ji-(?:app|core)"\r?\nversion = ")([^"]+)(")/g,
    `$1${version}$3`
  );
  if (!dryRun && next !== raw) {
    fs.writeFileSync(absPath, next, 'utf8');
  }
  return next !== raw;
}

function updateAndroidGradle(absPath, version, buildNumber, dryRun) {
  const raw = fs.readFileSync(absPath, 'utf8');
  const codeMatch = raw.match(/versionCode\s*=\s*(\d+)/);
  const currentCode = codeMatch ? Number(codeMatch[1]) : 1;
  const nextCode = Math.max(currentCode, buildNumber);

  let next = raw.replace(/versionCode\s*=\s*\d+/, `versionCode = ${nextCode}`);
  next = next.replace(/versionName\s*=\s*"[^"]+"/, `versionName = "${version}"`);

  if (!dryRun && next !== raw) {
    fs.writeFileSync(absPath, next, 'utf8');
  }
  return next !== raw;
}

function updateIosInfoPlist(absPath, appleShortVersion, buildNumber, dryRun) {
  const raw = fs.readFileSync(absPath, 'utf8');
  let next = raw.replace(
    /(<key>CFBundleShortVersionString<\/key>\s*<string>)([^<]+)(<\/string>)/,
    `$1${appleShortVersion}$3`
  );
  next = next.replace(
    /(<key>CFBundleVersion<\/key>\s*<string>)([^<]+)(<\/string>)/,
    `$1${buildNumber}$3`
  );
  if (!dryRun && next !== raw) {
    fs.writeFileSync(absPath, next, 'utf8');
  }
  return next !== raw;
}

function main() {
  const info = parseArgs(process.argv.slice(2));
  if (info.checkOnly) {
    console.log(JSON.stringify(info));
    return;
  }

  const root = process.cwd();
  const targets = [
    ['package.json', () => updateJsonVersion(path.join(root, 'package.json'), info.version, info.dryRun)],
    ['apps/web/package.json', () => updateJsonVersion(path.join(root, 'apps/web/package.json'), info.version, info.dryRun)],
    ['apps/web/package-lock.json', () => updateJsonVersion(path.join(root, 'apps/web/package-lock.json'), info.version, info.dryRun)],
    ['apps/desktop/Cargo.toml', () => updateCargoToml(path.join(root, 'apps/desktop/Cargo.toml'), info.version, info.dryRun)],
    ['apps/desktop/Cargo.lock', () => updateCargoLock(path.join(root, 'apps/desktop/Cargo.lock'), info.version, info.dryRun)],
    ['apps/android/app/build.gradle.kts', () => updateAndroidGradle(path.join(root, 'apps/android/app/build.gradle.kts'), info.version, info.buildNumber, info.dryRun)],
    ['apps/ios/JiApp/Info.plist', () => updateIosInfoPlist(path.join(root, 'apps/ios/JiApp/Info.plist'), info.appleShortVersion, info.buildNumber, info.dryRun)],
  ];

  const modified = [];
  for (const [label, fn] of targets) {
    if (fn()) modified.push(label);
  }

  const mode = info.dryRun ? '[dry-run] ' : '';
  console.log(
    `${mode}Synchronized version=${info.version} (build=${info.buildNumber}) across ${modified.length} file(s): ${modified.join(', ') || 'already up-to-date'}`
  );
}

main();
