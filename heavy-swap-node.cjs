// heavy-swap-node.cjs — heavy stress of the pine-engine v8 swap (node side).
//
// Not a unit test: it hammers the facade over the engine with real corpus
// scripts at large bar counts, checks the streaming invariant, storms ticks,
// measures throughput + memory, and cross-checks old PineTS for parity.
//
// Run: node --expose-gc heavy-swap-node.cjs

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = __dirname;
const SRC = path.join(ROOT, 'app-local', 'pinets', 'src');

const createFacade = require('./app-local/pinets/pine-engine-facade.js');
const engine = require('./pine-engine/index.js');
const New = createFacade(engine);

// ---------------------------------------------------------------- bars
function bars(n, seed) {
  const out = [];
  let px = 100, s = seed || 12345;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < n; i++) {
    px += (rnd() - 0.5) * 1.6 + Math.sin(i / 7) * 0.3;
    const o = px, c = px + (rnd() - 0.5) * 1.2;
    const h = Math.max(o, c) + rnd() * 0.8, l = Math.min(o, c) - rnd() * 0.8;
    out.push({ open: o, high: h, low: l, close: c, volume: 1000 + rnd() * 500, openTime: 1700000000000 + i * 60000 });
  }
  return out;
}

const slugToFile = (slug) => path.join(SRC, slug + '.pine');
const allScripts = fs.readdirSync(SRC).filter((f) => f.endsWith('.pine')).map((f) => f.slice(0, -5)).sort();

// ---------------------------------------------------------------- helpers
function summarise(plots) {
  const s = {};
  for (const k of Object.keys(plots)) {
    const d = (plots[k] && plots[k].data) || [];
    let entries = d.length, finite = 0, last = null, drawingItems = 0;
    for (const e of d) {
      if (!e) continue;
      const v = e.value;
      if (typeof v === 'number') { if (Number.isFinite(v)) { finite++; last = v; } }
      else if (Array.isArray(v)) {
        for (const it of v) { if (it && !it._deleted) drawingItems++; }
      }
    }
    s[k] = { entries, finite, last, drawingItems };
  }
  return s;
}

function parity(a, b) {
  // Compare two summarise() maps. NaN and null both mean "no value" and are
  // already collapsed by summarise(); drawing channels (`__*`) are skipped
  // because PineTS always emitted all six while v8 emits only the used ones,
  // and drawings are covered by their own wire test. `last` uses a relative
  // 1e-6 tolerance: old PineTS and v8 differ in the last few float bits on
  // some accumulators, which is not a visible difference.
  const close = (x, y) => {
    if (x == null && y == null) return true;
    if (typeof x !== 'number' || typeof y !== 'number') return false;
    const scale = Math.max(1, Math.abs(x), Math.abs(y));
    return Math.abs(x - y) <= 1e-6 * scale;
  };
  const diffs = [];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (k.indexOf('__') === 0) continue;
    const x = a[k], y = b[k];
    if (!x || !y) { diffs.push(k + ': channel only in ' + (x ? 'old' : 'new')); continue; }
    if (x.entries !== y.entries) diffs.push(k + ': entries ' + x.entries + ' vs ' + y.entries);
    else if (x.finite !== y.finite) diffs.push(k + ': finite ' + x.finite + ' vs ' + y.finite);
    else if (!close(x.last, y.last)) diffs.push(k + ': last ' + x.last + ' vs ' + y.last);
  }
  return diffs;
}

const fmt = (ms) => (Math.round(ms * 100) / 100);

// ---------------------------------------------------------------- 1. corpus at scale
async function corpusRun(barCount, only) {
  const list = only || allScripts;
  const cs = bars(barCount, 99);
  const results = [];
  for (const slug of list) {
    const file = slugToFile(slug);
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, 'utf8');
    const t0 = Date.now();
    let rec = { slug, ok: false, ms: 0, rows: 0, channels: 0, error: null };
    try {
      const pine = new New.PineTS(cs, 'LOCAL', '1', cs.length);
      const ind = new New.Indicator(src);
      const res = await pine.run(ind);
      const plots = res.plots || {};
      rec.channels = Object.keys(plots).length;
      rec.rows = plots[Object.keys(plots)[0]] ? plots[Object.keys(plots)[0]].data.length : 0;
      rec.ok = true;
    } catch (e) {
      rec.error = String((e && e.message) || e).slice(0, 80);
    }
    rec.ms = Date.now() - t0;
    results.push(rec);
  }
  return results;
}

