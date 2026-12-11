'use strict';
const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');
const { IS_WIN, IS_MAC } = require('./platform');

let si = null;
try { si = require('systeminformation'); } catch { si = null; }

const finite = (x) => (Number.isFinite(x) ? x : null);

function readNvidia() {
  return new Promise((resolve) => {
    execFile('nvidia-smi', [
      '--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw,clocks.gr,fan.speed',
      '--format=csv,noheader,nounits',
    ], { timeout: 2500, windowsHide: true }, (err, out) => {
      if (err) return resolve(err.code === 'ENOENT' ? 'missing' : null);
      const f = String(out).trim().split('\n')[0].split(',').map((s) => s.trim());
      const n = (x) => finite(parseFloat(x));
      const mu = n(f[3]), mt = n(f[4]);
      resolve({
        name: f[0], load: n(f[1]), temp: n(f[2]),
        mem_used: mu == null ? null : mu * 1048576, mem_total: mt == null ? null : mt * 1048576,
        power: n(f[5]), clock: n(f[6]), fan: n(f[7]),
      });
    });
  });
}

class Stats {
  constructor({ store, lhm, media }) {
    this.store = store;
    this.lhm = lhm;
    this.media = media;
    this.prevCpu = os.cpus().map((c) => ({ ...c.times }));
    this.nvidiaMissingUntil = 0;
    this.gpuSource = null;
    this.net = { up: 0, down: 0 };
    this.netTimer = null;
    this.defaultIface = null;
    // macOS fills spare memory with caches, so os.freemem() makes a Mac look full; vm_stat tells the truth
    this.macMem = IS_MAC ? new (require('./mac/mem').MacMemory)() : null;
    if (this.macMem) this.macMem.start();
    // Apple Silicon: one chip with CPU, GPU and unified memory; macOS reports its GPU load itself (src/mac/chip.js)
    this.chip = IS_MAC ? new (require('./mac/chip').AppleSilicon)() : null;
    if (this.chip) this.chip.start();
  }

  startNet() {
    if (!si || this.netTimer) return;
    const gen = this.netGen = (this.netGen || 0) + 1;
    const tick = async () => {
      try {
        if (!this.defaultIface) this.defaultIface = await si.networkInterfaceDefault();
        const r = await si.networkStats(this.defaultIface);
        if (r && r[0] && r[0].rx_sec != null) this.net = { up: r[0].tx_sec || 0, down: r[0].rx_sec || 0 };
      } catch {}
      if (gen === this.netGen) this.netTimer = setTimeout(tick, 2000);
    };
    this.netTimer = setTimeout(tick, 0);
  }

  close() { this.stopNet(); if (this.macMem) this.macMem.stop(); if (this.chip) this.chip.stop(); }

  stopNet() { this.netGen = (this.netGen || 0) + 1; clearTimeout(this.netTimer); this.netTimer = null; }

  cpuLoad() {
    const cur = os.cpus();
    let busy = 0, total = 0;
    const cores = cur.map((c, i) => {
      const p = this.prevCpu[i] || c.times;
      const d = { user: c.times.user - p.user, nice: c.times.nice - p.nice, sys: c.times.sys - p.sys, irq: c.times.irq - p.irq, idle: c.times.idle - p.idle };
      const t = d.user + d.nice + d.sys + d.irq + d.idle;
      const b = t - d.idle;
      busy += b; total += t;
      return t > 0 ? (b / t) * 100 : 0;
    });
    this.prevCpu = cur.map((c) => ({ ...c.times }));
    return { load: total > 0 ? (busy / total) * 100 : 0, cores, speed: cur[0] ? cur[0].speed : null };
  }

  async gpu() {
    if (this.chip) {
      const g = this.chip.gpuInfo();
      this.gpuSource = g ? 'apple' : null;
      return g;
    }
    let g = null;
    const l = this.lhm.summary.gpu;
    // the sensor helper already reads the GPU: don't start an nvidia-smi process every tick
    const helperHasGpu = !!(l && l.load != null && l.temp != null);
    if (!helperHasGpu && Date.now() >= this.nvidiaMissingUntil) {
      const r = await readNvidia();
      if (r === 'missing') this.nvidiaMissingUntil = Date.now() + 60000;
      else if (r) { g = r; this.gpuSource = 'nvidia-smi'; }
    }
    if (!g && l) { g = l; this.gpuSource = 'lhm'; }
    else if (g && l && g.temp == null) g.temp = l.temp;
    if (!g) this.gpuSource = null;
    return g;
  }

  async collect(sensorIds) {
    this.lhm.wantFps = this.store.layout.profiles.some((p) => ['landscape', 'portrait'].some((o) => p.layouts[o].widgets.some((w) => w.type === 'fps')));
    if (this.media) this.media.setWanted(this.store.layout.profiles.some((p) => ['landscape', 'portrait'].some((o) => p.layouts[o].widgets.some((w) => w.type === 'media'))));
    const L = this.lhm.summary || {};
    const c = this.cpuLoad();
    const cpu = {
      load: c.load, cores: c.cores,
      freq: (L.cpu && L.cpu.freq) || c.speed || null,
      temp: L.cpu ? L.cpu.temp : null,
      power: L.cpu ? L.cpu.power : null,
      name: L.cpu ? L.cpu.name : null,
    };
    // Apple Silicon has no single clock to show (os.cpus() gives a fixed nominal figure); show the core split instead
    const chip = this.chip && this.chip.cpuInfo();
    if (chip) Object.assign(cpu, chip, { freq: null });
    const total = os.totalmem();
    const free = this.macMem && this.macMem.available != null ? this.macMem.available : os.freemem();
    const ram = { used: total - free, total, pct: ((total - free) / total) * 100, unified: !!(this.chip && this.chip.ok) };

    let diskPct = null;
    try {
      const root = IS_WIN ? (process.env.SystemDrive || 'C:') + '\\' : '/';
      const s = fs.statfsSync(root);
      diskPct = s.blocks ? ((s.blocks - s.bavail) / s.blocks) * 100 : null;
    } catch {}

    const sensors = {};
    for (const id of sensorIds || []) {
      const e = this.lhm.sensor(id);
      if (e) sensors[id] = { v: e.value, u: e.unit };
    }
    const gpu = await this.gpu();
    return {
      t: 'stats', cpu, gpu, ram,
      net: L.net || this.net,
      disk: { pct: diskPct, read: L.disk ? L.disk.read : null, write: L.disk ? L.disk.write : null },
      sensors,
      fps: this.lhm.fps,
      media: this.media ? this.media.snapshot() : null,
      status: { lhm: this.lhm.ok, source: this.lhm.source, gpuSource: this.gpuSource, cpuTemp: cpu.temp != null, fpsSupported: this.lhm.fpsSupported, fpsError: this.lhm.fpsError, mediaSupported: this.media ? this.media.supported : false, mediaArtError: this.media ? this.media.artError : null },
      ts: Date.now(),
    };
  }
}

module.exports = { Stats };
