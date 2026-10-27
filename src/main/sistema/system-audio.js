'use strict';

const fs = require('node:fs/promises');
const { constants, readFileSync } = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const readline = require('node:readline');
const zlib = require('node:zlib');
const math = require('../../shared/audio-math');
const proState = require('../../shared/pro-state');
const { IRStore } = require('./ir-store');
const { inspectPlugins } = require('./vst-validator');
const runFile = promisify(execFile);
const DEFAULTS = Object.freeze({ bass: 6, boostDb: 0, bypass: false, protecao: true });
// Perfis: 'player' não usa o Equalizer APO (nem lê, nem grava filtros), 'eventos' usa o APO se existir e 'pro' é a edição completa.
const PROFILES = Object.freeze(['player', 'eventos', 'pro']);
const windowsDirectory = process.env.SystemRoot || 'C:\\Windows';
const powershell = path.join(windowsDirectory, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const isPermissionError = error => ['EACCES', 'EPERM'].includes(error.code);
// This app's own audio sessions (BassBoost.exe packaged, electron.exe in development) are never muted by "palco exclusivo".
const ownProcess = path.basename(process.execPath, '.exe');
// The bridge outgrew the 32 KB command line, so only this loader goes there: it reads the gzip-compressed script from the
// first stdin line, and the same stdin then carries the JSON commands. EncodedCommand keeps Unicode intact.
const BRIDGE_LOADER = '$m=New-Object IO.MemoryStream(,[Convert]::FromBase64String([Console]::In.ReadLine()));$g=New-Object IO.Compression.GZipStream($m,[IO.Compression.CompressionMode]::Decompress);Invoke-Expression ((New-Object IO.StreamReader($g,[Text.Encoding]::UTF8)).ReadToEnd())';

function validateNumber(value, min, max, step, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || Math.abs(value / step - Math.round(value / step)) > 1e-7)
    throw new Error(`${label} inválido.`);
  return value;
}
function validateBoolean(value) {
  if (typeof value !== 'boolean') throw new Error('Valor deve ser verdadeiro ou falso.');
  return value;
}
function cleanSettings(raw) {
  const settings = { ...DEFAULTS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return settings;
  try { settings.bass = validateNumber(raw.bass, 0, 18, 0.5, 'Grave'); } catch {}
  try { settings.boostDb = validateNumber(raw.boostDb, 0, 10, 0.1, 'Boost'); } catch {}
  for (const key of ['bypass', 'protecao']) if (typeof raw[key] === 'boolean') settings[key] = raw[key];
  return settings;
}
// Friendly name of the stage output the volume controls; '' follows the Windows default.
function validateOutputDevice(value) {
  if (typeof value !== 'string' || value.length > 200) throw new Error('Saída de áudio inválida.');
  return value;
}
function cleanAudio(raw) {
  const sessions = (Array.isArray(raw.sessions) ? raw.sessions : []).slice(0, 64).map(item => ({
    name: String(item?.name || 'Aplicativo').slice(0, 80),
    pid: Number.isInteger(item?.pid) ? item.pid : 0,
    active: item?.state === 1,
    peak: Number.isFinite(item?.peak) ? Math.max(0, Math.min(1, item.peak)) : 0,
    muted: item?.muted === true,
    system: item?.system === true,
    browser: item?.browser === true
  }));
  return { deviceName: String(raw.deviceName || '').slice(0, 120), muted: Number.isInteger(raw.muted) ? raw.muted : 0, sessions };
}
async function atomicWrite(file, data) {
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    const handle = await fs.open(temporary, 'wx');
    try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
    // Both files are on the same volume. Never unlink the destination before replacement.
    for (let attempt = 0; ; attempt++) {
      try { await fs.rename(temporary, file); break; }
      catch (error) {
        // Windows readers (including APO/antivirus) can briefly hold the destination.
        // Retry the atomic rename; never delete the previous complete configuration.
        if (attempt >= 20 || !['EACCES', 'EPERM', 'EBUSY'].includes(error.code)) throw error;
        await new Promise(resolve => setTimeout(resolve, Math.min(200, 20 * (attempt + 1))));
      }
    }
  } finally {
    await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') console.error('Falha ao remover temporário:', error.code); });
  }
}

