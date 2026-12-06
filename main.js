'use strict';
const { app, BrowserWindow, Tray, Menu, nativeImage, clipboard, shell, dialog, ipcMain } = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const { createApp } = require('./src/app');

let core = null, tray = null, win = null, quitting = false;
const startHidden = process.argv.includes('--hidden');
const asset = (f) => path.join(__dirname, 'assets', f);

function applyLogin(enabled) {
  try {
    app.setLoginItemSettings({
      openAtLogin: !!enabled,
      path: process.execPath,
      args: app.isPackaged ? ['--hidden'] : [app.getAppPath(), '--hidden'],
    });
  } catch (e) { console.log('login item:', e.message); }
}

ipcMain.handle('sinus:pick-file', async (e) => {
  // only the editor window (served from this PC) may ask
  if (!e.senderFrame || !String(e.senderFrame.url).startsWith(`http://127.0.0.1:${core.info().port}/`)) return null;
  const r = await dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, {
    title: 'Choose an app or file to launch',
    properties: ['openFile'],
    filters: [{ name: 'Apps and shortcuts', extensions: ['exe', 'lnk', 'bat', 'cmd', 'url', 'msi'] }, { name: 'All files', extensions: ['*'] }],
  });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});

/* ---------- auto-update (installed app only; reads new versions from this project's GitHub Releases) ---------- */
let updater = null, updateReady = null;
// Shown in Settings > Updates. state: dev | idle | checking | downloading | ready | uptodate | error
const upd = { state: 'dev', version: app.getVersion(), latest: null, percent: 0, error: '' };
function setUpd(patch) {
  Object.assign(upd, patch);
  if (win && !win.isDestroyed()) win.webContents.send('sinus:update-state', upd);
  if (tray) buildTray();
}
const fromEditor = (e) => !!(core && e.senderFrame && String(e.senderFrame.url).startsWith(`http://127.0.0.1:${core.info().port}/`));
function checkNow() {
  if (!updater || upd.state === 'checking' || upd.state === 'downloading' || upd.state === 'ready') return Promise.resolve();
  setUpd({ state: 'checking', error: '' });
  return updater.checkForUpdates().then((r) => {
    // update-available / update-not-available events set the final state; this only covers a result with neither
    if (upd.state === 'checking') setUpd({ state: 'uptodate', latest: (r && r.updateInfo && r.updateInfo.version) || app.getVersion() });
  }).catch((e) => setUpd({ state: 'error', error: String((e && e.message) || e).split('\n')[0].slice(0, 200) }));
}
ipcMain.handle('sinus:update-get', (e) => (fromEditor(e) ? upd : null));
ipcMain.handle('sinus:update-check', (e) => { if (fromEditor(e)) checkNow(); return upd; });
ipcMain.handle('sinus:update-install', (e) => { if (fromEditor(e) && updater && upd.state === 'ready') updater.quitAndInstall(); });

function setupUpdates() {
  if (!app.isPackaged) return;
  try {
    updater = require('electron-updater').autoUpdater;
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    setUpd({ state: 'idle' });
    updater.on('checking-for-update', () => setUpd({ state: 'checking', error: '' }));
    updater.on('update-available', (info) => setUpd({ state: 'downloading', latest: info.version, percent: 0 }));
    updater.on('update-not-available', (info) => setUpd({ state: 'uptodate', latest: info && info.version }));
    updater.on('download-progress', (p) => setUpd({ state: 'downloading', percent: Math.round(p.percent || 0) }));
    updater.on('update-downloaded', (info) => {
      updateReady = info.version;
      setUpd({ state: 'ready', latest: info.version, percent: 100 });
      dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
        type: 'info', buttons: ['Restart and update', 'Later'], defaultId: 0, cancelId: 1,
        title: 'Sinus update', message: `Sinus ${info.version} is ready`, detail: 'Restart now to finish updating, or it will install the next time you close Sinus.',
      }).then((r) => { if (r.response === 0) updater.quitAndInstall(); });
    });
    updater.on('error', (e) => { console.log('updater:', e && e.message); setUpd({ state: 'error', error: String((e && e.message) || e).split('\n')[0].slice(0, 200) }); });
    setTimeout(() => checkNow(), 8000);
    setInterval(() => checkNow(), 6 * 3600 * 1000).unref();
  } catch (e) { console.log('updater unavailable:', e.message); }
}

