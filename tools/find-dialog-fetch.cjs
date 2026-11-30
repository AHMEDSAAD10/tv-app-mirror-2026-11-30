#!/usr/bin/env node
// Throwaway diagnostic: what does the load-chart-dialog fetch?
'use strict';
const fs = require('fs');

const t = fs.readFileSync('static.tradingview.com/static/bundles/load-chart-dialog.d9f5b06eb750ef1cb349.js', 'utf8');
console.log('bundle length:', t.length);

const patterns = [
  ['FETCH', /fetch\((.{0,180})/g],
  ['CS-URL', /(charts-storage[^"`']{0,80})/g],
  ['FN', /getAllLayouts|listLayouts|loadLayouts|getLayouts|layoutsList/g],
  ['SYNC', /(sync[-_]?provider|SaveAndLoadChartSynchronizer|chartStorage)[^;]{0,60}/g],
];

for (const [label, re] of patterns) {
  let m, n = 0;
  while ((m = re.exec(t)) && n < 12) {
    console.log(`${label}:`, JSON.stringify(m[0].slice(0, 200)));
    n++;
  }
}
