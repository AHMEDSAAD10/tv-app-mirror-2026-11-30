#!/usr/bin/env node
// Throwaway diagnostic: who initializes the library saveload adapter, and what
// URL does the layout LIST use?
'use strict';
const fs = require('fs');

const t = fs.readFileSync('terminal/charting_library/bundles/library.44380942f99004ae1449.js', 'utf8');

// ".charts?" literal (getCharts fetch) and neighbors
let idx = [], i = -1;
while ((i = t.indexOf('.charts?', i + 1)) !== -1 && idx.length < 5) idx.push(i);
console.log('".charts?" hits:', idx.length, idx.slice(0, 3));
for (const at of idx) console.log('    ' + JSON.stringify(t.slice(Math.max(0, at - 220), at + 60)));

// initialize( calls that pass a user/client
const re = /initialize\(([^)]{0,140})\)/g;
let m, n = 0;
while ((m = re.exec(t)) && n < 12) {
  const s = m[1];
  if (/client|user|storage|CHART/i.test(s)) {
    console.log('initialize call:', JSON.stringify(s.slice(0, 130)), 'at', m.index);
    n++;
  }
}

// who requires module 135680 with initialize
let j = -1, hits = [];
while ((j = t.indexOf('135680', j + 1)) !== -1 && hits.length < 8) hits.push(j);
console.log('module 135680 refs:', hits.length);
for (const at of hits) console.log('    ' + JSON.stringify(t.slice(Math.max(0, at - 80), at + 80)));
