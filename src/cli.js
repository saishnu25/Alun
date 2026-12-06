#!/usr/bin/env node
'use strict';
// Headless mode (no desktop window): node src/cli.js
const os = require('os');
const path = require('path');
const { createApp } = require('./app');

const dataDir = process.env.SINUS_DATA || path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'Sinus', 'config');
require('./migrate').migrateOldConfig(dataDir, process.env.APPDATA || path.join(os.homedir(), '.config'));
const app = createApp({ dataDir });
app.listen().then(() => {
  const i = app.info();
  console.log('Sinus running (headless)');
  i.urls.forEach((u) => console.log('  Device URL:', u));
  console.log('  PIN:', i.pin);
  console.log('  Editor (this PC only):', app.adminUrl());
}).catch((e) => { console.error(e.message); process.exit(1); });
process.on('SIGINT', async () => { await app.close(); process.exit(0); });