class WindowsVolumeBridge {
  constructor() {
    this.child = null;
    this.startPromise = null;
    this.pending = new Map();
    this.sequence = 0;
    this.closed = false;
    this.device = ''; // Sent with every command; the controller keeps it on the stage output.
  }
  start() {
    if (this.startPromise) return this.startPromise;
    this.startPromise = new Promise((resolve, reject) => {
      if (process.platform !== 'win32') { reject(new Error('O controle de volume exige Windows.')); return; }
      // Node can read app.asar; PowerShell cannot. The script goes gzip-compressed as the first stdin line (see BRIDGE_LOADER).
      const packed = zlib.gzipSync(readFileSync(path.join(__dirname, 'volume-bridge.ps1'))).toString('base64');
      this.child = spawn(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(BRIDGE_LOADER, 'utf16le').toString('base64')], {
        windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
      });
      this.startTimer = setTimeout(() => this.fail(new Error('O controle de volume demorou para iniciar.')), 20000);
      this.rejectStart = reject;
      this.child.stdin.on('error', error => this.fail(error));
      this.child.stdin.write(packed + '\n');
      this.child.on('error', error => this.fail(error));
      this.child.once('exit', () => this.fail(new Error('A comunicação com o áudio do Windows foi encerrada.')));
      this.child.stderr.on('data', () => {}); // JSONL is the only protocol; stderr must not block the pipe.
      this.reader = readline.createInterface({ input: this.child.stdout, crlfDelay: Infinity });
      this.reader.on('line', line => {
        let reply;
        try { reply = JSON.parse(line); } catch { return; }
        if (Object.hasOwn(reply, 'ready')) {
          clearTimeout(this.startTimer);
          if (reply.ready) { this.rejectStart = null; resolve(); }
          else this.fail(new Error(reply.error || 'Não foi possível iniciar o áudio.'));
          return;
        }
        const request = this.pending.get(reply.id);
        if (!request) return;
        clearTimeout(request.timer);
        this.pending.delete(reply.id);
        if (reply.ok && request.command === 'format' && Number.isInteger(reply.channels) && reply.channels >= 1 && reply.channels <= 32 && Number.isInteger(reply.sampleRate) && reply.sampleRate >= 8000 && reply.sampleRate <= 384000 && Number.isInteger(reply.channelMask) && reply.channelMask >= 0)
          request.resolve({ channels: reply.channels, sampleRate: reply.sampleRate, channelMask: reply.channelMask, deviceId: String(reply.deviceId) });
        else if (reply.ok && (request.command === 'audio' || request.command === 'muteBrowsers') && reply.audio)
          request.resolve(cleanAudio(reply.audio));
        else if (reply.ok && request.command === 'exclusive')
          request.resolve({ changed: [].concat(reply.changed || []).filter(id => typeof id === 'string').slice(0, 256), restored: Number.isInteger(reply.restored) ? reply.restored : 0 });
        else if (reply.ok && request.command !== 'format' && Number.isFinite(reply.volume) && reply.volume >= 0 && reply.volume <= 100.001)
          request.resolve({ volume: Math.max(0, Math.min(100, reply.volume)), muted: Boolean(reply.muted), deviceId: String(reply.deviceId), deviceName: String(reply.deviceName || '').slice(0, 120), fallback: reply.fallback === true, jack: reply.jack === 1 ? true : reply.jack === 0 ? false : null });
        else request.reject(new Error(reply.error || 'O dispositivo de áudio não respondeu.'));
      });
    });
    return this.startPromise;
  }
  fail(error) {
    clearTimeout(this.startTimer);
    if (this.rejectStart) { this.rejectStart(error); this.rejectStart = null; }
    for (const request of this.pending.values()) { clearTimeout(request.timer); request.reject(error); }
    this.pending.clear();
    if (this.child && !this.closed) this.child.kill();
    this.closed = true;
  }
  async request(command, value) {
    await this.start();
    if (this.closed) throw new Error('Controle de volume desconectado. Reabra o Laquila Eventos.');
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const timer = setTimeout(() => this.fail(new Error('O dispositivo de áudio não respondeu a tempo.')), 8000);
      this.pending.set(id, { resolve, reject, timer, command });
      this.child.stdin.write(JSON.stringify({ id, command, value, device: this.device }) + '\n', error => { if (error) this.fail(error); });
    });
  }
  get() { return this.request('get'); }
  audio() { return this.request('audio'); }
  muteBrowsers(mute) { return this.request('muteBrowsers', validateBoolean(mute)); }
  exclusive(mute, ids = []) { return this.request('exclusive', { mute: validateBoolean(mute), keep: ownProcess, ids }); }
  format() { return this.request('format'); }
  set(value) { validateNumber(value, 0, 100, 1, 'Volume'); return this.request('set', value); }
  async close() {
    if (!this.child || this.closed) return;
    this.closed = true;
    await new Promise(resolve => {
      const timer = setTimeout(() => { this.child.kill(); resolve(); }, 1500);
      this.child.once('exit', () => { clearTimeout(timer); resolve(); });
      this.child.stdin.end(JSON.stringify({ command: 'quit' }) + '\n');
    });
    this.reader?.close();
  }
}

function configText(buffer) {
  let encoding = 'utf8';
  let offset = 0;
  if (buffer[0] === 0xff && buffer[1] === 0xfe) { encoding = 'utf16le'; offset = 2; }
  else if (buffer[0] === 0xfe && buffer[1] === 0xff) { encoding = 'utf16be'; offset = 2; }
  else if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) offset = 3;
  let payload = buffer.subarray(offset);
  if (encoding.startsWith('utf16') && payload.length % 2) throw new Error('config.txt contém UTF-16 incompleto.');
  if (encoding === 'utf16be') payload = Buffer.from(payload).swap16();
  const text = payload.toString(encoding === 'utf16be' ? 'utf16le' : encoding);
  const encode = value => {
    const result = Buffer.from(value, encoding === 'utf16be' ? 'utf16le' : encoding);
    return encoding === 'utf16be' ? result.swap16() : result;
  };
  return { text, encode, bom: buffer.subarray(0, offset) };
}
const INCLUDE_LINE = /^\s*Include\s*:\s*(?:"(?:\.\\|\.\/)?bassboost\.txt"|(?:\.\\|\.\/)?bassboost\.txt)\s*(?:#.*)?$/im;
// Lines shipped by the Equalizer APO installer: -6 dB preamp, the example.txt sub boost and a flat GraphicEQ.
// Left active they make everything 6 dB quieter and add bass that BYPASS cannot remove.
const STOCK_DEMO_LINES = [
  /^Preamp\s*:\s*-6(?:\.0+)?\s*dB$/i,
  /^Include\s*:\s*example\.txt$/i,
  /^GraphicEQ\s*:\s*(?:\d+(?:\.\d+)?\s+-?0(?:\.0+)?\s*(?:;\s*|$))+$/i
];
const DISABLED_MARK = '# [BassBoost] ';
function disableStockDemo(buffer) {
  const { text, encode, bom } = configText(buffer);
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const isStock = line => STOCK_DEMO_LINES.some(pattern => pattern.test(line.trim()));
  let stock = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || INCLUDE_LINE.test(trimmed)) continue;
    if (!isStock(line)) return { state: 'custom' }; // The user's own filters: never touch them.
    stock++;
  }
  if (!stock) return { state: 'clean' };
  const updated = lines.map(line => isStock(line) ? DISABLED_MARK + line : line).join(newline);
  return { state: 'disabled', data: Buffer.concat([bom, encode(updated)]) };
}
function includeSuffix(buffer) {
  const { text, encode } = configText(buffer);
  if (INCLUDE_LINE.test(text)) return null;
  const newline = text.includes('\r\n') ? '\r\n' : text.includes('\n') ? '\n' : '\r\n';
  return encode((text.length && !/[\r\n]$/.test(text) ? newline : '') + 'Include: bassboost.txt' + newline);
}

