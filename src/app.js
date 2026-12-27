'use strict';
const path = require('path');
const crypto = require('crypto');
const { Store } = require('./store');
const { Lhm } = require('./lhm');
const { IS_MAC } = require('./platform');
const { MacSensors } = require('./mac/sensors');
const { Helper } = require('./helper');
const { Stats } = require('./stats');
const { Actions } = require('./actions');
const { Media } = require('./media');
const { createServer, lanIps } = require('./server');
const { ensureCert } = require('./tls');

/** Wires everything together. Used by the Electron shell and by the headless CLI/tests. */
function createApp({ dataDir, uiDir = path.join(__dirname, '..', 'ui'), actions, media: mediaProvider, onSettings } = {}) {
  const store = new Store(dataDir);
  const lhm = new Lhm(() => store.settings.lhmUrl, () => (process.env.ALUN_NO_HELPER ? '' : 'http://127.0.0.1:8786'), IS_MAC ? new MacSensors() : null); // ALUN_NO_HELPER: tests must not read a real helper
  const helper = new Helper(lhm);
  const media = new Media({ provider: mediaProvider });
  const stats = new Stats({ store, lhm, media });
  const act = actions || new Actions();
  const adminToken = crypto.randomBytes(24).toString('hex');
  let srv = null;

  async function listen() {
    // devices always connect over HTTPS; plain http is only a fallback if no certificate could be made
    let tls = null;
    try { tls = await ensureCert(dataDir, lanIps()); } catch (e) { console.log('[https] could not create a certificate, using http:', e.message); }
    srv = createServer({ store, stats, lhm, helper, media, actions: act, uiDir, adminToken, tls });
    await srv.listen(store.settings.port);
    lhm.start();
    return srv;
  }

  // restarts run one after another: two at once would close each other's half-started server
  let queue = Promise.resolve();
  function restart() {
    const next = queue.then(async () => { if (srv) await srv.close(); await listen(); });
    queue = next.catch(() => {});
    return next;
  }

  let revertTo = null; // set while going back to the last port that worked
  store.on('settings', async (now, before) => {
    if (srv && now.port !== before.port) {
      const reverting = revertTo !== null && now.port === revertTo;
      if (reverting) revertTo = null;
      try { await restart(); } catch (e) {
        if (!reverting) {
          console.log('[server] could not use port', now.port, '-', e.message);
          revertTo = before.port;
          store.updateSettings({ port: before.port }); // emits again, which restarts on the old port
        } else console.log('[server] could not restart:', e.message);
      }
    }
    if (onSettings) onSettings(now, before);
  });

  return {
    store, lhm, helper, stats, media, adminToken, actions: act,
    listen, restart,
    info: () => srv.info(),
    adminUrl: () => `http://127.0.0.1:${store.settings.port}/app/#${adminToken}`,
    async close() { lhm.stop(); stats.close(); media.close(); act.close(); if (srv) await srv.close(); },
  };
}

module.exports = { createApp };
