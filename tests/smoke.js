'use strict';
// Headless smoke test: node tests/smoke.js
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
process.env.ALUN_NO_HELPER = '1';
const { createApp } = require('../src/app');
const { parseCombo } = require('../src/actions');
const { flatten, summarize } = require('../src/lhm');
const { friendlyApp, cleanState } = require('../src/media');

const LHM = { Text: 'Sensor', Children: [{ Text: 'DESKTOP', ImageURL: 'images_icon/computer.png', Children: [
  { Text: 'AMD Ryzen 7 7800X3D', ImageURL: 'images_icon/cpu.png', Children: [
    { Text: 'Temperatures', Children: [{ Text: 'Core (Tctl/Tdie)', Value: '58.5 °C', Children: [] }, { Text: 'CCD1 (Tdie)', Value: '52.0 °C', Children: [] }] },
    { Text: 'Powers', Children: [{ Text: 'Package', Value: '41.2 W', Children: [] }] },
    { Text: 'Clocks', Children: [{ Text: 'Core #1', Value: '4800 MHz', Children: [] }, { Text: 'Core #2', Value: '5000 MHz', Children: [] }] }] },
  { Text: 'AMD Radeon(TM) Graphics', ImageURL: 'images_icon/ati.png', Children: [{ Text: 'Temperatures', Children: [{ Text: 'GPU Core', Value: '40.0 °C', Children: [] }] }] },
  { Text: 'AMD Radeon RX 7800 XT', ImageURL: 'images_icon/ati.png', Children: [
    { Text: 'Temperatures', Children: [{ Text: 'GPU Core', Value: '61.0 °C', Children: [] }] },
    { Text: 'Load', Children: [{ Text: 'GPU Core', Value: '37.0 %', Children: [] }] },
    { Text: 'Data', Children: [{ Text: 'GPU Memory Used', Value: '4.5 GB', Children: [] }, { Text: 'GPU Memory Total', Value: '16.0 GB', Children: [] }] }] },
  { Text: 'Cooler Master AIO', ImageURL: 'images_icon/chip.png', Children: [{ Text: 'Fans', Children: [{ Text: 'Pump', Value: '2650 RPM', Children: [] }] }] },
  { Text: 'Samsung SSD', ImageURL: 'images_icon/hdd.png', Children: [{ Text: 'Throughput', Children: [{ Text: 'Read Rate', Value: '1.5 MB/s', Children: [] }, { Text: 'Write Rate', Value: '512 KB/s', Children: [] }] }] },
  { Text: 'Ethernet', ImageURL: 'images_icon/nic.png', Children: [{ Text: 'Throughput', Children: [{ Text: 'Upload Speed', Value: '100 KB/s', Children: [] }, { Text: 'Download Speed', Value: '2.0 MB/s', Children: [] }] }] },
]}] };

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function openWs(port, q) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?${q}`);
    const msgs = [];
    ws.on('message', (d) => msgs.push(JSON.parse(d)));
    ws.on('open', () => resolve({ ws, msgs }));
    ws.on('error', reject);
  });
}
const until = async (fn, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await wait(50); } throw new Error('timeout'); };

(async () => {
  // --- unit: key combos
  assert.deepStrictEqual(parseCombo('ctrl+shift+esc'), [[0x11, 0], [0x10, 0], [0x1b, 0]]);
  assert.deepStrictEqual(parseCombo('ctrl+alt+f13'), [[0x11, 0], [0x12, 0], [0x7c, 0]]);
  assert.throws(() => parseCombo('ctrl+bogus'));

  // --- unit: LHM parsing
  const flat = flatten(LHM);
  const sum = summarize(flat);
  assert.strictEqual(sum.cpu.temp, 58.5); assert.strictEqual(sum.cpu.power, 41.2); assert.strictEqual(sum.cpu.freq, 4900);
  assert.ok(sum.gpu.name.includes('7800 XT')); assert.strictEqual(sum.gpu.temp, 61); assert.strictEqual(sum.gpu.load, 37);
  assert.strictEqual(Math.round(sum.gpu.mem_total / 2 ** 30), 16);
  assert.strictEqual(sum.net.down, 2 * 1048576); assert.strictEqual(sum.disk.read, 1.5 * 1048576);
  const pump = flat.find((e) => e.name === 'Pump'); assert.ok(pump && pump.value === 2650 && pump.unit === 'RPM');

  // --- unit: media state cleaning
  assert.strictEqual(friendlyApp('Spotify.exe'), 'Spotify');
  assert.strictEqual(friendlyApp('Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic'), 'ZuneMusic');
  assert.strictEqual(cleanState(null), null); assert.strictEqual(cleanState({ title: '', artist: '' }), null);
  const cs = cleanState({ key: 'k', app: 'chrome.exe', title: 'T', status: 'playing', pos: 999999, dur: 1000, seek: true });
  assert.strictEqual(cs.pos, 1000, 'position never passes the length'); assert.strictEqual(cs.app, 'Chrome');
  assert.strictEqual(cleanState({ title: 'T', dur: 0, seek: true }).seek, false, 'no length means no scrubbing');

  // --- fake LHM server
  const lhmSrv = http.createServer((q, r) => { r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify(LHM)); });
  await new Promise((r) => lhmSrv.listen(0, '127.0.0.1', r));
  const lhmPort = lhmSrv.address().port;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alun-'));
  const ran = [];
  const mediaCalls = [];
  const track = { key: 'a|T|A|Al|200', app: 'Spotify.exe', title: 'Song', artist: 'Band', album: 'Album', status: 'playing', pos: 5000, dur: 200000, rate: 1, seek: true, prev: true, next: true, toggle: true };
  const fakeMedia = { available: true, poll: async () => ({ ...track }), art: async () => ({ mime: 'image/jpeg', data: 'QUJD', err: '' }), control: async (c) => { mediaCalls.push(['control', c]); }, seek: async (ms) => { mediaCalls.push(['seek', ms]); }, close() {} };
  const app = createApp({ dataDir: dir, media: fakeMedia, actions: { run: async (a) => { ran.push(a); if (a.type === 'lock') throw new Error('nope'); }, close() {} } });
  app.store.updateSettings({ port: 18765, lhmUrl: `http://127.0.0.1:${lhmPort}/data.json`, pin: '424242' });
  await app.listen();
  const port = 18765;
  const base = `http://127.0.0.1:${port}`;
  const admin = { 'x-admin': app.adminToken };

  // static
  for (const p of ['/', '/device.js', '/shared/widgets.js', '/shared/widgets.css', '/icons/lucide/play.svg', '/icons/brands/spotify.svg', '/icons/index.json']) {
    const r = await fetch(base + p); assert.strictEqual(r.status, 200, p);
  }
  assert.strictEqual((await fetch(base + '/shared/../../package.json')).status === 200, false);
  assert.strictEqual((await fetch(base + '/icons/%2e%2e/%2e%2e/package.json')).status === 200, false);

  // admin API guarded
  assert.strictEqual((await fetch(base + '/api/state')).status, 403);
  assert.strictEqual((await fetch(base + '/api/state', { headers: { 'x-admin': 'bad' } })).status, 403);
  const state = await (await fetch(base + '/api/state', { headers: admin })).json();
  assert.strictEqual(state.settings.pin, '424242');
  assert.ok(state.layout.profiles[0].layouts.landscape.widgets.length >= 8);

  // websocket auth
  const bad = await openWs(port, 'pin=000000');
  await until(() => bad.msgs.find((m) => m.t === 'auth_failed'));
  const device = await openWs(port, 'pin=424242');
  const layout = await until(() => device.msgs.find((m) => m.t === 'layout'));
  assert.ok(!JSON.stringify(layout).includes('"action"'), 'device must never receive actions');
  assert.ok(!JSON.stringify(layout).includes('shutdown'), 'device must never receive commands');
  const stats = await until(() => device.msgs.find((m) => m.t === 'stats'));
  assert.strictEqual(stats.cpu.temp, 58.5); // a real NVIDIA card on the test PC wins over the fake sensors; on Apple Silicon macOS reports the chip's own GPU
  if (process.platform === 'darwin' && process.arch === 'arm64') assert.ok(/ CPU$/.test(stats.cpu.label) && (!stats.gpu || stats.status.gpuSource === 'apple'), JSON.stringify({ cpu: stats.cpu, gpu: stats.gpu })); // a VM (GitHub's runners) may have no GPU statistics
  else assert.ok(stats.gpu && (stats.status.gpuSource === 'nvidia-smi' || stats.gpu.name.includes('7800')));
  assert.ok(stats.net.down > 0 && stats.status.lhm === true);
  const adminWs = await openWs(port, 'admin=' + app.adminToken);
  await until(() => adminWs.msgs.find((m) => m.t === 'hello' && m.role === 'admin'));

  // pressing buttons
  const deck = layout.layout.profiles[0].layouts.landscape.widgets.find((w) => w.type === 'deck');
  const play = deck.opts.pages[0].buttons[1];
  device.ws.send(JSON.stringify({ t: 'press', id: play.id }));
  await until(() => device.msgs.find((m) => m.t === 'ack' && m.id === play.id && m.ok));
  assert.deepStrictEqual(ran[0], { type: 'media', key: 'play_pause' });
  device.ws.send(JSON.stringify({ t: 'press', id: 'nope:0:0' }));
  await until(() => device.msgs.find((m) => m.t === 'ack' && m.id === 'nope:0:0' && !m.ok));
  const lock = deck.opts.pages[3].buttons[0];
  device.ws.send(JSON.stringify({ t: 'press', id: lock.id }));
  await until(() => device.msgs.find((m) => m.t === 'ack' && m.id === lock.id && !m.ok && m.err === 'nope'));

  // editing layout live: add a sensor widget, device gets it, sensors included in stats
  const full = state.layout;
  full.profiles[0].layouts.landscape.widgets.push({ id: 'sens1', type: 'sensor', x: 0, y: 0, w: 2, h: 1, opts: { sensorId: 'DESKTOP / Cooler Master AIO / Fans / Pump', max: 3000, unit: 'rpm' } });
  const before = device.msgs.filter((m) => m.t === 'layout').length;
  const put = await fetch(base + '/api/layout', { method: 'PUT', headers: { ...admin, 'Content-Type': 'application/json' }, body: JSON.stringify(full) });
  assert.strictEqual(put.status, 200);
  await until(() => device.msgs.filter((m) => m.t === 'layout').length > before);
  const withSensor = await until(() => device.msgs.filter((m) => m.t === 'stats').reverse().find((m) => m.sensors && m.sensors['DESKTOP / Cooler Master AIO / Fans / Pump']));
  assert.strictEqual(withSensor.sensors['DESKTOP / Cooler Master AIO / Fans / Pump'].v, 2650);
  const sensors = await (await fetch(base + '/api/sensors', { headers: admin })).json();
  assert.ok(sensors.ok && sensors.sensors.some((s) => s.name === 'Pump'));

  // media player: nothing is read until a Media player widget exists; then devices get what is playing, the cover once, and can seek / skip
  assert.strictEqual(withSensor.media, null, 'no media widget, no media reading');
  assert.strictEqual(app.media.wanted, false);
  full.profiles[0].layouts.landscape.widgets.push({ id: 'mp1', type: 'media', x: 6, y: 0, w: 6, h: 3, opts: { art: false } });
  await fetch(base + '/api/layout', { method: 'PUT', headers: { ...admin, 'Content-Type': 'application/json' }, body: JSON.stringify(full) });
  const playing = await until(() => device.msgs.filter((m) => m.t === 'stats').reverse().find((m) => m.media), 8000);
  assert.strictEqual(playing.media.title, 'Song'); assert.strictEqual(playing.media.app, 'Spotify'); assert.strictEqual(playing.media.dur, 200000);
  const cover = await until(() => device.msgs.find((m) => m.t === 'media-art' && m.art));
  assert.strictEqual(cover.key, track.key); assert.strictEqual(cover.art, 'data:image/jpeg;base64,QUJD');
  await wait(2500);
  assert.strictEqual(device.msgs.filter((m) => m.t === 'media-art' && m.art).length, 1, 'cover art is sent once per track, not every second');
  // media widget options are saved as given (art off, controls default on)
  const savedMedia = (await (await fetch(base + '/api/state', { headers: admin })).json()).layout.profiles[0].layouts.landscape.widgets.find((w) => w.id === 'mp1');
  assert.deepStrictEqual(savedMedia.opts, { art: false, controls: true });
  device.ws.send(JSON.stringify({ t: 'media', cmd: 'toggle' }));
  device.ws.send(JSON.stringify({ t: 'media', cmd: 'seek', ms: 60000 }));
  device.ws.send(JSON.stringify({ t: 'media', cmd: 'seek', ms: -5 }));
  device.ws.send(JSON.stringify({ t: 'media', cmd: 'seek', ms: 'soon' }));
  device.ws.send(JSON.stringify({ t: 'media', cmd: 'format-c' }));
  await until(() => mediaCalls.length >= 2);
  await wait(300);
  assert.deepStrictEqual(mediaCalls, [['control', 'toggle'], ['seek', 60000]], 'only valid commands reach the player');
  device.ws.send(JSON.stringify({ t: 'media', cmd: 'seek', ms: 9e9 }));
  await until(() => mediaCalls.length >= 3);
  assert.deepStrictEqual(mediaCalls[2], ['seek', 200000], 'seeking past the end stops at the end');

  // validation clamps garbage
  const junk = { profiles: [{ id: 'x', name: 'J', layouts: { landscape: { cols: 999, rows: -3, widgets: [{ type: 'cpu', x: 50, y: 50, w: 50, h: 50 }, { type: 'evil' }] } } }] };
  const clean = await (await fetch(base + '/api/layout', { method: 'PUT', headers: { ...admin, 'Content-Type': 'application/json' }, body: JSON.stringify(junk) })).json();
  assert.strictEqual(clean.profiles[0].layouts.landscape.cols, 48); assert.strictEqual(clean.profiles[0].layouts.landscape.widgets.length, 1);
  assert.ok(clean.profiles[0].layouts.portrait.cols >= 1);
  // restore defaults for the rest
  await fetch(base + '/api/layout', { method: 'PUT', headers: { ...admin, 'Content-Type': 'application/json' }, body: JSON.stringify(full) });

  // test-action endpoint + settings + pin regen + qr
  const ta = await (await fetch(base + '/api/test-action', { method: 'POST', headers: { ...admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: { type: 'url', url: 'https://x.y' } }) })).json();
  assert.ok(ta.ok);
  const qr = await (await fetch(base + '/api/qr', { headers: admin })).json(); assert.ok(qr.dataUrl.startsWith('data:image/png'));
  // the "icons only" tab bar preference is saved as a plain true/false
  const putSettings = async (body) => (await fetch(base + '/api/settings', { method: 'PUT', headers: { ...admin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  assert.strictEqual((await putSettings({ compactTabs: true })).compactTabs, true);
  assert.strictEqual((await putSettings({ compactTabs: 'yes please' })).compactTabs, true, 'any value is cast to a boolean');
  assert.strictEqual((await putSettings({ compactTabs: false })).compactTabs, false);
  // the code on screen carries the address and the PIN after a "#", and a scan decodes back to exactly that
  {
    const jsQR = require('../ui/device/vendor/jsQR.js');
    const QRCode = require('qrcode');
    const text = qr.url + '/#pin=' + app.store.settings.pin;
    const m = QRCode.create(text, {}).modules, n = m.size, sc = 6, q = 4, W = (n + q * 2) * sc, px = new Uint8ClampedArray(W * W * 4).fill(255);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m.get(x, y)) for (let yy = 0; yy < sc; yy++) for (let xx = 0; xx < sc; xx++) { const i = (((y + q) * sc + yy) * W + (x + q) * sc + xx) * 4; px[i] = px[i + 1] = px[i + 2] = 0; }
    const got = jsQR(px, W, W);
    assert.ok(got && got.data === text, 'jsQR reads the code back');
    assert.ok(/^https:\/\/.+:\d+\/#pin=\d{6}$/.test(got.data) || /^http:\/\/127/.test(got.data), 'address plus PIN in the part after #');
  }
  // a new PIN signs out devices that are already connected, not just ones that connect later
  const stale = await openWs(port, 'pin=' + app.store.settings.pin);
  await until(() => stale.msgs.some((m) => m.t === 'hello'));
  const staleClosed = new Promise((r) => stale.ws.once('close', r));
  const np = await (await fetch(base + '/api/regenerate-pin', { method: 'POST', headers: admin })).json(); assert.notStrictEqual(np.pin, '424242');
  await Promise.race([staleClosed, wait(3000).then(() => { throw new Error('a connected device stayed signed in after the PIN changed'); })]);

  // HTTPS is always on: the same port answers TLS (devices) and plain http (this PC only); websocket works over wss
  assert.ok(app.info().https && app.info().urls.every((u) => u.startsWith('https://')));
  const https = require('https');
  const tlsGet = (host, p) => new Promise((res, rej) => https.get({ host, port, path: p, rejectUnauthorized: false }, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => res({ code: r.statusCode, d })); }).on('error', rej));
  const body = await tlsGet('127.0.0.1', '/');
  assert.strictEqual(body.code, 200); assert.ok(body.d.includes('<html'));
  const home = await fetch(base + '/');
  assert.strictEqual(home.status, 200, 'plain http still works for this PC');
  assert.ok(home.headers.get('content-security-policy').includes("script-src 'self'"), 'strict CSP is sent');
  assert.strictEqual(home.headers.get('x-content-type-options'), 'nosniff');
  // Home Screen icon: embedded in the page and manifest, because a phone can't download it separately from a self-signed HTTPS site
  const iconFile = (n) => fs.readFileSync(path.join(__dirname, '..', 'ui', 'device', n));
  const touch = /rel="apple-touch-icon" href="data:image\/png;base64,([^"]+)"/.exec(await home.text());
  assert.ok(touch && Buffer.from(touch[1], 'base64').equals(iconFile('icon-180.png')), 'apple-touch-icon is embedded and is the real icon');
  const man = await (await fetch(base + '/manifest.webmanifest')).json();
  assert.ok(man.icons.length === 2 && man.icons.every((i) => i.src.startsWith('data:image/png;base64,')), 'manifest icons are embedded');
  assert.ok(Buffer.from(man.icons[1].src.split(',')[1], 'base64').equals(iconFile('icon-512.png')), 'embedded 512 icon is the real icon');
  const wss = await new Promise((res, rej) => { const w = new WebSocket(`wss://127.0.0.1:${port}/ws?pin=${np.pin}`, { rejectUnauthorized: false }); w.on('message', (d) => { if (JSON.parse(d).t === 'hello') res(w); }); w.on('error', rej); });
  wss.close();

  // from the network: http:// is sent to https://, plain ws:// is refused, the editor doesn't answer
  const lan = require('../src/server').lanIps()[0];
  if (lan) {
    const r = await fetch(`http://${lan}:${port}/device.js?x=1`, { redirect: 'manual' });
    assert.strictEqual(r.status, 308); assert.strictEqual(r.headers.get('location'), `https://${lan}:${port}/device.js?x=1`);
    const evil = await new Promise((res) => http.get({ host: lan, port, path: '/', headers: { host: 'evil.example"><x' } }, (r2) => { r2.resume(); res(r2.headers.location); }));
    assert.strictEqual(evil, `https://${lan}:${port}/`, 'a bad Host header never reaches the redirect');
    assert.strictEqual((await tlsGet(lan, '/')).code, 200);
    assert.strictEqual((await tlsGet(lan, '/app/')).code, 404, 'editor is for this PC only');
    const plain = await new Promise((res) => { const w = new WebSocket(`ws://${lan}:${port}/ws?pin=${np.pin}`); w.on('open', () => { w.close(); res('open'); }); w.on('error', () => res('refused')); });
    assert.strictEqual(plain, 'refused', 'no PIN over unencrypted ws from the network');
  } else console.log('(no LAN address: skipped network checks)');

  // a port change finishes even while a device is connected over HTTPS, and restarts don't leak store listeners
  const hooks = app.store.listenerCount('layout');
  const serving = async (p) => { for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${p}/`)).ok) return; } catch {} await new Promise((r) => setTimeout(r, 80)); } throw new Error('port ' + p + ' never came up'); };
  const held = new https.Agent({ keepAlive: true });
  await new Promise((res) => https.get({ host: '127.0.0.1', port, path: '/', rejectUnauthorized: false, agent: held }, (r) => { r.resume(); r.on('end', res); }));
  const spare = await new Promise((r) => { const s = http.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
  app.store.updateSettings({ port: spare }); await serving(spare);
  app.store.updateSettings({ port }); await serving(port);
  held.destroy();
  assert.strictEqual(app.store.listenerCount('layout'), hooks, 'old servers must unhook from the store');

  // a busy port is refused once and the server goes back to the old one
  const blocker = http.createServer(); await new Promise((r) => blocker.listen(0, '0.0.0.0', r));
  app.store.updateSettings({ port: blocker.address().port });
  await until(() => app.store.settings.port === port && app.info().port === port, 8000);
  await new Promise((r) => setTimeout(r, 500));
  assert.strictEqual(app.store.settings.port, port);
  assert.strictEqual((await fetch(base + '/')).status, 200, 'still serving on the old port');
  blocker.close();

  // stopping the sensor poller while a poll is in flight really stops it
  app.lhm.start(); app.lhm.stop();
  await new Promise((r) => setTimeout(r, 2500));
  assert.strictEqual(app.lhm.timer, null, 'no poll loop after stop()');

  // persistence survives restart
  await app.close(); lhmSrv.close();
  const app2 = createApp({ dataDir: dir, actions: { run: async () => {}, close() {} } });
  assert.strictEqual(app2.store.settings.pin, np.pin);
  assert.ok(app2.store.layout.profiles[0].layouts.landscape.widgets.some((w) => w.id === 'sens1'));
  await app2.close();
  console.log('ALL SMOKE TESTS PASSED');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
