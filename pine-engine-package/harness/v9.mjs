// Round-9 acceptance harness: the data-feed round.
// Usage: node harness/v9.mjs <path-to-engine-root>
//
// Prints one PASS/FAIL line per check, then a verdict. Exit code 0 only when
// every check passes. On the v0.7.0 tree it fails on purpose:
//   * request.security at a timeframe lower than the chart throws
//   * request.security_lower_tf does not exist
//   * open_interest is not a builtin
//   * request.earnings(...) and friends are CompileErrors
//   * request.economic does not exist
//
// Feed shape used throughout:
//   chart bars : 40 hourly bars from T0
//   intrabars  : 60 one-minute bars per hour, close = 100 + 0.01*k
// so the value of an intrabar request on chart bar i is 100 + 0.01*(i*60+59).
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.argv[2] || join(here, '..', 'pine-engine'));
const { compile, ScriptRunner } = await import('file:///' + root.replace(/\\/g, '/') + '/index.js');

const T0 = 1700006400;
const CHART_N = 40;
const chartBars = Array.from({ length: CHART_N }, (_, i) => ({
  time: T0 + 3600 * i, open: 100 + i, high: 101 + i, low: 99 + i, close: 100 + i, volume: 10,
}));
const ibClose = (k) => 100 + 0.01 * k;
const feed = Array.from({ length: CHART_N * 60 }, (_, k) => {
  const c = ibClose(k);
  return { time: T0 + 60 * k, open: c - 0.005, high: c + 0.005, low: c - 0.01, close: c, volume: 1 };
});
// sparse feed: intrabars only in even hours, so odd hours reveal nothing
const sparseFeed = [];
for (let h = 0; h < CHART_N; h += 2) {
  for (let m = 0; m < 60; m++) {
    const c = ibClose(h * 60 + m);
    sparseFeed.push({ time: T0 + 3600 * h + 60 * m, open: c - 0.005, high: c + 0.005, low: c - 0.01, close: c, volume: 1 });
  }
}
const providerFor = (f) => (sym, tf) => (tf === '1' ? f : null);
// request.security(syminfo.tickerid, "1D", close) over these 40 hourly bars,
// captured from the v0.7.0 tree: the first daily bucket only becomes readable
// once it closes, at bar 24.
const GOLDEN_HTF = [...Array(24).fill(NaN), ...Array(16).fill(123)];

let fails = 0;
const check = (name, ok, detail) => {
  if (!ok) fails++;
  console.log('  ' + (ok ? 'PASS' : 'FAIL').padEnd(5) + name.padEnd(56) + (detail === undefined ? '' : detail));
};
const approx = (a, b, tol = 1e-9) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol;
const arr = (v) => (!v ? [] : typeof v.toArray === 'function' ? Array.from(v.toArray()) : Array.from(v));
const last = (v) => { const a = arr(v); return a.length ? a[a.length - 1] : NaN; };
const sameArr = (x, y) => {
  const a = arr(x), b = arr(y);
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (Number.isNaN(a[i]) && Number.isNaN(b[i])) continue;
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
};
const allNaN = (v) => arr(v).every((x) => Number.isNaN(x));
const hasFinite = (v) => arr(v).some((x) => Number.isFinite(x));
const baseCfg = () => ({ tickerid: 'TEST:SYM', resolution: '60', mintick: 0.01 });

function run(src, opts = {}) {
  const bars = (opts.bars || chartBars).map((b) => ({ ...b }));
  const config = { ...baseCfg(), ...(opts.config || {}) };
  let script;
  try { script = compile(src); } catch (e) { return { r: null, error: e.message, compileError: true }; }
  try {
    const r = new ScriptRunner(script, { bars, config });
    const err = r.error && r.error();
    return { r, error: err ? err.message : null };
  } catch (e) {
    return { r: null, error: e.message };
  }
}

