#!/usr/bin/env node
// Throwaway diagnostic: dump module 482784 (runUserStatusDialogsOnLoad) from
// bundle 29098 — the trigger conditions for the user-status declaration dialog.
'use strict';
const fs = require('fs');

const t = fs.readFileSync('static.tradingview.com/static/bundles/29098.e14be9b816e96bff2204.js', 'utf8');
const start = t.indexOf('482784(e,t,i)');
if (start === -1) { console.log('module 482784 not found'); process.exit(0); }
// module ends at the next module boundary `},NNNNNN(e,` — find crudely
const tail = t.slice(start, start + 4000);
console.log(tail);
