'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const runFile = promisify(execFile);
const { createIcon, crc32 } = require('../scripts/gerar-icone.cjs');
const project = path.join(__dirname, '..'), workRoot = path.join(__dirname, '.work');
test('ICO contém sete PNGs RGBA íntegros, barras âmbar e cantos transparentes', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  const ico = createIcon(), expected = [16, 24, 32, 48, 64, 128, 256];
  assert.equal(ico.readUInt16LE(0), 0); assert.equal(ico.readUInt16LE(2), 1); assert.equal(ico.readUInt16LE(4), 7);
  let next = 6 + 7 * 16;
  for (let i = 0; i < 7; i++) {
    const entry = 6 + i * 16, size = ico[entry] || 256;
    assert.equal(size, expected[i]); assert.equal(ico[entry + 1] || 256, size);
    assert.equal(ico.readUInt16LE(entry + 6), 32);
    const bytes = ico.readUInt32LE(entry + 8), offset = ico.readUInt32LE(entry + 12);
    assert.equal(offset, next); next += bytes;
    const png = ico.subarray(offset, offset + bytes);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), size); assert.equal(png.readUInt32BE(20), size);
    assert.equal(png[24], 8); assert.equal(png[25], 6);
    const idats = [];
    for (let at = 8; at < png.length;) {
      const length = png.readUInt32BE(at), type = png.subarray(at + 4, at + 8).toString();
      assert.equal(png.readUInt32BE(at + 8 + length), crc32(png.subarray(at + 4, at + 8 + length)));
      if (type === 'IDAT') idats.push(png.subarray(at + 8, at + 8 + length));
      at += length + 12;
    }
    const raw = zlib.inflateSync(Buffer.concat(idats)), stride = 1 + size * 4;
    assert.equal(raw.length, size * stride); assert.equal(raw[4], 0);
    if (size >= 64) {
      const row = Math.floor(size / 2), colorAt = x => [...raw.subarray(row * stride + 1 + x * 4, row * stride + 5 + x * 4)];
      assert.deepEqual(colorAt(Math.floor(size / 2)), [245, 163, 78, 255]);
      let bars = 0, inside = false;
      for (let x = 0; x < size; x++) {
        const [r, g, b] = colorAt(x), amber = r > 200 && g > 120 && b < 110;
        if (amber && !inside) bars++;
        inside = amber;
      }
      assert.equal(bars, 5);
    }
  }
  assert.equal(next, ico.length);
});
test('iniciar.bat é ASCII sem BOM, preserva caminhos e abre Electron sem npm start', async () => {
  const bytes = await fs.readFile(path.join(project, 'iniciar.bat')), text = bytes.toString('ascii');
  assert.ok(bytes.every(byte => byte < 128));
  assert.match(text, /chcp 65001/); assert.match(text, /cd \/d "%~dp0"/);
  assert.match(text, /if not exist "%~dp0node_modules\\electron\\dist\\electron\.exe"/);
  assert.match(text, /if not exist "%~dp0\.cache\\atalho\.txt"/);
  assert.match(text, /start "" "%~dp0node_modules\\electron\\dist\\electron\.exe" "%~dp0\."/);
  assert.doesNotMatch(text, /npm(?:\.cmd)? start|start \/b/i);
});
test('atalho temporário lê campos de volta e só escolhe pacote quando ASAR é atual', { skip: process.platform !== 'win32' }, async t => {
  await fs.mkdir(workRoot, { recursive: true });
  const dir = await fs.mkdtemp(path.join(workRoot, 'atalho-á-'));
  t.after(async () => { assert.ok(path.resolve(dir).startsWith(path.resolve(workRoot) + path.sep)); await fs.rm(dir, { recursive: true, force: true }); });
  const desktop = path.join(dir, 'Área teste'); await fs.mkdir(desktop);
  for (const folder of ['build', 'node_modules/electron/dist', 'dist/win-unpacked/resources']) await fs.mkdir(path.join(dir, folder), { recursive: true });
  await fs.writeFile(path.join(dir, 'build/icon.ico'), createIcon());
  await fs.writeFile(path.join(dir, 'main.js'), '// fixture');
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ build: { files: ['main.js', 'package.json'] } }));
  await fs.writeFile(path.join(dir, 'node_modules/electron/dist/electron.exe'), 'MZ fixture');
  const invoke = async () => {
    const { stdout } = await runFile(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(project, 'scripts', 'criar-atalho.ps1'), '-ProjectRoot', dir, '-DestinationDirectory', desktop, '-SkipRefresh', '-NoMarker'], { windowsHide: true, encoding: 'utf8', timeout: 20000 });
    const saved = JSON.parse(stdout.trim());
    assert.equal(saved.linkPath, path.join(desktop, 'Laquila Eventos.lnk'));
    assert.equal(saved.workingDirectory, dir);
    assert.equal(saved.iconLocation.replace(/"/g, ''), path.join(dir, 'build/icon.ico') + ',0');
    assert.match(saved.description, /Laquila Eventos/);
    return saved;
  };
  let link = await invoke();
  assert.equal(link.mode, 'source'); assert.equal(link.arguments, '"' + dir + '"');
  assert.equal(link.target, path.join(dir, 'node_modules/electron/dist/electron.exe'));
  const archive = path.join(dir, 'dist/win-unpacked/resources/app.asar'), exe = path.join(dir, 'dist/win-unpacked/BassBoost.exe');
  await fs.writeFile(archive, 'fixture'); await fs.writeFile(exe, 'MZ fixture');
  const future = new Date(Date.now() + 10000); await fs.utimes(archive, future, future);
  link = await invoke(); assert.equal(link.mode, 'win-unpacked'); assert.equal(link.target, exe); assert.equal(link.arguments, '');
  const sourceNewer = new Date(Date.now() + 20000); await fs.utimes(path.join(dir, 'main.js'), sourceNewer, sourceNewer);
  link = await invoke(); assert.equal(link.mode, 'source');
  assert.equal((await fs.readdir(desktop)).filter(file => file.endsWith('.lnk')).length, 1);
  await assert.rejects(fs.access(path.join(dir, '.cache/atalho.txt')), { code: 'ENOENT' });
});
