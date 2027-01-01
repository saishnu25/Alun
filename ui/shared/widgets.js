/* Shared widget renderer: used by the device display AND the editor preview. */

export const TYPES = {
  cpu: { label: 'CPU', w: 3, h: 2 },
  gpu: { label: 'GPU', w: 3, h: 2 },
  graph: { label: 'Load graph', w: 6, h: 2 },
  ram: { label: 'RAM', w: 3, h: 1 },
  vram: { label: 'VRAM', w: 3, h: 1 },
  net: { label: 'Network', w: 3, h: 1 },
  disk: { label: 'Disk', w: 3, h: 1 },
  temps: { label: 'Temperatures', w: 3, h: 1 },
  sensor: { label: 'Any sensor', w: 2, h: 1 },
  clock: { label: 'Clock', w: 3, h: 1 },
  label: { label: 'Text label', w: 3, h: 1 },
  deck: { label: 'Button deck', w: 6, h: 4 },
  fps: { label: 'FPS', w: 3, h: 2 },
  media: { label: 'Media player', w: 6, h: 3 },
};

export const history = { cpu: [], gpu: [], len: 90 };
export function pushHistory(s) {
  const add = (a, v) => { a.push(v); if (a.length > history.len) a.shift(); };
  add(history.cpu, s.cpu ? s.cpu.load : null);
  add(history.gpu, s.gpu ? s.gpu.load : null);
}

/* ---------- helpers ---------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gb = (b) => (b / 2 ** 30).toFixed(1);
const dash = '–';

export function fmtRate(b) {
  if (b == null) return dash;
  const u = ['B/s', 'KB/s', 'MB/s', 'GB/s']; let i = 0;
  while (b >= 1024 && i < 3) { b /= 1024; i++; }
  return (b >= 100 || i === 0 ? b.toFixed(0) : b.toFixed(1)) + ' ' + u[i];
}
export function fmtTemp(c, units) {
  if (c == null) return dash;
  return units && units.temp === 'F' ? Math.round(c * 9 / 5 + 32) + '°F' : Math.round(c) + '°C';
}
const heat = (c) => (c == null ? '' : c >= 90 ? 'hot' : c >= 80 ? 'warn' : '');
const loadColor = (v, base) => (v >= 95 ? 'var(--hot-ring)' : v >= 85 ? 'var(--warn-ring)' : base);

/* ---------- icons ---------- */
function iconUrl(icon) {
  const m = /^(lucide|brand):([\w-]+)$/.exec(icon || '');
  return m ? `/icons/${m[1] === 'brand' ? 'brands' : 'lucide'}/${m[2]}.svg` : null;
}
export function iconHtml(icon) {
  const url = iconUrl(icon);
  if (url) return `<span class="ico" style="--m:url(${url})"></span>`;
  return `<span class="emo">${esc(icon || '')}</span>`;
}

/* ---------- theme ---------- */
export function applyTheme(el, t) {
  if (!t) return;
  const s = el.style;
  s.setProperty('--bg', t.bg); s.setProperty('--card', t.card); s.setProperty('--text', t.text);
  s.setProperty('--cpu', t.cpu); s.setProperty('--gpu', t.gpu);
  // derived colours must be computed on THIS element (not :root) so they follow the theme
  s.setProperty('--muted', 'color-mix(in srgb, var(--text) 52%, var(--bg))');
  s.setProperty('--line', 'color-mix(in srgb, var(--text) 12%, var(--card))');
  s.setProperty('--card2', 'color-mix(in srgb, var(--text) 8%, var(--card))');
  if (el.dataset) el.dataset.mode = t.mode || 'dark';
}

/* ---------- widgets ---------- */
const ringSvg = '<svg viewBox="0 0 36 36"><circle class="bg" cx="18" cy="18" r="15.9"/><circle class="fg" cx="18" cy="18" r="15.9" pathLength="100" stroke-dasharray="0 100"/></svg>';

function root(type, w, extra = '') {
  const el = document.createElement('div');
  el.className = `w w-${type}`;
  if (w.opts && w.opts.color) el.style.setProperty('--accent', w.opts.color);
  el.innerHTML = extra;
  return el;
}
const $ = (el, s) => el.querySelector(s);

