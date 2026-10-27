'use strict';
// Test entrypoint only. Excluded from the portable package; never touches system audio.
const { app, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const data = process.env.BASSBOOST_QA_DATA;
if (!data || !path.resolve(data).startsWith(path.join(__dirname, '.work') + path.sep)) throw new Error('Fixture inválida.');
app.setPath('userData', path.join(data, 'userData'));
app.setPath('crashDumps', path.join(data, 'crashes'));
app.disableHardwareAcceleration();
const audio = require('../src/main/sistema/system-audio');
const RealController = audio.AudioController;
const mode = process.env.BASSBOOST_QA_MODE || 'ready';
const configDir = path.join(data, 'config');
fs.mkdirSync(configDir, { recursive: true });
fs.writeFileSync(path.join(configDir, 'config.txt'), '# fixture de QA\r\nInclude: bassboost.txt\r\n');
class FakeBridge {
  constructor() { this.volume = 44; this.sets = []; this.exclusiveCalls = []; global.__qaBridge = this; }
  // global.__qaJack simulates the P2 jack sensing: true plugged, false unplugged, undefined not reported.
  async get() { return { volume: this.volume, muted: false, deviceId: 'qa-device', jack: global.__qaJack ?? null }; }
  async exclusive(mute, ids = []) { this.exclusiveCalls.push({ mute, ids }); return { changed: mute ? ['qa-session'] : [], restored: mute ? 0 : ids.length }; }
  async format() { return { channels: 2, sampleRate: 48000, channelMask: 3, deviceId: 'qa-device' }; }
  async set(value) { this.volume = value; this.sets.push(value); return this.get(); }
  async close() {}
}
class FixtureApo extends audio.ApoConfig {
  constructor() { super(); this.configDir = mode === 'missing' ? null : configDir; this.blocked = mode === 'permission'; this.grants = 0; }
  async detect() { return this.configDir; }
  async write(settings, pro) {
    if (this.blocked) throw Object.assign(new Error('Acesso negado (simulado)'), { code: 'EACCES' });
    return super.write(settings, pro);
  }
  async grantPermission() { this.grants++; this.blocked = false; }
}
audio.AudioController = class extends RealController {
  constructor() { super({ userData: app.getPath('userData'), bridge: new FakeBridge(), apo: new FixtureApo() }); global.__qaController = this; }
};
global.__qaDialogs = [];
dialog.showErrorBox = (title, message) => { global.__qaDialogs.push({ title, message }); };
// The close question is answered by global.__qaCloseResponse (0 keeps playing, 1 closes) and recorded, never shown.
global.__qaCloseAsks = [];
dialog.showMessageBox = async (...args) => { global.__qaCloseAsks.push(args.at(-1).message); return { response: global.__qaCloseResponse ?? 0 }; };
// Display-sleep blocks are recorded; global.__qaBattery simulates battery power (emit 'on-battery'/'on-ac' to notify).
const { powerSaveBlocker } = require('electron');
global.__qaAwake = { starts: 0, active: new Set() };
const startBlock = powerSaveBlocker.start.bind(powerSaveBlocker), stopBlock = powerSaveBlocker.stop.bind(powerSaveBlocker);
powerSaveBlocker.start = type => { const id = startBlock(type); global.__qaAwake.starts++; global.__qaAwake.active.add(id); return id; };
powerSaveBlocker.stop = id => { global.__qaAwake.active.delete(id); return stopBlock(id); };
app.whenReady().then(() => { require('electron').powerMonitor.isOnBatteryPower = () => global.__qaBattery === true; });
require('../src/main/main');
