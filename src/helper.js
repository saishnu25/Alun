'use strict';
/* Controls the built-in sensor helper (SinusSensors.exe, built on LibreHardwareMonitorLib, MPL-2.0).
   Reading CPU temperatures etc. needs administrator rights, so the helper is installed ONCE as a
   Windows scheduled task that runs "with highest privileges" (on demand). Approving that one UAC prompt
   is the only time admin is needed; afterwards Sinus itself stays a normal, non-admin app. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const TASK = 'SinusSensors';
const EXE = 'SinusSensors.exe';
const LEGACY_TASK = 'ZeroSensors'; // the app was called Zero before it was called Sinus

const isWin = process.platform === 'win32';
const installDir = () => path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Sinus', 'sensors');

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

const INSTALL_PS = `
param([string]$Src, [string]$Dir, [string]$User, [string]$Notices)
$ErrorActionPreference = 'Stop'
Stop-ScheduledTask -TaskName '${LEGACY_TASK}' -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName '${LEGACY_TASK}' -Confirm:$false -ErrorAction SilentlyContinue
Get-Process -Name '${LEGACY_TASK}' -ErrorAction SilentlyContinue | Stop-Process -Force
$legacyDir = Join-Path $env:LOCALAPPDATA 'Zero\\sensors'
if (Test-Path -LiteralPath $legacyDir) { Remove-Item -Recurse -Force -LiteralPath $legacyDir -ErrorAction SilentlyContinue }
Stop-ScheduledTask -TaskName '${TASK}' -ErrorAction SilentlyContinue
Get-Process -Name 'SinusSensors' -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 400
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
Copy-Item -Force -LiteralPath $Src -Destination (Join-Path $Dir '${EXE}')
if ($Notices -and (Test-Path -LiteralPath $Notices)) { Copy-Item -Force -Recurse -Path (Join-Path $Notices '*') -Destination $Dir -ErrorAction SilentlyContinue }
$action    = New-ScheduledTaskAction -Execute (Join-Path $Dir '${EXE}') -WorkingDirectory $Dir
$principal = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Highest
$settings  = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable
Register-ScheduledTask -TaskName '${TASK}' -Action $action -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName '${TASK}'
`;

const REMOVE_PS = `
param([string]$Dir)
$ErrorActionPreference = 'SilentlyContinue'
Stop-ScheduledTask -TaskName '${LEGACY_TASK}' -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName '${LEGACY_TASK}' -Confirm:$false -ErrorAction SilentlyContinue
Get-Process -Name '${LEGACY_TASK}' -ErrorAction SilentlyContinue | Stop-Process -Force
$legacyDir = Join-Path $env:LOCALAPPDATA 'Zero\\sensors'
if (Test-Path -LiteralPath $legacyDir) { Remove-Item -Recurse -Force -LiteralPath $legacyDir -ErrorAction SilentlyContinue }
Stop-ScheduledTask -TaskName '${TASK}'
Unregister-ScheduledTask -TaskName '${TASK}' -Confirm:$false
Get-Process -Name 'SinusSensors' | Stop-Process -Force
Start-Sleep -Milliseconds 400
if ($Dir -and (Test-Path -LiteralPath $Dir)) { Remove-Item -Recurse -Force -LiteralPath $Dir }
`;

const PAWNIO_PS = `
$ErrorActionPreference = 'Stop'
$w = Get-Command winget.exe -ErrorAction SilentlyContinue
if (-not $w) { Write-Error 'winget not found'; exit 3 }
& winget.exe install --id namazso.PawnIO -e --silent --accept-source-agreements --accept-package-agreements
exit $LASTEXITCODE
`;

/** Runs a PowerShell script elevated (one UAC prompt) and waits for it. */
async function elevated(script, argsObj) {
  const f = path.join(os.tmpdir(), `sinus-helper-${process.pid}-${Date.now()}.ps1`);
  fs.writeFileSync(f, script, 'utf8');
  const argList = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f];
  for (const [k, v] of Object.entries(argsObj)) argList.push('-' + k, v);
  const cmd = `try { $p = Start-Process -FilePath powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList @(${argList.map(q).join(',')}); exit $p.ExitCode } catch { Write-Error $_.Exception.Message; exit 1223 }`;
  const r = await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', cmd], { timeout: 120000 });
  try { fs.unlinkSync(f); } catch {}
  return r;
}

class Helper {
  /** @param lhm the Lhm poller (tells us whether the helper is answering) */
  constructor(lhm) { this.lhm = lhm; }

  async status() {
    if (!isWin) return { supported: false };
    let task = await run('schtasks.exe', ['/Query', '/TN', TASK]);
    if (task.code !== 0) task = await run('schtasks.exe', ['/Query', '/TN', LEGACY_TASK]); // pre-rename install: still works until updated
    const h = this.lhm.helper;
    return {
      supported: true,
      bundled: !!bundledExe(),
      bundledVersion: bundledVersion(),
      installed: task.code === 0,
      running: !!h,
      admin: h ? h.admin : null,
      pawnio: h ? h.pawnio : null,
      version: h ? h.version : null,
    };
  }

  async install() {
    if (!isWin) throw new Error('Windows only');
    const src = bundledExe();
    if (!src) throw new Error('SinusSensors.exe has not been built yet. Run helper\\build-helper.bat first (see README).');
    const user = `${process.env.USERDOMAIN || ''}\\${process.env.USERNAME || os.userInfo().username}`.replace(/^\\/, '');
    const notices = path.join(path.dirname(src));
    const r = await elevated(INSTALL_PS, { Src: src, Dir: installDir(), User: user, Notices: notices });
    if (r.code === 1223) throw new Error('Cancelled: administrator approval is needed once to read hardware sensors.');
    if (r.code !== 0) throw new Error((r.err || r.out || 'install failed').trim().slice(0, 300));
    return true;
  }

  /** Installs the optional PawnIO driver through winget (official source), one UAC prompt. */
  async installPawnIO() {
    if (!isWin) throw new Error('Windows only');
    const r = await elevated(PAWNIO_PS, {});
    if (r.code === 1223) throw new Error('Cancelled.');
    if (r.code === 3) throw new Error('Windows Package Manager (winget) was not found. Install PawnIO from https://pawnio.eu instead.');
    // winget: 0 = installed, 0x8A15002B = already installed / no applicable update
    if (r.code !== 0 && r.code !== 0x8A15002B && r.code !== -1978335189) throw new Error((r.err || r.out || 'PawnIO install failed').trim().slice(0, 300));
    await this.stop(); await this.start();
    return true;
  }

  async remove() {
    if (!isWin) throw new Error('Windows only');
    const r = await elevated(REMOVE_PS, { Dir: installDir() });
    if (r.code === 1223) throw new Error('Cancelled.');
    return true;
  }

  async start() {
    if ((await run('schtasks.exe', ['/Run', '/TN', TASK])).code === 0) return true;
    return (await run('schtasks.exe', ['/Run', '/TN', LEGACY_TASK])).code === 0;
  }
  async stop() {
    const a = (await run('schtasks.exe', ['/End', '/TN', TASK])).code === 0;
    const b = (await run('schtasks.exe', ['/End', '/TN', LEGACY_TASK])).code === 0;
    return a || b;
  }
}

module.exports = { Helper, installDir, bundledExe };