// one bar at a time, `ticks` executions per forming bar (the last one restores the bar)
// returns null when the source does not compile (the caller then reports a FAIL)
function stream(src, opts = {}, ticks = 3) {
  const bars = (opts.bars || chartBars).map((b) => ({ ...b }));
  const config = { ...baseCfg(), ...(opts.config || {}) };
  const head = Math.min(10, bars.length);
  let script;
  try { script = compile(src); } catch { return null; }
  const r = new ScriptRunner(script, { bars: bars.slice(0, head), config });
  for (let i = head; i < bars.length; i++) {
    r.onBar(bars[i]);
    for (let t = 1; t < ticks; t++) r.onTick({ ...bars[i], close: bars[i].close + 0.001 * t, high: bars[i].high + 0.001 * t });
    r.onTick({ ...bars[i] });
  }
  return r;
}

// ---------------------------------------------------------------------------
console.log('=== 1. request.security at a timeframe lower than the chart ===');
{
  const src = `//@version=5
indicator("ltf")
h = request.security(syminfo.tickerid, "1", close)
plot(h, "h")`;

  const noFeed = run(src);
  check('R1.1/R1.2 no provider -> na, no error',
    noFeed.r && !noFeed.error && allNaN(noFeed.r.plotValues('h')),
    noFeed.error || (noFeed.r ? `values=${arr(noFeed.r.plotValues('h')).filter(Number.isFinite).length} finite` : 'no runner'));

  const withFeed = run(src, { config: { symbolBars: providerFor(feed) } });
  const v = last(withFeed.r && withFeed.r.plotValues('h'));
  check('R1.4 worked example, last bar = 123.99', approx(v, ibClose(39 * 60 + 59), 1e-9), `got ${v}`);
  const firstV = arr(withFeed.r && withFeed.r.plotValues('h'))[0];
  check('R1.4 first bar = 100.59 (minute 59 of hour 0)', approx(firstV, ibClose(59), 1e-9), `got ${firstV}`);

  // future isolation: wild values after bar 5's close must not reach bar 5
  const wild = feed.map((b) => ({ ...b }));
  for (let k = 6 * 60; k < wild.length; k++) { wild[k].close = 1e6; wild[k].high = 1e6; }
  const wildRun = run(src, { config: { symbolBars: providerFor(wild) } });
  const v5 = arr(wildRun.r && wildRun.r.plotValues('h'))[5];
  check('R1.3 no lookahead past mainClose', approx(v5, ibClose(5 * 60 + 59), 1e-9), `got ${v5}`);

  const laSrc = `//@version=5
indicator("la")
h = request.security(syminfo.tickerid, "1", close, lookahead = barmerge.lookahead_on)
plot(h, "h")`;
  const laOn = run(laSrc, { config: { symbolBars: providerFor(feed) } });
  check('R1.5 lookahead_on == lookahead_off on intrabars',
    hasFinite(withFeed.r && withFeed.r.plotValues('h')) && sameArr(laOn.r && laOn.r.plotValues('h'), withFeed.r && withFeed.r.plotValues('h')),
    laOn.error || '');

  const gapSrc = `//@version=5
indicator("gaps")
g = request.security(syminfo.tickerid, "1", close, gaps = barmerge.gaps_on)
n = request.security(syminfo.tickerid, "1", close, gaps = barmerge.gaps_off)
plot(g, "g")
plot(n, "n")`;
  const gaps = run(gapSrc, { config: { symbolBars: providerFor(sparseFeed) } });
  const g = arr(gaps.r && gaps.r.plotValues('g'));
  const n = arr(gaps.r && gaps.r.plotValues('n'));
  const oddAllNaN = [1, 3, 5, 7].every((i) => Number.isNaN(g[i]));
  const oddRepeat = approx(n[1], n[0], 1e-12) && approx(n[7], n[6], 1e-12);
  const evenFinite = Number.isFinite(g[0]) && Number.isFinite(g[2]);
  check('R1.5 gaps_on na when nothing revealed, gaps_off repeats',
    oddAllNaN && oddRepeat && evenFinite, `g[1]=${g[1]} n[1]=${n[1]} n[0]=${n[0]}`);

  const tupSrc = `//@version=5
indicator("tup")
[a, b] = request.security(syminfo.tickerid, "1", [close, open])
plot(a + b, "s")`;
  const tup = run(tupSrc, { config: { symbolBars: providerFor(feed) } });
  const expected = ibClose(39 * 60 + 59) + (ibClose(39 * 60 + 59) - 0.005);
  check('R1.7 tuple expression over intrabars', approx(last(tup.r && tup.r.plotValues('s')), expected, 1e-9),
    tup.error || `got ${last(tup.r && tup.r.plotValues('s'))}`);

  const smaSrc = `//@version=5
indicator("sma")
h = request.security(syminfo.tickerid, "1", ta.sma(close, 3))
plot(h, "h")`;
  const sma = run(smaSrc, { config: { symbolBars: providerFor(feed) } });
  const smaExpected = (ibClose(2399) + ibClose(2398) + ibClose(2397)) / 3;
  check('R1.3 expression state advances per intrabar (ta.sma)',
    approx(last(sma.r && sma.r.plotValues('h')), smaExpected, 1e-9), sma.error || `got ${last(sma.r && sma.r.plotValues('h'))}`);

  const oneShot = run(src, { config: { symbolBars: providerFor(feed) } });
  const streamed = stream(src, { config: { symbolBars: providerFor(feed) } });
  check('R1.6 streaming + ticks == one-shot',
    hasFinite(oneShot.r && oneShot.r.plotValues('h')) && streamed && sameArr(oneShot.r && oneShot.r.plotValues('h'), streamed.plotValues('h')), '');

  const cut = run(src, { config: { symbolBars: providerFor(feed) } });
  cut.r.truncate(10);
  cut.r.truncate(CHART_N - 1);
  check('R1.6 truncate back then forward is exact',
    hasFinite(oneShot.r && oneShot.r.plotValues('h')) && sameArr(oneShot.r && oneShot.r.plotValues('h'), cut.r.plotValues('h')), '');

  const badArr = run(src, { config: { symbolBars: () => 'nope' } });
  check('R1.2 provider not an array throws',
    /must return an array/.test(badArr.error || ''), badArr.error || 'no error');
  const badTime = run(src, { config: { symbolBars: () => [{ open: 1, high: 1, low: 1, close: 1, volume: 1 }] } });
  check('R1.2 bar without numeric time throws',
    /without a numeric time/.test(badTime.error || ''), badTime.error || 'no error');
  const unsorted = run(src, { config: { symbolBars: () => [feed[1], feed[0]] } });
  check('R1.2 unsorted feed throws',
    /unsorted bars/.test(unsorted.error || ''), unsorted.error || 'no error');

  const htfSrc = `//@version=5
indicator("htf")
h = request.security(syminfo.tickerid, "1D", close)
plot(h, "h")`;
  const htf = run(htfSrc);
  const hv = arr(htf.r && htf.r.plotValues('h'));
  check('R1.7 higher-timeframe path unchanged (golden)',
    sameArr(hv, GOLDEN_HTF), `finite=${hv.filter(Number.isFinite).length} last=${hv[hv.length - 1]}`);
}

