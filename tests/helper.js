'use strict';
const assert = require('assert');
const http = require('http');
const { Lhm, flattenHelper, summarize } = require('../src/lhm');

const payload = { app: 'AlunSensors', version: '1.1.2', admin: true, pawnio: true, sensors: [
  { hw: 'AMD Ryzen 7 7800X3D', hwType: 'Cpu', type: 'Temperature', name: 'Core (Tctl/Tdie)', value: 58.5, unit: '°C' },
  { hw: 'AMD Ryzen 7 7800X3D', hwType: 'Cpu', type: 'Power', name: 'Package', value: 61.2, unit: 'W' },
  { hw: 'AMD Ryzen 7 7800X3D', hwType: 'Cpu', type: 'Clock', name: 'Core #1', value: 4800, unit: 'MHz' },
  { hw: 'NVIDIA GeForce RTX 4070', hwType: 'GpuNvidia', type: 'Temperature', name: 'GPU Core', value: 51, unit: '°C' },
  { hw: 'NVIDIA GeForce RTX 4070', hwType: 'GpuNvidia', type: 'Load', name: 'GPU Core', value: 12, unit: '%' },
  { hw: 'Ethernet', hwType: 'Network', type: 'Throughput', name: 'Download Speed', value: 2048, unit: 'B/s' },
  { hw: 'Ethernet', hwType: 'Network', type: 'Throughput', name: 'Upload Speed', value: 512, unit: 'B/s' },
  { hw: 'Cooler Master AIO', hwType: 'Cooler', type: 'Fan', name: 'Pump', value: 2650, unit: 'RPM' },
] };

(async () => {
  const e = flattenHelper(payload);
  assert.strictEqual(e.length, 8);
  const s = summarize(e);
  assert.strictEqual(s.cpu.temp, 58.5);
  assert.strictEqual(s.cpu.power, 61.2);
  assert.strictEqual(s.gpu.temp, 51);
  assert.strictEqual(s.gpu.load, 12);
  assert.strictEqual(s.net.down, 2048);

  const srv = http.createServer((q, r) => { r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify(payload)); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const lhm = new Lhm(() => '', () => `http://127.0.0.1:${port}`);
  await lhm.poll();
  assert.strictEqual(lhm.source, 'helper');
  assert.ok(lhm.ok && lhm.helper.admin && lhm.helper.pawnio);
  assert.ok(lhm.sensor('Cooler Master AIO / Fan / Pump'));
  srv.close();
  await lhm.poll(); // one missed answer: the helper still counts as running (it may just be busy)
  assert.ok(lhm.ok && lhm.helper, 'a single missed answer is not "helper gone"');
  lhm.helperSeen = Date.now() - 16000; // ...but not after 15 s of silence
  await lhm.poll();
  assert.strictEqual(lhm.ok, false);
  assert.strictEqual(lhm.helper, null);

  // a helper that should be running and stops answering is restarted; one the user stopped is left alone
  const { Helper } = require('../src/helper');
  const calls = [];
  const fake = { helper: null, poll: async () => {} };
  const h = new Helper(fake);
  h.runTask = async () => { calls.push('run'); fake.helper = {}; return true; };
  h.endTask = async () => { calls.push('end'); return true; };
  assert.strictEqual(await h.check(), false, 'never started: nothing to restart');
  await h.start(); fake.helper = null; calls.length = 0; // it died
  assert.strictEqual(await h.check(), true);
  assert.deepStrictEqual(calls, ['end', 'run']);
  await h.stop(); fake.helper = null; calls.length = 0;
  assert.strictEqual(await h.check(), false);
  assert.deepStrictEqual(calls, [], 'stopped by the user');

  // the elevated helper lives where only administrators can change it, and its scripts are valid PowerShell
  const { _test } = require('../src/helper');
  const pf = String(process.env.ProgramFiles || 'C:\\Program Files').toLowerCase();
  assert.ok(_test.installDir().toLowerCase().startsWith(pf), 'helper installs under Program Files');
  if (process.platform === 'win32') {
    const scripts = {
      install: _test.installScript({ src: "C:\\a b\\it's.exe", dir: _test.installDir(), user: 'PC\\me', notices: 'C:\\n' }),
      remove: _test.removeScript(_test.installDir()),
    };
    for (const [name, s] of Object.entries(scripts)) {
      assert.ok(s.includes("'C:\\a b\\it''s.exe'") || name !== 'install', 'paths are quoted for PowerShell');
      const enc = Buffer.from(s, 'utf16le').toString('base64');
      const parse = `$t=$null; $e=$null; [void][System.Management.Automation.Language.Parser]::ParseInput([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${enc}')), [ref]$t, [ref]$e); $e.Count`;
      const r = require('child_process').spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', parse], { encoding: 'utf8', windowsHide: true });
      assert.strictEqual(r.stdout.trim(), '0', `${name} script has PowerShell syntax errors: ${r.stdout}${r.stderr}`);
    }
  }
  console.log('HELPER TESTS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
