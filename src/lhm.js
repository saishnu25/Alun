'use strict';
/* LibreHardwareMonitor remote-web-server reader.
   LHM serves its whole sensor tree at /data.json; we flatten it, so the app can show
   CPU temps, AMD GPUs, fans/pumps, disk and network rates, or any sensor the user picks. */

const num = (s) => {
  const m = /-?\d+(?:[.,]\d+)?/.exec(String(s));
  return m ? parseFloat(m[0].replace(',', '.')) : null;
};

function kindOf(node) {
  const s = ((node.Text || '') + ' ' + (node.ImageURL || '')).toLowerCase();
  if (/nvidia|geforce|rtx|gtx|radeon|ati\.png|gpu|intel arc|arc a\d/.test(s)) return 'gpu';
  if (/ryzen|intel|core i|xeon|threadripper|epyc|cpu|amd/.test(s)) return 'cpu';
  return null;
}

/** root -> flat list of {id, hw, kind, group, name, value, unit} */
function flatten(root) {
  const out = [];
  (function walk(node, chain) {
    chain = chain.concat(node);
    const kids = node.Children || [];
    if (kids.length) { kids.forEach((k) => walk(k, chain)); return; }
    const raw = node.Value;
    if (raw == null || raw === '') return;
    const value = num(raw);
    if (value == null) return;
    const unit = String(raw).replace(/^\s*-?[\d.,]+\s*/, '').trim();
    let kind = null;
    for (let i = chain.length - 2; i >= 1 && !kind; i--) kind = kindOf(chain[i]);
    out.push({
      id: chain.slice(1).map((n) => n.Text).join(' / '),
      hw: (chain[2] && chain[2].Text) || '',
      kind: kind || 'other',
      group: (chain[chain.length - 2] && chain[chain.length - 2].Text) || '',
      name: node.Text || '', value, unit,
    });
  })(root, []);
  return out;
}

/** Built-in helper (AlunSensors.exe) JSON -> same flat entry shape as flatten() */
const HW_KIND = { Cpu: 'cpu', GpuNvidia: 'gpu', GpuAmd: 'gpu', GpuIntel: 'gpu' };
function flattenHelper(data) {
  const list = (data && data.sensors) || [];
  return list
    .filter((s) => s && Number.isFinite(s.value))
    .map((s) => ({
      id: `${s.hw} / ${s.type} / ${s.name}`,
      hw: s.hw, kind: HW_KIND[s.hwType] || 'other', group: s.type,
      name: s.name, value: s.value, unit: s.unit || '',
    }));
}

const RATE = { 'B/s': 1, 'KB/s': 1024, 'MB/s': 1048576, 'GB/s': 1073741824 };
const toBytes = (e) => e.value * (RATE[e.unit] || 1);

