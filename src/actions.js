'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { IS_WIN, IS_MAC } = require('./platform');
const mac = IS_MAC ? require('./mac/keys') : null;
const { runOsa } = IS_MAC ? require('./mac/osa') : {};

// name -> [virtual-key code, extended-key flag]
const VK = {
  ctrl: [0x11, 0], control: [0x11, 0], shift: [0x10, 0], alt: [0x12, 0],
  win: [0x5b, 1], cmd: [0x5b, 1], super: [0x5b, 1], meta: [0x5b, 1],
  enter: [0x0d, 0], return: [0x0d, 0], esc: [0x1b, 0], escape: [0x1b, 0], tab: [0x09, 0], space: [0x20, 0],
  backspace: [0x08, 0], delete: [0x2e, 1], insert: [0x2d, 1],
  up: [0x26, 1], down: [0x28, 1], left: [0x25, 1], right: [0x27, 1],
  home: [0x24, 1], end: [0x23, 1], pageup: [0x21, 1], pagedown: [0x22, 1],
  printscreen: [0x2c, 1], prtsc: [0x2c, 1], capslock: [0x14, 0],
  play_pause: [0xb3, 0], next: [0xb0, 0], prev: [0xb1, 0], stop: [0xb2, 0],
  vol_up: [0xaf, 0], vol_down: [0xae, 0], mute: [0xad, 0],
  ',': [0xbc, 0], '.': [0xbe, 0], '/': [0xbf, 0], ';': [0xba, 0], "'": [0xde, 0], '[': [0xdb, 0],
  ']': [0xdd, 0], '\\': [0xdc, 0], '-': [0xbd, 0], '=': [0xbb, 0], '`': [0xc0, 0],
};

function parseCombo(combo) {
  const names = String(combo || '').split('+').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!names.length) throw new Error('no keys set');
  return names.map((n) => {
    if (VK[n]) return VK[n];
    if (/^f([1-9]|1\d|2[0-4])$/.test(n)) return [0x70 + parseInt(n.slice(1), 10) - 1, 0];
    if (/^[a-z]$/.test(n)) return [n.toUpperCase().charCodeAt(0), 0];
    if (/^[0-9]$/.test(n)) return [n.charCodeAt(0), 0];
    throw new Error(`unknown key "${n}"`);
  });
}

const escapeSendKeys = (t) => t.replace(/[+^%~(){}[\]]/g, (c) => `{${c}}`);

class Actions {
  constructor() {
    this.proc = null;
    this.queue = [];
    this.buf = '';
    this.scriptPath = null;
  }

