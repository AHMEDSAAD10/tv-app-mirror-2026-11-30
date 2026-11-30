// Classify the 7 raw failures: test-data/timeframe guards vs real PineTS gaps.
import { PineTS } from 'pinets';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = String.raw`C:\Users\Trading\Documents\Default Project\_captures\tv-app-mirror-dataonly`;
const RAW = join(ROOT, 'pine-build', 'raw');
const BASE = 'http://127.0.0.1:8288/pine-facade.tradingview.com/pine-facade';
const enc = (s) => encodeURIComponent(s);

const libCache = new Map();
async function resolveLibSource(user, name, version) {
  const ck = user + '/' + name + '/' + version;
  if (!libCache.has(ck)) libCache.set(ck, (async () => {
    const r0 = await fetch(BASE + '/get_lib_export_data/' + enc(user) + '/' + enc(name) + '/' + (version || 'last'));
    const info = await r0.json();
    const r1 = await fetch(BASE + '/get/' + enc(info.libInfo.scriptIdPart) + '/' + enc(info.libInfo.version));
    return (await r1.json()).source;
  })());
  return libCache.get(ck);
}
const resolver = async (p, info) => { try { return (await resolveLibSource(info.user, info.name, info.version)) || null; } catch { return null; } };

function mk(n, stepMs) {
  const c = []; let px = 100;
  for (let i = 0; i < n; i++) {
    const o = px, cl = px + Math.sin(i / 11) * 2 + ((i * 7) % 5 - 2);
    c.push({ open: o, high: Math.max(o, cl) + 0.8, low: Math.min(o, cl) - 0.8, close: cl, volume: 1000 + ((i * 37) % 900), openTime: 1704067200000 + i * stepMs });
    px = cl;
  }
  return c;
}

const CASES = [
  { f: 'multi-time-period-charts.pine', tf: '1', bars: 5000, step: 60000 },
  { f: 'performance.pine', tf: '1D', bars: 5000, step: 86400000 },
  { f: 'pivot-points-standard.pine', tf: '1', bars: 5000, step: 60000 },
  { f: 'pring-039-s-special-k.pine', tf: '1D', bars: 5000, step: 86400000 },
  { f: 'seasonality.pine', tf: '1D', bars: 5000, step: 86400000 },
  { f: 'technical-ratings.pine', tf: '1', bars: 5000, step: 60000 },
  { f: 'trading-sessions.pine', tf: '1', bars: 5000, step: 60000 },
];

for (const c of CASES) {
  const src = readFileSync(join(RAW, c.f), 'utf8');
  let out;
  try {
    const pineTS = new PineTS(mk(c.bars, c.step), 'SYNTH', c.tf, c.bars);
    pineTS.setImportResolver(resolver);
    const res = await Promise.race([pineTS.run(src), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 30000))]);
    const plots = Object.keys(res.plots || {}).filter((k) => !k.startsWith('__') && !k.startsWith('bgcolor#'));
    const series = plots.filter((k) => Array.isArray(res.plots[k].data) && res.plots[k].data.some((x) => typeof x.value === 'number'));
    out = `OK series=[${series.slice(0, 6).join(', ')}]`;
  } catch (e) { out = 'FAIL ' + String((e && e.message) || e).slice(0, 160); }
  console.log(`${c.f.padEnd(32)} tf=${c.tf.padEnd(3)} bars=${c.bars} -> ${out}`);
}
