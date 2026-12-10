'use strict';
/* Memory use on a Mac. os.freemem() counts only memory nobody has touched, and macOS deliberately fills the rest with
   caches it can drop at once, so it reports a Mac as almost full all the time. Activity Monitor's "memory used" is what
   people expect, and that comes from vm_stat: everything except free, inactive, speculative and purgeable pages. */
const { execFile } = require('child_process');

/** `vm_stat` output -> bytes that are free for programs to use. */
function parseVmStat(text) {
  const t = String(text || '');
  const size = Number((/page size of (\d+) bytes/i.exec(t) || [])[1]) || 4096;
  const pages = (label) => Number((new RegExp(`^${label}:\\s+(\\d+)`, 'im').exec(t) || [])[1]) || 0;
  const free = pages('Pages free') + pages('Pages inactive') + pages('Pages speculative') + pages('Pages purgeable');
  return free * size;
}

class MacMemory {
  constructor() { this.available = null; this.timer = null; this.busy = false; }
  start() {
    if (this.timer) return;
    const tick = () => {
      if (this.busy) return;
      this.busy = true;
      execFile('vm_stat', { timeout: 3000 }, (err, out) => {
        this.busy = false;
        if (!err) this.available = parseVmStat(out);
      });
    };
    tick();
    this.timer = setInterval(tick, 2000); this.timer.unref();
  }
  stop() { clearInterval(this.timer); this.timer = null; }
}

module.exports = { parseVmStat, MacMemory };
