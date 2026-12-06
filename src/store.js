// Local settings (per computer) and the shared data folder inside the user's synced cloud folder.
const fs = require('fs');
const path = require('path');

const DATA_DIR_NAME = 'Claude Project Tracker Data';

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
}

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

const safeName = s => String(s).replace(/[^\w.-]+/g, '_').slice(0, 80) || 'computer';

class Store {
  constructor(userDataDir) {
    this.configFile = path.join(userDataDir, 'config.json');
  }
  getConfig() {
    return readJson(this.configFile, {});
  }
  saveConfig(patch) {
    const cfg = { ...this.getConfig(), ...patch };
    writeJsonAtomic(this.configFile, cfg);
    return cfg;
  }
  dataDir(cfg = this.getConfig()) {
    return cfg.syncFolder ? path.join(cfg.syncFolder, DATA_DIR_NAME) : null;
  }
  machineFile(cfg) {
    return path.join(this.dataDir(cfg), 'computers', safeName(cfg.machineId) + '.json');
  }
  apiFile(cfg) {
    return path.join(this.dataDir(cfg), 'api', 'api-usage-' + safeName(cfg.machineId) + '.json');
  }

  // Account confirmed on the first computer, so later computers can warn on a mismatch.
  readSharedAccount(cfg) {
    const dir = this.dataDir(cfg);
    return dir ? readJson(path.join(dir, 'account.json')) : null;
  }
  writeSharedAccount(cfg, account) {
    writeJsonAtomic(path.join(this.dataDir(cfg), 'account.json'), { accountUuid: account.accountUuid, email: account.email });
  }

  // Merge fresh sessions into this computer's file. Older sessions stay, so history outlives Claude Code's 30-day cleanup.
  saveMachineSessions(cfg, sessions, meta) {
    const file = this.machineFile(cfg);
    const prev = readJson(file, { sessions: [] });
    const byId = new Map(prev.sessions.map(s => [s.sessionId, s]));
    for (const s of sessions) byId.set(s.sessionId, s);
    const out = { ...meta, machineId: cfg.machineId, computer: cfg.computerName, updatedAt: new Date().toISOString(), sessions: [...byId.values()] };
    writeJsonAtomic(file, out);
    return out;
  }
  clearMachine(cfg) {
    const file = this.machineFile(cfg);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
  saveApi(cfg, data) {
    writeJsonAtomic(this.apiFile(cfg), data);
  }

  // Custom colors live in the synced folder so every computer shows the same ones.
  saveColors(cfg, colors) {
    const clean = kind => Object.fromEntries(Object.entries((colors && colors[kind]) || {}).filter(([, v]) => /^#[0-9a-f]{6}$/i.test(v)));
    const out = { computers: clean('computers'), projects: clean('projects') };
    writeJsonAtomic(path.join(this.dataDir(cfg), 'colors.json'), out);
    return out;
  }

  // Read every computer's file plus the newest API report.
  readAll(cfg) {
    const dir = this.dataDir(cfg);
    const result = { computers: [], sessions: [], api: null, colors: { computers: {}, projects: {} } };
    if (!dir) return result;
    const colors = readJson(path.join(dir, 'colors.json'));
    if (colors) result.colors = { computers: colors.computers || {}, projects: colors.projects || {} };
    const cdir = path.join(dir, 'computers');
    if (fs.existsSync(cdir)) {
      for (const f of fs.readdirSync(cdir)) {
        if (!f.endsWith('.json')) continue;
        const m = readJson(path.join(cdir, f));
        if (!m || !Array.isArray(m.sessions)) continue;
        result.computers.push({ computer: m.computer, machineId: m.machineId, platform: m.platform, updatedAt: m.updatedAt, count: m.sessions.length });
        for (const s of m.sessions) result.sessions.push({ ...s, computer: m.computer });
      }
    }
    const adir = path.join(dir, 'api');
    if (fs.existsSync(adir)) {
      for (const f of fs.readdirSync(adir)) {
        if (!f.endsWith('.json')) continue;
        const a = readJson(path.join(adir, f));
        if (a && (!result.api || a.fetchedAt > result.api.fetchedAt)) result.api = a;
      }
    }
    return result;
  }
}

module.exports = { Store, DATA_DIR_NAME, writeJsonAtomic, readJson };
