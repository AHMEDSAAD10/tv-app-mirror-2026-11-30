// Runtime parity check: published bundle vs rebuilt bundle.
//
// Same scripts, same candles, same library resolver. Reports per-script wall
// time for `run()` (transpile + execute) on each bundle, after a discarded warm
// pass, using the minimum of N measured passes so a GC pause cannot win.
//
//   node bench-bundles.mjs [--scripts=N] [--passes=N]
//
// Exit 0 when the rebuild is not slower than the published bundle by more than
// SLOW_TOLERANCE_PCT on the total. A payload change that speeds the engine up is
// fine; a regression is not.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = String.raw`C:\Users\Trading\Documents\Default Project\_captures\tv-app-mirror-dataonly`;
const BASE = 'http://127.0.0.1:8288/pine-facade.tradingview.com/pine-facade';
const RAW = join(ROOT, 'pine-build', 'raw');
const enc = (s) => encodeURIComponent(s);
const SLOW_TOLERANCE_PCT = 5;

const argOf = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split('=')[1]) : dflt;
};
const SCRIPT_LIMIT = argOf('scripts', 24);
const PASSES = argOf('passes', 3);

const libCache = new Map();
async function resolveLibSource(user, name, version) {
  const ck = `${user}/${name}/${version}`;
  if (libCache.has(ck)) return libCache.get(ck);
  const p = (async () => {
    const r1 = await fetch(`${BASE}/get_lib_export_data/${enc(user)}/${enc(name)}/${enc(version || 'last')}`);
    if (!r1.ok) return null;
    const info = await r1.json();
    const r2 = await fetch(`${BASE}/get/${enc(info.libInfo.scriptIdPart)}/${enc(info.libInfo.version)}`);
    if (!r2.ok) return null;
    return (await r2.json()).source || null;
  })().catch(() => null);
  libCache.set(ck, p);
  return p;
}

const candles = [];
let px = 100;
for (let i = 0; i < 300; i++) {
  const o = px;
  const c = px + Math.sin(i / 11) * 2 + ((i * 7) % 5 - 2);
  candles.push({ open: o, high: Math.max(o, c) + 0.8, low: Math.min(o, c) - 0.8, close: c, volume: 1000 + ((i * 37) % 900), openTime: 1704067200000 + i * 86400000 });
  px = c;
}

// Deterministic sample: every Nth file, so the mix is stable between builds.
const files = readdirSync(RAW).filter((f) => f.endsWith('.pine')).sort();
const step = Math.max(1, Math.floor(files.length / SCRIPT_LIMIT));
const sample = files.filter((_, i) => i % step === 0).slice(0, SCRIPT_LIMIT);
const sources = sample.map((f) => ({ file: f, src: readFileSync(join(RAW, f), 'utf8') }));

async function timeBundle(entry) {
  const mod = await import(entry);
  const { PineTS } = mod;
  const runOnce = async ({ src }) => {
    const ind = new PineTS(candles, 'SYNTH', '60', candles.length);
    if (typeof ind.setImportResolver === 'function') {
      ind.setImportResolver(async (path, info) => resolveLibSource(info.user, info.name, info.version));
    }
    const t0 = performance.now();
    try {
      await ind.run(src);
    } catch {
      /* failures cost the same time either way; timing still counts */
    }
    return performance.now() - t0;
  };

  // Warm pass: JIT + module init, discarded.
  for (const s of sources) await runOnce(s);

  const best = new Map(sources.map((s) => [s.file, Infinity]));
  for (let p = 0; p < PASSES; p++) {
    for (const s of sources) {
      const ms = await runOnce(s);
      if (ms < best.get(s.file)) best.set(s.file, ms);
    }
  }
  return best;
}

const published = await timeBundle('pinets');
const rebuilt = await timeBundle(pathToFileURL(join(ROOT, 'pinets-build', 'pinets-local', 'pinets.min.es.js')).href);

const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0);
const totalPub = sum(published);
const totalReb = sum(rebuilt);
const deltaPct = ((totalReb - totalPub) / totalPub) * 100;

console.log(`scripts ${sources.length}  passes ${PASSES}  (min per script)`);
console.log(`published total ${totalPub.toFixed(0)} ms`);
console.log(`rebuilt   total ${totalReb.toFixed(0)} ms  (${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%)`);

const rows = sources
  .map((s) => ({ file: s.file, pub: published.get(s.file), reb: rebuilt.get(s.file), d: rebuilt.get(s.file) - published.get(s.file) }))
  .sort((a, b) => Math.abs(b.d) - Math.abs(a.d))
  .slice(0, 6);
console.log('\nlargest per-script differences:');
for (const r of rows) {
  console.log(`  ${r.file.padEnd(42)} pub ${r.pub.toFixed(0).padStart(6)} ms  reb ${r.reb.toFixed(0).padStart(6)} ms  ${r.d >= 0 ? '+' : ''}${r.d.toFixed(0)}`);
}

const ok = deltaPct <= SLOW_TOLERANCE_PCT;
console.log(ok ? `\nBENCH PASS (within ${SLOW_TOLERANCE_PCT}%)` : `\nBENCH FAIL: rebuild is ${deltaPct.toFixed(1)}% slower`);
process.exit(ok ? 0 : 1);