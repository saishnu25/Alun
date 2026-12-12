'use strict';
const { spawn } = require('child_process');

/** Runs a { lang, source } script with the system's osascript and resolves with what it printed. */
function runOsa({ lang = 'AppleScript', source }, timeout = 8000) {
  return new Promise((resolve, reject) => {
    let out = '', err = '', done = false;
    const finish = (fn, v) => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
    const p = spawn('osascript', ['-l', lang], { stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { try { p.kill(); } catch {} finish(reject, new Error('timed out')); }, timeout);
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => finish(reject, new Error(e.message)));
    p.on('close', (code) => (code === 0 ? finish(resolve, out.replace(/\r?\n$/, '')) : finish(reject, explain(err))));
    p.stdin.on('error', () => {});
    p.stdin.end(source);
  });
}

/** macOS's permission errors, said so that someone can act on them. */
function explain(stderr) {
  const s = String(stderr || '').trim();
  if (/-1743|not authori[sz]ed to send apple events/i.test(s)) {
    return Object.assign(new Error('Allow Alun to control other apps: System Settings > Privacy & Security > Automation'), { permission: 'automation' });
  }
  if (/-25211|-1719|1002|not allowed to send keystrokes|assistive access|not allowed assistive/i.test(s)) {
    return Object.assign(new Error('Allow Alun to press keys: System Settings > Privacy & Security > Accessibility, then turn Alun on. If it is already on, turn it off and on again (needed after each update)'), { permission: 'accessibility' });
  }
  const own = /execution error: (.*) \(501\)/.exec(s); // a message one of Alun's own scripts raised for people to read
  if (own) return new Error(own[1]);
  return new Error(s.split('\n')[0].slice(0, 200) || 'failed');
}

module.exports = { runOsa, explain };
