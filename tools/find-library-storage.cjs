#!/usr/bin/env node
// Throwaway diagnostic: how does the charting library talk to charts-storage?
'use strict';
const fs = require('fs');

const t = fs.readFileSync('terminal/charting_library/bundles/library.44380942f99004ae1449.js', 'utf8');
console.log('library length:', t.length);

const needles = [
  'charts-storage',
  '/get/',
  'layoutList',
  'sourceList',
  'getAllSources',
  'listSources',
  'loadChartService',
  'saveChartService',
  'ChartStorage',
];

for (const n of needles) {
  let idx = [], i = -1;
  while ((i = t.indexOf(n, i + 1)) !== -1 && idx.length < 6) idx.push(i);
  console.log(`${JSON.stringify(n)} -> ${idx.length} hit(s)${idx.length ? ' at ' + idx.slice(0, 3).join(',') : ''}`);
  if (idx.length && (n === 'charts-storage' || n === 'loadChartService' || n === 'getAllSources')) {
    for (const at of idx.slice(0, 3)) {
      console.log('    ' + JSON.stringify(t.slice(Math.max(0, at - 150), at + 150)));
    }
  }
}
