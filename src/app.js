'use strict';
const path = require('path');
const crypto = require('crypto');
const { Store } = require('./store');
const { Lhm } = require('./lhm');
const { Helper } = require('./helper');
const { Stats } = require('./stats');
const { Actions } = require('./actions');
const { createServer, lanIps } = require('./server');
const { ensureCert } = require('./tls');

/** Wires everything together. Used by the Electron shell and by the headless CLI/tests. */
function createApp({ dataDir, uiDir = path.join(__dirname, '..', 'ui'), actions, onSettings } = {}) {
  const store = new Store(dataDir);
  const lhm = new Lhm(() => store.settings.lhmUrl);
  const helper = new Helper(lhm);
  const stats = new Stats({ store, lhm });
  const act = actions || new Actions();
  const adminToken = crypto.randomBytes(24).toString('hex');
  let srv = null;

  async function listen() {
    let tls = null;
    if (store.settings.https) {
      try { tls = await ensureCert(dataDir, lanIps()); } catch (e) { console.log('[https] could not create a certificate, using http:', e.message); }
    }
    srv = createServer({ store, stats, lhm, helper, actions: act, uiDir, adminToken, tls });
    await srv.listen(store.settings.port);
    lhm.start();
    return srv;
  }

  async function restart() {
    if (srv) await srv.close();
    await listen();
  }

  store.on('settings', async (now, before) => {
    if (srv && now.https !== before.https && now.port === before.port) {
      try { await restart(); } catch (e) { console.log('[server] could not restart:', e.message); }
    } else if (srv && now.port !== before.port) {
      try { await restart(); } catch (e) {
        console.log('[server] could not use port', now.port, '-', e.message);
        store.updateSettings({ port: before.port });
        try { await restart(); } catch {}
      }
    }
    if (onSettings) onSettings(now, before);
  });

  return {
    store, lhm, helper, stats, adminToken, actions: act,
    listen, restart,
    info: () => srv.info(),
    adminUrl: () => `http://127.0.0.1:${store.settings.port}/app/#${adminToken}`,
    async close() { lhm.stop(); stats.stopNet(); act.close(); if (srv) await srv.close(); },
  };
}

module.exports = { createApp };
