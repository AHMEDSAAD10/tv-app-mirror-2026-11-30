// probe-answers.mjs — empirical answers to four questions about the swapped
// engine: custom indicators, fast timeframe switches, symbol switches, and
// incremental (tick) updates that must not recompute the whole history.
import fs from 'node:fs';
import create from './app-local/pinets/pine-engine-facade.js';
import * as engine from './pine-engine/index.js';

const New = create(engine);

function bars(n, seed, base = 100, stepSec = 60, startTime = 1700000000000) {
  let px = base, s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const out = [];
  for (let i = 0; i < n; i++) {
    px += (rnd() - 0.5) * (base * 0.012) + Math.sin(i / 7) * base * 0.002;
    const o = px, c = px + (rnd() - 0.5) * base * 0.008;
    out.push({
      open: o,
      high: Math.max(o, c) + rnd() * base * 0.005,
      low: Math.min(o, c) - rnd() * base * 0.005,
      close: c,
      volume: 1000 + rnd() * 500,
      openTime: startTime + i * stepSec * 1000,
    });
  }
  return out;
}

const now = () => Number(process.hrtime.bigint() / 1000n) / 1000;
const lastOf = (plots, key) => {
  const d = (plots[key] && plots[key].data) || [];
  for (let i = d.length - 1; i >= 0; i--) if (d[i] && Number.isFinite(d[i].value)) return d[i].value;
  return null;
};
const valuesOf = (plots, key) => ((plots[key] && plots[key].data) || []).map((e) => (e ? e.value : null));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------------------------------------------------------------- custom script
const CUSTOM = `//@version=6
indicator("My Custom Osc", overlay=false)

len  = input.int(14, "Length")
src  = input(close, "Source")
mult = input.float(2.0, "Band mult")

fast   = ta.ema(src, 9)
slow   = ta.ema(src, len)
diff   = fast - slow
r      = ta.rsi(src, len)
basis  = ta.sma(src, 20)
dev    = ta.stdev(src, 20)
upper  = basis + mult * dev
lower  = basis - mult * dev

plot(diff,  "Diff",  color=#2962FF)
plot(r,     "RSI",   color=#FF6D00)
plot(upper, "Upper", color=#26A69A)
plot(lower, "Lower", color=#26A69A)
hline(70, "OB")
hline(30, "OS")
bgcolor(r > 70 or r < 30 ? color.new(#FF0000, 90) : na)
plotshape(r > 70, "Overbought", shape.triangleup, location.top, color.red)`;

// JS reference for the same numbers (Wilder RSI, SMA/EMA, stdev)
function reference(bs, len) {
  const cl = bs.map((b) => b.close);
  const ema = (arr, n) => {
    const k = 2 / (n + 1); let out = [], prev = NaN, sum = 0, cnt = 0;
    for (const v of arr) {
      if (Number.isNaN(prev)) { sum += v; cnt++; if (cnt === n) { prev = sum / n; } out.push(prev); continue; }
      prev = k * v + (1 - k) * prev; out.push(prev);
    }
    return out;
  };
  const sma = (arr, n) => arr.map((_, i) => (i < n - 1 ? NaN : arr.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n));
  const ema9 = ema(cl, 9), emaL = ema(cl, len);
  const diff = ema9.map((v, i) => v - emaL[i]);
  const basis = sma(cl, 20);
  const dev = cl.map((_, i) => {
    if (i < 19) return NaN;
    const m = basis[i];
    let s = 0; for (let j = i - 19; j <= i; j++) s += (cl[j] - m) ** 2;
    return Math.sqrt(s / 20);
  });
  const rsi = (() => {
    let g = 0, l = 0, cnt = 0, ag = NaN, al = NaN, out = [];
    for (let i = 0; i < cl.length; i++) {
      if (i === 0) { out.push(NaN); continue; }
      const ch = cl[i] - cl[i - 1];
      const gain = Math.max(ch, 0), loss = Math.max(-ch, 0);
      if (cnt < len - 1) { g += gain; l += loss; cnt++; out.push(NaN); continue; }
      if (cnt === len - 1) { g += gain; l += loss; cnt++; ag = g / len; al = l / len; }
      else { ag = (ag * (len - 1) + gain) / len; al = (al * (len - 1) + loss) / len; }
      out.push(al === 0 ? 100 : ag === 0 ? 0 : 100 - 100 / (1 + ag / al));
    }
    return out;
  })();
  return { diff, rsi, upper: basis.map((b, i) => b + 2 * dev[i]), lower: basis.map((b, i) => b - 2 * dev[i]) };
}

const results = [];
function report(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name.padEnd(46) + ' ' + detail);
}

