import { PineTS } from 'pinets';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = String.raw`C:\Users\Trading\Documents\Default Project\_captures\tv-app-mirror-dataonly\pine-build\scripts`;

// 300 synthetic candles (matches the app's typical loaded range).
const candles = [];
let px = 100;
for (let i = 0; i < 300; i++) {
  const o = px;
  const c = px + Math.sin(i / 11) * 2 + ((i * 7) % 5 - 2);
  const h = Math.max(o, c) + 0.8;
  const l = Math.min(o, c) - 0.8;
  candles.push({ open: o, high: h, low: l, close: c, volume: 1000 + ((i * 37) % 900), openTime: 1704067200000 + i * 86400000 });
  px = c;
}

const CH = ['__labels__', '__lines__', '__boxes__', '__linefills__', '__polylines__', '__tables__'];

function summarize(res) {
  const plots = Object.keys(res.plots || {});
  let series = 0, seriesPts = 0, drawings = 0, bg = 0;
  for (const k of plots) {
    if (CH.includes(k)) continue;
    const p = res.plots[k];
    const d = Array.isArray(p && p.data) ? p.data : [];
    const nums = d.filter(x => x && typeof x.value === 'number' && isFinite(x.value)).length;
    if (/^bgcolor#/.test(k)) { bg++; continue; }
    series++; seriesPts += nums;
  }
  for (const k of CH) {
    const p = res.plots[k];
    const d = Array.isArray(p && p.data) ? p.data : [];
    for (const e of d) if (e && Array.isArray(e.value)) drawings += e.value.length;
  }
  return { series, seriesPts, drawings, bg, titles: plots.filter(k => !CH.includes(k)).slice(0, 6) };
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ' + ms + 'ms')), ms))]);
}

const files = readdirSync(DIR).filter(f => f.endsWith('.pine')).sort();
const rows = [];
for (const f of files) {
  const src = readFileSync(join(DIR, f), 'utf8');
  let row = { file: f };
  const t0 = Date.now();
  try {
    const pineTS = new PineTS(candles, 'SYNTH', '1D', candles.length);
    const res = await withTimeout(pineTS.run(src), 20000);
    Object.assign(row, summarize(res), { ok: true, ms: Date.now() - t0 });
  } catch (e) {
    row.ok = false;
    row.err = String((e && e.message) || e).slice(0, 160);
    row.ms = Date.now() - t0;
  }
  rows.push(row);
  const tag = row.ok ? 'ok  ' : 'FAIL';
  const info = row.ok ? `series=${row.series} pts=${row.seriesPts} draw=${row.drawings}` : row.err;
  console.log(`${tag} ${f.padEnd(38)} ${info}`);
}

const ok = rows.filter(r => r.ok).length;
const fail = rows.length - ok;
const withSeries = rows.filter(r => r.ok && r.series > 0).length;
const silent = rows.filter(r => r.ok && r.series === 0).length;
console.log(`\n=== TOTAL ${rows.length}  ok=${ok}  fail=${fail}  (ok with >=1 series=${withSeries}, ok but no series=${silent}) ===`);
console.log('\n--- FAILURES ---');
for (const r of rows.filter(r => !r.ok)) console.log(`  ${r.file}: ${r.err}`);
writeFileSync(join(DIR, '..', 'pinets-bulk-result.json'), JSON.stringify({ total: rows.length, ok, fail, withSeries, silent, rows }, null, 2));
console.log('\nwrote pinets-bulk-result.json');
