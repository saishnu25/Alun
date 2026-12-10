'use strict';
const { spawn } = require('child_process');

/*
 * What Alun does when it quits on Windows: stop the sensor helper, and, as a safety net, force-kill its own process
 * tree a few seconds later in case something hung (a hung process cannot kill itself).
 *
 * It must not open a console window. A detached cmd.exe / schtasks.exe shows one even with windowsHide, because
 * Windows ignores CREATE_NO_WINDOW when DETACHED_PROCESS is set (that was the flashing "ping" window during updates).
 * So the work is done by a detached copy of this program run as plain Node (ELECTRON_RUN_AS_NODE, a windowless exe),
 * which starts the console tools hidden. It has to be detached: a normal child is tied to its parent and would be
 * killed the moment Alun exits.
 */

/** Source of the small script the helper runs. `update`: an update installer is already running, so don't kill anything. */
function buildScript({ pid, image, update }) {
  const lines = [
    "const { execFile } = require('child_process');",
    'const run = (file, args) => { try { execFile(file, args, { windowsHide: true }, () => {}); } catch {} };',
    "run('schtasks.exe', ['/End', '/TN', 'AlunSensors']);",
    "run('schtasks.exe', ['/End', '/TN', 'SinusSensors']);", // installs from before the rename to Alun
    "run('schtasks.exe', ['/End', '/TN', 'ZeroSensors']);",
  ];
  if (!update) {
    lines.push(`setTimeout(() => run('taskkill.exe', ['/F', '/T', '/FI', ${JSON.stringify('PID eq ' + pid)}, '/FI', ${JSON.stringify('IMAGENAME eq ' + image)}]), 5000);`);
  }
  return lines.join('\n');
}

function launch({ pid = process.pid, image, update = false } = {}) {
  if (process.platform !== 'win32') return null;
  const path = require('path');
  const script = buildScript({ pid, image: image || path.basename(process.execPath), update });
  try {
    const child = spawn(process.execPath, ['-e', script], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, detached: true, stdio: 'ignore', windowsHide: true,
    });
    child.unref();
    return child;
  } catch { return null; }
}

module.exports = { launch, buildScript };
