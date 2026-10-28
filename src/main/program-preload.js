'use strict';

const { contextBridge, ipcRenderer } = require('electron');
// A janela Program só recebe quadros, avisa que carregou e pede para fechar (Esc).
contextBridge.exposeInMainWorld('program', Object.freeze({
  onFrame: callback => {
    if (typeof callback !== 'function') throw new Error('Callback de quadro inválido.');
    ipcRenderer.on('program:frame', (_event, frame) => callback(frame));
  },
  ready: () => ipcRenderer.send('program:ready'),
  close: () => ipcRenderer.send('program:close')
}));
