// Reads Claude Code session logs (~/.claude/projects) and turns each session into one summary record.
const fs = require('fs');
const path = require('path');
const os = require('os');

const IDLE_GAP_MS = 15 * 60 * 1000; // gaps longer than this do not count as active time

function claudeDir(home = os.homedir()) {
  return process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
}

// ~/.claude.json can hold duplicate keys; JSON.parse keeps the last one, which is fine here.
function readAccount(home = os.homedir()) {
  const file = process.env.CLAUDE_CONFIG_DIR
    ? path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json')
    : path.join(home, '.claude.json');
  try {
    const a = JSON.parse(fs.readFileSync(file, 'utf8')).oauthAccount;
    if (!a || !a.accountUuid) return null;
    return { accountUuid: a.accountUuid, email: a.emailAddress || '', organizationUuid: a.organizationUuid || '' };
  } catch {
    return null;
  }
}

function readLines(file) {
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* skip partial line */ }
  }
  return out;
}

// Text a human typed, or null for tool results, meta lines and slash-command wrappers.
function humanText(rec) {
  if (rec.type !== 'user' || rec.isMeta || rec.isSidechain || !rec.message) return null;
  const c = rec.message.content;
  let text = null;
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) {
    if (c.some(p => p && p.type === 'tool_result')) return null;
    text = c.filter(p => p && p.type === 'text').map(p => p.text).join('\n');
  }
  if (!text || !text.trim()) return null;
  const t = text.trim();
  if (t.startsWith('<command-') || t.startsWith('<local-command') || t.startsWith('<bash-') || t.startsWith('Caveat:')) return null;
  return t;
}

function addUsage(tokens, u) {
  if (!u) return;
  tokens.input += u.input_tokens || 0;
  tokens.output += u.output_tokens || 0;
  tokens.cacheRead += u.cache_read_input_tokens || 0;
  tokens.cacheWrite += u.cache_creation_input_tokens || 0;
}

function sumAssistantUsage(records, tokens, modelOut, seen) {
  for (const r of records) {
    if (r.type !== 'assistant' || !r.message || !r.message.usage) continue;
    const id = r.message.id || r.requestId || r.uuid;
    if (seen.has(id)) continue; // one reply can span several log lines
    seen.add(id);
    addUsage(tokens, r.message.usage);
    const m = r.message.model;
    if (m && m !== '<synthetic>') modelOut[m] = (modelOut[m] || 0) + (r.message.usage.output_tokens || 0);
  }
}

function parseSession(file) {
  const recs = readLines(file);
  const s = {
    sessionId: path.basename(file, '.jsonl'),
    accountUuid: null, cwd: null, title: null, firstPrompt: null,
    start: null, end: null, activeMinutes: 0, prompts: 0,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    model: null, models: {}, gitBranch: null, version: null, entrypoint: null,
    costUSD: null, linesAdded: null, linesRemoved: null,
  };
  const times = [];
  let summary = null;
  for (const r of recs) {
    if (r.type === 'session-owner' && r.accountUuid) s.accountUuid = r.accountUuid;
    if (r.type === 'ai-title' && r.aiTitle) s.title = r.aiTitle;
    if (r.type === 'summary' && r.summary) summary = r.summary;
    if (r.type === 'cost-state') {
      s.costUSD = r.totalCostUSD ?? s.costUSD;
      s.linesAdded = r.totalLinesAdded ?? s.linesAdded;
      s.linesRemoved = r.totalLinesRemoved ?? s.linesRemoved;
    }
    if (r.cwd && !s.cwd) s.cwd = r.cwd;
    if (r.gitBranch && !s.gitBranch) s.gitBranch = r.gitBranch;
    if (r.version) s.version = r.version;
    if (r.entrypoint && !s.entrypoint) s.entrypoint = r.entrypoint;
    if (r.timestamp && !r.isSidechain) {
      const t = Date.parse(r.timestamp);
      if (!Number.isNaN(t)) times.push(t);
    }
    const text = humanText(r);
    if (text) {
      s.prompts++;
      if (!s.firstPrompt) s.firstPrompt = text;
    }
  }
  if (!s.prompts || !times.length) return null;

  const seen = new Set();
  sumAssistantUsage(recs, s.tokens, s.models, seen);
  // Subagent logs live in <project>/<sessionId>/subagents/*.jsonl; their tokens belong to this session.
  const subDir = path.join(path.dirname(file), s.sessionId, 'subagents');
  if (fs.existsSync(subDir)) {
    for (const f of fs.readdirSync(subDir)) {
      if (f.endsWith('.jsonl')) sumAssistantUsage(readLines(path.join(subDir, f)), s.tokens, s.models, seen);
    }
  }
  s.tokens.total = s.tokens.input + s.tokens.output + s.tokens.cacheRead + s.tokens.cacheWrite;
  s.model = Object.entries(s.models).sort((a, b) => b[1] - a[1])[0]?.[0] || null;

  times.sort((a, b) => a - b);
  let active = 0;
  for (let i = 1; i < times.length; i++) {
    const gap = times[i] - times[i - 1];
    if (gap <= IDLE_GAP_MS) active += gap;
  }
  s.activeMinutes = Math.round(active / 60000 * 10) / 10;
  s.start = new Date(times[0]).toISOString();
  s.end = new Date(times[times.length - 1]).toISOString();
  if (!s.title) s.title = summary || s.firstPrompt.slice(0, 80);
  s.project = s.cwd ? s.cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || s.cwd : 'Unknown folder';
  return s;
}

function isExcluded(cwd, excludes) {
  if (!cwd) return false;
  const norm = p => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const c = norm(cwd);
  return excludes.some(e => e.trim() && (c === norm(e.trim()) || c.startsWith(norm(e.trim()) + '/')));
}

// Collect sessions that ended within `days`, belong to the tracked account and are not in excluded folders.
// Sessions without a session-owner line (older Claude Code) count as the account signed in right now.
function collect({ trackedAccount, days = 30, excludes = [], home } = {}) {
  const root = path.join(claudeDir(home), 'projects');
  const current = readAccount(home);
  const since = Date.now() - days * 86400000;
  const sessions = [];
  const skipped = { otherAccount: 0, excluded: 0, old: 0 };
  if (!fs.existsSync(root)) return { sessions, skipped, currentAccount: current };
  for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const pdir = path.join(root, dir.name);
    for (const f of fs.readdirSync(pdir)) {
      if (!f.endsWith('.jsonl')) continue;
      const file = path.join(pdir, f);
      if (fs.statSync(file).mtimeMs < since) { skipped.old++; continue; }
      let s;
      try { s = parseSession(file); } catch { continue; }
      if (!s) continue;
      if (Date.parse(s.end) < since) { skipped.old++; continue; }
      const owner = s.accountUuid || (current && current.accountUuid);
      if (trackedAccount && owner !== trackedAccount) { skipped.otherAccount++; continue; }
      if (isExcluded(s.cwd, excludes)) { skipped.excluded++; continue; }
      delete s.models;
      sessions.push(s);
    }
  }
  return { sessions, skipped, currentAccount: current };
}

module.exports = { collect, parseSession, readAccount, humanText, isExcluded };
