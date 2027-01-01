'use strict';
const http = require('http');
const https = require('https');
const net = require('net');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
const { publicLayout, findAction, sensorIds } = require('./store');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

// Scripts only from this server (no inline or injected script can run); inline style attributes are used by the UI.
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "connect-src 'self' ws: wss:", "font-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'none'",
  "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

const isLoopback = (a) => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
const safeEq = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Addresses a device on the same Wi-Fi can actually reach: real LAN adapters first, VPN and virtual adapters left out. */
function lanIps() {
  const virtual = /vethernet|vmware|virtualbox|vbox|wsl|docker|hyper-v|tailscale|zerotier|hamachi|wireguard|vpn|tap-|tun|bluetooth|loopback|bridge|awdl|llw|anpi/i;
  const rank = (ip) => { const [a, b] = ip.split('.').map(Number); return a === 192 && b === 168 ? 0 : a === 10 ? 1 : a === 172 && b >= 16 && b <= 31 ? 2 : 3; };
  const cgnat = (ip) => { const [a, b] = ip.split('.').map(Number); return a === 100 && b >= 64 && b <= 127; }; // Tailscale and other VPNs
  const all = [];
  for (const [name, list] of Object.entries(os.networkInterfaces()))
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')) all.push({ ip: i.address, name });
  let pick = all.filter((x) => !cgnat(x.ip) && !virtual.test(x.name));
  if (!pick.length) pick = all.filter((x) => !cgnat(x.ip));
  if (!pick.length) pick = all;
  return pick.sort((x, y) => rank(x.ip) - rank(y.ip)).map((x) => x.ip);
}

