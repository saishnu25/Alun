import { startTour } from './tour.js';
import { whatsNewSteps } from './whatsnew.js';
import { TYPES, renderLayout, place, applyTheme, pushHistory, iconHtml } from '/shared/widgets.js';

const [token, startTab] = location.hash.slice(1).split('/');
const $ = (s, r = document) => r.querySelector(s);

/* ---------- tiny DOM helpers ---------- */
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') e[k] = v;
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
const html = (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content.firstChild; };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const uid = (p = 'w') => p + '_' + Math.random().toString(16).slice(2, 10);
const clone = (o) => JSON.parse(JSON.stringify(o));

const api = (method, path, body) => fetch(path, {
  method, headers: { 'x-admin': token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
}).then((r) => r.json());

/* ---------- state ---------- */
let S = null;                 // { settings, layout, info, status, platform }
const isMac = () => !!(S && S.platform === 'darwin');
let orient = 'landscape';
let profileId = null;
let selId = null;
let deckSel = { page: 0, btn: 0 };
let view = null, lastStats = null;
let sensorCache = null, iconIndex = null;
const units = { temp: 'C' };
const STAGE = { landscape: { w: 740, h: 335 }, portrait: { w: 370, h: 730 } };
const BAR = 46; // the top bar a phone shows above the layout

const profile = () => S.layout.profiles.find((p) => p.id === profileId) || S.layout.profiles[0];
const curSet = () => profile().layouts[orient];
const curWidget = () => curSet().widgets.find((w) => w.id === selId);

/* ---------- saving ---------- */
let saveT = null;
/* The "saved" state is just a checkmark (its name shows on hover); anything else (Saving…, Save failed, No room…) stays as text. */
function setSaved(txt) {
  const box = $('#saved');
  if (/^Saved\b/.test(txt)) {
    box.innerHTML = '<span class="tick" tabindex="0" role="img" aria-label="Saved" data-tip="Saved"><span class="ico" style="--m:url(/icons/lucide/check.svg)"></span></span>';
  } else box.textContent = txt;
}
/* ----- undo / redo (layout changes made within ~0.7 s count as one step) ----- */
const undoStack = [], redoStack = [];
let baseline = null, windowOpen = false, winT = null, restoring = false;
function noteChange() {
  if (restoring || baseline === null) return;
  if (!windowOpen) { undoStack.push(baseline); if (undoStack.length > 60) undoStack.shift(); redoStack.length = 0; windowOpen = true; }
  clearTimeout(winT); winT = setTimeout(() => { baseline = JSON.stringify(S.layout); windowOpen = false; }, 700);
  updateUndoButtons();
}
function updateUndoButtons() { const u = $('#undo'), r = $('#redo'); if (u) u.disabled = !undoStack.length; if (r) r.disabled = !redoStack.length; }
function restoreLayout(json) {
  S.layout = JSON.parse(json);
  clearTimeout(winT); windowOpen = false; baseline = json;
  if (!S.layout.profiles.some((p) => p.id === profileId)) profileId = S.layout.activeProfile;
  if (!curSet().widgets.some((w) => w.id === selId)) selId = null;
  restoring = true; scheduleSave(); restoring = false;
  renderAll(); updateUndoButtons();
}
function undo() { if (!undoStack.length) return; redoStack.push(JSON.stringify(S.layout)); restoreLayout(undoStack.pop()); setSaved('Undone'); }
function redo() { if (!redoStack.length) return; undoStack.push(JSON.stringify(S.layout)); restoreLayout(redoStack.pop()); setSaved('Redone'); }

function scheduleSave() {
  noteChange();
  setSaved('Saving…'); clearTimeout(saveT);
  saveT = setTimeout(async () => { try { await api('PUT', '/api/layout', S.layout); setSaved('Saved ✓'); } catch { setSaved('Save failed'); } }, 250);
}
let settingsT = null;
function saveSettings(patch, immediate) {
  Object.assign(S.settings, patch);
  clearTimeout(settingsT);
  const go = async () => { const r = await api('PUT', '/api/settings', patch); Object.assign(S.settings, r); setSaved('Saved ✓'); };
  setSaved('Saving…');
  if (immediate) go(); else settingsT = setTimeout(go, 400);
}

/* ---------- modal helpers ---------- */
function modal(content, onCancel) {
  const m = $('#modal'); m.innerHTML = ''; m.append(content); m.hidden = false;
  const onKey = (e) => { if (e.key === 'Escape') cancel(); };
  const close = () => { m.hidden = true; m.innerHTML = ''; window.removeEventListener('keydown', onKey); };
  const cancel = () => { close(); if (onCancel) onCancel(); };
  m.onclick = (e) => { if (e.target === m) cancel(); };
  window.addEventListener('keydown', onKey);
  return close;
}
function askText(title, value = '') {
  return new Promise((resolve) => {
    const inp = el('input', { type: 'text', value });
    let close;
    const done = (v) => { close(); resolve(v); };
    const form = el('form', { class: 'dialog', onsubmit: (e) => { e.preventDefault(); done(inp.value.trim() || null); } },
      el('h3', {}, title), inp,
      el('div', { class: 'foot' }, el('button', { type: 'button', class: 'btn', onclick: () => done(null) }, 'Cancel'), el('button', { class: 'btn primary' }, 'OK')));
    close = modal(form, () => resolve(null)); inp.focus(); inp.select();
  });
}
function askConfirm(title, text) {
  return new Promise((resolve) => {
    let close;
    const done = (v) => { close(); resolve(v); };
    close = modal(el('div', { class: 'dialog' }, el('h3', {}, title), el('div', { class: 'small' }, text),
      el('div', { class: 'foot' }, el('button', { class: 'btn', onclick: () => done(false) }, 'Cancel'), el('button', { class: 'btn danger', onclick: () => done(true) }, 'Confirm'))), () => resolve(false));
  });
}

/* ---------- form field builders ---------- */
const row = (label, ...ctl) => el('div', { class: 'row' }, label ? el('label', {}, label) : null, el('div', { class: 'grow', style: 'display:flex;gap:6px;align-items:center' }, ...ctl));
const textIn = (value, on, ph = '') => el('input', { type: 'text', value: value ?? '', placeholder: ph, oninput: (e) => on(e.target.value) });
const numIn = (value, min, max, on, step = 1) => el('input', { type: 'number', value, min, max, step, oninput: (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) on(clamp(v, min, max)); } });
const check = (label, value, on) => el('label', { style: 'display:flex;gap:6px;align-items:center;margin:4px 0' }, el('input', { type: 'checkbox', checked: !!value, onchange: (e) => on(e.target.checked) }), label);
function selectIn(options, value, on) {
  const s = el('select', { onchange: (e) => on(e.target.value) }, options.map(([v, l]) => el('option', { value: v }, l)));
  s.value = value; return s;
}
function colorIn(value, fallback, on) {
  const c = el('input', { type: 'color', value: value || fallback, oninput: (e) => on(e.target.value) });
  const clear = el('button', { class: 'btn sm', title: 'Use default', onclick: () => { on(''); c.value = fallback; } }, 'reset');
  return [c, clear];
}

