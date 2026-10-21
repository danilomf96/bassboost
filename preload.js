'use strict';

const { contextBridge, ipcRenderer } = require('electron');
async function invoke(channel, ...args) {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (!result.ok) throw new Error(result.error || 'Não foi possível concluir a alteração.');
  return result.status;
}
contextBridge.exposeInMainWorld('bassboost', Object.freeze({
  setBass: value => invoke('bassboost:setBass', value),
  setVolume: value => invoke('bassboost:setVolume', value),
  setBypass: value => invoke('bassboost:setBypass', value),
  setProtecao: value => invoke('bassboost:setProtecao', value),
  setPro: patch => invoke('bassboost:setPro', patch),
  setPitch432: value => invoke('bassboost:setPitch432', value),
  getStatus: options => invoke('bassboost:getStatus', options),
  concederPermissao: () => invoke('bassboost:concederPermissao'),
  onStatus: callback => {
    if (typeof callback !== 'function') throw new Error('Callback de status inválido.');
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('bassboost:status', listener);
    return () => ipcRenderer.removeListener('bassboost:status', listener);
  }
}));
