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
const audio = require('../system-audio');
const RealController = audio.AudioController;
const mode = process.env.BASSBOOST_QA_MODE || 'ready';
const configDir = path.join(data, 'config');
fs.mkdirSync(configDir, { recursive: true });
fs.writeFileSync(path.join(configDir, 'config.txt'), '# fixture de QA\r\nInclude: bassboost.txt\r\n');
class FakeBridge {
  constructor() { this.volume = 44; this.sets = []; }
  async get() { return { volume: this.volume, muted: false, deviceId: 'qa-device' }; }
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
require('../main');