const TYPE_ICON = { cpu: 'cpu', gpu: 'monitor', graph: 'chart-line', ram: 'memory-stick', vram: 'layers', net: 'network', disk: 'hard-drive', temps: 'thermometer', sensor: 'gauge', clock: 'clock', fps: 'gamepad-2', media: 'music', label: 'type', deck: 'layout-grid' };
const TILE_LABEL = { media: 'Media', temps: 'Temps', sensor: 'Sensor', graph: 'Graph', deck: 'Deck', label: 'Text' };
const ic = (name) => html(`<span class="ico" style="--m:url(/icons/lucide/${name}.svg)"></span>`);
function stepper(label, value, on, max = 24) {
  const min = 2;
  return el('div', { class: 'stepper' }, el('span', { class: 'sl' }, label),
    el('div', { class: 'sc' },
      el('button', { class: 'sb', disabled: value <= min, title: `Remove the last ${label.toLowerCase().replace(/s$/, '')}`, onclick: () => on(-1) }, ic('minus')),
      el('b', {}, String(value)),
      el('button', { class: 'sb', disabled: value >= max, title: `Add a ${label.toLowerCase().replace(/s$/, '')}`, onclick: () => on(1) }, ic('plus'))));
}
const PAL_KEY = 'zero-palette-order';
function paletteOrder() {
  let saved = []; try { saved = JSON.parse(localStorage.getItem(PAL_KEY) || '[]'); } catch {}
  const all = Object.keys(TYPES);
  return [...saved.filter((t) => all.includes(t)), ...all.filter((t) => !saved.includes(t))];
}
function refreshPalette() {
  const box = $('#palette'), rail = $('#rail-palette'); if (!box) return;
  const counts = {}; curSet().widgets.forEach((w) => { counts[w.type] = (counts[w.type] || 0) + 1; });
  box.innerHTML = ''; if (rail) rail.innerHTML = '';
  for (const t of paletteOrder()) {
    const d = TYPES[t];
    const n = counts[t] || 0;
    const title = n ? `${d.label} is already on this screen. Click to add another. Drag to reorder.` : `Add ${d.label}. Drag to reorder.`;
    const tile = el('button', { class: 'tile' + (n ? ' used' : ''), title, draggable: 'true', 'data-type': t, onclick: () => addWidget(t) },
      ic(TYPE_ICON[t]), el('span', { class: 'tl' }, TILE_LABEL[t] || d.label), n ? el('span', { class: 'tb' }, n > 1 ? '\u00d7' + n : '\u2713') : null);
    box.append(tile);
    if (rail) rail.append(el('button', { class: 'rbtn' + (n ? ' used' : ''), title, onclick: () => addWidget(t) }, ic(TYPE_ICON[t]), n ? el('i', { class: 'rdot' }) : null));
  }
  // drag tiles to put the widgets you use most first (order is remembered on this PC)
  let dragging = null;
  box.ondragstart = (e) => { const t = e.target.closest('.tile'); if (!t) return; dragging = t; t.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', t.dataset.type); } catch {} };
  box.ondragover = (e) => {
    if (!dragging) return; e.preventDefault();
    const over = e.target.closest('.tile'); if (!over || over === dragging) return;
    const r = over.getBoundingClientRect();
    const before = (e.clientX - r.left) < r.width / 2 || (e.clientY - r.top) < r.height * 0.25 && e.clientX < r.right;
    box.insertBefore(dragging, before ? over : over.nextSibling);
  };
  box.ondrop = (e) => e.preventDefault();
  box.ondragend = () => {
    if (!dragging) return; dragging.classList.remove('dragging'); dragging = null;
    const order = [...box.querySelectorAll('.tile')].map((x) => x.dataset.type);
    try { localStorage.setItem(PAL_KEY, JSON.stringify(order)); } catch {}
    refreshPalette();
  };
}

/* ---------- LEFT: profiles + palette ---------- */
function uniqueName(base) {
  const names = new Set(S.layout.profiles.map((p) => p.name));
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
}
function addProfile(p, msg) {
  S.layout.profiles.push(p); profileId = p.id; selId = null; deckSel = { page: 0, btn: 0 };
  scheduleSave(); renderAll(); setSaved(msg);
}
function renderLeft() {
  const L = $('#left'); const keepTop = L.scrollTop; L.innerHTML = '';
  const ps = S.layout.profiles;
  const sel = selectIn(ps.map((p) => [p.id, p.name + (p.id === S.layout.activeProfile ? '  \u2605' : '')]), profileId, (v) => { profileId = v; selId = null; deckSel = { page: 0, btn: 0 }; renderAll(); });
  const reid = (p) => { p.id = uid('p'); for (const o of ['landscape', 'portrait']) p.layouts[o].widgets.forEach((w) => (w.id = uid())); return p; };
  const pb = (icon, label, fn, cls = '', extra = {}) => el('button', { class: 'btn sm pbtn ' + cls, onclick: fn, ...extra }, ic(icon), label);
  const full = el('div', { class: 'full' },
    el('h4', {}, 'Profile'), sel,
    el('div', { class: 'btns pbtns' },
      pb('plus', 'New', async () => {
        const n = await askText('New profile name', uniqueName('New profile')); if (!n) return;
        const p = reid(clone(profile())); p.name = n;
        for (const o of ['landscape', 'portrait']) p.layouts[o].widgets = [];
        addProfile(p, `Created "${n}" \u2014 now editing it`);
      }, '', { title: 'Start a blank profile' }),
      pb('copy', 'Duplicate', () => {
        const p = reid(clone(profile())); p.name = uniqueName(profile().name + ' Copy');
        addProfile(p, `Duplicated \u2014 now editing "${p.name}"`);
      }, '', { title: 'Copy this profile and switch to the copy' }),
      pb('pencil', 'Rename', async () => { const n = await askText('Rename profile', profile().name); if (n) { profile().name = n; scheduleSave(); renderLeft(); } }),
      pb('star', 'Favorite', () => { S.layout.activeProfile = profileId; api('POST', '/api/active', { id: profileId }); renderLeft(); }, '', { title: 'Make this the favorite: the profile the device opens on' }),
      pb('trash-2', 'Delete', async () => { if (!(await askConfirm('Delete profile', `Delete "${profile().name}"?`))) return; S.layout.profiles = ps.filter((p) => p.id !== profileId); if (S.layout.activeProfile === profileId) S.layout.activeProfile = S.layout.profiles[0].id; profileId = S.layout.profiles[0].id; selId = null; scheduleSave(); renderAll(); }, 'danger', { disabled: ps.length < 2 })),
    el('h4', {}, 'Screen'),
    el('div', { class: 'seg' }, ['landscape', 'portrait'].map((o) => el('button', { class: orient === o ? 'on' : '', onclick: () => { orient = o; selId = null; renderAll(); } }, o[0].toUpperCase() + o.slice(1)))),
    el('div', { class: 'stepper-group' },
      stepper('Columns', curSet().cols, (d) => changeGrid('cols', d)),
      stepper('Rows', curSet().rows, (d) => changeGrid('rows', d), 48)),
    el('div', { class: 'small' }, 'Widgets snap to these cells. Add adds empty space on the right/bottom; remove trims the last one (move widgets out of the way first).'),
    el('h4', {}, 'Add widget'),
    el('div', { class: 'small', style: 'margin:-2px 0 6px' }, 'Drag a tile to reorder this list.'),
    el('div', { id: 'palette', class: 'palette' }));
  // collapsed view: a slim rail of icons
  const rail = el('div', { class: 'rail' },
    el('button', { class: 'rbtn', title: `Profile: ${profile().name} (click to open the panel)`, onclick: () => $('#tg-left').click() }, ic('layers')),
    el('button', { class: 'rbtn' + (orient === 'landscape' ? ' on' : ''), title: 'Landscape', onclick: () => { orient = 'landscape'; selId = null; renderAll(); } }, ic('rectangle-horizontal')),
    el('button', { class: 'rbtn' + (orient === 'portrait' ? ' on' : ''), title: 'Portrait', onclick: () => { orient = 'portrait'; selId = null; renderAll(); } }, ic('rectangle-vertical')),
    el('div', { class: 'rsep' }),
    el('div', { id: 'rail-palette', class: 'rail-palette' }));
  L.append(full, rail);
  refreshPalette();
  L.scrollTop = keepTop;
  if (keepTop) requestAnimationFrame(() => { L.scrollTop = keepTop; });
}
const overlaps = (a, b) => a !== b && a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
function freeIn(list, cols, rows, w, h) {
  for (let y = 0; y + h <= rows; y++) for (let x = 0; x + w <= cols; x++) {
    const t = { x, y, w, h };
    if (!list.some((o) => overlaps(t, o))) return { x, y };
  }
  return null;
}
const freeSpot = (s, w, h) => freeIn(s.widgets, s.cols, s.rows, w, h);
/** Keeps `fixed` where it is and pushes anything it overlaps down (dir 1) or up (dir -1). Returns false if that doesn't fit. */
function pushDir(s, fixed, dir) {
  for (let guard = 0; guard < 400; guard++) {
    let hit = null;
    outer: for (const a of s.widgets) for (const b of s.widgets) { if (overlaps(a, b)) { hit = [a, b]; break outer; } }
    if (!hit) return true;
    const [a, b] = hit;
    let mover;
    if (a === fixed) mover = b; else if (b === fixed) mover = a;
    else if (dir === 1) mover = (a.y > b.y || (a.y === b.y && a.x > b.x)) ? a : b;
    else mover = (a.y < b.y || (a.y === b.y && a.x < b.x)) ? a : b;
    const other = mover === a ? b : a;
    if (dir === 1) { mover.y = other.y + other.h; if (mover.y + mover.h > s.rows) return false; }
    else { mover.y = other.y - mover.h; if (mover.y < 0) return false; }
  }
  return false;
}
/** Makes room for `w` (already at its new spot): swap with the one it landed on, else push others down, else up. */
function resolvePlacement(s, w, orig) {
  const hits = s.widgets.filter((o) => overlaps(w, o));
  if (!hits.length) return true;
  if (orig && hits.length === 1) {
    const o = hits[0], sx = o.x, sy = o.y;
    o.x = orig.x; o.y = orig.y;
    if (o.x + o.w <= s.cols && o.y + o.h <= s.rows && !s.widgets.some((p) => overlaps(o, p))) return true;
    o.x = sx; o.y = sy;
  }
  const snap = snapshot(s);
  if (pushDir(s, w, 1)) return true;
  restoreSnap(snap);
  if (pushDir(s, w, -1)) return true;
  restoreSnap(snap);
  return false;
}
const snapshot = (s) => s.widgets.map((x) => [x, x.x, x.y, x.w, x.h]);
const restoreSnap = (snap) => snap.forEach(([x, a, b, c, d]) => { x.x = a; x.y = b; x.w = c; x.h = d; });
function updateBadge() { const w = curWidget(); const b = document.querySelector('.cell.sel .badge'); if (b && w) b.textContent = `${w.w} × ${w.h}`; }
function placeAll() { const s = curSet(); if (view) view.items.forEach((it) => { if (!it.cell.classList.contains('drag')) place(it.cell, it.w, s); }); updateBadge(); }
function clampW(w, s) { w.w = clamp(w.w, 1, s.cols); w.h = clamp(w.h, 1, s.rows); w.x = clamp(w.x, 0, s.cols - w.w); w.y = clamp(w.y, 0, s.rows - w.h); }
/** Apply a geometry change to one widget; others make room or the change is refused. */
function tryGeom(w, fn) {
  const s = curSet(), snap = snapshot(s);
  fn(); clampW(w, s);
  if (!resolvePlacement(s, w, null)) { restoreSnap(snap); placeAll(); syncGeomInputs(); setSaved('No room there'); return false; }
  placeAll(); syncGeomInputs(); scheduleSave(); return true;
}
let justAdded = null;
function insertWidget(widget) {
  const s = curSet(), snap = snapshot(s);
  let pos = freeSpot(s, widget.w, widget.h), grew = false;
  while (!pos && s.rows + 1 <= 48) { s.rows++; grew = true; pos = freeSpot(s, widget.w, widget.h); }
  if (pos) Object.assign(widget, pos); else { widget.x = 0; widget.y = 0; }
  s.widgets.push(widget);
  if (!pos && !resolvePlacement(s, widget, null)) { s.widgets.pop(); restoreSnap(snap); setSaved('No room: shrink or remove something'); return false; }
  selId = widget.id; deckSel = { page: 0, btn: 0 }; justAdded = widget.id;
  scheduleSave(); renderCanvas(); renderProps(); if (grew) renderLeft();
  return true;
}
/** Grid size steppers: adding only appends empty cells; removing trims the last row/column (making room if it can). */
function changeGrid(axis, d) {
  const s = curSet(), nv = s[axis] + d;
  if (nv < 2 || nv > (axis === 'rows' ? 48 : 24)) return;
  if (d < 0) {
    const snap = snapshot(s), touched = [];
    s[axis] = nv;
    for (const w of s.widgets) {
      if (axis === 'cols' && w.x + w.w > nv) { if (w.w > 1) w.w--; else w.x = nv - 1; touched.push(w); }
      if (axis === 'rows' && w.y + w.h > nv) { if (w.h > 1) w.h--; else w.y = nv - 1; touched.push(w); }
    }
    for (const w of touched) if (!resolvePlacement(s, w, null)) { restoreSnap(snap); s[axis] = nv - d; setSaved('Not enough room: move or shrink widgets first'); renderLeft(); return; }
  } else s[axis] = nv;
  scheduleSave(); renderCanvas(); renderLeft(); renderProps();
}
function addWidget(type) {
  const s = curSet(), d = TYPES[type];
  const w = Math.min(d.w, s.cols), h = Math.min(d.h, s.rows);
  const widget = { id: uid(), type, x: 0, y: 0, w, h, opts: {} };
  if (type === 'graph') widget.opts.series = ['cpu', 'gpu'];
  if (type === 'sensor') Object.assign(widget.opts, { sensorId: '', decimals: 0, max: 100 });
  if (type === 'clock') Object.assign(widget.opts, { hour12: false, seconds: false, date: true });
  if (type === 'media') Object.assign(widget.opts, { art: true, controls: true });
  if (type === 'label') Object.assign(widget.opts, { text: 'Label', size: 3 });
  if (type === 'deck') widget.opts = { cols: 4, pages: [{ name: 'Page 1', buttons: [{ label: 'Button', icon: 'lucide:square-mouse-pointer', color: '', confirm: false, action: { type: 'hotkey', keys: '' } }] }] };
  insertWidget(widget);
}

/* ---------- CENTER: canvas ---------- */
function fitFrame() {
  const wrap = $('#stagewrap'), frame = $('#frame');
  const st = STAGE[orient];
  const fw = st.w + 24 + 4, fh = st.h + BAR + 24 + 4;
  const k = Math.min((wrap.clientWidth - 30) / fw, (wrap.clientHeight - 30) / fh, 1.6);
  frame.style.transform = `scale(${Math.max(0.2, k)})`;
  frame.style.margin = `${(fh * (k - 1)) / 2}px ${(fw * (k - 1)) / 2}px`;
}

/* each accent is a tonal pair of ONE hue: [main, lighter/softer tone], one pair for dark screens and one for light */
const ACCENTS = [
  { n: 'Bosphorus', dark: ['#6ea8fe', '#a8cbff'], light: ['#2563eb', '#6a9bf5'] },
  { n: 'Coral Sea', dark: ['#d97757', '#f0a487'], light: ['#c2512d', '#e0845e'] },
  { n: 'Ha Long Bay', dark: ['#5fbf8a', '#9ddcb9'], light: ['#1f8a55', '#5fb78a'] },
  { n: 'Strait of Magellan', dark: ['#a78bfa', '#cbb9fd'], light: ['#6d4aff', '#a28bff'] },
  { n: 'Dover Chalk', dark: ['#d6d2c6', '#9a968b'], light: ['#3b3833', '#8a857a'] },
  { n: 'Great Barrier Reef', dark: ['#f472b6', '#f9b4d6'], light: ['#d02670', '#e86aa6'] },
  { n: 'Raja Ampat', dark: ['#2dd4bf', '#93e9dd'], light: ['#0d8a7c', '#3fb0a2'] },
  { n: 'Strait of Malacca', dark: ['#e9b44c', '#f3d28e'], light: ['#a86b12', '#cf9a3c'] },
];
/* screen colours: Dark and Light, plus variations on each (base decides light or dark text, borders and accents) */
const MODES = [
  { n: 'Dark', base: 'dark', bg: '#1c1b1a', card: '#2a2927', text: '#f1efe8' },
  { n: 'Light', base: 'light', bg: '#f5f3ec', card: '#ffffff', text: '#211f1c' },
  { n: 'Mariana Trench', hint: 'Deep ocean at midnight (dark)', base: 'dark', bg: '#101722', card: '#19232f', text: '#e6edf5' },
  { n: 'Red Sea', hint: 'Deep red water (dark)', base: 'dark', bg: '#1b1416', card: '#291e21', text: '#f4e8ea' },
  { n: 'Milford Sound', hint: 'Dark green fjord (dark)', base: 'dark', bg: '#121a16', card: '#1b2620', text: '#e7f0ea' },
  { n: 'Gold Coast', hint: 'Warm sand (light)', base: 'light', bg: '#f6efe3', card: '#fffaf1', text: '#2b2118' },
  { n: 'Strait of Dover', hint: 'Morning fog over the channel (light)', base: 'light', bg: '#edf0f3', card: '#ffffff', text: '#1c232b' },
];
function applyMode() {
  const th = S && S.layout.theme; if (!th) return;
  const root = document.documentElement;
  root.dataset.mode = th.mode || 'dark';
  // the editor wears the same colours as the device screen (see the --t-* variables in editor.css)
  root.style.setProperty('--t-bg', th.bg); root.style.setProperty('--t-card', th.card); root.style.setProperty('--t-text', th.text);
  root.style.setProperty('--e-accent', th.cpu);
  const hex = th.cpu.replace('#', ''), r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), bl = parseInt(hex.slice(4, 6), 16);
  root.style.setProperty('--e-accent-fg', (0.299 * r + 0.587 * g + 0.114 * bl) > 150 ? '#1a1917' : '#ffffff');
}

