'use strict';
const { app, BrowserWindow, Tray, Menu, nativeImage, clipboard, shell, dialog, ipcMain, powerMonitor } = require('electron');
const path = require('path');
const { createApp } = require('./src/app');
const quitGuard = require('./src/quitguard');
const { IS_MAC } = require('./src/platform');

let core = null, tray = null, win = null, quitting = false;
// Windows starts it with --hidden; macOS has no start-up arguments, so it says whether the login item opened the app
const openedAtLogin = () => { try { return IS_MAC && app.getLoginItemSettings().wasOpenedAtLogin; } catch { return false; } };
const startHidden = process.argv.includes('--hidden') || openedAtLogin();
const asset = (f) => path.join(__dirname, 'assets', f);
// On a Mac Alun is a menu bar app: no Dock icon (LSUIElement in the packaged app; this covers `npm start`), and closing
// the window leaves it running in the menu bar. Quit is in the menu bar icon's menu.
const keepsRunning = () => IS_MAC || !!(core && core.store.settings.closeToTray);

function applyLogin(enabled) {
  try {
    // only touch the macOS login item when it needs to change: an unsigned app is sometimes refused, and there is no reason to ask on every start
    if (IS_MAC) { if (app.getLoginItemSettings().openAtLogin !== !!enabled) app.setLoginItemSettings({ openAtLogin: !!enabled }); return; }
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: false, name: 'Sinus' }); // the startup entry the app had before it was renamed
    app.setLoginItemSettings({
      openAtLogin: !!enabled,
      path: process.execPath,
      args: app.isPackaged ? ['--hidden'] : [app.getAppPath(), '--hidden'],
    });
  } catch (e) { console.log('login item:', e.message); }
}

// only the editor window (served from this PC) may use these
const fromEditor = (e) => !!(core && e.senderFrame && String(e.senderFrame.url).startsWith(`http://127.0.0.1:${core.info().port}/`));

ipcMain.handle('alun:pick-file', async (e) => {
  if (!fromEditor(e)) return null;
  const r = await dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, {
    title: 'Choose an app or file to launch',
    properties: ['openFile'],
    ...(IS_MAC ? { defaultPath: '/Applications' } : {}),
    filters: IS_MAC
      ? [{ name: 'Apps', extensions: ['app'] }, { name: 'All files', extensions: ['*'] }]
      : [{ name: 'Apps and shortcuts', extensions: ['exe', 'lnk', 'bat', 'cmd', 'url', 'msi'] }, { name: 'All files', extensions: ['*'] }],
  });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});

/* ---------- auto-update (installed app only; reads new versions from this project's GitHub Releases) ---------- */
let updater = null, updateReady = null;
// Shown in Settings > Updates. state: dev | idle | checking | downloading | ready | uptodate | error
const upd = { state: 'dev', version: app.getVersion(), latest: null, percent: 0, error: '' };
function setUpd(patch) {
  Object.assign(upd, patch);
  if (win && !win.isDestroyed()) win.webContents.send('alun:update-state', upd);
  if (tray) buildTray();
}
const errText = (e) => String((e && e.message) || e).split('\n')[0].slice(0, 200);
function checkNow() {
  if (!updater || upd.state === 'checking' || upd.state === 'downloading' || upd.state === 'ready') return Promise.resolve();
  setUpd({ state: 'checking', error: '' });
  return updater.checkForUpdates().then((r) => {
    // update-available / update-not-available events set the final state; this only covers a result with neither
    if (upd.state === 'checking') setUpd({ state: 'uptodate', latest: (r && r.updateInfo && r.updateInfo.version) || app.getVersion() });
  }).catch((e) => setUpd({ state: 'error', error: errText(e) }));
}
ipcMain.handle('alun:update-get', (e) => (fromEditor(e) ? upd : null));
ipcMain.handle('alun:update-check', (e) => { if (fromEditor(e)) checkNow(); return upd; });
ipcMain.handle('alun:update-install', (e) => { if (fromEditor(e) && updater && upd.state === 'ready') updater.quitAndInstall(); });

// The installed Mac app is not signed with a paid Apple certificate, which electron-updater requires, so it updates itself
// (src/mac/update.js). It reports through the same states and, once an update is ready, installs when Alun quits.
let macUpdater = null, macRelaunch = false;
function offerRestart(version) {
  dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
    type: 'info', buttons: ['Restart and update', 'Later'], defaultId: 0, cancelId: 1,
    title: 'Alun update', message: `Alun ${version} is ready`, detail: 'Restart now to finish updating, or it will install the next time you close Alun.',
  }).then((r) => { if (r.response === 0) updater.quitAndInstall(); });
}
function setupMacUpdates() {
  const { MacUpdater } = require('./src/mac/update');
  macUpdater = new MacUpdater({
    version: app.getVersion(),
    onState: (patch) => {
      setUpd(patch);
      if (patch.state === 'ready' && updateReady !== patch.latest) { updateReady = patch.latest; setUpd({}); offerRestart(patch.latest); }
    },
  });
  updater = { checkForUpdates: () => macUpdater.check(), quitAndInstall: () => { macRelaunch = true; app.quit(); } };
  setUpd({ state: 'idle' });
  setTimeout(() => checkNow(), 8000);
  setInterval(() => checkNow(), 6 * 3600 * 1000).unref();
}

