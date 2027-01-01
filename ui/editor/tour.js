// Guided tour: dims the page, spotlights one part of the editor at a time and explains it.
// Steps may switch tabs. The caller supplies callbacks so this file stays free of editor state.

const STEPS = [
  { title: 'Welcome to Alun', text: 'Alun turns your phone, tablet or any smart device into a live PC dashboard and a button deck. This 1-minute tour shows where everything is. You can skip it any time and replay it from Settings.' },
  { tab: 'layout', target: '#left', side: 'right', title: 'Profiles and layout', text: 'A profile is a complete screen. Make several (gaming, work, streaming), pick which one is your Favorite (the one your device opens on), choose Landscape or Portrait, and set the grid size. Add widgets such as CPU, GPU, graphs, clock or a button deck from the list below.' },
  { tab: 'layout', target: '#frame', side: 'left', title: 'Your device screen', text: 'This is a live preview of the device. Drag a widget to move it, drag a corner to resize it, press Delete to remove it and use the arrow keys to nudge it. Everything saves automatically.' },
  { tab: 'layout', target: '#right', side: 'left', title: 'Widget settings', text: 'Click a widget to edit it here: colours, titles, which sensor to show. For a button deck you also set what each button does: hotkeys, media keys, typing text, opening links or apps.' },
  { tab: 'layout', target: '#undo, #redo', side: 'bottom', title: 'Undo and redo', text: 'Made a mistake? Undo and redo (Ctrl+Z / Ctrl+Y) cover every layout change.' },
  { tab: 'connect', target: '#connect .sec', side: 'bottom', title: 'Connect your device', text: 'Put your device on the same Wi-Fi as this PC, scan the QR code (or type the address) and enter the PIN. Then add it to your Home Screen for a full-screen app.' },
  { tab: 'settings', target: '#settings .sec', side: 'bottom', title: 'Settings', text: 'Temperature unit, update speed, starting at login, the server port for your device connection, and the look of the device screen.' },
  { tab: 'settings', target: '#helper-sec', side: 'top', title: 'Hardware sensors', text: 'Install the built-in sensor helper once to get CPU temperature, power, fans and FPS. It asks for administrator approval one time.' },
  { tab: 'settings', target: '#updates-sec', side: 'top', title: 'Updates', text: 'See your version and check for updates here. The installed app also checks by itself and keeps your layouts and settings.' },
  { title: 'You are all set', text: 'Replay this tour any time with the ? button at the top, or from Settings, Help.' },
];

/* a Mac has no sensor helper, is not a "PC" and uses the Command key */
const forMac = (steps) => steps.filter((s) => s.target !== '#helper-sec').map((s) => ({ ...s, text: s.text.replace(/\bPC\b/g, 'Mac').replace('Ctrl+Z / Ctrl+Y', '⌘Z / ⇧⌘Z') }));