function ringWidget(type, w, ctx) {
  const isGpu = type === 'gpu';
  const el = root(type, w, `<div class="ringw"><div class="ring">${ringSvg}<b class="rv">${dash}</b></div>
    <div class="meta"><h3 class="ttl"></h3><div class="big t">${dash}</div><div class="sub s"></div></div></div>`);
  if (!w.opts.color) el.style.setProperty('--accent', isGpu ? 'var(--gpu)' : 'var(--cpu)');
  const ttl = $(el, '.ttl'), fg = $(el, '.fg'), rv = $(el, '.rv'), t = $(el, '.t'), sub = $(el, '.s');
  ttl.textContent = w.opts.title || (isGpu ? 'GPU' : 'CPU');
  return {
    el,
    update(s) {
      const d = isGpu ? s.gpu : s.cpu;
      if (!d) { rv.textContent = dash; t.textContent = dash; sub.textContent = isGpu ? 'no GPU data' : ''; fg.setAttribute('stroke-dasharray', '0 100'); return; }
      const v = d.load;
      rv.textContent = v == null ? dash : Math.round(v) + '%';
      fg.setAttribute('stroke-dasharray', `${Math.max(0, Math.min(100, v || 0))} 100`);
      fg.style.stroke = loadColor(v || 0, 'var(--accent)');
      // a Mac never reports chip temperatures to apps: leave the line empty rather than a dash that never fills in
      t.textContent = d.temp == null && (d.unified || d.pCores) ? '' : fmtTemp(d.temp, ctx.units);
      t.className = 'big t ' + heat(d.temp);
      // Apple Silicon names both halves of its chip ("M4 CPU", "M4 GPU"); a Windows GPU shows its card name
      if (!w.opts.title && d.label) ttl.textContent = d.label;
      else if (isGpu && !w.opts.title && d.name) ttl.textContent = d.name.replace(/NVIDIA |GeForce |AMD |Radeon /g, '');
      // one line per group so nothing wraps awkwardly: clock on the first line, power (and fan) below it
      const lines = [];
      if (isGpu && d.unified) {
        if (d.cores) lines.push(`<b>${d.cores}</b> cores`);
      } else if (!isGpu && (d.pCores || d.eCores)) {
        lines.push(`<b>${d.pCores || 0}</b>P · <b>${d.eCores || 0}</b>E cores`);
      } else if (isGpu) {
        if (d.clock) lines.push(`<b>${Math.round(d.clock)}</b> MHz`);
        const l2 = [];
        if (d.power) l2.push(`<b>${Math.round(d.power)}</b> W`);
        if (d.fan != null) l2.push(`Fan <b>${d.fan}</b>%`);
        if (l2.length) lines.push(l2.join(' · '));
      } else {
        if (d.freq) lines.push(`<b>${(d.freq / 1000).toFixed(2)}</b> GHz`);
        if (d.power) lines.push(`<b>${Math.round(d.power)}</b> W`);
        if (d.temp == null) lines.push('no temp sensor');
      }
      sub.innerHTML = lines.map((l) => `<span class="ln">${l}</span>`).join('');
    },
  };
}

function barWidget(type, w) {
  const name = { ram: 'RAM', vram: 'VRAM' }[type];
  const el = root(type, w, `<h3 class="ttl">${esc(w.opts.title || name)}</h3><div class="track"><div class="fill"></div></div><div class="sub s"></div>`);
  if (!w.opts.color) el.style.setProperty('--accent', type === 'vram' ? 'var(--gpu)' : 'var(--cpu)');
  const ttl = $(el, '.ttl'), fill = $(el, '.fill'), sub = $(el, '.s');
  return {
    el,
    update(s) {
      const d = type === 'ram' ? s.ram : s.gpu && s.gpu.mem_total ? { used: s.gpu.mem_used, total: s.gpu.mem_total, pct: (s.gpu.mem_used / s.gpu.mem_total) * 100, unified: s.gpu.unified } : null;
      // Apple Silicon has one pool of unified memory: "VRAM" there is the GPU's share of it
      if (!w.opts.title) ttl.textContent = d && d.unified ? (type === 'vram' ? 'GPU memory' : 'Unified memory') : name;
      if (!d) { fill.style.width = '0'; sub.textContent = type === 'vram' ? 'no data' : ''; return; }
      fill.style.width = d.pct + '%';
      sub.innerHTML = `<b>${gb(d.used)}</b> / ${gb(d.total)} GB${type === 'vram' && d.unified ? ' shared' : ''}`;
    },
  };
}

