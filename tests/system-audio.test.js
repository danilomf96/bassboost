'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { AudioController, ApoConfig, atomicWrite, includeSuffix, disableStockDemo, cleanSettings, DEFAULTS } = require('../system-audio');
const math = require('../audio-math');
const workRoot = path.join(__dirname, '.work');

async function folder(t, beforeCleanup = async () => {}) {
  await fs.mkdir(workRoot, { recursive: true });
  const dir = await fs.mkdtemp(path.join(workRoot, 'unit-'));
  t.after(async () => {
    await beforeCleanup();
    assert.ok(path.resolve(dir).startsWith(path.resolve(workRoot) + path.sep));
    await fs.rm(dir, { recursive: true, force: true });
  });
  return dir;
}
class FakeBridge {
  constructor(volume = 42) { this.volume = volume; this.deviceId = 'fake-output'; this.sets = []; this.closed = false; }
  async get() { return { volume: this.volume, muted: false, deviceId: this.deviceId }; }
  async format() { return { channels: 2, sampleRate: 48000, channelMask: 3, deviceId: this.deviceId }; }
  async set(volume) { this.sets.push(volume); await delay(3); this.volume = volume; return this.get(); }
  async close() { this.closed = true; }
}
class FakeApo {
  constructor() { this.configDir = 'fixture-config'; this.writes = []; this.permission = false; this.grants = 0; }
  async detect() { return this.configDir; }
  async ensureInclude() { this.include = true; }
  async write(settings) {
    if (this.permission) throw Object.assign(new Error('Sem acesso (fixture)'), { code: 'EACCES' });
    this.writes.push({ ...settings });
  }
  async grantPermission() { this.grants++; await delay(20); this.permission = false; }
}
async function controller(t, { volume = 42, saved, apo = new FakeApo(), bridge = new FakeBridge(volume) } = {}) {
  let instance;
  const dir = await folder(t, async () => { if (instance && !instance.closing) await instance.close(); });
  if (saved) await fs.writeFile(path.join(dir, 'settings.json'), JSON.stringify(saved));
  instance = new AudioController({ userData: dir, bridge, apo });
  await instance.initialize();
  return { instance, dir, bridge, apo };
}

