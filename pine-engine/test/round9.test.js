// Round-9 contract: the data-feed round.
//
//   R1  request.security at a timeframe LOWER than the chart: the intrabar
//       reveal (an intrabar is visible once its close time is at or before
//       the chart bar's close), the expression evaluated once per newly
//       revealed intrabar, gaps/lookahead rules, and na without a feed.
//   R2  request.security_lower_tf: one array of the expression's values per
//       chart bar, oldest first, a fresh array per call.
//   R3  open_interest: a host-fed chart-bar series, na without a feed.
//   R4  the fundamentals call forms and their field tokens.
//   R5  request.economic.
//
// One deterministic dataset (the work order's), so every expected number is
// arithmetic: 40 hourly chart bars, time[i] = 1700006400 + 3600*i,
// close[i] = 100 + i; 60 one-minute intrabars per hour, time[k] =
// 1700006400 + 60*k, close[k] = 100 + 0.01*k; request
// request.security(syminfo.tickerid, "1", close) gives bar i =
// 100 + 0.01*(i*60+59) — bar 0 = 100.59, bar 39 = 123.99.
//
// Every numbered test below is a test of the work order's section 8, and the
// streaming tests feed one bar at a time with at least three ticks on the
// final forming bar, then compare to a one-shot run bit-for-bit.

import { test } from 'node:test';
import assert from 'node:assert';
import { compile, CompileError, ScriptRunner } from '../index.js';

const T0 = 1700006400;
const N = 40;
const chart = [];
for (let i = 0; i < N; i++) chart.push({ time: T0 + 3600 * i, open: 100 + i, high: 101 + i, low: 99 + i, close: 100 + i, volume: 1000 });
const intrabars = [];
for (let k = 0; k < N * 60; k++) intrabars.push({ time: T0 + 60 * k, open: 100 + 0.01 * k, high: 100 + 0.01 * k + 0.005, low: 100 + 0.01 * k - 0.005, close: 100 + 0.01 * k, volume: 10 });
// intrabars only in even hours — drives the gaps checks
const sparse = [];
for (let i = 0; i < N; i += 2) for (let m = 0; m < 60; m++) sparse.push(intrabars[i * 60 + m]);
const CFG = { tickerid: 'TEST:SYM', resolution: '60' };
const feed = (bars) => (sym, tf) => (sym === 'TEST:SYM' && tf === '1' ? bars : null);

const exp = (i) => 100 + 0.01 * (i * 60 + 59); // the worked example's expected value
const valAt = (r, i, p = 0) => { const b = r.plotValues(p); return b ? b.get(i) : NaN; };
const vals = (r, p = 0) => { const b = r.plotValues(p); return b ? Array.from(b.toArray()) : []; };
const closeTo = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

function run(src, opts = {}) {
  const r = new ScriptRunner(compile(src), {
    bars: (opts.bars || chart).slice(),
    config: { ...CFG, ...(opts.config || {}) },
  });
  return r;
}
// stream the chart one bar at a time, tick the forming bar (at least three
// ticks), end on the original bar: the data is what it was
function streamed(src, config, ticks = [0.5, -0.3, 0.2]) {
  const st = new ScriptRunner(compile(src), { bars: [chart[0]], config: { ...CFG, ...config } });
  for (let i = 1; i < N; i++) st.onBar(chart[i]);
  const bar = chart[N - 1];
  for (const d of ticks) st.onTick({ ...bar, close: bar.close + d });
  st.onTick({ ...bar });
  return st;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ================================================================ R1
const R1 = '//@version=6\nindicator("t")\nplot(request.security(syminfo.tickerid, "1", close))';

test('R1.1: an intrabar request with no provider is na on every bar, no error', () => {
  const r = run(R1);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every((v) => Number.isNaN(v)));
  // a provider that returns null is the same missing data
  const q = run(R1, { config: { symbolBars: () => null } });
  assert.ok(!q.error(), q.error() && q.error().message);
  assert.ok(vals(q).every((v) => Number.isNaN(v)));
});