function ioWidget(type, w) {
  const isNet = type === 'net';
  const el = root(type, w, `<h3 class="ttl">${esc(w.opts.title || (isNet ? 'Network' : 'Disk'))}</h3>
    <div class="io"><span class="up">${isNet ? '▲' : 'R'} <b class="a">${dash}</b></span><span class="dn">${isNet ? '▼' : 'W'} <b class="b">${dash}</b></span></div>${isNet ? '' : '<div class="sub s"></div>'}`);
  const a = $(el, '.a'), b = $(el, '.b'), s2 = $(el, '.s');
  return {
    el,
    update(s) {
      if (isNet) { a.textContent = fmtRate(s.net.up); b.textContent = fmtRate(s.net.down); }
      else { a.textContent = fmtRate(s.disk.read); b.textContent = fmtRate(s.disk.write); if (s2) s2.textContent = s.disk.pct == null ? '' : `${Math.round(s.disk.pct)}% used`; }
    },
  };
}

function tempsWidget(w, ctx) {
  const el = root('temps', w, `<div class="two"><div><h3>CPU</h3><div class="big c">${dash}</div></div><div><h3>GPU</h3><div class="big g">${dash}</div></div></div>`);
  const c = $(el, '.c'), g = $(el, '.g');
  return {
    el,
    update(s) {
      const ct = s.cpu && s.cpu.temp, gt = s.gpu && s.gpu.temp;
      c.textContent = fmtTemp(ct, ctx.units); c.className = 'big c ' + heat(ct);
      g.textContent = fmtTemp(gt, ctx.units); g.className = 'big g ' + heat(gt);
    },
  };
}

function fpsWidget(w) {
  const el = root('fps', w, `<h3 class="ttl">${esc(w.opts.title || 'FPS')}</h3><div class="big v">${dash}</div><div class="sub s1"></div><div class="sub s2"></div><div class="sub s3"></div>`);
  if (!w.opts.color) el.style.setProperty('--accent', 'var(--cpu)');
  const v = $(el, '.v'), s1 = $(el, '.s1'), s2 = $(el, '.s2'), s3 = $(el, '.s3');
  return {
    el,
    update(s) {
      const f = s.fps, st = s.status || {};
      if (f) {
        v.textContent = String(Math.round(f.fps));
        // each value on its own line: 1% low, frame time, then the game
        s1.innerHTML = f.low1 ? `1% low <b>${Math.round(f.low1)}</b>` : '';
        s2.innerHTML = f.ms ? `<b>${Number(f.ms).toFixed(1)}</b> ms` : '';
        s3.innerHTML = f.process ? `<b>${esc(f.process.charAt(0).toUpperCase() + f.process.slice(1))}</b>` : '';
      } else {
        v.textContent = dash;
        s2.textContent = ''; s3.textContent = '';
        s1.textContent = st.source !== 'helper' ? 'needs the sensor helper' : !st.fpsSupported ? 'update the sensor helper' : st.fpsError ? 'could not start: admin?' : 'waiting for a game…';
      }
    },
  };
}

function sensorWidget(w, ctx) {
  const el = root('sensor', w, `<h3 class="ttl"></h3><div class="big v">${dash}</div><div class="track thin"><div class="fill"></div></div>`);
  if (!w.opts.color) el.style.setProperty('--accent', 'var(--cpu)');
  const ttl = $(el, '.ttl'), v = $(el, '.v'), fill = $(el, '.fill');
  const guess = (w.opts.sensorId || '').split(' / ').slice(-1)[0] || 'Sensor';
  ttl.textContent = w.opts.title || guess;
  return {
    el,
    update(s) {
      const d = s.sensors && s.sensors[w.opts.sensorId];
      if (!d) { v.textContent = w.opts.sensorId ? dash : 'pick a sensor'; fill.style.width = '0'; return; }
      let val = d.v, unit = w.opts.unit || d.u;
      if (d.u === '°C' && !w.opts.unit) { v.textContent = fmtTemp(val, ctx.units); v.className = 'big v ' + heat(val); }
      else { v.textContent = val.toFixed(w.opts.decimals || 0) + (unit ? ' ' + unit : ''); v.className = 'big v'; }
      fill.style.width = Math.max(0, Math.min(100, (val / (w.opts.max || 100)) * 100)) + '%';
    },
  };
}

