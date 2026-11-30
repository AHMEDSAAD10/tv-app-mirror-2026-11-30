#!/usr/bin/env node
// Throwaway diagnostic: who sets window.urlParams and chartsStorageUrl?
'use strict';
const fs = require('fs');
const path = require('path');

const dirs = ['static.tradingview.com/static/bundles', 'terminal/charting_library/bundles'];
const assignRe = /urlParams\s*=/g;
const csuRe = /chartsStorageUrl|charts_storage_url|CHART_STORAGE/g;

for (const dir of dirs) {
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.js')) continue;
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    let m, n = 0;
    assignRe.lastIndex = 0;
    while ((m = assignRe.exec(t)) && n < 4) {
      const at = m.index;
      const ctx = t.slice(Math.max(0, at - 60), at + 120);
      if (/window\.urlParams/.test(ctx)) {
        console.log(`${f} :: ASSIGN @${at} :: ${JSON.stringify(ctx)}`);
        n++;
      }
    }
    if (/chartsStorageUrl/.test(t) && !f.startsWith('library')) {
      console.log(`${f} :: contains chartsStorageUrl (non-library)`);
    }
  }
}
