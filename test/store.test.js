const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/store');

test('colors save to the synced folder and bad values are dropped', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cpt-store-'));
  const store = new Store(path.join(root, 'userdata'));
  const cfg = store.saveConfig({ machineId: 'pc1', computerName: 'PC 1', syncFolder: path.join(root, 'sync') });
  const saved = store.saveColors(cfg, { projects: { myapp: '#FF4FA3', bad: 'red' }, computers: { 'PC 1': '#00a888', x: '#123' } });
  assert.deepEqual(saved, { projects: { myapp: '#FF4FA3' }, computers: { 'PC 1': '#00a888' } });
  assert.deepEqual(store.readAll(cfg).colors, saved);
});

test('readAll gives empty colors when none are saved', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cpt-store-'));
  const store = new Store(path.join(root, 'userdata'));
  const cfg = store.saveConfig({ machineId: 'pc1', syncFolder: path.join(root, 'sync') });
  assert.deepEqual(store.readAll(cfg).colors, { computers: {}, projects: {} });
});
