const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { collect, parseSession, isExcluded } = require('../src/collector');

const ACCT = 'acct-1111';
const t0 = Date.now() - 2 * 86400000;
const ts = min => new Date(t0 + min * 60000).toISOString();

function line(o) { return JSON.stringify(o); }
function makeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cpt-'));
  fs.writeFileSync(path.join(home, '.claude.json'), '{"oauthAccount":{"accountUuid":"' + ACCT + '","emailAddress":"a@b.c"},"x":1,"x":2}');
  const proj = path.join(home, '.claude', 'projects', 'C--work-MyApp');
  fs.mkdirSync(proj, { recursive: true });
  const base = { cwd: 'C:\\work\\MyApp', sessionId: 's1', gitBranch: 'main', version: '2.1.0', entrypoint: 'cli' };
  fs.writeFileSync(path.join(proj, 's1.jsonl'), [
    line({ type: 'session-owner', accountUuid: ACCT, sessionId: 's1' }),
    line({ ...base, type: 'user', timestamp: ts(0), isMeta: true, message: { role: 'user', content: 'meta stuff' } }),
    line({ ...base, type: 'user', timestamp: ts(0), message: { role: 'user', content: '<command-name>/clear</command-name>' } }),
    line({ ...base, type: 'user', timestamp: ts(1), message: { role: 'user', content: 'Build a tracker app' } }),
    line({ ...base, type: 'assistant', timestamp: ts(2), message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 10, cache_creation_input_tokens: 5 } } }),
    line({ ...base, type: 'assistant', timestamp: ts(2), message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 10, cache_creation_input_tokens: 5 } } }),
    line({ ...base, type: 'user', timestamp: ts(3), message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } }),
    line({ ...base, type: 'user', timestamp: ts(5), message: { role: 'user', content: [{ type: 'text', text: 'Now add charts' }] } }),
    line({ ...base, type: 'assistant', timestamp: ts(6), message: { id: 'm2', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 5 } } }),
    line({ ...base, type: 'user', timestamp: ts(120), message: { role: 'user', content: 'back after lunch' } }),
    line({ type: 'ai-title', aiTitle: 'Tracker app', sessionId: 's1' }),
    line({ type: 'cost-state', sessionId: 's1', totalCostUSD: 1.25, totalLinesAdded: 40, totalLinesRemoved: 3 }),
    '{"broken json',
  ].join('\n'));
  // subagent tokens count toward the parent session
  fs.mkdirSync(path.join(proj, 's1', 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(proj, 's1', 'subagents', 'agent-a.jsonl'), line({ type: 'assistant', isSidechain: true, timestamp: ts(4), message: { id: 'sub1', model: 'claude-haiku-5-5', usage: { input_tokens: 7, output_tokens: 3 } } }));
  // a session from another account
  fs.writeFileSync(path.join(proj, 's2.jsonl'), [
    line({ type: 'session-owner', accountUuid: 'someone-else', sessionId: 's2' }),
    line({ ...base, sessionId: 's2', type: 'user', timestamp: ts(10), message: { role: 'user', content: 'not mine' } }),
  ].join('\n'));
  return { home, proj };
}

test('parseSession reads title, first prompt, tokens, time and cost', () => {
  const { proj } = makeHome();
  const s = parseSession(path.join(proj, 's1.jsonl'));
  assert.equal(s.title, 'Tracker app');
  assert.equal(s.firstPrompt, 'Build a tracker app');
  assert.equal(s.prompts, 3);
  assert.equal(s.project, 'MyApp');
  assert.equal(s.accountUuid, ACCT);
  // m1 counted once + m2 + subagent
  assert.deepEqual(s.tokens, { input: 117, output: 58, cacheRead: 10, cacheWrite: 5, total: 190 });
  assert.equal(s.model, 'claude-opus-5-5');
  assert.equal(s.activeMinutes, 6); // 0 -> 6 min; the 114-minute gap is idle
  assert.equal(s.costUSD, 1.25);
  assert.equal(s.linesAdded, 40);
  assert.equal(s.gitBranch, 'main');
});

test('collect skips other accounts and excluded folders', () => {
  const { home } = makeHome();
  let r = collect({ trackedAccount: ACCT, home });
  assert.equal(r.sessions.length, 1);
  assert.equal(r.skipped.otherAccount, 1);
  assert.equal(r.currentAccount.email, 'a@b.c');
  r = collect({ trackedAccount: ACCT, home, excludes: ['C:/work'] });
  assert.equal(r.sessions.length, 0);
  assert.equal(r.skipped.excluded, 1);
});

test('isExcluded matches folder and subfolders only', () => {
  assert.ok(isExcluded('C:\\work\\MyApp', ['c:/work']));
  assert.ok(!isExcluded('C:\\workshop', ['C:\\work']));
  assert.ok(isExcluded('/Users/me/secret/x', ['/Users/me/secret/']));
});
