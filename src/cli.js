#!/usr/bin/env node
'use strict';
// Headless mode (no desktop window): node src/cli.js
const path = require('path');
const { createApp } = require('./app');

const { appDataDir } = require('./platform');
const dataDir = process.env.ALUN_DATA || path.join(appDataDir(), 'Alun', 'config');
require('./migrate').migrateOldConfig(dataDir, appDataDir());
const app = createApp({ dataDir });
app.listen().then(() => {
  const i = app.info();
  console.log('Alun running (headless)');
  i.urls.forEach((u) => console.log('  Device URL:', u));
  console.log('  PIN:', i.pin);
  console.log('  Editor (this PC only):', app.adminUrl());
}).catch((e) => { console.error(e.message); process.exit(1); });
process.on('SIGINT', async () => { await app.close(); process.exit(0); });
