'use strict';
/* "Now playing" for the Media player widget: what is playing on this PC, its position, cover art, and the
   skip / play-pause / seek controls. On Windows it reads the same system media session the volume flyout uses
   (Spotify, browsers, Windows Media Player and most players show up there), through a small PowerShell process
   that Alun runs only while a Media player widget exists on a layout and a device is connected. */
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { IS_WIN, IS_MAC } = require('./platform');
const COMMANDS = ['toggle', 'next', 'prev'];

/** "Spotify.exe" -> "Spotify", "Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic" -> "ZuneMusic" */
function friendlyApp(id) {
  let s = String(id || '');
  if (s.includes('!')) s = s.split('!').pop();
  s = s.replace(/\.exe$/i, '');
  const parts = s.split('.');
  s = parts[parts.length - 1] || s;
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** Whatever the reader sent, as the small object devices get (or null when nothing is playing). */
function cleanState(m) {
  if (!m || typeof m !== 'object' || (!m.title && !m.artist)) return null;
  const status = m.status === 'playing' || m.status === 'paused' ? m.status : 'stopped';
  const dur = Math.max(0, num(m.dur)), pos = Math.min(dur || Infinity, Math.max(0, num(m.pos)));
  return {
    key: String(m.key || ''), app: friendlyApp(m.app),
    title: String(m.title || '').slice(0, 200), artist: String(m.artist || '').slice(0, 200), album: String(m.album || '').slice(0, 200),
    status, pos: Math.round(pos), dur: Math.round(dur), rate: num(m.rate, 1) > 0 ? num(m.rate, 1) : 1,
    seek: !!m.seek && dur > 0, prev: !!m.prev, next: !!m.next, toggle: m.toggle !== false,
  };
}

/** Reads the Windows media session through media.ps1. One line out, one line back. */
class WindowsProvider {
  constructor() { this.proc = null; this.queue = []; this.buf = ''; this.scriptPath = null; this.ready = false; }

  get available() { return IS_WIN; }

  _ensure() {
    if (this.proc) return;
    if (!IS_WIN) throw Object.assign(new Error('Media is only supported on Windows'), { unsupported: true });
    if (!this.scriptPath) {
      this.scriptPath = path.join(os.tmpdir(), 'alun-media.ps1');
      fs.writeFileSync(this.scriptPath, fs.readFileSync(path.join(__dirname, 'media.ps1'), 'utf8'));
    }
    const p = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = p; this.buf = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (line === 'ready') continue;
        if (line === 'unsupported') { this._fail('This version of Windows has no media session support', true); continue; }
        const job = this.queue.shift();
        if (!job) continue;
        clearTimeout(job.timer);
        if (line.startsWith('ok')) {
          try { job.resolve(line.length > 3 ? JSON.parse(line.slice(3)) : null); } catch { job.resolve(null); }
        } else job.reject(new Error(line.slice(4) || 'failed'));
      }
    });
    p.stderr.on('data', () => {});
    p.on('exit', () => { if (this.proc === p) this._fail('media reader stopped'); });
    p.on('error', (e) => { if (this.proc === p) this._fail(e.message); });
  }

  _fail(msg, unsupported = false) {
    const p = this.proc; this.proc = null;
    if (p) { try { p.kill(); } catch {} }
    this.queue.splice(0).forEach((j) => { clearTimeout(j.timer); j.reject(Object.assign(new Error(msg), { unsupported })); });
  }

  _send(line, timeout = 8000) {
    return new Promise((resolve, reject) => {
      try { this._ensure(); } catch (e) { return reject(e); }
      const job = { resolve, reject, timer: setTimeout(() => { const i = this.queue.indexOf(job); if (i >= 0) this.queue.splice(i, 1); reject(new Error('timed out')); }, timeout) };
      this.queue.push(job);
      this.proc.stdin.write(line + '\n');
    });
  }

  poll() { return this._send('P'); }
  art() { return this._send('A'); }
  control(cmd) { return this._send('C ' + cmd); }
  seek(ms) { return this._send('S ' + Math.round(ms)); }

  close() {
    const p = this.proc; this.proc = null;
    this.queue.splice(0).forEach((j) => { clearTimeout(j.timer); j.reject(new Error('closed')); });
    if (!p) return;
    try { if (IS_WIN && p.pid) spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true, timeout: 3000 }); } catch {}
    try { p.kill(); } catch {}
  }
}

