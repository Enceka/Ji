#!/usr/bin/env node
/**
 * 本地零依赖工程决策笔记校验门禁
 * 校验内容：
 * 1. 目录树与 4 状态 × 6 分类白名单（禁止 INDEX.md 与未知目录）
 * 2. 文件命名规范（yyyy-mm-dd-slug.md）
 * 3. 头部标题、Status 行、必备小节、Alternatives 实质内容、implemented 禁用计划态标题
 * 4. 相对路径链接有效性（禁止死链）
 * 5. archived/ 封印校验（Archived: 日期行 + manifest.json SHA-256 防篡改与只增不减）
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = process.cwd();
const NOTES_ROOT = path.join(ROOT, '.agents', 'notes');

const VALID_STATUSES = new Set(['proposed', 'implemented', 'rejected', 'archived']);
const VALID_CLASSES = new Set([
  'feature',
  'bug-fix',
  'simplification',
  'architecture',
  'process',
  'testing',
]);
const FILENAME_RE = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;

const FORBIDDEN_IMPLEMENTED_HEADINGS = new Set([
  'proposal',
  'plan',
  'acceptance criteria',
  'proposed changes',
  'open questions',
  'risks',
]);

const errors = [];
const counts = { proposed: 0, implemented: 0, rejected: 0, archived: 0 };

function addError(relPath, message) {
  errors.push(`[${relPath}] ${message}`);
}

function sha256(contentBuffer) {
  return crypto.createHash('sha256').update(contentBuffer).digest('hex');
}

function stripComments(markdown) {
  return markdown.replace(/<!--[\s\S]*?-->/g, '');
}

function parseSections(markdown) {
  const clean = stripComments(markdown);
  const lines = clean.split(/\r?\n/);
  const sections = new Map();
  let current = null;
  let buffer = [];

  for (const line of lines) {
    const h2 = line.match(/^##\s+(.+?)\s*$/);
    if (h2) {
      if (current !== null) {
        sections.set(current, buffer.join('\n').trim());
      }
      current = h2[1].trim().toLowerCase();
      buffer = [];
    } else if (current !== null) {
      buffer.push(line);
    }
  }
  if (current !== null) {
    sections.set(current, buffer.join('\n').trim());
  }
  return sections;
}

function extractRelativeMdLinks(markdown) {
  const clean = stripComments(markdown);
  const links = [];
  const re = /\[[^\]]*\]\(([^)]+)\)/g;
  let match;
  while ((match = re.exec(clean)) !== null) {
    const rawTarget = match[1].trim();
    if (
      rawTarget.startsWith('http://') ||
      rawTarget.startsWith('https://') ||
      rawTarget.startsWith('mailto:') ||
      rawTarget.startsWith('#')
    ) {
      continue;
    }
    const withoutAnchor = rawTarget.split('#')[0];
    if (withoutAnchor.endsWith('.md')) {
      links.push(withoutAnchor);
    }
  }
  return links;
}

function validateNoteContent(status, absPath, relPath) {
  const raw = fs.readFileSync(absPath, 'utf8');
  const lines = raw.split(/\r?\n/);

  const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0);
  if (firstNonEmptyIdx === -1) {
    addError(relPath, '笔记文件为空');
    return;
  }

  const titleLine = lines[firstNonEmptyIdx].trim();
  if (!/^#\s+Agent Note:\s+\S+/.test(titleLine)) {
    addError(relPath, '首行标题必须符合格式 "# Agent Note: <标题>"');
  }

  const nonEmptyAfterTitle = lines.slice(firstNonEmptyIdx + 1).filter((l) => l.trim().length > 0);
  const statusLine = nonEmptyAfterTitle[0]?.trim() ?? '';

  if (status === 'proposed') {
    if (statusLine !== 'Status: proposed') {
      addError(relPath, `状态行必须为 "Status: proposed"，实际为 "${statusLine}"`);
    }
  } else if (status === 'implemented') {
    if (statusLine !== 'Status: implemented') {
      addError(relPath, `状态行必须为 "Status: implemented"，实际为 "${statusLine}"`);
    }
  } else if (status === 'rejected') {
    if (!/^Status:\s+rejected\s+[—-]\s+\S+/.test(statusLine)) {
      addError(relPath, `状态行必须为 "Status: rejected — <原因>"，实际为 "${statusLine}"`);
    }
  } else if (status === 'archived') {
    if (statusLine !== 'Status: implemented') {
      addError(relPath, `归档笔记必须源自已落地决策，首状态行应为 "Status: implemented"，实际为 "${statusLine}"`);
    }
    const archivedLine = nonEmptyAfterTitle[1]?.trim() ?? '';
    if (!/^Archived:\s+\d{4}-\d{2}-\d{2}$/.test(archivedLine)) {
      addError(relPath, `归档笔记必须在 Status 行紧邻下方包含 "Archived: YYYY-MM-DD"，实际为 "${archivedLine}"`);
    }
  }

  const sections = parseSections(raw);

  if (status === 'proposed') {
    const required = [
      'problem',
      'proposal',
      'alternatives considered',
      'acceptance criteria',
      'risks',
    ];
    for (const sec of required) {
      if (!sections.has(sec) || !sections.get(sec)) {
        addError(relPath, `proposed 笔记缺少非空必备小节 "## ${sec}"`);
      }
    }
  } else if (status === 'implemented') {
    const required = ['problem', 'decision', 'alternatives considered', 'consequences'];
    for (const sec of required) {
      if (!sections.has(sec) || !sections.get(sec)) {
        addError(relPath, `implemented 笔记缺少非空必备小节 "## ${sec}"`);
      }
    }
    for (const heading of sections.keys()) {
      if (FORBIDDEN_IMPLEMENTED_HEADINGS.has(heading)) {
        addError(relPath, `implemented 笔记禁止保留计划态标题 "## ${heading}"`);
      }
    }
  } else if (status === 'rejected') {
    const required = ['problem', 'proposal', 'why rejected'];
    for (const sec of required) {
      if (!sections.has(sec) || !sections.get(sec)) {
        addError(relPath, `rejected 笔记缺少非空必备小节 "## ${sec}"`);
      }
    }
  }

  if (status === 'proposed' || status === 'implemented') {
    const altBody = sections.get('alternatives considered') ?? '';
    const hasOption = /(^|\n)\s*([-*]|\d+\.|###\s+Why not)/m.test(altBody);
    if (!hasOption) {
      addError(relPath, '"## Alternatives considered" 必须至少列出一个真实权衡过的备选方案（列表项或 ### Why not 子节）');
    }
  }

  // Relative markdown link check (for active notes: proposed / implemented / rejected)
  if (status !== 'archived') {
    const links = extractRelativeMdLinks(raw);
    for (const target of links) {
      const resolved = path.resolve(path.dirname(absPath), target);
      if (!fs.existsSync(resolved)) {
        addError(relPath, `存在死链：${target}`);
      }
    }
  }
}

function validateArchivedManifest(archivedFiles) {
  const archivedDir = path.join(NOTES_ROOT, 'archived');
  const manifestPath = path.join(archivedDir, 'manifest.json');

  if (archivedFiles.length === 0 && !fs.existsSync(manifestPath)) {
    return;
  }

  if (!fs.existsSync(manifestPath)) {
    addError('.agents/notes/archived/manifest.json', '存在归档笔记但缺少 manifest.json 封印清单');
    return;
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    addError('.agents/notes/archived/manifest.json', `JSON 解析失败：${err.message}`);
    return;
  }

  const entries = manifest.entries ?? {};
  const foundSet = new Set();

  for (const { absPath, relFromArchived, relPath } of archivedFiles) {
    foundSet.add(relFromArchived);
    const record = entries[relFromArchived];
    if (!record || !record.sha256) {
      addError(relPath, '未在 archived/manifest.json 中登记 SHA-256 封印（请使用 npm run archive-note 归档）');
      continue;
    }
    const actualHash = sha256(fs.readFileSync(absPath));
    if (actualHash !== record.sha256) {
      addError(relPath, `归档文件 SHA-256 校验失败，疑似被篡改（期望 ${record.sha256.slice(0, 12)}...，实际 ${actualHash.slice(0, 12)}...）`);
    }
  }

  for (const manifestKey of Object.keys(entries)) {
    if (!foundSet.has(manifestKey)) {
      addError('.agents/notes/archived/manifest.json', `封印清单中登记的归档文件已丢失（archived 只增不删）：${manifestKey}`);
    }
  }
}

function main() {
  if (!fs.existsSync(NOTES_ROOT)) {
    console.error('错误：未找到 .agents/notes 目录。');
    process.exit(1);
  }

  const archivedFiles = [];

  for (const entry of fs.readdirSync(NOTES_ROOT, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const entryRel = `.agents/notes/${entry.name}`;
    if (!entry.isDirectory() || !VALID_STATUSES.has(entry.name)) {
      addError(entryRel, `不允许的顶层条目（仅允许目录：${[...VALID_STATUSES].join(', ')}，禁止建立 INDEX.md）`);
      continue;
    }

    const status = entry.name;
    const statusDir = path.join(NOTES_ROOT, status);

    for (const sub of fs.readdirSync(statusDir, { withFileTypes: true })) {
      if (sub.name.startsWith('.')) continue;
      if (status === 'archived' && sub.isFile() && sub.name === 'manifest.json') {
        continue;
      }

      const subRel = `${entryRel}/${sub.name}`;
      if (!sub.isDirectory() || !VALID_CLASSES.has(sub.name)) {
        addError(subRel, `不允许的分类或散落文件（仅允许 6 类目录：${[...VALID_CLASSES].join(', ')}）`);
        continue;
      }

      const cls = sub.name;
      const clsDir = path.join(statusDir, cls);

      for (const file of fs.readdirSync(clsDir, { withFileTypes: true })) {
        if (file.name.startsWith('.')) continue;
        const fileRel = `${subRel}/${file.name}`;
        if (!file.isFile()) {
          addError(fileRel, '分类目录下不允许嵌套子目录');
          continue;
        }
        if (!FILENAME_RE.test(file.name)) {
          addError(fileRel, '文件名必须符合 yyyy-mm-dd-kebab-case.md 规范');
          continue;
        }

        const absPath = path.join(clsDir, file.name);
        counts[status] += 1;
        validateNoteContent(status, absPath, fileRel);

        if (status === 'archived') {
          archivedFiles.push({
            absPath,
            relFromArchived: `${cls}/${file.name}`,
            relPath: fileRel,
          });
        }
      }
    }
  }

  validateArchivedManifest(archivedFiles);

  if (errors.length > 0) {
    console.error(`\n❌ 工程决策笔记校验失败（共 ${errors.length} 处问题）：\n`);
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    console.error('');
    process.exit(1);
  }

  console.log(
    `✅ 工程决策笔记校验通过：proposed=${counts.proposed}, implemented=${counts.implemented}, rejected=${counts.rejected}, archived=${counts.archived}`
  );
}

main();
