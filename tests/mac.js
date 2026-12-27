'use strict';
// Tests for the macOS support. Everything that builds scripts or reads text runs on any OS; the checks that need a real
// Mac (compiling the scripts with Apple's osacompile) run only there.  node tests/mac.js
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const K = require('../src/mac/keys');
const { parseVmStat } = require('../src/mac/mem');
const { pollScript, parsePoll, controlScript, seekScript, musicArtScript, VERBS } = require('../src/mac/media');
const U = require('../src/mac/update');

(async () => {
  /* ---- battery from ioreg ---- */
  const MS = require('../src/mac/sensors');
  const bat = MS.parseBattery(['    "BatteryData" = {"CycleCount"=999}', '    "CurrentCapacity" = 80', '    "MaxCapacity" = 100',
    '    "Temperature" = 3025', '    "Voltage" = 12000', '    "InstantAmperage" = 18446744073709550616', '    "CycleCount" = 42'].join('\n'));
  assert.deepStrictEqual(bat, { charge: 80, temp: 30.25, power: 12, cycles: 42 });
  assert.strictEqual(MS.parseBattery(''), null, 'a desktop Mac has no battery');
  assert(MS.build(bat).entries.some((e) => e.id === 'Battery / Level / Charge' && e.value === 80));
  if (process.platform === 'darwin') {
    const real = await new MS.MacSensors().read(); // a CI machine has no battery: it must not throw
    console.log('this Mac reports', real.entries.length, 'battery readings');
  }

  /* ---- key combinations ---- */
  assert.deepStrictEqual(K.parseMacCombo('cmd+shift+4'), { mods: ['command', 'shift'], code: 21 });
  assert.deepStrictEqual(K.parseMacCombo('win+d'), { mods: ['command'], code: 2 }, 'win means Command');
  assert.deepStrictEqual(K.parseMacCombo('ctrl+alt+f13'), { mods: ['control', 'option'], code: 105 });
  assert.deepStrictEqual(K.parseMacCombo('Ctrl + Up'), { mods: ['control'], code: 126 });
  assert.strictEqual(K.parseMacCombo('esc').code, 53);
  assert.throws(() => K.parseMacCombo(''), /no keys/);
  assert.throws(() => K.parseMacCombo('cmd'), /add a key/);
  assert.throws(() => K.parseMacCombo('cmd+a+b'), /only one key/);
  assert.throws(() => K.parseMacCombo('printscreen'), /Mac keyboard/);
  assert.throws(() => K.parseMacCombo('f22'), /F1 to F20/);
  assert.throws(() => K.parseMacCombo('cmd+nope'), /unknown key/);
  assert.strictEqual(K.keyScript('cmd+shift+4').source, 'tell application "System Events" to key code 21 using {command down, shift down}');
  assert.strictEqual(K.keyScript('esc').source, 'tell application "System Events" to key code 53');
  assert.strictEqual(K.lockScript().source, 'tell application "System Events" to key code 12 using {control down, command down}');
  // every letter and digit has a code, and no two keys share one
  const seen = new Set();
  for (const c of 'abcdefghijklmnopqrstuvwxyz0123456789') { const { code } = K.parseMacCombo(c); assert(!seen.has(code), 'duplicate code for ' + c); seen.add(code); }

  /* ---- typing text: quotes, backslashes and new lines cannot break out of the script ---- */
  assert.strictEqual(K.textScript('hi').source, 'tell application "System Events" to keystroke "hi"');
  assert.strictEqual(K.textScript('a"b\\c').source, 'tell application "System Events" to keystroke "a\\"b\\\\c"');
  assert.strictEqual(K.textScript('x\ny').source, 'tell application "System Events" to keystroke "x" & return & "y"');
  const lit = K.textScript('" & (do shell script "x") & "').source.replace('tell application "System Events" to keystroke ', '');
  assert.strictEqual(lit.replace(/\\./g, '').split('"').length - 1, 2, 'an injected quote cannot end the text early');

  /* ---- media keys ---- */
  assert.strictEqual(K.mediaScript('play_pause').lang, 'JavaScript');
  assert(K.mediaScript('next').source.includes('(17 << 16)') && K.mediaScript('prev').source.includes('(18 << 16)'));
  assert(K.mediaScript('vol_up').source.includes('+ 6.25') && K.mediaScript('vol_down').source.includes('+ -6.25'));
  assert(K.mediaScript('mute').source.includes('output muted'));
  assert.throws(() => K.mediaScript('stop'), /not available/);

  /* ---- memory ---- */
  const vm = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               10000.
Pages active:                            200000.
Pages inactive:                           50000.
Pages speculative:                         2000.
Pages purgeable:                           8000.
Pages wired down:                         90000.`;
  assert.strictEqual(parseVmStat(vm), (10000 + 50000 + 2000 + 8000) * 16384);
  assert.strictEqual(parseVmStat(''), 0);

  /* ---- now playing ---- */
  const S = '\u001f';
  const row = (app, st, id) => [app, st, 'Song', 'Band', 'Album', '200000', '5000', id].join(S);
  const one = parsePoll(row('Spotify', 'playing', 'spotify:track:1') + '\n');
  assert.strictEqual(one.status, 'playing'); assert.strictEqual(one.title, 'Song'); assert.strictEqual(one.dur, 200000); assert.strictEqual(one.pos, 5000); assert.strictEqual(one.seek, true);
  const two = parsePoll(row('Spotify', 'paused', 'a') + '\n' + row('Music', 'playing', 'b') + '\n');
  assert.strictEqual(two.app, 'Music', 'the player that is playing wins');
  assert.strictEqual(parsePoll(''), null);
  assert.strictEqual(parsePoll('garbage'), null);
  assert.strictEqual(parsePoll(row('Music', 'paused', 'c') + '\n').status, 'paused');
  const ps = pollScript(['Spotify', 'Music']).source;
  assert(ps.includes('tell application "Spotify"') && ps.includes('tell application "Music"'));
  assert(!pollScript(['Music']).source.includes('Spotify'), 'only running players are asked, so none is ever launched');

  /* ---- Apple Silicon chip ---- */
  const C = require('../src/mac/chip');
  assert.strictEqual(C.chipName('Apple M4'), 'M4');
  assert.strictEqual(C.chipName('Apple M3 Max'), 'M3 Max');
  assert.strictEqual(C.chipName('Apple M2 Ultra'), 'M2 Ultra');
  assert.strictEqual(C.chipName('Intel(R) Core(TM) i9-9980HK CPU @ 2.40GHz'), null);
  const io = C.parseIoreg('"model" = "Apple M4"\n"gpu-core-count" = 10\n"PerformanceStatistics" = {"In use system memory (driver)"=0,"Renderer Utilization %"=62,"Device Utilization %"=63,"In use system memory"=1158332416}');
  assert.deepStrictEqual(io, { cores: 10, load: 63, memUsed: 1158332416 }, 'the "(driver)" figure is not mistaken for the GPU memory in use');
  assert.deepStrictEqual(C.parseIoreg(''), { cores: null, load: null, memUsed: null });
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    const chip = new C.AppleSilicon();
    // GitHub's Mac runners are virtual machines: they have a chip name but no core split or GPU statistics
    const vm = require('child_process').spawnSync('/usr/sbin/sysctl', ['-n', 'kern.hv_vmm_present'], { encoding: 'utf8' }).stdout.trim() === '1';
    assert(chip.ok && chip.chip.name, JSON.stringify(chip.chip));
    if (!vm) assert(/^M\d/.test(chip.chip.name) && chip.chip.pCores > 0 && chip.chip.gpuCores > 0, JSON.stringify(chip.chip));
    console.log('  this Mac:', JSON.stringify(chip.chip));
  }

  /* ---- deck media buttons ---- */
  const MM = require('../src/mac/media');
  const MK = require('../src/mac/keys');
  for (const key of Object.keys(MK.NX)) assert(MM.VERBS[MM.BUTTON_VERBS[key]], `${key} maps to a player command`);
  assert(MK.mediaScript('play_pause').source.includes('AXIsProcessTrusted'), 'a media key without permission fails out loud');
  const { explain } = require('../src/mac/osa');
  assert.strictEqual(explain('execution error: Error: Error: not allowed assistive access (-2700)').permission, 'accessibility');

  /* ---- shortcuts opened as apps, volume on outputs without one ---- */
  assert.strictEqual(MK.appForCombo('ctrl+up'), 'Mission Control');
  assert.strictEqual(MK.appForCombo('cmd+shift+4'), 'Screenshot');
  assert.strictEqual(MK.appForCombo('shift+cmd+5'), 'Screenshot', 'the order of the keys does not matter');
  assert.strictEqual(MK.appForCombo('cmd+space'), null);
  assert.strictEqual(MK.appForCombo('nonsense+key'), null);
  assert(MK.mediaScript('vol_up').source.includes('missing value') && MK.mediaScript('mute').source.includes('missing value'));
  assert.strictEqual(explain('52:56: execution error: This sound output has no volume. (501)').message, 'This sound output has no volume.');

  /* ---- updates ---- */
  assert(U.cmpVersion('1.10.0', '1.9.0') > 0 && U.cmpVersion('1.4.0', '1.4.0') === 0 && U.cmpVersion('1.3.3', '1.4.0') < 0);
  const man = { version: '1.4.0', files: { arm64: { name: 'Alun-1.4.0-mac-arm64.zip', sha512: 'QUJD', size: 3 }, x64: { name: 'Alun-1.4.0-mac-x64.zip', sha512: 'QUJD', size: 3 } } };
  assert.strictEqual(U.pickFile(man, 'arm64').url, 'https://github.com/saishnu25/Alun/releases/download/v1.4.0/Alun-1.4.0-mac-arm64.zip');
  assert.strictEqual(U.pickFile(man, 'x64'), null, 'there are no Intel builds');
  assert.strictEqual(U.pickFile(man, 'ppc'), null);
  assert.strictEqual(U.pickFile({ ...man, files: { arm64: { ...man.files.arm64, name: '../../evil.zip' } } }, 'arm64'), null, 'a file name that is not ours is refused');
  assert.strictEqual(U.pickFile({ ...man, files: { arm64: { ...man.files.x64 } } }, 'arm64'), null, 'the wrong chip is refused');
  assert.strictEqual(U.pickFile({ ...man, files: { arm64: { ...man.files.arm64, sha512: 'bad checksum!' } } }, 'arm64'), null);
  assert.strictEqual(U.bundlePath('/Applications/Alun.app/Contents/MacOS/Alun'), '/Applications/Alun.app');
  assert.strictEqual(U.bundlePath('C:\\x\\electron.exe'), null);

  // the swap script is valid shell even for awkward folder names, and only reopens Alun when asked to
  const awkward = { pid: 1234, app: "/Users/o'brien/My Apps/Alun.app", staged: "/Users/o'brien/My Apps/.Alun-update-1.4.0/Alun.app", stageDir: "/Users/o'brien/My Apps/.Alun-update-1.4.0" };
  const sc = U.swapScript(awkward);
  assert(sc.includes("'/Users/o'\\''brien/My Apps/Alun.app'") && sc.includes('kill -0 1234') && sc.includes('/usr/bin/open "$APP"'));
  assert(!U.swapScript({ ...awkward, relaunch: false }).includes('/usr/bin/open'));
  const f = path.join(os.tmpdir(), `alun-swap-${process.pid}.sh`);
  fs.writeFileSync(f, sc);
  const sh = spawnSync('sh', ['-n', f], { encoding: 'utf8' });
  if (!sh.error) assert.strictEqual(sh.status, 0, 'swap script has a shell syntax error: ' + sh.stderr);
  fs.unlinkSync(f);

  // a whole update with a fake network: a good download becomes "ready", a damaged one is thrown away
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alun-mac-'));
  const exe = root.replace(/\\/g, '/') + '/Alun.app/Contents/MacOS/Alun'; // forward slashes: the app path is a Mac path, even when this runs on Windows
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  const zipBytes = crypto.randomBytes(4096);
  const sum = crypto.createHash('sha512').update(zipBytes).digest('base64');
  const manifest = { version: '1.4.0', files: { arm64: { name: 'Alun-1.4.0-mac-arm64.zip', sha512: sum, size: zipBytes.length }, x64: { name: 'Alun-1.4.0-mac-x64.zip', sha512: sum, size: zipBytes.length } } };
  const calls = [];
  const exec = async (cmd, args) => {
    calls.push(path.basename(cmd));
    if (/ditto$/.test(cmd)) fs.mkdirSync(path.join(args[3], 'Alun.app', 'Contents', 'MacOS'), { recursive: true });
  };
  const makeFetch = (bytes, status = 200) => async (url) => {
    if (url.endsWith('mac-update.json')) return new Response(JSON.stringify(manifest), { status: 200 });
    return new Response(bytes, { status, headers: { 'content-length': String(bytes.length) } });
  };
  const run = async (opts) => {
    const states = [];
    const u = new U.MacUpdater({ version: '1.3.3', arch: 'arm64', execPath: exe, tmpDir: root, exec, onState: (p) => states.push(p), ...opts });
    await u.check();
    return { u, states, last: states[states.length - 1] };
  };
  let r = await run({ fetch: makeFetch(zipBytes) });
  assert.strictEqual(r.last.state, 'ready', JSON.stringify(r.last)); assert.strictEqual(r.last.latest, '1.4.0');
  assert(r.states.some((s) => s.state === 'downloading'));
  assert.deepStrictEqual(calls.map((c) => c), ['ditto', 'xattr', 'codesign']);
  assert(r.u.staged && fs.existsSync(path.join(r.u.staged, 'Contents', 'MacOS')));
  fs.rmSync(path.join(root, '.Alun-update-1.4.0'), { recursive: true, force: true });

  r = await run({ fetch: makeFetch(crypto.randomBytes(4096)) });
  assert.strictEqual(r.last.state, 'error'); assert(/checksum/.test(r.last.error), r.last.error);
  assert(!fs.existsSync(path.join(root, '.Alun-update-1.4.0')), 'a damaged download leaves nothing behind');

  r = await run({ version: '1.4.0', fetch: makeFetch(zipBytes) });
  assert.strictEqual(r.last.state, 'uptodate');
  r = await run({ fetch: async () => new Response('', { status: 404 }) });
  assert.strictEqual(r.last.state, 'uptodate', 'no Mac release yet is not an error');
  r = await run({ arch: 'x64', fetch: makeFetch(zipBytes) });
  assert.strictEqual(r.last.state, 'error'); assert(/Apple Silicon/.test(r.last.error), 'an Intel Mac is told why it gets no updates');
  r = await run({ execPath: '/Volumes/Alun/Alun.app/Contents/MacOS/Alun', fetch: makeFetch(zipBytes) });
  assert.strictEqual(r.last.state, 'error'); assert(/Applications/.test(r.last.error));
  fs.rmSync(root, { recursive: true, force: true });

  /* ---- on a real Mac: Apple's own compiler must accept every script we generate ---- */
  if (process.platform === 'darwin') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alun-osa-'));
    const scripts = [K.keyScript('cmd+shift+4'), K.keyScript('ctrl+alt+f13'), K.textScript('He said "hi"\\\nnext'), K.lockScript(),
      K.mediaScript('play_pause'), K.mediaScript('next'), K.mediaScript('prev'), K.mediaScript('vol_up'), K.mediaScript('vol_down'), K.mediaScript('mute')];
    scripts.forEach((s, i) => {
      const src = path.join(dir, `s${i}.${s.lang === 'JavaScript' ? 'js' : 'applescript'}`);
      fs.writeFileSync(src, s.source);
      const c = spawnSync('osacompile', ['-l', s.lang, '-o', path.join(dir, `s${i}.scpt`), src], { encoding: 'utf8' });
      assert.strictEqual(c.status, 0, `osacompile rejected script ${i} (${s.source.split('\n')[0]}): ${c.stderr}`);
    });
    // Music.app ships with every Mac, so the player scripts are compiled against it for real. Spotify's scripts have the
    // same shape, so they are compiled with Music standing in for it (Spotify itself may not be installed here).
    const players = [
      ['poll (Music)', pollScript(['Music'])],
      ['poll (Spotify shape)', { ...pollScript(['Spotify']), source: pollScript(['Spotify']).source.replace(/Spotify/g, 'Music') }],
      ['art (Music)', musicArtScript('/tmp/alun cover "x"')],
      ['seek', seekScript('Music', 12345)],
      ...Object.values(VERBS).map((v) => [`control ${v}`, controlScript('Music', v)]),
    ];
    for (const [name, s] of players) {
      const src = path.join(dir, `p-${name.replace(/\W+/g, '_')}.applescript`);
      fs.writeFileSync(src, s.source);
      const c = spawnSync('osacompile', ['-o', src + '.scpt', src], { encoding: 'utf8' });
      assert.strictEqual(c.status, 0, `osacompile rejected ${name}: ${c.stderr}\n${s.source}`);
    }
    fs.rmSync(dir, { recursive: true, force: true });
    console.log('osacompile accepted all scripts');
  }

  console.log('MAC TESTS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