// ---------------------------------------------- 1. custom indicator
{
  const b = bars(3000, 99);
  const t0 = now();
  let plots = null, err = null;
  try {
    plots = (await new New.PineTS(b, 'LOCAL', '1', b.length).run(new New.Indicator(CUSTOM))).plots;
  } catch (e) { err = String((e && e.message) || e); }
  const ms = now() - t0;
  if (err) { report('custom indicator compiles+runs', false, 'ERR ' + err.slice(0, 90)); }
  else {
    const ref = reference(b, 14);
    const d = Math.abs(lastOf(plots, 'Diff') - ref.diff[ref.diff.length - 1]);
    const r = Math.abs(lastOf(plots, 'RSI') - ref.rsi[ref.rsi.length - 1]);
    const u = Math.abs(lastOf(plots, 'Upper') - ref.upper[ref.upper.length - 1]);
    const chans = Object.keys(plots).filter((k) => k.indexOf('__') !== 0);
    report('custom indicator compiles+runs', true,
      'channels ' + chans.length + ' [' + chans.join(', ') + '] ' + ms.toFixed(0) + ' ms');
    report('custom indicator math vs JS reference', d < 1e-9 && r < 1e-9 && u < 1e-9,
      'diff ' + d.toExponential(2) + ' rsi ' + r.toExponential(2) + ' upper ' + u.toExponential(2));
    results.push({ name: 'custom plots', plots, ms });
  }
}

// ---------------------------------------------- 2. timeframe switch
{
  const tfs = [
    { res: '1', n: 3000, step: 60 },
    { res: '5', n: 1500, step: 300 },
    { res: '60', n: 800, step: 3600 },
    { res: '1D', n: 500, step: 86400 },
  ];
  const runs = [];
  for (let round = 0; round < 3; round++) {
    for (const tf of tfs) {
      const b = bars(tf.n, 99 + tf.step, 100, tf.step);
      const t0 = now();
      const plots = (await new New.PineTS(b, 'LOCAL', tf.res, b.length).run(new New.Indicator(CUSTOM))).plots;
      runs.push({ round, res: tf.res, ms: now() - t0, v: valuesOf(plots, 'RSI') });
    }
  }
  const first = runs.filter((r) => r.round === 0);
  const later = runs.filter((r) => r.round > 0);
  const stable = later.every((r) => same(r.v, first.find((f) => f.res === r.res).v));
  const times = first.map((r) => r.res + '=' + r.ms.toFixed(0) + 'ms').join(' ');
  report('timeframe switch x12 (4 tf x 3 rounds)', stable, times + ' | repeats bit-identical: ' + stable);
  const distinct = new Set(first.map((r) => JSON.stringify(r.v.slice(-5)))).size;
  report('timeframes produce distinct data (no stale mix)', distinct === 4, 'distinct tails: ' + distinct + '/4');
  results.push({ name: 'tf timings', times, stable });
}

// ---------------------------------------------- 3. symbol switch
{
  const syms = [
    { ticker: 'FX:EURUSD', base: 1.0969 },
    { ticker: 'OANDA:XAUUSD', base: 2650 },
    { ticker: 'VANTAGE:NAS100', base: 20500 },
  ];
  const seen = [];
  for (let round = 0; round < 2; round++) {
    for (const s of syms) {
      const b = bars(1200, 7, s.base);
      const t0 = now();
      const plots = (await new New.PineTS(b, s.ticker, '60', b.length).run(new New.Indicator(CUSTOM))).plots;
      seen.push({ round, ticker: s.ticker, ms: now() - t0, v: valuesOf(plots, 'RSI'), upper: lastOf(plots, 'Upper') });
    }
  }
  const r2 = seen.filter((r) => r.round === 1);
  const stable = r2.every((r) => same(r.v, seen.find((x) => x.round === 0 && x.ticker === r.ticker).v));
  const scales = r2.map((r) => r.ticker + ' upper=' + (r.upper == null ? 'null' : r.upper.toFixed(2))).join(' ');
  report('symbol switch x6 (3 symbols x 2 rounds)', stable, scales + ' | repeats bit-identical: ' + stable);
}