function clockWidget(w) {
  const el = root('clock', w, '<div class="clk"><div class="big tm"></div><div class="sub dt"></div></div>');
  const tm = $(el, '.tm'), dt = $(el, '.dt');
  const tick = () => {
    const d = new Date();
    const o = { hour: '2-digit', minute: '2-digit', hour12: !!w.opts.hour12 };
    if (w.opts.seconds) o.second = '2-digit';
    tm.textContent = d.toLocaleTimeString([], o);
    dt.textContent = w.opts.date === false ? '' : d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  };
  tick();
  const id = setInterval(tick, 1000);
  return { el, update() {}, destroy() { clearInterval(id); } };
}

function labelWidget(w) {
  const el = root('label', w, '<div class="lbl"></div>');
  const l = $(el, '.lbl');
  l.textContent = w.opts.text || 'Label';
  l.style.setProperty('--sz', w.opts.size || 3);
  return { el, update() {} };
}

function graphWidget(w) {
  const el = root('graph', w, '<canvas></canvas><div class="legend"></div>');
  const cv = $(el, 'canvas'), legend = $(el, '.legend');
  const series = w.opts.series && w.opts.series.length ? w.opts.series : ['cpu', 'gpu'];
  legend.innerHTML = series.map((s) => `<i class="l-${s}"></i>${s.toUpperCase()} <b class="pv" data-s="${s}">${dash}</b>`).join(' ');
  const pv = {}; legend.querySelectorAll('.pv').forEach((b) => { pv[b.dataset.s] = b; });
  const draw = () => {
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const x = cv.getContext('2d');
    x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
    const cs = getComputedStyle(el);
    x.strokeStyle = cs.getPropertyValue('--line').trim() || '#222a37'; x.lineWidth = 1;
    [0.25, 0.5, 0.75].forEach((f) => { x.beginPath(); x.moveTo(0, H * f); x.lineTo(W, H * f); x.stroke(); });
    x.fillStyle = cs.getPropertyValue('--muted').trim() || '#888'; x.font = '9px system-ui, sans-serif'; x.textBaseline = 'bottom';
    [0.25, 0.5, 0.75].forEach((f) => x.fillText(Math.round((1 - f) * 100) + '%', 3, H * f - 1));
    const colors = { cpu: cs.getPropertyValue('--cpu').trim() || '#6ea8fe', gpu: cs.getPropertyValue('--gpu').trim() || '#a8cbff' };
    for (const sName of series) {
      const arr = history[sName];
      x.beginPath(); x.strokeStyle = colors[sName]; x.lineWidth = 2; x.lineJoin = 'round';
      let started = false;
      arr.forEach((v, i) => {
        if (v == null) { started = false; return; }
        const px = W - (arr.length - 1 - i) * (W / (history.len - 1));
        const py = H - 3 - (v / 100) * (H - 6);
        if (!started) { x.moveTo(px, py); started = true; } else x.lineTo(px, py);
      });
      x.stroke();
    }
  };
  const ro = new ResizeObserver(draw); ro.observe(cv);
  return {
    el,
    update() {
      for (const sName of series) { const arr = history[sName], v = arr[arr.length - 1]; if (pv[sName]) pv[sName].textContent = v == null ? dash : Math.round(v) + '%'; }
      draw();
    },
    destroy() { ro.disconnect(); },
  };
}

const deckPage = new Map(); // widget id -> page index (survives re-render)

