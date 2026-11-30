#!/usr/bin/env node
// Throwaway diagnostic: locate the module in load-chart-dialog bundle that
// renders "list-item-" (the layout rows) and dump its source, plus any
// Enter/keydown handling near it.
'use strict';
const fs = require('fs');

const f = 'static.tradingview.com/static/bundles/load-chart-dialog.d9f5b06eb750ef1cb349.js';
const t = fs.readFileSync(f, 'utf8');

// 1) where is the list-item id template built?
let idx = t.indexOf('list-item-');
console.log('first "list-item-" at', idx);
if (idx !== -1) {
  // find the enclosing module start: search backwards for a module boundary
  const start = t.lastIndexOf('},', idx);
  console.log('--- context around list-item- template ---');
  console.log(t.slice(Math.max(0, idx - 1500), idx + 2500));
}

// 2) all Enter key handling occurrences with context
console.log('\n--- Enter handlers ---');
const re = /Enter["']?\s*[:=]/g;
let m;
let n = 0;
while ((m = re.exec(t)) && n < 8) {
  console.log('\n@', m.index);
  console.log(t.slice(Math.max(0, m.index - 500), m.index + 900));
  n++;
}