for (const encoding of ['utf8', 'utf8-bom', 'utf16le', 'utf16be']) {
  test(`Include mantém bytes e backup em ${encoding}`, async t => {
    const dir = await folder(t);
    const originalText = '# Configuração do usuário: ação\r\nPreamp: -2 dB';
    let original = Buffer.from(originalText, encoding.startsWith('utf16') ? 'utf16le' : 'utf8');
    if (encoding === 'utf16le') original = Buffer.concat([Buffer.from([255, 254]), original]);
    if (encoding === 'utf16be') original = Buffer.concat([Buffer.from([254, 255]), original.swap16()]);
    if (encoding === 'utf8-bom') original = Buffer.concat([Buffer.from([239, 187, 191]), original]);
    await fs.writeFile(path.join(dir, 'config.txt'), original);
    const apo = new ApoConfig(); apo.configDir = dir;
    assert.equal(await apo.ensureInclude(), true);
    const result = await fs.readFile(path.join(dir, 'config.txt'));
    assert.deepEqual(result.subarray(0, original.length), original);
    assert.deepEqual(await fs.readFile(path.join(dir, 'config.txt.bak')), original);
    assert.equal(includeSuffix(result), null);
    assert.equal(await apo.ensureInclude(), false);
    assert.deepEqual(await fs.readFile(path.join(dir, 'config.txt')), result);
  });
}
test('Include comentado não conta; Include ativo aceita espaços, aspas e caminho relativo', () => {
  assert.ok(includeSuffix(Buffer.from('# Include: bassboost.txt\n')));
  for (const line of ['Include: bassboost.txt', '  Include : "bassboost.txt" # teste', 'Include: .\\bassboost.txt', 'include: ./bassboost.txt'])
    assert.equal(includeSuffix(Buffer.from(line)), null);
});
test('backup anterior nunca é sobrescrito e config vazio é suportado', async t => {
  const dir = await folder(t);
  const apo = new ApoConfig(); apo.configDir = dir;
  await fs.writeFile(path.join(dir, 'config.txt.bak'), 'backup original');
  await apo.ensureInclude();
  assert.equal(await fs.readFile(path.join(dir, 'config.txt'), 'utf8'), 'Include: bassboost.txt\r\n');
  assert.equal(await fs.readFile(path.join(dir, 'config.txt.bak'), 'utf8'), 'backup original');
});
const STOCK_CONFIG = 'Preamp: -6 dB\r\nInclude: example.txt\r\nGraphicEQ: 25 0; 40 0; 63 0; 100 0; 160 0; 250 0; 400 0; 630 0; 1000 0; 1600 0; 2500 0; 4000 0; 6300 0; 10000 0; 16000 0\r\n';
test('config de demonstração do APO é comentado, com backup do original', async t => {
  const dir = await folder(t);
  await fs.writeFile(path.join(dir, 'config.txt'), STOCK_CONFIG);
  const apo = new ApoConfig(); apo.configDir = dir;
  assert.equal(await apo.ensureInclude(), true);
  assert.equal(await fs.readFile(path.join(dir, 'config.txt'), 'utf8'),
    STOCK_CONFIG.trimEnd().split('\r\n').map(line => '# [BassBoost] ' + line).join('\r\n') + '\r\nInclude: bassboost.txt\r\n');
  assert.equal(await fs.readFile(path.join(dir, 'config.txt.bak'), 'utf8'), STOCK_CONFIG);
  assert.equal(apo.otherFilters, false);
  const settled = await fs.readFile(path.join(dir, 'config.txt'));
  assert.equal(await apo.ensureInclude(), false);
  assert.deepEqual(await fs.readFile(path.join(dir, 'config.txt')), settled);
});
test('config com filtros próprios do usuário nunca é alterado', async t => {
  const dir = await folder(t);
  const custom = STOCK_CONFIG + 'Filter: ON PK Fc 1000 Hz Gain -3 dB Q 2\r\nInclude: bassboost.txt\r\n';
  await fs.writeFile(path.join(dir, 'config.txt'), custom);
  const apo = new ApoConfig(); apo.configDir = dir;
  assert.equal(await apo.ensureInclude(), false);
  assert.equal(await fs.readFile(path.join(dir, 'config.txt'), 'utf8'), custom);
  assert.equal(apo.otherFilters, true);
});
test('desativação da demonstração preserva BOM e UTF-16', () => {
  const utf16 = Buffer.concat([Buffer.from([255, 254]), Buffer.from('Preamp: -6 dB\r\nInclude: bassboost.txt\r\n', 'utf16le')]);
  const result = disableStockDemo(utf16);
  assert.equal(result.state, 'disabled');
  assert.deepEqual(result.data, Buffer.concat([Buffer.from([255, 254]), Buffer.from('# [BassBoost] Preamp: -6 dB\r\nInclude: bassboost.txt\r\n', 'utf16le')]));
  assert.equal(disableStockDemo(Buffer.from('# só comentários\nInclude: bassboost.txt\n')).state, 'clean');
});
test('config UTF-16 incompleto é rejeitado sem alterar arquivo', async t => {
  const dir = await folder(t);
  const malformed = Buffer.from([255, 254, 70]);
  await fs.writeFile(path.join(dir, 'config.txt'), malformed);
  const apo = new ApoConfig(); apo.configDir = dir;
  await assert.rejects(apo.ensureInclude(), /UTF-16 incompleto/);
  assert.deepEqual(await fs.readFile(path.join(dir, 'config.txt')), malformed);
});
test('substituição atômica nunca expõe conteúdo parcial a leitores concorrentes', async t => {
  const dir = await folder(t), file = path.join(dir, 'bassboost.txt');
  const versions = ['A'.repeat(16000), 'B'.repeat(32000)];
  await atomicWrite(file, versions[0]);
  let running = true, reads = 0;
  const reader = (async () => {
    while (running) { assert.ok(versions.includes(await fs.readFile(file, 'utf8'))); reads++; }
  })();
  try { for (let i = 0; i < 30; i++) await atomicWrite(file, versions[i % 2]); }
  finally { running = false; await reader; }
  assert.ok(reads > 0);
  assert.deepEqual(await fs.readdir(dir), ['bassboost.txt']);
});
test('falha de rename preserva destino e remove temporário', async t => {
  const dir = await folder(t), target = path.join(dir, 'destination');
  await fs.mkdir(target);
  await assert.rejects(atomicWrite(target, 'new'));
  assert.ok((await fs.stat(target)).isDirectory());
  assert.deepEqual(await fs.readdir(dir), ['destination']);
});
test('preferências inválidas são saneadas e defaults permanecem protegidos', () => {
  assert.deepEqual(cleanSettings({ bass: -1, boostDb: '10', bypass: 1, protecao: null }), DEFAULTS);
  assert.deepEqual(cleanSettings({ bass: 18, boostDb: 10, bypass: true, protecao: false }), { bass: 18, boostDb: 10, bypass: true, protecao: false });
});
test('ausência do APO desabilita filtros e boost, mantendo volume até 100', async t => {
  const apo = new FakeApo(); apo.configDir = null;
  const { instance, bridge } = await controller(t, { apo });
  assert.equal(instance.getStatus().apoState, 'missing');
  assert.throws(() => instance.setBass(8), /Configure/);
  assert.throws(() => instance.setVolume(101), /Configure/);
  await instance.setVolume(65);
  assert.deepEqual(bridge.sets, [65]);
});
test('volume 0/100/200 mapeia Core Audio e boost corretamente', async t => {
  const { instance, bridge } = await controller(t);
  for (const [value, windows, boost] of [[0, 0, 0], [100, 100, 0], [150, 100, 5], [200, 100, 10], [70, 70, 0]]) {
    await instance.setVolume(value);
    assert.equal(bridge.sets.at(-1), windows);
    assert.equal(instance.getStatus().boostDb, boost);
    assert.equal(instance.getStatus().volume, value);
  }
});
test('comandos de volume concorrentes preservam o último valor sem fila ilimitada', async t => {
  const { instance, bridge } = await controller(t);
  await Promise.all(Array.from({ length: 101 }, (_, i) => instance.setVolume(100 + i)));
  assert.equal(instance.getStatus().volume, 200);
  assert.equal(instance.settings.boostDb, 10);
  assert.ok(bridge.sets.length <= 3);
});
test('mudança externa e troca de dispositivo removem boost persistido', async t => {
  const { instance, bridge } = await controller(t, { volume: 100 });
  await instance.setVolume(180);
  await instance.volumeDrain;
  bridge.volume = 49;
  await instance.pollVolume();
  assert.equal(instance.getStatus().volume, 49);
  assert.equal(instance.settings.boostDb, 0);
  await instance.setVolume(160);
  await instance.volumeDrain;
  bridge.deviceId = 'new-device';
  await instance.pollVolume();
  assert.equal(instance.settings.boostDb, 0);
});
test('debounce agrega gestos por 50 ms e fechamento grava imediatamente o último estado', async t => {
  const { instance, apo, dir } = await controller(t);
  const initial = apo.writes.length;
  instance.setBass(7); instance.setBass(8); instance.setBass(9);
  await delay(20);
  assert.equal(apo.writes.length, initial);
  await delay(70);
  assert.equal(apo.writes.length, initial + 1);
  assert.equal(apo.writes.at(-1).bass, 9);
  instance.setBass(17.5); instance.setBypass(true); instance.setProtecao(false);
  await instance.close();
  assert.equal(apo.writes.at(-1).bass, 17.5);
  assert.equal(apo.writes.at(-1).bypass, true);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'settings.json'))), { bass: 17.5, boostDb: 0, bypass: true, protecao: false });
});
test('erro EACCES e cliques concorrentes concedem permissão uma vez, sem UAC real', async t => {
  const apo = new FakeApo(); apo.permission = true;
  const { instance } = await controller(t, { apo });
  assert.equal(instance.apoState, 'permission');
  await Promise.all([instance.grantPermission(), instance.grantPermission(), instance.grantPermission()]);
  assert.equal(apo.grants, 1);
  assert.equal(instance.apoState, 'ready');
  assert.equal(apo.include, true);
  await assert.rejects(instance.grantPermission(), /Nenhuma permissão/);
});
test('cancelar permissão mantém erro recuperável, sem marcar ativo', async t => {
  const apo = new FakeApo(); apo.permission = true;
  apo.grantPermission = async () => { throw new Error('Permissão cancelada'); };
  const { instance } = await controller(t, { apo });
  await assert.rejects(instance.grantPermission(), /cancelada/);
  assert.equal(instance.apoState, 'permission');
  assert.equal(instance.getStatus().permissionBusy, false);
});
for (const volume of [40, 100]) {
  test(`reabertura conserva grave/bypass/proteção e trata boost com Windows em ${volume}%`, async t => {
    const saved = { bass: 12.5, boostDb: 6, bypass: true, protecao: false };
    const { instance, bridge } = await controller(t, { volume, saved });
    assert.equal(instance.settings.bass, 12.5);
    assert.equal(instance.settings.bypass, true);
    assert.equal(instance.settings.protecao, false);
    assert.equal(instance.settings.boostDb, volume === 100 ? 6 : 0);
    assert.equal(instance.getStatus().volume, volume === 100 ? 160 : 40);
    assert.deepEqual(bridge.sets, []); // Opening never raises real Windows volume.
  });
}
test('poll iniciado antes de fechar não muda preferências nem cria timers depois do flush', async t => {
  const { instance, bridge, dir } = await controller(t, { volume: 100 });
  await instance.setVolume(170);
  await instance.volumeDrain;
  let resolveGet;
  bridge.get = () => new Promise(resolve => { resolveGet = resolve; });
  const polling = instance.pollVolume();
  await instance.close();
  resolveGet({ volume: 20, muted: false, deviceId: 'fake-output' });
  await polling;
  await delay(170);
  assert.equal(instance.settings.boostDb, 7);
  assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'settings.json'))).boostDb, 7);
});
test('resposta atrasada do polling não sobrescreve comando de volume mais recente', async t => {
  const { instance, bridge } = await controller(t, { volume: 100 });
  let resolveGet;
  bridge.get = () => new Promise(resolve => { resolveGet = resolve; });
  const polling = instance.pollVolume();
  bridge.set = async value => ({ volume: value, muted: false, deviceId: 'fake-output' });
  await instance.setVolume(190);
  resolveGet({ volume: 20, muted: false, deviceId: 'fake-output' });
  await polling;
  assert.equal(instance.getStatus().volume, 190);
});
test('APO real em fixture escreve arquivo exato e mantém efeito após fechar', async t => {
  const dir = await folder(t), config = path.join(dir, 'config');
  await fs.mkdir(config);
  // Pro runtime only inspects an Include already configured by the user.
  await fs.writeFile(path.join(config, 'config.txt'), '# custom\nInclude: bassboost.txt\n');
  await fs.writeFile(path.join(config, 'config.txt.bak'), '# custom\n');
  const apo = new ApoConfig(); apo.configDir = config; apo.detect = async () => config;
  const instance = new AudioController({ userData: path.join(dir, 'user'), apo, bridge: new FakeBridge(100) });
  await instance.initialize();
  instance.setBass(18); await instance.setVolume(200);
  await instance.close();
  assert.equal(await fs.readFile(path.join(config, 'bassboost.txt'), 'utf8'), math.formatConfig({ bass: 18, boostDb: 10, bypass: false, protecao: true }));
  assert.equal(await fs.readFile(path.join(config, 'config.txt'), 'utf8'), '# custom\nInclude: bassboost.txt\n');
  assert.equal(await fs.readFile(path.join(config, 'config.txt.bak'), 'utf8'), '# custom\n');
});