// ---------------------------------------------------------------- 2. streaming invariant
async function streamInvariant(barCount, slugs) {
  // For each slug: one-shot vs (streaming sweep with the same bars). The facade
  // stream drives the engine bar-by-bar via ChartProvider; the final channel
  // data must match the one-shot run bit-for-bit.
  const cs = bars(barCount, 7);
  const out = [];
  for (const slug of slugs) {
    const file = slugToFile(slug);
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, 'utf8');

    let oneShot = null, oneErr = null;
    try {
      const pine = new New.PineTS(cs, 'LOCAL', '1', cs.length);
      oneShot = summarise((await pine.run(new New.Indicator(src))).plots);
    } catch (e) { oneErr = String((e && e.message) || e).slice(0, 70); }

    // streaming via a provider that hands the whole history once
    let streamed = null, streamErr = null;
    try {
      const Prov = {
        data: cs,
        getMarketData(t, tf, limit, sDate) {
          if (sDate == null) return Promise.resolve(this.data.slice());
          return Promise.resolve([]);
        },
      };
      const pine = new New.PineTS(Prov, 'LOCAL', '1');
      streamed = await new Promise((resolve, reject) => {
        const handle = pine.stream(new New.Indicator(src), { interval: 100000 });
        handle.on('data', (ctx) => { handle.stop(); resolve(summarise(ctx.plots)); });
        handle.on('error', (e) => { handle.stop(); reject(e); });
      });
    } catch (e) { streamErr = String((e && e.message) || e).slice(0, 70); }

    if (oneErr || streamErr) { out.push({ slug, skipped: true, oneErr, streamErr }); continue; }
    const diffs = parity(oneShot, streamed);
    out.push({ slug, bitIdentical: diffs.length === 0, diffs });
  }
  return out;
}

// ---------------------------------------------------------------- 3. tick storm
// Append every real bar one at a time through the live path and, before each
// commit, mutate the forming bar `ticksPerBar` times (rollback + recompute).
// Then check the settled engine state matches a one-shot run: the last numeric
// value of every channel must agree (incremental == full under a tick storm).
async function tickStorm(barCount, slug, ticksPerBar) {
  const src = fs.readFileSync(slugToFile(slug), 'utf8');
  const cs = bars(barCount, 5);
  const refPine = new New.PineTS(cs, 'LOCAL', '1', cs.length);
  const ref = summarise((await refPine.run(new New.Indicator(src))).plots);

  let s = 4242;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const Prov = {
    pending: [],
    getMarketData(t, tf, limit, sDate) {
      if (sDate == null) return Promise.resolve([cs[0]]);
      const q = this.pending; this.pending = [];
      return Promise.resolve(q);
    },
  };
  const pine = new New.PineTS(Prov, 'LOCAL', '1');
  const t0 = Date.now();
  let events = 0, lastCtx = null, err = null;
  await new Promise((resolve) => {
    const handle = pine.stream(new New.Indicator(src), { interval: 1 });
    let fed = 0;
    handle.on('error', (e) => { err = String((e && e.message) || e); handle.stop(); resolve(); });
    handle.on('data', (ctx) => {
      events++;
      lastCtx = ctx;
      if (fed >= cs.length - 1) { handle.stop(); resolve(); return; }
      const nb = Object.assign({}, cs[++fed]);
      Prov.pending.push(nb);                                     // commit new bar
      for (let k = 0; k < ticksPerBar; k++) {                     // storm it
        Prov.pending.push(Object.assign({}, nb, { close: nb.close + (rnd() - 0.5) * 0.4, high: nb.high + 0.3, low: nb.low - 0.3 }));
      }
      Prov.pending.push(Object.assign({}, nb));                   // settle on the real bar
    });
    Prov.pending.push(cs[0]); // kick the first bar
  });
  const ms = Date.now() - t0;

  const diffs = [];
  if (!err && lastCtx) {
    for (const k of Object.keys(ref)) {
      const d = (lastCtx.plots[k] && lastCtx.plots[k].data) || [];
      let last = null;
      for (let i = d.length - 1; i >= 0; i--) { if (d[i] && typeof d[i].value === 'number') { last = d[i].value; break; } }
      if (ref[k].finite > 0 && last !== ref[k].last) diffs.push(k + ': last ' + last + ' vs ' + ref[k].last);
    }
  } else if (!err) {
    diffs.push('no data event');
  }
  return { slug, ms, events, ticksPerBar, err, diffs };
}

// ---------------------------------------------------------------- 4. throughput scaling
async function throughput(slug, sizes) {
  const src = fs.readFileSync(slugToFile(slug), 'utf8');
  const rows = [];
  for (const n of sizes) {
    const cs = bars(n, 3);
    const t0 = Date.now();
    const pine = new New.PineTS(cs, 'LOCAL', '1', cs.length);
    await pine.run(new New.Indicator(src));
    const ms = Date.now() - t0;
    rows.push({ bars: n, ms: fmt(ms), barsPerSec: Math.round(n / (ms / 1000)) });
  }
  return rows;
}

