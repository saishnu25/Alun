'use strict';
// The "what's new" tour: which releases a user is told about, and that the new settings are stored safely.
const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');
const { Store } = require('../src/store');
const os = require('os'), fs = require('fs');

(async () => {
  const { whatsNewSteps, RELEASES, cmp } = await import(pathToFileURL(path.join(__dirname, '..', 'ui', 'editor', 'whatsnew.js')).href);
  const titles = (s) => s && s.map((x) => x.title);

  assert(cmp('1.10.0', '1.9.0') > 0 && cmp('1.3.0', '1.3.0') === 0 && cmp('1.2.2', '1.3.0') < 0);
  // an update from 1.2.2 to 1.3.0 tells about 1.3.0 only, plus the closing step
  let s = whatsNewSteps('1.2.2', '1.3.0');
  assert.strictEqual(s.length, RELEASES.find((r) => r.version === '1.3.0').steps.length + 1);
  assert(/Alun/.test(s[0].title));
  // a patch release with no entry stays quiet
  assert.strictEqual(whatsNewSteps('1.3.0', '1.3.1'), null);
  assert.strictEqual(whatsNewSteps('1.3.0', '1.3.0'), null);
  // skipping several releases tells about all of them, newest first
  s = whatsNewSteps('1.1.0', '1.3.0');
  const first = (v) => RELEASES.find((r) => r.version === v).steps[0].title;
  assert(titles(s).indexOf(first('1.3.0')) >= 0 && titles(s).indexOf(first('1.3.0')) < titles(s).indexOf(first('1.2.0')));
  assert(!titles(s).includes(first('1.3.3')), 'nothing newer than the running version');
  // unknown last version (older settings): only the newest release, not the whole history
  assert.strictEqual(titles(whatsNewSteps('', '1.3.0')).length, RELEASES.find((r) => r.version === '1.3.0').steps.length + 1);
  // an entry for one kind of computer is only shown there
  assert(titles(whatsNewSteps('1.4.1', '1.5.0', { platform: 'darwin' })).includes(first('1.5.0')));
  assert.strictEqual(whatsNewSteps('1.4.1', '1.5.0', { platform: 'win32' }), null, 'Windows hears nothing about the Mac changes');
  // never tells about a release newer than the running version
  assert.strictEqual(whatsNewSteps('1.0.0', '1.1.0'), null);
  // the manual button always has the latest release
  assert(whatsNewSteps('', '1.3.0', { latestOnly: true }).length > 1);

  // settings: defaults on, junk is rejected
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alun-wn-'));
  const store = new Store(dir);
  assert.strictEqual(store.settings.showWhatsNew, true);
  assert.strictEqual(store.settings.lastSeenVersion, '');
  store.updateSettings({ showWhatsNew: false, lastSeenVersion: '1.3.0' });
  assert.strictEqual(store.settings.showWhatsNew, false);
  assert.strictEqual(store.settings.lastSeenVersion, '1.3.0');
  store.updateSettings({ lastSeenVersion: '<script>' });
  assert.strictEqual(store.settings.lastSeenVersion, '');
  console.log('WHATS NEW TESTS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
