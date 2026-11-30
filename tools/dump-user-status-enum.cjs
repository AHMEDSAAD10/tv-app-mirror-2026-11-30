#!/usr/bin/env node
// Throwaway diagnostic: dump module 409820 (UserStatus enum values).
'use strict';
const fs = require('fs');
const path = require('path');

const dir = 'static.tradingview.com/static/bundles';
for (const f of fs.readdirSync(dir)) {
  if (!f.endsWith('.js')) continue;
  const t = fs.readFileSync(path.join(dir, f), 'utf8');
  const m = /(?:^|[,{}])409820\(e,t,n\)/.exec(t);
  if (m) {
    console.log('=== ' + f + ' ===');
    console.log(t.slice(m.index, m.index + 700));
    return;
  }
}
console.log('module 409820 not found');
