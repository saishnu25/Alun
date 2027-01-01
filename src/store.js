'use strict';
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { defaultLayout, defaultSettings, makeId } = require('./defaults');

const WIDGET_TYPES = ['cpu', 'gpu', 'graph', 'ram', 'vram', 'net', 'disk', 'temps', 'sensor', 'clock', 'label', 'deck', 'fps', 'media'];
const ACTION_TYPES = ['hotkey', 'media', 'text', 'url', 'launch', 'command', 'lock'];

const int = (v, lo, hi, d) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const str = (v, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');
const color = (v) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : '');

function normAction(a) {
  a = a && typeof a === 'object' ? a : {};
  const type = ACTION_TYPES.includes(a.type) ? a.type : 'hotkey';
  const out = { type };
  if (type === 'hotkey') out.keys = str(a.keys, 80);
  else if (type === 'media') out.key = str(a.key, 30);
  else if (type === 'text') out.text = str(a.text, 500);
  else if (type === 'url') out.url = str(a.url, 1000);
  else if (type === 'launch') {
    out.target = str(a.target, 1000);
    out.args = Array.isArray(a.args) ? a.args.slice(0, 30).map((x) => str(String(x), 500)) : [];
  } else if (type === 'command') out.cmd = str(a.cmd, 1000);
  return out;
}

function normButton(b) {
  b = b && typeof b === 'object' ? b : {};
  return {
    label: str(b.label, 40), icon: str(b.icon, 60), color: color(b.color),
    confirm: !!b.confirm, action: normAction(b.action),
  };
}

function normOpts(type, o) {
  o = o && typeof o === 'object' ? o : {};
  const out = {};
  if (color(o.color)) out.color = color(o.color);
  if (o.title) out.title = str(o.title, 40);
  if (type === 'graph') out.series = (Array.isArray(o.series) ? o.series : ['cpu', 'gpu']).filter((s) => s === 'cpu' || s === 'gpu');
  if (type === 'sensor') {
    out.sensorId = str(o.sensorId, 300);
    out.decimals = int(o.decimals, 0, 3, 0);
    out.max = Number.isFinite(Number(o.max)) && Number(o.max) > 0 ? Number(o.max) : 100;
    out.unit = str(o.unit, 8);
  }
  if (type === 'clock') { out.hour12 = !!o.hour12; out.seconds = !!o.seconds; out.date = o.date !== false; }
  if (type === 'media') { out.art = o.art !== false; out.controls = o.controls !== false; }
  if (type === 'label') { out.text = str(o.text, 80); out.size = int(o.size, 1, 6, 3); }
  if (type === 'deck') {
    out.cols = int(o.cols, 1, 10, 4);
    const pages = (Array.isArray(o.pages) ? o.pages : []).slice(0, 12).map((p) => ({
      name: str(p && p.name, 24) || 'Page',
      buttons: (Array.isArray(p && p.buttons) ? p.buttons : []).slice(0, 80).map(normButton),
    }));
    out.pages = pages.length ? pages : [{ name: 'Page 1', buttons: [] }];
  }
  return out;
}

function normLayoutSet(l) {
  l = l && typeof l === 'object' ? l : {};
  const cols = int(l.cols, 1, 48, 12), rows = int(l.rows, 1, 48, 6);
  const widgets = (Array.isArray(l.widgets) ? l.widgets : []).slice(0, 100)
    .filter((w) => w && WIDGET_TYPES.includes(w.type)).map((w) => {
      const ww = int(w.w, 1, cols, 1), hh = int(w.h, 1, rows, 1);
      return {
        id: typeof w.id === 'string' && /^[\w-]{1,40}$/.test(w.id) ? w.id : makeId(),
        type: w.type, w: ww, h: hh,
        x: int(w.x, 0, cols - ww, 0), y: int(w.y, 0, rows - hh, 0),
        opts: normOpts(w.type, w.opts),
      };
    });
  return { cols, rows, widgets };
}

function normLayout(l) {
  const base = defaultLayout();
  l = l && typeof l === 'object' ? l : base;
  let th = l.theme || {};
  // older versions shipped a blue-black / blue-white look: move those to the new warm palettes
  const legacyDark = th.bg === '#07090d' && th.card === '#11151c', legacyLight = th.bg === '#eef1f6' && th.card === '#ffffff';
  if (legacyDark) th = { mode: 'dark' };
  if (legacyLight) th = { mode: 'light', bg: '#f5f3ec', card: '#ffffff', text: '#211f1c', cpu: '#2563eb', gpu: '#6a9bf5' };
  const theme = {};
  for (const k of Object.keys(base.theme)) if (k !== 'mode') theme[k] = color(th[k]) || base.theme[k];
  theme.mode = th.mode === 'light' ? 'light' : 'dark';
  let profiles = (Array.isArray(l.profiles) ? l.profiles : []).slice(0, 20).map((p) => ({
    id: typeof p.id === 'string' && /^[\w-]{1,40}$/.test(p.id) ? p.id : makeId('p'),
    name: str(p.name, 30) || 'Profile',
    layouts: {
      landscape: normLayoutSet(p.layouts && p.layouts.landscape),
      portrait: normLayoutSet(p.layouts && p.layouts.portrait),
    },
  }));
  if (!profiles.length) profiles = base.profiles;
  const seen = new Set();
  for (const p of profiles) { while (seen.has(p.id)) p.id = makeId('p'); seen.add(p.id); }
  const active = profiles.some((p) => p.id === l.activeProfile) ? l.activeProfile : profiles[0].id;
  // one-time: older layouts get a Hibernate button next to Sleep on their Power page
  if (!l.hib) {
    for (const p of profiles) for (const set of Object.values(p.layouts)) for (const w of set.widgets) {
      if (w.type !== 'deck') continue;
      for (const pg of w.opts.pages || []) {
        if (!/^power$/i.test(pg.name)) continue;
        const si = pg.buttons.findIndex((b) => b.action && b.action.type === 'command' && /SetSuspendState/i.test(b.action.cmd || ''));
        if (si >= 0 && !pg.buttons.some((b) => b.action && /shutdown\s+\/h/i.test(b.action.cmd || '')))
          pg.buttons.splice(si + 1, 0, { label: 'Hibernate', icon: 'lucide:moon-star', action: { type: 'command', cmd: 'shutdown /h' }, confirm: true });
      }
    }
  }
  // one-time: split every grid row in two, so widgets can be half as tall (nothing moves or changes size on screen)
  if (!l.fine) {
    for (const p of profiles) for (const set of Object.values(p.layouts)) {
      if (set.rows * 2 > 48) continue;
      set.rows *= 2;
      for (const w of set.widgets) { w.y *= 2; w.h *= 2; }
    }
  }
  return { version: 1, hib: 1, fine: 1, activeProfile: active, theme, profiles };
}

