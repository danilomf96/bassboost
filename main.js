'use strict';

const { app, BrowserWindow, ipcMain, session, dialog, Tray, Menu } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { AudioController } = require('./system-audio');

let window;
let tray;
let controller;
let initialization;
let quitting = false;
let closing = false;
const pageURL = pathToFileURL(path.join(__dirname, 'index.html')).href;
const allowedFiles = new Set(['index.html', 'styles.css', 'app.js', 'pro-state.js', 'audio-math.js'].map(file => pathToFileURL(path.join(__dirname, file)).href));

function showWindow() {
  if (closing || !window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);

  app.whenReady().then(() => {
    app.setAppUserModelId('br.com.bassboost.desktop');
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: !allowedFiles.has(details.url.split('#')[0]) });
    });
    controller = new AudioController({ userData: app.getPath('userData') });
    initialization = controller.initialize().catch(error => {
      controller.apoState = 'error';
      controller.apoError = `Não foi possível iniciar: ${error.message}`;
    });

    function handle(channel, action) {
      ipcMain.handle(channel, async (event, ...args) => {
        if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || event.senderFrame.url !== pageURL)
          throw new Error('Origem da solicitação não autorizada.');
        try {
          if (closing) throw new Error('O BassBoost está fechando.');
          await initialization;
          await action(...args);
          return { ok: true, status: controller.getStatus() };
        } catch (error) { return { ok: false, error: error.message, status: controller.getStatus() }; }
      });
    }
    const singleArgument = method => (...args) => {
      if (args.length !== 1) throw new Error('Solicitação inválida.');
      return method(args[0]);
    };
    handle('bassboost:setBass', singleArgument(value => controller.setBass(value)));
    handle('bassboost:setVolume', singleArgument(value => controller.setVolume(value)));
    handle('bassboost:setBypass', singleArgument(value => controller.setBypass(value)));
    handle('bassboost:setProtecao', singleArgument(value => controller.setProtecao(value)));
    handle('bassboost:setPro', singleArgument(value => controller.setPro(value)));
    handle('bassboost:setPitch432', singleArgument(value => controller.setPitch432(value)));
    handle('bassboost:getStatus', async (...args) => {
      if (args.length > 1) throw new Error('Solicitação inválida.');
      const options = args[0];
      if (options !== undefined && (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).some(key => key !== 'recheck') || (Object.hasOwn(options, 'recheck') && typeof options.recheck !== 'boolean')))
        throw new Error('Opções inválidas.');
      if (options?.recheck) { await controller.readFormat(); await controller.recheck(); }
    });
    handle('bassboost:concederPermissao', (...args) => {
      if (args.length) throw new Error('Solicitação inválida.');
      return controller.grantPermission();
    });

    window = new BrowserWindow({
      width: 820, height: 560, minWidth: 680, minHeight: 480,
      title: 'BassBoost', backgroundColor: '#101112', show: false,
      icon: app.isPackaged ? path.join(process.resourcesPath, 'icon.ico') : path.join(__dirname, 'build', 'icon.ico'),
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'), contextIsolation: true,
        nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false,
        webviewTag: false
      }
    });
    window.setMenu(null);
    tray = new Tray(app.isPackaged ? path.join(process.resourcesPath, 'icon.ico') : path.join(__dirname, 'build', 'icon.ico'));
    tray.setToolTip('BassBoost — clique para abrir');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Abrir BassBoost', click: showWindow },
      { type: 'separator' },
      { label: 'Sair', click: () => app.quit() }
    ]));
    tray.on('click', showWindow);
    tray.on('double-click', showWindow);
    window.on('minimize', event => {
      if (closing || !tray || tray.isDestroyed()) return;
      event.preventDefault();
      window.hide();
    });
    // One-way push; preload strips the Electron event and returns an unsubscribe function.
    controller.on('status', status => {
      if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('bassboost:status', status);
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-redirect', event => event.preventDefault());
    window.webContents.on('will-attach-webview', event => event.preventDefault());
    window.once('ready-to-show', () => window.show());
    window.loadFile(path.join(__dirname, 'index.html'));
  }).catch(error => {
    dialog.showErrorBox('BassBoost', `Não foi possível abrir o programa.\n${error.message}`);
    app.quit();
  });

  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { tray?.destroy(); tray = null; });
  app.on('before-quit', event => {
    if (quitting || !controller) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    (async () => {
      try {
        await initialization;
        const result = await controller.close();
        if (result.settingsError || (result.apoError && controller.apoState !== 'missing'))
          dialog.showErrorBox('BassBoost — alterações pendentes', [result.apoError, result.settingsError].filter(Boolean).join('\n') + '\nO Equalizer APO mantém a última configuração gravada com sucesso.');
      } catch (error) { dialog.showErrorBox('BassBoost', `Falha ao concluir a gravação: ${error.message}`); }
      finally { quitting = true; app.quit(); }
    })();
  });
}
