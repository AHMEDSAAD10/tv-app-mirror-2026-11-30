#!/usr/bin/env node
// Throwaway diagnostic: dump module 908862 (backend) from 29098 — the
// loadLayout implementation the LoadChartService actually calls.
'use strict';
const fs = require('fs');

const t = fs.readFileSync('static.tradingview.com/static/bundles/29098.e14be9b816e96bff2204.js', 'utf8');
const start = t.indexOf('908862(e,t,');
if (start === -1) { console.log('module 908862 not found in 29098'); process.exit(0); }
const rest = t.slice(start, start + 30000);
// print around loadLayout definition
let i = rest.indexOf('loadLayout');
while (i !== -1) {
  console.log('--- loadLayout ref @' + i + ' ---');
  console.log(rest.slice(Math.max(0, i - 200), i + 700));
  i = rest.indexOf('loadLayout', i + 1);
}
// and the /chart/ json fetch
let j = rest.indexOf('/json/');
console.log('\n--- /json/ context ---');
console.log(rest.slice(Math.max(0, j - 600), j + 400));
