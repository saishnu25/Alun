'use strict';
/* Packs ui/icons/<set>/*.svg into ui/icons/pack-<set>.json ({name: svg}) so Sinus ships a few files
   instead of thousands. Run only if you add icons: node tools/pack-icons.js */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'ui', 'icons');
for (const set of ['lucide', 'brands']) {
  const dir = path.join(root, set);
  if (!fs.existsSync(dir)) continue;
  const out = {};
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.svg')) out[f.slice(0, -4)] = fs.readFileSync(path.join(dir, f), 'utf8').trim();
  fs.writeFileSync(path.join(root, `pack-${set}.json`), JSON.stringify(out));
  console.log(set, Object.keys(out).length);
}