function setupUpdates() {
  if (!app.isPackaged) return;
  if (IS_MAC) { try { setupMacUpdates(); } catch (e) { console.log('updater unavailable:', e.message); } return; }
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
      offerRestart(info.version);
    });
    updater.on('error', (e) => { console.log('updater:', e && e.message); setUpd({ state: 'error', error: errText(e) }); });
    setTimeout(() => checkNow(), 8000);
    setInterval(() => checkNow(), 6 * 3600 * 1000).unref();
  } catch (e) { console.log('updater unavailable:', e.message); }
}

function showWindow() {
  // a menu bar app is not brought forward by showing a window: activate it so the editor does not open behind others
  if (IS_MAC) app.focus({ steal: true });
  if (win && !win.isDestroyed()) { win.show(); win.focus(); return; }
  win = new BrowserWindow({
    width: 1320, height: 840, minWidth: 1000, minHeight: 640,
    backgroundColor: '#171615', title: 'Alun', icon: asset('icon.png'), autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: path.join(__dirname, 'preload.js') },
  });
  win.setMenu(null);
  win.loadURL(core.adminUrl());
  win.on('close', (e) => { if (!quitting && keepsRunning()) { e.preventDefault(); win.hide(); } else if (!quitting) { app.quit(); } });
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
    { label: 'Open Alun', click: showWindow },
    { type: 'separator' },
    { label: 'Device profile', submenu: profiles },
    { label: 'Copy device URL', click: () => clipboard.writeText(url()) },
    { label: IS_MAC ? 'Open at login' : 'Start with Windows', type: 'checkbox', checked: store.settings.startWithWindows, click: (i) => store.updateSettings({ startWithWindows: i.checked }) },
    { type: 'separator' },
    ...(app.isPackaged ? [{ label: updateReady ? `Install update ${updateReady} and restart` : 'Check for updates', click: () => {
      if (updateReady && updater) return updater.quitAndInstall();
      checkNow().then(() => {
        if (upd.state === 'uptodate') dialog.showMessageBox({ type: 'info', title: 'Alun', message: 'You are up to date.', detail: `Version ${app.getVersion()}` });
        else if (upd.state === 'error') dialog.showErrorBox('Alun', `Could not check for updates: ${upd.error}`);
      });
    } }, { type: 'separator' }] : []),
    { label: IS_MAC ? 'Quit Alun' : 'Quit', accelerator: IS_MAC ? 'Command+Q' : undefined, click: () => app.quit() },
  ]));
  tray.setToolTip(`Alun${IS_MAC ? ' (Beta)' : ''} - ${url() || 'starting…'}`);
}

function trayImage() {
  if (!IS_MAC) return nativeImage.createFromPath(asset('tray.png'));
  // the menu bar wants a small one-colour shape that macOS tints for light and dark bars
  const img = nativeImage.createFromPath(path.join(__dirname, 'ui', 'brand', 'logo-mask.png')).resize({ height: 18 });
  img.setTemplateImage(true);
  return img;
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
    dialog.showErrorBox('Alun', `Could not start the server on port ${core.store.settings.port}: ${e.message}\n\nIs Alun already running, or is another program using that port?`);
    app.exit(1); return;
  }
  applyLogin(core.store.settings.startWithWindows);
  setupUpdates();
  core.helper.startAndVerify().catch(() => {}); // sensor helper runs only while Alun runs
  const checkHelper = () => core.helper.check().catch(() => {});
  setInterval(checkHelper, 15000).unref(); // bring it back if it dies while Alun is running
  powerMonitor.on('resume', () => setTimeout(checkHelper, 5000));
  tray = new Tray(trayImage());
  tray.on('click', showWindow);
  buildTray();
  core.store.on('layout', () => tray && buildTray());
  if (process.env.ALUN_DEBUG) console.log('ADMIN', core.adminUrl(), 'PIN', core.store.settings.pin);
  if (!startHidden) showWindow();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => core && showWindow());
  app.on('activate', () => core && showWindow()); // the Dock icon was clicked
  app.on('window-all-closed', () => { if (!core || !keepsRunning()) app.quit(); });
  app.on('before-quit', () => {
    if (quitting) return;
    quitting = true;
    // Alun owns everything it started: stop the server, key helper and sensor helper...
    try { if (core) core.close(); } catch {}
    if (tray) { try { tray.destroy(); } catch {} tray = null; }
    // ...stop the sensor helper (no admin prompt needed) and, a few seconds later, force-kill this process tree if
    // anything is still alive. Hidden, and skipped when an update installer is already running (see src/quitguard.js).
    quitGuard.launch({ update: app.isPackaged && !!updateReady });
    if (IS_MAC && macUpdater && upd.state === 'ready') macUpdater.install({ relaunch: macRelaunch }); // swaps the new app in once this one has exited, and reopens it only after "Restart and update"
    setTimeout(() => app.exit(0), 400).unref();
  });
  app.on('will-quit', () => { try { if (core) core.close(); } catch {} });
  if (IS_MAC && app.dock) app.dock.hide();
  app.whenReady().then(start);
}
