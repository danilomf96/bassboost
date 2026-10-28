'use strict';

const { BrowserWindow, screen } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { atomicWrite } = require('./sistema/system-audio');

const STILL_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp'];
const extensionOf = file => path.extname(file).slice(1).toLowerCase();

// Preferências do Estúdio: por enquanto só a imagem de espera, que a janela Program mostra no botão ESPERA.
class StudioSettings {
  constructor(directory) {
    this.file = path.join(directory, 'studio.json');
    this.standby = '';
    this.version = 0; // muda a cada troca da imagem, para a janela Program recarregá-la
  }
  async load() {
    try {
      const raw = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (typeof raw?.standby === 'string' && path.isAbsolute(raw.standby) && STILL_EXTENSIONS.includes(extensionOf(raw.standby)) && (await fs.stat(raw.standby)).isFile()) {
        this.standby = raw.standby;
        this.version = 1;
      }
    } catch { /* sem arquivo, ou imagem apagada: sem imagem de espera */ }
  }
  async setStandby(file) {
    if (typeof file !== 'string' || !path.isAbsolute(file) || !STILL_EXTENSIONS.includes(extensionOf(file))) throw new Error('Escolha uma imagem PNG, JPG ou WebP.');
    if (!(await fs.stat(file)).isFile()) throw new Error('Imagem não encontrada.');
    this.standby = file;
    this.version++;
    await this.save();
  }
  async clearStandby() { this.standby = ''; this.version++; await this.save(); }
  save() {
    return fs.mkdir(path.dirname(this.file), { recursive: true }).then(() => atomicWrite(this.file, JSON.stringify({ version: 1, standby: this.standby }, null, 2) + '\n'));
  }
  name() { return this.standby ? path.basename(this.standby) : ''; }
}

// A janela Program: só imagem, sem som, em tela cheia numa tela escolhida (ou numa janela comum). O programa principal manda quadros de
// estado (ver shared/studio.js); a janela guarda o último para mostrá-lo assim que abrir.
class ProgramWindow {
  constructor({ preload, page, icon, settings, onChange }) {
    Object.assign(this, { preload, page, icon, settings, onChange });
    this.window = null; this.ready = false; this.last = null;
  }
  displays() {
    const primary = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((display, index) => ({ id: display.id, label: display.label || `Tela ${index + 1}`, width: display.size.width, height: display.size.height, primary: display.id === primary }));
  }
  get isOpen() { return Boolean(this.window && !this.window.isDestroyed()); }
  isSender(contents) { return this.isOpen && this.window.webContents === contents; }
  // displayId: uma das telas de displays(); null abre uma janela comum (para ensaiar com uma tela só).
  open(displayId) {
    if (displayId !== null && !Number.isInteger(displayId)) throw new Error('Tela inválida.');
    if (this.isOpen) this.window.close();
    const display = displayId === null ? null : screen.getAllDisplays().find(item => item.id === displayId);
    if (displayId !== null && !display) throw new Error('A tela escolhida não está mais conectada.');
    const base = {
      title: 'Laquila Program', backgroundColor: '#000000', show: false, autoHideMenuBar: true, icon: this.icon,
      webPreferences: { preload: this.preload, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false, webviewTag: false, backgroundThrottling: false }
    };
    const options = display
      ? { ...base, ...display.bounds, frame: false, fullscreen: true, skipTaskbar: false }
      : { ...base, width: 960, height: 540, minWidth: 320, minHeight: 180 };
    const window = this.window = new BrowserWindow(options);
    this.ready = false;
    window.setMenu(null);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-redirect', event => event.preventDefault());
    window.once('ready-to-show', () => { if (!window.isDestroyed()) { window.show(); this.onChange(true); } });
    window.on('closed', () => { if (this.window === window) { this.window = null; this.ready = false; } this.onChange(false); });
    window.loadFile(this.page);
  }
  close() { if (this.isOpen) this.window.close(); }
  // A página avisa que carregou: recebe o último quadro e a imagem de espera atual.
  markReady(contents) {
    if (!this.isSender(contents)) return;
    this.ready = true;
    if (this.last) this.forward(this.last);
  }
  send(frame) { this.last = frame; if (this.ready) this.forward(frame); }
  resend() { if (this.last) this.send(this.last); }
  forward(frame) {
    if (this.isOpen && !this.window.webContents.isDestroyed()) this.window.webContents.send('program:frame', { ...frame, standby: this.settings.standby ? this.settings.version : 0 });
  }
}

module.exports = { StudioSettings, ProgramWindow, STILL_EXTENSIONS };