// ---------------------------------------------------------------------------
console.log('=== 2. request.security_lower_tf ===');
{
  const src = `//@version=5
indicator("ltfarr")
a = request.security_lower_tf(syminfo.tickerid, "1", close)
plot(array.size(a), "size")
plot(array.size(a) > 0 ? array.get(a, 0) : na, "first")
plot(array.size(a) > 0 ? array.get(a, array.size(a) - 1) : na, "last")`;
  const r = run(src, { config: { symbolBars: providerFor(feed) } });
  const sizes = arr(r.r && r.r.plotValues('size'));
  const firsts = arr(r.r && r.r.plotValues('first'));
  const lasts = arr(r.r && r.r.plotValues('last'));
  check('R2.2 size = 60 intrabars per chart bar', sizes.length === CHART_N && sizes.every((s) => s === 60),
    r.error || `sizes ${sizes[0]}..${sizes[sizes.length - 1]}`);
  check('R2.2 values in chronological order',
    approx(firsts[0], ibClose(0), 1e-9) && approx(lasts[0], ibClose(59), 1e-9)
    && approx(firsts[39], ibClose(2340), 1e-9) && approx(lasts[39], ibClose(2399), 1e-9),
    `first0=${firsts[0]} last0=${lasts[0]} first39=${firsts[39]} last39=${lasts[39]}`);

  const noFeed = run(src);
  const ns = arr(noFeed.r && noFeed.r.plotValues('size'));
  check('R2.2 no provider -> empty array, size 0', ns.length === CHART_N && ns.every((s) => s === 0),
    noFeed.error || `size=${ns[0]}`);

  const wrongTf = run(`//@version=5
indicator("bad")
a = request.security_lower_tf(syminfo.tickerid, "60", close)
plot(array.size(a), "size")`, { config: { symbolBars: providerFor(feed) } });
  check('R2.1 timeframe >= chart aborts with the exact message',
    /request\.security_lower_tf: timeframe '60' must be lower than the chart timeframe '60'/.test(wrongTf.error || ''),
    wrongTf.error || 'no error');

  const keepSrc = `//@version=5
indicator("keep")
var array<float> keep = na
var bool set = false
a = request.security_lower_tf(syminfo.tickerid, "1", close)
if bar_index == 1
    keep := a
    set := true
plot(set ? array.size(keep) : -1, "kept")`;
  const keep = run(keepSrc, { config: { symbolBars: providerFor(feed) } });
  const kept = arr(keep.r && keep.r.plotValues('kept'));
  check('R2.3 a stored array never changes afterwards',
    kept.length === CHART_N && kept.slice(1).every((s) => s === 60), keep.error || `kept=${kept[kept.length - 1]}`);

  const streamed = stream(src, { config: { symbolBars: providerFor(feed) } });
  check('R2.4 ticks do not grow or duplicate the array',
    hasFinite(r.r && r.r.plotValues('last')) && streamed && sameArr(r.r && r.r.plotValues('last'), streamed.plotValues('last'))
    && sameArr(r.r && r.r.plotValues('size'), streamed.plotValues('size')), '');

  const cut = run(src, { config: { symbolBars: providerFor(feed) } });
  if (cut.r) { cut.r.truncate(10); cut.r.truncate(CHART_N - 1); }
  check('R2.4 truncate back then forward is exact',
    hasFinite(r.r && r.r.plotValues('last')) && sameArr(r.r && r.r.plotValues('last'), cut.r.plotValues('last')), '');

  const tupSrc = `//@version=5
indicator("tupltf")
a = request.security_lower_tf(syminfo.tickerid, "1", [close, open])
[first, second] = array.get(a, 0)
plot(first - second, "d")`;
  const tup = run(tupSrc, { config: { symbolBars: providerFor(feed) } });
  check('R2.2 tuple expression -> array of pairs', approx(last(tup.r && tup.r.plotValues('d')), 0.005, 1e-9),
    tup.error || `got ${last(tup.r && tup.r.plotValues('d'))}`);
}