/* top bar: text next to the icons, or icons only (the highlight is re-measured because the buttons change width) */
function applyTabsMode() {
  document.documentElement.dataset.tabs = S && S.settings.compactTabs ? 'icons' : 'text';
  requestAnimationFrame(() => { moveInd(); setTimeout(moveInd, 60); });
}

/* the phone's top bar, so the preview looks like the screen in your hand */
function renderDeviceBar(width) {
  const screen = $('#screen');
  applyTheme(screen, S.layout.theme);
  screen.style.width = width + 'px';
  $('#devhost').textContent = S.host || 'This computer';
  $('#devprofile').hidden = S.layout.profiles.length < 2;
  $('#devprofile').textContent = profile().name;
}
function tickClock() {
  const o = { hour: '2-digit', minute: '2-digit' }, c = S && S.settings.clock;
  if (c === '12' || c === '24') o.hourCycle = c === '12' ? 'h12' : 'h23';
  $('#devclock').textContent = new Date().toLocaleTimeString([], o);
}
tickClock(); setInterval(tickClock, 1000);

function renderCanvas() {
  const canvas = $('#canvas'), s = curSet(), st = STAGE[orient];
  canvas.style.width = st.w + 'px'; canvas.style.height = st.h + 'px';
  canvas.style.setProperty('--cols', s.cols); canvas.style.setProperty('--rows', s.rows);
  canvas.classList.toggle('empty', !s.widgets.length);
  applyTheme(canvas, S.layout.theme);
  canvas.style.background = S.layout.theme.bg;
  applyMode();
  renderDeviceBar(st.w);
  let lay = canvas.querySelector('.lay');
  if (view) view.destroy();
  if (!lay) { lay = el('div'); canvas.append(lay); }
  view = renderLayout(lay, s, { units, preview: true });
  lay.classList.add('edit');
  for (const it of view.items) {
    const { w, cell } = it;
    cell.dataset.id = w.id;
    cell.classList.toggle('sel', w.id === selId);
    cell.append(el('div', { class: 'selbox' }), el('div', { class: 'badge' }), ...['nw', 'ne', 'sw', 'se'].map((d) => el('div', { class: 'rz ' + d, 'data-dir': d })));
    if (w.id === justAdded) { cell.classList.add('pop'); justAdded = null; }
    cell.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const wasSel = selId === w.id;
      selId = w.id;
      document.querySelectorAll('.cell.sel').forEach((c) => c.classList.remove('sel'));
      cell.classList.add('sel');
      if (!wasSel) { deckSel = { page: 0, btn: 0 }; renderProps(); }
      startDrag(e, w, cell, e.target.classList.contains('rz') ? 'resize' : 'move', e.target.dataset.dir);
    });
  }
  if (lastStats) view.update(lastStats);
  updateBadge(); refreshPalette();
  fitFrame();
}

