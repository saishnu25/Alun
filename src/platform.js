'use strict';
const os = require('os');
const path = require('path');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';

/** Where per-user app data lives when Electron isn't there to say (headless mode, tests). */
function appDataDir() {
  if (IS_WIN) return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  if (IS_MAC) return path.join(os.homedir(), 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}

module.exports = { IS_WIN, IS_MAC, appDataDir };
