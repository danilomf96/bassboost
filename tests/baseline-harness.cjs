'use strict';
// Instrumentation belongs only to QA and is excluded from build.files.
const { app, ipcMain } = require('electron');
global.__baselineMetrics = { ipcGetStatusCalls: 0, bridgeGetCalls: 0, controllerStatusEvents: 0 };
const originalHandle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => originalHandle(channel, (event, ...args) => {
  if (channel === 'bassboost:getStatus') global.__baselineMetrics.ipcGetStatusCalls++;
  return listener(event, ...args);
});
// Existing harness replaces APO and volume with fixtures before loading main.js.
require('./electron-harness.cjs');
app.whenReady().then(() => {
  const controller = global.__qaController;
  if (!controller) throw new Error('O harness não criou o controller.');
  const originalGet = controller.bridge.get.bind(controller.bridge);
  controller.bridge.get = (...args) => {
    global.__baselineMetrics.bridgeGetCalls++;
    return originalGet(...args);
  };
  controller.on('status', () => global.__baselineMetrics.controllerStatusEvents++);
});