class ApoConfig {
  constructor() { this.configDir = null; this.otherFilters = false; }
  async detect() {
    const candidates = [];
    if (process.platform === 'win32') {
      for (const view of ['64', '32']) {
        try {
          const { stdout } = await runFile(path.join(windowsDirectory, 'System32', 'reg.exe'), ['query', 'HKLM\\SOFTWARE\\EqualizerAPO', '/v', 'InstallPath', `/reg:${view}`], { windowsHide: true, timeout: 5000, encoding: 'utf8' });
          const match = stdout.match(/InstallPath\s+REG_(?:EXPAND_)?SZ\s+([^\r\n]+)/i);
          if (match) candidates.push(match[1].trim().replace(/%([^%]+)%/g, (full, key) => process.env[key] || full));
        } catch { /* Missing keys are normal; also check the other registry view and fallback. */ }
      }
    }
    candidates.push(path.join(process.env.ProgramW6432 || process.env.ProgramFiles || 'C:\\Program Files', 'EqualizerAPO'));
    this.configDir = null;
    for (const install of [...new Set(candidates)]) {
      if (!path.isAbsolute(install)) continue;
      const directory = path.join(install, 'config');
      try {
        if ((await fs.stat(directory)).isDirectory()) { this.configDir = await fs.realpath(directory); return this.configDir; }
      } catch (error) {
        if (isPermissionError(error)) { this.configDir = directory; throw error; }
      }
    }
    return null;
  }
  async ensureInclude(options = {}) {
    if (options.readOnly || options.preserveExisting) return this.inspectInclude();
    const added = await this.appendInclude();
    await this.disableStockDemo();
    return added;
  }
  async inspectInclude() {
    const original = await fs.readFile(path.join(this.configDir, 'config.txt'));
    if (includeSuffix(original)) throw new Error('Include: bassboost.txt ausente. Adicione essa linha manualmente ao config.txt; o Laquila Eventos não altera mais esse arquivo.');
    this.otherFilters = disableStockDemo(original).state !== 'clean';
    return false;
  }
  setOutputFormat(format) { this.outputFormat = format; }
  async inspectPitch() {
    this.pitchStatus = await inspectPlugins(path.dirname(this.configDir));
    return this.pitchStatus;
  }
  async disableStockDemo() {
    const file = path.join(this.configDir, 'config.txt');
    const original = await fs.readFile(file);
    const result = disableStockDemo(original);
    this.otherFilters = result.state === 'custom';
    if (result.state !== 'disabled') return false;
    try { await fs.copyFile(file, file + '.bak', constants.COPYFILE_EXCL); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    if (!(await fs.readFile(file)).equals(original)) throw new Error('config.txt mudou durante a configuração. Verifique novamente.');
    await atomicWrite(file, result.data);
    return true;
  }
  async appendInclude() {
    if (!this.configDir) throw new Error('Equalizer APO não encontrado.');
    const file = path.join(this.configDir, 'config.txt');
    // a+ creates a missing config and appends only; original bytes are never re-encoded.
    const handle = await fs.open(file, 'a+');
    try {
      const original = await handle.readFile();
      const suffix = includeSuffix(original);
      if (!suffix) return false;
      try { await fs.copyFile(file, file + '.bak', constants.COPYFILE_EXCL); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      const current = await fs.readFile(file);
      if (!current.equals(original)) throw new Error('config.txt mudou durante a configuração. Verifique novamente.');
      await handle.write(suffix);
      await handle.sync();
      return true;
    } finally { await handle.close(); }
  }
  async write(settings, pro) {
    if (!this.configDir) throw new Error('Equalizer APO não encontrado.');
    const cleaned = proState.cleanPro(pro);
    const format = this.outputFormat || { sampleRate: 48000, channels: 0, channelMask: 0 };
    let room = { ir: null, ambienteGanhoDb: 0 };
    if (!settings.bypass && cleaned.ambiente.preset !== 'none' && cleaned.ambiente.intensity > 0) {
      if (!this.irStore || this.irStore.configDir !== this.configDir) {
        await this.irStore?.close();
        this.irStore = new IRStore(this.configDir, atomicWrite);
      }
      room = await this.irStore.prepare(cleaned.ambiente, format);
    }
    const context = { ...format, ...room, pitchReady: false };
    await atomicWrite(path.join(this.configDir, 'bassboost.txt'), math.formatConfig(settings, cleaned, context));
    this.audioContext = context;
    // The new IR is committed before old, unreferenced files are removed.
    try { await this.irStore?.cleanup(); this.cleanupError = ''; }
    catch (error) { this.cleanupError = `IR antiga não removida: ${error.message}`; }
  }
  async close() { await this.irStore?.close(); }
  async grantPermission() {
    if (!this.configDir || path.basename(this.configDir).toLowerCase() !== 'config') throw new Error('Pasta de configuração inválida.');
    // Only the unprivileged caller determines the SID; the elevated identity can be another admin.
    const identityScript = '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value';
    const { stdout } = await runFile(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(identityScript, 'utf16le').toString('base64')], { windowsHide: true, timeout: 10000 });
    const sid = stdout.trim();
    if (!/^S-1-\d+(?:-\d+)+$/.test(sid)) throw new Error('Não foi possível identificar o usuário atual.');
    const payload = Buffer.from(JSON.stringify({ directory: this.configDir, sid }), 'utf8').toString('base64');
    const elevated = `$ErrorActionPreference = 'Stop'\ntry {\n$p = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${payload}')) | ConvertFrom-Json\nif (-not (Test-Path -LiteralPath $p.directory -PathType Container)) { exit 2 }\n$grant = '*' + $p.sid + ':(OI)(CI)M'\n& (Join-Path $env:SystemRoot 'System32\\icacls.exe') $p.directory /grant $grant /T /C | Out-Null\nexit $LASTEXITCODE\n} catch { exit 1 }`;
    const encoded = Buffer.from(elevated, 'utf16le').toString('base64');
    const launcher = `$ErrorActionPreference = 'Stop'\ntry {\n$p = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList @('-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand','${encoded}') -Verb RunAs -WindowStyle Hidden -Wait -PassThru\n$code = $p.ExitCode\n$p.Dispose()\nexit $code\n} catch {\nif ($_.Exception.NativeErrorCode -eq 1223 -or $_.Exception.InnerException.NativeErrorCode -eq 1223) { exit 1223 }\nexit 1\n}`;
    try {
      await runFile(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(launcher, 'utf16le').toString('base64')], { windowsHide: true, timeout: 180000 });
    } catch (error) {
      throw new Error(Number(error.code) === 1223 ? 'A permissão foi cancelada. Nenhuma confirmação de acesso foi recebida.' : 'A permissão não foi concedida. Verifique a autorização de administrador e tente novamente.');
    }
  }
}