test('R1.2: an intrabar request with a provider gives the worked example values', () => {
  const r = run(R1, { config: { symbolBars: feed(intrabars) } });
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(closeTo(valAt(r, 0), 100.59), 'bar 0 = ' + valAt(r, 0));
  assert.ok(closeTo(valAt(r, 39), 123.99), 'bar 39 = ' + valAt(r, 39));
  for (let i = 0; i < N; i++) assert.ok(closeTo(valAt(r, i), exp(i)), 'bar ' + i + ' = ' + valAt(r, i));
});

test('R1.3: the reveal rule — an intrabar closing after mainClose never affects the bar', () => {
  const wild = intrabars.concat([{ time: T0 + 60 * (N * 60), open: 999, high: 999, low: 999, close: 999, volume: 1 }]);
  const r = run(R1, { config: { symbolBars: feed(wild) } });
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(closeTo(valAt(r, N - 1), 123.99), 'bar 39 = ' + valAt(r, N - 1));
  // the wild bar closes after the last chart bar's close, at a time no
  // intrabar occupies
  const wild2 = intrabars.concat([{ time: T0 + 60 * (N * 60 - 1) + 30, open: 999, high: 999, low: 999, close: 999, volume: 1 }]);
  const q = run(R1, { config: { symbolBars: feed(wild2) } });
  assert.ok(!q.error(), q.error() && q.error().message);
  assert.ok(closeTo(valAt(q, N - 1), 123.99), 'bar 39 = ' + valAt(q, N - 1));
});

test('R1.4: lookahead_on is bit-identical to lookahead_off on an intrabar request', () => {
  const src = '//@version=6\nindicator("t")\nplot(request.security(syminfo.tickerid, "1", close, barmerge.gaps_off, barmerge.lookahead_on))';
  const a = run(src, { config: { symbolBars: feed(intrabars) } });
  const b = run(R1, { config: { symbolBars: feed(intrabars) } });
  assert.ok(!a.error(), a.error() && a.error().message);
  assert.deepStrictEqual(vals(a).map((v) => String(v)), vals(b).map((v) => String(v)));
});

test('R1.5: gaps_on is na on a chart bar that revealed no intrabar; gaps_off repeats', () => {
  const src = (gaps) => `//@version=6\nindicator("t")\nplot(request.security(syminfo.tickerid, "1", close, ${gaps}))`;
  const off = run(src('barmerge.gaps_off'), { config: { symbolBars: feed(sparse) } });
  const on = run(src('barmerge.gaps_on'), { config: { symbolBars: feed(sparse) } });
  assert.ok(!off.error() && !on.error(), (off.error() || on.error() || {}).message);
  // sparse has intrabars only in even hours: bar 1 revealed none
  assert.ok(closeTo(valAt(off, 1), exp(0)), 'gaps_off bar 1 = ' + valAt(off, 1));
  assert.ok(Number.isNaN(valAt(on, 1)), 'gaps_on bar 1 = ' + valAt(on, 1));
  assert.ok(closeTo(valAt(on, 2), exp(2)), 'gaps_on bar 2 = ' + valAt(on, 2));
  assert.ok(vals(on).filter((v, i) => i % 2 === 1).every((v) => Number.isNaN(v)));
});

test('R1.6: a tuple expression over intrabars', () => {
  const src = '//@version=6\nindicator("t")\n[c, o] = request.security(syminfo.tickerid, "1", [close, open])\nplot(c + o)';
  const r = run(src, { config: { symbolBars: feed(intrabars) } });
  assert.ok(!r.error(), r.error() && r.error().message);
  // the intrabar open and close differ by 0.005 on every minute bar
  for (const i of [0, 5, 17, 39]) {
    assert.ok(closeTo(valAt(r, i), 2 * (100 + 0.01 * (i * 60 + 59))), 'bar ' + i + ' = ' + valAt(r, i));
  }
});

