'use strict';
// Runs on a real Mac in CI: installs a copy of the freshly built app, "publishes" the built zip as a newer version, and
// checks the updater really downloads, unpacks, verifies and swaps it in, with Apple's own tools.
//   node tests/mac-e2e.js dist/Alun-<version>-mac-<arch>.zip
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const U = require('../src/mac/update');

(async () => {
  assert.strictEqual(process.platform, 'darwin', 'this test needs a Mac');
  const zip = path.resolve(process.argv[2] || '');
  assert(fs.existsSync(zip), 'pass the built zip');
  const bytes = fs.readFileSync(zip);
  const arch = /-mac-(arm64|x64)\.zip$/.exec(zip)[1];

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alun-e2e-'));
  const apps = path.join(root, 'Applications'); fs.mkdirSync(apps);
  const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); assert.strictEqual(r.status, 0, `${cmd} ${args.join(' ')}: ${r.stderr}`); return r.stdout; };

  // the "installed" app, with one file taken away so we can tell when it has been replaced by the new one
  run('/usr/bin/ditto', ['-x', '-k', zip, apps]);
  const app = path.join(apps, 'Alun.app');
  const marker = path.join(app, 'Contents', 'Resources', 'licenses', 'Lucide-ISC.txt');
  assert(fs.existsSync(marker)); fs.rmSync(marker);

  const manifest = { version: '99.0.0', files: { [arch]: { name: `Alun-99.0.0-mac-${arch}.zip`, sha512: crypto.createHash('sha512').update(bytes).digest('base64'), size: bytes.length } } };
  const fakeFetch = async (url) => (url.endsWith('mac-update.json')
    ? new Response(JSON.stringify(manifest))
    : new Response(bytes, { headers: { 'content-length': String(bytes.length) } }));

  const states = [];
  const u = new U.MacUpdater({ version: '1.0.0', arch, execPath: path.join(app, 'Contents', 'MacOS', 'Alun'), fetch: fakeFetch, onState: (p) => states.push(p.state) });
  assert.strictEqual(u.where().ok, true, 'a folder you own is updatable');
  await u.check();
  assert.strictEqual(states[states.length - 1], 'ready', 'update did not become ready: ' + JSON.stringify(states));
  assert(fs.existsSync(path.join(u.staged, 'Contents', 'MacOS')), 'the new app was not unpacked');
  console.log('downloaded, unpacked and verified:', states.join(' > '));

  // run the real swap script once a short-lived "Alun" process has exited
  const sleeper = spawn('sleep', ['1'], { stdio: 'ignore' });
  const script = U.swapScript({ pid: sleeper.pid, app, staged: u.staged, stageDir: u.stageDir, relaunch: false });
  // asynchronously: a blocked parent never reaps the sleeper, and a not-yet-reaped process still answers `kill -0`
  const swap = spawn('/bin/sh', ['-c', script], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; swap.stderr.on('data', (d) => { err += d; });
  const code = await new Promise((resolve) => { const t = setTimeout(() => { swap.kill(); resolve('timeout'); }, 60000); swap.on('close', (c) => { clearTimeout(t); resolve(c); }); });
  assert.strictEqual(code, 0, 'swap script failed: ' + code + ' ' + err);

  assert(fs.existsSync(marker), 'the app was not replaced');
  assert(!fs.existsSync(app + '.alun-old'), 'the old copy was left behind');
  assert(!fs.existsSync(u.stageDir), 'the staging folder was left behind');
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  const attrs = run('/usr/bin/xattr', ['-l', app]);
  assert(!/com\.apple\.quarantine/.test(attrs), 'the updated app is marked as downloaded from the internet');
  fs.rmSync(root, { recursive: true, force: true });
  console.log('MAC UPDATE END-TO-END PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
