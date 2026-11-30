#!/usr/bin/env node
// Throwaway diagnostic: dump the library saveload adapter (module 135680) so we
// can map every endpoint the Open Layout / templates dialogs need.
'use strict';
const fs = require('fs');

const t = fs.readFileSync('terminal/charting_library/bundles/library.44380942f99004ae1449.js', 'utf8');
const start = t.indexOf('135680(e,t,i)');
const end = t.indexOf(',393707(e,t,i)', start);
console.log('module 135680 span:', start, '..', end, 'len', end - start);
console.log(t.slice(start, Math.min(end, start + 9000)));
