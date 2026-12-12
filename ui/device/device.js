import { renderLayout, pushHistory, applyTheme } from '/shared/widgets.js';

const $ = (s) => document.querySelector(s);
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

let ws = null, retry = null, authFailed = false;
let pin = store.get('pin', '');
let msg = null;            // last layout message
let profileId = null;
let orient = null;
let view = null;
let lastStats = null;
let lastArt = null;        // cover art of what is playing (sent once per track)
const units = { temp: 'C' };

/* The QR code in the Alun app is <address>/#pin=<PIN>. A browser never sends what follows "#" to a server, so the PIN
   stays on the device. Scanning with the phone's own camera opens the page with it; the in-page scanner reads it too. */
function pinFromHash(h) { const m = /(?:^|[#&])pin=(\d{6,12})(?:&|$)/.exec(h || ''); return m ? m[1] : ''; }
{
  const p = pinFromHash(location.hash);
  if (p) { pin = p; store.set('pin', p); }
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
}

const setOnline = (on) => $('#dot').classList.toggle('on', on);
const currentOrient = () => (window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait');

function toast(t) {
  const el = $('#toast'); el.textContent = t; el.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), Math.min(9000, 2200 + String(t).length * 45)); // long enough to read a whole instruction
}

function connect() {
  clearTimeout(retry);
  if (!pin) return showLogin('');
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  if (ws && ws.readyState <= 1) { const old = ws; ws = null; old.close(); }
  const sock = new WebSocket(`${proto}://${location.host}/ws?pin=${encodeURIComponent(pin)}`);
  ws = sock;
  sock.onmessage = (e) => {
    if (ws !== sock) return;
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.t === 'stats') { lastStats = m; pushHistory(m); view && view.update(m); }
    else if (m.t === 'media-art') { lastArt = m; view && view.art(m); }
    else if (m.t === 'layout') onLayout(m);
    else if (m.t === 'hello') { setOnline(true); $('#host').textContent = m.host; $('#login').hidden = true; }
    else if (m.t === 'ack') { if (view) view.flash(m.id, m.ok); if (!m.ok) toast(m.err || 'Action failed'); }
    else if (m.t === 'auth_failed') { authFailed = true; store.set('pin', ''); pin = ''; showLogin(m.blocked ? 'Too many tries, wait a few minutes' : 'Wrong PIN'); }
  };
  sock.onclose = () => { if (ws !== sock) return; setOnline(false); clearTimeout(retry); if (!authFailed) retry = setTimeout(connect, 1500); };
  sock.onerror = () => sock.close();
}

function showLogin(err) { $('#login').hidden = false; $('#loginerr').textContent = err; $('#sheet').hidden = true; }
$('#loginform').addEventListener('submit', (e) => {
  e.preventDefault();
  pin = $('#pin').value.trim(); store.set('pin', pin); authFailed = false;
  $('#loginerr').textContent = ''; connect();
});

function onLayout(m) {
  const activeChanged = msg && msg.active !== m.active;
  msg = m;
  units.temp = m.units.temp;
  applyTheme(document.documentElement, m.layout.theme);
  const tc = document.querySelector('meta[name=theme-color]'); if (tc) tc.content = m.layout.theme.bg;
  const ids = m.layout.profiles.map((p) => p.id);
  const stored = store.get('profile', '');
  if (activeChanged || !profileId) profileId = activeChanged ? m.active : (ids.includes(stored) ? stored : m.active);
  if (!ids.includes(profileId)) profileId = m.active;
  buildProfileSelect();
  render();
}

function buildProfileSelect() {
  const sel = $('#profile');
  const ps = msg.layout.profiles;
  sel.hidden = ps.length < 2;
  sel.innerHTML = ps.map((p) => `<option value="${p.id}">${p.name.replace(/[<>&"]/g, '')}</option>`).join('');
  sel.value = profileId;
}
$('#profile').onchange = (e) => { profileId = e.target.value; store.set('profile', profileId); render(); };

function render() {
  if (!msg) return;
  orient = currentOrient();
  const p = msg.layout.profiles.find((x) => x.id === profileId) || msg.layout.profiles[0];
  const set = p.layouts[orient];
  if (view) view.destroy();
  view = renderLayout($('#stage'), set, {
    units,
    media: (cmd) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'media', ...cmd })); },
    // returns false when nothing could be sent, so the key shows red straight away instead of waiting for an answer
    press: (id) => {
      if (ws && ws.readyState === 1) { ws.send(JSON.stringify({ t: 'press', id })); return true; }
      toast('Not connected'); return false;
    },
  });
  if (lastStats) view.update(lastStats);
  if (lastArt) view.art(lastArt);
}

let rz;
const onResize = () => { clearTimeout(rz); rz = setTimeout(() => { if (msg && currentOrient() !== orient) render(); }, 150); };
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onResize);