// ---------------------------------------------------------------------------
console.log('=== 3. open_interest ===');
{
  const src = `//@version=5
indicator("oi")
plot(open_interest, "oi")
plot(open_interest[1], "oi1")`;
  const noFeed = run(src);
  check('R3.1 no feed -> na', noFeed.r && !noFeed.error && allNaN(noFeed.r.plotValues('oi')),
    noFeed.error || '');

  const oi = chartBars.map((_, i) => 1000 + i * 7);
  const fed = run(src, { config: { openInterest: oi } });
  check('R3.1 config.openInterest feeds the series',
    approx(last(fed.r && fed.r.plotValues('oi')), 1273, 1e-9), fed.error || `got ${last(fed.r && fed.r.plotValues('oi'))}`);
  check('R3.2 open_interest[1] reads the previous bar',
    approx(last(fed.r && fed.r.plotValues('oi1')), 1266, 1e-9), `got ${last(fed.r && fed.r.plotValues('oi1'))}`);

  const streamed = stream(src, { config: { openInterest: oi } });
  check('R3.3 streaming + ticks == one-shot',
    hasFinite(fed.r && fed.r.plotValues('oi')) && streamed && sameArr(fed.r && fed.r.plotValues('oi'), streamed.plotValues('oi')), '');
  const cut = run(src, { config: { openInterest: oi } });
  if (cut.r) { cut.r.truncate(10); cut.r.truncate(CHART_N - 1); }
  check('R3.3 truncate back then forward is exact',
    hasFinite(fed.r && fed.r.plotValues('oi1')) && sameArr(fed.r && fed.r.plotValues('oi1'), cut.r.plotValues('oi1')), '');
}