test('R1.7: the expression state advances per intrabar, not per chart bar', () => {
  const src = '//@version=6\nindicator("t")\nplot(request.security(syminfo.tickerid, "1", ta.sma(close, 3)))';
  const r = run(src, { config: { symbolBars: feed(intrabars) } });
  assert.ok(!r.error(), r.error() && r.error().message);
  const smaOf = (k) => (100 + 0.01 * (k - 2) + 100 + 0.01 * (k - 1) + 100 + 0.01 * k) / 3;
  for (const i of [3, 11, 39]) {
    assert.ok(closeTo(valAt(r, i), smaOf(i * 60 + 59)), 'bar ' + i + ' = ' + valAt(r, i));
  }
  // and that is NOT ta.sma over the chart closes
  const chartSma = (100 + 3 + 100 + 2 + 100 + 1) / 3;
  assert.ok(!closeTo(valAt(r, 3), chartSma), valAt(r, 3) + ' == ' + chartSma);
  // close[1] inside the expression is the previous intrabar's close
  const q = run('//@version=6\nindicator("t")\nplot(request.security(syminfo.tickerid, "1", close - close[1]))', { config: { symbolBars: feed(intrabars) } });
  assert.ok(!q.error(), q.error() && q.error().message);
  assert.ok(vals(q).slice(1).every((v) => closeTo(v, 0.01, 1e-9)), 'close - close[1] = ' + valAt(q, 5));
});

test('R1.8: streaming with ticks and truncate equals one-shot, bit-for-bit', () => {
  const srcs = [
    R1,
    '//@version=6\nindicator("t")\nplot(request.security(syminfo.tickerid, "1", ta.sma(close, 3)))',
    '//@version=6\nindicator("t")\n[c, o] = request.security(syminfo.tickerid, "1", [close, open])\nplot(c + o)',
    '//@version=6\nindicator("t")\nx = request.security(syminfo.tickerid, "1", array.from(close, open))\nplot(array.get(x, 0) + array.get(x, 1))',
    '//@version=6\nindicator("t")\nm = request.security(syminfo.tickerid, "1", matrix.new<float>(1, 1, close))\nplot(matrix.get(m, 0, 0))',
    '//@version=6\nindicator("t")\nplot(request.security(syminfo.tickerid, "1", close, barmerge.gaps_on))',
  ];
  for (const src of srcs) {
    const one = run(src, { config: { symbolBars: feed(intrabars) } });
    assert.ok(!one.error(), one.error() && one.error().message);
    const st = streamed(src, { symbolBars: feed(intrabars) });
    assert.ok(!st.error(), st.error() && st.error().message);
    assert.ok(same(vals(st), vals(one)), 'streamed vs one-shot');
    // truncate(n) backward and forward equals a from-scratch run over 0..n
    const w = run(src, { config: { symbolBars: feed(intrabars) } });
    for (const n of [N - 2, 33, 31, 17, 0, 20, N - 1, 8, N - 1]) {
      w.truncate(n);
      const fresh = new ScriptRunner(compile(src), { bars: chart.slice(0, n + 1), config: { ...CFG, symbolBars: feed(intrabars) } });
      assert.ok(same(vals(w), vals(fresh)), 'truncate(' + n + ')');
    }
  }
});

test('R1.9: provider validation — non-array, missing numeric time, unsorted, three distinct messages', () => {
  const bad = (f) => {
    const r = run(R1, { config: { symbolBars: () => f } });
    return r.error() ? r.error().message : 'no error';
  };
  const m1 = bad(42);
  const m2 = bad([{ time: 1 }, { open: 2 }]);
  const m3 = bad([{ time: 5 }, { time: 4 }]);
  assert.match(m1, /^request\.security: config\.symbolBars\('TEST:SYM', '1'\) must return an array of \{time, open, high, low, close, volume\} bars$/);
  assert.match(m2, /^request\.security: config\.symbolBars\('TEST:SYM', '1'\) returned a bar without a numeric time$/);
  assert.match(m3, /^request\.security: config\.symbolBars\('TEST:SYM', '1'\) returned unsorted bars$/);
  assert.ok(new Set([m1, m2, m3]).size === 3);
});

