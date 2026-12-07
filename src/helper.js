'use strict';
/* Controls the built-in sensor helper (SinusSensors.exe, built on LibreHardwareMonitorLib, MPL-2.0).
   Reading CPU temperatures etc. needs administrator rights, so the helper is installed ONCE as a
   Windows scheduled task that runs "with highest privileges" (on demand). Approving that one UAC prompt
   is the only time admin is needed; afterwards Sinus itself stays a normal, non-admin app.

   Security: the task starts the helper as administrator without asking, so the helper must live where only
   administrators can change it (Program Files). Older versions put it in %LOCALAPPDATA%, where any program
   running as the user could have swapped the file; status() reports such installs so the user can repair them. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const TASK = 'SinusSensors';
const EXE = 'SinusSensors.exe';
const LEGACY_TASK = 'ZeroSensors'; // the app was called Zero before it was called Sinus

const isWin = process.platform === 'win32';
const installDir = () => path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Sinus', 'Sensors');

function bundledExe() {
  const c = [
    path.join(__dirname, '..', 'helper', 'bin', EXE),
    process.resourcesPath && path.join(process.resourcesPath, 'helper', EXE),
  ].filter(Boolean);
  return c.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

function bundledVersion() {
  const exe = bundledExe(); if (!exe) return null;
  try { return fs.readFileSync(path.join(path.dirname(exe), 'VERSION'), 'utf8').trim() || null; } catch { return null; }
}

const run = (file, args, opts = {}) => new Promise((resolve) => {
  execFile(file, args, { windowsHide: true, timeout: opts.timeout || 20000 }, (err, stdout, stderr) =>
    resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: String(stdout || ''), err: String(stderr || '') }));
});

const q = (s) => `'${String(s).replace(/'/g, "''")}'`; // PowerShell single-quote escape

// Old helper locations, writable by the user: cleaned up on install and remove.
const CLEAN_OLD_PS = `
Stop-ScheduledTask -TaskName '${LEGACY_TASK}' -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName '${LEGACY_TASK}' -Confirm:$false -ErrorAction SilentlyContinue
Get-Process -Name '${LEGACY_TASK}' -ErrorAction SilentlyContinue | Stop-Process -Force
Stop-ScheduledTask -TaskName '${TASK}' -ErrorAction SilentlyContinue
Get-Process -Name 'SinusSensors' -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 400
foreach ($old in @((Join-Path $env:LOCALAPPDATA 'Zero\\sensors'), (Join-Path $env:LOCALAPPDATA 'Sinus\\sensors'))) {
  if (Test-Path -LiteralPath $old) { Remove-Item -Recurse -Force -LiteralPath $old -ErrorAction SilentlyContinue }
}
`;

const installScript = ({ src, dir, user, notices }) => `
$ErrorActionPreference = 'Stop'
$Src = ${q(src)}; $Dir = ${q(dir)}; $User = ${q(user)}; $Notices = ${q(notices)}
${CLEAN_OLD_PS}
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
Copy-Item -Force -LiteralPath $Src -Destination (Join-Path $Dir '${EXE}')
if ($Notices -and (Test-Path -LiteralPath $Notices)) { Copy-Item -Force -Recurse -Path (Join-Path $Notices '*') -Destination $Dir -ErrorAction SilentlyContinue }
$action    = New-ScheduledTaskAction -Execute (Join-Path $Dir '${EXE}') -WorkingDirectory $Dir
$principal = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Highest
$settings  = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable
Register-ScheduledTask -TaskName '${TASK}' -Action $action -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName '${TASK}'
`;

const removeScript = (dir) => `
$ErrorActionPreference = 'SilentlyContinue'
$Dir = ${q(dir)}
${CLEAN_OLD_PS}
Unregister-ScheduledTask -TaskName '${TASK}' -Confirm:$false
if (Test-Path -LiteralPath $Dir) { Remove-Item -Recurse -Force -LiteralPath $Dir }
$parent = Split-Path -Parent $Dir
if ((Test-Path -LiteralPath $parent) -and -not (Get-ChildItem -LiteralPath $parent -Force)) { Remove-Item -Force -LiteralPath $parent }
`;

const PAWNIO_PS = `
$ErrorActionPreference = 'Stop'
$w = Get-Command winget.exe -ErrorAction SilentlyContinue
if (-not $w) { Write-Error 'winget not found'; exit 3 }
& winget.exe install --id namazso.PawnIO -e --silent --accept-source-agreements --accept-package-agreements
exit $LASTEXITCODE
`;

/**
 * Runs a PowerShell script elevated (one UAC prompt) and waits for it. The script travels inside the command
 * line (-EncodedCommand), not as a temp file another program could swap before the elevated run reads it.
 */
async function elevated(script) {
  const enc = Buffer.from(script, 'utf16le').toString('base64');
  const argList = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc];
  const cmd = `try { $p = Start-Process -FilePath powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList @(${argList.map(q).join(',')}); exit $p.ExitCode } catch { Write-Error $_.Exception.Message; exit 1223 }`;
  return run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', cmd], { timeout: 120000 });
}

