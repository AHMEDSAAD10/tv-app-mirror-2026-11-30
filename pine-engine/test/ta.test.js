import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TA_IMPLS } from '../src/ta.js';
import { Site } from '../src/site.js';
import { BarSeries, randomWalk } from '../src/bars.js';

const TRUTHY = v => v === true || (typeof v === 'number' && !Number.isNaN(v) && v !== 0);

// Arg specs: '@close'/'@high'/... read per-bar from bars; an Array is a
// per-bar value series; anything else is a constant.
function argValue(spec, i, bars) {
  if (typeof spec === 'string' && spec[0] === '@') {
    const b = bars[i];
    switch (spec) {
      case '@close': return b.close; case '@open': return b.open;
      case '@high': return b.high; case '@low': return b.low;
      case '@volume': return b.volume; case '@hlc3': return (b.high + b.low + b.close) / 3;
    }
  }
  if (Array.isArray(spec)) return spec[i];
  return spec;
}

// Drive one site over the whole series (one call per bar).
function runSite(name, bars, argSpecs) {
  const impl = TA_IMPLS[name];
  const s = new Site(impl, argSpecs);
  const series = new BarSeries(bars);
  const rt = { bars: series, i: 0, truthy: TRUTHY };
  const out = [];
  for (let i = 0; i < bars.length; i++) {
    rt.i = i;
    s.enter(i);
    out.push(impl.step(rt, s, argSpecs.map(sp => argValue(sp, i, bars))));
  }
  return out;
}

// Drive a site with a tick storm: each bar is appended then perturbed 4
// times (site rollback + re-step). The final series must equal a clean run.
function runSiteTickStorm(name, bars, argSpecs) {
  const impl = TA_IMPLS[name];
  const s = new Site(impl, argSpecs);
  const live = new BarSeries(); // starts empty; bars stream in
  const rt = { bars: live, i: 0, truthy: TRUTHY };
  const out = [];
  const evalArgs = i => argSpecs.map(sp => {
    if (typeof sp === 'string' && sp[0] === '@') {
      const b = live.barAt(i);
      switch (sp) {
        case '@close': return b.close; case '@open': return b.open;
        case '@high': return b.high; case '@low': return b.low;
        case '@volume': return b.volume; case '@hlc3': return (b.high + b.low + b.close) / 3;
      }
    }
    if (Array.isArray(sp)) return sp[i];
    return sp;
  });
  for (let i = 0; i < bars.length; i++) {
    live.appendBar(bars[i]);
    rt.i = i;
    s.enter(i);
    out.push(impl.step(rt, s, evalArgs(i)));
    for (let t = 0; t < 4; t++) {
      const cur = live.barAt(i);
      live.updateBar({
        ...cur,
        close: cur.close + (t + 1) * 0.25 * (i % 2 ? 1 : -1),
        high: cur.high + (t + 1) * 0.25,
        low: cur.low - (t + 1) * 0.25,
        volume: cur.volume + (t + 1) * 10,
      });
      s.rollback();
      out[i] = impl.step(rt, s, evalArgs(i));
    }
    // settle on the true bar value
    live.updateBar(bars[i]);
    s.rollback();
    out[i] = impl.step(rt, s, evalArgs(i));
  }
  return out;
}

function closeEq(vals) { return vals.map((c, i) => ({ time: 3600 * (i + 1), open: c, high: c + 1, low: c - 1, close: c, volume: 100 })); }

