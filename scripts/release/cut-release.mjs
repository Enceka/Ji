#!/usr/bin/env node
/**
 * Local helper to cut a formal versioned release:
 * 1. Verifies clean git working tree and runs `npm run verify-notes`.
 * 2. Bumps all 4 platform manifests via `bump-version.mjs`.
 * 3. Creates an English Conventional Commit and annotated `vX.Y.Z` Git tag.
 * 4. Pushes only when `--push` is explicitly passed.
 *
 * Usage:
 *   npm run release:tag -- <version> [--push] [--dry-run]
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { stdio: 'inherit', ...opts });
}

function capture(cmd, args) {
  return execFileSync(cmd, args, { encoding: 'utf8' }).trim();
}

function main() {
  const argv = process.argv.slice(2);
  let rawVersion = '';
  let shouldPush = false;
  let dryRun = false;

  for (const a of argv) {
    if (a === '--push') shouldPush = true;
    else if (a === '--dry-run') dryRun = true;
    else if (!a.startsWith('-')) rawVersion = a;
    else throw new Error(`Unknown option: ${a}`);
  }

  if (!rawVersion) {
    throw new Error('Usage: npm run release:tag -- <version> [--push] [--dry-run]');
  }

  const bumpScript = path.join(process.cwd(), 'scripts/release/bump-version.mjs');
  const info = JSON.parse(capture(process.execPath, [bumpScript, rawVersion, '--check']));

  const dirty = capture('git', ['status', '--porcelain']);
  if (dirty) {
    throw new Error('Working tree is not clean. Commit or stash pending changes before cutting a release.');
  }

  const existingTag = capture('git', ['tag', '-l', info.tag]);
  if (existingTag === info.tag) {
    throw new Error(`Git tag ${info.tag} already exists.`);
  }

  run('npm', ['run', 'verify-notes']);

  if (dryRun) {
    run(process.execPath, [bumpScript, info.version, '--dry-run']);
    console.log(`[dry-run] Would commit "chore(release): bump version to ${info.version}" and create tag ${info.tag}`);
    return;
  }

  run(process.execPath, [bumpScript, info.version]);

  const changedAfterBump = capture('git', ['status', '--porcelain']);
  if (changedAfterBump) {
    run('git', ['add', '-A']);
    run('git', [
      'commit',
      '-m',
      `chore(release): bump version to ${info.version}`,
      '-m',
      `Synchronize release version ${info.version} across Web, iOS, Android, and Desktop manifests.`,
    ]);
  }

  run('git', ['tag', '-a', info.tag, '-m', `Release ${info.tag}`]);
  console.log(`Created release tag ${info.tag}.`);

  if (shouldPush) {
    run('git', ['push', 'origin', 'HEAD', `refs/tags/${info.tag}`]);
  } else {
    console.log(`Run the following command to publish the release via GitHub Actions:\n  git push origin HEAD refs/tags/${info.tag}`);
  }
}

main();