// ---------------------------------------------- 4. incremental vs full
{
  const src = `//@version=6
indicator("inc")
plot(ta.rsi(close, 14), "RSI")
plot(ta.ema(close, 50), "EMA")
plot(ta.sma(close, 200), "SMA")`;
  const { compile, ScriptRunner, BarSeries } = engine;
  const compiled = compile(src);

  function measure(N) {
    const data = bars(N, 42, 100, 60);
    const toBar = (b) => ({
      time: Math.floor(b.openTime / 1000), open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume,
    });
    const bs = new BarSeries(data.map(toBar));
    const runner = new ScriptRunner(compiled, { bars: bs });
    // Constructing the runner does not compute; outputs() is the full recompute.
    let t0 = now();
    runner.outputs();
    const fullMs = now() - t0;

    const baseBar = data[N - 1];
    const TICKS = 1500;
    t0 = now();
    for (let t = 0; t < TICKS; t++) {
      const wobble = (t % 8 - 3.5) * 0.01;
      runner.applyBar({
        time: Math.floor(baseBar.openTime / 1000),
        open: baseBar.open, high: baseBar.high + Math.abs(wobble), low: baseBar.low - Math.abs(wobble),
        close: baseBar.close + wobble, volume: baseBar.volume + (t % 5),
      });
    }
    const tickMs = (now() - t0) / TICKS;

    const startT = Math.floor(baseBar.openTime / 1000) + 60;
    let px = baseBar.close;
    const APPEND = 100;
    t0 = now();
    for (let k = 0; k < APPEND; k++) {
      px += Math.sin(k / 3) * 0.3;
      runner.applyBar({ time: startT + k * 60, open: px, high: px + 0.4, low: px - 0.4, close: px + 0.1, volume: 1200 });
    }
    const barMs = (now() - t0) / APPEND;
    return { N, fullMs, tickMs, barMs };
  }

  const small = measure(2000);
  const big = measure(20000);
  const us = (ms) => (ms * 1000).toFixed(2) + ' us';
  const ratio = big.fullMs / big.tickMs;
  report('tick is incremental, not a full recompute', ratio > 50,
    'tick ' + us(big.tickMs) + ' vs full recompute ' + big.fullMs.toFixed(0) + ' ms at 20k bars = 1/' + ratio.toFixed(0));
  report('tick cost does not grow with history', big.tickMs < small.tickMs * 3,
    '2k ' + us(small.tickMs) + ' | 20k ' + us(big.tickMs));
  report('new closed bar cost stays flat', big.barMs < Math.max(small.barMs * 3, 0.0005),
    '2k ' + us(small.barMs) + ' | 20k ' + us(big.barMs));
}

// ---------------------------------------------- 5. streamed end state == one-shot
{
  const HIST = 500, LIVE = 60, TICKS_PER = 4;
  const history = bars(HIST, 11, 1.0969, 60);
  const provider = {
    queue: [],
    getMarketData(ticker, tf, limit, sDate) {
      if (sDate == null) return history.map((b) => ({ ...b }));
      return this.queue.splice(0);
    },
  };
  const pt = new New.PineTS(provider, 'FX:EURUSD', '1', HIST);
  const done = new Promise((resolve) => {
    let lastIdx = -1;
    const h = pt.stream(new New.Indicator(CUSTOM), { live: true, interval: 4 });
    h.on('error', (e) => resolve({ err: String(e && e.message || e) }));
    h.on('data', (ev) => {
      lastIdx = ev.idx;
      if (lastIdx === HIST + LIVE - 1) { h.stop(); resolve({ plots: ev.plots, idx: lastIdx }); }
    });
  });

  // feed LIVE new bars, each with TICKS_PER updates
  let px = history[HIST - 1].close;
  const sent = [];
  for (let k = 0; k < LIVE; k++) {
    px += Math.sin(k / 5) * 0.0012;
    const t = history[HIST - 1].openTime + (k + 1) * 60000;
    for (let q = 0; q < TICKS_PER; q++) {
      const c = px + (q - (TICKS_PER - 1) / 2) * 0.00012;
      const bar = { open: px, high: Math.max(px, c) + 0.00008, low: Math.min(px, c) - 0.00008, close: c, volume: 1000 + q, openTime: t };
      provider.queue.push(bar);
      sent.push(bar);
    }
  }
  const out = await done;
  if (out.err) report('streamed end state == one-shot', false, 'ERR ' + out.err.slice(0, 90));
  else {
    const all = history.concat(sent.filter((b, i) => i % TICKS_PER === TICKS_PER - 1));
    const oneShot = (await new New.PineTS(all, 'FX:EURUSD', '1', all.length).run(new New.Indicator(CUSTOM))).plots;
    const keys = Object.keys(oneShot).filter((k) => k.indexOf('__') !== 0);
    const bad = keys.filter((k) => !same(valuesOf(out.plots, k), valuesOf(oneShot, k)));
    report('streamed end state == one-shot', bad.length === 0,
      'bars ' + all.length + ' | mismatched channels: ' + (bad.length ? bad.join(',') : 'none') + ' | events settled at idx ' + out.idx);
  }
}

// ---------------------------------------------- verdict
const failed = results.filter((r) => r.ok === false);
console.log('\n' + results.filter((r) => r.ok !== undefined).length + ' checks, ' + failed.length + ' failed');
if (failed.length) { console.log('FAILED: ' + failed.map((f) => f.name).join('; ')); process.exit(1); }