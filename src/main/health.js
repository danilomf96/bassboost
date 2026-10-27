'use strict';

const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const runFile = promisify(execFile);
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const DETAILS_TTL = 10000;
let cached = null;
let cachedAt = 0;
let pending = null;

// Same figure as Task Manager: physical memory in use = total - available.
// app.getAppMetrics() is deliberately not used here: it blocks the main process and stalls input on busy machines.
function memory() {
  const total = os.totalmem(), free = os.freemem(), used = total - free;
  const percent = Math.round(used / total * 100);
  const mb = bytes => Math.round(bytes / 1048576);
  return { totalMB: mb(total), usedMB: mb(used), freeMB: mb(free), percent, level: percent >= 90 ? 'critical' : percent >= 80 ? 'high' : 'ok' };
}

// Read-only: biggest memory consumers, Windows sound events that still have a sound, and startup items.
const appProcess = path.basename(process.execPath, '.exe').replace(/[^\w .-]/g, '');
const DETAILS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$processes = Get-Process | Group-Object ProcessName | ForEach-Object { [pscustomobject]@{ name = $_.Name; count = $_.Count; mb = [math]::Round(($_.Group | Measure-Object WorkingSet64 -Sum).Sum / 1MB) } } | Sort-Object mb -Descending | Select-Object -First 6
$events = '.Default','Notification.Default','Notification.Mail','Notification.Reminder','Notification.SMS','Notification.IM','SystemAsterisk','SystemExclamation','SystemHand','SystemQuestion','MailBeep','WindowsUnlock','DeviceConnect','DeviceDisconnect'
$appMB = [math]::Round(((Get-Process -Name '${appProcess}' | Measure-Object WorkingSet64 -Sum).Sum) / 1MB)
$sounds = 0
foreach ($kind in $events) { $value = (Get-ItemProperty "HKCU:\\AppEvents\\Schemes\\Apps\\.Default\\$kind\\.Current").'(default)'; if ($value) { $sounds++ } }
$startup = @(Get-CimInstance Win32_StartupCommand | Select-Object -ExpandProperty Name | Sort-Object -Unique | Select-Object -First 12)
@{ appMB = $appMB; processes = @($processes); soundEvents = $sounds; soundEventsChecked = $events.Count; startup = $startup } | ConvertTo-Json -Compress -Depth 4
`;

function cleanDetails(raw) {
  return {
    appMB: Number.isFinite(raw.appMB) ? Math.max(0, Math.round(raw.appMB)) : 0,
    processes: (Array.isArray(raw.processes) ? raw.processes : []).slice(0, 6).map(item => ({
      name: String(item?.name || '').slice(0, 60), count: Number.isInteger(item?.count) ? item.count : 1, mb: Number.isFinite(item?.mb) ? Math.max(0, Math.round(item.mb)) : 0
    })),
    soundEvents: Number.isInteger(raw.soundEvents) ? raw.soundEvents : 0,
    soundEventsChecked: Number.isInteger(raw.soundEventsChecked) ? raw.soundEventsChecked : 0,
    startup: (Array.isArray(raw.startup) ? raw.startup : []).slice(0, 12).map(name => String(name).slice(0, 80))
  };
}

async function details({ force = false } = {}) {
  if (!force && cached && Date.now() - cachedAt < DETAILS_TTL) return cached;
  if (pending) return pending;
  pending = (async () => {
    try {
      const { stdout } = await runFile(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(DETAILS_SCRIPT, 'utf16le').toString('base64')], { windowsHide: true, timeout: 20000, encoding: 'utf8', maxBuffer: 1 << 20 });
      cached = cleanDetails(JSON.parse(stdout));
      cachedAt = Date.now();
      return cached;
    } finally { pending = null; }
  })();
  return pending;
}

module.exports = { memory, details, cleanDetails };
