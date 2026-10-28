'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { _electron: electron } = require('playwright-core');
const executablePath = require('electron');
const workRoot = path.join(__dirname, '.work');
const artifacts = path.join(__dirname, '..', 'qa-artifacts');
const checks = [];
let running;
async function check(name, action) { await action(); checks.push(name); console.log('PASS:', name); }
async function waitValue(page, id, value) {
  await page.waitForFunction(({ id, value }) => document.getElementById(id).getAttribute('aria-valuenow') === String(value), { id, value });
}
async function waitStatus(page, predicate) {
  const deadline = Date.now() + 15000;
  let status;
  do {
    status = await page.evaluate(() => window.bassboost.getStatus());
    if (predicate(status)) return status;
    await page.waitForTimeout(25);
  } while (Date.now() < deadline);
  throw new Error('Status não chegou ao estado esperado: ' + JSON.stringify(status));
}
async function knobCenter(page, id) {
  const box = await page.locator('#' + id + ' .knob-bezel').boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function angularDrag(page, id, degrees, options = {}) {
  const center = await knobCenter(page, id);
  await page.mouse.move(center.x, center.y - 50); await page.mouse.down();
  if (options.shift) await page.keyboard.down('Shift');
  for (let n = 1; n <= Math.ceil(Math.abs(degrees) / 10); n++) {
    const angle = degrees * n / Math.ceil(Math.abs(degrees) / 10) * Math.PI / 180;
    await page.mouse.move(center.x + Math.sin(angle) * 50, center.y - Math.cos(angle) * 50);
  }
  if (options.outside) {
    const angle = degrees * Math.PI / 180;
    await page.mouse.move(center.x + Math.sin(angle) * 110, center.y - Math.cos(angle) * 110);
  }
  await page.mouse.up();
  if (options.shift) await page.keyboard.up('Shift');
}
async function noOverflow(page) {
  const result = await page.evaluate(() => ({ height: innerHeight, width: innerWidth, scrollHeight: document.documentElement.scrollHeight, scrollWidth: document.documentElement.scrollWidth }));
  assert.ok(result.scrollHeight <= result.height + 1, JSON.stringify(result));
  assert.ok(result.scrollWidth <= result.width + 1, JSON.stringify(result));
  for (const id of ['bassKnob', 'volumeKnob', 'bypassButton', 'protectionToggle', 'responseCanvas']) {
    const box = await page.locator('#' + id).boundingBox();
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= result.width + 1 && box.y + box.height <= result.height + 1, `${id} fora da janela: ${JSON.stringify(box)}`);
  }
}
// UI_SCENARIOS=3,4,5 roda só esses cenários (numerados na ordem do arquivo): com pouca RAM livre dá para validar uma área sem
// depender de um cenário vizinho instável.
let scenarioNumber = 0;
const onlyScenarios = process.env.UI_SCENARIOS ? new Set(process.env.UI_SCENARIOS.split(',').map(Number)) : null;
async function scenario(mode, action, prepare) {
  scenarioNumber++;
  if (onlyScenarios && !onlyScenarios.has(scenarioNumber)) return;
  const dir = await fs.mkdtemp(path.join(workRoot, `ui-${mode}-`));
  await prepare?.(dir);
  const env = { ...process.env, BASSBOOST_QA_DATA: dir, BASSBOOST_QA_MODE: mode };
  delete env.ELECTRON_RUN_AS_NODE;
  running = await electron.launch({ executablePath, args: [path.join(__dirname, 'electron-harness.cjs')], env, timeout: 30000 });
  const app = running;
  const page = await app.firstWindow();
  // A window hidden behind other apps is occluded and Chromium stops animation frames, which stalls the knob drags.
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.setAlwaysOnTop(true); window.focus(); });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('Content Security Policy')) errors.push(message.text()); });
  try {
    await page.waitForFunction(() => document.getElementById('appShell').getAttribute('aria-busy') === 'false');
    await page.context().setOffline(true);
    await action({ app, page, dir });
    assert.deepEqual(errors, [], 'Console da interface');
    assert.deepEqual(await app.evaluate(() => global.__qaDialogs), [], 'Diálogos inesperados');
    checks.push(`${mode}: sem erros JavaScript/diálogos inesperados`);
  } finally {
    await app.close(); running = null;
    assert.ok(path.resolve(dir).startsWith(path.resolve(workRoot) + path.sep));
    await fs.rm(dir, { recursive: true, force: true });
  }
}
(async () => {
  await fs.mkdir(workRoot, { recursive: true });
  await fs.mkdir(artifacts, { recursive: true });
  await scenario('ready', async ({ app, page, dir }) => {
    await page.waitForFunction(() => document.getElementById('statusText').textContent === 'Ativo no sistema');
    await check('janela 820×560, mínimo 680×480, isolamento e 31 métodos públicos validados', async () => {
      const config = await app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0];
        const prefs = window.webContents.getLastWebPreferences();
        return { size: window.getSize(), min: window.getMinimumSize(), isolated: prefs.contextIsolation, node: prefs.nodeIntegration, sandbox: prefs.sandbox };
      });
      assert.deepEqual(config, { size: [820, 560], min: [680, 480], isolated: true, node: false, sandbox: true });
      assert.deepEqual(await page.evaluate(() => Object.keys(window.bassboost).sort()), ['addMusic', 'chooseStandby', 'clearStandby', 'concederPermissao', 'fade', 'getAudio', 'getHealth', 'getStatus', 'getStudio', 'listMusic', 'onProgram', 'onStatus', 'programClose', 'programDisplays', 'programFrame', 'programOpen', 'removeMusic', 'setBass', 'setBrowserGuard', 'setBypass', 'setMiniMode', 'setOutputDevice', 'setPitch432', 'setPlaying', 'setPro', 'setProfile', 'setProtecao', 'setStageExclusive', 'setTrackAnalysis', 'setTrackLoop', 'setVolume']);
      assert.equal(await page.evaluate(() => typeof require), 'undefined');
      assert.equal(await page.evaluate(() => typeof process), 'undefined');
    });
    await check('layout normal sem overflow e canvas desenhado', async () => {
      await noOverflow(page);
      assert.ok(await page.locator('#responseCanvas').evaluate(canvas => canvas.width > 300 && canvas.height > 20));
      await page.screenshot({ path: path.join(artifacts, 'painel-820x560.png') });
    });
    await check('knob GRAVE: foco, setas, roda, giro relativo de 90° e duplo clique', async () => {
      const knob = page.locator('#bassKnob');
      await knob.focus();
      assert.equal(await knob.evaluate(node => node.matches(':focus-visible')), true);
      await page.keyboard.press('ArrowUp'); await waitValue(page, 'bassKnob', 6.5);
      await page.keyboard.press('ArrowDown'); await waitValue(page, 'bassKnob', 6);
      await knob.hover(); await page.mouse.wheel(0, -100); await waitValue(page, 'bassKnob', 6.5);
      await knob.dblclick(); await waitValue(page, 'bassKnob', 6);
      await angularDrag(page, 'bassKnob', 90); await waitValue(page, 'bassKnob', 12);
      await knob.dblclick(); await waitValue(page, 'bassKnob', 6);
    });
    await check('knob VOLUME: teclado, roda, giro de 90°, reset e faixa de boost', async () => {
      const knob = page.locator('#volumeKnob');
      await knob.focus(); await page.keyboard.press('ArrowRight'); await waitValue(page, 'volumeKnob', 45);
      await knob.hover(); await page.mouse.wheel(0, -100); await waitValue(page, 'volumeKnob', 46);
      await knob.dblclick(); await waitValue(page, 'volumeKnob', 44);
      await angularDrag(page, 'volumeKnob', 90); await waitValue(page, 'volumeKnob', 111);
      await knob.dblclick(); await waitValue(page, 'volumeKnob', 44);
      await page.keyboard.press('End'); await waitValue(page, 'volumeKnob', 200);
      await waitStatus(page, s => s.boostDb === 10);
      assert.equal(await knob.evaluate(node => node.classList.contains('is-boost')), true);
      assert.equal(await app.evaluate(() => global.__qaController.bridge.volume), 100);
    });
    await check('gesto circular: limites, saída do botão, lados, centro, Shift e clique sem salto', async () => {
      for (const [id, initial, max, right, left] of [['bassKnob',6,18,4,8], ['volumeKnob',44,200,21,67]]) {
        const knob = page.locator('#' + id);
        await knob.dblclick(); await waitValue(page, id, initial);
        await angularDrag(page, id, 450, { outside: true }); await waitValue(page, id, max);
        assert.equal(await knob.evaluate(node => node.classList.contains('is-dragging')), false);
        for (const [side, expected] of [[1,right],[-1,left]]) {
          await knob.dblclick(); await waitValue(page, id, initial);
          const center = await knobCenter(page, id);
          await page.mouse.move(center.x + side * 50, center.y); await page.mouse.down();
          await page.mouse.move(center.x + side * 50, center.y - 30, { steps: 5 }); await page.mouse.up();
          await waitValue(page, id, expected);
        }
        await knob.dblclick(); await waitValue(page, id, initial);
        const center = await knobCenter(page, id);
        await page.mouse.move(center.x, center.y); await page.mouse.down();
        await page.mouse.move(center.x, center.y - 30); await page.mouse.up(); await waitValue(page, id, initial);
        await page.mouse.click(center.x + 50, center.y); await waitValue(page, id, initial);
        await angularDrag(page, id, 90, { shift: true }); await waitValue(page, id, id === 'bassKnob' ? 7.5 : 61);
        await knob.dblclick(); await waitValue(page, id, initial);
      }
      await page.locator('#volumeKnob').focus(); await page.keyboard.press('End'); await waitValue(page, 'volumeKnob', 200);
    });
    await check('BYPASS, proteção e atalhos globais B/R/↑/↓', async () => {
      await page.locator('#bypassButton').focus(); await page.keyboard.press('b');
      await waitStatus(page, s => s.bypass && !s.pending);
      assert.equal(await fs.readFile(path.join(dir, 'config', 'bassboost.txt'), 'utf8'), 'Preamp: 0 dB\r\n', JSON.stringify({dir, controller: await app.evaluate(() => { const c = global.__qaController; return { configDir:c.apo.configDir, context:c.apo.audioContext, revision:c.revision, appliedRevision:c.appliedRevision, settings:c.settings, filterTimer:Boolean(c.filterTimer) }; })}));
      await page.locator('#bypassButton').click();
      await waitStatus(page, s => !s.bypass);
      await page.locator('#protectionToggle').click();
      await waitStatus(page, s => !s.protecao);
      await page.locator('#bassKnob').focus(); await page.keyboard.press('End'); await waitValue(page, 'bassKnob', 18);
      await page.keyboard.press('r'); await waitValue(page, 'bassKnob', 6);
      await page.locator('#bypassButton').focus(); await page.keyboard.press('ArrowDown'); await waitValue(page, 'volumeKnob', 195);
      await page.keyboard.press('ArrowUp'); await waitValue(page, 'volumeKnob', 200);
    });
    await check('EQ gráfico: dez bandas, edição rápida preserva estado e campos não acionam atalhos', async () => {
      await page.locator('#tabEq').click();
      assert.equal(await page.locator('#graphicBands input').count(), 10);
      await page.locator('#graphic0').focus(); await page.keyboard.press('ArrowUp');
      await waitStatus(page, s => s.pro.graphic[0] === .5);
      await waitValue(page, 'volumeKnob', 200);
      await page.locator('#tabTone').click();
      await page.evaluate(() => {
        for (const [id, value] of [['subInput',60],['punchInput',120],['midsInput',1.5],['trebleInput',-2],['manualPreampInput',-3]]) {
          const input = document.getElementById(id); input.value = value; input.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
      await waitStatus(page, s => { const p = s.pro; return p.sub === 60 && p.punch === 120 && p.mids === 1.5 && p.treble === -2 && p.manualPreamp === -3 && p.graphic[0] === .5; });
      await page.locator('#subInput').focus(); await page.keyboard.press('b'); await page.keyboard.press('r');
      assert.equal((await page.evaluate(() => window.bassboost.getStatus())).bypass, false);
      await waitValue(page, 'bassKnob', 6);
      await page.locator('#highPassEnabled').check(); await page.locator('#highPassFrequency').fill('30'); await page.locator('#highPassFrequency').press('Tab');
      await page.locator('#lowPassEnabled').check(); await page.locator('#lowPassFrequency').fill('18000'); await page.locator('#lowPassFrequency').press('Tab');
      await waitStatus(page, s => { const p = s.pro; return p.highPass.enabled && p.highPass.frequency === 30 && p.lowPass.enabled && p.lowPass.frequency === 18000; });
      await page.screenshot({ path: path.join(artifacts, 'filtros-820x560.png') });
      await page.locator('#tabGraphic').click(); await page.screenshot({ path: path.join(artifacts, 'eq-820x560.png') });
    });
    await check('EQ paramétrico: editar, limitar a dez bandas e remover sem perda', async () => {
      await page.locator('#tabParametric').click(); await page.locator('#addBand').click();
      await page.locator('[data-band="0"] [data-band-field="type"]').selectOption('HSC');
      await page.locator('[data-band="0"] [data-band-field="frequency"]').fill('4000');
      await page.locator('[data-band="0"] [data-band-field="gain"]').fill('2.5');
      await page.locator('[data-band="0"] [data-band-field="q"]').fill('0.7');
      await page.locator('[data-band="0"] [data-band-field="q"]').press('Tab');
      for (let i = 1; i < 10; i++) await page.locator('#addBand').click();
      await waitStatus(page, s => { const p = s.pro.parametric; return p.length === 10 && p[0].type === 'HSC' && p[0].frequency === 4000 && p[0].gain === 2.5 && p[0].q === .7; });
      assert.equal(await page.locator('#addBand').isDisabled(), true);
      for (let i = 9; i >= 3; i--) await page.locator(`[data-remove-band="${i}"]`).click();
      await waitStatus(page, s => s.pro.parametric.length === 3);
      await page.screenshot({ path: path.join(artifacts, 'parametrico-820x560.png') });
    });
    await check('canais reais: estéreo, mono, balanço, largura e guardas 5.1/7.1/LFE', async () => {
      await page.locator('#tabChannels').click();
      assert.match(await page.locator('#deviceFormat').innerText(), /Estéreo \(2 canais, 48 kHz\)/);
      assert.equal(await page.locator('#channelMode option[value="5.1"]').evaluate(option => option.disabled), true);
      assert.equal(await page.locator('#channelMode option[value="7.1"]').evaluate(option => option.disabled), true);
      assert.equal(await page.locator('#lfeCrossoverEnabled').isDisabled(), true);
      await page.locator('#channelMode').selectOption('mono');
      await page.waitForFunction(() => document.getElementById('widthInput').disabled);
      await page.locator('#channelMode').selectOption('stereo');
      await page.locator('#balanceInput').focus(); await page.keyboard.press('ArrowRight');
      await page.locator('#widthInput').focus(); await page.keyboard.press('ArrowLeft');
      await waitStatus(page, s => { const p = s.pro; return p.channelMode === 'stereo' && p.balance === 1 && p.width === 99; });
      await waitValue(page, 'volumeKnob', 200);
      await page.screenshot({ path: path.join(artifacts, 'canais-820x560.png') });
    });
    await check('ambiente: preset, intensidade padrão, IR de fixture e aviso de não verificado', async () => {
      await page.locator('#tabRoom').click(); await page.locator('#roomPreset').selectOption('quarry');
      await waitStatus(page, s => s.pro.ambiente.preset === 'quarry' && s.pro.ambiente.intensity === 35 && s.ambiente.applied && !s.pending);
      assert.match(await page.locator('#roomState').innerText(), /não verificado/);
      const status = await page.evaluate(() => window.bassboost.getStatus());
      const config = await fs.readFile(path.join(dir, 'config', 'bassboost.txt'), 'utf8');
      const diagnostics = await app.evaluate(() => { const c = global.__qaController; return { format: c.format, outputFormat: c.apo.outputFormat, context: c.apo.audioContext }; });
      assert.match(config, /Convolution:/, JSON.stringify({ format: status.format, ambiente: status.ambiente, pro: status.pro.ambiente, diagnostics, generated: require('../src/shared/audio-math').formatConfig(status,status.pro,diagnostics.context) }));
      assert.ok(status.ambiente.ir);
      await fs.access(path.join(dir, 'config', status.ambiente.ir.relativePath));
      await page.screenshot({ path: path.join(artifacts, 'ambiente-820x560.png') });
      await page.locator('#bypassButton').click();
      await page.waitForFunction(() => document.getElementById('roomFields').disabled);
      await waitStatus(page, s => s.bypass && !s.pending);
      assert.equal(await fs.readFile(path.join(dir, 'config', 'bassboost.txt'), 'utf8'), 'Preamp: 0 dB\r\n');
      await page.locator('#bypassButton').click();
      await page.waitForFunction(() => !document.getElementById('roomFields').disabled);
      await page.locator('#roomPreset').selectOption('none');
      await waitStatus(page, s => s.pro.ambiente.preset === 'none' && !s.pending);
      assert.doesNotMatch(await fs.readFile(path.join(dir, 'config', 'bassboost.txt'), 'utf8'), /Convolution:/);
    });
    await check('432 Hz indisponível com motivo; formato mono/16 kHz suspende canais e sala via push', async () => {
      await page.locator('#tabPitch').click();
      assert.equal(await page.locator('#pitchMicrophone').isDisabled(), true);
      assert.equal(await page.locator('#pitchOutput').isDisabled(), true);
      assert.equal(await page.locator('#pitchState').innerText(), 'Indisponível');
      assert.ok((await page.locator('#pitchReason').innerText()).length > 15);
      assert.match(await page.locator('#pitchPanel').innerText(), /Instalação manual/);
      await page.screenshot({ path: path.join(artifacts, '432-indisponivel-820x560.png') });
      await app.evaluate(() => { const c = global.__qaController; c.format = { channels: 1, sampleRate: 16000, channelMask: 4 }; c.notify(); });
      await page.waitForFunction(() => document.getElementById('deviceFormat').textContent.includes('16 kHz'));
      await page.locator('#tabChannels').click();
      assert.equal(await page.locator('#balanceInput').isDisabled(), true);
      assert.equal(await page.locator('#widthInput').isDisabled(), true);
      await page.locator('#tabRoom').click();
      assert.equal(await page.locator('#roomPreset').isDisabled(), true);
      assert.match(await page.locator('#roomReason').innerText(), /mono/);
      await page.locator('#tabEq').click(); await page.locator('#tabGraphic').click();
      assert.equal(await page.locator('#graphic8').isDisabled(), true);
      assert.equal(await page.locator('#graphic9').isDisabled(), true);
      await app.evaluate(() => { const c = global.__qaController; c.format = { channels: 2, sampleRate: 48000, channelMask: 3 }; c.notify(); });
      await page.waitForFunction(() => !document.getElementById('graphic9').disabled);
      await page.locator('#tabMain').click();
    });
    await check('IPC rejeita entradas inválidas e CSP bloqueia rede', async () => {
      assert.equal(await page.evaluate(async () => { try { await window.bassboost.setBass(99); return false; } catch { return true; } }), true);
      assert.equal(await page.evaluate(async () => { try { await window.bassboost.getStatus({ evil: true }); return false; } catch { return true; } }), true);
      assert.equal(await page.evaluate(async () => { try { await fetch('https://example.com'); return false; } catch { return true; } }), true);
    });
    await check('blindagem: tela ligada com a janela, alertas de cabo e bateria, palco exclusivo e confirmação ao fechar', async () => {
      const awake = () => app.evaluate(() => global.__qaAwake.active.size);
      const until = async (read, wanted) => { const deadline = Date.now() + 5000; while (await read() !== wanted) { if (Date.now() > deadline) throw new Error('não chegou a ' + wanted); await page.waitForTimeout(25); } };
      assert.equal(await awake(), 1, 'tela mantida ligada com a janela aberta');
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
      await until(awake, 0);
      await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.show(); window.focus(); });
      await until(awake, 1);
      await waitStatus(page, s => s.power.awake);
      // Cable: seen plugged and then gone is a persistent alert; plugging it back clears it.
      await app.evaluate(() => { global.__qaJack = true; });
      await waitStatus(page, s => s.cable === 'plugged');
      await app.evaluate(() => { global.__qaJack = false; });
      await page.waitForFunction(() => document.getElementById('alerts').textContent.includes('Cabo do P2 desconectado'), null, { timeout: 5000 });
      await app.evaluate(() => { global.__qaJack = true; });
      await page.waitForFunction(() => document.getElementById('alerts').hidden, null, { timeout: 5000 });
      // Battery: a warning that can be hidden, gone once back on the charger.
      await app.evaluate(({ powerMonitor }) => { global.__qaBattery = true; powerMonitor.emit('on-battery'); });
      await page.waitForFunction(() => document.getElementById('alerts').textContent.includes('Notebook na bateria'), null, { timeout: 5000 });
      await page.click('#alerts .text-button');
      assert.equal(await page.locator('#alerts').isHidden(), true);
      await app.evaluate(({ powerMonitor }) => { global.__qaBattery = false; powerMonitor.emit('on-ac'); });
      await waitStatus(page, s => !s.power.onBattery);
      // Palco exclusivo: mutes the others through the bridge, shows the header chip and restores only what it muted.
      await page.locator('#tabHealth').click();
      await page.click('#stageExclusiveToggle');
      await waitStatus(page, s => s.stageExclusive);
      assert.equal(await page.locator('#stageChip').isVisible(), true);
      await page.click('#stageExclusiveToggle');
      await waitStatus(page, s => !s.stageExclusive);
      const calls = await app.evaluate(() => global.__qaBridge.exclusiveCalls.map(call => [call.mute, call.ids]));
      assert.deepEqual([calls[0], calls.at(-1)], [[true, []], [false, ['qa-session']]]);
      assert.equal(await page.locator('#stageChip').isHidden(), true);
      assert.equal(await page.evaluate(() => localStorage.getItem('bassboost.palco.exclusivo')), 'false');
      // Closing while the stage player plays asks first; "Continuar tocando" keeps the window open.
      await page.evaluate(() => window.bassboost.setPlaying(true));
      await app.evaluate(({ BrowserWindow }) => { global.__qaCloseResponse = 0; BrowserWindow.getAllWindows()[0].close(); });
      await page.waitForTimeout(200);
      assert.deepEqual(await app.evaluate(({ BrowserWindow }) => [global.__qaCloseAsks.length, BrowserWindow.getAllWindows().length]), [1, 1]);
      await page.evaluate(() => window.bassboost.setPlaying(false));
      await page.locator('#tabMain').click();
    });
    await check('layout mínimo 680×480 sem overflow', async () => {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(680, 480));
      await page.waitForTimeout(100);
      await noOverflow(page);
      await page.screenshot({ path: path.join(artifacts, 'painel-680x480.png') });
      for (const [tab, file] of [['tabEq','eq'], ['tabChannels','canais'], ['tabRoom','ambiente'], ['tabPitch','432-indisponivel']]) {
        await page.locator('#' + tab).click();
        const geometry = await page.evaluate(() => {
          const node = document.querySelector('.workspace > section:not([hidden])');
          const box = node.getBoundingClientRect();
          return { right: box.right, bottom: box.bottom, width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth, documentHeight: document.documentElement.scrollHeight };
        });
        assert.ok(geometry.right <= geometry.width && geometry.bottom <= geometry.height && geometry.documentWidth <= geometry.width && geometry.documentHeight <= geometry.height, JSON.stringify(geometry));
        await page.screenshot({ path: path.join(artifacts, file + '-680x480.png') });
      }
      await page.locator('#tabEq').click(); await page.locator('#tabTone').click();
      await page.screenshot({ path: path.join(artifacts, 'filtros-680x480.png') });
      await page.locator('#tabParametric').click();
      await page.screenshot({ path: path.join(artifacts, 'parametrico-680x480.png') });
      await page.locator('#tabEq').focus(); await page.keyboard.press('ArrowRight');
      assert.equal(await page.locator('#tabChannels').getAttribute('aria-selected'), 'true');
      await page.locator('#channelsPanel').focus(); await page.keyboard.press('ArrowDown');
      await waitValue(page, 'volumeKnob', 200);
      await page.locator('#tabMain').click();
    });
  });
  // Silent sine-wave WAV fixtures: the player volume is set to 0 before anything plays.
  const wav = seconds => {
    const rate = 22050, samples = Math.round(rate * seconds), data = Buffer.alloc(samples * 2);
    for (let i = 0; i < samples; i++) data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 8000), i * 2);
    const header = Buffer.alloc(44);
    header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
    header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(data.length, 40);
    return Buffer.concat([header, data]);
  };
  await scenario('ready', async ({ page }) => {
    await page.waitForFunction(() => document.getElementById('statusText').textContent === 'Ativo no sistema');
    await check('fade APRESENTADOR: desce ao som ambiente, vira VOLTAR e retorna', async () => {
      const volume = () => page.evaluate(() => window.bassboost.getStatus().then(status => Math.round(status.windowsVolume)));
      const start = await volume();
      await page.selectOption('#presenterDuration', '1');
      await page.selectOption('#presenterLevel', '30');
      await page.click('#presenterButton');
      await page.waitForFunction(() => document.getElementById('presenterButton').textContent === 'VOLTAR');
      await waitStatus(page, s => Math.round(s.windowsVolume) === 30 && !s.fading);
      assert.equal(await page.locator('#fadeOutButton').textContent(), 'FADE OUT', 'o botão lento não muda');
      await page.click('#presenterButton');
      await waitStatus(page, s => Math.round(s.windowsVolume) === start && !s.fading);
      assert.equal(await page.locator('#presenterButton').textContent(), 'APRESENTADOR');
    });
    await check('player: lista a playlist, toca, espectro, busca por range, avança sozinho e remove', async () => {
      await page.click('#tabPlayer');
      // This check covers the direct change (Troca suave off); the smooth one has its own scenario.
      await page.click('#smoothToggle');
      assert.equal(await page.getAttribute('#smoothToggle', 'aria-checked'), 'false');
      assert.equal(await page.locator('#trackList li').count(), 3);
      assert.equal(await page.locator('#trackList li[data-missing="true"]').count(), 1);
      await page.locator('#playerVolume').evaluate(input => { input.value = '0'; input.dispatchEvent(new Event('input', { bubbles: true })); });
      assert.equal(await page.evaluate(() => document.getElementById('playerVolumeValue').textContent), '0%');
      assert.equal((await page.evaluate(() => window.laquilaMix.snapshot())).level, 0, 'o volume do player zera o ganho mestre do mixer');
      await page.click('#trackList li:nth-child(1) .track-main');
      await page.waitForFunction(() => document.getElementById('timeCurrent').textContent !== '0:00' || document.getElementById('nowTitle').textContent === 'Faixa A');
      await page.waitForFunction(() => !document.getElementById('seekBar').disabled);
      assert.equal(await page.locator('#nowTitle').textContent(), 'Faixa A');
      assert.equal(await page.locator('#timeTotal').textContent(), '0:03');
      assert.equal(await page.locator('#pauseIcon').isVisible(), true);
      // Spectrum: the 440 Hz fixture must light bars even with the player volume at 0 (it analyses a copy).
      await page.waitForFunction(() => {
        const canvas = document.getElementById('spectrumCanvas');
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, Math.floor(canvas.height / 2)).data;
        for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) return true;
        return false;
      }, null, { timeout: 8000 });
      // Mixer: the decks play through one Web Audio graph; a context that stops by itself is resumed by the watchdog.
      assert.equal((await page.evaluate(() => window.laquilaMix.snapshot())).context, 'running');
      await page.evaluate(() => window.Laquila.player.mixer.context.suspend());
      await page.waitForFunction(() => window.laquilaMix.snapshot().context === 'running', null, { timeout: 5000 });
      assert.equal(await page.locator('#alerts p').count(), 0, 'sem alerta quando o contexto volta sozinho');
      // Mixer: EQ por deck e crossfader são neutros por padrão e agem no som que vai ao analisador. The 3 s fixture repeats meanwhile.
      await page.evaluate(() => { window.Laquila.player.decks[0].loop = true; });
      const neutral = await page.evaluate(() => window.laquilaMix.snapshot());
      assert.equal(neutral.crossfader, 0.5);
      for (const deck of neutral.decks.filter(item => item.deck !== 'loop')) {
        assert.equal(deck.crossfade, 1, `crossfader neutro no deck ${deck.deck}`);
        for (const band of Object.values(deck.eq)) assert.deepEqual(band, { db: 0, kill: false });
      }
      const level = () => page.evaluate(() => { const { analyser, context } = window.Laquila.player.mixer; const data = new Uint8Array(analyser.frequencyBinCount); analyser.getByteFrequencyData(data); return data[Math.round(440 / (context.sampleRate / analyser.fftSize))]; });
      const settled = async wanted => { for (let i = 0; i < 80; i++) { const value = await level(); if (wanted(value)) return value; await page.waitForTimeout(50); } throw new Error('o analisador não chegou ao nível esperado: ' + await level()); };
      const flat = await settled(value => value > 40);
      await page.evaluate(() => window.Laquila.player.mixer.setCrossfader(1));
      await settled(value => value === 0);
      assert.equal((await page.evaluate(() => window.laquilaMix.snapshot())).decks[0].crossfade, 0, 'crossfader todo em B corta o deck A');
      await page.evaluate(() => window.Laquila.player.mixer.setCrossfader(0.5));
      await settled(value => value > 40);
      await page.evaluate(() => { const { mixer, decks } = window.Laquila.player; mixer.setEq(decks[0], 'mid', 0, true); });
      await settled(value => value < flat - 8);
      assert.equal((await page.evaluate(() => window.laquilaMix.snapshot())).decks[0].eq.mid.kill, true);
      await page.evaluate(() => { const { mixer, decks } = window.Laquila.player; mixer.setEq(decks[0], 'mid', 0, false); decks[0].loop = false; });
      await settled(value => value > flat - 8);
      await page.locator('#seekBar').evaluate(input => { input.value = '500'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); });
      const seeked = await page.evaluate(() => new Promise(resolve => setTimeout(() => resolve(document.getElementById('timeCurrent').textContent), 200)));
      assert.match(seeked, /^0:0[1-2]$/, 'busca no meio da música (range): ' + seeked);
      await page.locator('#seekBar').evaluate(input => { input.value = '985'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); });
      await page.waitForFunction(() => document.getElementById('nowTitle').textContent === 'Faixa B', null, { timeout: 8000 }); // auto-advance skips nothing missing
      await page.click('#autoNextToggle');
      assert.equal(await page.locator('#autoNextToggle').getAttribute('aria-checked'), 'false');
      await page.click('#trackList li:nth-child(1) .remove-band');
      await page.waitForFunction(() => document.querySelectorAll('#trackList li').length === 2);
      assert.equal(await page.locator('#nowTitle').textContent(), 'Faixa B');
      // Pre-listen (monitor): per-track headphone button, disabled for missing files, asks for an output first.
      assert.equal(await page.locator('#trackList li:nth-child(1) .cue-button').isEnabled(), true);
      assert.equal(await page.locator('#trackList li:nth-child(2) .cue-button').isDisabled(), true);
      await page.click('#trackList li:nth-child(1) .cue-button');
      await page.waitForFunction(() => document.getElementById('notification').textContent.includes('saída do fone'));
      assert.equal(await page.locator('#cueBar').isHidden(), true);
      const outputs = await page.locator('#cueOutput option').evaluateAll(options => options.map(option => option.value).filter(Boolean));
      if (outputs.length) { await page.selectOption('#cueOutput', outputs[0]); assert.equal(await page.locator('#cueOutput').inputValue(), outputs[0]); }
      assert.equal(await page.locator('#stageOutput option').first().textContent(), 'Padrão do Windows');
      await page.screenshot({ path: path.join(artifacts, 'player-820x560.png') });
    });
  }, async dir => {
    const music = path.join(dir, 'musicas');
    await fs.mkdir(music, { recursive: true });
    await fs.writeFile(path.join(music, 'Faixa A.wav'), wav(3));
    await fs.writeFile(path.join(music, 'Faixa B.wav'), wav(2));
    await fs.mkdir(path.join(dir, 'userData'), { recursive: true });
    const track = (id, file) => ({ id, path: path.join(music, file) });
    await fs.writeFile(path.join(dir, 'userData', 'playlist.json'), JSON.stringify({ version: 1, tracks: [track('11111111-1111-1111-1111-111111111111', 'Faixa A.wav'), track('22222222-2222-2222-2222-222222222222', 'Faixa B.wav'), track('33333333-3333-3333-3333-333333333333', 'Sumiu.mp3')] }));
  });
  // Loop: a 120 BPM click track; the loop must wrap on its own and the LOOP button must let the song go on.
  await scenario('ready', async ({ page }) => {
    await page.waitForFunction(() => document.getElementById('statusText').textContent === 'Ativo no sistema');
    await check('loop: detecta o BPM, volta no ponto exato, sai pelo botão LOOP e fica salvo', async () => {
      await page.click('#tabPlayer');
      await page.locator('#playerVolume').evaluate(input => { input.value = '0'; input.dispatchEvent(new Event('input', { bubbles: true })); });
      await page.click('#trackList li:nth-child(1) .track-main');
      await page.waitForFunction(() => !document.getElementById('seekBar').disabled);
      const position = () => page.evaluate(() => document.getElementById('seekBar').valueAsNumber / 1000 * 8);
      await page.click('#loopDetect');
      await page.waitForFunction(() => document.getElementById('loopBpm').value !== '', null, { timeout: 15000 });
      assert.equal(await page.inputValue('#loopBpm'), '120');
      await page.fill('#loopStart', '1.04');
      await page.locator('#loopStart').dispatchEvent('change');
      await page.click('#loopSnap');
      assert.equal(await page.inputValue('#loopStart'), '1.1', 'início ajustado à batida (cliques em 0,1 + 0,5 k)');
      await page.selectOption('#loopBeats', '4');
      await page.waitForFunction(() => document.getElementById('loopButton').getAttribute('aria-pressed') === 'true' && document.getElementById('loopInfo').textContent.includes('3,100'), null, { timeout: 15000 });
      assert.equal(await page.isVisible('#loopRegion'), true);
      await page.locator('#seekBar').evaluate(input => { input.value = '350'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); });
      let wrapped = false;
      for (let i = 0; i < 20 && !wrapped; i++) { await page.waitForTimeout(100); const now = await position(); assert.ok(now < 3.15, `passou do fim do loop: ${now}`); wrapped = now < 2; }
      assert.ok(wrapped, 'o loop voltou ao início');
      // The loop engine plays through the mixer's graph: its fader feeds the same analyser as the <audio> decks.
      assert.equal((await page.evaluate(() => window.laquilaMix.snapshot())).decks.find(deck => deck.deck === 'loop').playing, true);
      assert.ok(await page.evaluate(() => { const { analyser } = window.Laquila.player.mixer; const data = new Uint8Array(analyser.frequencyBinCount); analyser.getByteFrequencyData(data); return Math.max(...data); }) > 0, 'o loop chega ao analisador do mixer');
      await page.click('#loopButton');
      assert.equal(await page.getAttribute('#loopButton', 'aria-pressed'), 'false');
      await page.waitForFunction(() => document.getElementById('seekBar').valueAsNumber / 1000 * 8 > 3.3, null, { timeout: 6000 });
      const saved = await page.evaluate(() => window.bassboost.listMusic());
      assert.deepEqual(saved.tracks[0].loop, { bpm: 120, start: 1.1, beats: 4, enabled: true, grid: 0.1 });
      // The background analysis is saved next to the loop and never changes it.
      let analysed = null;
      for (let i = 0; i < 150 && !analysed; i++) { analysed = (await page.evaluate(() => window.bassboost.listMusic())).tracks[0]; if (!analysed.analysis) { analysed = null; await page.waitForTimeout(100); } }
      assert.ok(analysed, 'a análise da música chegou');
      assert.deepEqual(analysed.loop, { bpm: 120, start: 1.1, beats: 4, enabled: true, grid: 0.1 });
      assert.equal(analysed.analysis.bpm, 120);
      assert.ok(Math.abs(analysed.analysis.start - 0.1) <= 0.06, `início do som em ${analysed.analysis.start}`);
      await page.waitForFunction(() => document.querySelector('#trackList li .track-key'));
      assert.match(await page.getAttribute('#trackList li .track-main', 'title'), /120 BPM · som de 0:00,\d a 0:0\d,\d/);
      assert.equal(await page.evaluate(async () => { try { await window.bassboost.setTrackLoop('x', { bpm: 999 }); return false; } catch { return true; } }), true);
      await page.screenshot({ path: path.join(artifacts, 'loop-820x560.png') });
    });
  }, async dir => {
    const music = path.join(dir, 'musicas');
    await fs.mkdir(music, { recursive: true });
    const rate = 22050, data = Buffer.alloc(rate * 8 * 2);
    for (let time = 0.1; time < 8; time += 0.5) {
      const start = Math.round(time * rate);
      for (let i = 0; i < rate * 0.1; i++) data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 60 * i / rate) * Math.exp(-i / (rate * 0.03)) * 20000), (start + i) * 2);
    }
    const header = wav(0).subarray(0, 44);
    header.writeUInt32LE(36 + data.length, 4); header.writeUInt32LE(data.length, 40);
    await fs.writeFile(path.join(music, 'Clique.wav'), Buffer.concat([header, data]));
    await fs.mkdir(path.join(dir, 'userData'), { recursive: true });
    await fs.writeFile(path.join(dir, 'userData', 'playlist.json'), JSON.stringify({ version: 1, tracks: [{ id: '44444444-4444-4444-4444-444444444444', path: path.join(music, 'Clique.wav') }] }));
  });
  await scenario('ready', async ({ page }) => {
    await page.waitForFunction(() => document.getElementById('statusText').textContent === 'Ativo no sistema');
    await check('troca suave: entra no primeiro som, cruza sem buraco, avança antes do fim e desligada volta à troca direta', async () => {
      await page.click('#tabPlayer');
      await page.locator('#playerVolume').evaluate(input => { input.value = '0'; input.dispatchEvent(new Event('input', { bubbles: true })); });
      assert.equal(await page.getAttribute('#smoothToggle', 'aria-checked'), 'true', 'ligada por padrão');
      await page.selectOption('#smoothSeconds', '2');
      // The crossing uses the analysis (first and last sound): wait for the three tracks.
      for (let i = 0; i < 200 && !(await page.evaluate(() => window.bassboost.listMusic())).tracks.every(track => track.analysis); i++) await page.waitForTimeout(100);
      const snapshot = () => page.evaluate(() => window.laquilaMix.snapshot());
      const playing = sample => sample.decks.filter(deck => deck.playing);
      await page.click('#trackList li:nth-child(1) .track-main');
      await page.waitForFunction(() => window.laquilaMix.snapshot().decks.some(deck => deck.active && deck.playing));
      await page.waitForTimeout(400);
      await page.click('#trackList li:nth-child(2) .track-main');
      const samples = [];
      // Samples until the crossing ends (not a fixed time: B soon reaches the point where Avançar sozinho starts the next change).
      for (let i = 0; i < 60; i++) {
        samples.push(await snapshot());
        if (!samples.at(-1).transition && samples.some(sample => sample.transition === 'cruzando')) break;
        await page.waitForTimeout(80);
      }
      for (const sample of samples) {
        const power = playing(sample).reduce((sum, deck) => sum + deck.gain * deck.gain, 0);
        assert.ok(power >= 0.9, `buraco na troca: ${JSON.stringify(sample)}`);
        for (const deck of sample.decks) assert.ok(Math.abs(deck.fader - deck.gain) < 0.01, `o fader do mixer acompanha o cruzamento: ${JSON.stringify(deck)}`);
      }
      assert.ok(samples.some(sample => sample.transition === 'cruzando' && playing(sample).length === 2 && playing(sample).every(deck => deck.gain > 0.2 && deck.gain < 0.98)), 'as duas tocam juntas no meio da troca');
      const entered = samples.find(sample => sample.transition === 'cruzando').decks.find(deck => deck.active);
      assert.ok(entered.time >= 0.95, `a nova entrou no primeiro som (1 s de silêncio pulado): ${entered.time}`);
      const after = samples.at(-1);
      assert.equal(after.transition, '');
      assert.equal(playing(after).length, 1);
      assert.equal(await page.locator('#nowTitle').textContent(), 'Mix B');
      // Avançar sozinho comes in before the end of the sound, while the current track still plays.
      await page.locator('#seekBar').evaluate(input => { input.value = '700'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); });
      await page.waitForFunction(() => document.getElementById('nowTitle').textContent === 'Mix C', null, { timeout: 8000 });
      const early = await snapshot();
      assert.ok(early.transition && playing(early).some(deck => !deck.active && deck.time < 7.9), `entrou antes do fim: ${JSON.stringify(early)}`);
      // Off: the direct change, no crossing at all.
      await page.waitForFunction(() => !window.laquilaMix.snapshot().transition, null, { timeout: 8000 });
      await page.click('#smoothToggle');
      await page.click('#trackList li:nth-child(1) .track-main');
      for (let i = 0; i < 12; i++) {
        const sample = await snapshot();
        assert.equal(sample.transition, '', 'desligada não cruza');
        assert.ok(playing(sample).length <= 1, 'desligada toca uma por vez');
        await page.waitForTimeout(80);
      }
    });
    await check('mixer: carrega A e B pela lista, toca os dois, crossfader e EQ por deck, e o player segue o deck que continua no ar', async () => {
      const snapshot = () => page.evaluate(() => window.laquilaMix.snapshot());
      await page.click('#tabMixer');
      assert.equal(await page.locator('#mixerPanel').isVisible(), true);
      for (const i of [0, 1]) if (await page.locator(`#deck${i}Eject`).isEnabled()) await page.click(`#deck${i}Eject`);
      for (const i of [0, 1]) {
        await page.waitForFunction(id => document.getElementById(id).textContent.startsWith('Vazio'), `deck${i}Title`);
        assert.equal(await page.locator(`#deck${i}Play`).isDisabled(), true);
      }
      assert.deepEqual(await page.locator('#deck0 .deck-band output').allTextContents(), ['0', '0', '0'], 'o EQ nasce em 0 dB');
      await page.click('#tabPlayer');
      await page.click('#trackList li:nth-child(1) .deck-button[data-load-deck="0"]');
      await page.click('#trackList li:nth-child(2) .deck-button[data-load-deck="1"]');
      assert.equal(await page.locator('#trackList li:nth-child(1) .deck-button[data-load-deck="0"].is-loaded').count(), 1);
      assert.equal(await page.locator('#trackList li:nth-child(2) .deck-button[data-load-deck="1"].is-loaded').count(), 1);
      assert.equal(await page.locator('#trackList li:nth-child(1) .deck-button[data-load-deck="1"].is-loaded').count(), 0);
      assert.equal(await page.locator('#nowTitle').textContent(), 'Mix A', 'sem nada tocando, o primeiro deck carregado vira o do player');
      await page.click('#tabMixer');
      await page.waitForFunction(() => document.getElementById('deck0Title').textContent === 'Mix A' && document.getElementById('deck1Title').textContent === 'Mix B');
      // Mix B waits on its first sound (1 s of silence skipped), as the Troca suave does.
      await page.waitForFunction(() => window.laquilaMix.snapshot().decks[1].time >= 0.95);
      await page.waitForFunction(() => document.getElementById('deck1Time').textContent === '0:01');
      await page.click('#deck0Play');
      await page.waitForFunction(() => window.laquilaMix.snapshot().decks[0].playing);
      await page.waitForFunction(() => document.getElementById('deck0Play').getAttribute('aria-label') === 'Pausar deck A');
      await page.click('#deck1Play');
      await page.waitForFunction(() => window.laquilaMix.snapshot().decks[1].playing);
      let state = await snapshot();
      assert.deepEqual(state.decks.filter(deck => deck.playing).map(deck => deck.deck), ['A', 'B'], 'os dois decks tocam juntos');
      assert.equal(state.decks.find(deck => deck.active).deck, 'B', 'o player mostra o deck que acabou de entrar');
      assert.equal(await page.locator('#nowTitle').textContent(), 'Mix B');
      const overflow = await page.evaluate(() => ({ height: innerHeight, scrollHeight: document.documentElement.scrollHeight, width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
      assert.ok(overflow.scrollHeight <= overflow.height + 1 && overflow.scrollWidth <= overflow.width + 1, JSON.stringify(overflow));
      await page.screenshot({ path: path.join(artifacts, 'mixer-820x560.png') });
      // With a deck on the air by hand, the playlist cannot overwrite the other one by accident.
      await page.click('#tabPlayer');
      await page.click('#trackList li:nth-child(3) .track-main');
      await page.waitForFunction(() => document.getElementById('notification').textContent.includes('outro deck está tocando'));
      await page.click('#trackList li:nth-child(3) .deck-button[data-load-deck="0"]');
      await page.waitForFunction(() => document.getElementById('notification').textContent.includes('deck A está tocando'));
      assert.deepEqual((await snapshot()).decks.filter(deck => deck.playing).map(deck => deck.deck), ['A', 'B']);
      assert.equal(await page.locator('#nowTitle').textContent(), 'Mix B');
      // Crossfader.
      await page.click('#tabMixer');
      await page.locator('#crossfader').evaluate(input => { input.value = '1000'; input.dispatchEvent(new Event('input', { bubbles: true })); });
      state = await snapshot();
      assert.deepEqual([state.crossfader, state.decks[0].crossfade, state.decks[1].crossfade], [1, 0, 1]);
      await page.click('#crossfaderCenter');
      state = await snapshot();
      assert.deepEqual([state.crossfader, state.decks[0].crossfade, state.decks[1].crossfade], [0.5, 1, 1]);
      assert.equal(await page.inputValue('#crossfader'), '500');
      // EQ of deck A only: value, KILL (keeps the chosen value), reset and double click.
      await page.locator('#deck0EqMid').evaluate(input => { input.value = '-12'; input.dispatchEvent(new Event('input', { bubbles: true })); });
      assert.equal(await page.locator('#deck0EqValueMid').textContent(), '-12');
      assert.deepEqual((await snapshot()).decks[0].eq.mid, { db: -12, kill: false });
      await page.click('#deck0KillMid');
      assert.equal(await page.locator('#deck0EqValueMid').textContent(), 'KILL');
      state = await snapshot();
      assert.deepEqual(state.decks[0].eq.mid, { db: -12, kill: true });
      assert.deepEqual(state.decks[1].eq.mid, { db: 0, kill: false }, 'o EQ do deck B não mexe');
      await page.click('#deck0EqReset');
      assert.deepEqual((await snapshot()).decks[0].eq, { low: { db: 0, kill: false }, mid: { db: 0, kill: false }, high: { db: 0, kill: false } });
      assert.equal(await page.inputValue('#deck0EqMid'), '0');
      await page.locator('#deck0EqLow').evaluate(input => { input.value = '3'; input.dispatchEvent(new Event('input', { bubbles: true })); });
      assert.equal(await page.locator('#deck0EqValueLow').textContent(), '+3');
      await page.locator('#deck0EqLow').dblclick();
      assert.equal(await page.inputValue('#deck0EqLow'), '0');
      assert.deepEqual((await snapshot()).decks[0].eq.low, { db: 0, kill: false });
      // The active deck pauses: the player follows the one still on the air.
      await page.click('#deck1Play');
      await page.waitForFunction(() => !window.laquilaMix.snapshot().decks[1].playing && window.laquilaMix.snapshot().decks[0].active);
      assert.equal(await page.locator('#nowTitle').textContent(), 'Mix A');
      // Eject the deck on the air: it stops, empties, and the player moves to the other loaded deck.
      await page.click('#deck0Eject');
      await page.waitForFunction(() => !window.laquilaMix.snapshot().decks[0].playing && document.getElementById('deck0Title').textContent.startsWith('Vazio'));
      assert.equal(await page.locator('#nowTitle').textContent(), 'Mix B');
      await page.click('#deck1Eject');
      await page.waitForFunction(() => document.getElementById('deck1Title').textContent.startsWith('Vazio'));
      assert.equal(await page.locator('#nowTitle').textContent(), 'Nenhuma música tocando');
    });
    await check('ganho automático por LUFS: desligado não mexe, ligado leva ao alvo, o chip mostra o ganho e uma análise tardia não salta o volume', async () => {
      const snapshot = () => page.evaluate(() => window.laquilaMix.snapshot());
      const tracks = (await page.evaluate(() => window.bassboost.listMusic())).tracks;
      const lufs = tracks.map(track => track.analysis.lufs);
      assert.ok(lufs.every(value => typeof value === 'number' && value < 0 && value > -30), JSON.stringify(lufs));
      const expected = (value, target) => Math.round(Math.max(-6, Math.min(6, target - value)) * 10) / 10;
      const nodeGain = () => page.evaluate(() => { const { mixer, decks } = window.Laquila.player; return mixer.strips.get(decks[0]).trim.gain.value; });
      const loadA = async () => { await page.click('#tabPlayer'); await page.click('#trackList li:nth-child(1) .deck-button[data-load-deck="0"]'); await page.click('#tabMixer'); };
      assert.equal(await page.getAttribute('#autoGainToggle', 'aria-checked'), 'false', 'desligado por padrão');
      assert.equal((await snapshot()).autoGain.on, false);
      await loadA();
      await page.waitForFunction(() => document.getElementById('deck0Title').textContent === 'Mix A');
      assert.equal((await snapshot()).decks[0].trim, 0, 'desligado, o som é o do arquivo');
      assert.equal(await nodeGain(), 1);
      await page.click('#deck0Eject');
      await page.click('#autoGainToggle');
      assert.equal(await page.getAttribute('#autoGainToggle', 'aria-checked'), 'true');
      await loadA();
      const wanted = expected(lufs[0], -14);
      assert.notEqual(wanted, 0, 'a faixa de teste está longe do alvo');
      assert.equal((await snapshot()).decks[0].trim, wanted);
      assert.ok(Math.abs(await nodeGain() - Math.pow(10, wanted / 20)) < 1e-6, 'o ganho chegou ao grafo');
      await page.waitForFunction(() => document.querySelector('#deck0Meta .deck-trim') !== null);
      assert.equal(await page.locator('#deck0Meta .deck-trim').textContent(), `${String(wanted).replace('.', ',')} dB`);
      assert.equal(await page.evaluate(() => localStorage.getItem('bassboost.mixer.autogain')), 'true');
      // Another target moves the deck that is waiting (loaded, paused).
      await page.selectOption('#autoGainTarget', '-10');
      await page.waitForFunction(value => window.laquilaMix.snapshot().decks[0].trim === value, expected(lufs[0], -10));
      assert.equal(await page.evaluate(() => localStorage.getItem('bassboost.mixer.autogain.alvo')), '-10');
      // A late analysis never jumps the volume of a deck on the air; the waiting one takes it.
      await page.click('#deck0Play');
      await page.waitForFunction(() => window.laquilaMix.snapshot().decks[0].playing);
      const onAir = (await snapshot()).decks[0].trim;
      await page.evaluate(() => { const { player, applyTrims } = window.Laquila.player; player.tracks[0].analysis.lufs = -40; applyTrims({ onlyIdle: true }); });
      assert.equal((await snapshot()).decks[0].trim, onAir, 'no ar, o ganho não muda');
      await page.click('#deck0Play');
      await page.waitForFunction(() => !window.laquilaMix.snapshot().decks[0].playing);
      await page.evaluate(() => window.Laquila.player.applyTrims({ onlyIdle: true }));
      assert.equal((await snapshot()).decks[0].trim, 6, 'parado, pega o valor novo (limitado a 6 dB)');
      // Off again: the waiting deck goes back to the file's level.
      await page.click('#autoGainToggle');
      await page.waitForFunction(() => window.laquilaMix.snapshot().decks[0].trim === 0);
      await page.waitForFunction(() => document.querySelector('#deck0Meta .deck-trim') === null);
      await page.click('#deck0Eject');
      await page.selectOption('#autoGainTarget', '-14');
    });
    await check('PFL: sem saída de fone recusa; ligado, o deck chega só ao fone, antes do crossfader; sem saída de fone ele desliga', async () => {
      const snapshot = () => page.evaluate(() => window.laquilaMix.snapshot());
      const peak = id => page.evaluate(id => { const meter = id === 'cue' ? window.__cueMeter : window.Laquila.player.mixer.analyser; const data = new Uint8Array(meter.frequencyBinCount); meter.getByteFrequencyData(data); return Math.max(...data); }, id);
      const until = async (read, wanted) => { for (let i = 0; i < 100; i++) { if (wanted(await read())) return; await page.waitForTimeout(50); } throw new Error('não chegou ao nível esperado: ' + await read()); };
      await page.click('#tabPlayer');
      await page.selectOption('#cueOutput', '');
      await page.click('#trackList li:nth-child(1) .deck-button[data-load-deck="0"]');
      await page.click('#tabMixer');
      await page.waitForFunction(() => document.getElementById('deck0Title').textContent === 'Mix A');
      await page.click('#deck0Pfl');
      await page.waitForFunction(() => document.getElementById('notification').textContent.includes('saída do fone'));
      assert.equal(await page.getAttribute('#deck0Pfl', 'aria-pressed'), 'false');
      assert.equal((await snapshot()).decks[0].pfl, false);
      // The cue bus has its own meter here (no headphone device is needed to check the routing).
      await page.evaluate(() => { const { mixer } = window.Laquila.player; window.__cueMeter = new AnalyserNode(mixer.context, { fftSize: 2048, smoothingTimeConstant: 0 }); mixer.cueBus.connect(window.__cueMeter); });
      await page.click('#deck0Play');
      await page.waitForFunction(() => window.laquilaMix.snapshot().decks[0].playing);
      await until(() => peak('main'), value => value > 0);
      assert.equal(await peak('cue'), 0, 'sem PFL nada vai ao fone');
      await page.evaluate(() => { const { mixer, decks } = window.Laquila.player; mixer.setPfl(decks[0], true); });
      await until(() => peak('cue'), value => value > 0);
      // Before the crossfader: with the deck cut from the stage the headphones still hear it.
      await page.evaluate(() => window.Laquila.player.mixer.setCrossfader(1));
      await until(() => peak('main'), value => value === 0);
      await until(() => peak('cue'), value => value > 0);
      await page.evaluate(() => { const { mixer, decks } = window.Laquila.player; mixer.setCrossfader(0.5); mixer.setPfl(decks[0], false); });
      await until(() => peak('cue'), value => value === 0);
      await until(() => peak('main'), value => value > 0);
      // With a real headphone output chosen the button works; losing it (back to the Windows default) turns the PFL off.
      const outputs = await page.locator('#cueOutput option').evaluateAll(options => options.map(option => option.value).filter(Boolean));
      if (outputs.length) {
        await page.click('#tabPlayer');
        await page.selectOption('#cueOutput', outputs[0]);
        await page.click('#tabMixer');
        await page.click('#deck0Pfl');
        await page.waitForFunction(() => window.laquilaMix.snapshot().decks[0].pfl);
        await page.waitForFunction(() => document.getElementById('deck0Pfl').getAttribute('aria-pressed') === 'true');
        await page.click('#tabPlayer');
        await page.selectOption('#cueOutput', '');
        await page.waitForFunction(() => document.getElementById('notification').textContent.includes('PFL dos decks foi desligado'));
        assert.equal((await snapshot()).decks[0].pfl, false);
      }
      await page.click('#tabMixer');
      await page.click('#deck0Eject');
    });
  }, async dir => {
    // 8 s mono tones; Mix B starts with 1 s of silence.
    const music = path.join(dir, 'musicas');
    await fs.mkdir(music, { recursive: true });
    const tone = (frequency, silence = 0) => {
      const rate = 22050, data = Buffer.alloc(rate * 8 * 2);
      for (let i = Math.round(silence * rate); i < rate * 8; i++) data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * frequency * i / rate) * 9000), i * 2);
      const header = wav(0).subarray(0, 44);
      header.writeUInt32LE(36 + data.length, 4); header.writeUInt32LE(data.length, 40);
      return Buffer.concat([header, data]);
    };
    const files = [['Mix A.wav', tone(440)], ['Mix B.wav', tone(660, 1)], ['Mix C.wav', tone(550)]];
    for (const [name, data] of files) await fs.writeFile(path.join(music, name), data);
    await fs.mkdir(path.join(dir, 'userData'), { recursive: true });
    await fs.writeFile(path.join(dir, 'userData', 'playlist.json'), JSON.stringify({ version: 1, tracks: files.map(([name], i) => ({ id: `5555555${i}-5555-5555-5555-555555555555`, path: path.join(music, name) })) }));
  });
  await scenario('missing', async ({ app, page }) => {
    await check('APO ausente: instruções, foco preso ao diálogo, ESC e volume limitado a 100%', async () => {
      await page.locator('#setupOverlay').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#bassKnob').getAttribute('aria-disabled'), 'true');
      assert.equal(await page.locator('#volumeKnob').getAttribute('aria-valuemax'), '100');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.closest('#setupOverlay') !== null), true);
      await page.locator('#continueButton').focus(); await page.keyboard.press('Tab');
      assert.equal(await page.locator('#retryButton').evaluate(node => node === document.activeElement), true);
      await page.locator('#retryButton').click();
      await page.screenshot({ path: path.join(artifacts, 'configuracao-ausente.png') });
      await page.keyboard.press('Escape');
      await page.locator('#setupOverlay').waitFor({ state: 'hidden' });
      await page.locator('#volumeKnob').focus(); await page.keyboard.press('End'); await waitValue(page, 'volumeKnob', 100);
      await page.locator('#setupButton').click();
      await page.locator('#setupOverlay').waitFor({ state: 'visible' });
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(680, 480));
      await page.waitForTimeout(100);
      await page.screenshot({ path: path.join(artifacts, 'configuracao-ausente-680x480.png') });
    });
  });
  await scenario('permission', async ({ app, page }) => {
    await check('permissão: aviso, ação única simulada e retorno ao painel ativo', async () => {
      await page.locator('#permissionButton').waitFor({ state: 'visible' });
      await page.screenshot({ path: path.join(artifacts, 'configuracao-permissao.png') });
      await page.locator('#permissionButton').click();
      await page.locator('#setupOverlay').waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.getElementById('statusText').textContent === 'Ativo no sistema');
      assert.equal(await app.evaluate(() => global.__qaController.apo.grants), 1);
      assert.equal(await app.evaluate(() => global.__qaController.apo.include), undefined);
    });
  });
  // Perfis e modo mini. O perfil inicial é gravado no profile.json da pasta de preferências isolada do teste.
  const withProfile = profile => async dir => {
    await fs.mkdir(path.join(dir, 'userData'), { recursive: true });
    await fs.writeFile(path.join(dir, 'userData', 'profile.json'), JSON.stringify({ profile }));
  };
  const PLAYER_LABEL = 'Perfil Player · sem efeitos no sistema';
  const visible = (page, id) => page.locator('#' + id).isVisible();
  const noScrollOverflow = async page => {
    const size = await page.evaluate(() => ({ height: innerHeight, width: innerWidth, scrollHeight: document.documentElement.scrollHeight, scrollWidth: document.documentElement.scrollWidth }));
    assert.ok(size.scrollHeight <= size.height + 1 && size.scrollWidth <= size.width + 1, JSON.stringify(size));
  };
  await scenario('ready', async ({ app, page, dir }) => {
    await page.waitForFunction(label => document.getElementById('statusText').textContent === label, PLAYER_LABEL);
    await check('perfil Player: sem APO, sem overlay, sem abas nem controles do APO', async () => {
      assert.equal(await page.locator('#profileSelect').inputValue(), 'player');
      assert.equal(await visible(page, 'setupOverlay'), false);
      assert.equal(await visible(page, 'setupButton'), false);
      for (const id of ['tabEq', 'tabChannels', 'tabRoom', 'tabPitch', 'tabMixer', 'tabStudio', 'bassKnob', 'bypassButton', 'protectionToggle', 'responseCanvas']) assert.equal(await visible(page, id), false, id);
      for (const id of ['tabMain', 'tabPlayer', 'tabHealth', 'volumeKnob', 'fadeInButton', 'fadeOutButton', 'presenterButton']) assert.equal(await visible(page, id), true, id);
      assert.equal(await app.evaluate(() => global.__qaController.getStatus().apoState), 'disabled');
      await assert.rejects(fs.access(path.join(dir, 'config', 'bassboost.txt')), { code: 'ENOENT' }, 'o Player não grava nada no APO');
      await noScrollOverflow(page);
      await page.screenshot({ path: path.join(artifacts, 'perfil-player-820x560.png') });
    });
    await check('perfil Player: o volume e os fades continuam funcionando', async () => {
      assert.equal(await page.locator('#fadeOutButton').isDisabled(), false);
      await page.locator('#volumeKnob').focus();
      await page.keyboard.press('ArrowUp');
      const sets = () => app.evaluate(() => global.__qaBridge.sets.length);
      for (let i = 0; i < 40 && !(await sets()); i++) await page.waitForTimeout(50);
      assert.ok(await sets() > 0, 'o volume do Windows mudou');
    });
    await check('perfil Player: as abas Player e Saúde do PC mantêm lista, loop, troca suave e blindagem', async () => {
      await page.locator('#tabPlayer').click();
      for (const id of ['trackList', 'addMusicButton', 'stageOutput', 'cueOutput', 'loopRow', 'smoothToggle', 'autoNextToggle']) assert.equal(await visible(page, id), true, id);
      await page.locator('#tabHealth').click();
      for (const id of ['browserGuardToggle', 'stageExclusiveToggle']) assert.equal(await visible(page, id), true, id);
      await page.locator('#tabMain').click();
    });
    await check('trocar de perfil: Pro grava os filtros, Player os desliga e Eventos os reaplica', async () => {
      const file = path.join(dir, 'config', 'bassboost.txt');
      await page.locator('#profileSelect').selectOption('pro');
      await page.waitForFunction(() => document.getElementById('statusText').textContent === 'Ativo no sistema');
      assert.match(await fs.readFile(file, 'utf8'), /Filter/);
      for (const id of ['tabEq', 'tabChannels', 'tabRoom', 'tabPitch', 'tabMixer', 'tabStudio', 'bassKnob', 'bypassButton', 'responseCanvas']) assert.equal(await visible(page, id), true, id);
      await page.locator('#profileSelect').selectOption('player');
      await page.waitForFunction(label => document.getElementById('statusText').textContent === label, PLAYER_LABEL);
      assert.doesNotMatch(await fs.readFile(file, 'utf8'), /Filter/);
      assert.equal(await visible(page, 'tabEq'), false);
      await page.locator('#profileSelect').selectOption('eventos');
      await page.waitForFunction(() => document.getElementById('statusText').textContent === 'Ativo no sistema');
      assert.match(await fs.readFile(file, 'utf8'), /Filter/);
      assert.equal(await visible(page, 'tabEq'), true, 'Eventos com o APO pronto mostra tudo');
      assert.equal(await visible(page, 'setupOverlay'), false);
      assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'userData', 'profile.json'), 'utf8')), { profile: 'eventos' });
    });
    await check('perfil que esconde a aba aberta volta ao Painel', async () => {
      await page.locator('#tabEq').click();
      assert.equal(await visible(page, 'eqPanel'), true);
      await page.locator('#profileSelect').selectOption('player');
      await page.waitForFunction(label => document.getElementById('statusText').textContent === label, PLAYER_LABEL);
      assert.equal(await visible(page, 'eqPanel'), false);
      assert.equal(await visible(page, 'controlsPanel'), true);
      assert.equal(await page.locator('#tabMain').getAttribute('aria-selected'), 'true');
    });
    await check('modo mini: janela pequena, só player e fades, atalho M e volta ao tamanho anterior', async () => {
      await page.evaluate(() => document.activeElement?.blur());
      const sizes = () => app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return { size: w.getSize(), min: w.getMinimumSize(), top: w.isAlwaysOnTop() }; });
      await page.keyboard.press('m');
      await page.waitForFunction(() => document.getElementById('appShell').classList.contains('is-mini'));
      for (let i = 0; i < 160 && (await sizes()).size[0] !== 560; i++) await page.waitForTimeout(50);
      assert.deepEqual(await sizes(), { size: [560, 210], min: [460, 200], top: true });
      for (const id of ['playButton', 'prevButton', 'nextButton', 'seekBar', 'nowTitle', 'fadeInButton', 'fadeOutButton', 'presenterButton', 'miniToggle'])
        assert.equal(await visible(page, id), true, id);
      for (const id of ['mainTabs', 'trackList', 'loopRow', 'spectrumCanvas', 'stageOutput', 'bypassButton', 'profileSelect']) assert.equal(await visible(page, id), false, id);
      assert.equal(await page.locator('#miniToggle').textContent(), 'Expandir');
      await noScrollOverflow(page);
      const box = await page.locator('#presenterButton').boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= 560, `APRESENTADOR dentro da janela mini: ${JSON.stringify(box)}`);
      await page.screenshot({ path: path.join(artifacts, 'mini-560x210.png') });
      await page.locator('#miniToggle').click();
      await page.waitForFunction(() => !document.getElementById('appShell').classList.contains('is-mini'));
      for (let i = 0; i < 160 && (await sizes()).size[0] !== 820; i++) await page.waitForTimeout(50);
      const back = await sizes();
      assert.deepEqual({ size: back.size, min: back.min, top: back.top }, { size: [820, 560], min: [680, 480], top: false });
      assert.equal(await visible(page, 'mainTabs'), true);
      assert.equal(await page.locator('#tabMain').getAttribute('aria-selected'), 'true', 'volta à aba em que estava');
    });
  }, withProfile('player'));
  await scenario('missing', async ({ page }) => {
    await page.waitForFunction(() => document.getElementById('statusText').textContent === 'Equalizer APO não encontrado');
    await check('perfil Eventos sem o APO: nunca abre a preparação sozinho, mas o botão continua disponível', async () => {
      assert.equal(await visible(page, 'setupOverlay'), false);
      assert.equal(await visible(page, 'setupButton'), true);
      for (const id of ['tabEq', 'tabChannels', 'tabRoom', 'tabPitch', 'bassKnob', 'responseCanvas']) assert.equal(await visible(page, id), false, id);
      assert.equal(await visible(page, 'volumeKnob'), true);
      assert.equal(await visible(page, 'tabMixer'), true, 'o Mixer não depende do APO');
      assert.equal(await visible(page, 'tabStudio'), true, 'o Estúdio também não');
      await noScrollOverflow(page);
      await page.screenshot({ path: path.join(artifacts, 'perfil-eventos-sem-apo-820x560.png') });
      await page.locator('#setupButton').click();
      await page.locator('#setupOverlay').waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      await page.locator('#setupOverlay').waitFor({ state: 'hidden' });
    });
    await check('de Eventos para Pro sem o APO a preparação abre; do Pro para Player ela fecha e some', async () => {
      await page.locator('#profileSelect').selectOption('pro');
      await page.locator('#setupOverlay').waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      await page.locator('#setupOverlay').waitFor({ state: 'hidden' });
      await page.locator('#profileSelect').selectOption('player');
      await page.waitForFunction(label => document.getElementById('statusText').textContent === label, PLAYER_LABEL);
      assert.equal(await visible(page, 'setupButton'), false);
      assert.equal(await visible(page, 'setupOverlay'), false);
    });
  }, withProfile('eventos'));
  // Vídeo (fase 3): dois MP4 reais gravados pelo próprio Electron (tests/fixtures) e um arquivo quebrado.
  await scenario('ready', async ({ app, page }) => {
    await page.waitForFunction(() => document.getElementById('statusText').textContent === 'Ativo no sistema');
    await check('vídeo: entra na playlist, é analisado, toca com imagem, busca por faixa de bytes e não aceita loop', async () => {
      await page.click('#tabPlayer');
      assert.equal(await page.locator('#trackList li').count(), 3);
      assert.equal(await page.locator('#trackList li .track-ext.is-video').count(), 3, 'a extensão MP4 aparece destacada');
      assert.deepEqual(await page.locator('#trackList li .track-ext').allTextContents(), ['MP4', 'MP4', 'MP4']);
      for (let i = 0; i < 200 && !(await page.evaluate(() => window.bassboost.listMusic())).tracks.slice(0, 2).every(track => track.analysis); i++) await page.waitForTimeout(100);
      const tracks = (await page.evaluate(() => window.bassboost.listMusic())).tracks;
      assert.deepEqual(tracks.map(track => [track.kind, track.analyzable]), [['video', true], ['video', true], ['video', true]]);
      assert.ok(tracks[0].analysis && tracks[0].analysis.lufs < 0, 'o áudio do MP4 foi analisado');
      await page.click('#smoothToggle');
      await page.click('#trackList li:nth-child(1) .track-main');
      await page.waitForFunction(() => window.laquilaMix.snapshot().decks.some(deck => deck.active && deck.playing));
      await page.waitForFunction(() => window.Laquila.player.decks[0].videoWidth > 0 && window.Laquila.player.decks[0].currentTime > 0.2, null, { timeout: 10000 });
      const picture = await page.evaluate(() => { const video = window.Laquila.player.decks[0]; return { width: video.videoWidth, height: video.videoHeight, duration: Math.round(video.duration * 10) / 10, tag: video.tagName }; });
      assert.deepEqual(picture, { width: 320, height: 180, duration: 6.1, tag: 'VIDEO' }, 'o deck decodifica a imagem do MP4');
      await page.locator('#seekBar').evaluate(input => { input.value = '500'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); });
      await page.waitForFunction(() => window.Laquila.player.decks[0].currentTime > 2.9 && window.Laquila.player.decks[0].currentTime < 3.6);
      assert.equal(await page.locator('#loopBpm').isDisabled(), true, 'sem loop para vídeo');
      assert.equal(await page.locator('#loopInfo').textContent(), 'O loop vale só para músicas.');
      await page.click('#playButton');
    });
    await check('vídeo: arquivo que o decodificador recusa avisa do codec e deixa o resto funcionar', async () => {
      await page.click('#trackList li:nth-child(3) .track-main');
      await page.waitForFunction(() => document.getElementById('notification').textContent.includes('H.265'));
      assert.match(await page.locator('#notification').textContent(), /vídeo "Quebrado"/);
      await page.click('#trackList li:nth-child(2) .track-main');
      await page.waitForFunction(() => document.getElementById('nowTitle').textContent === 'Clipe B' && window.laquilaMix.snapshot().decks.some(deck => deck.active && deck.playing));
      await page.click('#playButton');
    });
    await check('estúdio: Preview e Program, TAKE por corte e por fade, cenas, imagem de espera e a janela Program acompanhando o som', async () => {
      const mixSnap = () => page.evaluate(() => window.laquilaMix.snapshot());
      const studioSnap = () => page.evaluate(() => window.laquilaStudio.snapshot());
      const clean = async () => { await page.evaluate(() => { window.Laquila.player.ejectDeck(0); window.Laquila.player.ejectDeck(1); }); };
      const findProgram = async () => { for (let i = 0; i < 100; i++) { const found = app.windows().find(item => item.url().includes('program.html')); if (found) return found; await page.waitForTimeout(100); } throw new Error('a janela Program não abriu'); };
      await clean();
      await page.click('#tabStudio');
      assert.equal(await page.locator('#studioPanel').isVisible(), true);
      assert.equal(await page.locator('#studioList li').count(), 3);
      assert.equal(await page.locator('#takeButton').isDisabled(), true, 'sem nada no Preview não há Take');
      // Preview takes the deck that is not on the air; the first TAKE with nothing on the air just starts it.
      await page.click('#studioList li:nth-child(1) button');
      await page.waitForFunction(() => document.getElementById('monitor1Title').textContent === 'Clipe A · vídeo');
      assert.equal(await page.locator('#monitor1Tag').textContent(), 'PREVIEW');
      assert.equal(await page.locator('#monitor0Tag').textContent(), 'PROGRAM');
      assert.equal(await page.locator('#takeButton').isEnabled(), true);
      await page.selectOption('#takeMode', '0');
      await page.click('#takeButton');
      await page.waitForFunction(() => window.laquilaMix.snapshot().decks[1].playing && window.laquilaMix.snapshot().decks[1].active);
      await page.waitForFunction(() => document.getElementById('monitor1Tag').textContent === 'PROGRAM');
      assert.equal(await page.locator('#monitor0Tag').textContent(), 'PREVIEW');
      assert.deepEqual((await studioSnap()).frame.layers.map(layer => layer.opacity), [0, 1], 'só o deck B está no ar');
      // The Program window opens (a normal window: one screen only) and follows deck B.
      await page.selectOption('#programDisplay', '');
      await page.click('#programOpen');
      const program = await findProgram();
      const programErrors = [];
      program.on('pageerror', error => programErrors.push(error.message));
      await page.waitForFunction(() => document.getElementById('programState').textContent === 'Janela Program aberta');
      assert.equal(await page.locator('#programClose').isVisible(), true);
      const layers = () => program.evaluate(() => [0, 1].map(i => { const video = document.getElementById('layer' + i); return { src: video.getAttribute('src') || '', opacity: Number(video.style.opacity || 0), time: video.currentTime, paused: video.paused, muted: video.muted }; }));
      await program.waitForFunction(() => document.getElementById('layer1').getAttribute('src') && !document.getElementById('layer1').paused && document.getElementById('layer1').currentTime > 0.3, null, { timeout: 15000 });
      let seen = await layers();
      assert.equal(seen[1].src, 'laquila-media://track/66666660-6666-6666-6666-666666666666');
      assert.deepEqual([seen[0].opacity, seen[1].opacity], [0, 1]);
      assert.equal(seen[0].src, '', 'o deck vazio não tem vídeo');
      assert.ok(seen.every(item => item.muted), 'a janela Program nunca toca som');
      // The picture keeps up with the deck (which is ahead by the sound latency plus the manual delay).
      const drift = async () => { const [main, shown] = [await mixSnap(), await layers()]; const frame = (await studioSnap()).frame; return Math.abs(shown[1].time - (main.decks[1].time - frame.delay)); };
      let best = Infinity;
      for (let i = 0; i < 12; i++) { best = Math.min(best, await drift()); await page.waitForTimeout(150); }
      assert.ok(best < 0.45, `a imagem do Program acompanha o deck: desvio ${best.toFixed(2)} s`);
      await program.screenshot({ path: path.join(artifacts, 'program-janela.png') });
      await page.evaluate(() => { document.getElementById('studioPanel').scrollTop = 0; document.getElementById('notification').hidden = true; });
      await page.screenshot({ path: path.join(artifacts, 'estudio-820x560.png') });
      // TAKE by fade: Clipe B waits in the Preview (deck A), then crosses over Clipe A in sound and picture.
      await page.click('#studioList li:nth-child(2) button');
      await page.waitForFunction(() => document.getElementById('monitor0Title').textContent === 'Clipe B · vídeo');
      await page.selectOption('#takeMode', '1');
      await page.click('#takeButton');
      const opacities = [];
      let crossing = false;
      for (let i = 0; i < 60 && !(crossing && !(await mixSnap()).transition); i++) {
        const snap = await mixSnap();
        if (snap.transition === 'cruzando') { crossing = true; const shown = await layers(); opacities.push([shown[0].opacity, shown[1].opacity, snap.decks[0].gain, snap.decks[1].gain]); }
        await page.waitForTimeout(40);
      }
      assert.ok(crossing, 'o fade cruzou');
      assert.ok(opacities.some(([entering, leaving, gainIn, gainOut]) => entering > 0.1 && entering < 0.95 && leaving === 1 && gainIn > 0.1 && gainOut > 0.1), `a imagem e o som cruzam juntos: ${JSON.stringify(opacities)}`);
      await page.waitForFunction(() => !window.laquilaMix.snapshot().transition && document.getElementById('monitor0Tag').textContent === 'PROGRAM');
      await program.waitForFunction(() => !document.getElementById('layer1').getAttribute('src') && document.getElementById('layer0').getAttribute('src'), null, { timeout: 8000 });
      seen = await layers();
      assert.deepEqual([seen[0].opacity, seen[1].opacity], [1, 0], 'depois do fade o novo está sozinho no ar');
      assert.equal(seen[0].src, 'laquila-media://track/66666661-6666-6666-6666-666666666666');
      assert.equal((await mixSnap()).decks[1].playing, false, 'o que saiu parou e liberou o deck');
      // TAKE by cut: no crossing at all.
      await page.click('#studioList li:nth-child(1) button');
      await page.waitForFunction(() => document.getElementById('monitor1Title').textContent === 'Clipe A · vídeo');
      await page.selectOption('#takeMode', '0');
      await page.click('#takeButton');
      await page.waitForFunction(() => window.laquilaMix.snapshot().decks[1].active && window.laquilaMix.snapshot().decks[1].playing);
      // A cut waits for the new picture to really play (the old one keeps going meanwhile), then swaps in one step: it never crosses.
      const states = new Set();
      for (let i = 0; i < 100 && (await mixSnap()).decks[0].playing; i++) { states.add((await mixSnap()).transition); await page.waitForTimeout(30); }
      assert.equal((await mixSnap()).decks[0].playing, false, 'o que estava no ar saiu');
      assert.equal(states.has('cruzando'), false, 'corte não cruza');
      assert.equal((await mixSnap()).transition, '');
      // Scenes: black and live fade the cover; standby needs an image.
      assert.equal(await page.locator('#coverStandby').isDisabled(), true);
      await page.click('#coverBlack');
      await program.waitForFunction(() => document.getElementById('coverBlack').style.opacity === '1');
      await page.waitForFunction(() => document.getElementById('coverBlack').getAttribute('aria-pressed') === 'true');
      await page.click('#coverLive');
      await program.waitForFunction(() => document.getElementById('coverBlack').style.opacity === '0');
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
      const stillFile = path.join(path.dirname(await app.evaluate(({ app: electron }) => electron.getPath('userData'))), 'espera.png');
      await fs.writeFile(stillFile, png);
      await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, stillFile);
      await page.click('#standbyChoose');
      await page.waitForFunction(() => document.getElementById('standbyName').textContent === 'Espera: espera.png');
      assert.equal(await page.locator('#coverStandby').isEnabled(), true);
      await page.click('#coverStandby');
      await program.waitForFunction(() => { const image = document.getElementById('coverStandby'); return image.style.opacity === '1' && image.complete && image.naturalWidth === 1; }, null, { timeout: 8000 });
      assert.match(await program.evaluate(() => document.getElementById('coverStandby').getAttribute('src')), /^laquila-media:\/\/still\/standby\?v=\d+$/);
      assert.equal(JSON.parse(await fs.readFile(path.join(await app.evaluate(({ app: electron }) => electron.getPath('userData')), 'studio.json'), 'utf8')).standby, stillFile, 'a imagem de espera fica lembrada');
      await page.click('#standbyClear');
      await page.waitForFunction(() => document.getElementById('standbyName').textContent === 'Sem imagem de espera' && window.laquilaStudio.snapshot().cover === 'live');
      await program.waitForFunction(() => document.getElementById('coverStandby').style.opacity === '0');
      // The window closes from the button and from Esc, and the main page notices.
      await page.click('#programClose');
      await page.waitForFunction(() => document.getElementById('programState').textContent === 'Janela Program fechada');
      assert.equal(app.windows().some(item => item.url().includes('program.html')), false);
      await page.click('#programOpen');
      const again = await findProgram();
      await again.waitForFunction(() => document.getElementById('layer1').getAttribute('src'), null, { timeout: 15000 });
      await again.keyboard.press('Escape').catch(() => {}); // the key closes the window, so the press itself may report it
      await page.waitForFunction(() => document.getElementById('programState').textContent === 'Janela Program fechada');
      assert.deepEqual(programErrors, [], 'sem erro de JavaScript na janela Program');
      await clean();
    });
  }, async dir => {
    const music = path.join(dir, 'musicas');
    await fs.mkdir(music, { recursive: true });
    await fs.copyFile(path.join(__dirname, 'fixtures', 'clip-a.mp4'), path.join(music, 'Clipe A.mp4'));
    await fs.copyFile(path.join(__dirname, 'fixtures', 'clip-b.mp4'), path.join(music, 'Clipe B.mp4'));
    await fs.writeFile(path.join(music, 'Quebrado.mp4'), Buffer.from('isto não é um vídeo MP4 de verdade'));
    await fs.mkdir(path.join(dir, 'userData'), { recursive: true });
    await fs.writeFile(path.join(dir, 'userData', 'playlist.json'), JSON.stringify({ version: 1, tracks: ['Clipe A', 'Clipe B', 'Quebrado'].map((name, i) => ({ id: `6666666${i}-6666-6666-6666-666666666666`, path: path.join(music, name + '.mp4') })) }));
  });
  // Fase 4: forma de onda e sincronia por batida, com duas faixas de bumbo a 120 e 126 BPM e uma faixa sem batida.
  await scenario('ready', async ({ page }) => {
    await page.waitForFunction(() => document.getElementById('statusText').textContent === 'Ativo no sistema');
    await check('sincronia: a análise mede BPM e forma de onda, o tempo muda sem mudar o tom, e o SYNC iguala o andamento e alinha as batidas', async () => {
      const mixSnap = () => page.evaluate(() => window.laquilaMix.snapshot());
      for (let i = 0; i < 300 && !(await page.evaluate(() => window.bassboost.listMusic())).tracks.every(track => track.analysis); i++) await page.waitForTimeout(100);
      const tracks = (await page.evaluate(() => window.bassboost.listMusic())).tracks;
      assert.ok(Math.abs(tracks[0].analysis.bpm - 120) < 0.3 && Math.abs(tracks[1].analysis.bpm - 126) < 0.3, JSON.stringify(tracks.map(track => track.analysis.bpm)));
      assert.ok(tracks[0].analysis.bpmConfidence >= 0.25 && tracks[1].analysis.bpmConfidence >= 0.25);
      assert.equal(tracks[2].analysis.bpm, null, 'a faixa só de tom não tem batida');
      assert.equal(require('../src/shared/sync').usable(tracks[2].analysis), false);
      assert.equal(require('../src/shared/sync').usable(tracks[0].analysis) && require('../src/shared/sync').usable(tracks[1].analysis), true);
      for (const track of tracks) assert.match(track.analysis.wave, /^[A-Za-z0-9+/]{400}$/, 'forma de onda de 400 pontos');
      const load = async (index, deck) => { await page.click('#tabPlayer'); await page.click(`#trackList li:nth-child(${index}) .deck-button[data-load-deck="${deck}"]`); await page.click('#tabMixer'); };
      const eject = async deck => { await page.click(`#deck${deck}Eject`); await page.waitForFunction(id => document.getElementById(id).textContent.startsWith('Vazio'), `deck${deck}Title`); };
      // Without a measured beat in both decks the button stays off and says why.
      await load(1, 0); await load(3, 1);
      await page.waitForFunction(() => document.getElementById('deck1Title').textContent === 'Só tom');
      await page.waitForFunction(() => document.getElementById('deck1Sync').disabled && /análise/.test(document.getElementById('deck1Sync').title));
      await eject(1);
      await load(2, 1);
      await page.waitForFunction(() => document.getElementById('deck1Title').textContent === 'Batida 126' && !document.getElementById('deck1Sync').disabled);
      // The waveform is drawn from the analysis and is the position bar.
      const painted = id => page.evaluate(id => { const canvas = document.getElementById(id); const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data; let count = 0; for (let i = 3; i < data.length; i += 4) if (data[i]) count++; return count; }, id);
      assert.ok(await painted('deck0Wave') > 300 && await painted('deck1Wave') > 300, 'a forma de onda foi desenhada');
      const seekTarget = await page.evaluate(() => window.Laquila.player.decks[0].duration);
      const box = await page.locator('#deck0Wave').boundingBox();
      await page.locator('#deck0Wave').click({ position: { x: box.width / 2, y: 12 } });
      await page.waitForFunction(duration => Math.abs(window.Laquila.player.decks[0].currentTime - duration / 2) < 1.5, seekTarget);
      await page.locator('#deck0Wave').focus(); await page.keyboard.press('Home');
      await page.waitForFunction(() => window.Laquila.player.decks[0].currentTime < 0.5);
      // Tempo: -8% to +8%, pitch locked, and it goes back to normal with a new track.
      await page.locator('#deck1Tempo').evaluate(input => { input.value = '30'; input.dispatchEvent(new Event('input', { bubbles: true })); });
      await page.waitForFunction(() => window.laquilaMix.snapshot().decks[1].rate === 1.03);
      assert.equal(await page.evaluate(() => window.Laquila.player.decks[1].preservesPitch), true, 'o tom fica travado');
      assert.equal(await page.locator('#deck1TempoValue').textContent(), '+3,0%');
      await page.waitForFunction(() => document.querySelector('#deck1Meta .track-bpm').textContent === '129,8 BPM');
      await page.locator('#deck1Tempo').evaluate(input => { input.value = '999'; input.dispatchEvent(new Event('input', { bubbles: true })); });
      assert.equal((await mixSnap()).decks[1].rate, 1.08, 'o alcance é de 8%');
      await page.locator('#deck1Tempo').dblclick();
      await page.waitForFunction(() => window.laquilaMix.snapshot().decks[1].rate === 1);
      // SYNC with both playing: B takes A's tempo (126 to 120 is -4,8%) and the beats land together.
      await page.click('#deck0Play');
      await page.click('#deck1Play');
      await page.waitForFunction(() => window.laquilaMix.snapshot().decks.slice(0, 2).every(deck => deck.playing && deck.time > 0.3));
      await page.screenshot({ path: path.join(artifacts, 'mixer-sincronia-820x560.png') });
      await page.click('#deck1Sync');
      await page.waitForFunction(() => document.getElementById('notification').textContent.includes('Batidas alinhadas'), null, { timeout: 15000 });
      assert.match(await page.locator('#notification').textContent(), /Deck B no andamento do deck A: 120 BPM\./);
      const rate = (await mixSnap()).decks[1].rate;
      assert.ok(Math.abs(rate - 120 / 126) < 0.001, `B foi para ${rate}, esperava ${120 / 126}`);
      const gap = await page.evaluate(() => {
        const { decks, deckTrack } = window.Laquila.player, sync = window.BassBoostSync;
        const next = i => { const a = deckTrack(i).analysis; return (1 - sync.beatPhase(decks[i].currentTime, a.bpm, a.grid)) * 60 / (a.bpm * decks[i].playbackRate); };
        const [a, b] = [next(0), next(1)], period = 60 / (deckTrack(1).analysis.bpm * decks[1].playbackRate);
        const difference = Math.abs(a - b);
        return Math.min(difference, period - difference);
      });
      assert.ok(gap < 0.06, `as batidas dos dois decks caem juntas: diferença de ${(gap * 1000).toFixed(0)} ms`);
      // A new track starts at normal speed, and so does an ejected deck.
      await eject(1);
      assert.equal((await mixSnap()).decks[1].rate, 1);
      await load(2, 1);
      await page.waitForFunction(() => document.getElementById('deck1Title').textContent === 'Batida 126');
      assert.equal((await mixSnap()).decks[1].rate, 1);
      await page.click('#deck0Eject');
    });
  }, async dir => {
    const music = path.join(dir, 'musicas');
    await fs.mkdir(music, { recursive: true });
    const pcm = (data, rate) => {
      const bytes = Buffer.alloc(data.length * 2);
      for (let i = 0; i < data.length; i++) bytes.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(data[i] * 32767))), i * 2);
      const header = Buffer.alloc(44);
      header.write('RIFF', 0); header.writeUInt32LE(36 + bytes.length, 4); header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
      header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(bytes.length, 40);
      return Buffer.concat([header, bytes]);
    };
    // Kick on every beat and hi-hat on the off-beats, as in the BPM unit tests.
    const beats = (tempo, seconds, offset) => {
      const rate = 22050, data = new Float32Array(Math.round(rate * seconds));
      let random = 7;
      const noise = () => { random = (random * 1103515245 + 12345) % 2147483648; return random / 2147483648 - 0.5; };
      for (let i = 0; i < data.length; i++) data[i] = noise() * 0.02;
      const beat = 60 / tempo;
      for (let time = offset; time < seconds; time += beat) {
        const start = Math.round(time * rate);
        for (let i = 0; i < rate * 0.12 && start + i < data.length; i++) data[start + i] += Math.sin(2 * Math.PI * 55 * i / rate) * Math.exp(-i / (rate * 0.04)) * 0.8;
        const hat = Math.round((time + beat / 2) * rate);
        for (let i = 0; i < rate * 0.02 && hat + i < data.length; i++) data[hat + i] += noise() * Math.exp(-i / (rate * 0.004)) * 0.3;
      }
      return pcm(data, rate);
    };
    const tone = new Float32Array(22050 * 40).map((_, i) => Math.sin(2 * Math.PI * 440 * i / 22050) * 0.3);
    const files = [['Batida 120.wav', beats(120, 40, 0.137)], ['Batida 126.wav', beats(126, 40, 0.31)], ['Só tom.wav', pcm(tone, 22050)]];
    for (const [name, data] of files) await fs.writeFile(path.join(music, name), data);
    await fs.mkdir(path.join(dir, 'userData'), { recursive: true });
    await fs.writeFile(path.join(dir, 'userData', 'playlist.json'), JSON.stringify({ version: 1, tracks: files.map(([name], i) => ({ id: `7777777${i}-7777-7777-7777-777777777777`, path: path.join(music, name) })) }));
  });
  await fs.writeFile(path.join(artifacts, 'ui-results.json'), JSON.stringify({ date: '2026-10-21', platform: process.platform, electron: require('electron/package.json').version, checks }, null, 2));
  console.log(`${checks.length} verificações de interface aprovadas. Evidências: qa-artifacts/`);
})().catch(async error => {
  console.error(error);
  if (running) await running.close().catch(() => {});
  process.exitCode = 1;
});
