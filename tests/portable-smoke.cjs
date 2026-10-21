'use strict';
// Explicit real startup test after APO setup: starts at defaults, reads status, closes.
// No setVolume, setBass or grantPermission command is sent. Requires the portable build.
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const net = require('node:net');
const { chromium } = require('playwright-core');
const root = path.join(__dirname, '..');
const workRoot = path.join(__dirname, '.work');
let child, browser;
(async () => {
  await fs.mkdir(workRoot, { recursive: true });
  const dir = await fs.mkdtemp(path.join(workRoot, 'portable-'));
  const temp = path.join(dir, 'temp');
  const profile = path.join(dir, 'profile');
  await fs.mkdir(temp); await fs.mkdir(profile);
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  const env = { ...process.env, TEMP: temp, TMP: temp };
  delete env.ELECTRON_RUN_AS_NODE;
  child = spawn(path.join(root, 'dist', 'BassBoost.exe'), [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profile}`], { env, windowsHide: true, stdio: 'ignore' });
  const exited = new Promise((resolve, reject) => { child.once('exit', (code, signal) => resolve({ code, signal })); child.once('error', reject); });
  let endpoint;
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`Portátil encerrou antes de abrir: ${child.exitCode}`);
    try { endpoint = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); break; }
    catch { await delay(500); }
  }
  assert.ok(endpoint?.webSocketDebuggerUrl, 'O portátil deve disponibilizar a janela dentro de 60 segundos.');
  browser = await chromium.connectOverCDP(endpoint.webSocketDebuggerUrl);
  const context = browser.contexts()[0];
  const page = context.pages()[0] || await context.waitForEvent('page');
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.waitForFunction(async () => window.bassboost && (await window.bassboost.getStatus()).apoState !== 'checking');
  const status = await page.evaluate(() => window.bassboost.getStatus());
  assert.equal(status.apoState, 'ready');
  assert.equal(status.volumeAvailable, true, 'A ponte deve iniciar a partir do script no ASAR.');
  assert.equal(status.bass, 6);
  assert.equal(status.boostDb, 0);
  assert.equal(status.protecao, true);
  assert.deepEqual(pageErrors, []);
  await page.screenshot({ path: path.join(root, 'qa-artifacts', 'portatil-real.png') });
  await page.evaluate(() => window.close()).catch(error => { if (!/closed|destroyed/i.test(error.message)) throw error; });
  const result = await Promise.race([exited, delay(20000).then(() => { throw new Error('O portátil não encerrou corretamente.'); })]);
  assert.equal(result.code, 0);
  const settings = JSON.parse(await fs.readFile(path.join(profile, 'settings.json'), 'utf8'));
  assert.deepEqual(settings, { bass: 6, boostDb: 0, bypass: false, protecao: true });
  await fs.writeFile(path.join(root, 'qa-artifacts', 'portable-results.json'), JSON.stringify({ status, exitCode: result.code, isolatedProfile: true, bridgeInsideAsar: true, volumeCommandsSent: 0, permissionCommandsSent: 0 }, null, 2));
  console.log('PASS: BassBoost.exe portátil abriu, leu Core Audio a partir do ASAR e fechou com código 0; perfil isolado; nenhum ajuste de volume.');
  await browser.close().catch(() => {}); browser = null;
  assert.ok(path.resolve(dir).startsWith(path.resolve(workRoot) + path.sep));
  await fs.rm(dir, { recursive: true, force: true });
})().catch(async error => {
  console.error(error);
  if (browser) {
    for (const context of browser.contexts()) for (const page of context.pages()) await page.evaluate(() => window.close()).catch(() => {});
    await browser.close().catch(() => {});
  }
  // Never terminate other Electron or audio processes. Keep failed fixture for diagnosis.
  if (child && child.exitCode === null) child.kill();
  process.exitCode = 1;
});
