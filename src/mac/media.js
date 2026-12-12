'use strict';
/* "Now playing" on a Mac. macOS has no public way to read what any app is playing, so this talks to the two players that
   can be asked directly, Spotify and Apple Music, through AppleScript. Browsers and other players are not shown.
   A player is only asked when it is running, so Alun never launches one. The first time, macOS asks whether Alun may
   control it. */
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runOsa } = require('./osa');
const { mediaKeyScript, NX } = require('./keys');

const SEP = '\u001f';
const PLAYERS = ['Spotify', 'Music'];

/** Which of the players are running right now (a program that is not running is never asked, so it is never launched). */
function runningPlayers() {
  return new Promise((resolve) => {
    execFile('ps', ['-axco', 'comm'], { timeout: 3000, maxBuffer: 4e6 }, (err, out) => {
      if (err) return resolve([]);
      const names = new Set(String(out).split('\n').map((s) => s.trim()));
      resolve(PLAYERS.filter((p) => names.has(p)));
    });
  });
}

// the little bit that differs between the two players. `get` makes the player hand over the number: Spotify refuses
// to work on `duration of t` itself ("Can't make duration of current track into type real"), and that error, inside
// the try, used to make every poll say nothing was playing
const SPEC = {
  Spotify: { state: 'player state as text', dur: '((get duration of t) as integer)', id: 'id of t', ok: 'pst is not "stopped"' },
  Music: { state: 'player state as text', dur: '(round (((get duration of t) as real) * 1000))', id: 'persistent ID of t', ok: 'pst is "playing" or pst is "paused"' },
};

/** AppleScript that prints one line per running player: app, state, title, artist, album, length (ms), position (ms), id. */
function pollScript(apps) {
  const blocks = apps.map((app) => {
    const s = SPEC[app];
    return [
      'try',
      `  tell application "${app}"`,
      `    set pst to (${s.state})`,
      `    if ${s.ok} then`,
      '      set t to current track',
      `      set out to out & "${app}" & d & pst & d & (name of t) & d & (artist of t) & d & (album of t) & d & (${s.dur} as text) & d & ((round ((player position) * 1000)) as text) & d & (${s.id} as text) & linefeed`,
      '    end if',
      '  end tell',
      'end try',
    ].join('\n');
  });
  return { lang: 'AppleScript', source: ['set d to character id 31', 'set out to ""', ...blocks, 'return out'].join('\n') };
}

/** The script's output -> what Alun's Media widget expects, choosing the player that is actually playing. */
function parsePoll(text) {
  const rows = String(text || '').split('\n').map((l) => l.split(SEP)).filter((f) => f.length >= 8);
  if (!rows.length) return null;
  const pick = rows.find((f) => f[1].trim() === 'playing') || rows[0];
  const [app, st, title, artist, album, dur, pos, id] = pick;
  const d = Math.max(0, Number(dur) || 0);
  return {
    key: `${app}|${id.trim()}|${title}|${artist}`,
    app, title, artist, album,
    status: st.trim() === 'playing' ? 'playing' : 'paused',
    pos: Math.max(0, Number(pos) || 0), dur: d, rate: 1,
    seek: d > 0, prev: true, next: true, toggle: true,
  };
}

const VERBS = { toggle: 'playpause', next: 'next track', prev: 'previous track' };
const controlScript = (app, verb) => ({ lang: 'AppleScript', source: `tell application "${app}" to ${verb}` });
const seekScript = (app, ms) => ({ lang: 'AppleScript', source: `tell application "${app}" to set player position to ${(Math.max(0, ms) / 1000).toFixed(3)}` });
/** Music hands over its cover as raw image bytes, which are written to a file for Alun to read. */
function musicArtScript(file) {
  const lit = file.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return { lang: 'AppleScript', source: [
    'tell application "Music" to set a to (raw data of artwork 1 of current track)',
    `set f to open for access POSIX file "${lit}" with write permission`,
    'try',
    '  set eof f to 0',
    '  write a to f',
    'end try',
    'close access f',
  ].join('\n') };
}

const sniffMime = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0x47 && b[1] === 0x49 ? 'image/gif' : null);

/** The player a deck button should control: the running one, or the playing one when both are open; null if none. */
async function targetPlayer() {
  const apps = await runningPlayers();
  if (apps.length < 2) return apps[0] || null;
  try { const m = parsePoll(await runOsa(pollScript(apps))); if (m) return m.app; } catch {}
  return apps[0];
}

const BUTTON_VERBS = { play_pause: 'toggle', next: 'next', prev: 'prev' };
/**
 * A deck's play/pause, next or previous button. Spotify and Music are asked directly (reliable, and they need only the
 * Automation permission); with neither open the system media key is pressed, for browsers and other players.
 */
async function pressMediaButton(key) {
  const app = await targetPlayer();
  if (app) return void (await runOsa(controlScript(app, VERBS[BUTTON_VERBS[key]])));
  await runOsa(mediaKeyScript(NX[key]));
}

class MacProvider {
  constructor() { this.current = null; }
  get available() { return true; }

  async poll() {
    const apps = await runningPlayers();
    if (!apps.length) { this.current = null; return null; }
    const m = parsePoll(await runOsa(pollScript(apps)));
    this.current = m ? { app: m.app } : null;
    return m;
  }

  async art() {
    const app = this.current && this.current.app;
    if (app === 'Spotify') {
      const url = (await runOsa({ lang: 'AppleScript', source: 'tell application "Spotify" to artwork url of current track' })).trim();
      let host = '';
      try { const u = new URL(url); if (u.protocol === 'https:') host = u.hostname; } catch {}
      if (!/(^|\.)scdn\.co$/.test(host)) return { err: 'no cover art for this track' };
      const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!r.ok) return { err: `cover art download failed (${r.status})` };
      const b = Buffer.from(await r.arrayBuffer());
      const mime = sniffMime(b);
      return mime && b.length < 4e6 ? { mime, data: b.toString('base64') } : { err: 'unreadable cover art' };
    }
    if (app === 'Music') {
      const file = path.join(os.tmpdir(), `alun-cover-${process.pid}`);
      await runOsa(musicArtScript(file));
      try {
        const b = fs.readFileSync(file);
        const mime = sniffMime(b);
        return mime && b.length < 4e6 ? { mime, data: b.toString('base64') } : { err: 'unreadable cover art' };
      } finally { try { fs.unlinkSync(file); } catch {} }
    }
    return { err: 'nothing playing' };
  }

  async control(cmd) {
    const app = this.current && this.current.app;
    const verb = VERBS[cmd];
    if (!verb) throw new Error('unknown command');
    // a player Alun can see is asked directly; with none running, the system media key goes to whichever app owns it
    if (app) return void (await runOsa(controlScript(app, verb)));
    await runOsa(mediaKeyScript(NX[cmd === 'toggle' ? 'play_pause' : cmd]));
  }

  async seek(ms) {
    const app = this.current && this.current.app;
    if (!app) throw new Error('nothing playing');
    await runOsa(seekScript(app, ms));
  }

  close() { this.current = null; }
}

module.exports = { MacProvider, pressMediaButton, targetPlayer, BUTTON_VERBS, pollScript, parsePoll, runningPlayers, controlScript, seekScript, musicArtScript, VERBS };