/** The program a scheduled task starts, or null if there is no such task. */
async function taskExe(name) {
  const r = await run('schtasks.exe', ['/Query', '/TN', name, '/XML']);
  if (r.code !== 0) return null;
  const m = /<Command>([^<]*)<\/Command>/i.exec(r.out);
  return m ? m[1].replace(/&amp;/g, '&').replace(/^"|"$/g, '').trim() : '';
}

/** Status and last exit code of a scheduled task. schtasks' CSV columns are fixed, so read them by position (any language). */
async function taskInfo(name) {
  const r = await run('schtasks.exe', ['/Query', '/TN', name, '/FO', 'CSV', '/V']);
  if (r.code !== 0) return null;
  const lines = r.out.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return null;
  const row = (lines[1].match(/"([^"]*)"/g) || []).map((c) => c.slice(1, -1));
  // columns: HostName, TaskName, Next Run Time, Status, Logon Mode, Last Run Time, Last Result
  const last = row[6] === undefined || row[6] === '' ? NaN : Number(row[6]);
  return { state: row[3] || '', lastResult: Number.isFinite(last) ? last : null };
}

class Helper {
  /** @param lhm the Lhm poller (tells us whether the helper is answering) */
  constructor(lhm) { this.lhm = lhm; }

  async status() {
    if (!isWin) return { supported: false };
    let exe = await taskExe(TASK);
    if (exe === null) exe = await taskExe(LEGACY_TASK); // pre-rename install: still works until updated
    const installed = exe !== null;
    const safeDir = installDir().toLowerCase() + path.sep;
    const h = this.lhm.helper;
    const task = installed && !h ? await taskInfo(TASK) : null; // why it is not running, for the Settings page
    return {
      taskState: task ? task.state : null,
      lastResult: task ? task.lastResult : null,
      supported: true,
      bundled: !!bundledExe(),
      bundledVersion: bundledVersion(),
      installed,
      // installed somewhere a normal program could change: needs "Repair / update"
      insecure: installed && !String(exe).toLowerCase().startsWith(safeDir),
      running: !!h,
      admin: h ? h.admin : null,
      pawnio: h ? h.pawnio : null,
      version: h ? h.version : null,
    };
  }

  /** Waits (up to ms) for the helper to start answering, so the Settings page doesn't report "not running" too early. */
  async waitRunning(ms = 20000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      await this.lhm.poll();
      if (this.lhm.helper) return true;
      await new Promise((r) => setTimeout(r, 700));
    }
    return false;
  }

  async install() {
    if (!isWin) throw new Error('Windows only');
    const src = bundledExe();
    if (!src) throw new Error('SinusSensors.exe has not been built yet. Run helper\\build-helper.bat first (see README).');
    const user = `${process.env.USERDOMAIN || ''}\\${process.env.USERNAME || os.userInfo().username}`.replace(/^\\/, '');
    const r = await elevated(installScript({ src, dir: installDir(), user, notices: path.dirname(src) }));
    if (r.code === 1223) throw new Error('Cancelled: administrator approval is needed once to read hardware sensors.');
    if (r.code !== 0) throw new Error((r.err || r.out || 'install failed').trim().slice(0, 300));
    await this.waitRunning();
    return true;
  }

  /** Installs the optional PawnIO driver through winget (official source), one UAC prompt. */
  async installPawnIO() {
    if (!isWin) throw new Error('Windows only');
    const r = await elevated(PAWNIO_PS);
    if (r.code === 1223) throw new Error('Cancelled.');
    if (r.code === 3) throw new Error('Windows Package Manager (winget) was not found. Install PawnIO from https://pawnio.eu instead.');
    // winget: 0 = installed, 0x8A15002B = already installed / no applicable update
    if (r.code !== 0 && r.code !== 0x8A15002B && r.code !== -1978335189) throw new Error((r.err || r.out || 'PawnIO install failed').trim().slice(0, 300));
    await this.stop(); await this.start();
    return true;
  }

  async remove() {
    if (!isWin) throw new Error('Windows only');
    const r = await elevated(removeScript(installDir()));
    if (r.code === 1223) throw new Error('Cancelled.');
    return true;
  }

  async start() {
    if ((await run('schtasks.exe', ['/Run', '/TN', TASK])).code === 0) return true;
    return (await run('schtasks.exe', ['/Run', '/TN', LEGACY_TASK])).code === 0;
  }

  /** Called when Sinus opens: start the helper, and if it still isn't answering (slow laptop, task not yet ready), try once more. */
  async startAndVerify() {
    if (!isWin) return false;
    if (!(await this.start())) return false; // not installed
    if (await this.waitRunning(15000)) return true;
    await this.stop(); await this.start();
    return this.waitRunning(20000);
  }
  async stop() {
    const a = (await run('schtasks.exe', ['/End', '/TN', TASK])).code === 0;
    const b = (await run('schtasks.exe', ['/End', '/TN', LEGACY_TASK])).code === 0;
    return a || b;
  }
}

module.exports = { Helper, _test: { installScript, removeScript, installDir } };
