'use strict';
const assert = require('node:assert/strict');
const { WindowsVolumeBridge } = require('../src/main/sistema/system-audio');
(async () => {
  const bridge = new WindowsVolumeBridge();
  try {
    const first = await bridge.get();
    const pid = bridge.child.pid;
    const second = await bridge.get();
    assert.equal(bridge.child.pid, pid);
    assert.ok(first.volume >= 0 && first.volume <= 100);
    assert.ok(second.deviceId);
    console.log(`PASS: duas leituras reais, um processo PowerShell persistente; volume ${second.volume.toFixed(2)}%. Nenhum comando set enviado.`);
  } finally { await bridge.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
