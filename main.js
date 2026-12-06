const { app, BrowserWindow, ipcMain, dialog, safeStorage, shell, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { collect, readAccount } = require('./src/collector');
const { Store } = require('./src/store');
const { fetchApiUsage, testAdminKey } = require('./src/api');
const { writeWorkbook } = require('./src/excel');

let win;
let store;
let tray; // kept in a variable so it is not garbage-collected

const asset = name => path.join(__dirname, 'assets', name);

function showWindow() {
  if (!win || win.isDestroyed()) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createTray() {
  const img = nativeImage.createFromPath(asset(process.platform === 'darwin' ? 'tray-mac.png' : 'tray-win.png'));
  tray = new Tray(img);
  tray.setToolTip('Claude Project Tracker');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open dashboard', click: showWindow },
    {
      label: 'Update now',
      click: () => {
        showWindow();
        const run = () => win.webContents.executeJavaScript('runUpdate()').catch(() => {});
        if (win.webContents.isLoading()) win.webContents.once('did-finish-load', run); else run();
      },
    },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
  tray.on('click', showWindow);
}

function publicConfig(cfg) {
  const { adminKeyEnc, ...rest } = cfg;
  return { ...rest, hasAdminKey: Boolean(adminKeyEnc) };
}

function adminKey(cfg) {
  if (!cfg.adminKeyEnc) return null;
  try { return safeStorage.decryptString(Buffer.from(cfg.adminKeyEnc, 'base64')); } catch { return null; }
}

function state() {
  const cfg = store.getConfig();
  let sharedAccount = null;
  let data = { computers: [], sessions: [], api: null };
  try { sharedAccount = store.readSharedAccount(cfg); data = store.readAll(cfg); } catch {}
  return {
    config: publicConfig(cfg),
    detectedAccount: readAccount(),
    sharedAccount,
    hostname: os.hostname(),
    platform: process.platform,
    appVersion: app.getVersion(),
    data,
  };
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#0d0c12',
    title: 'Claude Project Tracker',
    icon: asset('icon.png'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

// Test hooks: TRACKER_USER_DATA points settings at a scratch folder; TRACKER_SNAPSHOT saves a full-page PNG and quits.
if (process.env.TRACKER_USER_DATA) app.setPath('userData', process.env.TRACKER_USER_DATA);

async function captureFullPage(file) {
  const wc = win.webContents;
  wc.debugger.attach('1.3');
  try {
    const m = await wc.debugger.sendCommand('Page.getLayoutMetrics');
    const size = m.cssContentSize || m.contentSize;
    const shot = await wc.debugger.sendCommand('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: Math.ceil(size.width), height: Math.ceil(size.height), scale: 1 },
    });
    require('fs').writeFileSync(file, Buffer.from(shot.data, 'base64'));
  } finally {
    wc.debugger.detach();
  }
}

// Windows groups the taskbar button and Start menu shortcut under this ID (matches build.appId).
if (process.platform === 'win32') app.setAppUserModelId('local.claude-project-tracker');

app.whenReady().then(() => {
  store = new Store(app.getPath('userData'));
  if (process.platform === 'darwin') app.dock.setIcon(asset('icon.png'));
  if (!store.getConfig().machineId) store.saveConfig({ machineId: crypto.randomUUID(), computerName: os.hostname() });

  ipcMain.handle('state:get', () => state());

  ipcMain.handle('setup:chooseFolder', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose a folder inside Google Drive, OneDrive, Dropbox or iCloud',
      properties: ['openDirectory', 'createDirectory'],
    });
    return r.canceled ? null : r.filePaths[0];
  });

  ipcMain.handle('setup:save', async (_e, input) => {
    const patch = {
      syncFolder: input.syncFolder,
      computerName: (input.computerName || os.hostname()).trim(),
      trackedAccount: input.trackedAccount,
      excludes: (input.excludes || []).map(s => s.trim()).filter(Boolean),
    };
    if (input.adminKey === '') patch.adminKeyEnc = null;
    else if (input.adminKey) {
      try { await testAdminKey(input.adminKey); } catch (err) { return { ok: false, error: 'Admin key check failed: ' + err.message }; }
      patch.adminKeyEnc = safeStorage.encryptString(input.adminKey).toString('base64');
    }
    const cfg = store.saveConfig(patch);
    if (!store.readSharedAccount(cfg) && cfg.trackedAccount) store.writeSharedAccount(cfg, cfg.trackedAccount);
    return { ok: true, state: state() };
  });

  ipcMain.handle('update:run', async () => {
    const cfg = store.getConfig();
    if (!cfg.syncFolder || !cfg.trackedAccount) return { ok: false, error: 'Finish setup first.' };
    const notes = [];
    const { sessions, skipped, currentAccount } = collect({ trackedAccount: cfg.trackedAccount.accountUuid, days: 30, excludes: cfg.excludes || [] });
    store.saveMachineSessions(cfg, sessions, { platform: process.platform, appVersion: app.getVersion() });
    notes.push(`Read ${sessions.length} Claude Code session${sessions.length === 1 ? '' : 's'} on this computer.`);
    if (skipped.otherAccount) notes.push(`Skipped ${skipped.otherAccount} from another Claude account.`);
    if (skipped.excluded) notes.push(`Skipped ${skipped.excluded} in do-not-track folders.`);
    if (currentAccount && currentAccount.accountUuid !== cfg.trackedAccount.accountUuid) notes.push('Claude Code on this computer is signed in to a different account right now.');

    const key = adminKey(cfg);
    let apiError = null;
    if (key) {
      try {
        store.saveApi(cfg, await fetchApiUsage(key, 30));
        notes.push('Pulled API usage and cost.');
      } catch (err) {
        apiError = err.status === 401 || err.status === 403 ? 'Admin key was refused. Check it in Settings.' : 'API update failed: ' + err.message;
      }
    }
    return { ok: true, notes, apiError, state: state() };
  });

  ipcMain.handle('colors:save', (_e, colors) => {
    const cfg = store.getConfig();
    if (!cfg.syncFolder) return null;
    return store.saveColors(cfg, colors);
  });

  ipcMain.handle('data:clearMachine', () => {
    store.clearMachine(store.getConfig());
    return state();
  });

  ipcMain.handle('shell:openDataFolder', () => {
    const dir = store.dataDir();
    if (dir) shell.openPath(dir);
  });

  ipcMain.handle('export:png', async () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const r = await dialog.showSaveDialog(win, { defaultPath: `Claude usage ${stamp}.png`, filters: [{ name: 'PNG image', extensions: ['png'] }] });
    if (r.canceled) return null;
    await captureFullPage(r.filePath);
    return r.filePath;
  });

  ipcMain.handle('export:xlsx', async (_e, sheets) => {
    const stamp = new Date().toISOString().slice(0, 10);
    const r = await dialog.showSaveDialog(win, { defaultPath: `Claude usage ${stamp}.xlsx`, filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }] });
    if (r.canceled) return null;
    await writeWorkbook(r.filePath, sheets);
    return r.filePath;
  });

  ipcMain.handle('shell:showFile', (_e, file) => shell.showItemInFolder(file));

  createWindow();
  createTray();
  if (process.env.TRACKER_SNAPSHOT) {
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      if (process.env.TRACKER_SETUP_SNAPSHOT) await captureFullPage(process.env.TRACKER_SETUP_SNAPSHOT);
      await win.webContents.executeJavaScript("document.getElementById('setup').classList.add('hidden')");
      if (process.env.TRACKER_JS) await win.webContents.executeJavaScript(process.env.TRACKER_JS);
      await new Promise(r => setTimeout(r, 1500));
      await captureFullPage(process.env.TRACKER_SNAPSHOT);
      app.quit();
    }, 3000));
  }
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