function startDrag(e, w, cell, mode, dir = 'se') {
  const s = curSet(), canvas = $('#canvas'), rect = canvas.getBoundingClientRect();
  const k = rect.width / canvas.offsetWidth;                       // editor zoom
  const cw = rect.width / s.cols, ch = rect.height / s.rows;       // cell size in screen px
  const o = { x: e.clientX, y: e.clientY, wx: w.x, wy: w.y, ww: w.w, wh: w.h };
  const base = snapshot(s);
  const lay = canvas.querySelector('.lay');
  let last = { x: w.x, y: w.y, w: w.w, h: w.h }, started = false, ph = null, changed = false;
  const orig = { x: w.x, y: w.y };

  const begin = () => {
    started = true;
    canvas.classList.add('gridon');
    if (mode === 'move') {
      cell.classList.add('drag');
      ph = el('div', { class: 'cell ph' }, el('div'));
      lay.append(ph); place(ph, w, s);
    }
  };
  const move = (ev) => {
    const dx = (ev.clientX - o.x), dy = (ev.clientY - o.y);
    if (!started) { if (Math.abs(dx) + Math.abs(dy) < 4) return; begin(); }
    const gx = Math.round(dx / cw), gy = Math.round(dy / ch);
    restoreSnap(base);
    if (mode === 'move') {
      w.x = clamp(o.wx + gx, 0, s.cols - w.w); w.y = clamp(o.wy + gy, 0, s.rows - w.h);
      // the card follows the pointer freely (iOS style); the dashed slot shows where it will land
      cell.style.left = ((o.wx / s.cols) * canvas.offsetWidth + dx / k) + 'px';
      cell.style.top = ((o.wy / s.rows) * canvas.offsetHeight + dy / k) + 'px';
      cell.style.width = (w.w / s.cols) * 100 + '%'; cell.style.height = (w.h / s.rows) * 100 + '%';
    } else {
      let nx = o.wx, ny = o.wy, nw = o.ww, nh = o.wh;
      if (dir.includes('e')) nw = clamp(o.ww + gx, 1, s.cols - o.wx);
      if (dir.includes('w')) { nx = clamp(o.wx + gx, 0, o.wx + o.ww - 1); nw = o.ww + (o.wx - nx); }
      if (dir.includes('s')) nh = clamp(o.wh + gy, 1, s.rows - o.wy);
      if (dir.includes('n')) { ny = clamp(o.wy + gy, 0, o.wy + o.wh - 1); nh = o.wh + (o.wy - ny); }
      Object.assign(w, { x: nx, y: ny, w: nw, h: nh });
    }
    if (resolvePlacement(s, w, mode === 'move' ? { x: o.wx, y: o.wy } : null)) last = { x: w.x, y: w.y, w: w.w, h: w.h };
    else { restoreSnap(base); Object.assign(w, last); resolvePlacement(s, w, mode === 'move' ? { x: o.wx, y: o.wy } : null); }
    changed = changed || w.x !== orig.x || w.y !== orig.y || w.w !== o.ww || w.h !== o.wh;
    if (ph) place(ph, w, s);
    placeAll(); syncGeomInputs();
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    canvas.classList.remove('gridon');
    if (ph) ph.remove();
    if (cell.classList.contains('drag')) { cell.classList.remove('drag'); place(cell, w, s); }
    if (started && changed) scheduleSave();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up, { once: true });
}

/* ---------- RIGHT: properties ---------- */
const geom = {};
function syncGeomInputs() { const w = curWidget(); if (!w) return; for (const k of ['x', 'y', 'w', 'h']) if (geom[k]) geom[k].value = w[k]; }

function renderProps() {
  const R = $('#right'); R.innerHTML = '';
  const w = curWidget();
  if (!w) {
    R.append(el('div', { class: 'emptybox' },
      el('div', { class: 'eh' }, 'Nothing selected'),
      el('div', { class: 'small' }, 'Click a widget on the screen to edit it.'),
      el('ul', { class: 'tips' },
        el('li', {}, 'Drag a widget to move it. Others slide out of the way, or swap places.'),
        el('li', {}, 'Drag any corner of the selected widget to resize.'),
        el('li', {}, 'Arrow keys nudge, Shift+arrows resize, Delete removes.'),
        el('li', {}, isMac() ? '⌘Z undo, ⇧⌘Z redo.' : 'Ctrl+Z / Ctrl+Y undo and redo.'),
        el('li', {}, 'Faded tiles on the left are widgets already on this screen.'))));
    return;
  }
  const s = curSet();
  const touch = () => { scheduleSave(); renderCanvas(); };
  R.append(el('h4', {}, TYPES[w.type].label));

  if (['cpu', 'gpu', 'ram', 'vram', 'net', 'disk', 'fps', 'sensor', 'media'].includes(w.type))
    R.append(row('Title', textIn(w.opts.title, (v) => { w.opts.title = v; touch(); }, 'default')));
  if (!['deck', 'temps', 'clock', 'label'].includes(w.type))
    R.append(row('Color', ...colorIn(w.opts.color, (S ? S.layout.theme.cpu : '#6ea8fe'), (v) => { if (v) w.opts.color = v; else delete w.opts.color; touch(); })));

  if (w.type === 'graph') for (const sr of ['cpu', 'gpu'])
    R.append(check(sr.toUpperCase() + ' line', (w.opts.series || []).includes(sr), (v) => { const set = new Set(w.opts.series || []); v ? set.add(sr) : set.delete(sr); w.opts.series = [...set]; touch(); }));
  if (w.type === 'clock') R.append(check('12-hour', w.opts.hour12, (v) => { w.opts.hour12 = v; touch(); }), check('Show seconds', w.opts.seconds, (v) => { w.opts.seconds = v; touch(); }), check('Show date', w.opts.date !== false, (v) => { w.opts.date = v; touch(); }));
  if (w.type === 'media') R.append(check('Show cover art', w.opts.art !== false, (v) => { w.opts.art = v; touch(); }), check('Show play / skip buttons', w.opts.controls !== false, (v) => { w.opts.controls = v; touch(); }));
  if (w.type === 'label') R.append(row('Text', textIn(w.opts.text, (v) => { w.opts.text = v; touch(); })), row('Size', numIn(w.opts.size || 3, 1, 6, (v) => { w.opts.size = v; touch(); })));
  if (w.type === 'sensor') renderSensorProps(R, w, touch);
  if (w.type === 'deck') renderDeckProps(R, w, touch);

  R.append(el('h4', {}, 'Position & size'));
  const g = (k, min, max) => { geom[k] = numIn(w[k], min, max, (v) => { tryGeom(w, () => { w[k] = v; }); }); return geom[k]; };
  R.append(row('X / Y', g('x', 0, s.cols - 1), g('y', 0, s.rows - 1)), row('W / H', g('w', 1, s.cols), g('h', 1, s.rows)));
  R.append(el('div', { class: 'btns' },
    el('button', { class: 'btn', onclick: () => { const c = clone(w); c.id = uid(); insertWidget(c); } }, 'Duplicate'),
    el('button', { class: 'btn danger', onclick: removeSelected }, 'Delete')));
}

function removeSelected() {
  const s = curSet(); s.widgets = s.widgets.filter((w) => w.id !== selId); selId = null;
  scheduleSave(); renderCanvas(); renderProps();
}

/* ----- sensor picker ----- */
async function loadSensors() {
  const r = await api('GET', '/api/sensors'); sensorCache = r; return r;
}
function renderSensorProps(R, w, touch) {
  const list = el('select', { class: 'sensorlist', size: 8 });
  const filter = el('input', { type: 'text', placeholder: 'Search sensors (e.g. pump, fan, cpu package)…' });
  const info = el('div', { class: 'small' });
  const fill = () => {
    const q = filter.value.toLowerCase();
    list.innerHTML = '';
    const items = (sensorCache ? sensorCache.sensors : []).filter((x) => !q || (x.id + x.unit).toLowerCase().includes(q)).slice(0, 300);
    for (const x of items) list.append(el('option', { value: x.id, selected: x.id === w.opts.sensorId }, `${x.hw} › ${x.name}  (${x.value}${x.unit ? ' ' + x.unit : ''})`));
    info.textContent = sensorCache && sensorCache.ok ? `${items.length} shown` : 'LibreHardwareMonitor is not reachable. Start it and enable Options → Remote Web Server.';
  };
  filter.oninput = fill;
  list.onchange = () => { w.opts.sensorId = list.value; touch(); };
  R.append(row('Sensor'), filter, list, info,
    row('Decimals', numIn(w.opts.decimals || 0, 0, 3, (v) => { w.opts.decimals = v; touch(); })),
    row('Bar max', numIn(w.opts.max || 100, 1, 100000, (v) => { w.opts.max = v; touch(); })),
    row('Unit', textIn(w.opts.unit, (v) => { w.opts.unit = v; touch(); }, 'auto')));
  loadSensors().then(fill);
  fill();
}

/* ----- deck editor ----- */
const MEDIA = [['play_pause', 'Play / Pause'], ['next', 'Next track'], ['prev', 'Previous track'], ['stop', 'Stop'], ['vol_up', 'Volume up'], ['vol_down', 'Volume down'], ['mute', 'Mute']];
const ACTIONS = [['hotkey', 'Keyboard shortcut'], ['media', 'Media key'], ['text', 'Type text'], ['url', 'Open website'], ['launch', 'Launch app / file'], ['command', 'Run command'], ['lock', 'Lock PC']];

function splitArgs(s) { return [...s.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]); }
const joinArgs = (a) => (a || []).map((x) => (/\s/.test(x) ? `"${x}"` : x)).join(' ');