// ---------------------------------------------------------------------------
console.log('=== 4. fundamentals call forms ===');
{
  const forms = [
    ['earnings', 'e', 'request.earnings(syminfo.tickerid, request.earnings.earnings_per_share)'],
    ['dividends', 'd', 'request.dividends(syminfo.tickerid, request.dividends.dividends_yield)'],
    ['splits', 's', 'request.splits(syminfo.tickerid, request.splits.splits)'],
    ['financial', 'f', 'request.financial(syminfo.tickerid, "TOTAL_REVENUE", "FY")'],
  ];
  const nf = forms.map(([g, name, call]) => {
    const src = `//@version=5\nindicator("${g}")\nplot(${call}, "${name}")`;
    return { g, name, r: run(src) };
  });
  check('R4.3 every call form compiles and is na without a feed',
    nf.every((x) => x.r.r && !x.r.error && allNaN(x.r.r.plotValues(x.name))),
    nf.map((x) => `${x.g}:${x.r.error || 'ok'}`).filter((s) => !/:ok$/.test(s)).join('; ') || '');

  const cfg = {
    fundamentals: {
      earnings: { earnings_per_share: 3.25 },
      financial: { TOTAL_REVENUE: 1234 },
      dividends: { dividends_yield: 0.5 },
      splits: { splits: 2 },
    },
  };
  const feedVals = forms.map(([g, name, call]) => ({
    g, name, r: run(`//@version=5\nindicator("${g}f")\nplot(${call}, "${name}")`, { config: cfg }),
  }));
  const expected = { earnings: 3.25, dividends: 0.5, splits: 2, financial: 1234 };
  check('R4.3 with a feed each returns the configured number',
    feedVals.every((x) => approx(last(x.r.r && x.r.r.plotValues(x.name)), expected[x.g], 1e-9)),
    feedVals.map((x) => `${x.g}=${last(x.r.r && x.r.r.plotValues(x.name))}`).join(' '));

  const token = run(`//@version=5
indicator("tok")
plot(nz(request.earnings.earnings_per_share), "t")`, { config: cfg });
  check('R4.2 a field token used as a number coerces to its value',
    approx(last(token.r && token.r.plotValues('t')), 3.25, 1e-9), token.error || `got ${last(token.r && token.r.plotValues('t'))}`);
  const tokenNa = run(`//@version=5
indicator("tok2")
plot(nz(request.earnings.earnings_per_share, -1), "t")`);
  check('R4.2 an unset field token coerces to na',
    approx(last(tokenNa.r && tokenNa.r.plotValues('t')), -1, 1e-9), tokenNa.error || `got ${last(tokenNa.r && tokenNa.r.plotValues('t'))}`);

  const badArgc = run(`//@version=5
indicator("bad")
plot(request.earnings(syminfo.tickerid), "e")`);
  check('R4.3 wrong argument count is a CompileError naming the function',
    badArgc.compileError && /request\.earnings/.test(badArgc.error || ''), badArgc.error || 'no error');
}