function showWindow() {
  if (win && !win.isDestroyed()) { win.show(); win.focus(); return; }
  win = new BrowserWindow({
    width: 1320, height: 840, minWidth: 1000, minHeight: 640,
    backgroundColor: '#171615', title: 'Sinus', icon: asset('icon.png'), autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: path.join(__dirname, 'preload.js') },
  });
  win.setMenu(null);
  win.loadURL(core.adminUrl());
  win.on('close', (e) => { if (!quitting && core && core.store.settings.closeToTray) { e.preventDefault(); win.hide(); } else if (!quitting) { app.quit(); } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`http://127.0.0.1:${core.info().port}/`)) e.preventDefault(); });
}

function buildTray() {
  const { store } = core;
  const profiles = store.layout.profiles.map((p) => ({
    label: p.name, type: 'radio', checked: p.id === store.layout.activeProfile, click: () => store.setActive(p.id),
  }));
  const url = () => (core.info().urls[0] || '');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Sinus', click: showWindow },
    { type: 'separator' },
    { label: 'Phone profile', submenu: profiles },
    { label: 'Copy phone URL', click: () => clipboard.writeText(url()) },
    { label: 'Start with Windows', type: 'checkbox', checked: store.settings.startWithWindows, click: (i) => store.updateSettings({ startWithWindows: i.checked }) },
    { type: 'separator' },
    ...(app.isPackaged ? [{ label: updateReady ? `Install update ${updateReady} and restart` : 'Check for updates', click: () => {
      if (updateReady && updater) return updater.quitAndInstall();
      checkNow().then(() => {
        if (upd.state === 'uptodate') dialog.showMessageBox({ type: 'info', title: 'Sinus', message: 'You are up to date.', detail: `Version ${app.getVersion()}` });
        else if (upd.state === 'error') dialog.showErrorBox('Sinus', `Could not check for updates: ${upd.error}`);
      });
    } }, { type: 'separator' }] : []),
    { label: 'Quit', click: () => app.quit() },
  ]));
  tray.setToolTip(`Sinus - ${url() || 'starting…'}`);
}

async function start() {
  const dataDir = path.join(app.getPath('userData'), 'config');
  require('./src/migrate').migrateOldConfig(dataDir, app.getPath('appData'));
  core = createApp({
    dataDir,
    onSettings: (now, before) => {
      if (now.startWithWindows !== before.startWithWindows) applyLogin(now.startWithWindows);
      if (now.port !== before.port && win && !win.isDestroyed()) win.loadURL(core.adminUrl() + '/settings');
      if (tray) buildTray();
    },
  });
  try { await core.listen(); } catch (e) {
    dialog.showErrorBox('Sinus', `Could not start the server on port ${core.store.settings.port}: ${e.message}\n\nIs Sinus already running, or is another program using that port?`);
    app.exit(1); return;
  }
  applyLogin(core.store.settings.startWithWindows);
  setupUpdates();
  core.helper.start().catch(() => {}); // sensor helper runs only while Sinus runs
  tray = new Tray(nativeImage.createFromPath(asset('tray.png')));
  tray.on('click', showWindow);
  buildTray();
  core.store.on('layout', () => tray && buildTray());
  if (process.env.SINUS_DEBUG) console.log('ADMIN', core.adminUrl(), 'PIN', core.store.settings.pin);
  if (!startHidden) showWindow();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => core && showWindow());
  app.on('window-all-closed', () => { if (!core || !core.store.settings.closeToTray) app.quit(); });
  app.on('before-quit', () => {
    if (quitting) return;
    quitting = true;
    // Sinus owns everything it started: stop the server, key helper and sensor helper...
    try { if (core) core.close(); } catch {}
    if (tray) { try { tray.destroy(); } catch {} tray = null; }
    if (process.platform === 'win32') {
      const detached = (cmd, args) => { try { spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch {} };
      // ...stop the sensor helper (no admin prompt needed)...
      detached('schtasks.exe', ['/End', '/TN', 'SinusSensors']);
      detached('schtasks.exe', ['/End', '/TN', 'ZeroSensors']); // pre-rename install
      // ...and a separate watchdog that force-kills this whole process tree if anything is still alive
      // a few seconds from now (covers a hung process, which could not kill itself).
      const img = path.basename(process.execPath);
      detached('cmd.exe', ['/c', `ping -n 5 127.0.0.1 >nul & taskkill /F /T /FI "PID eq ${process.pid}" /FI "IMAGENAME eq ${img}"`]);
    }
    setTimeout(() => app.exit(0), 400).unref();
  });
  app.on('will-quit', () => { try { if (core) core.close(); } catch {} });
  app.whenReady().then(start);
}
