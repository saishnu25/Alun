'use strict';
/* Apple Silicon: what the chip is, and how busy its GPU is.

   On an M-series Mac the CPU, GPU and memory are one chip ("system on a chip") sharing one pool of unified memory, so
   there is no separate graphics card, no VRAM and no nvidia-smi. What macOS gives an ordinary app (no sudo):
     - sysctl: the chip's name ("Apple M4 Pro") and how many performance and efficiency cores it has,
     - ioreg (the GPU's IOAccelerator entry): its core count, how busy it is and how much of the shared memory it uses.
   Temperatures, clocks and power need powermetrics (root) or private APIs, so they are left out. */
const { execFile, execFileSync } = require('child_process');

const sysctl = (name) => {
  try { return String(execFileSync('/usr/sbin/sysctl', ['-n', name], { timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] })).trim(); } catch { return ''; }
};
const int = (s) => { const n = parseInt(s, 10); return Number.isFinite(n) ? n : null; };

/** `ioreg -r -d 1 -w 0 -c IOAccelerator` output -> { cores, load, memUsed } (null fields when missing). */
function parseIoreg(text) {
  const t = String(text || '');
  const num = (re) => { const m = re.exec(t); return m ? Number(m[1]) : null; };
  return {
    cores: num(/"gpu-core-count"\s*=\s*(\d+)/),
    load: num(/"Device Utilization %"\s*=\s*(\d+)/),
    memUsed: num(/"In use system memory"\s*=\s*(\d+)/),
  };
}

/** "Apple M4 Pro" -> "M4 Pro"; anything else (an Intel brand string) -> null. */
function chipName(brand) {
  const m = /^Apple\s+(M\d+(?:\s+(?:Pro|Max|Ultra))?)\b/i.exec(String(brand || '').trim());
  return m ? m[1] : null;
}

/** The chip, read once: { name: 'M4 Pro', brand: 'Apple M4 Pro', pCores, eCores, gpuCores, memory, gpu } or null on an Intel Mac. */
function readChip() {
  if (sysctl('hw.optional.arm64') !== '1') return null;
  const brand = sysctl('machdep.cpu.brand_string');
  let io = parseIoreg('');
  try { io = parseIoreg(execFileSync('/usr/sbin/ioreg', ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator'], { timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] })); } catch {}
  return {
    gpu: { load: io.load, memUsed: io.memUsed }, gpuCores: io.cores,
    brand, name: chipName(brand) || brand.replace(/^Apple\s+/, '') || 'Apple Silicon',
    pCores: int(sysctl('hw.perflevel0.physicalcpu')),
    eCores: int(sysctl('hw.perflevel1.physicalcpu')),
    memory: int(sysctl('hw.memsize')),
  };
}

class AppleSilicon {
  constructor() {
    this.chip = readChip();
    this.gpu = this.chip ? this.chip.gpu : null; // { load, memUsed } from the last read
    this.timer = null; this.busy = false;
  }
  get ok() { return !!this.chip; }
  start() {
    if (!this.chip || this.timer) return;
    const tick = () => {
      if (this.busy) return;
      this.busy = true;
      execFile('/usr/sbin/ioreg', ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator'], { timeout: 3000, maxBuffer: 4e6 }, (err, out) => {
        this.busy = false;
        if (!err) { const r = parseIoreg(out); this.gpu = { load: r.load, memUsed: r.memUsed }; }
      });
    };
    tick();
    this.timer = setInterval(tick, 1000); this.timer.unref();
  }
  stop() { clearInterval(this.timer); this.timer = null; }

  /** CPU extras for the stats message: the chip's name and its core split. */
  cpuInfo() {
    const c = this.chip;
    if (!c) return null;
    return { name: c.brand, label: `${c.name} CPU`, pCores: c.pCores, eCores: c.eCores };
  }

  /** The GPU in the same shape the Windows sources give, with its memory as a share of the unified pool. */
  gpuInfo() {
    const c = this.chip;
    if (!c || !this.gpu) return null;
    return {
      name: `${c.name} GPU`, label: `${c.name} GPU`, cores: c.gpuCores, unified: true,
      load: this.gpu.load, temp: null, power: null, clock: null, fan: null,
      mem_used: this.gpu.memUsed, mem_total: c.memory,
    };
  }
}

module.exports = { AppleSilicon, parseIoreg, chipName };