class Media {
  /** @param provider something with poll() art() control(cmd) seek(ms) close() and `available` (tests pass a fake one) */
  constructor({ provider, every = 1000 } = {}) {
    this.provider = provider || (IS_MAC ? new (require('./mac/media').MacProvider)() : new WindowsProvider());
    this.every = every;
    this.wanted = false;
    this.supported = this.provider.available !== false;
    this.state = null;
    this.art = { key: null, data: null, v: 0 };
    this.artError = null;
    this._gen = 0; this._timer = null; this._busy = false; this._artTries = 0;
  }

  /** Reading starts when a Media player widget is on a layout and a device is watching, and stops when not. */
  setWanted(on) {
    on = !!on;
    if (on === this.wanted) return;
    this.wanted = on;
    if (on) this._start(); else this._stop();
  }

  _start() {
    if (this.provider.available === false) { this.supported = false; return; }
    const gen = ++this._gen;
    const run = async () => {
      if (gen !== this._gen) return;
      await this.refresh();
      if (gen === this._gen && this.supported) this._timer = setTimeout(run, this.every);
    };
    this.supported = true;
    run();
  }

  _stop() {
    this._gen++; clearTimeout(this._timer); this._timer = null;
    this.state = null;
    try { this.provider.close(); } catch {}
  }

  snapshot() { return this.wanted ? this.state : null; }

  /** The cover-art message devices get, or null while there is none to send. */
  artMessage() { return this.art.v ? { v: this.art.v, msg: { t: 'media-art', key: this.art.key, art: this.art.data } } : null; }

  async refresh() {
    if (this._busy) return;
    this._busy = true;
    try {
      const m = cleanState(await this.provider.poll());
      if (!this.wanted) return;
      this.state = m;
      const key = m ? m.key : null;
      if (m && key !== this.art.key) { this.art = { key, data: null, v: this.art.v + 1 }; this._artTries = 0; }
      // the cover can arrive a moment after the track changes, so try a few times
      if (m && this.art.key === key && !this.art.data && this._artTries < 5) {
        this._artTries++;
        let r = null;
        try { r = await this.provider.art(); this.artError = null; } catch (e) { this.artError = e.message; }
        if (r && typeof r === 'object') {
          if (r.data && /^image\/(jpeg|png|gif|webp|bmp)$/i.test(r.mime || '') && /^[A-Za-z0-9+/=]+$/.test(r.data) && this.wanted && this.art.key === key) {
            this.art = { key, data: `data:${r.mime.toLowerCase()};base64,${r.data}`, v: this.art.v + 1 };
            this.artError = null;
          } else if (r.err) this.artError = String(r.err).slice(0, 200);
        }
        if (this.artError && this._artTries === 5) console.log('[media] no cover art:', this.artError);
      }
    } catch (e) {
      this.state = null;
      if (e && e.unsupported) { this.supported = false; this._gen++; clearTimeout(this._timer); }
    } finally { this._busy = false; }
  }

  /** A command from a device: { cmd: 'toggle' | 'next' | 'prev' } or { cmd: 'seek', ms }. Anything else is ignored. */
  async command(m) {
    if (!this.wanted || !m || typeof m !== 'object') return false;
    if (COMMANDS.includes(m.cmd)) await this.provider.control(m.cmd);
    else if (m.cmd === 'seek') {
      const ms = Number(m.ms);
      if (!Number.isFinite(ms) || ms < 0 || !this.state || !this.state.seek) return false;
      await this.provider.seek(Math.min(ms, this.state.dur));
    } else return false;
    setTimeout(() => { if (this.wanted) this.refresh(); }, 250); // show the result without waiting for the next poll
    return true;
  }

  close() { this.wanted = false; this._stop(); }
}

module.exports = { Media, friendlyApp, cleanState };