// ---------- reference implementations (independent, textbook) ----------
function refSma(v, len) {
  const out = new Array(v.length).fill(NaN);
  for (let i = len - 1; i < v.length; i++) {
    let s = 0, ok = true;
    for (let j = 0; j < len; j++) { const x = v[i - j]; if (Number.isNaN(x)) { ok = false; break; } s += x; }
    if (ok) out[i] = s / len;
  }
  return out;
}
function refRecursive(v, len, alpha) {
  const out = new Array(v.length).fill(NaN);
  let prev = NaN, sum = 0, cnt = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (Number.isNaN(x)) continue; // na freezes the recursion
    cnt++; sum += x;
    if (cnt === len) prev = sum / len;
    else if (cnt > len) prev = alpha * x + (1 - alpha) * prev;
    if (cnt >= len) out[i] = prev;
  }
  return out;
}
const refEma = (v, len) => refRecursive(v, len, 2 / (len + 1));
const refRma = (v, len) => refRecursive(v, len, 1 / len);
function refRsi(v, len) {
  const out = new Array(v.length).fill(NaN);
  let avgG = NaN, avgL = NaN;
  for (let i = len; i < v.length; i++) {
    if (i === len) {
      let sg = 0, sl = 0;
      for (let k = 1; k <= len; k++) { const c = v[k] - v[k - 1]; sg += Math.max(c, 0); sl += Math.max(-c, 0); }
      avgG = sg / len; avgL = sl / len;
    } else {
      const ch = v[i] - v[i - 1];
      avgG = (avgG * (len - 1) + Math.max(ch, 0)) / len;
      avgL = (avgL * (len - 1) + Math.max(-ch, 0)) / len;
    }
    out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  }
  return out;
}
function refStdev(v, len) {
  const out = new Array(v.length).fill(NaN);
  for (let i = len - 1; i < v.length; i++) {
    let s = 0;
    for (let j = 0; j < len; j++) s += v[i - j];
    const mean = s / len;
    let ss = 0;
    for (let j = 0; j < len; j++) { const d = v[i - j] - mean; ss += d * d; }
    out[i] = Math.sqrt(ss / len);
  }
  return out;
}
function refWma(v, len) {
  const out = new Array(v.length).fill(NaN);
  const denom = len * (len + 1) / 2;
  for (let i = len - 1; i < v.length; i++) {
    let num = 0;
    for (let j = 0; j < len; j++) num += (len - j) * v[i - j];
    out[i] = num / denom;
  }
  return out;
}
function refTrs(bars) {
  return bars.map((b, i) => i === 0 ? b.high - b.low :
    Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)));
}
function refStoch(bars, len) {
  const out = new Array(bars.length).fill(NaN);
  for (let i = len - 1; i < bars.length; i++) {
    let hh = -Infinity, ll = Infinity;
    for (let j = 0; j < len; j++) { hh = Math.max(hh, bars[i - j].high); ll = Math.min(ll, bars[i - j].low); }
    out[i] = hh === ll ? NaN : 100 * (bars[i].close - ll) / (hh - ll);
  }
  return out;
}

const approx = (a, b, eps = 1e-9) => {
  if (Number.isNaN(a) && Number.isNaN(b)) return true;
  if (Number.isNaN(a) !== Number.isNaN(b)) return false;
  return Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));
};
function assertApproxList(actual, expected, msg, eps = 1e-9) {
  for (let i = 0; i < expected.length; i++) {
    if (!approx(actual[i], expected[i], eps)) {
      assert.fail(`${msg}: index ${i}: got ${actual[i]}, expected ${expected[i]}`);
    }
  }
}

// ---------- tests ----------
const bars = randomWalk({ count: 300, seed: 7, start: 100, vol: 2 });
const closes = bars.map(b => b.close);

test('ta.sma matches reference', () => {
  assertApproxList(runSite('ta.sma', bars, ['@close', 20]), refSma(closes, 20), 'sma20');
  assertApproxList(runSite('ta.sma', bars, ['@close', 1]), closes, 'sma1');
});

test('ta.ema / ta.rma match references', () => {
  assertApproxList(runSite('ta.ema', bars, ['@close', 20]), refEma(closes, 20), 'ema20');
  assertApproxList(runSite('ta.rma', bars, ['@close', 20]), refRma(closes, 20), 'rma20');
  assertApproxList(runSite('ta.ema', bars, ['@close', 1]), closes, 'ema1');
});

test('ta.wma matches reference', () => {
  assertApproxList(runSite('ta.wma', bars, ['@close', 10]), refWma(closes, 10), 'wma10');
});

test('ta.rsi matches Wilder reference', () => {
  assertApproxList(runSite('ta.rsi', bars, ['@close', 14]), refRsi(closes, 14), 'rsi14');
  assertApproxList(runSite('ta.rsi', bars, ['@close', 2]), refRsi(closes, 2), 'rsi2');
});

test('ta.stdev matches population reference', () => {
  assertApproxList(runSite('ta.stdev', bars, ['@close', 20, true]), refStdev(closes, 20), 'stdev20', 1e-7);
});

test('ta.atr matches Wilder reference', () => {
  assertApproxList(runSite('ta.atr', bars, [14]), refRma(refTrs(bars), 14), 'atr14');
});

test('ta.stoch matches reference', () => {
  assertApproxList(runSite('ta.stoch', bars, ['@close', '@high', '@low', 14]), refStoch(bars, 14), 'stoch14');
});