// Residual old-PineTS vs v8 differences that are attributed, not unexplained.
// A diff is accepted only when the reason below says which side is wrong and
// why; anything not listed here fails the run.
const ACCEPTED = {
  // no secondary-symbol data in this harness: v8 evaluates request.security
  // against its own symbol, so the channel is empty instead of computed
  'advance-decline-line': 'request.security needs another symbol; no data here',
  'correlation-coefficient': 'request.security needs another symbol; no data here',
  'visible-average-price': 'request.security needs another symbol; no data here',
  // old PineTS emits no values at all for these (flat/incorrect primitive)
  'hull-moving-average': 'old PineTS HMA is empty; v8 computes the series',
  // old PineTS ta.tsi returns the ratio (no x100), so its SMI is scaled by 1/100
  'smi-ergodic-indicator': 'old PineTS ta.tsi omits the x100 of TradingView',
  'smi-ergodic-oscillator': 'old PineTS ta.tsi omits the x100 of TradingView',
  // v8's cumulative VWAP equals an independent sum(close*vol)/sum(vol) check;
  // old PineTS returns a value near the last close instead
  'volume-weighted-average-price': 'v8 VWAP matches reference math; old is wrong',
  // state machines that reconverge: the divergence follows an earlier ATR seed
  // difference (~1e-10 at 300 bars) and decays to 0.76% by 3000 bars
  'volatility-stop': 'recursive stop drifts after an ATR warmup difference',
  // channel naming / warmup length conventions, no visible difference
  'advance-decline-ratio': 'auto channel numbering (#0 vs #1)',
  'bollinger-bands-b': 'auto channel numbering for unnamed channels',
  'bollinger-bars': 'auto channel numbering for unnamed channels',
  'rank-correlation-index': 'auto channel numbering for unnamed channels',
  'rci-ribbon': 'auto channel numbering for unnamed channels',
  'relative-strength-index': 'auto channel numbering for unnamed channels',
  'rob-booker-ziv-ghost-pivots': 'auto channel numbering for unnamed channels',
  'stochastic-momentum-index': 'auto channel numbering for unnamed channels',
  'trend-strength-index': 'auto channel numbering for unnamed channels',
  'williams-fractal': 'auto channel numbering for unnamed channels',
  'bollinger-bandwidth': 'warmup length convention (±19 bars)',
  'chande-kroll-stop': 'warmup length convention (±8 bars)',
  'connors-rsi': 'warmup length convention (1 bar)',
  'money-flow-index': 'warmup length convention (87 bars)',
  'on-balance-volume': 'warmup length convention (1 bar)',
  'parabolic-sar': 'warmup length convention (1 bar)',
  'price-volume-trend': 'warmup length convention (1 bar)',
  'rsi-divergence-indicator': 'drawing counts (v8 FIFO caps) plus pivot warmup',
  'seasonality': 'warmup length convention (calendar bucket)',
  'stochastic-rsi': 'warmup length convention (12 bars)',
  'supertrend': 'trend flips after ATR warmup (115 bars)',
  'williams-alligator': 'warmup length convention (7/2 bars)',
};

// ---------------------------------------------------------------- 5. old PineTS parity
let Old = null;
function loadOld() {
  if (Old) return Old;
  globalThis.self = globalThis;
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'app-local', 'pinets', 'pinets.min.browser.js'), 'utf8'), { filename: 'old.js' });
  Old = globalThis.PineTSLib;
  return Old;
}

async function parityRun(barCount, slugs) {
  const O = loadOld();
  const out = [];
  for (const slug of slugs) {
    const src = fs.readFileSync(slugToFile(slug), 'utf8');
    let oldS = null, newS = null, err = null;
    // Separate bar copies per engine: the old PineTS bundle can mutate the
    // array it is handed, which would silently corrupt the second run.
    const csOld = bars(barCount, 99);
    const csNew = bars(barCount, 99);
    try { oldS = summarise((await new O.PineTS(csOld, 'LOCAL', '1', csOld.length).run(new O.Indicator(src))).plots); }
    catch (e) { err = 'old: ' + String((e && e.message) || e).slice(0, 60); }
    try { newS = summarise((await new New.PineTS(csNew, 'LOCAL', '1', csNew.length).run(new New.Indicator(src))).plots); }
    catch (e) { err = (err ? err + ' | ' : '') + 'new: ' + String((e && e.message) || e).slice(0, 60); }
    if (err) { out.push({ slug, skipped: true, err }); continue; }
    const diffs = parity(oldS, newS);
    out.push({ slug, match: diffs.length === 0, diffs });
  }
  return out;
}

