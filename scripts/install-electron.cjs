'use strict';
const path = require('node:path');
process.env.electron_config_cache ||= path.join(__dirname, '..', '.cache', 'electron');
// Electron 44 downloads its binary on first require instead of package postinstall.
require('electron');