function renderDeckProps(R, w, touch) {
  const pages = w.opts.pages;
  deckSel.page = clamp(deckSel.page, 0, pages.length - 1);
  const page = pages[deckSel.page];
  deckSel.btn = clamp(deckSel.btn, 0, Math.max(0, page.buttons.length - 1));
  const rerender = () => { renderCanvas(); renderProps(); scheduleSave(); };

  R.append(row('Columns', numIn(w.opts.cols || 4, 1, 10, (v) => { w.opts.cols = v; touch(); })));
  R.append(el('h4', {}, 'Pages'));
  R.append(el('div', { class: 'pages' }, pages.map((p, i) => el('button', { class: i === deckSel.page ? 'on' : '', onclick: () => { deckSel = { page: i, btn: 0 }; renderProps(); } }, p.name)),
    el('button', { onclick: async () => { const n = await askText('New page name', 'Page ' + (pages.length + 1)); if (!n) return; pages.push({ name: n, buttons: [] }); deckSel = { page: pages.length - 1, btn: 0 }; rerender(); } }, '+')));
  R.append(el('div', { class: 'btns' },
    el('button', { class: 'btn sm', onclick: async () => { const n = await askText('Rename page', page.name); if (n) { page.name = n; rerender(); } } }, 'Rename page'),
    el('button', { class: 'btn sm danger', disabled: pages.length < 2, onclick: async () => { if (!(await askConfirm('Delete page', `Delete page "${page.name}" and its buttons?`))) return; pages.splice(deckSel.page, 1); deckSel = { page: 0, btn: 0 }; rerender(); } }, 'Delete page')));

  R.append(el('h4', {}, 'Buttons'));
  R.append(el('div', { class: 'bgrid' }, page.buttons.map((b, i) =>
    el('div', { class: 'bcell' + (i === deckSel.btn ? ' sel' : ''), style: b.color ? `--tint:${b.color}` : '', onclick: () => { deckSel.btn = i; renderProps(); } }, html(`<div>${iconHtml(b.icon)}</div>`), el('span', { class: 't' }, b.label || '·'))),
    el('div', { class: 'bcell', style: 'cursor:pointer', onclick: () => { page.buttons.push({ label: 'Button', icon: 'lucide:square-mouse-pointer', color: '', confirm: false, action: { type: 'hotkey', keys: '' } }); deckSel.btn = page.buttons.length - 1; rerender(); } }, '＋', el('span', { class: 't' }, 'Add'))));

  const b = page.buttons[deckSel.btn];
  if (!b) return;
  const card = el('div', { class: 'card' });
  const iconBtn = el('button', { class: 'iconbtn', onclick: () => pickIcon(b, rerender) }, html(`<span>${iconHtml(b.icon)}</span>`));
  card.append(
    row('Icon', iconBtn, textIn(b.label, (v) => { b.label = v; renderCanvas(); scheduleSave(); }, 'Label')),
    row('Color', ...colorIn(b.color, '#6ea8fe', (v) => { b.color = v; renderCanvas(); scheduleSave(); })),
    check('Ask to confirm (tap twice)', b.confirm, (v) => { b.confirm = v; renderCanvas(); scheduleSave(); }),
    row('Action', selectIn(ACTIONS, b.action.type, (v) => { b.action = { type: v }; if (v === 'launch') b.action.args = []; renderProps(); scheduleSave(); })),
  );
  const a = b.action, save = () => scheduleSave();
  if (a.type === 'hotkey') {
    const inp = textIn(a.keys, (v) => { a.keys = v; save(); }, 'e.g. ctrl+shift+m');
    const rec = el('button', { class: 'btn sm', onclick: () => recordCombo(rec, inp, (v) => { a.keys = v; save(); }) }, 'Record');
    card.append(row('Keys', inp, rec), el('div', { class: 'help' }, isMac() ? 'Names: ctrl, shift, alt (Option), cmd, enter, esc, tab, space, f1–f20, letters, digits. Macs need Alun allowed under Privacy & Security > Accessibility.' : 'Names: ctrl, shift, alt, win, enter, esc, tab, space, f1–f24, letters, digits'));
  } else if (a.type === 'media') { if (!a.key) a.key = 'play_pause'; card.append(row('Key', selectIn(MEDIA, a.key, (v) => { a.key = v; save(); }))); }
  else if (a.type === 'text') card.append(row('Text', textIn(a.text, (v) => { a.text = v; save(); })));
  else if (a.type === 'url') card.append(row('URL', textIn(a.url, (v) => { a.url = v; save(); }, 'https://…')));
  else if (a.type === 'launch') card.append(row('Path', textIn(a.target, (v) => { a.target = v; save(); }, isMac() ? 'Calculator, or /Applications/App.app' : 'C:\\Program Files\\App\\app.exe'), window.alunNative ? el('button', { class: 'btn sm', title: 'Choose a file', onclick: async () => { const p = await window.alunNative.pickFile(); if (!p) return; a.target = p; if (!b.label || b.label === 'Button') b.label = p.split(/[\\/]/).pop().replace(/\.[^.]+$/, ''); rerender(); } }, 'Browse…') : null), row('Args', textIn(joinArgs(a.args), (v) => { a.args = splitArgs(v); save(); }, 'optional')));
  else if (a.type === 'command') card.append(row('Command', textIn(a.cmd, (v) => { a.cmd = v; save(); }, isMac() ? 'pmset sleepnow' : 'shutdown /s /t 5')));
  const result = el('span', { class: 'small' });
  card.append(el('div', { class: 'btns' },
    el('button', { class: 'btn', onclick: async () => { result.textContent = '…'; clearTimeout(saveT); await api('PUT', '/api/layout', S.layout); const r = await api('POST', '/api/test-action', { action: a }); result.textContent = r.ok ? 'Ran ✓' : '✗ ' + r.err; } }, 'Test on this PC'), result),
    el('div', { class: 'btns' },
      el('button', { class: 'btn sm', disabled: deckSel.btn === 0, onclick: () => { const i = deckSel.btn; [page.buttons[i - 1], page.buttons[i]] = [page.buttons[i], page.buttons[i - 1]]; deckSel.btn--; rerender(); } }, '◀ Move'),
      el('button', { class: 'btn sm', disabled: deckSel.btn >= page.buttons.length - 1, onclick: () => { const i = deckSel.btn; [page.buttons[i + 1], page.buttons[i]] = [page.buttons[i], page.buttons[i + 1]]; deckSel.btn++; rerender(); } }, 'Move ▶'),
      el('button', { class: 'btn sm', onclick: () => { page.buttons.splice(deckSel.btn + 1, 0, clone(b)); deckSel.btn++; rerender(); } }, 'Duplicate'),
      el('button', { class: 'btn sm danger', onclick: () => { page.buttons.splice(deckSel.btn, 1); rerender(); } }, 'Remove')));
  R.append(card);
}

/* hotkey recorder */
const CODE_NAMES = { Escape: 'esc', Enter: 'enter', Tab: 'tab', Space: 'space', Backspace: 'backspace', Delete: 'delete', Insert: 'insert', Home: 'home', End: 'end', PageUp: 'pageup', PageDown: 'pagedown', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', PrintScreen: 'printscreen', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`' };
function recordCombo(btn, input, on) {
  btn.textContent = 'Press keys…';
  const handler = (e) => {
    e.preventDefault(); e.stopPropagation();
    if (/^(Control|Shift|Alt|Meta)(Left|Right)$/.test(e.code)) return;
    const mods = [e.ctrlKey && 'ctrl', e.shiftKey && 'shift', e.altKey && 'alt', e.metaKey && (isMac() ? 'cmd' : 'win')].filter(Boolean);
    let k = CODE_NAMES[e.code] || (/^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : /^Digit\d$/.test(e.code) ? e.code.slice(5) : /^F\d+$/.test(e.code) ? e.code.toLowerCase() : null);
    window.removeEventListener('keydown', handler, true); btn.textContent = 'Record';
    if (!k) return;
    const v = [...mods, k].join('+'); input.value = v; on(v);
  };
  window.addEventListener('keydown', handler, true);
}

/* icon picker */
async function pickIcon(b, done) {
  if (!iconIndex) iconIndex = await (await fetch('/icons/index.json')).json();
  let tab = /^brand:/.test(b.icon) ? 'brands' : /^lucide:/.test(b.icon) ? 'lucide' : b.icon ? 'text' : 'lucide';
  const q = el('input', { type: 'text', placeholder: 'Search icons…' });
  const grid = el('div', { class: 'igrid' });
  const seg = el('div', { class: 'seg' });
  let close;
  const choose = (icon, color) => { b.icon = icon; if (color && !b.color) b.color = color; close(); done(); };
  const draw = () => {
    seg.innerHTML = '';
    [['lucide', 'Icons'], ['brands', 'Brands & apps'], ['text', 'Emoji / text']].forEach(([id, l]) => seg.append(el('button', { class: tab === id ? 'on' : '', onclick: () => { tab = id; draw(); } }, l)));
    grid.innerHTML = '';
    const s = q.value.toLowerCase().trim();
    if (tab === 'text') {
      const t = el('input', { type: 'text', value: /^(lucide|brand):/.test(b.icon) ? '' : b.icon, placeholder: 'Paste an emoji or short text (e.g. 🎮 or F1)' });
      grid.style.display = 'block';
      grid.append(t, el('div', { class: 'foot' }, el('button', { class: 'btn primary', onclick: () => choose(t.value.slice(0, 8), '') }, 'Use this')));
      q.style.display = 'none'; return;
    }
    q.style.display = ''; grid.style.display = '';
    if (tab === 'lucide') {
      iconIndex.lucide.filter(([n, t]) => !s || n.includes(s) || t.includes(s)).slice(0, 300).forEach(([n]) =>
        grid.append(el('button', { class: b.icon === 'lucide:' + n ? 'cur' : '', title: n, onclick: () => choose('lucide:' + n, '') }, html(`<span>${iconHtml('lucide:' + n)}</span>`))));
    } else {
      iconIndex.brands.filter(([n, t]) => !s || n.includes(s) || t.toLowerCase().includes(s)).slice(0, 300).forEach(([n, t, hex]) =>
        grid.append(el('button', { class: b.icon === 'brand:' + n ? 'cur' : '', title: t, onclick: () => choose('brand:' + n, '#' + hex) }, html(`<span>${iconHtml('brand:' + n)}</span>`))));
    }
  };
  q.oninput = draw;
  close = modal(el('div', { class: 'dialog' }, el('h3', {}, 'Choose an icon'), seg, el('div', { style: 'height:8px' }), q, grid,
    el('div', { class: 'small', style: 'margin-top:8px' }, 'Icons: Lucide (ISC) · Brands: Simple Icons (CC0). Brand colors are applied automatically when the button has none.'),
    el('div', { class: 'foot' }, el('button', { class: 'btn', onclick: () => close() }, 'Close'))));
  draw(); q.focus();
}

