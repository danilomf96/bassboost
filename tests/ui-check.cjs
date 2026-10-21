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
async function scenario(mode, action) {
  const dir = await fs.mkdtemp(path.join(workRoot, `ui-${mode}-`));
  const env = { ...process.env, BASSBOOST_QA_DATA: dir, BASSBOOST_QA_MODE: mode };
  delete env.ELECTRON_RUN_AS_NODE;
  running = await electron.launch({ executablePath, args: [path.join(__dirname, 'electron-harness.cjs')], env, timeout: 30000 });
  const app = running;
  const page = await app.firstWindow();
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
    await check('janela 820×560, mínimo 680×480, isolamento e nove métodos públicos validados', async () => {
      const config = await app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0];
        const prefs = window.webContents.getLastWebPreferences();
        return { size: window.getSize(), min: window.getMinimumSize(), isolated: prefs.contextIsolation, node: prefs.nodeIntegration, sandbox: prefs.sandbox };
      });
      assert.deepEqual(config, { size: [820, 560], min: [680, 480], isolated: true, node: false, sandbox: true });
      assert.deepEqual(await page.evaluate(() => Object.keys(window.bassboost).sort()), ['concederPermissao', 'getStatus', 'onStatus', 'setBass', 'setBypass', 'setPitch432', 'setPro', 'setProtecao', 'setVolume']);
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
      assert.match(config, /Convolution:/, JSON.stringify({ format: status.format, ambiente: status.ambiente, pro: status.pro.ambiente, diagnostics, generated: require('../audio-math').formatConfig(status,status.pro,diagnostics.context) }));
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
  await fs.writeFile(path.join(artifacts, 'ui-results.json'), JSON.stringify({ date: '2026-10-21', platform: process.platform, electron: require('electron/package.json').version, checks }, null, 2));
  console.log(`${checks.length} verificações de interface aprovadas. Evidências: qa-artifacts/`);
})().catch(async error => {
  console.error(error);
  if (running) await running.close().catch(() => {});
  process.exitCode = 1;
});
