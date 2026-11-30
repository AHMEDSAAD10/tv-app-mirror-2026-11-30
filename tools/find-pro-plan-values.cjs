#!/usr/bin/env node
// Throwaway diagnostic: find valid pro_plan tier values compared in bundles.
'use strict';
const fs = require('fs');
const path = require('path');

const dir = 'static.tradingview.com/static/bundles';
const vals = new Set();
const res = [
  /pro_plan\s*===?\s*"([\w-]+)"/g,
  /pro_plan\s*!==\s*"([\w-]+)"/g,
  /"([\w-]+)"\s*===?\s*\w[\w.]*\.?pro_plan/g,
  /(proPlan|isProPlan)\s*[=!<>]==?\s*"([\w-]+)"/g,
  /features\?\.pro_plan[^;]{0,40}"([\w-]+)"/g,
];

for (const f of fs.readdirSync(dir)) {
  if (!f.endsWith('.js')) continue;
  const t = fs.readFileSync(path.join(dir, f), 'utf8');
  for (const re of res) {
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(t))) {
      const v = m[1] || m[2];
      if (v && v.length < 14) vals.add(v);
    }
  }
}
console.log('plan values compared in bundles:', [...vals].join(', '));