/* ---------- SETTINGS tab ---------- */
function portRow(st) {
  const inp = el('input', { type: 'number', value: st.port, min: 1024, max: 65535, step: 1 });
  const apply = el('button', { class: 'btn primary sm', disabled: true }, 'Apply');
  const valid = () => { const v = parseInt(inp.value, 10); return v >= 1024 && v <= 65535 ? v : null; };
  const sync = () => { const v = valid(); apply.disabled = !v || v === S.settings.port; };
  const go = async () => {
    const v = valid(); if (!v || v === S.settings.port) return;
    apply.disabled = true; setSaved('Restarting\u2026');
    try { const r = await api('PUT', '/api/settings', { port: v }); Object.assign(S.settings, r); setSaved('Saved \u2713'); }
    catch { setSaved('Could not change the port'); }
  };
  inp.oninput = sync; inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
  apply.onclick = go;
  const dice = el('button', { class: 'btn sm', title: 'Pick a random port', onclick: () => { let v; do { v = 20000 + Math.floor(Math.random() * 40000); } while (v === S.settings.port); inp.value = v; sync(); } }, ic('dices'));
  return el('div', { class: 'row' }, el('label', {}, 'Port'), el('div', { class: 'grow portrow' }, inp, dice, apply));
}

function renderSettings() {
  const P = $('#settings'); P.innerHTML = '';
  const st = S.settings, th = S.layout.theme;
  const cur = ACCENTS.findIndex((a) => a.dark[0] === th.cpu || a.light[0] === th.cpu);
  const curMode = MODES.find((m) => m.bg === th.bg && m.card === th.card && m.text === th.text);
  const setMode = (m) => {
    Object.assign(th, { bg: m.bg, card: m.card, text: m.text, mode: m.base });
    const ac = ACCENTS[cur < 0 ? 0 : cur][m.base]; th.cpu = ac[0]; th.gpu = ac[1];
    applyMode(); scheduleSave(); renderCanvas(); renderSettings();
  };
  const setAccent = (a) => { const c = a[th.mode === 'light' ? 'light' : 'dark']; th.cpu = c[0]; th.gpu = c[1]; applyMode(); scheduleSave(); renderCanvas(); renderSettings(); };
  P.append(
    el('h2', {}, 'Settings'),
    el('div', { class: 'sec' }, el('h3', {}, 'General'),
      row('Temperature', selectIn([['C', '°C'], ['F', '°F']], st.tempUnit, (v) => { saveSettings({ tempUnit: v }, true); units.temp = v; renderCanvas(); })),
      row('Top bar time', selectIn([['auto', 'Follow each device'], ['12', '12-hour'], ['24', '24-hour']], st.clock || 'auto', (v) => { saveSettings({ clock: v }, true); S.settings.clock = v; tickClock(); })),
      row('Update rate', selectIn([[500, 'Fast (0.5 s)'], [1000, 'Normal (1 s)'], [2000, 'Relaxed (2 s)']], st.interval, (v) => saveSettings({ interval: +v }, true))),
      check(isMac() ? 'Open Alun when I log in' : 'Start Alun when Windows starts', st.startWithWindows, (v) => saveSettings({ startWithWindows: v }, true)),
      ...(isMac() ? [
        el('div', { class: 'help' }, 'Alun lives in the menu bar. Closing this window keeps it running for your devices; choose Quit Alun from its menu bar icon to stop everything.'),
      ] : [
        check('Keep running in the tray when I close the window', st.closeToTray, (v) => saveSettings({ closeToTray: v }, true)),
        el('div', { class: 'help' }, 'Off (default): closing the window quits Alun completely. The device only works while Alun is running. Tray → Quit always exits everything.'),
      ]),
      check('Icons only in the top bar (hover an icon to see its name)', st.compactTabs, (v) => { saveSettings({ compactTabs: v }, true); applyTabsMode(); }),
    ),
    el('div', { class: 'sec' }, el('h3', {}, 'Appearance'),
      el('div', { class: 'help' }, 'Applies to the device screen and this editor.'),
      el('div', { class: 'modes' }, MODES.map((m) => el('button', { class: 'mode' + (m === curMode ? ' on' : ''), title: m.hint || m.n, onclick: () => setMode(m) },
        el('span', { class: 'sw', style: `background:linear-gradient(135deg, ${m.bg} 50%, ${m.card} 50%)` }), m.n))),
      el('div', { class: 'help', style: 'margin-top:12px' }, 'Accent colours (CPU / GPU)' + (cur >= 0 ? ': ' + ACCENTS[cur].n : '')),
      el('div', { class: 'accents' }, ACCENTS.map((a) => { const c = a[th.mode === 'light' ? 'light' : 'dark']; return el('button', { class: 'acc' + (c[0] === th.cpu ? ' on' : ''), title: a.n, onclick: () => setAccent(a) }, el('i', { style: `background:${c[0]}` }), el('i', { style: `background:${c[1]}` })); }))),
    el('div', { class: 'sec' }, el('h3', {}, 'Connection'),
      portRow(st),
      el('div', { class: 'help' }, 'Type a port (or press the dice for a random one), then Apply. The server restarts and the app reopens here; re-add the device shortcut afterwards.'),
      el('div', { class: 'help' + (S.info && !S.info.https ? ' warn' : '') }, S.info && !S.info.https
        ? `HTTPS could not start on this ${isMac() ? 'Mac' : 'PC'}, so devices are using plain http for now. Restart Alun to try again.`
        : 'Devices always connect over HTTPS, so what travels over your Wi-Fi (including the PIN) is encrypted. Alun makes its own certificate, so the first time, your device shows a "not private / not secure" warning: choose Advanced (on iPhone: Show Details), then continue to the address.'),
      ...(isMac() ? [] : [row('LibreHardwareMonitor URL (fallback)', textIn(st.lhmUrl, (v) => saveSettings({ lhmUrl: v }), 'http://localhost:8085/data.json')),
      el('div', { class: 'help' }, 'Only used if the built-in sensor helper is not running. You can ignore this.')]),
    ),
    isMac() ? '' : el('div', { class: 'sec', id: 'helper-sec' }, el('h3', {}, 'Hardware Sensors (Built-In)')),
    el('div', { class: 'sec', id: 'updates-sec' }, el('h3', {}, 'Updates')),
    el('div', { class: 'sec' }, el('h3', {}, 'Backup'),
      el('div', { class: 'btns' },
        el('button', { class: 'btn', onclick: () => { const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(S.layout, null, 2)], { type: 'application/json' })), download: 'alun-layout.json' }); a.click(); } }, 'Export layout'),
        el('label', { class: 'btn' }, 'Import layout', el('input', { type: 'file', accept: '.json', style: 'display:none', onchange: async (e) => { const f = e.target.files[0]; if (!f) return; try { const next = await api('PUT', '/api/layout', JSON.parse(await f.text())); if (!next || !next.profiles) throw new Error('bad'); S.layout = next; noteChange(); profileId = S.layout.activeProfile; selId = null; renderAll(); setSaved('Imported ✓'); } catch { setSaved('Import failed'); } } })),
        el('button', { class: 'btn danger', onclick: async () => { if (!(await askConfirm('Reset layout', 'Replace ALL profiles, layouts and buttons with the defaults?'))) return; S.layout = await api('POST', '/api/reset-layout'); noteChange(); profileId = S.layout.activeProfile; selId = null; renderAll(); } }, 'Reset to defaults'))),
    el('div', { class: 'sec' }, el('h3', {}, 'About'),
      el('div', { class: 'help' }, `Alun${S.version ? ' v' + S.version : ''}${isMac() ? ' (Mac beta)' : ''}: a side-screen dashboard and button deck for your ${isMac() ? 'Mac' : 'PC'}.`),
      isMac() ? el('div', { class: 'help warn' }, 'The Mac version is a beta: temperatures, fans and FPS are not available on a Mac, and some buttons need permissions in System Settings. If something does not work, please report it on GitHub.') : '',
      isMac() ? el('div', { class: 'help' }, 'Icons: Lucide (ISC) and Simple Icons (CC0). See THIRD-PARTY-NOTICES.md in the app folder for full credits and licence texts.')
        : el('div', { class: 'help' }, 'Hardware sensors use LibreHardwareMonitorLib (MPL-2.0). Icons: Lucide (ISC) and Simple Icons (CC0). See THIRD-PARTY-NOTICES.md in the app folder for full credits and licence texts.'),
      isMac() ? '' : el('div', { class: 'btns' },
        el('a', { class: 'btn sm', href: 'https://github.com/LibreHardwareMonitor/LibreHardwareMonitor', target: '_blank', rel: 'noreferrer' }, 'LibreHardwareMonitor source'),
        el('a', { class: 'btn sm', href: 'https://pawnio.eu', target: '_blank', rel: 'noreferrer' }, 'PawnIO'))),
    el('div', { class: 'sec', id: 'help-sec' }, el('h3', {}, 'Help'),
      el('div', { class: 'help' }, 'New here? A short guided tour of the editor, Connect and Settings.'),
      check("Show what's new after updates", S.settings.showWhatsNew !== false, (v) => saveSettings({ showWhatsNew: v }, true)),
      el('div', { class: 'help' }, 'When Alun updates, a short tour points out what changed. Turn it off if you would rather not see it.'),
      el('div', { class: 'btns' },
        el('button', { class: 'btn', onclick: () => runTour() }, ic('circle-help'), 'Take the tour'),
        el('button', { class: 'btn', onclick: () => { const st = whatsNewSteps('', S.version, { latestOnly: true, platform: S.platform }); if (st) runTour(st); } }, ic('sparkles'), "What's new")))
  );
  renderHelper();
  renderUpdates();
}

