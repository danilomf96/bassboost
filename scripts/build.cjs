'use strict';
const path = require('node:path');
const fs = require('node:fs');
// Keep download caches next to the source; the resulting executable is self-contained.
process.env.ELECTRON_CACHE ||= path.join(__dirname, '..', '.cache', 'electron');
process.env.ELECTRON_BUILDER_CACHE ||= path.join(__dirname, '..', '.cache', 'builder');
process.env.electron_config_cache ||= process.env.ELECTRON_CACHE;
const electronDist = path.join(__dirname, '..', 'node_modules', 'electron', 'dist');
if (!fs.existsSync(path.join(electronDist, 'electron.exe'))) throw new Error('Electron ausente. Execute npm install antes de gerar o pacote.');
const { build, Platform, Arch } = require('electron-builder');
const directoryOnly = process.argv.includes('--dir');
if (process.argv.slice(2).some(argument => argument !== '--dir')) throw new Error('Opcao de build desconhecida. Use --dir para win-unpacked.');
const { generateIcon } = require('./gerar-icone.cjs');
generateIcon().then(() => build({ targets: Platform.WINDOWS.createTarget(directoryOnly ? ['dir'] : ['portable'], Arch.x64), config: { electronDist } })).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
