#!/usr/bin/env node
// Throwaway diagnostic: dump the pro_premium_expert tier from the baked
// plan-limits table (declaration bundle).
'use strict';
const fs = require('fs');

const t = fs.readFileSync('static.tradingview.com/static/bundles/declaration.8d08ed6d840cf8e858d5.js', 'utf8');
const i = t.indexOf('"pro_premium_expert"');
console.log(i === -1 ? 'not found' : t.slice(i - 40, i + 1100));