/* ---------- updates ---------- */
let updState = null, updHooked = false;
const sn = () => window.alunNative && window.alunNative.updates;
async function renderUpdates() {
  const box = $('#updates-sec'); if (!box) return;
  const u = sn();
  const keep = box.firstChild; box.innerHTML = ''; box.append(keep);
  const ver = `Alun v${S.version || '?'}`;
  if (!u) { box.append(el('div', { class: 'help' }, ver), el('div', { class: 'help' }, 'Updates are managed in the Alun desktop app. Open this page from the app to check for updates.')); return; }
  if (!updHooked) { updHooked = true; u.onState((s) => { updState = s; if ($('#updates-sec')) renderUpdates(); }); }
  if (!updState) updState = await u.get();
  const s = updState || { state: 'dev' };
  const line = {
    dev: 'Running from source: update by pulling the latest files from GitHub and starting Alun again. The installed app updates itself.',
    idle: 'Not checked yet this session.',
    checking: 'Checking for updates\u2026',
    uptodate: `You are on the latest version${s.latest ? ' (v' + s.latest + ')' : ''}.`,
    downloading: `Version ${s.latest || ''} found. Downloading\u2026 ${s.percent || 0}%`,
    ready: `Version ${s.latest} is downloaded and ready to install.`,
    error: `Could not check for updates${s.error ? ': ' + s.error : '.'}`,
  }[s.state] || '';
  box.append(
    el('div', { class: 'upd-line' }, el('b', {}, ver), el('span', { class: 'dot ' + (s.state === 'error' ? 'bad' : s.state === 'dev' ? '' : 'ok') })),
    el('div', { class: 'help' + (s.state === 'error' ? ' warn' : '') }, line),
    s.state === 'downloading' ? el('div', { class: 'upd-bar' }, el('i', { style: `width:${s.percent || 0}%` })) : '',
    el('div', { class: 'btns' },
      s.state === 'ready' ? el('button', { class: 'btn primary', onclick: () => u.install() }, 'Restart and update') : '',
      el('button', { class: 'btn', disabled: s.state === 'dev' || s.state === 'checking' || s.state === 'downloading' || s.state === 'ready', onclick: () => u.check() }, ic('refresh-cw'), 'Check for updates')),
    el('div', { class: 'help' }, 'Alun also checks by itself every few hours. Your layouts and settings are never touched by an update.'),
  );
}

/* ---------- guided tour ---------- */
let touring = false;
function runTour(steps, after) {
  if (touring) return; touring = true;
  const tabNow = () => (document.querySelector('#tabs button.on') || {}).dataset.tab;
  const back = tabNow();
  startTour({
    steps: steps || undefined,
    mac: isMac(),
    switchTab: (t) => { const b = document.querySelector(`#tabs button[data-tab=${t}]`); if (b && tabNow() !== t) { b.click(); return true; } return false; },
    onDone: () => {
      touring = false;
      if (!S.settings.tourSeen) saveSettings({ tourSeen: true }, true);
      const b = document.querySelector(`#tabs button[data-tab=${back || 'layout'}]`); if (b) b.click();
      if (after) after();
    },
  });
}

/* ---------- built-in sensor helper ---------- */
let helperTimer = null, helperDownSince = 0;
async function renderHelper() {
  const box = $('#helper-sec'); if (!box) return;
  let h; try { h = await api('GET', '/api/helper'); } catch { return; }
  // while the helper is installed but not answering yet, look again every few seconds so the page corrects itself
  clearTimeout(helperTimer);
  if (h.supported && h.installed && !h.running) { helperDownSince = helperDownSince || Date.now(); helperTimer = setTimeout(() => { if ($('#helper-sec')) renderHelper(); }, 3000); } else helperDownSince = 0;
  const waiting = !!helperDownSince && Date.now() - helperDownSince < 30000; // not a problem yet: some laptops need up to 20 s
  const keep = box.firstChild; box.innerHTML = ''; box.append(keep);
  const msg = el('div', { class: 'help' });
  const act = async (action, label) => {
    msg.textContent = label + '…';
    const r = await api('POST', '/api/helper', { action });
    msg.textContent = r.ok ? 'Done.' : (r.err || 'Failed');
    renderHelper();
  };
  if (!h.supported) { box.append(el('div', { class: 'help' }, isMac() ? 'On Apple Silicon, Alun reads CPU and GPU use, unified memory, disk, network and battery itself; no helper is needed. Temperatures, fans and FPS are not available on a Mac.' : 'Sensor helper is Windows-only.')); return; }
  const state = h.running ? `Running${h.admin ? ' (administrator)' : ', NOT elevated, so some sensors are missing'}${h.version ? ' · v' + h.version : ''}`
    : h.installed ? (waiting ? 'Starting…' : 'Installed but not running') : h.bundled ? 'Not installed yet' : 'Helper not built yet';
  box.append(
    el('div', { class: 'help' }, el('span', { class: 'dot ' + (h.running ? 'ok' : waiting ? '' : 'bad') }), ' ', state),
    el('div', { class: 'help' }, 'Reads CPU temperature, power, fans and more without needing the LibreHardwareMonitor app. Installing asks for administrator approval once (it registers an on-demand task that Alun starts and stops with itself). Alun itself stays non-admin.'),
    // PawnIO is optional: only mention it (as a plain note, not a warning) when it is the reason CPU temperature is missing
    h.running && h.pawnio === false && !(lastStats && lastStats.status && lastStats.status.cpuTemp) ? el('div', { class: 'help' }, 'Optional: the PawnIO driver is not installed, so CPU temperature and some motherboard sensors are unavailable. Press Install PawnIO below to add it (one admin prompt; it comes from the official PawnIO source through winget). Some anti-cheat systems dislike it, see DISCLAIMER.md.') : '',
    h.running && h.bundledVersion && h.version && h.bundledVersion !== h.version ? el('div', { class: 'help warn' }, `A newer helper (v${h.bundledVersion}) is bundled with Alun. Press "Repair / update" below (one admin prompt) to use it. The FPS widget needs it.`) : '',
    h.installed && h.insecure ? el('div', { class: 'help warn' }, 'Security update needed: the helper is installed in a folder that other programs on this PC can change, and Windows starts it with administrator rights. Press "Repair / update" below (one admin prompt) to move it to Program Files, where only administrators can change it.') : '',
    h.installed && !h.running && waiting ? el('div', { class: 'help' }, 'The helper is starting. Some laptops take up to 20 seconds; this page updates by itself.') : '',
    h.installed && !h.running && !waiting ? el('div', { class: 'help warn' }, 'The helper is registered but is not answering yet. It can take up to 20 seconds to start on some laptops. Press Restart helper, then Refresh. If it stays like this' + (h.lastResult ? ` (Windows task result ${h.lastResult >>> 0})` : '') + ', press Repair / update. A log is kept at C:\\Program Files\\Alun\\Sensors\\helper.log. Antivirus or Smart App Control can also block an unsigned helper.') : '',
    !h.bundled ? el('div', { class: 'help warn' }, 'AlunSensors.exe is missing. Run helper\\build-helper.bat once (needs the free .NET 10 SDK), then reopen Alun. See README.') : '',
    el('div', { class: 'btns' },
      h.bundled ? el('button', { class: 'btn sm', onclick: () => act('install', h.installed ? 'Repairing' : 'Installing') }, h.installed ? 'Repair / update' : 'Install helper') : '',
      h.running && h.pawnio === false && !(lastStats && lastStats.status && lastStats.status.cpuTemp) ? el('button', { class: 'btn sm primary', onclick: async () => { if (await askConfirm('Install PawnIO', 'Install the optional PawnIO driver (namazso.PawnIO) through Windows Package Manager? Windows will ask for administrator approval. Some anti-cheat systems dislike kernel drivers.')) act('pawnio', 'Installing PawnIO'); } }, 'Install PawnIO') : '',
      h.installed ? el('button', { class: 'btn sm', onclick: () => act('stop', 'Stopping').then(() => act('start', 'Starting')) }, 'Restart helper') : '',
      h.installed ? el('button', { class: 'btn sm danger', onclick: async () => { if (await askConfirm('Remove helper', 'Remove the sensor helper and its startup task?')) act('remove', 'Removing'); } }, 'Remove') : ''),
    msg,
  );
}

/* ---------- CONNECT tab ---------- */
let connectSeq = 0;
/* the four lines under Live status; redrawn on every stats message while the Connect tab is open */
const statusDot = (ok) => el('span', { class: 'dot ' + (ok ? 'ok' : 'bad') });
function liveStatusRows(stt) {
  if (isMac()) return [
    el('div', {}, statusDot(stt.devices > 0), `${stt.devices || 0} device(s) connected`),
    el('div', {}, statusDot(true), 'CPU, unified memory, disk and network are live.'),
    el('div', {}, statusDot(stt.gpuSource === 'apple'), stt.gpuSource === 'apple' ? 'GPU use read from macOS (Apple Silicon)' : 'No GPU data (Alun reads the GPU on Apple Silicon Macs)'),
    el('div', {}, statusDot(false), 'Temperatures and fans are not available on a Mac: macOS only gives them to apps running as administrator.'),
  ];
  return [
    el('div', {}, statusDot(stt.devices > 0), `${stt.devices || 0} device(s) connected`),
    el('div', {}, statusDot(stt.lhm), stt.lhm ? (stt.source === 'helper' ? 'Built-in sensor helper running' : 'Using LibreHardwareMonitor app (fallback)') : 'No sensor source (install the helper in Settings for CPU temp and extra sensors)'),
    el('div', {}, statusDot(!!stt.gpuSource), stt.gpuSource ? `GPU data from ${stt.gpuSource === 'lhm' ? 'hardware sensors' : 'nvidia-smi'}` : 'No GPU data yet'),
    el('div', {}, statusDot(stt.cpuTemp), stt.cpuTemp ? 'CPU temperature available' : 'No CPU temperature (install the sensor helper and PawnIO driver, see Settings)'),
  ];
}
function refreshLiveStatus() {
  const box = $('#live-status');
  if (box && lastStats) box.replaceChildren(...liveStatusRows(lastStats.status || {}));
}

