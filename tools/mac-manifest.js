'use strict';
/* Writes dist/mac-update.json for the release: the version and a checksum for each Mac zip. The Mac app reads it to find
   and verify updates (see src/mac/update.js). Run after the Mac build: node tools/mac-manifest.js */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { FILE_RE } = require('../src/mac/update');

const dist = path.join(__dirname, '..', 'dist');
const version = require('../package.json').version;
const files = {};
for (const name of fs.readdirSync(dist)) {
  const m = FILE_RE.exec(name);
  if (!m || !name.startsWith(`Alun-${version}-`)) continue;
  const data = fs.readFileSync(path.join(dist, name));
  files[m[1]] = { name, sha512: crypto.createHash('sha512').update(data).digest('base64'), size: data.length };
}
for (const arch of ['arm64', 'x64']) {
  if (!files[arch]) { console.error(`missing the ${arch} zip for ${version} in dist/`); process.exit(1); }
}
fs.writeFileSync(path.join(dist, 'mac-update.json'), JSON.stringify({ version, files }, null, 2) + '\n');
console.log('wrote dist/mac-update.json', Object.values(files).map((f) => f.name).join(', '));
