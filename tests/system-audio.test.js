'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { AudioController, ApoConfig, atomicWrite, includeSuffix, disableStockDemo, cleanSettings, DEFAULTS } = require('../src/main/sistema/system-audio');
const math = require('../src/shared/audio-math');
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
  async get() { return { volume: this.volume, muted: false, deviceId: this.deviceId, jack: this.jack ?? null }; }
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
// Each output keeps its own level; the bridge answers for whichever name the controller targets.
class StageBridge extends FakeBridge {
  constructor() { super(); this.device = ''; this.levels = { '': 30, 'Alto-falantes (Realtek(R) Audio)': 100 }; }
  async get() { return { volume: this.levels[this.device], muted: false, deviceId: `id:${this.device}`, deviceName: this.device || 'Fones de ouvido (H848 Wireless headset)', fallback: false }; }
  async set(volume) { this.sets.push([this.device, volume]); this.levels[this.device] = volume; return this.get(); }
}
test('volume controla a saída do palco escolhida, persiste e já abre nela', async t => {
  const stage = 'Alto-falantes (Realtek(R) Audio)';
  const { instance, bridge, dir } = await controller(t, { bridge: new StageBridge() });
  assert.equal(instance.getStatus().volume, 30);
  const status = await instance.setOutputDevice(stage);
  assert.equal(bridge.device, stage);
  assert.equal(status.volume, 100);
  assert.equal(status.deviceName, stage);
  await instance.setVolume(40);
  assert.deepEqual(bridge.sets, [[stage, 40]]);
  assert.equal(bridge.levels[''], 30); // The Windows default is left alone.
  await instance.setOutputDevice(stage); // Same output again: nothing to switch.
  await assert.rejects(instance.setOutputDevice(5), /Saída de áudio inválida/);
  await instance.close();
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'output.json'), 'utf8')), { device: stage });
  assert.deepEqual(Object.keys(JSON.parse(await fs.readFile(path.join(dir, 'settings.json'), 'utf8'))).sort(), ['bass', 'boostDb', 'bypass', 'protecao']);
  const bridge2 = new StageBridge();
  const reopened = new AudioController({ userData: dir, bridge: bridge2, apo: new FakeApo() });
  t.after(() => reopened.close());
  await reopened.initialize();
  assert.equal(bridge2.device, stage);
  assert.equal(reopened.getStatus().volume, 100); // the stage output's level in this fresh fake, not the default's 30
});
test('leitura em andamento da saída anterior não sobrescreve a nova saída do palco', async t => {
  const { instance, bridge } = await controller(t, { bridge: new StageBridge() });
  const read = bridge.get;
  let resolveGet;
  bridge.get = () => new Promise(resolve => { resolveGet = resolve; });
  const poll = instance.pollVolume();
  await instance.setOutputDevice('Alto-falantes (Realtek(R) Audio)');
  resolveGet({ volume: 5, muted: false, deviceId: 'id:', deviceName: 'antiga', fallback: false });
  await poll;
  assert.notEqual(instance.getStatus().volume, 5);
  bridge.get = read;
  await instance.pollVolume();
  assert.equal(instance.getStatus().volume, 100);
  assert.equal(instance.getStatus().deviceName, 'Alto-falantes (Realtek(R) Audio)');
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

test('FADE OUT leva o volume a zero e FADE IN "volta" ao nível anterior', async t => {
  const { instance, bridge } = await controller(t, { volume: 60 });
  await instance.startFade({ direction: 'out', seconds: 0.3, level: 0 });
  assert.equal(instance.getStatus().fading, 'out');
  await instance.activeFade.promise;
  assert.equal(bridge.volume, 0);
  assert.equal(instance.getStatus().fadeParked, 60);
  assert.equal(instance.getStatus().fading, null);
  assert.ok(bridge.sets.every((value, i, all) => !i || value <= all[i - 1]), 'rampa descendente');
  bridge.sets.length = 0;
  await instance.startFade({ direction: 'in', seconds: 0.3, level: 'last' });
  await instance.activeFade.promise;
  assert.equal(bridge.volume, 60);
  assert.equal(instance.getStatus().fadeParked, null);
  assert.ok(bridge.sets.every((value, i, all) => !i || value >= all[i - 1]), 'rampa ascendente');
  await assert.rejects(instance.startFade({ direction: 'in', seconds: 0.3, level: 'last' }), /nível anterior/);
});

test('FADE IN seco sobe do volume de repouso (50%) até 90% ou 100%', async t => {
  const { instance, bridge } = await controller(t, { volume: 50 });
  await instance.startFade({ direction: 'in', seconds: 0.2, level: 100 });
  await instance.activeFade.promise;
  assert.equal(bridge.sets[0] >= 50, true);
  assert.equal(bridge.volume, 100);
  bridge.volume = 50; await instance.pollVolume();
  await instance.startFade({ direction: 'in', seconds: 0.2, level: 90 });
  await instance.activeFade.promise;
  assert.equal(bridge.volume, 90);
  await assert.rejects(instance.startFade({ direction: 'in', seconds: 0.2, level: 90 }), /já está/);
});

test('o mesmo botão interrompe o fade e o volume manual vence', async t => {
  const { instance, bridge } = await controller(t, { volume: 80 });
  await instance.startFade({ direction: 'out', seconds: 5, level: 0 });
  await delay(120);
  await instance.startFade({ direction: 'out', seconds: 5, level: 0 });
  assert.equal(instance.getStatus().fading, null);
  const stopped = bridge.volume;
  assert.ok(stopped > 0 && stopped < 80);
  await delay(120);
  assert.equal(bridge.volume, stopped);
  await instance.startFade({ direction: 'out', seconds: 5, level: 0 });
  await delay(60);
  await instance.setVolume(30);
  assert.equal(instance.getStatus().fading, null);
  await delay(120);
  assert.equal(bridge.volume, 30);
});

test('fade valida a solicitação e recusa volume zerado', async t => {
  const { instance } = await controller(t, { volume: 0 });
  await assert.rejects(instance.startFade({ direction: 'out', seconds: 1, level: 0 }), /já está/);
  await assert.rejects(instance.startFade({ direction: 'in', seconds: 1, level: 'last' }), /nível anterior/);
  await assert.rejects(instance.startFade({ direction: 'out', seconds: 1, level: 'last' }), /inválida/);
  await assert.rejects(instance.startFade({ direction: 'up', seconds: 1, level: 100 }), /inválida/);
  await assert.rejects(instance.startFade({ direction: 'in', seconds: 0, level: 100 }), /Duração/);
  await assert.rejects(instance.startFade({ direction: 'in', seconds: 1, level: 101 }), /Nível/);
  await assert.rejects(instance.startFade({ direction: 'in', seconds: 1, level: 100, extra: 1 }), /inválida/);
});

test('fechar durante o fade conclui a rampa', async t => {
  const { instance, bridge } = await controller(t, { volume: 70 });
  await instance.startFade({ direction: 'out', seconds: 10, level: 0 });
  await delay(80);
  await instance.close();
  assert.equal(bridge.volume, 0);
});

test('tocar no botão lento no meio do FADE OUT inverte para FADE IN a partir do nível atual', async t => {
  const { instance, bridge } = await controller(t, { volume: 80 });
  await instance.startFade({ direction: 'out', seconds: 5, level: 0 });
  await delay(150);
  await instance.startFade({ direction: 'in', seconds: 0.3, level: 'last' });
  const turned = bridge.volume;
  assert.ok(turned > 0 && turned < 80);
  await instance.activeFade.promise;
  assert.equal(bridge.volume, 80);
});

test('relatório de áudio é saneado e o silenciador de navegadores liga, repete e desfaz ao fechar', async t => {
  const bridge = new FakeBridge(50);
  const calls = [];
  bridge.audio = async () => ({ deviceName: 'Fones (Realtek)', muted: 0, sessions: [{ name: 'chrome', pid: 1, active: true, peak: 0.4, muted: false, system: false, browser: true }] });
  bridge.muteBrowsers = async mute => { calls.push(mute); return { deviceName: '', muted: 1, sessions: [] }; };
  const { instance } = await controller(t, { bridge });
  const report = await instance.getAudioReport();
  assert.equal(report.deviceName, 'Fones (Realtek)');
  assert.equal(report.browserGuard, false);
  assert.equal((await instance.setBrowserGuard(true)).browserGuard, true);
  assert.deepEqual(calls, [true]);
  await delay(2200);
  assert.ok(calls.length >= 2 && calls.every(Boolean), 'repete o silenciamento');
  await assert.rejects(instance.setBrowserGuard('sim'), /verdadeiro ou falso/);
  await instance.close();
  assert.equal(calls.at(-1), false, 'navegadores voltam a tocar ao fechar');
  assert.equal(instance.getStatus().browserGuard, false);
});

test('falha ao silenciar navegadores não deixa o silenciador marcado como ligado', async t => {
  const bridge = new FakeBridge(50);
  bridge.muteBrowsers = async () => { throw new Error('sem sessão de áudio'); };
  const { instance } = await controller(t, { bridge });
  await assert.rejects(instance.setBrowserGuard(true), /sem sessão de áudio/);
  assert.equal(instance.getStatus().browserGuard, false);
});
test('palco exclusivo silencia os outros a cada 2 s e devolve só o que silenciou, também ao fechar', async t => {
  const bridge = new FakeBridge(50);
  const calls = [];
  let round = 0;
  bridge.exclusive = async (mute, ids = []) => { calls.push([mute, ids]); return { changed: mute ? [`s${++round}`] : [], restored: mute ? 0 : ids.length }; };
  const { instance } = await controller(t, { bridge });
  assert.equal((await instance.setStageExclusive(true)).stageExclusive, true);
  await delay(2200);
  assert.ok(calls.length >= 2 && calls.every(([mute]) => mute), 'repete o silenciamento');
  assert.equal((await instance.setStageExclusive(false)).stageExclusive, false);
  assert.deepEqual(calls.at(-1), [false, Array.from({ length: round }, (_, i) => `s${i + 1}`)]);
  await assert.rejects(instance.setStageExclusive('sim'), /verdadeiro ou falso/);
  await instance.setStageExclusive(true);
  await instance.close();
  assert.deepEqual(calls.at(-1), [false, [`s${round}`]], 'fechar devolve o som aos outros');
  assert.equal(instance.getStatus().stageExclusive, false);
});
test('falha ao deixar o palco exclusivo não o deixa marcado como ligado', async t => {
  const bridge = new FakeBridge(50);
  bridge.exclusive = async () => { throw new Error('sem sessão'); };
  const { instance } = await controller(t, { bridge });
  await assert.rejects(instance.setStageExclusive(true), /palco exclusivo: sem sessão/);
  assert.equal(instance.getStatus().stageExclusive, false);
});
test('cabo do P2: visto plugado e depois ausente na mesma saída vira alerta; outra saída recomeça', async t => {
  const { instance, bridge } = await controller(t);
  bridge.jack = false; await instance.pollVolume();
  assert.equal(instance.getStatus().cable, 'unknown', 'sem ter visto o cabo, não acusa');
  bridge.jack = true; await instance.pollVolume();
  assert.equal(instance.getStatus().cable, 'plugged');
  bridge.jack = false; await instance.pollVolume();
  assert.equal(instance.getStatus().cable, 'unplugged');
  bridge.jack = null; await instance.pollVolume();
  assert.equal(instance.getStatus().cable, 'unplugged', 'sem leitura mantém o alerta');
  bridge.jack = true; await instance.pollVolume();
  assert.equal(instance.getStatus().cable, 'plugged');
  bridge.deviceId = 'usb'; bridge.jack = false; await instance.pollVolume();
  assert.equal(instance.getStatus().cable, 'unknown', 'outra saída começa do zero');
});
test('energia: estado do processo principal é validado e aparece no status', async t => {
  const { instance } = await controller(t);
  assert.deepEqual(instance.getStatus().power, { awake: false, onBattery: false });
  instance.setPower({ awake: true, onBattery: true });
  assert.deepEqual(instance.getStatus().power, { awake: true, onBattery: true });
  assert.throws(() => instance.setPower({ awake: 'sim', onBattery: false }), /energia inválido/);
});

test('saúde: memória segue o Gerenciador de Tarefas e detalhes são saneados', () => {
  const health = require('../src/main/health');
  const memory = health.memory();
  assert.ok(memory.percent >= 0 && memory.percent <= 100 && memory.totalMB > 0 && memory.usedMB + memory.freeMB <= memory.totalMB + 2);
  assert.equal(memory.level, memory.percent >= 90 ? 'critical' : memory.percent >= 80 ? 'high' : 'ok');
  const clean = health.cleanDetails({ appMB: 301.4, processes: [{ name: 'x'.repeat(200), count: 'a', mb: 12.6 }, null], soundEvents: 'nada', startup: ['A', 7] });
  assert.equal(clean.appMB, 301);
  assert.equal(clean.processes[0].name.length, 60);
  assert.deepEqual([clean.processes[0].count, clean.processes[0].mb, clean.soundEvents], [1, 13, 0]);
  assert.deepEqual(clean.startup, ['A', '7']);
});

test('fade APRESENTADOR baixa ao nível ambiente, guarda o volume e VOLTAR retorna', async t => {
  const { instance, bridge } = await controller(t, { volume: 80 });
  await instance.startFade({ direction: 'out', seconds: 0.2, level: 30, tag: 'presenter' });
  assert.equal(instance.getStatus().fadingTag, 'presenter');
  await instance.activeFade.promise;
  assert.equal(bridge.volume, 30);
  assert.deepEqual([instance.getStatus().fadeParked, instance.getStatus().fadeParkedBy], [80, 'presenter']);
  await instance.startFade({ direction: 'in', seconds: 0.2, level: 'last', tag: 'presenter' });
  await instance.activeFade.promise;
  assert.equal(bridge.volume, 80);
  assert.deepEqual([instance.getStatus().fadeParked, instance.getStatus().fadeParkedBy], [null, '']);
});

test('outro botão de fade retoma em vez de parar, e o FADE IN de impacto desfaz o apresentador', async t => {
  const { instance, bridge } = await controller(t, { volume: 90 });
  await instance.startFade({ direction: 'out', seconds: 5, level: 0, tag: 'slow' });
  await delay(100);
  // Same direction, different button: the presenter takes over instead of just stopping the slow fade.
  await instance.startFade({ direction: 'out', seconds: 0.2, level: 30, tag: 'presenter' });
  assert.equal(instance.getStatus().fadingTag, 'presenter');
  await instance.activeFade.promise;
  assert.equal(bridge.volume, 30);
  assert.equal(instance.getStatus().fadeParked, 90, 'mantém o maior nível guardado');
  await instance.startFade({ direction: 'in', seconds: 0.2, level: 100, tag: 'impact' });
  await instance.activeFade.promise;
  assert.equal(bridge.volume, 100);
  assert.equal(instance.getStatus().fadeParked, null);
  await assert.rejects(instance.startFade({ direction: 'out', seconds: 1, level: 30, tag: 'dj' }), /inválida/);
});
test('toque de fade recusado não muda o volume guardado nem o botão que volta a ele', async t => {
  const { instance, bridge } = await controller(t, { volume: 80 });
  await instance.startFade({ direction: 'out', seconds: 0.1, level: 0, tag: 'slow' });
  await instance.activeFade.promise;
  await assert.rejects(instance.startFade({ direction: 'out', seconds: 0.2, level: 0, tag: 'presenter' }), /já está em 0%/);
  assert.deepEqual([instance.getStatus().fadeParked, instance.getStatus().fadeParkedBy], [80, 'slow']);
  await instance.startFade({ direction: 'in', seconds: 0.1, level: 'last', tag: 'slow' });
  await instance.activeFade.promise;
  assert.equal(bridge.volume, 80);
});
test('APRESENTADOR com o som zerado sobe até o nível e VOLTAR retorna ao volume de antes do FADE OUT', async t => {
  const { instance, bridge } = await controller(t, { volume: 80 });
  await instance.startFade({ direction: 'out', seconds: 0.1, level: 0, tag: 'slow' });
  await instance.activeFade.promise;
  bridge.sets.length = 0;
  await instance.startFade({ direction: 'out', seconds: 0.2, level: 20, tag: 'presenter' });
  assert.deepEqual([instance.getStatus().fading, instance.getStatus().fadingTag], ['out', 'presenter']);
  await instance.activeFade.promise;
  assert.equal(bridge.volume, 20);
  assert.ok(bridge.sets.every((value, i, all) => !i || value >= all[i - 1]), 'rampa ascendente');
  assert.deepEqual([instance.getStatus().fadeParked, instance.getStatus().fadeParkedBy], [80, 'presenter']);
  await instance.startFade({ direction: 'in', seconds: 0.2, level: 'last', tag: 'presenter' });
  await instance.activeFade.promise;
  assert.equal(bridge.volume, 80);
  assert.deepEqual([instance.getStatus().fadeParked, instance.getStatus().fadeParkedBy], [null, '']);
});
test('APRESENTADOR sem volume guardado só sobe até o nível, sem virar VOLTAR', async t => {
  const { instance, bridge } = await controller(t, { volume: 0 });
  await instance.startFade({ direction: 'out', seconds: 0.2, level: 25, tag: 'presenter' });
  assert.equal(instance.getStatus().fading, 'in');
  await instance.activeFade.promise;
  assert.equal(bridge.volume, 25);
  assert.deepEqual([instance.getStatus().fadeParked, instance.getStatus().fadeParkedBy], [null, '']);
  await assert.rejects(instance.startFade({ direction: 'out', seconds: 0.2, level: 25, tag: 'presenter' }), /já está em 25%/);
  await instance.startFade({ direction: 'out', seconds: 0.1, level: 100, tag: 'presenter' });
  await instance.activeFade.promise;
  assert.equal(bridge.volume, 100, 'o nível vai até 100%');
});