test('ta.macd: macd/signal/hist match composed references', () => {
  const got = runSite('ta.macd', bars, ['@close', 12, 26, 9]);
  const emaF = refEma(closes, 12), emaS = refEma(closes, 26);
  const macd = closes.map((_, i) => Number.isNaN(emaF[i]) || Number.isNaN(emaS[i]) ? NaN : emaF[i] - emaS[i]);
  const sig = refEma(macd, 9);
  for (let i = 0; i < closes.length; i++) {
    const [m, s, h] = got[i];
    assert.ok(approx(m, macd[i]), `macd[${i}] ${m} vs ${macd[i]}`);
    assert.ok(approx(s, sig[i]), `signal[${i}] ${s} vs ${sig[i]}`);
    assert.ok(approx(h, Number.isNaN(macd[i]) || Number.isNaN(sig[i]) ? NaN : macd[i] - sig[i]), `hist[${i}]`);
  }
});

test('ta.crossover / crossunder basics', () => {
  const s1 = [1, 2, 3, 2, 1, 5], s2 = [2, 2, 2, 2, 2, 2];
  const bs = closeEq(s1);
  assert.deepEqual(runSite('ta.crossover', bs, [s1, s2]), [false, false, true, false, false, true]);
  assert.deepEqual(runSite('ta.crossunder', bs, [s1, s2]), [false, false, false, false, true, false]);
});

test('ta.highest / lowest / highestbars', () => {
  const vals = [3, 1, 4, 1, 5, 9, 2, 6];
  const bs = closeEq(vals);
  assert.deepEqual(runSite('ta.highest', bs, [vals, 3]).map(x => Number.isNaN(x) ? NaN : x), [NaN, NaN, 4, 4, 5, 9, 9, 9]);
  assert.deepEqual(runSite('ta.lowest', bs, [vals, 3]).map(x => Number.isNaN(x) ? NaN : x), [NaN, NaN, 1, 1, 1, 1, 2, 2]);
  assert.deepEqual(runSite('ta.highestbars', bs, [vals, 3]).map(x => Number.isNaN(x) ? NaN : x), [NaN, NaN, 0, -1, 0, 0, -1, -2]);
});

test('ta.change / mom / roc', () => {
  const vals = [10, 11, 12, 10, 13];
  const bs = closeEq(vals);
  assert.deepEqual(runSite('ta.change', bs, [vals]).map(x => Number.isNaN(x) ? NaN : x), [NaN, 1, 1, -2, 3]);
  assert.deepEqual(runSite('ta.roc', bs, [vals, 1]).map(x => Number.isNaN(x) ? NaN : x), [NaN, 10, 100 / 11, -200 / 12, 30]);
});

test('ta.cum and ta.vwap', () => {
  const vals = [10, 11, 12];
  const bs = closeEq(vals); // volume 100 each
  assert.deepEqual(runSite('ta.cum', bs, [vals]), [10, 21, 33]);
  assert.deepEqual(runSite('ta.vwap', bs, [vals]), [10, 10.5, 11]);
});

test('ta.barssince / valuewhen', () => {
  const cond = [true, false, false, true, false];
  const vals = [1, 2, 3, 4, 5];
  const bs = closeEq(vals);
  assert.deepEqual(runSite('ta.barssince', bs, [cond]).map(x => Number.isNaN(x) ? NaN : x), [0, 1, 2, 0, 1]);
  assert.deepEqual(runSite('ta.valuewhen', bs, [cond, vals, 0]).map(x => Number.isNaN(x) ? NaN : x), [1, 1, 1, 4, 4]);
  assert.deepEqual(runSite('ta.valuewhen', bs, [cond, vals, 1]).map(x => Number.isNaN(x) ? NaN : x), [NaN, NaN, NaN, 1, 1]);
});

test('ta.supertrend: tuple, finite after warmup, direction flips', () => {
  const out = runSite('ta.supertrend', bars, [3, 10]);
  let finiteCount = 0, flips = 0;
  for (let i = 0; i < out.length; i++) {
    const [st, dir] = out[i];
    assert.ok(dir === 1 || dir === -1);
    if (!Number.isNaN(st)) finiteCount++;
    if (i > 0 && !Number.isNaN(out[i - 1][0]) && !Number.isNaN(st) && out[i][1] !== out[i - 1][1]) flips++;
  }
  assert.ok(finiteCount > bars.length - 30, 'supertrend defined after ATR(10) seed');
  assert.ok(flips > 0, 'has flips');
});

test('ta.dmi: tuple ranges', () => {
  const out = runSite('ta.dmi', bars, [14, 14]);
  let n = 0;
  for (const [dp, dm, adx] of out) {
    if (!Number.isNaN(adx)) { n++; assert.ok(dp >= 0 && dp <= 100 && dm >= 0 && dm <= 100 && adx >= 0 && adx <= 100); }
  }
  assert.ok(n > bars.length - 60, 'adx defined after seed');
});

