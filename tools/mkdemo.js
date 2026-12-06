// Builds a scratch userData + synced folder with one fake extra computer and fake API data, for screenshots only.
// Usage: node tools/mkdemo.js <empty scratch folder>   (DELETES that folder first)
// Then: TRACKER_USER_DATA=<folder>/userdata TRACKER_SNAPSHOT=out.png npm start
const fs = require('fs'), path = require('path');
const { readAccount } = require('../src/collector');
const root = process.argv[2];
if (!root) { console.error('Usage: node tools/mkdemo.js <scratch folder>'); process.exit(1); }
const ud = path.join(root, 'userdata'), sync = path.join(root, 'sync');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(ud, { recursive: true });
const data = path.join(sync, 'Claude Project Tracker Data');
fs.mkdirSync(path.join(data, 'computers'), { recursive: true });
fs.mkdirSync(path.join(data, 'api'), { recursive: true });
const a = readAccount();
fs.writeFileSync(path.join(ud, 'config.json'), JSON.stringify({ machineId: 'this-pc', computerName: 'Office PC', syncFolder: sync, trackedAccount: { accountUuid: a.accountUuid, email: 'you@example.com' }, excludes: [] }));

let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const projects = ['MyApp', 'Thesis Analysis', 'GIS Scripts', 'Website'];
const sessions = [];
for (let i = 0; i < 26; i++) {
  const start = Date.now() - rnd() * 29 * 86400000;
  const mins = 5 + rnd() * 90;
  const p = projects[Math.floor(rnd() * projects.length)];
  sessions.push({ sessionId: 'mac-' + i, cwd: '/Users/demo/code/' + p, project: p, title: 'Demo session ' + i, firstPrompt: 'Example prompt ' + i, start: new Date(start).toISOString(), end: new Date(start + mins * 60000 * 1.4).toISOString(), activeMinutes: Math.round(mins), prompts: 1 + Math.floor(rnd() * 12), tokens: { input: 1000, output: 20000, cacheRead: Math.round(rnd() * 8e6), cacheWrite: 2e5, total: Math.round(rnd() * 8e6) + 221000 }, model: rnd() > 0.3 ? 'claude-opus-5-5' : 'claude-sonnet-5-5', gitBranch: 'main', costUSD: rnd() * 6, linesAdded: Math.round(rnd() * 200), linesRemoved: Math.round(rnd() * 50) });
}
fs.writeFileSync(path.join(data, 'computers', 'macbook.json'), JSON.stringify({ machineId: 'macbook', computer: 'MacBook Air', platform: 'darwin', updatedAt: new Date().toISOString(), sessions }));

const keys = { k1: 'zotero-helper', k2: 'gis-script', k3: 'website-chatbot' };
const usage = [], cost = [];
for (let d = 29; d >= 0; d--) {
  const date = new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
  for (const [k, w] of [['k1', 1], ['k2', 2.5], ['k3', 0.6]]) for (const m of ['claude-sonnet-5-5', 'claude-haiku-5-5']) {
    if (rnd() < 0.25) continue;
    const total = Math.round(rnd() * 4e5 * w * (m.includes('haiku') ? 0.5 : 1));
    usage.push({ date, keyId: k, model: m, input: total * 0.7, output: total * 0.3, cacheRead: 0, cacheWrite: 0, total, requests: Math.round(total / 3000) });
    cost.push({ date, keyId: k, model: m, usd: total / 1e6 * (m.includes('haiku') ? 2 : 6) });
  }
}
fs.writeFileSync(path.join(data, 'api', 'api-usage-macbook.json'), JSON.stringify({ fetchedAt: new Date().toISOString(), dataRefreshedAt: new Date().toISOString(), keyNames: keys, usage, cost }));
console.log(ud);
