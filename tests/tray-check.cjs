'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { _electron } = require('playwright-core');
(async () => {
  const work = path.join(__dirname, '.work');
  await fs.mkdir(work, { recursive: true });
  const dir = await fs.mkdtemp(path.join(work, 'tray-'));
  const env = { ...process.env, BASSBOOST_QA_DATA: dir, BASSBOOST_QA_MODE: 'ready', TEMP: dir, TMP: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  let application;
  try {
    application = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, 'electron-harness.cjs')], env });
    const page = await application.firstWindow();
    await page.waitForFunction(() => document.getElementById('appShell').getAttribute('aria-busy') === 'false');
    for (let i = 0; i < 2; i++) {
      await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
      await page.waitForTimeout(300);
      assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
      assert.equal(await page.evaluate(async () => (await window.bassboost.getStatus()).apoState), 'ready');
      await application.evaluate(({ app }) => app.emit('second-instance'));
      await page.waitForTimeout(300);
      assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), true);
    }
    assert.deepEqual(await application.evaluate(() => global.__qaDialogs), []);
    await application.close(); application = null;
    assert.equal(await fs.readFile(path.join(dir, 'config', 'config.txt'), 'utf8'), '# fixture de QA\r\nInclude: bassboost.txt\r\n');
    console.log('PASS: minimizar oculta a janela, áudio permanece disponível, reabertura funciona duas vezes e encerramento preserva config.');
  } finally {
    await application?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
