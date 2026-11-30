#!/usr/bin/env node
// Throwaway diagnostic: what does a page embed for the watchlist?
// Usage: node tools/peek-watchlist.mjs [path-to-html]  (default: captured page)
'use strict';
import fs from 'node:fs';

const file = process.argv[2] || 'www.tradingview.com/chart/j3mUKCaZ/index.html';
const html = fs.readFileSync(file, 'utf8');
const marker = 'var user = ';
const i = html.indexOf(marker);
if (i < 0) { console.log('no var user'); process.exit(0); }
let from = i + marker.length, depth = 0, inStr = false, esc = false, end = -1;
for (let j = from; j < html.length; j++) {
  const c = html[j];
  if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
  if (c === '"') { inStr = true; continue; }
  if (c === '{') depth++;
  else if (c === '}') { depth--; if (depth === 0) { end = j; break; } }
}
const user = JSON.parse(html.slice(from, end + 1));
const raw = user.settings && user.settings['symbollist.recents'];
console.log('recents present:', raw != null, 'len:', raw ? raw.length : 0);
if (raw) {
  const arr = JSON.parse(raw);
  console.log('entries:', arr.length);
  for (const it of arr) {
    console.log('  id=' + it.id + ' type=' + (it.type || 'custom') + ' name=' + it.name + ' symbols=' + ((it.symbols || []).length) + ' active=' + it.active);
  }
  const first = arr.find((x) => Array.isArray(x.symbols) && x.symbols.length);
  if (first) console.log('sample symbols of "' + first.name + '":', JSON.stringify(first.symbols.slice(0, 5)));
}
