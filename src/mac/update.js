'use strict';
/* Updates for the Mac app, without Apple's paid developer certificate.

   The usual updater (electron-updater) refuses to update a Mac app that is not signed with a paid Apple certificate, so
   Alun does it itself, the same way it would by hand:
     1. read mac-update.json from the newest GitHub Release (a version number plus a checksum for each download),
     2. download the zip for this Mac's chip and check its checksum,
     3. unpack it next to the installed app, and check the copy is intact,
     4. when Alun quits, swap the new app in and open it.
   Files that Alun downloads itself are not marked "downloaded from the internet" by macOS, so the Gatekeeper warning that
   an unsigned app gets after a browser download does not appear again for updates. That warning only has to be cleared
   once, on first install (see the README). */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { execFile, spawn } = require('child_process');

const REPO = 'saishnu25/Alun';
const MANIFEST_URL = `https://github.com/${REPO}/releases/latest/download/mac-update.json`;
const FILE_RE = /^Alun-\d+\.\d+\.\d+(?:-[\w.]+)?-mac-(arm64)\.zip$/; // Apple Silicon only
const STAGE_PREFIX = '.Alun-update-';

const parts = (v) => String(v || '').split(/[.-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0);
function cmpVersion(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** The manifest's entry for this chip, or null. The file name is checked so a bad manifest cannot point anywhere odd. */
function pickFile(manifest, arch) {
  const f = manifest && manifest.files && manifest.files[arch];
  if (!f || typeof f.name !== 'string' || !FILE_RE.test(f.name) || !f.name.includes(`-mac-${arch}.`)) return null;
  if (typeof f.sha512 !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(f.sha512)) return null;
  if (!/^\d+\.\d+\.\d+/.test(String(manifest.version || ''))) return null;
  return {
    name: f.name, sha512: f.sha512, size: Number(f.size) || 0,
    url: `https://github.com/${REPO}/releases/download/v${manifest.version}/${f.name}`,
  };
}

/** /Applications/Alun.app/Contents/MacOS/Alun -> /Applications/Alun.app (null when not running from an app bundle). */
function bundlePath(execPath) {
  const m = /^(.*\.app)\/Contents\/MacOS\/[^/]+$/.exec(String(execPath || ''));
  return m ? m[1] : null;
}

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** The shell script that waits for Alun to quit, swaps the new app in (undoing it if that fails) and reopens Alun. */
function swapScript({ pid, app, staged, stageDir, relaunch = true }) {
  return [
    '#!/bin/sh',
    `APP=${shq(app)}`, `NEW=${shq(staged)}`, `STAGE=${shq(stageDir)}`, 'OLD="$APP.alun-old"',
    'i=0',
    `while kill -0 ${Number(pid)} 2>/dev/null && [ $i -lt 120 ]; do sleep 0.5; i=$((i+1)); done`,
    'rm -rf "$OLD"',
    'if mv "$APP" "$OLD"; then',
    '  if mv "$NEW" "$APP"; then rm -rf "$OLD" "$STAGE"; else mv "$OLD" "$APP"; fi',
    'fi',
    '/usr/bin/xattr -cr "$APP" 2>/dev/null',
    ...(relaunch ? ['/usr/bin/open "$APP"'] : []),
    '',
  ].join('\n');
}

const run = (cmd, args, timeout = 120000) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout, maxBuffer: 4e6 }, (err, out, errOut) => (err ? reject(new Error(String(errOut || err.message).trim().split('\n')[0])) : resolve(out)));
});

class MacUpdater {
  /**
   * @param {object} o version, arch, execPath, onState(patch); fetch / exec / tmpDir are only replaced by tests
   */
  constructor({ version, arch = process.arch, execPath = process.execPath, onState = () => {}, fetch: f = globalThis.fetch, exec = run, tmpDir = os.tmpdir() } = {}) {
    Object.assign(this, { version, arch, execPath, onState, fetchFn: f, exec, tmpDir });
    this.app = bundlePath(execPath);
    this.staged = null; this.stageDir = null; this.busy = false;
  }