setInterval(() => { $('#clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }, 1000);

async function wake() { try { if (navigator.wakeLock) await navigator.wakeLock.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden) { wake(); if (!ws || ws.readyState > 1) connect(); } });
document.addEventListener('touchstart', () => {}, { passive: true }); // iPhone Safari only shows :active (the pressed look) when a touch listener exists
['gesturestart', 'gesturechange'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault()));

/* ---------------- connection sheet ---------------- */
function stateText() {
  if (!pin) return 'Signed out';
  return ws && ws.readyState === 1 ? 'Connected' : ws && ws.readyState === 0 ? 'Connecting…' : 'Offline';
}
function openSheet() {
  $('#s-host').textContent = $('#host').textContent === 'Alun' ? '-' : $('#host').textContent;
  $('#s-addr').textContent = location.host;
  $('#s-state').textContent = stateText();
  $('#sheet').hidden = false;
}
const closeSheet = () => { $('#sheet').hidden = true; };
function disconnect() {
  clearTimeout(retry);
  pin = ''; store.set('pin', ''); authFailed = false;
  if (ws) { const old = ws; ws = null; try { old.close(); } catch {} }
  setOnline(false); $('#host').textContent = 'Alun';
  showLogin('');
}
$('#gear').onclick = openSheet;
$('#s-close').onclick = closeSheet;
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });
$('#s-reconnect').onclick = () => { authFailed = false; closeSheet(); connect(); };
$('#s-disconnect').onclick = disconnect;
$('#s-scan').onclick = () => { closeSheet(); scan(); };
$('#loginscan').onclick = () => scan();

/* ---------------- QR scanner (camera) ---------------- */
// A scanned address is only followed if it is on a local network and the person confirms it: a QR code can say anything.
function isLocalHost(h) {
  h = h.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || !h.includes('.') && !h.includes(':')) return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (m) { const a = +m[1], b = +m[2]; return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254); }
  return /^(fe80|fc|fd)/.test(h); // IPv6 link-local / private
}
function parseScan(text) {
  let u; try { u = new URL(String(text).trim()); } catch { return null; }
  const p = pinFromHash(u.hash);
  if (!/^https?:$/.test(u.protocol) || !p || !isLocalHost(u.hostname)) return null;
  return { origin: u.origin, host: u.host, pin: p };
}
function useScanned(r) {
  if (r.origin === location.origin) {            // this PC again: just sign in
    pin = r.pin; store.set('pin', pin); authFailed = false; $('#loginerr').textContent = ''; $('#login').hidden = true; connect(); toast('Connecting'); return;
  }
  if (!confirm(`Connect to ${r.host}?`)) return;
  location.href = `${r.origin}/#pin=${r.pin}`;     // another PC (or another of this PC's addresses): its own page, signed in
}

let scanning = null;
async function scan() {
  if (scanning) return;
  const md = navigator.mediaDevices;
  if (!window.isSecureContext || !md || !md.getUserMedia) { toast(isSecureContext ? 'No camera available' : 'Camera needs https: use the phone camera app instead'); return; }
  const box = $('#scanner'), vid = $('#cam');
  let stream;
  try { stream = await md.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }); }
  catch (e) { toast(e && e.name === 'NotAllowedError' ? 'Camera permission was denied' : 'Could not open the camera'); return; }
  const s = scanning = { stop: false };
  const done = () => { s.stop = true; scanning = null; stream.getTracks().forEach((t) => t.stop()); vid.srcObject = null; box.hidden = true; };
  $('#scanclose').onclick = done;
  vid.srcObject = stream; box.hidden = false;
  try { await vid.play(); } catch {}
  const det = 'BarcodeDetector' in window ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
  if (!det && !window.jsQR) await new Promise((res) => { const el = document.createElement('script'); el.src = '/vendor/jsQR.js'; el.onload = res; el.onerror = res; document.head.append(el); });
  const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
  let bad = 0;
  const loop = async () => {
    if (s.stop) return;
    let text = '';
    try {
      if (det) { const r = await det.detect(vid); text = r[0] ? r[0].rawValue : ''; }
      else if (window.jsQR && vid.videoWidth) {
        const k = Math.min(1, 640 / vid.videoWidth); cv.width = Math.round(vid.videoWidth * k); cv.height = Math.round(vid.videoHeight * k);
        cx.drawImage(vid, 0, 0, cv.width, cv.height);
        const img = cx.getImageData(0, 0, cv.width, cv.height), r = window.jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
        text = r ? r.data : '';
      }
    } catch {}
    if (text) {
      const r = parseScan(text);
      if (r) { done(); useScanned(r); return; }
      if (++bad === 1) $('#scanmsg').textContent = 'That is not an Alun code. Use the one in the Alun app on your PC.';
    }
    setTimeout(loop, 120);
  };
  loop();
}

wake();
connect();
