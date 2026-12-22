#!/usr/bin/env node
/**
 * 本地零依赖工程决策笔记归档脚本
 * 用法：
 *   node scripts/notes/archive-note.mjs .agents/notes/implemented/<class>/<file>.md [--superseded-by .agents/notes/implemented/<class>/<new>.md] [--date YYYY-MM-DD]
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = process.cwd();
const NOTES_ROOT = path.join(ROOT, '.agents', 'notes');

function parseArgs(argv) {
  const args = { target: null, supersededBy: null, date: null };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--superseded-by') {
      args.supersededBy = argv[i + 1] ?? null;
      i += 1;
    } else if (token === '--date') {
      args.date = argv[i + 1] ?? null;
      i += 1;
    } else if (!token.startsWith('--') && !args.target) {
      args.target = token;
    }
  }
  return args;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function listActiveNotes() {
  const results = [];
  for (const status of ['proposed', 'implemented', 'rejected']) {
    const statusDir = path.join(NOTES_ROOT, status);
    if (!fs.existsSync(statusDir)) continue;
    for (const cls of fs.readdirSync(statusDir, { withFileTypes: true })) {
      if (!cls.isDirectory()) continue;
      const clsDir = path.join(statusDir, cls.name);
      for (const f of fs.readdirSync(clsDir, { withFileTypes: true })) {
        if (f.isFile() && f.name.endsWith('.md')) {
          results.push(path.join(clsDir, f.name));
        }
      }
    }
  }
  return results;
}

function main() {
  const { target, supersededBy, date } = parseArgs(process.argv.slice(2));
  if (!target) {
    console.error(
      '用法：npm run archive-note -- .agents/notes/implemented/<类别>/<文件名>.md [--superseded-by <新笔记路径>]'
    );
    process.exit(1);
  }

  const absTarget = path.resolve(ROOT, target);
  const relFromNotes = path.relative(NOTES_ROOT, absTarget).split(path.sep).join('/');

  if (!relFromNotes.startsWith('implemented/')) {
    console.error('错误：只允许归档 .agents/notes/implemented/ 下的已落地笔记（proposed 过时请转 rejected 或删除）。');
    process.exit(1);
  }
  if (!fs.existsSync(absTarget)) {
    console.error(`错误：找不到待归档笔记 ${target}`);
    process.exit(1);
  }

  const parts = relFromNotes.split('/');
  if (parts.length !== 3) {
    console.error(`错误：非法笔记路径 ${relFromNotes}`);
    process.exit(1);
  }
  const [, cls, filename] = parts;

  const archiveDate = date || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(archiveDate)) {
    console.error(`错误：归档日期格式须为 YYYY-MM-DD，收到 ${archiveDate}`);
    process.exit(1);
  }

  const raw = fs.readFileSync(absTarget, 'utf8');
  if (!/^Status:\s+implemented$/m.test(raw)) {
    console.error('错误：目标笔记缺少 "Status: implemented" 行，拒绝归档。');
    process.exit(1);
  }

  const archivedContent = raw.replace(
    /^(Status:\s+implemented)$/m,
    `$1\nArchived: ${archiveDate}`
  );

  const destDir = path.join(NOTES_ROOT, 'archived', cls);
  const destPath = path.join(destDir, filename);
  if (fs.existsSync(destPath)) {
    console.error(`错误：归档目标已存在 ${path.relative(ROOT, destPath)}，严禁覆盖已封印记录。`);
    process.exit(1);
  }

  fs.mkdirSync(destDir, { recursive: true });
  fs.writeFileSync(destPath, archivedContent, 'utf8');
  fs.unlinkSync(absTarget);

  const manifestPath = path.join(NOTES_ROOT, 'archived', 'manifest.json');
  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    : { version: 1, entries: {} };

  const manifestKey = `${cls}/${filename}`;
  manifest.entries[manifestKey] = {
    archivedAt: archiveDate,
    sha256: sha256(fs.readFileSync(destPath)),
    supersededBy: supersededBy || null,
  };
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  console.log(`✅ 已归档并写入 SHA-256 封印：.agents/notes/archived/${manifestKey}`);

  if (supersededBy) {
    const absSuperseded = path.resolve(ROOT, supersededBy);
    if (!fs.existsSync(absSuperseded)) {
      console.warn(`⚠️ 未找到 --superseded-by 指定的新笔记：${supersededBy}`);
    } else {
      const relLink = path.relative(path.dirname(absSuperseded), destPath).split(path.sep).join('/');
      console.log(`ℹ️ 请确认新笔记 ${supersededBy} 中已记录互链：[旧决策归档](${relLink})`);
    }
  }

  // Scan lingering links
  const lingering = [];
  for (const activeFile of listActiveNotes()) {
    const text = fs.readFileSync(activeFile, 'utf8');
    if (text.includes(filename)) {
      lingering.push(path.relative(ROOT, activeFile));
    }
  }
  if (lingering.length > 0) {
    console.warn('\n⚠️ 以下活跃笔记仍包含对原文件名的引用，请立即核对并更新为归档路径避免死链：');
    for (const f of lingering) {
      console.warn(`  - ${f}`);
    }
  }
}

main();