  /** Whether an update can be put in place from where Alun is running. */
  where() {
    if (!this.app) return { ok: false, reason: 'Alun is not running from an app bundle.' };
    if (/\/AppTranslocation\//.test(this.app) || /^\/Volumes\//.test(this.app)) return { ok: false, reason: 'Move Alun into your Applications folder and open it from there, then it can update itself.' };
    try { fs.accessSync(path.dirname(this.app), fs.constants.W_OK); } catch {
      return { ok: false, reason: `Alun cannot change ${path.dirname(this.app)}. Move it to your Applications folder (or a folder you own) so it can update itself.` };
    }
    return { ok: true };
  }

  /** Leftovers from an earlier update that did not finish. */
  cleanup() {
    if (!this.app) return;
    const dir = path.dirname(this.app);
    try { for (const n of fs.readdirSync(dir)) if (n.startsWith(STAGE_PREFIX)) fs.rmSync(path.join(dir, n), { recursive: true, force: true }); } catch {}
    try { fs.rmSync(this.app + '.alun-old', { recursive: true, force: true }); } catch {}
  }

  async check() {
    if (this.busy) return;
    this.busy = true;
    this.onState({ state: 'checking', error: '' });
    try {
      if (this.arch !== 'arm64') throw new Error('Alun is made for Apple Silicon Macs (M1 and newer) and has no updates for Intel Macs.');
      const w = this.where();
      if (!w.ok) throw new Error(w.reason);
      this.cleanup();
      const res = await this.fetchFn(MANIFEST_URL, { signal: AbortSignal.timeout(20000), headers: { accept: 'application/json' } });
      if (res.status === 404) return this.onState({ state: 'uptodate', latest: this.version }); // no Mac release published yet
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      const manifest = await res.json();
      const file = pickFile(manifest, this.arch);
      if (!file) throw new Error('the update information is not valid for this Mac');
      if (cmpVersion(manifest.version, this.version) <= 0) return this.onState({ state: 'uptodate', latest: manifest.version });
      this.onState({ state: 'downloading', latest: manifest.version, percent: 0 });
      await this._download(file, manifest.version);
      this.onState({ state: 'ready', latest: manifest.version, percent: 100 });
    } catch (e) {
      this.onState({ state: 'error', error: String((e && e.message) || e).slice(0, 200) });
    } finally { this.busy = false; }
  }

  async _download(file, version) {
    const zip = path.join(this.tmpDir, `alun-update-${version}-${process.pid}.zip`);
    const stageDir = path.join(path.dirname(this.app), `${STAGE_PREFIX}${version}`);
    try {
      const res = await this.fetchFn(file.url, { signal: AbortSignal.timeout(15 * 60 * 1000) });
      if (!res.ok || !res.body) throw new Error(`download failed (${res.status})`);
      const total = Number(res.headers.get('content-length')) || file.size || 0;
      const hash = crypto.createHash('sha512');
      let got = 0, lastPct = -1;
      const meter = new Transform({
        transform: (chunk, _enc, cb) => {
          hash.update(chunk); got += chunk.length;
          const pct = total ? Math.min(99, Math.floor((got / total) * 100)) : 0;
          if (pct !== lastPct) { lastPct = pct; this.onState({ state: 'downloading', latest: version, percent: pct }); }
          cb(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body), meter, fs.createWriteStream(zip));
      if (hash.digest('base64') !== file.sha512) throw new Error('the download did not match its checksum, so it was thrown away');

      fs.rmSync(stageDir, { recursive: true, force: true });
      fs.mkdirSync(stageDir, { recursive: true });
      await this.exec('/usr/bin/ditto', ['-x', '-k', zip, stageDir]);
      const staged = path.join(stageDir, path.basename(this.app));
      if (!fs.existsSync(path.join(staged, 'Contents', 'MacOS'))) throw new Error('the update did not contain the app');
      await this.exec('/usr/bin/xattr', ['-cr', staged]).catch(() => {});
      await this.exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', staged]); // catches a damaged copy before it replaces a good one
      this.staged = staged; this.stageDir = stageDir;
    } catch (e) {
      fs.rmSync(stageDir, { recursive: true, force: true });
      throw e;
    } finally { try { fs.rmSync(zip, { force: true }); } catch {} }
  }

  /** Starts the swap (it waits for this process to quit first). `relaunch`: open the new version afterwards. */
  install({ relaunch = true } = {}) {
    if (!this.staged || !this.app) return false;
    const script = swapScript({ pid: process.pid, app: this.app, staged: this.staged, stageDir: this.stageDir, relaunch });
    const child = spawn('/bin/sh', ['-c', script], { detached: true, stdio: 'ignore' });
    child.unref();
    return true;
  }
}

module.exports = { MacUpdater, cmpVersion, pickFile, bundlePath, swapScript, MANIFEST_URL, FILE_RE };
