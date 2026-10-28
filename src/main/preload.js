'use strict';

const { contextBridge, ipcRenderer } = require('electron');
async function invoke(channel, ...args) {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (!result.ok) throw new Error(result.error || 'Não foi possível concluir a alteração.');
  return result.status;
}
async function invokeData(channel, ...args) {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (!result.ok) throw new Error(result.error || 'Não foi possível concluir a consulta.');
  return result.data;
}
contextBridge.exposeInMainWorld('bassboost', Object.freeze({
  setBass: value => invoke('bassboost:setBass', value),
  setVolume: value => invoke('bassboost:setVolume', value),
  setOutputDevice: name => invoke('bassboost:setOutputDevice', name),
  listMusic: () => invokeData('bassboost:listMusic'),
  addMusic: () => invokeData('bassboost:addMusic'),
  removeMusic: id => invokeData('bassboost:removeMusic', id),
  setTrackLoop: (id, loop) => invokeData('bassboost:setTrackLoop', id, loop),
  setTrackAnalysis: (id, analysis) => invokeData('bassboost:setTrackAnalysis', id, analysis),
  programDisplays: () => invokeData('bassboost:programDisplays'),
  programOpen: display => invokeData('bassboost:programOpen', display),
  programClose: () => invokeData('bassboost:programClose'),
  programFrame: frame => ipcRenderer.send('bassboost:programFrame', frame),
  getStudio: () => invokeData('bassboost:getStudio'),
  chooseStandby: () => invokeData('bassboost:chooseStandby'),
  clearStandby: () => invokeData('bassboost:clearStandby'),
  setProfile: value => invoke('bassboost:setProfile', value),
  setMiniMode: value => invokeData('bassboost:setMiniMode', value),
  setBrowserGuard: value => invoke('bassboost:setBrowserGuard', value),
  setStageExclusive: value => invoke('bassboost:setStageExclusive', value),
  setPlaying: value => invokeData('bassboost:setPlaying', value),
  getAudio: () => invokeData('bassboost:getAudio'),
  getHealth: options => invokeData('bassboost:getHealth', options),
  fade: request => invoke('bassboost:fade', request),
  setBypass: value => invoke('bassboost:setBypass', value),
  setProtecao: value => invoke('bassboost:setProtecao', value),
  setPro: patch => invoke('bassboost:setPro', patch),
  setPitch432: value => invoke('bassboost:setPitch432', value),
  getStatus: options => invoke('bassboost:getStatus', options),
  concederPermissao: () => invoke('bassboost:concederPermissao'),
  onProgram: callback => {
    if (typeof callback !== 'function') throw new Error('Callback do Program inválido.');
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('bassboost:program', listener);
    return () => ipcRenderer.removeListener('bassboost:program', listener);
  },
  onStatus: callback => {
    if (typeof callback !== 'function') throw new Error('Callback de status inválido.');
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('bassboost:status', listener);
    return () => ipcRenderer.removeListener('bassboost:status', listener);
  }
}));