// ---------------------------------------------------------------------------
console.log('=== 5. request.economic ===');
{
  const src = `//@version=5
indicator("eco")
plot(request.economic("US", "GDP"), "g")`;
  const noFeed = run(src);
  check('R5 na without a feed', noFeed.r && !noFeed.error && allNaN(noFeed.r.plotValues('g')), noFeed.error || '');
  const fed = run(src, { config: { economics: { US: { GDP: 27.5 } } } });
  check('R5 configured value with a feed', approx(last(fed.r && fed.r.plotValues('g')), 27.5, 1e-9),
    fed.error || `got ${last(fed.r && fed.r.plotValues('g'))}`);
}

// ---------------------------------------------------------------------------
console.log('=== 6. round-6/7/8 regressions still hold ===');
{
  const m = run(`//@version=5
indicator("m")
m = matrix.new<float>(2, 2, 1)
r = matrix.row(m, 0)
plot(matrix.rows(r) * 10 + matrix.columns(r), "rc")`);
  check('matrix.row returns a 1xN matrix', approx(last(m.r && m.r.plotValues('rc')), 12, 1e-9),
    m.error || `got ${last(m.r && m.r.plotValues('rc'))}`);

  const cap = run(`//@version=5
strategy("s", overlay=true)
plot(strategy.initial_capital, "cap")`);
  check('strategy() default initial_capital = 1000000',
    approx(last(cap.r && cap.r.plotValues('cap')), 1000000, 1e-9), cap.error || '');

  const cut = run(`//@version=5
indicator("t")
plot(close, "c")`);
  let threw = false;
  if (cut.r) { try { cut.r.truncate(CHART_N); } catch { threw = true; } }
  check('truncate(n >= length) still throws when nothing was cut', threw, '');
}

// ---------------------------------------------------------------------------
console.log('=== 7. intrabar performance ===');
{
  const bigN = 2000;
  const bigBars = Array.from({ length: bigN }, (_, i) => ({
    time: T0 + 3600 * i, open: 100, high: 101, low: 99, close: 100 + (i % 50), volume: 10,
  }));
  const bigFeed = Array.from({ length: bigN * 60 }, (_, k) => ({
    time: T0 + 60 * k, open: 100, high: 101, low: 99, close: 100 + (k % 50) * 0.01, volume: 1,
  }));
  const src = `//@version=5
indicator("perf")
h = request.security(syminfo.tickerid, "1", ta.sma(close, 5))
plot(h, "h")`;
  const t0 = performance.now();
  let r = null, perfErr = null;
  try {
    r = new ScriptRunner(compile(src), {
      bars: bigBars.map((b) => ({ ...b })),
      config: { ...baseCfg(), symbolBars: providerFor(bigFeed) },
    });
    perfErr = r.error && r.error();
  } catch (e) { perfErr = e; }
  const full = performance.now() - t0;
  const perfLast = last(r && r.plotValues('h'));
  const tickTimes = [];
  if (r && !perfErr) {
    for (let k = 0; k < 20; k++) {
      const tb = { ...bigBars[bigN - 1], close: bigBars[bigN - 1].close + 0.01 * k };
      const s = performance.now();
      r.onTick(tb);
      tickTimes.push(performance.now() - s);
    }
  }
  tickTimes.sort((a, b) => a - b);
  const med = tickTimes.length ? tickTimes[Math.floor(tickTimes.length / 2)] : Infinity;
  const sane = !perfErr && Number.isFinite(perfLast);
  check('full recalc of 2000 bars x 60 intrabars <= 4000 ms', sane && full <= 4000,
    `${full.toFixed(0)} ms, last=${perfLast}${perfErr ? ', error: ' + (perfErr.message || perfErr) : ''}`);
  check('tick on the forming bar <= 3 ms', sane && med <= 3, `${med.toFixed(2)} ms`);
}

// ---------------------------------------------------------------------------
console.log('\n=== summary ===');
console.log('  failures: ' + fails);
console.log(fails === 0 ? '  RESULT: round-9 data feeds accepted' : '  RESULT: round 9 NOT accepted');
process.exit(fails === 0 ? 0 : 1);