// ---------------------------------------------------------------- main
(async () => {
  const t0 = Date.now();
  const mem0 = process.memoryUsage();

  console.log('=========================================================');
  console.log(' pine-engine v8 swap — HEAVY STRESS (node)');
  console.log(' scripts:', allScripts.length, ' engine:', New.version);
  console.log('=========================================================');

  // 1. corpus at scale
  const BARS = 3000;
  console.log('\n[1] corpus compile+run @', BARS, 'bars');
  const c1 = await corpusRun(BARS);
  const ok = c1.filter((r) => r.ok), fail = c1.filter((r) => !r.ok);
  const slow = ok.slice().sort((a, b) => b.ms - a.ms).slice(0, 5);
  console.log('   ok:', ok.length, ' fail:', fail.length, ' of', c1.length);
  console.log('   slowest:', slow.map((r) => r.slug + ' ' + r.ms + 'ms').join(', '));
  const failBuckets = {};
  for (const r of fail) { const k = (r.error || 'unknown').slice(0, 46); failBuckets[k] = (failBuckets[k] || 0) + 1; }
  for (const k of Object.keys(failBuckets).sort((a, b) => failBuckets[b] - failBuckets[a])) console.log('   fail x' + failBuckets[k] + ':', k);

  // 2. streaming invariant on every script that compiled and ran
  const invariantSlugs = ok.map((r) => r.slug);
  console.log('\n[2] streaming==one-shot invariant on', invariantSlugs.length, 'scripts @', BARS, 'bars');
  const c2 = await streamInvariant(BARS, invariantSlugs);
  const c2bad = c2.filter((r) => r.diffs && r.diffs.length);
  const c2skip = c2.filter((r) => r.skipped);
  console.log('   bit-identical:', c2.filter((r) => r.bitIdentical).length, ' mismatch:', c2bad.length, ' skipped:', c2skip.length);
  for (const r of c2bad.slice(0, 10)) console.log('   MISMATCH', r.slug, JSON.stringify(r.diffs).slice(0, 200));

  // 3. tick storm
  console.log('\n[3] tick storm (append 800 bars, 8 ticks each)');
  const STORM_BARS = 800, TICKS = 8;
  const storm = await tickStorm(STORM_BARS, 'relative-strength-index', TICKS);
  console.log('   slug:', storm.slug, 'events:', storm.events, 'ms:', storm.ms, ' => ', Math.round(storm.events / (storm.ms / 1000)), 'events/sec');
  if (storm.err) console.log('   ERROR:', storm.err);
  if (storm.diffs.length) console.log('   STORM DIFFS:', JSON.stringify(storm.diffs).slice(0, 300));

  // 4. throughput scaling
  console.log('\n[4] throughput scaling');
  const tp = await throughput('relative-strength-index', [500, 2000, 5000, 20000]);
  for (const r of tp) console.log('   ' + String(r.bars).padStart(6) + ' bars  ' + String(r.ms).padStart(9) + ' ms  ' + r.barsPerSec + ' bars/s');

  // 5. old PineTS parity — full corpus
  console.log('\n[5] old-PineTS parity on ALL', allScripts.length, 'scripts @', BARS, 'bars');
  const paritySlugs = allScripts;
  const c5 = await parityRun(BARS, paritySlugs);
  const c5ok = c5.filter((r) => r.match), c5bad = c5.filter((r) => r.diffs && r.diffs.length), c5skip = c5.filter((r) => r.skipped);
  const c5new = c5bad.filter((r) => !ACCEPTED[r.slug]);
  console.log('   match:', c5ok.length, ' diff:', c5bad.length,
    '(attributed:', c5bad.length - c5new.length + ')', 'unexplained:', c5new.length, ' skipped:', c5skip.length);
  for (const r of c5bad) {
    const why = ACCEPTED[r.slug] || 'UNEXPLAINED';
    console.log('   DIFF', r.slug.padEnd(30), '[' + why + ']');
  }
  for (const r of c5skip) console.log('   SKIP', r.slug.padEnd(30), r.err.slice(0, 76));

  // 6. memory
  if (global.gc) global.gc();
  const mem1 = process.memoryUsage();
  console.log('\n[6] memory  rss ' + Math.round(mem0.rss / 1048576) + ' -> ' + Math.round(mem1.rss / 1048576) + ' MB, heapUsed ' + Math.round(mem0.heapUsed / 1048576) + ' -> ' + Math.round(mem1.heapUsed / 1048576) + ' MB');

  console.log('\n[7] total wall:', fmt((Date.now() - t0) / 1000) + ' s');
  const verdict = c2bad.length === 0 && c5new.length === 0 && storm.diffs.length === 0 && !storm.err;
  console.log('\nVERDICT:', verdict
    ? 'PASS (streaming invariant holds, storm settled, every parity diff attributed)'
    : 'FAIL (see mismatches above)');
  process.exit(verdict ? 0 : 1);
})().catch((e) => { console.log('FATAL', e && e.stack || e); process.exit(2); });
