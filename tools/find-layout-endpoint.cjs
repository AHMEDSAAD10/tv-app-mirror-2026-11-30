#!/usr/bin/env node
// Throwaway diagnostic: find chart-storage URL building across bundles.
'use strict';
const fs = require('fs');
const path = require('path');

const dirs = ['static.tradingview.com/static/bundles', 'terminal/charting_library/bundles'];
// layouts used inside a template literal or concat
const needles = [
  [/\/layouts[^\w]/g, '/layouts'],
  [/layouts\//g, 'layouts/'],
  [/get\/user/g, 'get/user'],
  [/user\/\$\{/g, 'user/${'],
  [/\$\{[A-Za-z_$][\w$]*\}\/layouts/g, '${x}/layouts'],
];

for (const dir of dirs) {
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.js')) continue;
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const [re, label] of needles) {
      let m, n = 0;
      while ((m = re.exec(t)) && n < 3) {
        console.log(`${f} :: ${label} :: ${JSON.stringify(t.slice(Math.max(0, m.index - 120), m.index + 100))}`);
        n++;
      }
    }
  }
}
