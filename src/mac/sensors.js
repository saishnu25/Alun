'use strict';
/* Battery readings on a Mac for the Sensor widget, from the I/O registry (`ioreg`): no administrator rights and no
   extra binary. GPU use comes from chip.js; CPU temperature, fans and FPS are not published to ordinary apps. */
const { execFile } = require('child_process');

/** `ioreg -r -w 0 -n AppleSmartBattery` -> battery, or null on a Mac without one */
function parseBattery(text) {
  // top-level keys are written `"Key" = value`; the same names inside nested dictionaries have no spaces
  const raw = (key) => (new RegExp(`^[ |]*"${key}" = (\\d+)\\s*$`, 'm').exec(String(text)) || [])[1];
  const get = (key) => (raw(key) == null ? null : Number(raw(key)));
  const cur = get('CurrentCapacity'), max = get('MaxCapacity');
  if (cur == null || !max) return null;
  const amps = raw('InstantAmperage') ?? raw('Amperage'); // negative while discharging, printed as unsigned 64-bit
  const temp = get('Temperature'), volts = get('Voltage');
  return {
    charge: Math.min(100, (cur / max) * 100),
    temp: temp == null ? null : temp / 100,
    power: amps == null || volts == null ? null : Math.abs(Number(BigInt.asIntN(64, BigInt(amps)))) * volts / 1e6,
    cycles: get('CycleCount'),
  };
}

/** Same shape as the Windows sensor sources. */
function build(battery) {
  const entries = [];
  const add = (group, name, value, unit) => {
    if (Number.isFinite(value)) entries.push({ id: `Battery / ${group} / ${name}`, hw: 'Battery', kind: 'other', group, name, value: Math.round(value * 100) / 100, unit });
  };
  if (battery) {
    add('Level', 'Charge', battery.charge, '%');
    add('Temperature', 'Battery', battery.temp, '°C');
    add('Power', 'Battery', battery.power, 'W');
    add('Count', 'Charge Cycles', battery.cycles, '');
  }
  return { entries, summary: { cpu: null, gpu: null, net: null, disk: null } };
}

class MacSensors {
  read() {
    return new Promise((resolve) => {
      execFile('/usr/sbin/ioreg', ['-r', '-w', '0', '-n', 'AppleSmartBattery'], { timeout: 2500, maxBuffer: 4 * 1048576 },
        (err, out) => resolve(build(parseBattery(err ? '' : out))));
    });
  }
}

module.exports = { MacSensors, parseBattery, build };
