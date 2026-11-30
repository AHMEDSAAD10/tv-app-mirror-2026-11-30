#!/usr/bin/env node
// Throwaway diagnostic: dump module 133342 (LoadChartService) from 29098.
'use strict';
const fs = require('fs');

const t = fs.readFileSync('static.tradingview.com/static/bundles/29098.e14be9b816e96bff2204.js', 'utf8');
const start = t.indexOf('133342(e,t,i)');
if (start === -1) { console.log('module not found'); process.exit(0); }
// crude end: next module boundary like },NNNNNN(e,t,
const rest = t.slice(start + 10);
const end = rest.search(/},\d{4,7}\(e,t/);
const body = end === -1 ? rest : rest.slice(0, end + 1);
fs.writeFileSync('tools/_loadchart-service-dump.txt', body);
console.log('wrote tools/_loadchart-service-dump.txt, length', body.length);
// print loadChart body
const li = body.indexOf('async loadChart');
console.log('--- loadChart ---');
console.log(body.slice(li, li + 2600));