test('ta.sar: outside bar range, both sides used', () => {
  const out = runSite('ta.sar', bars, [0.02, 0.02, 0.2]);
  let below = 0, above = 0;
  for (let i = 1; i < out.length; i++) {
    if (Number.isNaN(out[i])) continue;
    assert.ok(out[i] >= bars[i].high || out[i] <= bars[i].low,
      `sar ${out[i].toFixed(3)} inside bar range [${bars[i].low.toFixed(3)}, ${bars[i].high.toFixed(3)}] at ${i}`);
    if (out[i] >= bars[i].high) above++; else below++;
  }
  assert.ok(above > 0 && below > 0, 'both sides used');
});

test('ta.pivothigh / pivotlow confirm right bars late', () => {
  const vals = [1, 2, 3, 4, 3, 2, 1, 2, 3, 4, 5];
  const bs = closeEq(vals);
  const ph = runSite('ta.pivothigh', bs, [vals, 2, 2]);
  assert.deepEqual(ph.map(x => Number.isNaN(x) ? NaN : x), [NaN, NaN, NaN, NaN, NaN, 4, NaN, NaN, NaN, NaN, NaN]);
  const pl = runSite('ta.pivotlow', bs, [vals, 2, 2]);
  assert.deepEqual(pl.map(x => Number.isNaN(x) ? NaN : x), [NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, 1, NaN, NaN]);
});

test('ta.swma and ta.alma sanity', () => {
  const vals = [1, 2, 3, 4, 5];
  const bs = closeEq(vals);
  const sw = runSite('ta.swma', bs, [vals]);
  // symmetric weights: (src[3]*1 + src[2]*2 + src[1]*2 + src[0]*1) / 6
  assert.ok(approx(sw[4], (2 + 2 * 3 + 2 * 4 + 5) / 6));
  const al = runSite('ta.alma', bs, [vals, 5, 0.85, 6]);
  assert.ok(Number.isFinite(al[4]));
});

test('ta.linreg: straight line fit', () => {
  const vals = [1, 2, 3, 4, 5, 6, 7];
  const bs = closeEq(vals);
  assertApproxList(runSite('ta.linreg', bs, [vals, 5, 0]).slice(4), vals.slice(4), 'linreg');
  assert.ok(approx(runSite('ta.linreg', bs, [vals, 5, 2])[6], 5));
});

test('ta.cci and ta.mfi sanity', () => {
  const cci = runSite('ta.cci', bars, ['@hlc3', 20]);
  assert.ok(cci.some(x => !Number.isNaN(x)));
  const mfi = runSite('ta.mfi', bars, [14]);
  assert.ok(mfi.every(x => Number.isNaN(x) || (x >= 0 && x <= 100)));
  assert.ok(mfi.slice(20).every(x => !Number.isNaN(x)));
});

// ---------- rollback equivalence (tick storms) ----------
function tickStormEq(name, argSpecs, eps = 1e-9) {
  const full = runSite(name, bars, argSpecs);
  const live = runSiteTickStorm(name, bars, argSpecs);
  for (let i = 0; i < full.length; i++) {
    const a = full[i], b = live[i];
    if (Array.isArray(a)) {
      for (let k = 0; k < a.length; k++) assert.ok(approx(a[k], b[k], eps), `${name}[${i}][${k}] full=${a[k]} live=${b[k]}`);
    } else assert.ok(approx(a, b, eps), `${name}[${i}] full=${a} live=${b}`);
  }
}

test('rollback equivalence: ta.rsi under tick storm', () => { tickStormEq('ta.rsi', ['@close', 14]); });
test('rollback equivalence: ta.macd under tick storm', () => { tickStormEq('ta.macd', ['@close', 12, 26, 9]); });
test('rollback equivalence: ta.stoch under tick storm', () => { tickStormEq('ta.stoch', ['@close', '@high', '@low', 14]); });
test('rollback equivalence: ta.supertrend under tick storm', () => { tickStormEq('ta.supertrend', [3, 10]); });
test('rollback equivalence: ta.sar under tick storm', () => { tickStormEq('ta.sar', [0.02, 0.02, 0.2]); });
test('rollback equivalence: ta.atr under tick storm', () => { tickStormEq('ta.atr', [14]); });
test('rollback equivalence: ta.stdev under tick storm', () => { tickStormEq('ta.stdev', ['@close', 20, true], 1e-7); });
test('rollback equivalence: ta.dmi under tick storm', () => { tickStormEq('ta.dmi', [14, 14]); });
test('rollback equivalence: ta.hma under tick storm', () => { tickStormEq('ta.hma', ['@close', 9]); });
test('rollback equivalence: ta.correlation under tick storm', () => { tickStormEq('ta.correlation', ['@close', '@open', 10]); });