export function startTour({ steps = STEPS, switchTab, onDone, mac }) {
  if (mac) steps = forMac(steps);
  const root = document.createElement('div');
  root.id = 'tour';
  root.innerHTML = '<div class="tour-block"></div><div class="tour-spot"></div><div class="tour-card" role="dialog" aria-modal="true" aria-live="polite"></div>';
  document.body.append(root);
  const spot = root.querySelector('.tour-spot'), card = root.querySelector('.tour-card');
  let i = 0, token = 0;

  // a step's target is one element, or several separated by a comma (Undo and Redo together); each part is its FIRST match
  const visible = (sel) => sel.split(',').map((part) => document.querySelector(part.trim())).filter((e) => e && e.getBoundingClientRect().width > 0);
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const sig = (els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(','); }).join('|');
  // Resolves as soon as the target is on screen and has stopped moving (about 3 frames), instead of after a fixed delay.
  async function waitFor(sel) {
    const t0 = performance.now(); let last = '', same = 0;
    while (performance.now() - t0 < 1500) {
      const els = visible(sel);
      if (els.length) { const k = sig(els); same = k === last ? same + 1 : 0; last = k; if (same >= 2) return els; } else { last = ''; same = 0; }
      await frame();
    }
    return visible(sel);
  }

  async function show() {
    const my = ++token, s = steps[i];
    if (s.tab) switchTab(s.tab);
    const t = s.target ? await waitFor(s.target) : [];
    if (my !== token) return;
    if (t[0] && t[0].scrollIntoView) t[0].scrollIntoView({ block: 'nearest' });
    card.innerHTML = '';
    const h = document.createElement('h3'); h.textContent = s.title;
    const p = document.createElement('p'); p.textContent = s.text;
    const dots = document.createElement('div'); dots.className = 'tour-dots';
    steps.forEach((_, k) => { const d = document.createElement('i'); if (k === i) d.className = 'on'; dots.append(d); });
    const btns = document.createElement('div'); btns.className = 'tour-btns';
    const mk = (label, cls, fn) => { const b = document.createElement('button'); b.className = 'btn ' + cls; b.textContent = label; b.onclick = fn; return b; };
    const last = i === steps.length - 1;
    if (!last) btns.append(mk('Skip', 'sm', () => end()));
    const sp = document.createElement('span'); sp.style.flex = '1'; btns.append(sp);
    if (i > 0) btns.append(mk('Back', 'sm', () => go(-1)));
    const next = mk(last ? 'Done' : i === 0 ? 'Start' : 'Next', 'primary sm', () => (last ? end() : go(1)));
    btns.append(next);
    card.append(h, p, dots, btns);
    place(t, s.side);
    card.classList.add('go'); // from the second placement on, the card glides along with the outline
    next.focus();
    // catch a layout that settles a moment later (a tab drawing its content)
    setTimeout(() => { if (my === token && s.target) place(visible(s.target), s.side); }, 250);
  }

  function place(els, side) {
    const W = innerWidth, H = innerHeight, m = 12;
    const cw = Math.min(380, W - 24);
    card.style.width = cw + 'px'; // set the width first, so the height measured below is the real one
    if (!els || !els.length) {
      // no target (welcome / last step): centre the card in the window
      spot.style.cssText = 'display:none';
      const ch = card.offsetHeight || 200;
      card.style.cssText = `width:${cw}px;left:${(W - cw) / 2}px;top:${Math.max(12, (H - ch) / 2)}px`;
      return;
    }
    // one box around all targets (Undo and Redo together), kept 3 px inside the window so its ring is never cut off
    let l = Infinity, tp = Infinity, rt = -Infinity, bt = -Infinity;
    for (const e of els) { const r = e.getBoundingClientRect(); l = Math.min(l, r.left); tp = Math.min(tp, r.top); rt = Math.max(rt, r.right); bt = Math.max(bt, r.bottom); }
    const pad = 6, edge = 3;
    const x = Math.max(edge, l - pad), y = Math.max(edge, tp - pad);
    const w = Math.min(W - edge, rt + pad) - x, h = Math.min(H - edge, bt + pad) - y;
    spot.style.cssText = `display:block;left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
    const ch = card.offsetHeight || 200;
    let left, top;
    const fits = { right: x + w + m + cw <= W, left: x - m - cw >= 0, bottom: y + h + m + ch <= H, top: y - m - ch >= 0 };
    const order = [side, 'bottom', 'right', 'left', 'top'];
    const pick = order.find((o) => fits[o]) || 'inside';
    if (pick === 'right') { left = x + w + m; top = y; }
    else if (pick === 'left') { left = x - m - cw; top = y; }
    else if (pick === 'bottom') { left = x; top = y + h + m; }
    else if (pick === 'top') { left = x; top = y - m - ch; }
    else { left = x + 16; top = y + 16; }
    left = Math.min(Math.max(12, left), W - cw - 12); top = Math.min(Math.max(12, top), H - ch - 12);
    card.style.cssText = `left:${left}px;top:${top}px;width:${cw}px`;
  }

  const go = (d) => { i = Math.min(steps.length - 1, Math.max(0, i + d)); show(); };
  function end() {
    token++;
    window.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', relayout);
    root.remove();
    onDone && onDone();
  }
  const relayout = () => { const s = steps[i]; place(s.target ? visible(s.target) : [], s.side); };
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); if (i < steps.length - 1) go(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(-1); }
  }
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', relayout);
  show();
  return { end };
}
