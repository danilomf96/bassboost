'use strict';
// Repro: npm.cmd --offline --no-update-notifier --cache .\.cache\npm-baseline test; node tests/measure-baseline.cjs
// No production code modifications, APO writes, volume writes or network access.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');
const { WindowsVolumeBridge, DEFAULTS } = require('../src/main/sistema/system-audio');
const math = require('../src/shared/audio-math');
const { _electron: electron } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const workRoot = path.join(__dirname, '.work');
const artifacts = path.join(root, 'qa-artifacts');
const outputName = process.argv[2] || 'baseline-pro.json';
const ipcOnly = process.argv.includes('--ipc-only');
const testLogName = outputName === 'baseline-pro.json' ? 'baseline-pro-tests.log' : 'after-pro-tests.log';
if (!/^[a-z0-9-]+\.json$/i.test(outputName)) throw new Error('Nome de artefato inválido.');
let runningApp;
async function directoryStats(directory) {
  let bytes = 0, files = 0;
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = await directoryStats(file); bytes += nested.bytes; files += nested.files;
    } else if (entry.isFile()) { bytes += (await fs.stat(file)).size; files++; }
  }
  return { bytes, files, megabytes: bytes / 1e6, mebibytes: bytes / 1024 ** 2 };
}
async function sourceHashes() {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const result = {};
  for (const file of pkg.build.files.filter(file => typeof file === 'string' && !file.includes('*'))) {
    const data = await fs.readFile(path.join(root, file));
    result[file] = crypto.createHash('sha256').update(data).digest('hex');
  }
  return result;
}
(async () => {
  await fs.mkdir(workRoot, { recursive: true });
  await fs.mkdir(artifacts, { recursive: true });
  const fixture = await fs.mkdtemp(path.join(workRoot, 'measure-'));
  const temp = path.join(fixture, 'temp'); await fs.mkdir(temp);
  process.env.TEMP = temp; process.env.TMP = temp;
  const hashesBefore = await sourceHashes();
  const previous = ipcOnly ? JSON.parse(await fs.readFile(path.join(artifacts, outputName), 'utf8')) : null;
  const result = {
    measuredAt: new Date().toISOString(), timeZone: 'America/Sao_Paulo',
    methodology: {
      bridge: 'Five sequential fresh WindowsVolumeBridge instances. performance.now immediately before await bridge.get until first valid volume reply; includes PowerShell spawn, Add-Type, COM read and JSON reply. Each process closed before next run. No volume writes.',
      ipc: 'Production renderer/preload/main in visible Electron window; existing electron-harness substitutes bridge and APO with fixtures. Count real ipcMain handler invocations for bassboost:getStatus over 60 seconds of idle. No test calls to getStatus during interval.',
      size: 'Recursive regular-file byte sum of existing dist/win-unpacked; executable and locales measured separately. No rebuild in baseline.',
      filesystem: 'TEMP/TMP, userData, crashDumps and config fixtures remain under tests/.work. Runtime sources hashed before and after.'
    },
    environment: { platform: process.platform, arch: process.arch, osRelease: os.release(), node: process.version, electron: require('electron/package.json').version, cpuModel: os.cpus()[0]?.model, logicalCpus: os.cpus().length, totalMemoryBytes: os.totalmem(), freeMemoryBytesAtStart: os.freemem() },
    tests: { command: 'npm.cmd --offline --no-update-notifier --cache .\\.cache\\npm-baseline test', log: 'qa-artifacts/' + testLogName },
    sourceHashes: hashesBefore
  };
  const logPath = path.join(artifacts, testLogName);
  try {
    const bytes = await fs.readFile(logPath);
    const log = bytes[0] === 255 && bytes[1] === 254 ? bytes.subarray(2).toString('utf16le') : bytes.toString('utf8');
    for (const key of ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo']) {
      const match = log.match(new RegExp('(?:^|\\n)[^\\n]*?\\b' + key + '\\s+(\\d+)\\s*(?:\\r?\\n|$)', 'i'));
      if (match) result.tests[key] = Number(match[1]);
    }
  } catch (error) { result.tests.logReadError = error.message; }
  result.bridgeStartup = previous?.bridgeStartup || { runs: [] };
  if (previous) result.bridgeStartup.measuredAt = previous.bridgeStartup.measuredAt || previous.measuredAt;
  for (let i = 0; i < (ipcOnly ? 0 : 5); i++) {
    const bridge = new WindowsVolumeBridge();
    try {
      const started = performance.now();
      const state = await bridge.get();
      const elapsedMs = performance.now() - started;
      assert.ok(state.volume >= 0 && state.volume <= 100);
      result.bridgeStartup.runs.push({ run: i + 1, elapsedMs, pid: bridge.child.pid });
      console.log(`Ponte ${i + 1}/5: ${elapsedMs.toFixed(2)} ms`);
    } finally { await bridge.close(); }
  }
  result.bridgeStartup.medianMs = result.bridgeStartup.runs.map(run => run.elapsedMs).sort((a, b) => a - b)[2];
  result.package = {
    winUnpacked: await directoryStats(path.join(root, 'dist', 'win-unpacked')),
    executableBytes: (await fs.stat(path.join(root, 'dist', 'win-unpacked', 'BassBoost.exe'))).size,
    locales: await directoryStats(path.join(root, 'dist', 'win-unpacked', 'locales')),
    localeFiles: (await fs.readdir(path.join(root, 'dist', 'win-unpacked', 'locales'))).sort(),
    asarModifiedAt: (await fs.stat(path.join(root, 'dist', 'win-unpacked', 'resources', 'app.asar'))).mtime.toISOString()
  };
  result.bridgeScript = { utf16CodeUnits: (await fs.readFile(path.join(root, 'src', 'main', 'sistema', 'volume-bridge.ps1'), 'utf8')).length };
  result.neutralConfig = math.formatConfig(DEFAULTS);
  const env = { ...process.env, BASSBOOST_QA_DATA: fixture, BASSBOOST_QA_MODE: 'ready' };
  delete env.ELECTRON_RUN_AS_NODE;
  const executablePath = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
  await fs.access(executablePath); // Never trigger Electron's lazy downloader.
  runningApp = await electron.launch({ executablePath, args: [path.join(__dirname, 'baseline-harness.cjs')], env, timeout: 60000 });
  const page = await runningApp.firstWindow();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.waitForFunction(() => document.getElementById('statusText').textContent === 'Ativo no sistema');
  await runningApp.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.show(); window.focus(); });
  await page.context().setOffline(true);
  await delay(1000);
  const start = await runningApp.evaluate(({ BrowserWindow }) => ({ ...global.__baselineMetrics, timestamp: performance.now(), visible: BrowserWindow.getAllWindows()[0].isVisible(), focused: BrowserWindow.getAllWindows()[0].isFocused() }));
  console.log('Medindo 60 segundos de janela aberta e parada...');
  const visibilitySamples = [];
  for (let i = 0; i < 12; i++) {
    await delay(5000);
    visibilitySamples.push(await runningApp.evaluate(({ BrowserWindow }) => ({ timestamp: performance.now(), visible: BrowserWindow.getAllWindows()[0].isVisible(), minimized: BrowserWindow.getAllWindows()[0].isMinimized() })));
  }
  const end = await runningApp.evaluate(({ BrowserWindow }) => ({ ...global.__baselineMetrics, timestamp: performance.now(), visible: BrowserWindow.getAllWindows()[0].isVisible(), focused: BrowserWindow.getAllWindows()[0].isFocused() }));
  const durationMs = end.timestamp - start.timestamp;
  result.idle = {
    durationMs, ipcGetStatusCalls: end.ipcGetStatusCalls - start.ipcGetStatusCalls,
    ipcGetStatusPerMinute: (end.ipcGetStatusCalls - start.ipcGetStatusCalls) * 60000 / durationMs,
    bridgeGetCalls: end.bridgeGetCalls - start.bridgeGetCalls,
    bridgeGetPerMinute: (end.bridgeGetCalls - start.bridgeGetCalls) * 60000 / durationMs,
    controllerStatusEvents: end.controllerStatusEvents - start.controllerStatusEvents,
    startWindow: { visible: start.visible, focused: start.focused }, endWindow: { visible: end.visible, focused: end.focused },
    visibilitySamples, windowVisibleThroughout: start.visible && end.visible && visibilitySamples.every(sample => sample.visible && !sample.minimized),
    pageErrors
  };
  if (previous) result.previousIdleSamples = [...(previous.previousIdleSamples || []), previous.idle];
  assert.deepEqual(pageErrors, []);
  await runningApp.close(); runningApp = null;
  assert.deepEqual(await sourceHashes(), hashesBefore, 'Runtime deve permanecer sem alterações.');
  result.runtimeUnchanged = true;
  await fs.writeFile(path.join(artifacts, outputName), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ medianBridgeMs: result.bridgeStartup.medianMs, idle: result.idle, package: { winUnpacked: result.package.winUnpacked, executableBytes: result.package.executableBytes, locales: result.package.locales } }, null, 2));
  assert.ok(path.resolve(fixture).startsWith(path.resolve(workRoot) + path.sep));
  await fs.rm(fixture, { recursive: true, force: true });
})().catch(async error => {
  console.error(error);
  if (runningApp) await runningApp.close().catch(() => {});
  process.exitCode = 1;
});
