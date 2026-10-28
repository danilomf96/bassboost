'use strict';

const { app, BrowserWindow, ipcMain, session, dialog, Tray, Menu, protocol, powerSaveBlocker, powerMonitor } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { AudioController } = require('./sistema/system-audio');
const health = require('./health');
const { MusicLibrary, EXTENSIONS, AUDIO_EXTENSIONS, VIDEO_EXTENSIONS, serveTrack } = require('./library');
const { StudioSettings, ProgramWindow, STILL_EXTENSIONS } = require('./program');
const { cleanFrame } = require('../shared/studio');

let window;
let tray;
let controller;
let library;
let studio;
let program;
let initialization;
let quitting = false;
let closing = false;
let playing = false; // reported by the page: the stage player is playing, so closing asks first
let closeConfirmed = false;
let askingClose = null;
let awake = null; // powerSaveBlocker id while the window is on screen
// Windows paths are case-insensitive: Chromium reports the drive letter in upper case even when the app was started from "c:\...".
const sameURL = (a, b) => a.toLowerCase() === b.toLowerCase();
const root = path.join(__dirname, '..', '..');
const pageURL = pathToFileURL(path.join(__dirname, '..', 'renderer', 'index.html')).href;
const programPage = path.join(__dirname, '..', 'renderer', 'program.html');
const programURL = pathToFileURL(programPage).href;
const allowedFiles = ['renderer/index.html', 'renderer/styles.css', 'renderer/js/core.js', 'renderer/js/loop-engine.js', 'renderer/js/health.js', 'renderer/js/profile.js', 'renderer/js/mixer.js', 'renderer/js/player.js', 'renderer/js/playlist.js', 'renderer/js/spectrum.js', 'renderer/js/outputs.js', 'renderer/js/loop-editor.js', 'renderer/js/mixer-panel.js', 'renderer/js/studio.js', 'renderer/js/app.js', 'renderer/program.html', 'renderer/program.css', 'renderer/js/program.js', 'shared/studio.js', 'shared/sync.js', 'shared/pro-state.js', 'shared/audio-math.js', 'shared/bpm.js', 'shared/analysis.js', 'shared/mix-math.js'].map(file => pathToFileURL(path.join(__dirname, '..', file)).href);

