// Dump the RAW Pine→JS output (before AST transforms) for one slug.
// Use when the failure is an acorn parse error in the emitter's own output.
// Run: node dump-raw.mjs <slug> [outfile]
const ROOT = String.raw`C:\Users\Trading\Documents\Default Project\_captures\tv-app-mirror-dataonly`;
const BASE = 'http://127.0.0.1:8288/pine-facade.tradingview.com/pine-facade';
const ENTRY = process.env.PINETS_ENTRY || './pinets-local/debug/pinets.es.js';

const { PineTS } = await import(ENTRY);
const { readFileSync, writeFileSync } = await import('node:fs');
const { join } = await import('node:path');

const candles = [];
let px = 100;
for (let i = 0; i < 300; i++) {
  const o = px;
  const c = px + Math.sin(i / 11) * 2 + ((i * 7) % 5 - 2);
  candles.push({ open: o, high: Math.max(o, c) + 0.8, low: Math.min(o, c) - 0.8, close: c, volume: 1000, openTime: 1704067200000 + i * 86400000 });
  px = c;
}

const enc = (s) => encodeURIComponent(s);
const libCache = new Map();
async function resolveLib(user, name, version) {
  const ck = `${user}/${name}/${version}`;
  if (libCache.has(ck)) return libCache.get(ck);
  const p = (async () => {
    const r1 = await fetch(`${BASE}/get_lib_export_data/${enc(user)}/${enc(name)}/${enc(version || 'last')}`);
    if (!r1.ok) throw new Error('lib export ' + r1.status);
    const info = await r1.json();
    const r2 = await fetch(`${BASE}/get/${enc(info.libInfo.scriptIdPart)}/${enc(info.libInfo.version)}`);
    if (!r2.ok) throw new Error('lib get ' + r2.status);
    return (await r2.json()).source;
  })();
  libCache.set(ck, p);
  return p;
}

let raw = null;
globalThis.__PINETS_DUMP_RAW__ = (code) => { if (raw === null) raw = code; };

const slug = process.argv[2];
const out = process.argv[3] || join(ROOT, 'pinets-build', 'debug', slug + '.raw.js');
const src = readFileSync(join(ROOT, 'pine-build', 'scripts', slug + '.pine'), 'utf8');
const ind = new PineTS(candles, 'LOCAL', '60', candles.length);
if (typeof ind.setImportResolver === 'function') ind.setImportResolver(resolveLib);
try { await ind.run(src); } catch (e) { console.log('run error:', String(e && e.message || e).slice(0, 200)); }
if (raw === null) { console.log('NO RAW CAPTURED'); process.exit(1); }
writeFileSync(out, raw);
console.log('wrote', out, raw.length, 'chars');