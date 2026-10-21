'use strict';
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
execFile(require('electron'), [path.join(__dirname, 'asar-runtime-check.cjs')], {
  cwd: root, env, windowsHide: true, timeout: 80000,
}, (error, stdout, stderr) => {
  fs.writeFileSync(path.join(root, 'qa-artifacts/asar-runtime.log'), stdout + stderr);
  process.stdout.write(stdout); process.stderr.write(stderr);
  if (error) console.error(error.message);
  process.exitCode = error ? 1 : 0;
});