test('R1.10: a higher-timeframe request is byte-identical to the v0.7.0 golden values', () => {
  // golden values captured by running this script on the v0.7.0 tree
  // (scripts/golden9.mjs /home/z/my-project/ab-v7/pine-engine), not computed
  // by the code path under test: 40 hourly bars from a UTC midnight — day 1
  // forms over bars 0..23 (the last closed daily value appears at bar 24) and
  // closes at bar 23's close; day 2 forms over bars 24..39
  const r = run('//@version=6\nindicator("t")\nplot(request.security(syminfo.tickerid, "D", close))');
  assert.ok(!r.error(), r.error() && r.error().message);
  const golden = Array.from({ length: N }, (_, i) => (i < 24 ? null : 123));
  assert.deepStrictEqual(vals(r).map((v) => (Number.isNaN(v) ? null : v)), golden);
  const look = run('//@version=6\nindicator("t")\nplot(request.security(syminfo.tickerid, "D", close, barmerge.gaps_off, barmerge.lookahead_on))');
  assert.deepStrictEqual(vals(look), Array.from({ length: N }, (_, i) => 100 + i));
  const gaps = run('//@version=6\nindicator("t")\nplot(request.security(syminfo.tickerid, "D", close, barmerge.gaps_on))');
  assert.deepStrictEqual(vals(gaps).map((v) => (Number.isNaN(v) ? null : v)), golden.map((v, i) => (i === 24 ? 123 : null)));
  const sameTf = run('//@version=6\nindicator("t")\nplot(request.security(syminfo.tickerid, timeframe.period, close))');
  assert.deepStrictEqual(vals(sameTf).map((v, i) => (i === 0 || Number.isNaN(v) ? null : v)), [null].concat(Array.from({ length: N - 1 }, (_, i) => 100 + i)));
});

// ================================================================ R2
const R2 = '//@version=6\nindicator("t")\nx = request.security_lower_tf(syminfo.tickerid, "1", close)\nplot(array.size(x))\nplot(array.get(x, 0))\nplot(array.get(x, 59))';

test('R2.11: a complete feed gives 60 values per chart bar, in feed order', () => {
  const r = run(R2, { config: { symbolBars: feed(intrabars) } });
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every((v) => v === 60), JSON.stringify(vals(r).slice(0, 3)));
  for (const i of [0, 7, 39]) {
    assert.ok(closeTo(valAt(r, i, 1), 100 + 0.01 * (i * 60)), 'first of bar ' + i + ' = ' + valAt(r, i, 1));
    assert.ok(closeTo(valAt(r, i, 2), 100 + 0.01 * (i * 60 + 59)), 'last of bar ' + i + ' = ' + valAt(r, i, 2));
  }
  // array.sum / array.avg / for ... in over the result
  const q = run('//@version=6\nindicator("t")\ns = 0.0\nfor v in request.security_lower_tf(syminfo.tickerid, "1", close)\n    s := s + v\nplot(s)\nplot(array.avg(request.security_lower_tf(syminfo.tickerid, "1", close)))', { config: { symbolBars: feed(intrabars) } });
  const sumOf = (i) => Array.from({ length: 60 }, (_, m) => 100 + 0.01 * (i * 60 + m)).reduce((a, b) => a + b, 0);
  assert.ok(closeTo(valAt(q, 9, 0), sumOf(9)), 'sum = ' + valAt(q, 9, 0));
  assert.ok(closeTo(valAt(q, 9, 1), sumOf(9) / 60), 'avg = ' + valAt(q, 9, 1));
});

test('R2.12: no provider gives an empty array, size 0 — never na, never a throw', () => {
  const r = run(R2);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every((v) => v === 0), JSON.stringify(vals(r).slice(0, 3)));
  const q = run('//@version=6\nindicator("t")\nplot(array.avg(request.security_lower_tf(syminfo.tickerid, "1", close)))');
  assert.ok(Number.isNaN(valAt(q, 5)));
  const s = run(R2, { config: { symbolBars: () => undefined } });
  assert.ok(!s.error() && vals(s).every((v) => v === 0));
  // a sparse feed: an hour with no intrabars gives an empty array too
  const sparseRun = run(R2, { config: { symbolBars: feed(sparse) } });
  assert.ok(vals(sparseRun).every((v, i) => v === (i % 2 === 0 ? 60 : 0)), JSON.stringify(vals(sparseRun).slice(0, 4)));
});

