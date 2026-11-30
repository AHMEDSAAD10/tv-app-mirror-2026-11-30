// probe-parity-all.cjs — classify every old-PineTS vs v8 facade diff across the
// whole corpus, so each residual gap can be attributed to engine semantics or
// to a facade defect instead of being read one at a time.
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = __dirname;
const SRC = path.join(ROOT, 'app-local', 'pinets', 'src');
const BARS = Number(process.env.BARS || 3000);

const createFacade = require('./app-local/pinets/pine-engine-facade.js');
const New = createFacade(require('./pine-engine/index.js'));

function bars(n, seed) {
  const out = []; let px = 100, s = seed || 12345;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < n; i++) {
    px += (rnd() - 0.5) * 1.6 + Math.sin(i / 7) * 0.3;
    const o = px, c = px + (rnd() - 0.5) * 1.2;
    const h = Math.max(o, c) + rnd() * 0.8, l = Math.min(o, c) - rnd() * 0.8;
    out.push({ open: o, high: h, low: l, close: c, volume: 1000 + rnd() * 500, openTime: 1700000000000 + i * 60000 });
  }
  return out;
}

function summarise(plots) {
  const s = {};
  for (const k of Object.keys(plots)) {
    const d = (plots[k] && plots[k].data) || [];
    let entries = d.length, finite = 0, last = null;
    for (const e of d) {
      if (!e) continue;
      const v = e.value;
      if (typeof v === 'number' && Number.isFinite(v)) { finite++; last = v; }
    }
    s[k] = { entries, finite, last };
  }
  return s;
}

const close = (x, y) => {
  if (x == null && y == null) return true;
  if (typeof x !== 'number' || typeof y !== 'number') return false;
  const scale = Math.max(1, Math.abs(x), Math.abs(y));
  return Math.abs(x - y) <= 1e-6 * scale;
};

function classify(a, b) {
  const diffs = [];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (k.indexOf('__') === 0) continue;
    const x = a[k], y = b[k];
    if (!x || !y) { diffs.push({ cat: 'channel', key: k, msg: 'channel only in ' + (x ? 'old' : 'new') }); continue; }
    if (x.entries !== y.entries) diffs.push({ cat: 'entries', key: k, msg: 'entries ' + x.entries + ' vs ' + y.entries });
    else if (x.finite !== y.finite) diffs.push({ cat: 'warmup', key: k, msg: 'finite ' + x.finite + ' vs ' + y.finite, delta: y.finite - x.finite });
    else if (!close(x.last, y.last)) diffs.push({ cat: 'value', key: k, msg: 'last ' + x.last + ' vs ' + y.last });
  }
  return diffs;
}

function loadOld() {
  globalThis.self = globalThis;
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'app-local', 'pinets', 'pinets.min.browser.js'), 'utf8'), { filename: 'old.js' });
  return globalThis.PineTSLib;
}

const allScripts = fs.readdirSync(SRC).filter((f) => f.endsWith('.pine')).map((f) => f.slice(0, -5)).sort();

(async () => {
  const O = loadOld();
  const results = [];
  for (const slug of allScripts) {
    const src = fs.readFileSync(path.join(SRC, slug + '.pine'), 'utf8');
    let oldS = null, newS = null, err = null;
    const csOld = bars(BARS, 99), csNew = bars(BARS, 99);
    try { oldS = summarise((await new O.PineTS(csOld, 'LOCAL', '1', csOld.length).run(new O.Indicator(src))).plots); }
    catch (e) { err = 'old: ' + String((e && e.message) || e).slice(0, 90); }
    try { newS = summarise((await new New.PineTS(csNew, 'LOCAL', '1', csNew.length).run(new New.Indicator(src))).plots); }
    catch (e) { err = (err ? err + ' | ' : '') + 'new: ' + String((e && e.message) || e).slice(0, 90); }
    if (err) { results.push({ slug, skipped: true, err }); continue; }
    const diffs = classify(oldS, newS);
    results.push({ slug, match: diffs.length === 0, diffs });
  }

  const match = results.filter((r) => r.match);
  const diff = results.filter((r) => r.diffs && r.diffs.length);
  const skip = results.filter((r) => r.skipped);
  console.log('bars=' + BARS, 'scripts=' + results.length);
  console.log('match:', match.length, 'diff:', diff.length, 'skipped:', skip.length);

  const cats = {};
  for (const r of diff) for (const d of r.diffs) {
    cats[d.cat] = cats[d.cat] || { scripts: new Set(), keys: new Set() };
    cats[d.cat].scripts.add(r.slug); cats[d.cat].keys.add(d.key.replace(/#\d+/g, '#N'));
  }
  console.log('\n--- diff categories (channels affected) ---');
  for (const k of Object.keys(cats)) {
    const c = cats[k];
    console.log(k.padEnd(9), 'scripts:', String(c.scripts.size).padStart(3), 'channels:', c.keys.size);
  }

  console.log('\n--- warmup-only diffs (off-by-N finite counts, same code path) ---');
  for (const r of diff) {
    const onlyWarmup = r.diffs.every((d) => d.cat === 'warmup');
    if (!onlyWarmup) continue;
    console.log('  ' + r.slug.padEnd(34), r.diffs.map((d) => d.key + ' ' + (d.delta > 0 ? '+' : '') + d.delta).join(', '));
  }

  console.log('\n--- channel-name diffs ---');
  for (const r of diff) {
    const ch = r.diffs.filter((d) => d.cat === 'channel');
    if (!ch.length) continue;
    console.log('  ' + r.slug.padEnd(34), JSON.stringify(ch.map((d) => d.msg)));
  }

  console.log('\n--- value diffs (real semantic gaps) ---');
  for (const r of diff) {
    const v = r.diffs.filter((d) => d.cat === 'value' || d.cat === 'entries');
    if (!v.length) continue;
    console.log('  ' + r.slug.padEnd(34), v.map((d) => d.key + ': ' + d.msg).join(' | ').slice(0, 170));
  }

  console.log('\n--- skipped ---');
  for (const r of skip) console.log('  ' + r.slug.padEnd(34), r.err.slice(0, 100));
})().catch((e) => { console.log('FATAL', (e && e.stack) || e); process.exit(2); });