class AudioController extends EventEmitter {
  constructor({ userData, bridge = new WindowsVolumeBridge(), apo = new ApoConfig() }) {
    super();
    this.settingsFile = path.join(userData, 'settings.json');
    this.proFile = path.join(userData, 'pro.json');
    this.outputFile = path.join(userData, 'output.json'); // settings.json keeps only the four legacy keys
    this.profileFile = path.join(userData, 'profile.json');
    this.profile = 'pro';
    this.bridge = bridge;
    this.apo = apo;
    this.settings = { ...DEFAULTS };
    this.pro = proState.defaults();
    this.format = { channels: 0, sampleRate: 0, channelMask: 0 };
    this.formatError = '';
    this.pitchStatus = { available: false, reason: 'Nenhum VST2 x64 medido para 432 Hz.', candidates: [] };
    this.apoState = 'checking';
    this.apoError = '';
    this.volumeError = '';
    this.settingsError = '';
    this.windowsVolume = null;
    this.initialVolume = null;
    this.muted = false;
    this.deviceId = null;
    this.outputDevice = '';
    this.deviceName = '';
    this.outputFallback = false; // the stage output was not found and the Windows default is controlled instead
    this.revision = 0;
    this.appliedRevision = -1;
    this.writeQueue = Promise.resolve();
    this.settingsQueue = Promise.resolve();
    this.volumeSequence = 0;
    this.closing = false;
    this.startupNotice = '';
    this.activeFade = null;
    this.fadeLevel = null; // volume to return to after FADE OUT
    this.fadeTag = ''; // which footer button parked that volume (slow fade or presenter)
    this.fadeSequence = 0;
    this.fadeQueue = Promise.resolve();
    this.browserGuard = false;
    this.guardTimer = null;
    this.stageExclusive = false;
    this.exclusiveIds = new Set(); // sessions muted by "palco exclusivo"; only these are unmuted again
    this.exclusiveTimer = null;
    this.jack = { deviceId: null, seen: false, unplugged: false };
    this.power = { awake: false, onBattery: false }; // reported by the main process
  }
  async initialize() {
    await fs.mkdir(path.dirname(this.settingsFile), { recursive: true });
    try { this.settings = cleanSettings(JSON.parse(await fs.readFile(this.settingsFile, 'utf8'))); }
    catch (error) { if (error.code !== 'ENOENT') this.settingsError = 'Não foi possível ler as preferências; os padrões foram carregados.'; }
    try {
      const data = await fs.readFile(this.proFile, 'utf8');
      if (data.length > 16384) throw new Error('pro.json excede o limite.');
      this.pro = proState.cleanPro(JSON.parse(data));
    } catch (error) { if (error.code !== 'ENOENT') this.settingsError = 'Não foi possível ler pro.json; ajustes profissionais voltaram ao padrão.'; }
    // A persisted boolean is not evidence that a plugin was measured/approved.
    this.pro.pitch432 = { microphone: false, output: false };
    try { this.outputDevice = validateOutputDevice(JSON.parse(await fs.readFile(this.outputFile, 'utf8')).device); }
    catch (error) { if (error.code !== 'ENOENT') this.settingsError = 'Não foi possível ler a saída do palco; o volume segue o padrão do Windows.'; }
    try {
      const saved = JSON.parse(await fs.readFile(this.profileFile, 'utf8')).profile;
      if (PROFILES.includes(saved)) this.profile = saved;
    } catch (error) { if (error.code !== 'ENOENT') this.settingsError = 'Não foi possível ler o perfil; o perfil Pro foi mantido.'; }
    // The first reading already targets the stage output, so its boost is not dropped by a device switch at start-up.
    this.bridge.device = this.outputDevice;
    await this.pollVolume(true);
    await this.recheck();
    this.pollTimer = setInterval(() => this.pollVolume().catch(() => {}), 2000);
    return this.getStatus();
  }
  getStatus() {
    const ready = this.apoState === 'ready';
    const effectiveBoost = ready ? this.settings.boostDb : 0;
    const roomAvailable = this.format.channels >= 2 && [44100,48000,96000].includes(this.format.sampleRate);
    const roomGain = this.apo.audioContext?.ambienteGanhoDb || 0;
    return {
      ...this.settings,
      profile: this.profile, apoState: this.apoState, apoFound: Boolean(this.apo.configDir), apoError: this.apoError,
      configDir: this.apo.configDir, volumeError: this.volumeError, settingsError: this.settingsError, cleanupError: this.apo.cleanupError || '',
      windowsVolume: this.windowsVolume, initialVolume: this.initialVolume,
      volume: this.windowsVolume === null ? null : (this.windowsVolume >= 99.95 && effectiveBoost > 0 ? 100 + effectiveBoost * 10 : Math.round(this.windowsVolume)),
      volumeAvailable: this.windowsVolume !== null && !this.volumeError,
      deviceName: this.deviceName, outputFallback: this.outputFallback,
      stageExclusive: this.stageExclusive, cable: this.jack.unplugged ? 'unplugged' : this.jack.seen ? 'plugged' : 'unknown', power: { ...this.power },
      muted: this.muted, fadeParked: this.fadeLevel || null, fadeParkedBy: this.fadeLevel ? this.fadeTag : '', browserGuard: this.browserGuard, fading: this.activeFade && !this.activeFade.cancel ? this.activeFade.direction : null, fadingTag: this.activeFade && !this.activeFade.cancel ? this.activeFade.tag : '', pending: ready && this.appliedRevision !== this.revision,
      permissionBusy: Boolean(this.permissionPromise), startupNotice: this.startupNotice,
      revision: this.revision,
      pro: this.pro,
      format: this.format, formatError: this.formatError,
      canais: { ...proState.channelInfo(this.format), mode: this.pro.channelMode, verification: 'Mono/largura: não verificado no APO real. 5.1/7.1: não verificado em hardware.', reason: this.format.channels < 6 ? `O dispositivo só tem ${this.format.channels || '—'} canais.` : '' },
      pitch: { available: false, microphoneAvailable: false, outputAvailable: false, microphone: false, output: false, state: 'unavailable', reason: this.pitchStatus.reason, quality: 'não avaliada', verification: 'não verificado', pluginDirectory: this.pitchStatus.directory || null },
      ambienteGanhoDb: settingsBypassGain(this.settings, roomGain),
      preampTotal: math.preamp(this.settings, this.pro, { sampleRate: this.format.sampleRate || 48000, ambienteGanhoDb: roomGain }),
      ambiente: { ...this.pro.ambiente, available: ready && roomAvailable, applied: ready && !this.settings.bypass && Boolean(this.apo.audioContext?.ir), verified: false, sampleRate: this.format.sampleRate, ir: this.apo.audioContext?.ir || null,
        reason: !roomAvailable ? (this.format.channels < 2 ? 'O ambiente não atua em saída mono ou sem formato disponível.' : 'Sem IR para esta taxa; disponíveis: 44,1, 48 e 96 kHz.') : 'Convolution dentro de If: não verificado no APO real. CPU e latência: não verificadas.' }
    };
  }
  notify() {
    const status = this.getStatus(), signature = JSON.stringify(status);
    if (signature !== this.lastStatusSignature) { this.lastStatusSignature = signature; this.emit('status', status); }
  }
  requireEffect() {
    if (this.apoState === 'disabled') throw new Error('O perfil Player não usa o Equalizer APO. Troque o perfil para ajustar os filtros.');
    if (this.apoState !== 'ready') throw new Error('Configure o Equalizer APO antes de ajustar os filtros.');
  }
  setBass(value) { this.requireEffect(); this.settings.bass = validateNumber(value, 0, 18, 0.5, 'Grave'); this.changed(); return this.getStatus(); }
  setBypass(value) { this.requireEffect(); this.settings.bypass = validateBoolean(value); this.changed(); return this.getStatus(); }
  setProtecao(value) { this.requireEffect(); this.settings.protecao = validateBoolean(value); this.changed(); return this.getStatus(); }
  setPro(patch) {
    this.requireEffect();
    if (!this.format.sampleRate) throw new Error('Formato da saída indisponível; verifique o dispositivo.');
    const cleaned = proState.validatePatch(patch, this.pro);
    const channels = this.format.channels;
    if (Object.hasOwn(patch,'channelMode') && (cleaned.channelMode === 'stereo' && channels < 2 || cleaned.channelMode === '5.1' && channels < 6 || cleaned.channelMode === '7.1' && channels < 8)) throw new Error(`O dispositivo só tem ${channels} canais.`);
    if (channels < 2 && (Object.hasOwn(patch,'balance') && cleaned.balance || Object.hasOwn(patch,'width') && cleaned.width !== 100)) throw new Error('Balanço e largura L/R exigem pelo menos 2 canais.');
    if (Object.hasOwn(patch,'lfeCrossover') && cleaned.lfeCrossover.enabled && channels < 6) throw new Error('Crossover LFE exige 6 canais ou mais.');
    if (cleaned.pitch432.microphone || cleaned.pitch432.output) throw new Error(this.pitchStatus.reason);
    const roomChanged = JSON.stringify(cleaned.ambiente) !== JSON.stringify(this.pro.ambiente);
    this.pro = cleaned;
    this.changed(roomChanged ? 180 : 50);
    return this.getStatus();
  }
  setPitch432(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'enabled,target' || !['microphone','output'].includes(value.target) || typeof value.enabled !== 'boolean') throw new Error('Solicitação de afinação inválida.');
    this.requireEffect();
    if (value.enabled) throw new Error(this.pitchStatus.reason);
    this.pro.pitch432[value.target] = false;
    this.changed(); return this.getStatus();
  }
  changed(debounce = 50) {
    ++this.revision;
    this.scheduleSettings();
    if (this.apo.configDir && this.apoState === 'ready') {
      clearTimeout(this.filterTimer);
      this.filterTimer = setTimeout(() => { this.filterTimer = null; this.enqueueFilters(); }, debounce);
    }
    this.notify();
  }
  setVolume(value) {
    validateNumber(value, 0, 200, 1, 'Volume');
    if (value > 100) this.requireEffect();
    if (this.closing) return Promise.reject(new Error('O aplicativo está fechando.'));
    // A manual change wins over a running fade and invalidates the level it would return to.
    if (this.activeFade) this.activeFade.cancel = 'user';
    this.fadeLevel = null;
    return new Promise((resolve, reject) => {
      const sequence = ++this.volumeSequence;
      if (!this.nextVolume) this.nextVolume = { value, sequence, waiters: [] };
      this.nextVolume.value = value;
      this.nextVolume.sequence = sequence;
      this.nextVolume.waiters.push({ resolve, reject });
      this.beginVolumeDrain();
    });
  }
  beginVolumeDrain() {
    if (this.volumeDrain || !this.nextVolume) return;
    this.volumeDrain = this.drainVolume().finally(() => {
      this.volumeDrain = null;
      // A renderer continuation can enqueue between resolving waiters and this finally.
      if (this.nextVolume) this.beginVolumeDrain();
    });
  }
  async drainVolume() {
    while (this.nextVolume) {
      const batch = this.nextVolume;
      this.nextVolume = null;
      try {
        const result = await this.bridge.set(Math.min(100, batch.value));
        this.windowsVolume = result.volume;
        this.muted = result.muted;
        const deviceChanged = this.deviceId !== result.deviceId;
        this.deviceId = result.deviceId;
        this.deviceName = result.deviceName || '';
        this.outputFallback = result.fallback === true;
        if (deviceChanged) await this.readFormat();
        this.volumeError = '';
        if (this.initialVolume === null) this.initialVolume = Math.round(result.volume);
        if (batch.sequence === this.volumeSequence) {
          this.settings.boostDb = batch.value > 100 ? math.round((batch.value - 100) / 10) : 0;
          this.changed();
        }
        for (const waiter of batch.waiters) waiter.resolve(this.getStatus());
      } catch (error) {
        this.volumeError = `Não foi possível controlar o volume: ${error.message}`;
        this.notify();
        for (const waiter of batch.waiters) waiter.reject(new Error(this.volumeError));
      }
    }
  }
  // The player's stage output: volume, fades, the APO format and the session report follow it.
  async setOutputDevice(name) {
    validateOutputDevice(name);
    if (this.closing) throw new Error('O aplicativo está fechando.');
    if (name === this.outputDevice) return this.getStatus();
    // A running fade and the level parked for FADE IN belong to the previous output.
    if (this.activeFade) { this.activeFade.cancel = 'user'; await this.activeFade.promise; }
    this.fadeLevel = null;
    this.outputDevice = this.bridge.device = name;
    try { await atomicWrite(this.outputFile, JSON.stringify({ device: name }) + '\n'); }
    catch (error) { this.settingsError = `Não foi possível salvar a saída do palco: ${error.message}`; }
    await this.pollVolume(); // A poll already in flight is discarded; the next one reads the new output.
    return this.getStatus();
  }
  async getAudioReport() {
    const report = await this.bridge.audio();
    return { ...report, browserGuard: this.browserGuard };
  }
  // While on, browser audio sessions are muted again every 2 s (a tab can open a new session at any time).
  async setBrowserGuard(value) {
    validateBoolean(value);
    if (this.closing) throw new Error('O aplicativo está fechando.');
    if (value === this.browserGuard) return this.getStatus();
    this.browserGuard = value;
    clearInterval(this.guardTimer);
    this.guardTimer = null;
    try {
      await this.bridge.muteBrowsers(value);
    } catch (error) {
      this.browserGuard = false;
      throw new Error(`Não foi possível ${value ? 'silenciar' : 'reativar'} os navegadores: ${error.message}`);
    }
    if (value) this.guardTimer = setInterval(() => this.bridge.muteBrowsers(true).catch(() => {}), 2000);
    this.notify();
    return this.getStatus();
  }
  // "Palco exclusivo": every other app on the stage output (notifications, players, Windows sounds) is muted again every
  // 2 s; only the sessions muted here are unmuted when it is turned off or the app closes.
  async setStageExclusive(value) {
    validateBoolean(value);
    if (this.closing) throw new Error('O aplicativo está fechando.');
    if (value === this.stageExclusive) return this.getStatus();
    clearInterval(this.exclusiveTimer);
    this.exclusiveTimer = null;
    if (value) {
      let result;
      try { result = await this.bridge.exclusive(true); }
      catch (error) { throw new Error(`Não foi possível deixar o palco exclusivo: ${error.message}`); }
      this.stageExclusive = true; // before keepMuted, which hands back what a round muted after it was turned off
      this.keepMuted(result);
      this.exclusiveTimer = setInterval(() => this.bridge.exclusive(true).then(next => this.keepMuted(next)).catch(() => {}), 2000);
    } else {
      this.stageExclusive = false;
      await this.restoreOthers();
    }
    this.notify();
    return this.getStatus();
  }
  keepMuted(result) {
    for (const id of result.changed) this.exclusiveIds.add(id);
    // A round already running when it was turned off also hands back what it muted.
    if (!this.stageExclusive && result.changed.length) this.restoreOthers().catch(() => {});
  }
  async restoreOthers() {
    const ids = [...this.exclusiveIds];
    if (!ids.length) return;
    try { await this.bridge.exclusive(false, ids); }
    catch (error) { throw new Error(`Não foi possível devolver o som aos outros aplicativos: ${error.message}`); }
    for (const id of ids) this.exclusiveIds.delete(id);
  }
  // P2 cable: Realtek lists the side jack of a combined speaker/headphone output only while a plug is in, so one reading
  // cannot tell "no cable" from "this output has no jack". A plug seen and then gone on the same output is the alert.
  noteJack(deviceId, external) {
    if (deviceId !== this.jack.deviceId) this.jack = { deviceId, seen: false, unplugged: false };
    if (external === true) { this.jack.seen = true; this.jack.unplugged = false; }
    else if (external === false && this.jack.seen) this.jack.unplugged = true;
  }
  // Reported by the main process: the display kept awake while the window is shown, and battery power.
  setPower(power) {
    if (!power || typeof power !== 'object' || typeof power.awake !== 'boolean' || typeof power.onBattery !== 'boolean') throw new Error('Estado de energia inválido.');
    this.power = { awake: power.awake, onBattery: power.onBattery };
    this.notify();
  }
  startFade(request) {
    // Serialized so a double click toggles the fade instead of starting two ramps.
    const run = this.fadeQueue.then(() => this.beginFade(request));
    this.fadeQueue = run.catch(() => {});
    return run;
  }
  async beginFade(request) {
    const keys = request && typeof request === 'object' && !Array.isArray(request) ? Object.keys(request).sort().join(',') : '';
    if (!['direction,level,seconds', 'direction,level,seconds,tag'].includes(keys) || !['in', 'out'].includes(request.direction) || !['', 'impact', 'slow', 'presenter'].includes(request.tag ?? ''))
      throw new Error('Solicitação de fade inválida.');
    const tag = request.tag ?? '';
    const seconds = validateNumber(request.seconds, 0.1, 60, 0.1, 'Duração do fade');
    const wanted = request.level === 'last' ? 'last' : validateNumber(request.level, 0, 100, 1, 'Nível do fade');
    if (this.closing) throw new Error('O aplicativo está fechando.');
    if (wanted === 'last' && request.direction === 'out') throw new Error('Solicitação de fade inválida.');
    const running = this.activeFade;
    if (running) {
      running.cancel = 'user';
      await running.promise;
      if (running.direction === request.direction && running.tag === tag) return this.getStatus(); // Same button again: stop where it is.
    }
    if (this.windowsVolume === null || this.volumeError) throw new Error('Saída de áudio indisponível.');
    const current = Math.round(this.windowsVolume);
    let level = wanted;
    if (wanted === 'last') {
      if (!this.fadeLevel) throw new Error('Não há nível anterior. Use FADE OUT antes ou escolha 90% ou 100%.');
      level = this.fadeLevel;
    }
    if (current === level) throw new Error(`O volume já está em ${current}%.`);
    // APRESENTADOR reaches its level from either side: below it (e.g. after FADE OUT) it rises. Other fades keep one direction.
    const presenterRise = tag === 'presenter' && request.direction === 'out' && current < level;
    if (!presenterRise && (request.direction === 'in' ? current > level : current < level))
      throw new Error(`O volume já está em ${current}%, não há ${request.direction === 'in' ? 'subida' : 'descida'} até ${level}%.`);
    // The saved level changes only once the request is accepted: a refused press must not take it over.
    let direction = request.direction;
    if (presenterRise) {
      // VOLTAR returns to the higher level saved before (FADE OUT); with none, this is a plain rise.
      if (this.fadeLevel > level) this.fadeTag = tag;
      else { this.fadeLevel = null; this.fadeTag = ''; direction = 'in'; }
    } else if (direction === 'out') { this.fadeLevel = Math.max(this.fadeLevel || 0, current); this.fadeTag = tag; } // FADE IN "anterior" returns here.
    const fade = { direction, from: current, to: level, cancel: null, tag };
    ++this.fadeSequence;
    this.activeFade = fade;
    fade.promise = this.runFade(fade, seconds * 1000);
    this.notify();
    return this.getStatus();
  }
  async runFade(fade, duration) {
    const begin = Date.now();
    let last = null;
    try {
      for (;;) {
        if (fade.cancel === 'user') return;
        // Closing the app finishes the ramp at once instead of leaving the volume half-way.
        const progress = fade.cancel === 'close' ? 1 : Math.min(1, (Date.now() - begin) / duration);
        const value = Math.round(fade.from + (fade.to - fade.from) * progress);
        if (value !== last) {
          const result = await this.bridge.set(value);
          this.windowsVolume = result.volume;
          this.muted = result.muted;
          this.volumeError = '';
          last = value;
          this.notify();
        }
        if (progress >= 1) {
          if (fade.direction === 'in') this.fadeLevel = null;
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 40));
      }
    } catch (error) {
      this.volumeError = `Não foi possível controlar o volume: ${error.message}`;
    } finally {
      if (this.activeFade === fade) this.activeFade = null;
      this.notify();
    }
  }
  async pollVolume(initial = false) {
    if (this.pollBusy || this.volumeDrain || this.activeFade || this.closing) return;
    this.pollBusy = true;
    const sequence = this.volumeSequence;
    const fadeSequence = this.fadeSequence;
    const device = this.bridge.device;
    try {
      const result = await this.bridge.get();
      // Closing/newer knob or fade actions own the state now; a reply for the previous stage output is stale.
      if (this.closing || sequence !== this.volumeSequence || fadeSequence !== this.fadeSequence || device !== this.bridge.device) return;
      const firstConnection = this.deviceId === null;
      const changedDevice = !firstConnection && this.deviceId !== result.deviceId;
      // The volume was moved outside the app (keyboard, mixer): the level kept for FADE IN is stale.
      if (this.fadeLevel && this.windowsVolume !== null && Math.abs(result.volume - this.windowsVolume) > 1.5) this.fadeLevel = null;
      this.windowsVolume = result.volume;
      this.deviceId = result.deviceId;
      this.deviceName = result.deviceName || '';
      this.outputFallback = result.fallback === true;
      this.muted = result.muted;
      this.noteJack(result.deviceId, result.jack);
      this.volumeError = '';
      if (initial || firstConnection || changedDevice) await this.readFormat();
      if (this.closing || sequence !== this.volumeSequence || fadeSequence !== this.fadeSequence) return;
      if (this.initialVolume === null) this.initialVolume = Math.round(result.volume);
      // A volume parked by FADE OUT keeps its boost for the FADE IN that returns to 100%.
      if ((result.volume < 99.95 && !this.fadeLevel || changedDevice) && this.settings.boostDb > 0) {
        this.settings.boostDb = 0;
        if (initial) this.startupNotice = 'O volume atual do Windows foi mantido. O boost anterior foi zerado porque o Windows está abaixo de 100%.';
        this.changed();
      }
      this.notify();
    } catch (error) {
      this.volumeError = `Áudio do Windows indisponível: ${error.message}`;
      this.notify();
    } finally { this.pollBusy = false; }
  }
  async readFormat() {
    try {
      const format = await this.bridge.format();
      if (this.closing) return;
      if (!Number.isInteger(format.channels) || format.channels < 1 || !Number.isInteger(format.sampleRate) || format.sampleRate < 8000) throw new Error('Formato de saída inválido.');
      this.format = { channels: format.channels, sampleRate: format.sampleRate, channelMask: format.channelMask || 0 };
      this.formatError = '';
      this.apo.setOutputFormat?.(this.format);
      if (this.apoState === 'ready') this.changed();
    } catch (error) {
      if (this.closing) return;
      this.formatError = `Formato não disponível: ${error.message}`;
      this.format = { channels: 0, sampleRate: 0, channelMask: 0 };
      this.apo.setOutputFormat?.(this.format);
      if (this.apoState === 'ready') this.changed();
    }
  }
  enqueueFilters() {
    const settings = { ...this.settings };
    const pro = proState.cleanPro(this.pro);
    const revision = this.revision;
    this.writeQueue = this.writeQueue.then(async () => {
      if (!this.apo.configDir) return;
      try {
        await this.apo.write(settings, pro);
        this.appliedRevision = revision;
        this.apoError = '';
      } catch (error) {
        this.apoState = isPermissionError(error) ? 'permission' : 'error';
        this.apoError = `Os filtros não foram salvos: ${error.message}`;
      }
      this.notify();
    });
    return this.writeQueue;
  }
  scheduleSettings() {
    clearTimeout(this.settingsTimer);
    this.settingsTimer = setTimeout(() => { this.settingsTimer = null; this.saveSettings(); }, 150);
  }
  saveSettings() {
    const payload = JSON.stringify(this.settings, null, 2) + '\n';
    const proPayload = JSON.stringify(this.pro, null, 2) + '\n';
    this.settingsQueue = this.settingsQueue.then(async () => {
      try { await atomicWrite(this.settingsFile, payload); await atomicWrite(this.proFile, proPayload); this.settingsError = ''; }
      catch (error) { this.settingsError = `Não foi possível salvar as preferências: ${error.message}`; }
      this.notify();
    });
    return this.settingsQueue;
  }
  recheck() {
    if (this.checkPromise) return this.checkPromise;
    this.checkPromise = this.performCheck().finally(() => { this.checkPromise = null; });
    return this.checkPromise;
  }
  async performCheck() {
    clearTimeout(this.filterTimer);
    this.filterTimer = null;
    await this.writeQueue;
    if (this.profile === 'player') { this.apoState = 'disabled'; this.apoError = ''; this.notify(); return this.getStatus(); } // never touches the APO
    this.apoState = 'checking';
    this.apoError = '';
    this.notify();
    try {
      if (!await this.apo.detect()) { this.apoState = 'missing'; return this.getStatus(); }
      const revision = this.revision;
      // Runtime only inspects the existing Include; no config.txt or stock-filter mutation.
      await this.apo.ensureInclude({ readOnly: true, preserveExisting: true });
      if (this.apo.inspectPitch) this.pitchStatus = await this.apo.inspectPitch();
      await this.apo.write({ ...this.settings }, proState.cleanPro(this.pro));
      this.appliedRevision = revision;
      this.apoState = 'ready';
      if (this.apo.otherFilters && !this.startupNotice)
        this.startupNotice = 'O config.txt do Equalizer APO tem outros filtros ativos. Eles se somam ao Laquila Eventos, e o BYPASS desliga só os filtros do Laquila Eventos.';
      if (this.revision !== revision) await this.enqueueFilters();
    } catch (error) {
      this.apoState = isPermissionError(error) ? 'permission' : 'error';
      this.apoError = `Não foi possível preparar o Equalizer APO: ${error.message}`;
    } finally { this.notify(); }
    return this.getStatus();
  }
  // Changing the profile is remembered. Entering Player writes the APO config once with the filters off (the saved settings stay
  // as they were), so the sound does not keep a boost the Player profile can no longer change; leaving it checks the APO again.
  async setProfile(value) {
    if (typeof value !== 'string' || !PROFILES.includes(value)) throw new Error('Perfil inválido.');
    if (value === this.profile) return this.getStatus();
    await this.checkPromise;
    let releaseError = '';
    if (value === 'player') {
      clearTimeout(this.filterTimer);
      this.filterTimer = null;
      await this.writeQueue;
      if (this.apoState === 'ready' && this.apo.configDir) {
        try { await this.apo.write({ ...this.settings, bypass: true }, proState.cleanPro(this.pro)); }
        catch (error) { releaseError = `Não foi possível desligar os efeitos do Equalizer APO: ${error.message}`; }
      }
    }
    this.profile = value;
    try { await atomicWrite(this.profileFile, JSON.stringify({ profile: value }, null, 2) + '\n'); }
    catch (error) { this.settingsError = `Não foi possível salvar o perfil: ${error.message}`; }
    await this.recheck();
    if (releaseError) { this.apoError = releaseError; this.notify(); }
    return this.getStatus();
  }
  grantPermission() {
    if (this.permissionPromise) return this.permissionPromise;
    if (this.apoState !== 'permission') return Promise.reject(new Error('Nenhuma permissão de escrita está pendente.'));
    this.permissionPromise = (async () => {
      try { await this.apo.grantPermission(); return await this.recheck(); }
      catch (error) { this.apoError = error.message; throw error; }
      finally { this.permissionPromise = null; this.notify(); }
    })();
    this.notify();
    return this.permissionPromise;
  }
  async close() {
    this.closing = true;
    clearInterval(this.pollTimer);
    clearInterval(this.guardTimer);
    if (this.browserGuard) { this.browserGuard = false; await this.bridge.muteBrowsers(false).catch(() => {}); } // Never leave browsers muted behind.
    clearInterval(this.exclusiveTimer);
    if (this.stageExclusive) { this.stageExclusive = false; await this.restoreOthers().catch(() => {}); } // Nor other apps.
    if (this.activeFade) { this.activeFade.cancel = 'close'; await this.activeFade.promise; }
    await this.volumeDrain;
    await this.checkPromise;
    await this.permissionPromise?.catch(() => {});
    clearTimeout(this.filterTimer);
    clearTimeout(this.settingsTimer);
    if (this.apoState === 'ready' && this.appliedRevision !== this.revision) this.enqueueFilters();
    await this.writeQueue;
    await this.saveSettings();
    try { await this.apo.close?.(); }
    catch (error) { this.apoError = `Não foi possível concluir a limpeza das IRs: ${error.message}`; }
    await this.bridge.close();
    return { apoError: this.apoError, settingsError: this.settingsError };
  }
}

function settingsBypassGain(settings, gain) { return settings.bypass ? 0 : Math.max(0,gain); }

module.exports = { AudioController, WindowsVolumeBridge, ApoConfig, atomicWrite, configText, includeSuffix, disableStockDemo, cleanSettings, validateNumber, validateBoolean, DEFAULTS, PROFILES, BRIDGE_LOADER };
