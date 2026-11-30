#!/usr/bin/env node
// Throwaway diagnostic: dump the fallback branch of loadLayout (w) in 59942 —
// what happens client-side when /chart/<uid>/json/ has no content.
'use strict';
const fs = require('fs');
const t = fs.readFileSync('static.tradingview.com/static/bundles/59942.8d4eb992522715b94068.js', 'utf8');
const i = t.indexOf('async function w(e)');
console.log(t.slice(i, i + 1800));
