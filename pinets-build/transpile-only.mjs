// Transpile a Pine source file and print the generated JS (debug bundle, no verify).
// Run: node --enable-source-maps transpile-only.mjs <file.pine> [grepToken]
// The source-built debug bundle (build-debug.mjs) runs PineTS from
// pinets-src/src and carries an inline sourcemap, so traces and errors point at
// the TypeScript we edit. The old ./debug/pinets.min.es.js was a copy of the
// published minified bundle with the verifier gate removed.
const ENTRY = process.env.PINETS_ENTRY || './pinets-local/debug/pinets.es.js';
const { PineTS } = await import(ENTRY);
import { readFileSync } from 'node:fs';

const candles = [];
let px = 100;
for (let i = 0; i < 40; i++) {
  const o = px;
  const c = px + Math.sin(i / 11);
  candles.push({ open: o, high: Math.max(o, c) + 1, low: Math.min(o, c) - 1, close: c, volume: 1000, openTime: 1704067200000 + i * 3600000 });
  px = c;
}

let captured = null;
globalThis.__PINETS_DUMP__ = (code) => { if (captured === null) captured = code; };

const file = process.argv[2];
const token = process.argv[3] || null;
const src = readFileSync(file, 'utf8');
const ind = new PineTS(candles, 'LOCAL', '60', candles.length);
try { await ind.run(src); } catch (e) { console.log('// run error:', String(e.message).slice(0, 200)); }
if (captured === null) { console.log('// NO CODE'); process.exit(1); }
const lines = captured.split('\n');
if (!token) { lines.forEach((l, i) => console.log(String(i + 1).padStart(4) + ': ' + l)); }
else {
  lines.forEach((l, i) => { if (l.includes(token)) console.log(String(i + 1).padStart(4) + ': ' + l.trim()); });
}