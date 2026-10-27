'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { AudioController, ApoConfig, PROFILES } = require('../src/main/sistema/system-audio');
const root = path.join(__dirname, '.work');

async function fixture(t, { profile, rawProfile } = {}) {
  await fs.mkdir(root, { recursive: true });
  const dir = await fs.mkdtemp(path.join(root, 'perfil-')), configDir = path.join(dir, 'config'), userData = path.join(dir, 'user');
  await fs.mkdir(configDir); await fs.mkdir(userData);
  await fs.writeFile(path.join(configDir, 'config.txt'), 'Preamp: -6 dB\r\nInclude: bassboost.txt\r\n');
  if (profile) await fs.writeFile(path.join(userData, 'profile.json'), JSON.stringify({ profile }));
  if (rawProfile !== undefined) await fs.writeFile(path.join(userData, 'profile.json'), rawProfile);
  const apo = new ApoConfig();
  apo.configDir = configDir; apo.detect = async () => configDir;
  const calls = { detect: 0, write: 0 };
  const detect = apo.detect, write = apo.write.bind(apo);
  apo.detect = async () => { calls.detect++; return detect(); };
  apo.write = async (...args) => { calls.write++; return write(...args); };
  const bridge = { async get() { return { volume: 44, muted: false, deviceId: 'fixture' }; }, async format() { return { channels: 2, sampleRate: 48000, channelMask: 3 }; }, async close() {} };
  const controller = new AudioController({ apo, bridge, userData });
  t.after(async () => { if (!controller.closing) await controller.close(); assert.equal(path.dirname(dir), root); await fs.rm(dir, { recursive: true, force: true }); });
  await controller.initialize();
  return { controller, apo, calls, configDir, userData };
}
const effects = configDir => fs.readFile(path.join(configDir, 'bassboost.txt'), 'utf8');

test('sem profile.json o perfil é Pro e o APO é preparado como antes', async t => {
  const { controller } = await fixture(t);
  assert.deepEqual([...PROFILES], ['player', 'eventos', 'pro']);
  assert.equal(controller.getStatus().profile, 'pro');
  assert.equal(controller.apoState, 'ready');
});

test('perfil Player salvo: o APO não é detectado nem gravado, mas o volume continua disponível', async t => {
  const { controller, calls, configDir } = await fixture(t, { profile: 'player' });
  const status = controller.getStatus();
  assert.equal(status.profile, 'player');
  assert.equal(status.apoState, 'disabled');
  assert.equal(status.apoError, '');
  assert.deepEqual(calls, { detect: 0, write: 0 });
  assert.equal(status.volumeAvailable, true);
  await assert.rejects(fs.access(path.join(configDir, 'bassboost.txt')), { code: 'ENOENT' });
  for (const action of [() => controller.setBass(10), () => controller.setBypass(true), () => controller.setPro({ mids: 2 })])
    assert.throws(action, /perfil Player/);
});

test('entrar no Player desliga os filtros no APO sem apagar os ajustes salvos; sair os reaplica', async t => {
  const { controller, configDir, userData } = await fixture(t);
  controller.setBass(12);
  await controller.enqueueFilters();
  assert.match(await effects(configDir), /Filter/);

  const status = await controller.setProfile('player');
  assert.equal(status.profile, 'player');
  assert.equal(status.apoState, 'disabled');
  const neutral = await effects(configDir);
  assert.doesNotMatch(neutral, /Filter/);
  assert.match(neutral, /Preamp: 0 dB/);
  assert.equal(controller.settings.bass, 12);
  assert.equal(controller.settings.bypass, false, 'o bypass salvo não muda: só o arquivo do APO fica neutro');
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(userData, 'profile.json'), 'utf8')), { profile: 'player' });

  const back = await controller.setProfile('eventos');
  assert.equal(back.profile, 'eventos');
  assert.equal(back.apoState, 'ready');
  assert.match(await effects(configDir), /Filter/);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(userData, 'profile.json'), 'utf8')), { profile: 'eventos' });
});

test('Eventos e Pro usam o mesmo caminho do APO no controller; a diferença é só da interface', async t => {
  const { controller, calls } = await fixture(t, { profile: 'eventos' });
  assert.equal(controller.apoState, 'ready');
  assert.ok(calls.detect >= 1);
  await controller.setProfile('pro');
  assert.equal(controller.getStatus().profile, 'pro');
  assert.equal(controller.apoState, 'ready');
});

test('trocar para o mesmo perfil não faz nada e perfil inválido é recusado', async t => {
  const { controller, calls } = await fixture(t);
  const writes = calls.write;
  await controller.setProfile('pro');
  assert.equal(calls.write, writes);
  for (const value of ['', 'admin', null, undefined, 3, {}, ['player']])
    await assert.rejects(() => controller.setProfile(value), /Perfil inválido/);
  assert.equal(controller.profile, 'pro');
});

test('profile.json corrompido ou com perfil desconhecido mantém o Pro e avisa só no primeiro caso', async t => {
  const broken = await fixture(t, { rawProfile: '{nao é json' });
  assert.equal(broken.controller.getStatus().profile, 'pro');
  assert.match(broken.controller.getStatus().settingsError, /perfil/);
  const unknown = await fixture(t, { profile: 'convidado' });
  assert.equal(unknown.controller.getStatus().profile, 'pro');
  assert.equal(unknown.controller.getStatus().settingsError, '');
});

test('falha ao desligar os efeitos é relatada e o perfil Player mesmo assim vale', async t => {
  const { controller, apo } = await fixture(t);
  apo.write = async () => { throw Object.assign(new Error('Acesso negado'), { code: 'EACCES' }); };
  const status = await controller.setProfile('player');
  assert.equal(status.profile, 'player');
  assert.equal(status.apoState, 'disabled');
  assert.match(status.apoError, /desligar os efeitos/);
});