test('R2.13: a timeframe not lower than the chart aborts the study with the exact message', () => {
  const r = run('//@version=6\nindicator("t")\nx = request.security_lower_tf(syminfo.tickerid, "60", close)\nplot(1)');
  assert.strictEqual(r.error() && r.error().message, "request.security_lower_tf: timeframe '60' must be lower than the chart timeframe '60'");
  const q = run('//@version=6\nindicator("t")\nx = request.security_lower_tf(syminfo.tickerid, "240", close)\nplot(1)');
  assert.ok(q.error() && /must be lower than the chart timeframe '60'/.test(q.error().message), q.error() && q.error().message);
  const d = run('//@version=6\nindicator("t")\nx = request.security_lower_tf(syminfo.tickerid, "D", close)\nplot(1)');
  assert.ok(d.error() && /must be lower than the chart timeframe '60'/.test(d.error().message), d.error() && d.error().message);
  const w = run('//@version=6\nindicator("t")\nx = request.security_lower_tf(syminfo.tickerid, "1W", close)\nplot(1)');
  assert.ok(w.error() && /must be lower than the chart timeframe '60'/.test(w.error().message), w.error() && w.error().message);
  const inv = run('//@version=6\nindicator("t")\nx = request.security_lower_tf(syminfo.tickerid, "x", close)\nplot(1)');
  assert.strictEqual(inv.error() && inv.error().message, "request.security_lower_tf: invalid timeframe 'x'");
  // the provider validation messages carry the security_lower_tf prefix
  const bad = (f) => { const x = run(R2, { config: { symbolBars: () => f } }); return x.error() ? x.error().message : 'no error'; };
  assert.match(bad(42), /^request\.security_lower_tf: config\.symbolBars\('TEST:SYM', '1'\) must return an array of \{time, open, high, low, close, volume\} bars$/);
  assert.match(bad([{ time: 1 }, {}]), /^request\.security_lower_tf: config\.symbolBars\('TEST:SYM', '1'\) returned a bar without a numeric time$/);
  assert.match(bad([{ time: 5 }, { time: 4 }]), /^request\.security_lower_tf: config\.symbolBars\('TEST:SYM', '1'\) returned unsorted bars$/);
});

test('R2.14: a stored array from bar 1 keeps its size and values on the last bar', () => {
  const r = run('//@version=6\nindicator("t")\nvar keep = request.security_lower_tf(syminfo.tickerid, "1", close)\nif bar_index == 1\n    keep := request.security_lower_tf(syminfo.tickerid, "1", close)\nplot(array.size(keep))\nplot(array.get(keep, 0))\nplot(array.get(keep, 119))', { config: { symbolBars: feed(intrabars) } });
  assert.ok(!r.error(), r.error() && r.error().message);
  // bar 0 keeps its own 60; from bar 1 on, the stored array is bar 1's — a
  // fresh state reveals everything closed by then (the reveal rule), 120
  assert.ok(vals(r).every((v, i) => v === (i === 0 ? 60 : 120)), JSON.stringify(vals(r).slice(0, 3)));
  assert.ok(vals(r, 1).every((v, i) => v === (i === 0 ? 100 + 0.01 * 0 : 100 + 0.01 * 0)), 'first element');
  assert.ok(vals(r, 2).every((v, i) => (i === 0 ? Number.isNaN(v) : v === 100 + 0.01 * 119)), JSON.stringify(vals(r, 2).slice(0, 3)));
});

test('R2.15: ticks do not duplicate or grow the array', () => {
  const one = run(R2, { config: { symbolBars: feed(intrabars) } });
  const st = streamed(R2, { symbolBars: feed(intrabars) });
  assert.ok(!st.error(), st.error() && st.error().message);
  assert.ok(same(vals(st), vals(one)), 'streamed vs one-shot');
  // five ticks, each re-running the forming bar: the size stays 60 and the
  // values are the last execution's
  const bar = chart[N - 1];
  for (let k = 1; k <= 5; k++) {
    st.onTick({ ...bar, close: bar.close + k * 0.1 });
    assert.strictEqual(valAt(st, N - 1), 60, 'size after tick ' + k);
    assert.ok(closeTo(valAt(st, N - 1, 2), 100 + 0.01 * (39 * 60 + 59)), 'last value after tick ' + k);
  }
  st.onTick({ ...bar });
  assert.ok(same(vals(st), vals(one)), 'back to the original data');
});

test('R2.16: truncate backward and forward equals a from-scratch run', () => {
  const w = run(R2, { config: { symbolBars: feed(intrabars) } });
  for (const n of [N - 2, 33, 31, 17, 0, 20, N - 1, 8, N - 1]) {
    w.truncate(n);
    const fresh = new ScriptRunner(compile(R2), { bars: chart.slice(0, n + 1), config: { ...CFG, symbolBars: feed(intrabars) } });
    for (const p of [0, 1, 2]) assert.ok(same(vals(w, p), vals(fresh, p)), 'truncate(' + n + '), plot ' + p);
  }
});

