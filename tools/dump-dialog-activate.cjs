#!/usr/bin/env node
// Throwaway diagnostic: in bundle 2131 (Layouts dialog list), find what
// onItemClick activates (openChart / loadChart / location change) and any
// Enter interception in the search input.
'use strict';
const fs = require('fs');

const t = fs.readFileSync('static.tradingview.com/static/bundles/2131.9ff0ee4b9a869b71a89b.js', 'utf8');
const probes = ['onItemClick', 'openChart', 'loadChart', 'chartStorage', 'location.href', 'location.assign', 'history.pushState', 'requestedChartLoad', 'onSelect'];
for (const p of probes) {
  let i = -1;
  let n = 0;
  while ((i = t.indexOf(p, i + 1)) !== -1 && n < 3) {
    console.log('\n=== ' + p + ' @' + i + ' ===');
    console.log(t.slice(Math.max(0, i - 350), i + 500).replace(/\n/g, ' '));
    n++;
  }
  if (n === 0) console.log('\n=== ' + p + ' : not found ===');
}
