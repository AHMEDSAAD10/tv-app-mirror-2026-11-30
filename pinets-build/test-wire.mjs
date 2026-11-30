// Exercise the worker's drawing->wire converter without a browser: load the
// worker source, stub importScripts/self, and call buildWire() on real PineTS
// output for a few drawing scripts.
import fs from 'node:fs';
import vm from 'node:vm';
import { PineTS, Indicator } from 'pinets';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = String.raw`C:\Users\Trading\Documents\Default Project\_captures\tv-app-mirror-dataonly`;
const workerSrc = readFileSync(join(ROOT, 'app-local', 'pinets', 'pinets.worker.js'), 'utf8');

const sandbox = { self: { postMessage() {}, PineTSLib: { PineTS: class {}, Indicator: class {} } }, importScripts() {} };
vm.createContext(sandbox);
vm.runInContext(workerSrc, sandbox);
const buildWire = sandbox.buildWire;
if (typeof buildWire !== 'function') throw new Error('buildWire not found');

const candles = [];
let px = 100;
for (let i = 0; i < 300; i++) {
  const o = px, c = px + Math.sin(i / 11) * 2 + ((i * 7) % 5 - 2);
  candles.push({ open: o, high: Math.max(o, c) + 0.8, low: Math.min(o, c) - 0.8, close: c, volume: 1000 + ((i * 37) % 900), openTime: 1704067200000 + i * 86400000 });
  px = c;
}

const BASE = 'http://127.0.0.1:8288/pine-facade.tradingview.com/pine-facade';
const libCache = new Map();
async function libSrc(user, name, version) {
  const ck = user + '/' + name + '/' + (version || 'last');
  if (!libCache.has(ck)) libCache.set(ck, (async () => {
    const r0 = await fetch(BASE + '/get_lib_export_data/' + encodeURIComponent(user) + '/' + encodeURIComponent(name) + '/' + (version || 'last'));
    if (!r0.ok) return null;
    const info = await r0.json();
    const r1 = await fetch(BASE + '/get/' + encodeURIComponent(info.libInfo.scriptIdPart) + '/' + encodeURIComponent(info.libInfo.version));
    if (!r1.ok) return null;
    return (await r1.json()).source || null;
  })());
  return libCache.get(ck);
}

for (const slug of process.argv.slice(2)) {
  const src = readFileSync(join(ROOT, 'pine-build', 'raw', slug + '.pine'), 'utf8');
  const pine = new PineTS(candles, 'SYNTH', '1D', candles.length);
  pine.setImportResolver((p, info) => libSrc(info.user, info.name, info.version).catch(() => null));
  const ind = new Indicator(src);
  try { await ind.resolveImports((p, info) => libSrc(info.user, info.name, info.version).catch(() => null)); } catch (e) {}
  const res = await pine.run(ind);
  const plots = res.plots || {};
  const wire = buildWire(plots, candles);
  console.log('\n==== ' + slug);
  if (!wire) { console.log('  (no wire)'); continue; }
  for (const k of Object.keys(wire.create)) {
    for (const grp of wire.create[k]) console.log('  ' + k + ' styleId=' + grp.styleId + ' n=' + grp.data.length);
  }
  const first = {};
  for (const k of Object.keys(wire.create)) first[k] = wire.create[k][0].data[0];
  console.log('  sample=', JSON.stringify(first).slice(0, 900));
}