test('R2.17: a tuple expression gives an array of pairs', () => {
  // this dataset's intrabar open equals its close, so both pair elements are
  // the intrabar's close
  const r = run('//@version=6\nindicator("t")\nx = request.security_lower_tf(syminfo.tickerid, "1", [close, open])\nplot(array.size(x))\nplot(x.get(0).get(0))\nplot(x.get(0).get(1))', { config: { symbolBars: feed(intrabars) } });
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every((v) => v === 60));
  assert.ok(vals(r, 1).every((v, i) => closeTo(v, 100 + 0.01 * (i * 60))), JSON.stringify(vals(r, 1).slice(0, 3)));
  assert.ok(vals(r, 2).every((v, i) => closeTo(v, 100 + 0.01 * (i * 60))), JSON.stringify(vals(r, 2).slice(0, 3)));
  // an array expression gives an array of arrays
  const q = run('//@version=6\nindicator("t")\nx = request.security_lower_tf(syminfo.tickerid, "1", array.from(close, open))\nplot(array.size(x))\nplot(x.get(0).get(0) + x.get(0).get(1))', { config: { symbolBars: feed(intrabars) } });
  assert.ok(!q.error(), q.error() && q.error().message);
  assert.ok(vals(q).every((v) => v === 60));
  assert.ok(vals(q, 1).every((v, i) => closeTo(v, 2 * (100 + 0.01 * (i * 60)))));
  // every call returns a fresh array: two calls on the same bar are distinct
  const s = run('//@version=6\nindicator("t")\na = request.security_lower_tf(syminfo.tickerid, "1", close)\nb = request.security_lower_tf(syminfo.tickerid, "1", close)\nplot(a.size() + b.size())\nplot(array.get(a, 0) + array.get(b, 0))', { config: { symbolBars: feed(intrabars) } });
  assert.ok(vals(s).every((v) => v === 120));
});

// ================================================================ R3
test('R3.18: open_interest is na on every bar without a feed', () => {
  const r = run('//@version=6\nindicator("t")\nplot(open_interest)');
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every((v) => Number.isNaN(v)));
});

test('R3.19: config.openInterest feeds the series; open_interest[1] works', () => {
  const oi = Array.from({ length: N }, (_, i) => 1000 + i * 3);
  const r = run('//@version=6\nindicator("t")\nplot(open_interest)\nplot(open_interest[1])\nplot(na(open_interest) ? -1 : open_interest * 2)', { config: { openInterest: oi } });
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every((v, i) => v === oi[i]), JSON.stringify(vals(r).slice(0, 3)));
  assert.ok(vals(r, 1).every((v, i) => (i === 0 ? Number.isNaN(v) : v === oi[i - 1])));
  assert.ok(vals(r, 2).every((v) => v === -1 || v % 2 === 0) && vals(r, 2).every((v, i) => v === oi[i] * 2));
  // holes: a missing element, a non-numeric one, an index past the end
  const holes = oi.slice(0, 20);
  holes[5] = 'x';
  const q = run('//@version=6\nindicator("t")\nplot(open_interest)', { config: { openInterest: holes } });
  assert.ok(!q.error(), q.error() && q.error().message);
  assert.ok(Number.isNaN(valAt(q, 5)));
  assert.ok(Number.isNaN(valAt(q, 20)));
  assert.strictEqual(valAt(q, 4), holes[4]);
  // assignment is rejected exactly the way assignment to close is
  const reject = (name) => assert.throws(() => compile(`//@version=6\nindicator("t")\n${name} := 1\nplot(1)`), (e) => e instanceof CompileError);
  reject('close');
  reject('open_interest');
});

