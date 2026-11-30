#!/usr/bin/env node
// Throwaway diagnostic: what do the watchlist "Open list" dialog bundles use
// as their data source (endpoints / repo module / auth gates)?
'use strict';
const fs = require('fs');

const files = [
  'static.tradingview.com/static/bundles/show-watchlists-dialog.f314341d3b6cd855bd13.js',
  'static.tradingview.com/static/bundles/watchlist-dialog.decca776e13dab8147fe.js',
  'static.tradingview.com/static/bundles/watchlists-coupling.7b6f114db462f43d38dc.js',
];

const needles = [
  'symbols_list',
  '/all/',
  '/custom/',
  '/colored/',
  'is_authenticated',
  '767301',
  'authenticated',
];

for (const f of files) {
  if (!fs.existsSync(f)) { console.log('MISSING:', f); continue; }
  const t = fs.readFileSync(f, 'utf8');
  console.log('=== ' + f.split('/').pop() + ' (' + t.length + ' bytes) ===');
  for (const n of needles) {
    let idx = [], i = -1;
    while ((i = t.indexOf(n, i + 1)) !== -1 && idx.length < 4) idx.push(i);
    if (!idx.length) continue;
    console.log('  ' + JSON.stringify(n) + ' x' + idx.length);
    for (const at of idx.slice(0, 2)) {
      console.log('    ' + JSON.stringify(t.slice(Math.max(0, at - 130), at + 130)));
    }
  }
}
