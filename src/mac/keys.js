'use strict';
/* Keyboard, typing and media keys on macOS, done by running small scripts with the system's osascript.
   Nothing here touches the machine itself: every function only builds the script text (so it can be tested on any
   OS), and src/actions.js runs it. Sending keys needs Alun to be allowed under System Settings > Privacy & Security >
   Accessibility; macOS asks the first time. */

// Alun's key names (the same ones Windows uses) -> macOS modifiers. "win" means the Command key here.
const MODS = {
  ctrl: 'control', control: 'control', shift: 'shift', alt: 'option', option: 'option', opt: 'option',
  win: 'command', cmd: 'command', command: 'command', super: 'command', meta: 'command',
};

// macOS virtual key codes (kVK_*). These follow the physical key position, not the letter on it.
const CODES = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17,
  1: 18, 2: 19, 3: 20, 4: 21, 6: 22, 5: 23, '=': 24, 9: 25, 7: 26, '-': 27, 8: 28, 0: 29, ']': 30, o: 31, u: 32,
  '[': 33, i: 34, p: 35, l: 37, j: 38, "'": 39, k: 40, ';': 41, '\\': 42, ',': 43, '/': 44, n: 45, m: 46, '.': 47,
  '`': 50,
  enter: 36, return: 36, tab: 48, space: 49, backspace: 51, esc: 53, escape: 53, capslock: 57,
  delete: 117, home: 115, end: 119, pageup: 116, pagedown: 121,
  left: 123, right: 124, down: 125, up: 126,
};
const FKEYS = { 1: 122, 2: 120, 3: 99, 4: 118, 5: 96, 6: 97, 7: 98, 8: 100, 9: 101, 10: 109, 11: 103, 12: 111, 13: 105, 14: 107, 15: 113, 16: 106, 17: 64, 18: 79, 19: 80, 20: 90 };

// the keys with no equivalent on a Mac keyboard, so a button that uses one says so instead of doing something else
const NOT_ON_MAC = new Set(['insert', 'printscreen', 'prtsc']);

/** "cmd+shift+4" -> { mods: ['command','shift'], code: 21 }. Throws a plain-language error for anything a Mac can't do. */
function parseMacCombo(combo) {
  const names = String(combo || '').split('+').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!names.length) throw new Error('no keys set');
  const mods = [];
  let code = null, keyName = '';
  for (const n of names) {
    if (MODS[n]) { if (!mods.includes(MODS[n])) mods.push(MODS[n]); continue; }
    if (NOT_ON_MAC.has(n)) throw new Error(`"${n}" does not exist on a Mac keyboard`);
    let c;
    if (n in CODES) c = CODES[n];
    else if (/^f([1-9]|1\d|2[0-4])$/.test(n)) {
      c = FKEYS[parseInt(n.slice(1), 10)];
      if (c === undefined) throw new Error(`"${n}" is not available on a Mac (F1 to F20 only)`);
    } else throw new Error(`unknown key "${n}"`);
    if (code !== null) throw new Error(`only one key can be pressed along with ctrl, shift, alt and cmd ("${keyName}" and "${n}" were both given)`);
    code = c; keyName = n;
  }
  if (code === null) throw new Error('add a key as well as ctrl, shift, alt or cmd');
  return { mods, code };
}

/* System shortcuts that macOS can open as an app instead, so they work without the Accessibility permission (and the
   key presses System Events sends are often ignored for these anyway). Normalised combos -> the app to open. */
const AS_APP = {
  'control+126': 'Mission Control',   // ctrl+up
  'command+shift+21': 'Screenshot',   // cmd+shift+4
  'command+shift+23': 'Screenshot',   // cmd+shift+5
};
/** The app that does what a combo does, or null. */
function appForCombo(combo) {
  let p;
  try { p = parseMacCombo(combo); } catch { return null; }
  return AS_APP[[...p.mods].sort().join('+') + '+' + p.code] || null;
}

/** AppleScript that presses the combination. */
function keyScript(combo) {
  const { mods, code } = parseMacCombo(combo);
  const using = mods.length ? ` using {${mods.map((m) => `${m} down`).join(', ')}}` : '';
  return { lang: 'AppleScript', source: `tell application "System Events" to key code ${code}${using}` };
}

/** AppleScript that types text into whatever has focus. */
function textScript(text) {
  const lit = String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r\n?|\n/g, '" & return & "');
  return { lang: 'AppleScript', source: `tell application "System Events" to keystroke "${lit}"` };
}

// the system "media key" numbers (NX_KEYTYPE_*)
const NX = { play_pause: 16, next: 17, prev: 18 };

/** JavaScript-for-Automation script that posts a media key press, like the keys on the top row of a Mac keyboard.
    macOS silently drops posted keys from an app without Accessibility permission, so check first and fail out loud
    (osascript's error is turned into "Allow Alun to press keys..." by src/mac/osa.js). */
function mediaKeyScript(nx) {
  return {
    lang: 'JavaScript',
    source: [
      "ObjC.import('Cocoa'); ObjC.import('ApplicationServices');",
      "if (!$.AXIsProcessTrusted()) throw new Error('not allowed assistive access');",
      'function press(down) {',
      '  var flags = down ? 0xa00 : 0xb00;',
      `  var data = (${nx} << 16) | ((down ? 0xa : 0xb) << 8);`,
      '  var e = $.NSEvent.otherEventWithTypeLocationModifierFlagsTimestampWindowNumberContextSubtypeData1Data2(14, $.NSMakePoint(0, 0), flags, 0, 0, null, 8, data, -1);',
      '  $.CGEventPost(0, e.CGEvent);',
      '}',
      'press(true); press(false);',
    ].join('\n'),
  };
}

const VOLUME_STEP = 100 / 16; // the same size of step the keyboard keys take
// Some outputs (an HDMI or DisplayPort monitor, many USB interfaces) have no volume macOS can set: it reports
// "missing value", and the keyboard's volume keys do nothing there either. Say so instead of a type error.
const NO_VOLUME = 'error "This sound output (such as a monitor on HDMI) has no volume your Mac can change. Use the monitor\'s own buttons, or pick another output in Sound settings." number 501';
const volumeScript = (delta) => ({
  lang: 'AppleScript',
  source: [
    'set cur to output volume of (get volume settings)',
    'if cur is missing value then ' + NO_VOLUME,
    'set v to cur + ' + delta,
    'if v > 100 then set v to 100',
    'if v < 0 then set v to 0',
    'set volume output volume v',
  ].join('\n'),
});
const MUTE = {
  lang: 'AppleScript',
  source: [
    'set m to output muted of (get volume settings)',
    'if m is missing value then ' + NO_VOLUME,
    'set volume output muted (not m)',
  ].join('\n'),
};

/** The script for a "media key" button (play_pause, next, prev, vol_up, vol_down, mute). */
function mediaScript(key) {
  if (key in NX) return mediaKeyScript(NX[key]);
  if (key === 'vol_up') return volumeScript(VOLUME_STEP);
  if (key === 'vol_down') return volumeScript(-VOLUME_STEP);
  if (key === 'mute') return MUTE;
  throw new Error(`the "${key}" media key is not available on a Mac`);
}

// Lock the screen: Control + Command + Q
const lockScript = () => keyScript('ctrl+cmd+q');

module.exports = { parseMacCombo, appForCombo, keyScript, textScript, mediaScript, mediaKeyScript, lockScript, NX };
