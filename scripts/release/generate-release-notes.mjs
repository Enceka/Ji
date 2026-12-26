#!/usr/bin/env node
/**
 * Hybrid Release Notes & First-Time Contributor Generator (zero dependencies).
 *
 * Combines:
 * 1. Conventional Commits categorization across <prevTag>..<target> (works for both direct pushes and PR merges).
 * 2. GitHub official `releases/generate-notes` API + commit author resolution (when GITHUB_TOKEN is available).
 * 3. Git-history first-time contributor detection so new contributors are always credited even without PR merges.
 *
 * Usage:
 *   node scripts/release/generate-release-notes.mjs --tag <rolling|vX.Y.Z> [--target HEAD] [--prev-tag vX.Y.Z] [--repo owner/repo] [--output path]
 */

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const STABLE_TAG_RE = /^v(\d+)\.(\d+)\.(\d+)$/;
const ANY_VERSION_TAG_RE = /^v(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/;
const CONVENTIONAL_RE = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/;

const CATEGORY_ORDER = [
  { key: 'breaking', title: 'Breaking Changes' },
  { key: 'feat', title: 'Features' },
  { key: 'perf', title: 'Performance' },
  { key: 'fix', title: 'Bug Fixes' },
  { key: 'ui', title: 'UI & Refactoring' },
  { key: 'docs', title: 'Documentation' },
  { key: 'chore', title: 'Build, CI & Maintenance' },
  { key: 'other', title: 'Other Changes' },
];

function git(args) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

function tryGit(args) {
  try {
    return git(args);
  } catch {
    return '';
  }
}

function parseArgs(argv) {
  const opts = {
    tag: 'rolling',
    target: 'HEAD',
    prevTag: '',
    repo: process.env.GITHUB_REPOSITORY || '',
    output: '',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--tag') opts.tag = argv[++i] || opts.tag;
    else if (a === '--target') opts.target = argv[++i] || opts.target;
    else if (a === '--prev-tag') opts.prevTag = argv[++i] || '';
    else if (a === '--repo') opts.repo = argv[++i] || '';
    else if (a === '--output') opts.output = argv[++i] || '';
  }

  if (!opts.repo) {
    const remote = tryGit(['remote', 'get-url', 'origin']);
    const m = remote.match(/github\.com[:/]([^/]+\/[^/.]+)(?:\.git)?$/);
    if (m) opts.repo = m[1];
  }

  return opts;
}

function compareSemverDesc(a, b) {
  const ma = a.match(ANY_VERSION_TAG_RE);
  const mb = b.match(ANY_VERSION_TAG_RE);
  if (!ma || !mb) return b.localeCompare(a);
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number(mb[i]) - Number(ma[i]);
    if (diff !== 0) return diff;
  }
  if (!ma[4] && mb[4]) return -1;
  if (ma[4] && !mb[4]) return 1;
  return (mb[4] || '').localeCompare(ma[4] || '');
}

function detectPreviousTag(targetRef, currentTag) {
  // If currentTag is an existing commit tag, search ancestors of currentTag^ when possible;
  // for rolling or not-yet-tagged HEAD, search merged tags on targetRef.
  const tagCommit = tryGit(['rev-list', '-n', '1', `refs/tags/${currentTag}`]);
  const targetCommit = tryGit(['rev-parse', targetRef]) || targetRef;
  const searchRef =
    currentTag !== 'rolling' && tagCommit && tagCommit === targetCommit
      ? tryGit(['rev-parse', `${targetCommit}^`]) || targetCommit
      : targetCommit;

  const rawTags = tryGit(['tag', '--merged', searchRef]);
  if (!rawTags) return '';

  const candidates = rawTags
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter((t) => t && t !== currentTag && t !== 'rolling');

  const stable = candidates.filter((t) => STABLE_TAG_RE.test(t)).sort(compareSemverDesc);
  if (stable.length > 0) return stable[0];

  const fallback = candidates.filter((t) => ANY_VERSION_TAG_RE.test(t)).sort(compareSemverDesc);
  return fallback[0] || '';
}

function isBotIdentity(name = '', email = '', login = '') {
  const joined = `${name} ${email} ${login}`.toLowerCase();
  return (
    joined.includes('[bot]') ||
    joined.includes('github-actions') ||
    joined.includes('dependabot') ||
    joined.includes('renovate')
  );
}

function normalizeEmail(email = '') {
  return email.trim().toLowerCase();
}

function extractGithubLoginFromNoreply(email = '') {
  // Matches 12345+username@users.noreply.github.com or username@users.noreply.github.com
  const m = email.trim().match(/^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/i);
  return m ? m[1] : '';
}

function readCommits(rangeSpec) {
  const raw = tryGit([
    'log',
    rangeSpec,
    '--no-merges',
    '--format=%H%x1f%h%x1f%an%x1f%ae%x1f%s%x00',
  ]);
  if (!raw) return [];

  return raw
    .split('\x00')
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const [sha, shortSha, authorName, authorEmail, subject] = chunk.split('\x1f');
      return {
        sha,
        shortSha,
        authorName: (authorName || '').trim(),
        authorEmail: (authorEmail || '').trim(),
        subject: (subject || '').trim(),
      };
    });
}