function summarize(entries) {
  const out = { cpu: null, gpu: null, net: null, disk: null };

  const pickHw = (kind, prefer) => {
    const names = [...new Set(entries.filter((e) => e.kind === kind).map((e) => e.hw))];
    if (!names.length) return null;
    names.sort((a, b) => prefer(a) - prefer(b));
    return names[0];
  };

  const cpuHw = pickHw('cpu', () => 0);
  if (cpuHw) {
    const e = entries.filter((x) => x.hw === cpuHw && x.kind === 'cpu');
    const temps = e.filter((x) => x.unit === '°C');
    const pref = ['CPU Package', 'Core (Tctl/Tdie)', 'CPU (Tctl/Tdie)', 'Tctl/Tdie', 'Core (Tdie)', 'CPU Total'];
    let t = null;
    for (const p of pref) { const f = temps.find((x) => x.name === p); if (f) { t = f.value; break; } }
    if (t == null && temps.length) t = Math.max(...temps.map((x) => x.value));
    const pw = e.find((x) => x.unit === 'W' && x.name === 'Package') || e.find((x) => x.unit === 'W' && x.name === 'CPU Package') || e.find((x) => x.unit === 'W');
    const clocks = e.filter((x) => x.unit === 'MHz' && /^(CPU )?Core #\d+$/.test(x.name)).map((x) => x.value);
    out.cpu = {
      name: cpuHw, temp: t, power: pw ? pw.value : null,
      freq: clocks.length ? clocks.reduce((a, b) => a + b, 0) / clocks.length : null,
    };
  }

  // prefer a discrete GPU over an integrated "... Graphics" one
  const gpuHw = pickHw('gpu', (n) => (/graphics/i.test(n) ? 1 : 0));
  if (gpuHw) {
    const e = entries.filter((x) => x.hw === gpuHw && x.kind === 'gpu');
    const get = (unit, ...names) => { for (const n of names) { const f = e.find((x) => x.unit === unit && x.name === n); if (f) return f.value; } return null; };
    const temps = e.filter((x) => x.unit === '°C');
    const mb = (...n) => { for (const k of n) { const f = e.find((x) => x.name === k && (x.unit === 'MB' || x.unit === 'GB')); if (f) return f.value * (f.unit === 'GB' ? 1024 : 1) * 1048576; } return null; };
    out.gpu = {
      name: gpuHw,
      temp: get('°C', 'GPU Core') ?? (temps.length ? Math.max(...temps.map((x) => x.value)) : null),
      load: get('%', 'GPU Core'),
      power: get('W', 'GPU Package', 'GPU Core', 'GPU Total Board Power'),
      clock: get('MHz', 'GPU Core'),
      fan: get('%', 'GPU Fan', 'GPU Fan 1'),
      mem_used: mb('GPU Memory Used', 'D3D Dedicated Memory Used'),
      mem_total: mb('GPU Memory Total', 'D3D Dedicated Memory Total'),
    };
  }

  // network: the busiest adapter
  const downs = entries.filter((x) => x.name === 'Download Speed');
  if (downs.length) {
    const best = downs.reduce((a, b) => (toBytes(b) > toBytes(a) ? b : a));
    const up = entries.find((x) => x.hw === best.hw && x.name === 'Upload Speed');
    out.net = { down: toBytes(best), up: up ? toBytes(up) : 0 };
  }
  // disk: all drives summed
  const rd = entries.filter((x) => x.name === 'Read Rate'), wr = entries.filter((x) => x.name === 'Write Rate');
  if (rd.length || wr.length) out.disk = { read: rd.reduce((a, x) => a + toBytes(x), 0), write: wr.reduce((a, x) => a + toBytes(x), 0) };
  return out;
}

class Lhm {
  constructor(getUrl, getHelperUrl = () => 'http://127.0.0.1:8786', local = null) {
    this.local = local;        // macOS: reads the system's own counters when there is no server to ask
    this.getUrl = getUrl;
    this.getHelperUrl = getHelperUrl;
    this.source = null;        // 'helper' | 'lhm' | null
    this.helper = null;        // {admin, pawnio, version} when the built-in helper answers
    this.helperSeen = 0;       // when it last answered: a single slow or missed answer does not count as gone
    this.entries = [];
    this.summary = {};
    this.ok = false;
    this.timer = null;
    this.warned = false;
    this.wantFps = false;      // set while some screen shows an FPS widget
    this.fps = null;           // {process, pid, fps, low1, ms} while a game is presenting frames
    this.fpsSupported = false; // helper is new enough to count frames
    this.fpsError = null;
  }

  start() {
    this.stop();
    const gen = this.gen;
    const loop = async () => { await this.poll(); if (gen === this.gen) this.timer = setTimeout(loop, this.wantFps ? 600 : 2000); };
    loop();
  }
  stop() { this.gen = (this.gen || 0) + 1; clearTimeout(this.timer); this.timer = null; }

  async poll() {
    // 1) built-in helper, 2) a running LibreHardwareMonitor web server
    const hurl = this.getHelperUrl();
    if (hurl) {
      try {
        const r = await fetch(hurl.replace(/\/$/, '') + '/sensors' + (this.wantFps ? '?fps=1' : ''), { signal: AbortSignal.timeout(1800) });
        const data = await r.json();
        this.entries = flattenHelper(data);
        this.summary = summarize(this.entries);
        this.helper = { admin: !!data.admin, pawnio: !!data.pawnio, version: data.version || '' };
        this.fps = data.fps && Number.isFinite(data.fps.fps) ? data.fps : null;
        this.fpsSupported = 'fpsOn' in data; this.fpsError = data.fpsError || null;
        this.source = 'helper'; this.ok = true; this.warned = false;
        this.helperSeen = Date.now();
        return;
      } catch {
        // the helper can take a moment under load: keep its last readings for 15 s before calling it gone
        if (this.helper && Date.now() - this.helperSeen < 15000) return;
        this.helper = null;
      }
    }
    const url = this.getUrl();
    if (!url) return this.pollLocal();
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(1800) });
      const data = await r.json();
      this.entries = flatten(data);
      this.summary = summarize(this.entries);
      this.source = 'lhm'; this.ok = true; this.warned = false;
    } catch (e) {
      await this.pollLocal();
      if (!this.local && !this.warned) { console.log(`[sensors] no helper and no LibreHardwareMonitor at ${url}`); this.warned = true; }
    }
  }

  /** No helper and no LibreHardwareMonitor: the Mac's own readings, or nothing. */
  async pollLocal() {
    const r = this.local ? await this.local.read() : null;
    this.entries = r ? r.entries : [];
    this.summary = r ? r.summary : {};
    this.ok = this.entries.length > 0;
    this.source = this.ok ? 'mac' : null;
  }

  sensor(id) { return this.entries.find((e) => e.id === id) || null; }
  list() { return this.entries.map(({ id, hw, group, name, value, unit }) => ({ id, hw, group, name, value, unit })); }
}

module.exports = { Lhm, flatten, flattenHelper, summarize };