function createServer({ store, stats, lhm, helper, media, actions, uiDir, adminToken, tls = null }) {
  const clients = new Set();
  const fails = new Map(); // ip -> {n, until}
  let pending = 0;        // sockets still waiting to log in
  let running = false, timer = null;

  const send = (ws, m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
  const layoutMsg = () => ({
    t: 'layout', layout: publicLayout(store.layout), active: store.layout.activeProfile,
    units: { temp: store.settings.tempUnit, clock: store.settings.clock },
  });
  const info = () => {
    const ips = lanIps();
    const port = server.address() ? server.address().port : store.settings.port;
    return { ips, port, https: !!tls, urls: ips.map((ip) => `${tls ? 'https' : 'http'}://${ip}:${port}`), pin: store.settings.pin, clients: [...clients].filter((c) => c.role === 'device').length };
  };

  async function tick() {
    if (running) return;
    running = true;
    while (clients.size) {
      const t0 = Date.now();
      try {
        const s = await stats.collect(sensorIds(store.layout));
        s.status.devices = [...clients].filter((c) => c.role === 'device').length;
        const art = media ? media.artMessage() : null;
        clients.forEach((c) => {
          send(c.ws, s);
          // cover art travels once per track, not with every stats message
          if (art && s.media && c.artV !== art.v) { c.artV = art.v; send(c.ws, art.msg); }
        });
      } catch (e) { console.log('[stats]', e.message); }
      await new Promise((r) => { timer = setTimeout(r, Math.max(100, store.settings.interval - (Date.now() - t0))); });
    }
    running = false;
    stats.stopNet();
    if (media) media.setWanted(false);
  }
  const ensureLoop = () => { if (clients.size && !running) { stats.startNet(); tick(); } };

  const pushLayout = () => clients.forEach((c) => send(c.ws, layoutMsg()));
  store.on('layout', pushLayout);
  // a new PIN signs every device out: a socket that logged in with the old one must not stay in control
  const onSettings = (now, before) => {
    if (before && now.pin !== before.pin) for (const c of [...clients]) if (c.role === 'device') { clients.delete(c); try { c.ws.close(4001, 'pin changed'); } catch {} }
    pushLayout();
  };
  store.on('settings', onSettings);
  const unhook = () => { store.off('layout', pushLayout); store.off('settings', onSettings); };

  /* ---------------- static files ---------------- */
  function resolveStatic(p) {
    let base, rel;
    if (p.startsWith('/shared/')) { base = path.join(uiDir, 'shared'); rel = p.slice(8); }
    else if (p.startsWith('/brand/')) { base = path.join(uiDir, 'brand'); rel = p.slice(7); }
    else if (p.startsWith('/icons/')) { base = path.join(uiDir, 'icons'); rel = p.slice(7); }
    else if (p === '/app' || p.startsWith('/app/')) { base = path.join(uiDir, 'editor'); rel = p.slice(5) || 'index.html'; }
    else { base = path.join(uiDir, 'device'); rel = p === '/' ? 'index.html' : p.slice(1); }
    if (!rel || rel.endsWith('/')) rel += 'index.html';
    const full = path.normalize(path.join(base, rel));
    return full.startsWith(base + path.sep) ? full : null;
  }

  /* icons ship as two packs (pack-lucide.json / pack-brands.json) instead of ~6000 files */
  const packs = {};
  function iconSvg(set, name) {
    if (!(set in packs)) { try { packs[set] = JSON.parse(fs.readFileSync(path.join(uiDir, 'icons', `pack-${set}.json`), 'utf8')); } catch { packs[set] = null; } }
    const pk = packs[set];
    return pk && Object.prototype.hasOwnProperty.call(pk, name) ? pk[name] : null;
  }

  /* The Home Screen icon. A phone downloads it in a separate step that does NOT inherit the "continue anyway" you gave
     Alun's self-made certificate, so with HTTPS the download fails and the shortcut gets no logo. The icons are tiny, so
     they are written straight into the page and the manifest as data: addresses, and nothing has to be downloaded. */
  const deviceIndex = path.join(uiDir, 'device', 'index.html'), deviceManifest = path.join(uiDir, 'device', 'manifest.webmanifest');
  const iconUris = {};
  function iconUri(name) {
    if (!(name in iconUris)) {
      try { iconUris[name] = 'data:image/png;base64,' + fs.readFileSync(path.join(uiDir, 'device', name)).toString('base64'); } catch { iconUris[name] = null; }
    }
    return iconUris[name];
  }
  function inlineHomeScreenIcons(buf) {
    let s = buf.toString('utf8');
    for (const name of ['icon-180.png', 'icon-512.png']) { const u = iconUri(name); if (u) s = s.split(`"${name}"`).join(`"${u}"`); }
    return Buffer.from(s, 'utf8');
  }

  const fileCache = new Map();
  const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.webmanifest', '.txt']);
  function serveStatic(req, res, pathname) {
    const ic = /^\/icons\/(lucide|brands)\/([\w.-]+)\.svg$/.exec(pathname);
    if (ic) {
      const svg = iconSvg(ic[1], ic[2]);
      if (svg) {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
        return res.end(svg);
      }
    }
    let decoded;
    try { decoded = decodeURIComponent(pathname); } catch { res.writeHead(400); return res.end(); }
    if (decoded.includes('\0')) { res.writeHead(400); return res.end(); }
    const file = resolveStatic(decoded);
    if (!file) { res.writeHead(403); return res.end(); }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
      let hit = fileCache.get(file);
      if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return sendFile(req, res, pathname, file, hit);
      fs.readFile(file, (err2, data) => {
        if (err2) { res.writeHead(404); return res.end('Not found'); }
        if (file === deviceIndex || file === deviceManifest) data = inlineHomeScreenIcons(data);
        const ext = path.extname(file).toLowerCase();
        // text is gzipped once and kept: a phone on Wi-Fi gets a fraction of the bytes, and nothing is re-read or re-compressed
        hit = {
          mtime: st.mtimeMs, size: st.size, data, ext,
          gz: COMPRESSIBLE.has(ext) && data.length > 1024 ? zlib.gzipSync(data, { level: 9 }) : null,
          etag: '"' + crypto.createHash('sha1').update(data).digest('base64url').slice(0, 20) + '"',
        };
        if (data.length < 8e6) fileCache.set(file, hit);
        sendFile(req, res, pathname, file, hit);
      });
    });
  }

  function sendFile(req, res, pathname, file, hit) {
    const headers = {
      'Content-Type': MIME[hit.ext] || 'application/octet-stream',
      'Cache-Control': pathname.startsWith('/icons/') ? 'public, max-age=86400' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      ETag: hit.etag,
      Vary: 'Accept-Encoding',
    };
    if (req.headers['if-none-match'] === hit.etag) { res.writeHead(304, headers); return res.end(); }
    const gz = hit.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (gz) headers['Content-Encoding'] = 'gzip';
    const body = gz ? hit.gz : hit.data;
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  /* ---------------- admin API (this PC only) ---------------- */
  const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const readBody = (req) => new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > 2e6) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
  });

  // blocks DNS-rebinding: a web page cannot reach the admin API by pointing its own domain at 127.0.0.1
  const loopbackHost = (h) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(h || '');
  async function api(req, res, pathname) {
    if (!isLoopback(req.socket.remoteAddress) || !loopbackHost(req.headers.host) || !safeEq(req.headers['x-admin'] || '', adminToken)) return json(res, 403, { error: 'forbidden' });
    const route = `${req.method} ${pathname}`;
    try {
      switch (route) {
        case 'GET /api/state':
          return json(res, 200, { settings: store.settings, layout: store.layout, info: info(), host: os.hostname(), version: require('../package.json').version, platform: process.platform, status: { lhm: lhm.ok, source: lhm.source, gpuSource: stats.gpuSource } });
        case 'PUT /api/layout': return json(res, 200, store.setLayout(await readBody(req)));
        case 'PUT /api/settings': return json(res, 200, store.updateSettings(await readBody(req)));
        case 'POST /api/regenerate-pin': return json(res, 200, store.updateSettings({ pin: require('./defaults').randomPin() }));
        case 'POST /api/reset-layout': return json(res, 200, store.setLayout(require('./defaults').defaultLayout()));
        case 'POST /api/active': store.setActive((await readBody(req)).id); return json(res, 200, { ok: true });
        case 'GET /api/helper': return json(res, 200, await helper.status());
        case 'POST /api/helper': {
          const { action } = await readBody(req);
          try {
            if (action === 'install') await helper.install();
            else if (action === 'remove') await helper.remove();
            else if (action === 'start') await helper.start();
            else if (action === 'stop') await helper.stop();
            else if (action === 'pawnio') await helper.installPawnIO();
            else throw new Error('unknown action');
            await new Promise((r) => setTimeout(r, 1500));
            await lhm.poll();
            return json(res, 200, { ok: true, status: await helper.status() });
          } catch (e) { return json(res, 200, { ok: false, err: e.message, status: await helper.status() }); }
        }
        case 'GET /api/sensors': return json(res, 200, { ok: lhm.ok, sensors: lhm.list() });
        case 'GET /api/qr': {
          const url = info().urls[0] || `http://127.0.0.1:${store.settings.port}`;
          // the code carries the PIN in the part after "#", which a browser never sends to a server: one scan connects
          const data = `${url}/#pin=${store.settings.pin}`;
          return json(res, 200, { url, dataUrl: await QRCode.toDataURL(data, { margin: 1, width: 240, color: { dark: '#000000', light: '#ffffff' } }) });
        }
        case 'POST /api/test-action':
          try { await actions.run((await readBody(req)).action); return json(res, 200, { ok: true }); }
          catch (e) { return json(res, 200, { ok: false, err: e.message }); }
        default: return json(res, 404, { error: 'not found' });
      }
    } catch (e) { return json(res, 400, { error: e.message }); }
  }

  const handler = (req, res) => {
    // never let a bad request take the app down
    try {
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Content-Security-Policy', CSP);
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const local = isLoopback(req.socket.remoteAddress);
      // devices on the network always use HTTPS: send a plain-http visitor to the https:// address
      if (tls && !req.socket.encrypted && !local) {
        res.writeHead(308, { Location: `https://${hostFor(req)}${String(req.url).startsWith('/') ? req.url : '/'}` });
        return res.end();
      }
      let pathname;
      try { pathname = new URL(req.url, 'http://x').pathname; } catch { res.writeHead(400); return res.end(); }
      if (pathname.startsWith('/api/')) return api(req, res, pathname).catch(() => { try { res.writeHead(500); res.end(); } catch {} });
      // the editor is only for this PC's own window
      if ((pathname === '/app' || pathname.startsWith('/app/')) && !local) { res.writeHead(404); return res.end('Not found'); }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
      serveStatic(req, res, pathname);
    } catch (e) { try { res.writeHead(500); res.end(); } catch {} }
  };
  // the address the visitor used, if it looks like a host name or IP (it ends up in a Location header)
  const hostFor = (req) => {
    const h = String(req.headers.host || '');
    return /^([\w-]+(\.[\w-]+)*|\[[0-9a-f:.]+\])(:\d{1,5})?$/i.test(h) ? h : `${lanIps()[0] || '127.0.0.1'}:${info().port}`;
  };
  // One port serves both: TLS for devices and plain http for this PC's own window (127.0.0.1 only).
  // The first byte of a connection tells them apart (a TLS handshake always starts with 0x16).
  const httpServer = http.createServer(handler);
  const tlsServer = tls ? https.createServer(tls, handler) : null;
  const inner = tlsServer ? [httpServer, tlsServer] : [httpServer];
  // every socket the splitter accepted: close() must drop them, or it waits forever for a device or a
  // kept-alive browser connection to hang up (and a restart, e.g. a port change, never finishes)
  const socks = new Set();
  const server = tlsServer ? net.createServer((sock) => {
    socks.add(sock); sock.once('close', () => socks.delete(sock));
    sock.on('error', () => {});
    const t = setTimeout(() => sock.destroy(), 10000);
    sock.once('data', (buf) => {
      clearTimeout(t);
      sock.pause(); sock.unshift(buf);
      (buf[0] === 0x16 ? tlsServer : httpServer).emit('connection', sock);
      process.nextTick(() => sock.resume());
    });
  }) : httpServer;
  inner.forEach((s) => { s.requestTimeout = 30000; s.headersTimeout = 15000; });

  /* ---------------- websocket ---------------- */
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  inner.forEach((s) => s.on('upgrade', (req, socket, head) => {
    // with HTTPS on, a device may not log in over unencrypted ws:// (the PIN would cross the Wi-Fi in the clear)
    if (tls && s === httpServer && !isLoopback(req.socket.remoteAddress)) return socket.destroy();
    let u; try { u = new URL(req.url, 'http://x'); } catch { return socket.destroy(); }
    if (u.pathname !== '/ws') return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, req, u));
  }));

  function onConnection(ws, req, u) {
    const ip = req.socket.remoteAddress;
    const f = fails.get(ip);
    if (f && f.until > Date.now()) { send(ws, { t: 'auth_failed', blocked: true }); return ws.close(); }
    const pin = u.searchParams.get('pin') || '', admin = u.searchParams.get('admin') || '';
    let role = null;
    if (admin && isLoopback(ip) && safeEq(admin, adminToken)) role = 'admin';
    else if (pin && safeEq(pin, store.settings.pin)) role = 'device';
    if (!role) {
      const n = ((f && f.n) || 0) + 1;
      if (fails.size > 500) for (const [k, v] of fails) if (v.until < Date.now()) fails.delete(k);
      fails.set(ip, { n, until: n >= 10 ? Date.now() + 5 * 60000 : 0 });
      if (pending >= 50) return ws.terminate();
      pending++;
      setTimeout(() => { pending--; send(ws, { t: 'auth_failed' }); ws.close(); }, 700);
      return;
    }
    fails.delete(ip);
    const c = { ws, role, ip, alive: true };
    clients.add(c);
    ws.on('pong', () => { c.alive = true; });
    send(ws, { t: 'hello', host: os.hostname(), role });
    send(ws, layoutMsg());
    ensureLoop();

    ws.on('message', async (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.t === 'media') { if (media) media.command(m).catch(() => {}); return; }
      if (m.t === 'press') {
        const action = findAction(store.layout, m.id);
        if (!action) return send(ws, { t: 'ack', id: m.id, ok: false, err: 'unknown button' });
        try { await actions.run(action); send(ws, { t: 'ack', id: m.id, ok: true }); }
        catch (e) { console.log('[action]', e.message); send(ws, { t: 'ack', id: m.id, ok: false, err: String(e.message).slice(0, 220) }); }
      }
    });
    ws.on('close', () => clients.delete(c));
    ws.on('error', () => clients.delete(c));
  }

  // A device that sleeps or drops off the Wi-Fi often never closes its socket: ping every 30 s and drop
  // the ones that don't answer, so the device count is right and stats stop when nobody is watching.
  const beat = setInterval(() => {
    for (const c of clients) {
      if (!c.alive) { clients.delete(c); try { c.ws.terminate(); } catch {} continue; }
      c.alive = false;
      try { c.ws.ping(); } catch {}
    }
  }, 30000);
  beat.unref();

  return {
    info,
    listen: (port) => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '0.0.0.0', () => { server.off('error', reject); resolve(); });
    }),
    close: () => new Promise((resolve) => {
      unhook();
      clearInterval(beat);
      clearTimeout(timer);
      clients.forEach((c) => c.ws.terminate());
      clients.clear();
      inner.forEach((s) => s.closeAllConnections && s.closeAllConnections());
      server.close(() => resolve());
      socks.forEach((s) => s.destroy());
    }),
  };
}

module.exports = { createServer, lanIps };