function readHistoricalAuthors(prevTag) {
  if (!prevTag) return { emails: new Set(), names: new Set(), logins: new Set() };
  const raw = tryGit(['log', prevTag, '--format=%an%x1f%ae']);
  const emails = new Set();
  const names = new Set();
  const logins = new Set();

  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [name, email] = line.split('\x1f');
    if (name) names.add(name.trim().toLowerCase());
    if (email) {
      emails.add(normalizeEmail(email));
      const noreplyLogin = extractGithubLoginFromNoreply(email);
      if (noreplyLogin) logins.add(noreplyLogin.toLowerCase());
    }
  }
  return { emails, names, logins };
}

async function githubRequest(url, options = {}) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  if (!token) return null;

  try {
    const res = await fetch(url, {
      ...options,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'ji-release-notes-generator',
        ...(options.headers || {}),
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchOfficialGithubNotes(repo, tag, targetSha, prevTag) {
  if (!repo) return { newContributorLines: [], mentionedLogins: [] };
  const payload = {
    tag_name: tag,
    target_commitish: targetSha,
  };
  if (prevTag) {
    payload.previous_tag_name = prevTag;
  }

  const data = await githubRequest(`https://api.github.com/repos/${repo}/releases/generate-notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!data || typeof data.body !== 'string') {
    return { newContributorLines: [], mentionedLogins: [] };
  }

  const newContributorLines = [];
  const mentionedLogins = new Set();

  const lines = data.body.split(/\r?\n/);
  let inNewContributors = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^##+\s+New Contributors/i.test(trimmed)) {
      inNewContributors = true;
      continue;
    }
    if (inNewContributors && /^##+\s+/.test(trimmed)) {
      inNewContributors = false;
    }
    if (inNewContributors && /^[*+-]\s+@/.test(trimmed)) {
      newContributorLines.push(trimmed.replace(/^[*+-]\s+/, '- '));
    }
    for (const m of trimmed.matchAll(/@([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)/g)) {
      if (!isBotIdentity('', '', m[1])) {
        mentionedLogins.add(m[1]);
      }
    }
  }

  return {
    newContributorLines,
    mentionedLogins: [...mentionedLogins],
  };
}

async function resolveAuthorLogins(repo, commits) {
  const byEmail = new Map();
  for (const c of commits) {
    const key = normalizeEmail(c.authorEmail) || c.authorName.toLowerCase();
    if (!byEmail.has(key)) {
      byEmail.set(key, {
        sampleSha: c.sha,
        firstCommit: c,
        name: c.authorName,
        email: c.authorEmail,
        login: extractGithubLoginFromNoreply(c.authorEmail),
      });
    } else {
      // git log is newest-first; keep updating firstCommit so it points to the author's earliest commit in range
      byEmail.get(key).firstCommit = c;
    }
  }

  if (repo && (process.env.GITHUB_TOKEN || process.env.GH_TOKEN)) {
    for (const info of byEmail.values()) {
      if (info.login) continue;
      const data = await githubRequest(
        `https://api.github.com/repos/${repo}/commits/${info.sampleSha}`
      );
      if (data && data.author && typeof data.author.login === 'string') {
        info.login = data.author.login;
      }
    }
  }

  return byEmail;
}

function classifyCommit(subject) {
  if (/^chore\(release\):\s*bump version/i.test(subject)) {
    return null;
  }

  const m = subject.match(CONVENTIONAL_RE);
  if (!m) {
    return { category: 'other', scope: '', summary: subject };
  }

  const [, rawType, rawScope = '', bang = '', rawSummary] = m;
  const type = rawType.toLowerCase();
  if (bang === '!') {
    return { category: 'breaking', scope: rawScope, summary: rawSummary };
  }

  switch (type) {
    case 'feat':
      return { category: 'feat', scope: rawScope, summary: rawSummary };
    case 'perf':
      return { category: 'perf', scope: rawScope, summary: rawSummary };
    case 'fix':
      return { category: 'fix', scope: rawScope, summary: rawSummary };
    case 'style':
    case 'refactor':
      return { category: 'ui', scope: rawScope, summary: rawSummary };
    case 'docs':
      return { category: 'docs', scope: rawScope, summary: rawSummary };
    case 'ci':
    case 'build':
    case 'test':
    case 'chore':
      return { category: 'chore', scope: rawScope, summary: rawSummary };
    default:
      return { category: 'other', scope: rawScope, summary: rawSummary };
  }
}

function formatCommitBullet(item, repo, authorMap) {
  const authorKey = normalizeEmail(item.commit.authorEmail) || item.commit.authorName.toLowerCase();
  const authorInfo = authorMap.get(authorKey);
  const scopePrefix = item.scope ? `**${item.scope}**: ` : '';
  const commitLink = repo
    ? `[${item.commit.shortSha}](https://github.com/${repo}/commit/${item.commit.sha})`
    : `\`${item.commit.shortSha}\``;
  const authorTag =
    authorInfo && !isBotIdentity(authorInfo.name, authorInfo.email, authorInfo.login)
      ? authorInfo.login
        ? ` by @${authorInfo.login}`
        : ` by ${authorInfo.name}`
      : '';

  return `- ${scopePrefix}${item.summary}${authorTag} (${commitLink})`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const targetSha = tryGit(['rev-parse', opts.target]) || opts.target;
  const shortTargetSha = targetSha.slice(0, 7);
  const prevTag = opts.prevTag || detectPreviousTag(targetSha, opts.tag);
  const rangeSpec = prevTag ? `${prevTag}..${targetSha}` : targetSha;

  const commits = readCommits(rangeSpec);
  const priorAuthors = readHistoricalAuthors(prevTag);
  const [official, authorMap] = await Promise.all([
    fetchOfficialGithubNotes(opts.repo, opts.tag, targetSha, prevTag),
    resolveAuthorLogins(opts.repo, commits),
  ]);

  const buckets = new Map(CATEGORY_ORDER.map((c) => [c.key, []]));
  for (const commit of commits) {
    const classified = classifyCommit(commit.subject);
    if (!classified) continue;
    buckets.get(classified.category).push({
      ...classified,
      commit,
    });
  }

  const lines = [];

  if (opts.tag === 'rolling') {
    const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const baseNote = prevTag ? `since \`${prevTag}\`` : 'from `main`';
    lines.push(
      `> Automated rolling pre-release built from \`${shortTargetSha}\` on ${timestamp} UTC (changes accumulated ${baseNote}).`,
      ''
    );
  }

  let hasAnyChangeSection = false;
  for (const { key, title } of CATEGORY_ORDER) {
    const entries = buckets.get(key) || [];
    if (entries.length === 0) continue;
    hasAnyChangeSection = true;
    lines.push(`### ${title}`, '');
    for (const entry of entries) {
      lines.push(formatCommitBullet(entry, opts.repo, authorMap));
    }
    lines.push('');
  }

  if (!hasAnyChangeSection) {
    lines.push('### Changes', '', `- Maintenance build at \`${shortTargetSha}\`.`, '');
  }

  // Assemble Contributors & First-Time Contributors
  const contributorHandles = new Map(); // lowercase key -> display handle (@login or Name)
  for (const login of official.mentionedLogins) {
    contributorHandles.set(login.toLowerCase(), `@${login}`);
  }
  for (const info of authorMap.values()) {
    if (isBotIdentity(info.name, info.email, info.login)) continue;
    if (info.login) {
      contributorHandles.set(info.login.toLowerCase(), `@${info.login}`);
    } else if (info.name) {
      const k = info.name.toLowerCase();
      if (!contributorHandles.has(k)) contributorHandles.set(k, info.name);
    }
  }

  const newContributorByKey = new Map();
  for (const line of official.newContributorLines) {
    const m = line.match(/@([A-Za-z0-9-]+)/);
    const k = m ? m[1].toLowerCase() : line.toLowerCase();
    newContributorByKey.set(k, line);
  }

  // Supplement with Git-history first-time contributor check when a baseline tag exists
  if (prevTag) {
    for (const info of authorMap.values()) {
      if (isBotIdentity(info.name, info.email, info.login)) continue;
      const emailNorm = normalizeEmail(info.email);
      const nameNorm = info.name.toLowerCase();
      const loginNorm = (info.login || '').toLowerCase();

      const seenBefore =
        (emailNorm && priorAuthors.emails.has(emailNorm)) ||
        (nameNorm && priorAuthors.names.has(nameNorm)) ||
        (loginNorm && priorAuthors.logins.has(loginNorm));

      if (!seenBefore) {
        const dedupeKey = loginNorm || emailNorm || nameNorm;
        if (!newContributorByKey.has(dedupeKey)) {
          const handle = info.login ? `@${info.login}` : info.name;
          const refLink = opts.repo
            ? `[${info.firstCommit.shortSha}](https://github.com/${opts.repo}/commit/${info.firstCommit.sha})`
            : `\`${info.firstCommit.shortSha}\``;
          newContributorByKey.set(
            dedupeKey,
            `- ${handle} made their first contribution in ${refLink}`
          );
        }
      }
    }
  }

  if (contributorHandles.size > 0) {
    lines.push('### Contributors', '');
    lines.push(`Thanks to ${[...contributorHandles.values()].join(', ')} for contributing to this release.`, '');
  }

  if (newContributorByKey.size > 0) {
    lines.push('### New Contributors', '');
    for (const line of newContributorByKey.values()) {
      lines.push(line);
    }
    lines.push('');
  }

  if (opts.repo && prevTag) {
    const compareTarget = opts.tag === 'rolling' ? shortTargetSha : opts.tag;
    lines.push(
      `**Full Changelog**: https://github.com/${opts.repo}/compare/${prevTag}...${compareTarget}`,
      ''
    );
  }

  const markdown = `${lines.join('\n').trim()}\n`;
  if (opts.output) {
    fs.writeFileSync(opts.output, markdown, 'utf8');
  } else {
    process.stdout.write(markdown);
  }
}

main();