  _ensureHelper() {
    if (this.proc) return;
    if (!IS_WIN) throw new Error('Key presses are only supported on Windows and macOS');
    if (!this.scriptPath) {
      this.scriptPath = path.join(os.tmpdir(), 'alun-keys.ps1');
      fs.writeFileSync(this.scriptPath, fs.readFileSync(path.join(__dirname, 'keys.ps1'), 'utf8'));
    }
    const p = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = p;
    this.buf = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (line === 'ready') continue;
        const job = this.queue.shift();
        if (job) { clearTimeout(job.timer); line.startsWith('err') ? job.reject(new Error(line.slice(4) || 'failed')) : job.resolve(); }
      }
    });
    p.stderr.on('data', () => {});
    p.stdin.on('error', () => {}); // the helper died mid-write: 'exit' reports it, an unhandled stream error would crash Alun
    const fail = (msg) => {
      this.proc = null;
      this.queue.splice(0).forEach((j) => { clearTimeout(j.timer); j.reject(new Error(msg)); });
    };
    p.on('exit', () => fail('key helper stopped'));
    p.on('error', (e) => fail(e.message));
  }

  _send(line) {
    return new Promise((resolve, reject) => {
      try { this._ensureHelper(); } catch (e) { return reject(e); }
      // a timed-out job must leave the queue, or the helper's late answer would be handed to the next press
      const job = { resolve, reject, timer: setTimeout(() => { const i = this.queue.indexOf(job); if (i >= 0) this.queue.splice(i, 1); reject(new Error('timed out')); }, 6000) };
      this.queue.push(job);
      try { this.proc.stdin.write(line + '\n'); } catch (e) { const i = this.queue.indexOf(job); if (i >= 0) this.queue.splice(i, 1); clearTimeout(job.timer); reject(e); }
    });
  }

  keys(combo) {
    if (IS_MAC) {
      const app = mac.appForCombo(combo); // Mission Control, Screenshot: open the app, which needs no permission
      if (app) return this._detached('open', ['-a', app]);
      return runOsa(mac.keyScript(combo)).then(() => {});
    }
    const codes = parseCombo(combo);
    return this._send('K ' + codes.map(([vk, ext]) => `${vk}:${ext}`).join(','));
  }

  /**
   * Start a program and let it go. `hidden`: a console program (cmd.exe, a shell command) that must not flash a window.
   * On Windows a *detached* console program always shows a window, even with windowsHide, so hidden ones are started
   * as plain children instead; what cmd.exe itself starts (an app, shutdown...) is not tied to Alun either way.
   */
  _detached(cmd, args, opts = {}) {
    const { hidden, ...rest } = opts;
    return new Promise((resolve, reject) => {
      const c = spawn(cmd, args, { detached: !(IS_WIN && hidden), stdio: 'ignore', windowsHide: true, ...rest });
      c.once('error', reject);
      c.once('spawn', () => { c.unref(); resolve(); });
    });
  }

  /** Launch an app by name or path (calc.exe, notepad, C:\\Apps\\x.exe, shortcuts, ms-settings:...) like Win+R would. */
  _start(target) {
    if (IS_MAC) {
      const t = String(target);
      if (t.startsWith('-')) throw new Error('that is not an app or file');
      // "Calculator" or "Safari" is an app's name; anything with a slash is a path to open
      return /^[\w.+ -]+$/.test(t) ? this._detached('open', ['-a', t]) : this._detached('open', [t]);
    }
    if (!IS_WIN) return this._open(target);
    const t = String(target).replace(/["\r\n]/g, '');
    return this._detached('cmd.exe', ['/d', '/s', '/c', `start "" "${t}"`], { windowsVerbatimArguments: true, hidden: true });
  }

  _open(target) {
    if (IS_MAC && String(target).startsWith('-')) throw new Error('that is not a website or file');
    if (IS_WIN) return this._detached('explorer.exe', [target], { windowsHide: false });
    return this._detached(process.platform === 'darwin' ? 'open' : 'xdg-open', [target]);
  }

  async run(a) {
    switch (a && a.type) {
      case 'hotkey': return this.keys(a.keys);
      case 'media':
        if (IS_MAC && a.key in mac.NX) return require('./mac/media').pressMediaButton(a.key);
        return IS_MAC ? runOsa(mac.mediaScript(a.key)).then(() => {}) : this.keys(a.key);
      case 'text': {
        if (!a.text) throw new Error('no text set');
        if (IS_MAC) return runOsa(mac.textScript(a.text)).then(() => {});
        return this._send('T ' + Buffer.from(escapeSendKeys(a.text), 'utf8').toString('base64'));
      }
      case 'url':
        if (!/^https?:\/\//i.test(a.url || '')) throw new Error('URL must start with http:// or https://');
        return this._open(a.url);
      case 'launch':
        if (!a.target) throw new Error('no target set');
        if (IS_MAC && a.args && a.args.length && /\.app\/?$/.test(a.target)) return this._detached('open', ['-n', '-a', a.target, '--args', ...a.args]);
        return a.args && a.args.length ? this._detached(a.target, a.args, { windowsHide: false }) : this._start(a.target);
      case 'command':
        if (!a.cmd) throw new Error('no command set');
        return this._detached(a.cmd, [], { shell: true, hidden: true });
      case 'lock':
        if (IS_MAC) return runOsa(mac.lockScript()).then(() => {});
        if (!IS_WIN) throw new Error('Lock is only supported on Windows and macOS');
        return this._detached('rundll32.exe', ['user32.dll,LockWorkStation']);
      default: throw new Error('unknown action type');
    }
  }

  close() {
    const p = this.proc; this.proc = null;
    if (!p) return;
    try { if (IS_WIN && p.pid) spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true, timeout: 3000 }); } catch {}
    try { p.kill(); } catch {}
  }
}

module.exports = { Actions, parseCombo };
