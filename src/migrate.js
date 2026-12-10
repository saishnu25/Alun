'use strict';
const fs = require('fs');
const path = require('path');

/** The app used to be called "PC Deck", then "Zero", then "Sinus". Copy the newest old settings/layout over once so nothing is lost. */
function migrateOldConfig(newDir, appDataDir) {
  try {
    if (fs.existsSync(path.join(newDir, 'settings.json')) || fs.existsSync(path.join(newDir, 'layout.json'))) return false;
    const old = ['Sinus', 'Zero', 'PC Deck'].map((n) => path.join(appDataDir, n, 'config')).find((d) => fs.existsSync(d));
    if (!old) return false;
    fs.mkdirSync(newDir, { recursive: true });
    for (const f of ['settings.json', 'layout.json']) {
      if (fs.existsSync(path.join(old, f))) fs.copyFileSync(path.join(old, f), path.join(newDir, f));
    }
    return true;
  } catch { return false; }
}

module.exports = { migrateOldConfig };