// Music and video play from laquila-media://track/<id>; the Program window's standby image comes from laquila-media://still/standby.
// Only files the user added to the playlist (or chose as the standby image) can be served.
const MEDIA_SCHEME = 'laquila-media://';
protocol.registerSchemesAsPrivileged([{ scheme: 'laquila-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }]);

function showWindow() {
  if (closing || !window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}
// Modo mini: a janela encolhe para o player e os fades e fica sempre no topo, para o operador ver a música com outro programa aberto.
const WINDOW_SIZE = { width: 820, height: 560, minWidth: 680, minHeight: 480 };
const MINI_SIZE = { width: 560, height: 210, minWidth: 460, minHeight: 200 };
let mini = false;
let beforeMini = null;
function setMini(on) {
  if (typeof on !== 'boolean') throw new Error('Solicitação inválida.');
  if (on === mini || !window || window.isDestroyed()) return mini;
  if (on) {
    beforeMini = { bounds: window.getNormalBounds(), maximized: window.isMaximized() };
    if (beforeMini.maximized) window.unmaximize();
    window.setMinimumSize(MINI_SIZE.minWidth, MINI_SIZE.minHeight);
    window.setSize(MINI_SIZE.width, MINI_SIZE.height);
    window.setAlwaysOnTop(true);
  } else {
    window.setAlwaysOnTop(false);
    window.setMinimumSize(WINDOW_SIZE.minWidth, WINDOW_SIZE.minHeight);
    if (beforeMini) window.setBounds(beforeMini.bounds);
    else window.setSize(WINDOW_SIZE.width, WINDOW_SIZE.height);
    if (beforeMini?.maximized) window.maximize();
    beforeMini = null;
  }
  mini = on;
  return mini;
}
// Closing stops the music on the stage: while the player plays, X and Sair ask first. One question at a time.
function confirmClose() {
  if (!playing || closeConfirmed) return Promise.resolve(true);
  if (askingClose) return askingClose.then(() => false);
  showWindow();
  askingClose = dialog.showMessageBox(window, {
    type: 'warning', title: 'Laquila Eventos', message: 'A música está tocando no palco.',
    detail: 'Fechar o Laquila Eventos para o som agora. Deseja fechar mesmo assim?',
    buttons: ['Continuar tocando', 'Fechar e parar a música'], defaultId: 0, cancelId: 0, noLink: true
  }).then(({ response }) => (closeConfirmed = response === 1)).finally(() => { askingClose = null; });
  return askingClose;
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);

  app.whenReady().then(() => {
    app.setAppUserModelId('br.com.bassboost.desktop');
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    // 'media' is granted only to the permission *check* so enumerateDevices shows output names; requests (getUserMedia) stay denied.
    session.defaultSession.setPermissionCheckHandler((_contents, permission) => permission === 'media');
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: !details.url.startsWith(MEDIA_SCHEME) && !allowedFiles.some(file => sameURL(file, details.url.split('#')[0])) });
    });
    library = new MusicLibrary(app.getPath('userData'));
    studio = new StudioSettings(app.getPath('userData'));
    protocol.handle('laquila-media', request => {
      const url = new URL(request.url);
      const file = url.hostname === 'track' ? library.resolve(decodeURIComponent(url.pathname.slice(1)))
        : url.hostname === 'still' && url.pathname === '/standby' ? studio.standby || null : null;
      // CORS headers let the page analyse the audio (spectrum); without them Chromium hides the samples.
      const withCors = response => { response.headers.set('Access-Control-Allow-Origin', '*'); response.headers.set('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges'); return response; };
      if (!file) return withCors(new Response('Não encontrado', { status: 404 }));
      return serveTrack(file, request.headers.get('range')).catch(error => { console.error('laquila-media:', error.message); return new Response('Erro ao ler o arquivo', { status: 500 }); }).then(withCors);
    });
    controller = new AudioController({ userData: app.getPath('userData') });
    initialization = Promise.all([library.load(), studio.load(), controller.initialize()]).catch(error => {
      controller.apoState = 'error';
      controller.apoError = `Não foi possível iniciar: ${error.message}`;
    });
    // Optional start-up switch (e.g. in a shortcut): begin the event with the browsers already muted.
    if (process.argv.includes('--silenciar-navegadores')) initialization.then(() => controller.setBrowserGuard(true)).catch(error => console.error('Silenciar navegadores:', error.message));

    const authorize = event => {
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !sameURL(event.senderFrame.url, pageURL))
        throw new Error('Origem da solicitação não autorizada.');
    };
    // Same origin rules, but the reply carries data instead of the controller status.
    function handleData(channel, action) {
      ipcMain.handle(channel, async (event, ...args) => {
        authorize(event);
        try {
          if (closing) throw new Error('O aplicativo está fechando.');
          await initialization;
          return { ok: true, data: await action(...args) };
        } catch (error) { return { ok: false, error: error.message }; }
      });
    }
    function handle(channel, action) {
      ipcMain.handle(channel, async (event, ...args) => {
        authorize(event);
        try {
          if (closing) throw new Error('O Laquila Eventos está fechando.');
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
    handle('bassboost:setOutputDevice', singleArgument(name => controller.setOutputDevice(name)));
    handle('bassboost:fade', singleArgument(value => controller.startFade(value)));
    handleData('bassboost:listMusic', async (...args) => {
      if (args.length) throw new Error('Solicitação inválida.');
      return { tracks: await library.list(), error: library.loadError || '' };
    });
    handleData('bassboost:addMusic', async (...args) => {
      if (args.length) throw new Error('Solicitação inválida.');
      const choice = await dialog.showOpenDialog(window, { title: 'Adicionar músicas e vídeos', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Músicas e vídeos', extensions: EXTENSIONS }, { name: 'Músicas', extensions: AUDIO_EXTENSIONS }, { name: 'Vídeos', extensions: VIDEO_EXTENSIONS }] });
      if (choice.canceled) return { added: 0, skipped: 0, tracks: await library.list() };
      const result = await library.add(choice.filePaths);
      return { ...result, tracks: await library.list() };
    });
    handleData('bassboost:removeMusic', async (...args) => {
      if (args.length !== 1 || typeof args[0] !== 'string' || args[0].length > 64) throw new Error('Solicitação inválida.');
      await library.remove(args[0]);
      return { tracks: await library.list() };
    });
    handleData('bassboost:setTrackLoop', async (...args) => {
      if (args.length !== 2 || typeof args[0] !== 'string' || args[0].length > 64) throw new Error('Solicitação inválida.');
      await library.setLoop(args[0], args[1]);
      return { tracks: await library.list() };
    });
    handleData('bassboost:setTrackAnalysis', async (...args) => {
      if (args.length !== 2 || typeof args[0] !== 'string' || args[0].length > 64 || JSON.stringify(args[1] ?? null).length > 4096) throw new Error('Solicitação inválida.');
      await library.setAnalysis(args[0], args[1]);
      return { tracks: await library.list() };
    });
    // Estúdio Lite: a janela Program (só imagem) segue os quadros que a página principal manda.
    const iconFile = app.isPackaged ? path.join(process.resourcesPath, 'icon.ico') : path.join(root, 'build', 'icon.ico');
    program = new ProgramWindow({
      preload: path.join(__dirname, 'program-preload.js'), page: programPage, icon: iconFile, settings: studio,
      onChange: open => { if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('bassboost:program', { open }); }
    });
    handleData('bassboost:programDisplays', (...args) => {
      if (args.length) throw new Error('Solicitação inválida.');
      return program.displays();
    });
    handleData('bassboost:programOpen', singleArgument(display => { program.open(display); return { open: true }; }));
    handleData('bassboost:programClose', (...args) => {
      if (args.length) throw new Error('Solicitação inválida.');
      program.close();
      return { open: false };
    });
    handleData('bassboost:getStudio', (...args) => {
      if (args.length) throw new Error('Solicitação inválida.');
      return { standby: studio.name(), open: program.isOpen };
    });
    handleData('bassboost:chooseStandby', async (...args) => {
      if (args.length) throw new Error('Solicitação inválida.');
      const choice = await dialog.showOpenDialog(window, { title: 'Imagem de espera do Program', properties: ['openFile'], filters: [{ name: 'Imagens', extensions: STILL_EXTENSIONS }] });
      if (!choice.canceled) { await studio.setStandby(choice.filePaths[0]); program.resend(); }
      return { standby: studio.name() };
    });
    handleData('bassboost:clearStandby', async (...args) => {
      if (args.length) throw new Error('Solicitação inválida.');
      await studio.clearStandby();
      program.resend();
      return { standby: '' };
    });
    // One-way, many times a second: no reply. Only the main page may send; anything malformed is dropped.
    ipcMain.on('bassboost:programFrame', (event, raw) => {
      try {
        authorize(event);
        const frame = cleanFrame(raw);
        if (frame) program.send(frame);
      } catch { /* quadro recusado */ }
    });
    const fromProgram = event => program.isSender(event.sender) && event.senderFrame === event.sender.mainFrame && sameURL(event.senderFrame.url, programURL);
    ipcMain.on('program:ready', event => { if (fromProgram(event)) program.markReady(event.sender); });
    ipcMain.on('program:close', event => { if (fromProgram(event)) program.close(); });
    handle('bassboost:setProfile', singleArgument(value => controller.setProfile(value)));
    handleData('bassboost:setMiniMode', singleArgument(value => ({ mini: setMini(value) })));
    handle('bassboost:setBrowserGuard', singleArgument(value => controller.setBrowserGuard(value)));
    handle('bassboost:setStageExclusive', singleArgument(value => controller.setStageExclusive(value)));
    handleData('bassboost:setPlaying', singleArgument(value => {
      if (typeof value !== 'boolean') throw new Error('Solicitação inválida.');
      playing = value;
    }));
    handleData('bassboost:getAudio', (...args) => {
      if (args.length) throw new Error('Solicitação inválida.');
      return controller.getAudioReport();
    });
    // Cheap memory figures on every call; the PowerShell details (top processes, sounds, startup) only on request.
    handleData('bassboost:getHealth', async (...args) => {
      const options = args[0];
      if (args.length > 1 || (options !== undefined && (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).some(key => key !== 'details' && key !== 'force') || Object.values(options).some(value => typeof value !== 'boolean'))))
        throw new Error('Opções inválidas.');
      const result = { memory: health.memory() };
      if (options?.details) result.details = await health.details({ force: Boolean(options.force) });
      return result;
    });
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
      ...WINDOW_SIZE,
      title: 'Laquila Eventos', backgroundColor: '#101112', show: false,
      // The page draws its own two-colour title; Windows keeps the native minimise/maximise/close buttons.
      titleBarStyle: 'hidden', titleBarOverlay: { color: '#101112', symbolColor: '#c8cbc2', height: 32 },
      icon: app.isPackaged ? path.join(process.resourcesPath, 'icon.ico') : path.join(root, 'build', 'icon.ico'),
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'), contextIsolation: true,
        nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false,
        webviewTag: false,
        // The smooth crossfades and the early auto-advance run on timers: they must keep pace with the window in the tray.
        backgroundThrottling: false
      }
    });
    window.setMenu(null);
    window.on('closed', () => program?.close());
    tray = new Tray(app.isPackaged ? path.join(process.resourcesPath, 'icon.ico') : path.join(root, 'build', 'icon.ico'));
    tray.setToolTip('Laquila Eventos — clique para abrir');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Abrir Laquila Eventos', click: showWindow },
      { type: 'separator' },
      { label: 'Sair', click: () => confirmClose().then(ok => { if (ok) app.quit(); }) }
    ]));
    tray.on('click', showWindow);
    tray.on('double-click', showWindow);
    window.on('minimize', event => {
      if (closing || !tray || tray.isDestroyed()) return;
      event.preventDefault();
      window.hide();
    });
    // Quitting from inside (before-quit sets closing) or a Windows shutdown never waits for the question.
    window.on('close', event => {
      if (closing || quitting || closeConfirmed || !playing) return;
      event.preventDefault();
      confirmClose().then(ok => { if (ok && !window.isDestroyed()) window.close(); });
    });
    window.on('session-end', () => { closeConfirmed = true; });
    // While the window is on screen the display may not sleep nor lock: a locked screen asks for the password at the worst moment.
    const reportPower = () => controller.setPower({ awake: awake !== null, onBattery: powerMonitor.isOnBatteryPower() });
    const keepAwake = on => {
      if (on && awake === null) awake = powerSaveBlocker.start('prevent-display-sleep');
      else if (!on && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
      reportPower();
    };
    window.on('show', () => keepAwake(true));
    window.on('hide', () => keepAwake(false));
    powerMonitor.on('on-battery', reportPower);
    powerMonitor.on('on-ac', reportPower);
    // One-way push; preload strips the Electron event and returns an unsubscribe function.
    controller.on('status', status => {
      if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('bassboost:status', status);
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-redirect', event => event.preventDefault());
    window.webContents.on('will-attach-webview', event => event.preventDefault());
    window.once('ready-to-show', () => window.show());
    window.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  }).catch(error => {
    dialog.showErrorBox('Laquila Eventos', `Não foi possível abrir o programa.\n${error.message}`);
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
          dialog.showErrorBox('Laquila Eventos — alterações pendentes', [result.apoError, result.settingsError].filter(Boolean).join('\n') + '\nO Equalizer APO mantém a última configuração gravada com sucesso.');
      } catch (error) { dialog.showErrorBox('Laquila Eventos', `Falha ao concluir a gravação: ${error.message}`); }
      finally { quitting = true; app.quit(); }
    })();
  });
}