function deckWidget(w, ctx) {
  const el = root('deck', w, '<nav class="tabs"></nav><div class="grid"></div>');
  const tabs = $(el, '.tabs'), grid = $(el, '.grid');
  const pages = w.opts.pages || [];
  let armed = null, armTimer = null;
  let swiped = false; // true for a moment after a swipe, so the click that follows it presses nothing
  const keyEls = new Map();
  // outline a key for a moment: 'ok' in the accent colour, 'bad' in red (a later mark replaces an earlier one)
  const marks = new WeakMap();
  const mark = (k, cls) => {
    clearTimeout(marks.get(k));
    k.classList.remove('ok', 'bad'); k.classList.add(cls);
    marks.set(k, setTimeout(() => k.classList.remove('ok', 'bad'), cls === 'bad' ? 700 : 450));
  };

  const disarm = () => {
    clearTimeout(armTimer);
    if (armed) { armed.el.classList.remove('armed'); $(armed.el, '.lb').textContent = armed.label; armed = null; }
  };
  function draw() {
    disarm(); keyEls.clear();
    let pi = deckPage.get(w.id) || 0; if (pi >= pages.length) pi = 0;
    tabs.innerHTML = '';
    tabs.style.display = pages.length > 1 ? '' : 'none';
    pages.forEach((p, i) => {
      const b = document.createElement('button');
      b.textContent = p.name; b.className = i === pi ? 'on' : '';
      b.onclick = (e) => { e.stopPropagation(); deckPage.set(w.id, i); draw(); };
      tabs.appendChild(b);
    });
    const dc = w.opts.cols || 4, nb = pages[pi] ? pages[pi].buttons.length : 0;
    grid.style.gridTemplateColumns = `repeat(${dc}, minmax(0, 1fr))`;
    el.style.setProperty('--dc', dc);
    el.style.setProperty('--dr', Math.max(1, Math.ceil(nb / dc)));
    el.style.setProperty('--tabh', pages.length > 1 ? '34px' : '0px');
    grid.innerHTML = '';
    for (const b of (pages[pi] ? pages[pi].buttons : [])) {
      const k = document.createElement('button');
      k.className = 'key' + (b.color ? ' tint' : '');
      if (b.color) k.style.setProperty('--tint', b.color);
      k.innerHTML = `<span class="ic">${iconHtml(b.icon)}</span><span class="lb"></span>`;
      $(k, '.lb').textContent = b.label || '';
      k.onclick = (e) => {
        if (ctx.preview) return;
        e.stopPropagation();
        if (swiped) return;
        if (b.confirm) {
          if (!armed || armed.id !== b.id) {
            disarm(); armed = { id: b.id, el: k, label: b.label || '' };
            k.classList.add('armed'); $(k, '.lb').textContent = 'Tap again';
            armTimer = setTimeout(disarm, 3000); return;
          }
          disarm();
        }
        // instant feedback on the tap itself; the PC's answer (flash) only changes it if the press failed
        mark(k, ctx.press && ctx.press(b.id) !== false ? 'ok' : 'bad');
      };
      keyEls.set(b.id, k);
      grid.appendChild(k);
    }
  }
  draw();

  /* Swipe left / right (or drag with a mouse) to change page. Vertical scrolling is left to the browser. */
  const go = (d) => {
    const cur = deckPage.get(w.id) || 0, ni = Math.max(0, Math.min(pages.length - 1, cur + d));
    if (ni === cur) return false;
    deckPage.set(w.id, ni); draw();
    if (grid.animate) grid.animate([{ transform: `translateX(${d * 36}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 180, easing: 'ease-out' });
    const on = tabs.querySelector('.on');
    if (on) { const a = on.getBoundingClientRect(), b = tabs.getBoundingClientRect(); tabs.scrollLeft += a.left - b.left - (b.width - a.width) / 2; }
    return true;
  };
  if (!ctx.preview && pages.length > 1) {
    let s = null;
    const move = (e) => {
      if (!s || e.pointerId !== s.id) return;
      const dx = e.clientX - s.x, dy = e.clientY - s.y;
      if (!s.on && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.3) s.on = true; // a horizontal drag, not a tap or a scroll
      if (!s.on) return;
      const cur = deckPage.get(w.id) || 0, edge = (dx > 0 && cur === 0) || (dx < 0 && cur >= pages.length - 1);
      grid.style.transition = 'none';
      grid.style.transform = `translateX(${dx * (edge ? 0.2 : 0.6)}px)`; // follows the finger, resists at the first / last page
    };
    const up = (e) => {
      if (!s || e.pointerId !== s.id) return;
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      const dx = e.clientX - s.x, was = s.on; s = null;
      if (!was) return;
      swiped = true; setTimeout(() => { swiped = false; }, 80); // the click that follows a swipe must not press a button
      grid.style.transition = 'transform .15s ease-out'; grid.style.transform = '';
      setTimeout(() => { grid.style.transition = ''; }, 170);
      if (e.type === 'pointerup' && Math.abs(dx) >= Math.max(40, grid.clientWidth * 0.15)) go(dx < 0 ? 1 : -1);
    };
    grid.addEventListener('pointerdown', (e) => {
      if (e.button > 0 || s) return;
      s = { x: e.clientX, y: e.clientY, id: e.pointerId, on: false };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });
    grid.addEventListener('click', (e) => { if (swiped) { e.stopPropagation(); e.preventDefault(); } }, true);
  }

  return {
    el, update() {},
    flash(id, ok) {
      const k = keyEls.get(id); if (!k) return false;
      mark(k, ok ? 'ok' : 'bad'); return true;
    },
    destroy() { clearTimeout(armTimer); },
  };
}

/* ---------- media player ---------- */
const fmtTime = (ms) => {
  const t = Math.max(0, Math.floor((ms || 0) / 1000)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};
const mediaBtn = (cls, icon, label) => `<button type="button" class="mb ${cls}" aria-label="${label}">${iconHtml('lucide:' + icon)}</button>`;

function mediaWidget(w, ctx) {
  const showArt = w.opts.art !== false, showCtl = w.opts.controls !== false;
  const el = root('media', w, `<div class="mp${showArt ? '' : ' noart'}">
    <div class="art"><img alt=""><span class="ph">${iconHtml('lucide:music')}</span></div>
    <div class="mi">
      <h3 class="ttl"></h3>
      <div class="tt"></div><div class="ar"></div>
      <div class="sk"><span class="tc">0:00</span><input class="scr" type="range" min="0" max="1000" step="1" value="0" aria-label="Position"><span class="td">0:00</span></div>
      ${showCtl ? `<div class="ct">${mediaBtn('prev', 'skip-back', 'Previous')}${mediaBtn('pp', 'play', 'Play or pause')}${mediaBtn('next', 'skip-forward', 'Next')}</div>` : ''}
    </div></div>`);
  if (!w.opts.color) el.style.setProperty('--accent', 'var(--cpu)');
  const ttl = $(el, '.ttl'), tt = $(el, '.tt'), ar = $(el, '.ar'), scr = $(el, '.scr'), tc = $(el, '.tc'), td = $(el, '.td');
  const img = $(el, 'img'), art = $(el, '.art'), pp = $(el, '.pp'), prev = $(el, '.prev'), next = $(el, '.next');
  const mp = $(el, '.mp');
  let m = null, at = 0, dragging = false, artMsg = null, shownArt = null;
  const title = w.opts.title || 'Now playing';
  ttl.textContent = title;

  // the position moves on by itself between updates, so the bar glides instead of jumping once a second
  const here = () => {
    if (!m) return 0;
    const p = m.status === 'playing' ? m.pos + (Date.now() - at) * (m.rate || 1) : m.pos;
    return m.dur ? Math.min(m.dur, Math.max(0, p)) : Math.max(0, p);
  };
  const paint = () => {
    if (!m) return;
    const p = dragging ? (scr.value / 1000) * m.dur : here();
    if (!dragging && m.dur) scr.value = String(Math.round((p / m.dur) * 1000));
    tc.textContent = fmtTime(p);
    scr.style.setProperty('--p', (m.dur ? (p / m.dur) * 100 : 0) + '%');
  };
  const send = (msg) => { if (!ctx.preview && ctx.media) ctx.media(msg); };
  if (pp) pp.onclick = (e) => { e.stopPropagation(); send({ cmd: 'toggle' }); };
  if (prev) prev.onclick = (e) => { e.stopPropagation(); send({ cmd: 'prev' }); };
  if (next) next.onclick = (e) => { e.stopPropagation(); send({ cmd: 'next' }); };
  scr.addEventListener('input', () => { if (!m || !m.dur) return; dragging = true; paint(); });
  scr.addEventListener('change', () => {
    if (!m || !m.dur) { dragging = false; return; }
    const ms = Math.round((scr.value / 1000) * m.dur);
    // show the new place at once; the PC's answer arrives with the next update
    m.pos = ms; at = Date.now(); dragging = false; paint();
    send({ cmd: 'seek', ms });
  });
  scr.addEventListener('pointerdown', (e) => e.stopPropagation());

  const showArtNow = () => {
    const ok = showArt && artMsg && m && artMsg.key === m.key && artMsg.art;
    const src = ok ? artMsg.art : null;
    if (src !== shownArt) { shownArt = src; if (src) img.src = src; else img.removeAttribute('src'); }
    art.classList.toggle('has', !!src);
  };
  const tick = setInterval(() => { if (m && m.status === 'playing' && !dragging) paint(); }, 250);

  if (ctx.preview) {
    // the editor shows a sample so the tile can be sized and coloured
    m = { status: 'paused', title: 'Song title', artist: 'Artist · Album', pos: 72000, dur: 225000, rate: 1, seek: true, prev: true, next: true, toggle: true };
    tt.textContent = m.title; ar.textContent = m.artist; td.textContent = fmtTime(m.dur); scr.disabled = true; paint();
    if (pp) pp.innerHTML = iconHtml('lucide:pause');
  }

  return {
    el,
    update(s) {
      if (ctx.preview) return;
      const nm = s.media;
      if (!nm) {
        m = null; mp.classList.add('idle'); mp.classList.remove('live');
        ttl.textContent = title;
        tt.textContent = s.status && s.status.mediaSupported === false ? 'Not supported on this PC' : 'Nothing playing';
        ar.textContent = s.status && s.status.mediaSupported === false ? 'Needs Windows 10 or 11, or Spotify or Music on a Mac' : 'Play something on the PC';
        tc.textContent = '0:00'; td.textContent = '0:00'; scr.value = '0'; scr.disabled = true; scr.style.setProperty('--p', '0%');
        if (pp) pp.innerHTML = iconHtml('lucide:play');
        showArtNow();
        return;
      }
      const changed = !m || m.key !== nm.key;
      m = nm; at = Date.now();
      mp.classList.remove('idle'); mp.classList.add('live');
      ttl.textContent = (nm.status === 'paused' ? 'Paused' : nm.status === 'stopped' ? 'Stopped' : title) + (nm.app ? ' · ' + nm.app : '');
      if (changed || tt.textContent !== nm.title) { tt.textContent = nm.title || 'Unknown'; ar.textContent = [nm.artist, nm.album].filter(Boolean).join(' · '); }
      td.textContent = nm.dur ? fmtTime(nm.dur) : '';
      scr.disabled = !nm.seek;
      mp.classList.toggle('noseek', !nm.seek);
      if (pp) { pp.innerHTML = iconHtml('lucide:' + (nm.status === 'playing' ? 'pause' : 'play')); pp.disabled = !nm.toggle; }
      if (prev) prev.disabled = !nm.prev;
      if (next) next.disabled = !nm.next;
      if (!dragging) paint();
      showArtNow();
    },
    art(msg) { artMsg = msg; showArtNow(); },
    destroy() { clearInterval(tick); },
  };
}

function createWidget(w, ctx) {
  w.opts = w.opts || {};
  switch (w.type) {
    case 'cpu': case 'gpu': return ringWidget(w.type, w, ctx);
    case 'ram': case 'vram': return barWidget(w.type, w);
    case 'net': case 'disk': return ioWidget(w.type, w);
    case 'temps': return tempsWidget(w, ctx);
    case 'sensor': return sensorWidget(w, ctx);
    case 'fps': return fpsWidget(w);
    case 'media': return mediaWidget(w, ctx);
    case 'clock': return clockWidget(w);
    case 'label': return labelWidget(w);
    case 'graph': return graphWidget(w);
    case 'deck': return deckWidget(w, ctx);
    default: { const el = root('unknown', w, 'unknown widget'); return { el, update() {} }; }
  }
}

/* ---------- grid placement ---------- */
export function place(cell, w, set) {
  const we = cell.firstElementChild; if (we && we.classList.contains('w')) we.classList.toggle('compact', w.h <= 1);
  cell.style.left = (w.x / set.cols) * 100 + '%';
  cell.style.top = (w.y / set.rows) * 100 + '%';
  cell.style.width = (w.w / set.cols) * 100 + '%';
  cell.style.height = (w.h / set.rows) * 100 + '%';
}

export function renderLayout(container, set, ctx) {
  container.innerHTML = '';
  container.classList.add('lay');
  const items = [];
  for (const w of set.widgets) {
    const cell = document.createElement('div');
    cell.className = 'cell';
    place(cell, w, set);
    const wd = createWidget(w, ctx);
    cell.appendChild(wd.el);
    place(cell, w, set);
    container.appendChild(cell);
    items.push({ w, cell, wd });
  }
  return {
    items,
    update(s) { items.forEach((i) => i.wd.update(s)); },
    flash(id, ok) { items.forEach((i) => i.wd.flash && i.wd.flash(id, ok)); },
    art(msg) { items.forEach((i) => i.wd.art && i.wd.art(msg)); },
    destroy() { items.forEach((i) => i.wd.destroy && i.wd.destroy()); container.innerHTML = ''; },
  };
}