test('R3.20: a tick storm and truncate preserve the series', () => {
  const oi = Array.from({ length: N }, (_, i) => 1000 + i * 3);
  const src = '//@version=6\nindicator("t")\nplot(open_interest * 2)\nplot(open_interest[1])';
  const one = run(src, { config: { openInterest: oi } });
  const st = streamed(src, { openInterest: oi });
  assert.ok(!st.error(), st.error() && st.error().message);
  assert.ok(same(vals(st), vals(one)) && same(vals(st, 1), vals(one, 1)));
  const w = run(src, { config: { openInterest: oi } });
  for (const n of [33, 31, 17, 0, 20, N - 1]) {
    w.truncate(n);
    const fresh = new ScriptRunner(compile(src), { bars: chart.slice(0, n + 1), config: { ...CFG, openInterest: oi } });
    assert.ok(same(vals(w), vals(fresh)) && same(vals(w, 1), vals(fresh, 1)), 'truncate(' + n + ')');
  }
  // and it flows through plotcandle and a same-timeframe request.security
  const c = run('//@version=6\nindicator("t")\nplotcandle(open_interest, open_interest + 1, open_interest - 1, open_interest)', { config: { openInterest: oi } });
  assert.ok(!c.error(), c.error() && c.error().message);
  const s = run('//@version=6\nindicator("t")\nplot(request.security(syminfo.tickerid, timeframe.period, open_interest))', { config: { openInterest: oi } });
  assert.ok(vals(s).every((v, i) => (i === 0 ? Number.isNaN(v) : v === oi[i - 1])));
});

// ================================================================ R4
const FUND = { earnings: { eps: 1.25, actual: 2 }, dividends: { gross: 0.4 }, splits: { denominator: 2 }, financial: { TOTAL_REVENUE: 9.5 } };

test('R4.21: every call form compiles and returns na without a feed', () => {
  const forms = [
    'request.earnings(syminfo.tickerid, "eps")',
    'request.dividends(syminfo.tickerid, "gross")',
    'request.splits(syminfo.tickerid, "denominator")',
    'request.financial(syminfo.tickerid, "TOTAL_REVENUE", "FQ")',
    'request.earnings(syminfo.tickerid, request.earnings.eps)',
    'request.earnings(syminfo.tickerid, earnings.actual, barmerge.gaps_on, barmerge.lookahead_on, ignore_invalid_symbol = true)',
    'request.dividends(syminfo.tickerid, dividends.gross, barmerge.gaps_on, barmerge.lookahead_on, ignore_invalid_symbol = true)',
    'request.splits(syminfo.tickerid, splits.denominator, barmerge.gaps_on, barmerge.lookahead_on, ignore_invalid_symbol = true)',
  ];
  for (const call of forms) {
    const r = run(`//@version=6\nindicator("t")\nplot(${call})`);
    assert.ok(!r.error(), call + ': ' + (r.error() && r.error().message));
    assert.ok(vals(r).every((v) => Number.isNaN(v)), call + ' gave ' + valAt(r, 0));
  }
});

test('R4.22: with a feed, each call form returns its configured number', () => {
  const calls = [
    ['request.earnings(syminfo.tickerid, "eps")', 1.25],
    ['request.earnings(syminfo.tickerid, request.earnings.eps)', 1.25],
    ['request.dividends(syminfo.tickerid, dividends.gross)', 0.4],
    ['request.splits(syminfo.tickerid, splits.denominator)', 2],
    ['request.splits(syminfo.tickerid, "denominator")', 2],
    ['request.financial(syminfo.tickerid, "TOTAL_REVENUE", "FQ")', 9.5],
    ['request.financial(syminfo.tickerid, "TOTAL_REVENUE", "FY")', 9.5],
    ['request.financial(syminfo.tickerid, "TOTAL_REVENUE", "TTM")', 9.5],
  ];
  for (const [call, want] of calls) {
    const r = run(`//@version=6\nindicator("t")\nplot(${call})`, { config: { fundamentals: FUND } });
    assert.ok(!r.error(), call + ': ' + (r.error() && r.error().message));
    assert.ok(vals(r).every((v) => v === want), call + ' gave ' + valAt(r, 0));
  }
  // a wrong group, a wrong field and an unrecognised period are na, not throws
  const r = run('//@version=6\nindicator("t")\nplot(request.financial(syminfo.tickerid, "TOTAL_REVENUE", "XX"))', { config: { fundamentals: FUND } });
  assert.ok(!r.error() && vals(r).every(Number.isNaN));
  const q = run('//@version=6\nindicator("t")\nplot(request.earnings(syminfo.tickerid, "nope"))', { config: { fundamentals: FUND } });
  assert.ok(!q.error() && vals(q).every(Number.isNaN));
});