async function renderConnect() {
  const seq = ++connectSeq;
  const P = $('#connect');
  const info = (await api('GET', '/api/state')).info;
  const qr = await api('GET', '/api/qr');
  if (seq !== connectSeq) return;
  S.info = info; P.innerHTML = '';
  const stt = lastStats ? lastStats.status : {};
  P.append(
    el('h2', {}, 'Connect your device'),
    el('div', { class: 'help' }, `Device and ${isMac() ? 'Mac' : 'PC'} must be on the same Wi-Fi.`),
    el('div', { class: 'sec', style: 'display:flex;gap:22px;align-items:center;flex-wrap:wrap' },
      el('div', { class: 'qr' }, el('img', { src: qr.dataUrl })),
      el('div', {},
        el('div', { class: 'help' }, 'Scan the code with your device\'s camera (it signs in for you), or open this address in its browser:'),
        el('div', { class: 'urls' }, (S.info.urls.length ? S.info.urls : [`http://<this-pc>:${S.info.port}`]).map((u) => el('div', {}, el('code', {}, u)))),
        el('div', { class: 'help', style: 'margin-top:12px' }, 'PIN'),
        el('div', { class: 'pin' }, S.settings.pin),
        el('div', { class: 'btns' },
          el('button', { class: 'btn sm', onclick: async () => { const r = await api('POST', '/api/regenerate-pin'); S.settings.pin = r.pin; renderConnect(); } }, 'New PIN'),
          el('button', { class: 'btn sm', onclick: () => navigator.clipboard && navigator.clipboard.writeText(S.info.urls[0] || '') }, 'Copy URL')),
        el('div', { class: 'help' }, 'Then add it to your Home Screen (iPhone: Share, Add to Home Screen. Android: menu, Install app or Add to Home screen) for a full-screen app. A new PIN signs out all devices.'))),
    el('div', { class: 'sec' }, el('h3', {}, 'Live status'),
      el('div', { class: 'status-list', id: 'live-status' }, ...liveStatusRows(stt))),
  );
}

/* ---------- websocket ---------- */
function connectWs() {
  const ws = new WebSocket(`ws://${location.host}/ws?admin=${token}`);
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'stats') {
      lastStats = m; pushHistory(m); view && view.update(m);
      $('#chip-devices').textContent = `${m.status.devices || 0} device${m.status.devices === 1 ? '' : 's'}`;
      $('#chip-devices').className = 'chip ' + (m.status.devices ? 'ok' : '');
      $('#chip-lhm').hidden = isMac(); // a Mac has no sensor helper to be on or off
      $('#chip-lhm').textContent = m.status.lhm ? 'Sensors on' : 'Sensors off';
      $('#chip-lhm').className = 'chip ' + (m.status.lhm ? 'ok' : 'bad');
      if ($('#tab-connect').classList.contains('on')) refreshLiveStatus();
    } else if (m.t === 'layout' && S && m.active !== S.layout.activeProfile) { S.layout.activeProfile = m.active; renderLeft(); }
  };
  ws.onclose = () => setTimeout(connectWs, 1500);
}

/* ---------- boot ---------- */
function renderAll() { renderLeft(); renderCanvas(); renderProps(); renderSettings(); }

function moveInd() {
  const nav = $('#tabs'), on = nav.querySelector('button.on'), ind = nav.querySelector('.ind');
  if (!on || !ind) return;
  nav.style.setProperty('--x', on.offsetLeft + 'px'); nav.style.setProperty('--w', on.offsetWidth + 'px');
}
document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => {
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.id === 'tab-' + b.dataset.tab));
  if (b.dataset.tab === 'connect') renderConnect();
  if (b.dataset.tab === 'layout') requestAnimationFrame(fitFrame);
  moveInd();
}));

window.addEventListener('resize', () => { fitFrame(); moveInd(); });
moveInd(); requestAnimationFrame(() => { moveInd(); $('#tabs').classList.add('ready'); });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(moveInd);
function setupPanels() {
  const tab = $('#tab-layout'); let st = {};
  try { st = JSON.parse(localStorage.getItem('zero-panels') || '{}'); } catch {}
  const save = () => { try { localStorage.setItem('zero-panels', JSON.stringify(st)); } catch {} };
  const LW = [200, 480, 236], RW = [260, 560, 340];
  const apply = () => {
    tab.classList.toggle('no-left', !!st.left); tab.classList.toggle('no-right', !!st.right);
    if (st.left) tab.style.removeProperty('--lw'); else tab.style.setProperty('--lw', (st.lw || LW[2]) + 'px');
    if (st.right) tab.style.removeProperty('--rw'); else tab.style.setProperty('--rw', (st.rw || RW[2]) + 'px');
    save(); setTimeout(fitFrame, 200); requestAnimationFrame(fitFrame);
  };
  $('#tg-left').onclick = () => { st.left = !st.left; apply(); };
  $('#tg-right').onclick = () => { st.right = !st.right; apply(); };
  // drag handles to resize the side panels
  for (const [id, side] of [['rz-l', 'l'], ['rz-r', 'r']]) {
    const h = $('#' + id); const lim = side === 'l' ? LW : RW;
    h.onpointerdown = (e) => {
      e.preventDefault(); h.setPointerCapture(e.pointerId); tab.classList.add('resizing'); h.classList.add('on');
      const move = (ev) => {
        const r = tab.getBoundingClientRect();
        const v = Math.round(Math.max(lim[0], Math.min(lim[1], side === 'l' ? ev.clientX - r.left : r.right - ev.clientX)));
        st[side === 'l' ? 'lw' : 'rw'] = v; tab.style.setProperty(side === 'l' ? '--lw' : '--rw', v + 'px'); fitFrame();
      };
      const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); tab.classList.remove('resizing'); h.classList.remove('on'); save(); fitFrame(); };
      h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
    };
    h.ondblclick = () => { delete st[side === 'l' ? 'lw' : 'rw']; apply(); };
  }
  apply();
}
window.addEventListener('keydown', (e) => {
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName) || !$('#modal').hidden) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
    if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); return; }
  }
  if (e.key === 'Escape' && selId) { selId = null; renderCanvas(); renderProps(); return; }
  const w = curWidget(); if (!w || !$('#tab-layout').classList.contains('on')) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelected(); return; }
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (d) {
    e.preventDefault();
    tryGeom(w, () => { if (e.shiftKey) { w.w += d[0]; w.h += d[1]; } else { w.x += d[0]; w.y += d[1]; } });
  }
});
$('#stagewrap').addEventListener('pointerdown', (e) => { if (e.target.id === 'stagewrap' || e.target.id === 'canvas') { selId = null; renderCanvas(); renderProps(); } });

(async function boot() {
  setupPanels();
  $('#undo').onclick = undo; $('#redo').onclick = redo;
  $('#tour-btn').onclick = () => runTour();
  if (!token) { document.body.innerHTML = '<p style="padding:30px">Open this editor from the Alun app.</p>'; return; }
  S = await api('GET', '/api/state');
  if (isMac()) {
    $('#undo').title = 'Undo (⌘Z)'; $('#redo').title = 'Redo (⇧⌘Z)';
    $('#hint').textContent = $('#hint').textContent.replace('Ctrl+Z', '⌘Z');
  }
  $('#beta').hidden = !isMac();
  profileId = S.layout.activeProfile;
  baseline = JSON.stringify(S.layout); updateUndoButtons();
  setSaved('Saved');
  units.temp = S.settings.tempUnit;
  applyTabsMode();
  renderAll();
  connectWs();
  if (startTab === 'settings') document.querySelector('#tabs button[data-tab=settings]').click();
  // After an update: show what changed, once, unless the user turned that off. A brand-new install gets the normal tour instead.
  const cur = S.version || '', fresh = !S.settings.tourSeen;
  const news = !fresh && S.settings.showWhatsNew !== false && cur ? whatsNewSteps(S.settings.lastSeenVersion, cur, { platform: S.platform }) : null;
  if (cur && S.settings.lastSeenVersion !== cur) saveSettings({ lastSeenVersion: cur }, true); // remembered even when switched off, so turning it on later doesn't replay old news
  if (fresh) setTimeout(runTour, 900);
  else if (news) setTimeout(() => runTour(news, offerHelperRepair), 900);
  else offerHelperRepair();
})();

/* Older versions installed the sensor helper where any program could swap it; offer the one-click fix at start-up. */
async function offerHelperRepair() {
  let h; try { h = await api('GET', '/api/helper'); } catch { return; }
  if (!h || !h.installed || !h.insecure || !h.bundled) return;
  if (!(await askConfirm('Security update for the sensor helper', 'The sensor helper is installed in a folder that other programs on this PC can change, and Windows starts it with administrator rights. Move it to Program Files now, where only administrators can change it? Windows asks for administrator approval once.'))) return;
  setSaved('Updating the sensor helper…');
  const r = await api('POST', '/api/helper', { action: 'install' }).catch(() => ({ ok: false }));
  setSaved(r.ok ? 'Sensor helper updated ✓' : 'Helper update failed: see Settings');
  renderHelper();
}
