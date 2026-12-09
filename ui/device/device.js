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

const setOnline = (on) => $('#dot').classList.toggle('on', on);
const currentOrient = () => (window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait');

function toast(t) {
  const el = $('#toast'); el.textContent = t; el.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 2200);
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

function showLogin(err) { $('#login').hidden = false; $('#loginerr').textContent = err; }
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

wake();
connect();