test('R4.23: a field token is its number wherever a number is expected, na when unset', () => {
  const r = run('//@version=6\nindicator("t")\nplot(nz(request.earnings.eps))\nplot(request.earnings.eps * 2 + 1)\nplot(nz(request.earnings.missing))\nplot(na(request.earnings.missing) ? -1 : 1)\nplot(request.earnings.eps)', { config: { fundamentals: { earnings: { eps: 1.25 } } } });
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r, 0).every((v) => v === 1.25));
  assert.ok(vals(r, 1).every((v) => v === 3.5));
  assert.ok(vals(r, 2).every((v) => v === 0));
  assert.ok(vals(r, 3).every((v) => v === -1));
  assert.ok(vals(r, 4).every((v) => v === 1.25)); // plot() coerces the token
  // without a feed the same expressions are na
  const q = run('//@version=6\nindicator("t")\nplot(request.earnings.eps)\nplot(na(request.earnings.eps) ? -1 : 1)');
  assert.ok(vals(q, 0).every(Number.isNaN));
  assert.ok(vals(q, 1).every((v) => v === -1));
});

test('R4.24: a wrong argument count is a CompileError naming the function', () => {
  for (const call of ['request.earnings()', 'request.dividends()', 'request.splits()', 'request.financial()', 'request.economic()']) {
    const fn = call.slice(0, -2); // the callee, without the parentheses
    assert.throws(() => compile(`//@version=6\nindicator("t")\nplot(${call})`),
      (e) => e instanceof CompileError && e.message.includes(`'${fn}' expects at least 2 arguments`),
      call + ' arity');
  }
});

// ================================================================ R5
test('R5.25: request.economic is na without a feed, the configured number with one', () => {
  const src = '//@version=6\nindicator("t")\nplot(request.economic("US", "gdp"))';
  const r = run(src);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every((v) => Number.isNaN(v)));
  const q = run(src, { config: { economics: { US: { gdp: 21.4 } } } });
  assert.ok(!q.error(), q.error() && q.error().message);
  assert.ok(vals(q).every((v) => v === 21.4));
  // a missing country or field is na; gaps/lookahead are accepted and ignored
  const s = run(src, { config: { economics: { US: { other: 1 } } } });
  assert.ok(vals(s).every(Number.isNaN));
  const t = run('//@version=6\nindicator("t")\nplot(request.economic("US", "gdp", barmerge.gaps_on, barmerge.lookahead_on))', { config: { economics: { US: { gdp: 21.4 } } } });
  assert.ok(vals(t).every((v) => v === 21.4));
});

// ================================================================ extras on the round-9 surface
test('R1/R2: the intrabar path under a tick storm with no new intrabars (sparse feed)', () => {
  // a chart bar that reveals nothing, ticked: the value and the array are the
  // last execution's, exactly
  const src = '//@version=6\nindicator("t")\nplot(request.security(syminfo.tickerid, "1", close, barmerge.gaps_off))\nx = request.security_lower_tf(syminfo.tickerid, "1", close)\nplot(array.size(x))';
  const one = run(src, { config: { symbolBars: feed(sparse) } });
  const st = streamed(src, { symbolBars: feed(sparse) });
  assert.ok(!st.error(), st.error() && st.error().message);
  assert.ok(same(vals(st), vals(one)) && same(vals(st, 1), vals(one, 1)));
});

test('R1: a cross symbol at a lower timeframe uses the same intrabar feed', () => {
  const r = run('//@version=6\nindicator("t")\nplot(request.security("OTHER:SYM", "1", close))', { config: { symbolBars: (sym, tf) => (sym === 'OTHER:SYM' && tf === '1' ? intrabars : null) } });
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(closeTo(valAt(r, 39), 123.99), 'bar 39 = ' + valAt(r, 39));
  // a cross symbol without a feed is still na
  const q = run('//@version=6\nindicator("t")\nplot(request.security("OTHER:SYM", "1", close))');
  assert.ok(!q.error() && vals(q).every(Number.isNaN));
});

test('R1: an invalid timeframe string is unchanged', () => {
  const r = run('//@version=6\nindicator("t")\nplot(request.security(syminfo.tickerid, "x", close))');
  assert.strictEqual(r.error() && r.error().message, "request.security: invalid timeframe 'x'");
});
