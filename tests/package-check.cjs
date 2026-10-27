'use strict';
// Run explicitly after building. It verifies the package without starting the app.
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const asar = require('@electron/asar');
const { NtExecutable, NtExecutableResource, Resource } = require('resedit');
const root = path.join(__dirname, '..');
(async () => {
  const archive = path.join(root, 'dist', 'win-unpacked', 'resources', 'app.asar');
  const files = asar.listPackage(archive).map(file => file.replace(/\\/g, '/')).sort();
  const expected = ['analysis.js', 'app.js', 'audio-math.js', 'bpm.js', 'health.js', 'index.html', 'ir-dsp.js', 'ir-store.js', 'ir-worker.js', 'library.js', 'main.js', 'package.json', 'preload.js', 'pro-state.js', 'styles.css', 'system-audio.js', 'volume-bridge.ps1', 'vst-validator.js'];
  assert.deepEqual(files, expected.map(file => '/' + file));
  for (const file of expected.filter(file => file !== 'package.json'))
    assert.deepEqual(asar.extractFile(archive, file), await fs.readFile(path.join(root, file)), `${file} deve corresponder ao código final`);
  const metadata = JSON.parse(asar.extractFile(archive, 'package.json'));
  assert.equal(metadata.main, 'main.js');
  assert.equal(metadata.version, '1.0.0');
  const executablePath = path.join(root, 'dist', 'win-unpacked', 'BassBoost.exe');
  const exe = await fs.readFile(executablePath);
  assert.equal(exe.subarray(0, 2).toString(), 'MZ');
  assert.ok(exe.length > 50 * 1024 * 1024);
  const sourceMetadata = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const archiveDate = (await fs.stat(archive)).mtimeMs;
  for (const file of expected) assert.ok(archiveDate >= (await fs.stat(path.join(root, file))).mtimeMs, `ASAR anterior a ${file}`);
  assert.deepEqual(sourceMetadata.build.electronLanguages, ['pt-BR', 'en-US']);
  const locales = (await fs.readdir(path.join(root, 'dist/win-unpacked/locales'))).sort();
  assert.deepEqual(locales, ['en-US.pak', 'pt-BR.pak']);
  const icon = await fs.readFile(path.join(root, 'build/icon.ico'));
  assert.deepEqual(await fs.readFile(path.join(root, 'dist/win-unpacked/resources/icon.ico')), icon);
  const resources = NtExecutableResource.from(NtExecutable.from(exe, { ignoreCert: true }));
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
  const expectedImages = Array.from({ length: icon.readUInt16LE(4) }, (_, i) => {
    const at = 6 + i * 16, start = icon.readUInt32LE(at + 12);
    return icon.subarray(start, start + icon.readUInt32LE(at + 8));
  });
  const matched = groups.find(group => {
    const images = group.getIconItemsFromEntries(resources.entries);
    return images.length === 7 && images.every((image, i) => image.isRaw() && Buffer.from(image.bin).equals(expectedImages[i]));
  });
  assert.ok(matched, 'Recursos do executável devem conter exatamente os sete PNGs da marca.');
  const portable = path.join(root, 'dist/BassBoost.exe');
  const portableStat = await fs.stat(portable).catch(() => null);
  const result = { executablePath: path.relative(root, executablePath), files, executableBytes: exe.length, sha256: crypto.createHash('sha256').update(exe).digest('hex'), asarSha256: crypto.createHash('sha256').update(await fs.readFile(archive)).digest('hex'), icon: { verifiedInExecutableResources: true, pngSizes: matched.icons.map(icon => icon.width || 256) }, locales, legacyPortable: portableStat ? { path: 'dist/BassBoost.exe', current: portableStat.mtimeMs >= archiveDate, verified: false } : null };
  await fs.mkdir(path.join(root, 'qa-artifacts'), { recursive: true });
  await fs.writeFile(path.join(root, 'qa-artifacts', 'package-results.json'), JSON.stringify(result, null, 2));
  console.log('PASS: ASAR atual, 14 arquivos de runtime, fontes idênticas, ícone no EXE e somente dois idiomas.', JSON.stringify(result));
})().catch(error => { console.error(error); process.exitCode = 1; });
