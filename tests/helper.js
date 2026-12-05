'use strict';
const assert = require('assert');
const http = require('http');
const { Lhm, flattenHelper, summarize } = require('../src/lhm');

const payload = { app: 'SinusSensors', version: '1.1.0', admin: true, pawnio: true, sensors: [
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
  await lhm.poll(); // helper gone, no fallback url
  assert.strictEqual(lhm.ok, false);
  assert.strictEqual(lhm.helper, null);
  console.log('HELPER TESTS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
