#!/usr/bin/env node
// Throwaway diagnostic: dump the Layouts dialog implementation in
// load-chart-dialog bundle: row rendering + onClick, keyboard nav hook,
// and the onSelect/openAction wiring.
'use strict';
const fs = require('fs');

const t = fs.readFileSync('static.tradingview.com/static/bundles/load-chart-dialog.d9f5b06eb750ef1cb349.js', 'utf8');
const probes = ['load-chart-dialog-item', 'useSearchDialogKeyboardNavigation', 'onSelect', 'openAction', '13===', '32==='];
for (const p of probes) {
  let i = -1;
  let n = 0;
  while ((i = t.indexOf(p, i + 1)) !== -1 && n < 4) {
    console.log('\n=== ' + p + ' @' + i + ' ===');
    console.log(t.slice(Math.max(0, i - 700), i + 900));
    n++;
  }
  if (n === 0) console.log('\n=== ' + p + ' : not found ===');
}