/** Layout with all actions removed: this is all the device ever receives. */
function publicLayout(layout) {
  const copy = JSON.parse(JSON.stringify(layout));
  for (const p of copy.profiles) {
    for (const set of Object.values(p.layouts)) {
      for (const w of set.widgets) {
        if (w.type !== 'deck') continue;
        w.opts.pages.forEach((pg, pi) => pg.buttons.forEach((b, bi) => {
          b.id = `${w.id}:${pi}:${bi}`;
          delete b.action;
        }));
      }
    }
  }
  return copy;
}

function findAction(layout, id) {
  const [wid, pi, bi] = String(id).split(':');
  for (const p of layout.profiles) {
    for (const set of Object.values(p.layouts)) {
      const w = set.widgets.find((x) => x.id === wid && x.type === 'deck');
      const b = w && w.opts.pages[+pi] && w.opts.pages[+pi].buttons[+bi];
      if (b) return b.action;
    }
  }
  return null;
}

function sensorIds(layout) {
  const ids = new Set();
  for (const p of layout.profiles) for (const set of Object.values(p.layouts))
    for (const w of set.widgets) if (w.type === 'sensor' && w.opts.sensorId) ids.add(w.opts.sensorId);
  return ids;
}

class Store extends EventEmitter {
  constructor(dir) {
    super();
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.settingsFile = path.join(dir, 'settings.json');
    this.layoutFile = path.join(dir, 'layout.json');
    this.settings = this._load(this.settingsFile, (r) => ({ ...defaultSettings(), ...this._cleanSettings(r) }), defaultSettings());
    this.layout = this._load(this.layoutFile, normLayout, defaultLayout());
    this._write(this.settingsFile, this.settings);
    this._write(this.layoutFile, this.layout);
  }

  _load(file, norm, fallback) {
    try { return norm(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch {
      try { if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bad'); } catch {}
      return fallback;
    }
  }

  _write(file, data) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  }

  _cleanSettings(s) {
    s = s && typeof s === 'object' ? s : {};
    const out = {};
    if ('port' in s) out.port = int(s.port, 1024, 65535, 8765);
    if ('pin' in s) { const p = String(s.pin).replace(/\D/g, '').slice(0, 12); if (p.length >= 6) out.pin = p; }
    if ('interval' in s) out.interval = int(s.interval, 250, 10000, 1000);
    if ('lhmUrl' in s) out.lhmUrl = /^https?:\/\//.test(s.lhmUrl) || s.lhmUrl === '' ? str(s.lhmUrl, 300) : 'http://localhost:8085/data.json';
    if ('tempUnit' in s) out.tempUnit = s.tempUnit === 'F' ? 'F' : 'C';
    if ('clock' in s) out.clock = s.clock === '12' || s.clock === '24' ? s.clock : 'auto';
    if ('startWithWindows' in s) out.startWithWindows = !!s.startWithWindows;
    if ('closeToTray' in s) out.closeToTray = !!s.closeToTray;
    if ('tourSeen' in s) out.tourSeen = !!s.tourSeen;
    if ('showWhatsNew' in s) out.showWhatsNew = !!s.showWhatsNew;
    if ('lastSeenVersion' in s) out.lastSeenVersion = /^\d+(\.\d+){0,2}$/.test(String(s.lastSeenVersion)) ? String(s.lastSeenVersion) : '';
    if ('compactTabs' in s) out.compactTabs = !!s.compactTabs;
    return out;
  }

  updateSettings(patch) {
    const before = this.settings;
    this.settings = { ...before, ...this._cleanSettings(patch) };
    this._write(this.settingsFile, this.settings);
    this.emit('settings', this.settings, before);
    return this.settings;
  }

  setLayout(l) {
    this.layout = normLayout(l);
    this._write(this.layoutFile, this.layout);
    this.emit('layout', this.layout);
    return this.layout;
  }

  setActive(id) {
    if (this.layout.profiles.some((p) => p.id === id)) {
      this.layout.activeProfile = id;
      this._write(this.layoutFile, this.layout);
      this.emit('layout', this.layout);
    }
  }
}

module.exports = { Store, publicLayout, findAction, sensorIds };
