// Tier 2 acceptance suite (spec §8.2) — local [] history, the new ta.*
// functions vs independent references, generic array constructors, maps,
// and tick-storm equivalence for all of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, ScriptRunner, randomWalk } from '../index.js';

const bars = randomWalk({ count: 200, seed: 23, start: 100, vol: 1.5 });
const closes = bars.map(b => b.close);
const approx = (a, b, eps = 1e-9) => (Number.isNaN(a) && Number.isNaN(b)) ||
  (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b)));
const run = (src) => new ScriptRunner(compile(src), { bars });

// ---------- references ----------
function refWindow(v, len, fn) {
  const out = new Array(v.length).fill(NaN);
  for (let i = len - 1; i < v.length; i++) {
    const w = [];
    for (let j = 0; j < len; j++) { const x = v[i - j]; if (Number.isNaN(x)) { w.ok = false; break; } w.push(x); }
    if (w.ok === false) continue;
    out[i] = fn(w);
  }
  return out;
}
const refSma = (v, len) => refWindow(v, len, w => w.reduce((a, b) => a + b, 0) / len);
const refStdev = (v, len) => refWindow(v, len, w => {
  const m = w.reduce((a, b) => a + b, 0) / len;
  return Math.sqrt(w.reduce((a, b) => a + (b - m) * (b - m), 0) / len);
});
function refRecursive(v, len, alpha) {
  const out = new Array(v.length).fill(NaN);
  let prev = NaN, sum = 0, cnt = 0;
  for (let i = 0; i < v.length; i++) {
    cnt++; sum += v[i];
    if (cnt === len) prev = sum / len;
    else if (cnt > len) prev = alpha * v[i] + (1 - alpha) * prev;
    if (cnt >= len) out[i] = prev;
  }
  return out;
}
const refEma = (v, len) => refRecursive(v, len, 2 / (len + 1));
function listEq(got, ref, msg, eps = 1e-9) {
  assert.equal(got.length, ref.length, msg + ' length');
  for (let i = 0; i < ref.length; i++) {
    assert.ok(approx(got[i], ref[i], eps), `${msg}[${i}]: got ${got[i]}, ref ${ref[i]}`);
  }
}

// ---------- D2.1 local [] history ----------
test('D2.1: local history inside a function equals the global equivalent', () => {
  const r = run(`//@version=5
indicator("T")
f() =>
    y = close
    y[1]
g = close
plot(f())
plot(g[1])
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const a = r.plotValues(0).toArray();
  const b = r.plotValues(1).toArray();
  for (let i = 0; i < bars.length; i++) {
    const expect = i >= 1 ? closes[i - 1] : NaN;
    assert.ok(approx(a[i], expect), `f()[${i}] ${a[i]}`);
    assert.ok(approx(b[i], expect), `g[${i}] ${b[i]}`);
  }
});
test('D2.1: local history with a param, combined with var', () => {
  const r = run(`//@version=5
indicator("T")
f(src) =>
    prev = src[1]
    prev
plot(f(high))
h2 = high
plot(h2[1])
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const a = r.plotValues(0).toArray();
  const b = r.plotValues(1).toArray();
  for (let i = 1; i < bars.length; i++) {
    assert.ok(approx(a[i], bars[i - 1].high), `param[${i}]`);
    assert.ok(approx(b[i], bars[i - 1].high), `global[${i}]`);
  }
  assert.ok(Number.isNaN(a[0]));
});
test('D2.1: local declared in an if-block keeps per-bar history', () => {
  const r = run(`//@version=5
indicator("T")
if close > open
    y = close
    y := y + 1
    plot(y[1], "prevY")
plot(close)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const prevY = r.outputs().find(o => o.title === 'prevY');
  // y is only defined on bull bars; y[1] on bull bar i is the previous bar's
  // close+1 if bar i-1 was bull too, else na (never written)
  for (let i = 1; i < bars.length; i++) {
    const bull = closes[i] > bars[i].open;
    if (!bull) continue;
    const prevBull = closes[i - 1] > bars[i - 1].open;
    const expect = prevBull ? closes[i - 1] + 1 : NaN;
    assert.ok(approx(prevY.values.get(i), expect), `prevY[${i}] ${prevY.values.get(i)} vs ${expect}`);
  }
});
test('D2.1: local history survives tick rollback (storm == full)', () => {
  const src = `//@version=5
indicator("T")
f() =>
    y = close
    y[1]
plot(f())
plot(ta.sma(close, 5)[1])
`;
  const full = new ScriptRunner(compile(src), { bars });
  const streamed = new ScriptRunner(compile(src), { bars: [] });
  for (const b of bars) {
    streamed.onBar({ ...b });
    for (let t = 0; t < 3; t++) streamed.onTick({ ...b, close: b.close + (t + 1) * 0.2 });
    streamed.onTick({ ...b });
  }
  for (let k = 0; k < 2; k++) {
    const a = full.outputs()[k].values.toArray();
    const c = streamed.outputs()[k].values.toArray();
    listEq(c, a, `local-hist plot${k}`);
  }
});
test('D2.1: loop shadowing — history read of the loop-visible name', () => {
  const r = run(`//@version=5
indicator("T")
x = 0.0
for i = 0 to 2
    x := x + close
plot(x)
y = close
plot(y[2])
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const acc = r.plotValues(0).toArray();
  for (let i = 0; i < bars.length; i++) assert.ok(approx(acc[i], 3 * closes[i]));
});

// ---------- D2.2 new ta.* functions vs references ----------
test('D2.2: ta.bb tuple matches sma ± mult·stdev', () => {
  const r = run(`//@version=5
indicator("T")
[m, u, l] = ta.bb(close, 20, 2.0)
plot(m, "m")
plot(u, "u")
plot(l, "l")
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const mid = refSma(closes, 20), dev = refStdev(closes, 20);
  const gm = r.plotValues('m').toArray(), gu = r.plotValues('u').toArray(), gl = r.plotValues('l').toArray();
  for (let i = 0; i < closes.length; i++) {
    assert.ok(approx(gm[i], mid[i]), `m[${i}]`);
    assert.ok(approx(gu[i], Number.isNaN(mid[i]) ? NaN : mid[i] + 2 * dev[i]), `u[${i}]`);
    assert.ok(approx(gl[i], Number.isNaN(mid[i]) ? NaN : mid[i] - 2 * dev[i]), `l[${i}]`);
  }
});
test('D2.2: ta.bbw matches (u-l)/m', () => {
  const r = run(`//@version=5
indicator("T")
w = ta.bbw(close, 20, 2.0)
plot(w)
`);
  const mid = refSma(closes, 20), dev = refStdev(closes, 20);
  const got = r.plotValues(0).toArray();
  for (let i = 0; i < closes.length; i++) {
    const expect = Number.isNaN(mid[i]) || mid[i] === 0 ? NaN : (4 * dev[i]) / mid[i];
    assert.ok(approx(got[i], expect), `bbw[${i}] ${got[i]} vs ${expect}`);
  }
});
test('D2.2: ta.kc matches ema(hlc3) ± mult·ema(tr)', () => {
  const r = run(`//@version=5
indicator("T")
[b, u, l] = ta.kc(20, 2.0)
plot(b, "b")
plot(u, "u")
plot(l, "l")
`);
  const hlc3 = bars.map(x => (x.high + x.low + x.close) / 3);
  const trs = bars.map((x, i) => i === 0 ? x.high - x.low :
    Math.max(x.high - x.low, Math.abs(x.high - bars[i - 1].close), Math.abs(x.low - bars[i - 1].close)));
  const basis = refEma(hlc3, 20), range = refEma(trs, 20);
  const gb = r.plotValues('b').toArray(), gu = r.plotValues('u').toArray(), gl = r.plotValues('l').toArray();
  for (let i = 0; i < closes.length; i++) {
    assert.ok(approx(gb[i], basis[i]), `kc.b[${i}]`);
    assert.ok(approx(gu[i], Number.isNaN(basis[i]) ? NaN : basis[i] + 2 * range[i]), `kc.u[${i}]`);
    assert.ok(approx(gl[i], Number.isNaN(basis[i]) ? NaN : basis[i] - 2 * range[i]), `kc.l[${i}]`);
  }
});
test('D2.2: ta.dc matches highest/lowest windows', () => {
  const r = run(`//@version=5
indicator("T")
[u, l, m] = ta.dc(10)
plot(u, "u")
plot(l, "l")
plot(m, "m")
`);
  const gu = r.plotValues('u').toArray(), gl = r.plotValues('l').toArray(), gm = r.plotValues('m').toArray();
  for (let i = 9; i < bars.length; i++) {
    let hh = -Infinity, ll = Infinity;
    for (let j = 0; j < 10; j++) { hh = Math.max(hh, bars[i - j].high); ll = Math.min(ll, bars[i - j].low); }
    assert.ok(approx(gu[i], hh), `dc.u[${i}]`);
    assert.ok(approx(gl[i], ll), `dc.l[${i}]`);
    assert.ok(approx(gm[i], (hh + ll) / 2), `dc.m[${i}]`);
  }
});
test('D2.2: ta.obv matches cumulative signed volume', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.obv)
`);
  let total = 0;
  const ref = bars.map((b, i) => {
    const vol = Number.isNaN(b.volume) ? 0 : b.volume;
    if (i > 0) total += b.close > bars[i - 1].close ? vol : b.close < bars[i - 1].close ? -vol : 0;
    return total;
  });
  listEq(r.plotValues(0).toArray(), ref, 'obv');
});
test('D2.2: ta.pvt matches cumulative pct-change volume', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.pvt)
`);
  let total = 0;
  const ref = bars.map((b, i) => {
    if (i > 0 && bars[i - 1].close !== 0) {
      total += ((b.close - bars[i - 1].close) / bars[i - 1].close) * (Number.isNaN(b.volume) ? 0 : b.volume);
    }
    return total;
  });
  listEq(r.plotValues(0).toArray(), ref, 'pvt');
});
test('D2.2: ta.wpr matches -100·(hh-c)/(hh-ll)', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.wpr(14))
`);
  const got = r.plotValues(0).toArray();
  for (let i = 13; i < bars.length; i++) {
    let hh = -Infinity, ll = Infinity;
    for (let j = 0; j < 14; j++) { hh = Math.max(hh, bars[i - j].high); ll = Math.min(ll, bars[i - j].low); }
    assert.ok(approx(got[i], -100 * (hh - closes[i]) / (hh - ll)), `wpr[${i}]`);
  }
});
test('D2.2: ta.ao matches sma(hl2,5) - sma(hl2,34)', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.ao(5, 34))
`);
  const hl2 = bars.map(b => (b.high + b.low) / 2);
  const f = refSma(hl2, 5), s = refSma(hl2, 34);
  const got = r.plotValues(0).toArray();
  for (let i = 0; i < bars.length; i++) {
    assert.ok(approx(got[i], Number.isNaN(f[i]) || Number.isNaN(s[i]) ? NaN : f[i] - s[i]), `ao[${i}]`);
  }
});
test('D2.2: ta.cmo matches 100·(su-sd)/(su+sd)', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.cmo(9))
`);
  const len = 9;
  const got = r.plotValues(0).toArray();
  for (let i = len; i < bars.length; i++) {
    let su = 0, sd = 0;
    for (let j = 0; j < len; j++) {
      const ch = closes[i - j] - closes[i - j - 1];
      su += Math.max(ch, 0);
      sd += Math.max(-ch, 0);
    }
    assert.ok(approx(got[i], su + sd === 0 ? 0 : 100 * (su - sd) / (su + sd)), `cmo[${i}]`);
  }
});
test('D2.2: ta.tsi matches double-EMA ratio', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.tsi(25, 13))
`);
  const long = 25, short = 13;
  const alpha = 2 / (short + 1), alphaL = 2 / (long + 1);
  // EMA that skips na inputs entirely (matches recCalc's freeze semantics)
  const emaSkip = (v, len, a) => {
    const out = new Array(v.length).fill(NaN);
    let prev = NaN, sum = 0, cnt = 0;
    for (let i = 0; i < v.length; i++) {
      const x = v[i];
      if (Number.isNaN(x)) { out[i] = NaN; continue; }
      cnt++; sum += x;
      if (cnt === len) prev = sum / len;
      else if (cnt > len) prev = a * x + (1 - a) * prev;
      out[i] = cnt >= len ? prev : NaN;
    }
    return out;
  };
  const mom = closes.map((c, i) => i === 0 ? NaN : c - closes[i - 1]);
  const momAbs = mom.map(v => Number.isNaN(v) ? NaN : Math.abs(v));
  const e1 = emaSkip(mom, short, alpha);
  const e2 = emaSkip(momAbs, short, alpha);
  const n = emaSkip(e1, long, alphaL);
  const d = emaSkip(e2, long, alphaL);
  const got = r.plotValues(0).toArray();
  for (let i = 0; i < bars.length; i++) {
    const expect = Number.isNaN(n[i]) || Number.isNaN(d[i]) || d[i] === 0 ? NaN : 100 * n[i] / d[i];
    assert.ok(approx(got[i], expect, 1e-9), `tsi[${i}] ${got[i]} vs ${expect}`);
  }
});
test('D2.2: ta.uo matches the standard Ultimate Oscillator', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.uo(7, 14, 28))
`);
  const bp = [], tr = [];
  for (let i = 0; i < bars.length; i++) {
    const pc = i > 0 ? bars[i - 1].close : bars[i].close;
    bp.push(bars[i].close - Math.min(bars[i].low, pc));
    tr.push(Math.max(bars[i].high - bars[i].low, Math.abs(bars[i].high - pc), Math.abs(bars[i].low - pc)));
  }
  const sum = (arr, i, len) => { let s = 0; for (let j = 0; j < len; j++) s += arr[i - j]; return s; };
  const got = r.plotValues(0).toArray();
  for (let i = 27; i < bars.length; i++) {
    const a = sum(bp, i, 7) / sum(tr, i, 7);
    const b = sum(bp, i, 14) / sum(tr, i, 14);
    const c = sum(bp, i, 28) / sum(tr, i, 28);
    const expect = 100 * (4 * a + 2 * b + c) / 7;
    assert.ok(approx(got[i], expect, 1e-9), `uo[${i}] ${got[i]} vs ${expect}`);
  }
});
test('D2.2: ta.cog matches -Σ(v·(j+1))/Σv', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.cog(close, 10))
`);
  const len = 10;
  const got = r.plotValues(0).toArray();
  for (let i = len - 1; i < bars.length; i++) {
    let num = 0, den = 0;
    for (let j = 0; j < len; j++) { const v = closes[i - len + 1 + j]; num += v * (j + 1); den += v; }
    assert.ok(approx(got[i], -num / den), `cog[${i}]`);
  }
});
test('D2.2: ta.mode returns the most frequent window value', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.mode(close, 5))
`);
  const len = 5;
  const got = r.plotValues(0).toArray();
  for (let i = len - 1; i < bars.length; i++) {
    const w = [];
    for (let j = 0; j < len; j++) w.push(closes[i - j]);
    w.sort((a, b) => a - b);
    let best = NaN, bestCount = 0, cur = w[0], curCount = 0;
    for (const v of w) {
      if (v === cur) curCount++; else { cur = v; curCount = 1; }
      if (curCount > bestCount) { bestCount = curCount; best = cur; }
    }
    assert.ok(approx(got[i], best), `mode[${i}]`);
  }
});
test('D2.2: ta.percentile_* match sorted-window references', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.percentile_linear_interpolation(close, 20, 60), "li")
plot(ta.percentile_nearest_rank(close, 20, 60), "nr")
`);
  const len = 20, pct = 60;
  const li = r.plotValues('li').toArray(), nr = r.plotValues('nr').toArray();
  for (let i = len - 1; i < bars.length; i++) {
    const w = [];
    for (let j = 0; j < len; j++) w.push(closes[i - j]);
    w.sort((a, b) => a - b);
    const rank = (pct / 100) * (len - 1);
    const lo = Math.floor(rank), hi = Math.ceil(rank);
    assert.ok(approx(li[i], w[lo] + (w[hi] - w[lo]) * (rank - lo)), `li[${i}]`);
    const idx = Math.min(len - 1, Math.max(0, Math.ceil((pct / 100) * len) - 1));
    assert.ok(approx(nr[i], w[idx]), `nr[${i}]`);
  }
});
test('D2.2: ta.min/max/sum rolling windows', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.min(close, 10), "min")
plot(ta.max(close, 10), "max")
plot(ta.sum(close, 10), "sum")
`);
  const mn = r.plotValues('min').toArray(), mx = r.plotValues('max').toArray(), sm = r.plotValues('sum').toArray();
  for (let i = 9; i < bars.length; i++) {
    let lo = Infinity, hi = -Infinity, s = 0;
    for (let j = 0; j < 10; j++) { const v = closes[i - j]; lo = Math.min(lo, v); hi = Math.max(hi, v); s += v; }
    assert.ok(approx(mn[i], lo), `min[${i}]`);
    assert.ok(approx(mx[i], hi), `max[${i}]`);
    assert.ok(approx(sm[i], s), `sum[${i}]`);
  }
});
test('D2.2: ta.aroon matches 100·(len-offset)/len', () => {
  const r = run(`//@version=5
indicator("T")
[up, dn] = ta.aroon(14)
plot(up, "up")
plot(dn, "dn")
`);
  const len = 14;
  const up = r.plotValues('up').toArray(), dn = r.plotValues('dn').toArray();
  for (let i = len; i < bars.length; i++) {
    let hBest = -Infinity, hOff = 0, lBest = Infinity, lOff = 0;
    for (let j = 0; j <= len; j++) {
      if (bars[i - j].high > hBest) { hBest = bars[i - j].high; hOff = j; }
      if (bars[i - j].low < lBest) { lBest = bars[i - j].low; lOff = j; }
    }
    assert.ok(approx(up[i], 100 * (len - hOff) / len), `aroon.up[${i}] ${up[i]} vs ${100 * (len - hOff) / len}`);
    assert.ok(approx(dn[i], 100 * (len - lOff) / len), `aroon.dn[${i}]`);
  }
});
test('D2.2: ta.pivot_point_levels traditional from previous day H/L/C', () => {
  // hourly bars aligned to a Monday 00:00 UTC
  const t0 = 1700006400;
  const local = [];
  let p = 100, s = 7;
  const rand = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 0x100000000; };
  for (let i = 0; i < 24 * 5; i++) {
    const o = p, h = o + 1 + rand(), l = o - 1 - rand(), c = l + (h - l) * rand();
    p = c;
    local.push({ time: t0 + i * 3600, open: o, high: Math.max(h, o, c), low: Math.min(l, o, c), close: c, volume: 100 });
  }
  const r = new ScriptRunner(compile(`//@version=5
indicator("T")
[pp, r1, s1, r2, s2, r3, s3] = ta.pivot_point_levels("traditional", "D")
plot(pp, "pp")
plot(r1, "r1")
plot(s1, "s1")
plot(r2, "r2")
plot(s2, "s2")
plot(r3, "r3")
plot(s3, "s3")
`), { bars: local });
  assert.ok(!r.error(), r.error() && r.error().message);
  // aggregate days
  const days = [];
  for (const b of local) {
    const d = Math.floor((b.time - t0) / 86400);
    if (days[d] === undefined) days[d] = { h: b.high, l: b.low, c: b.close };
    else { days[d].h = Math.max(days[d].h, b.high); days[d].l = Math.min(days[d].l, b.low); days[d].c = b.close; }
  }
  const pp = r.plotValues('pp').toArray(), r1 = r.plotValues('r1').toArray(), s1 = r.plotValues('s1').toArray();
  const r2 = r.plotValues('r2').toArray(), s2 = r.plotValues('s2').toArray();
  const r3 = r.plotValues('r3').toArray(), s3 = r.plotValues('s3').toArray();
  for (let i = 0; i < local.length; i++) {
    const d = Math.floor((local[i].time - t0) / 86400);
    if (d === 0) {
      for (const arr of [pp, r1, s1, r2, s2, r3, s3]) assert.ok(Number.isNaN(arr[i]), `day0 na at ${i}`);
      continue;
    }
    const h = days[d - 1].h, l = days[d - 1].l, c = days[d - 1].c;
    const P = (h + l + c) / 3;
    assert.ok(approx(pp[i], P), `pp[${i}]`);
    assert.ok(approx(r1[i], 2 * P - l), `r1[${i}]`);
    assert.ok(approx(s1[i], 2 * P - h), `s1[${i}]`);
    assert.ok(approx(r2[i], P + (h - l)), `r2[${i}]`);
    assert.ok(approx(s2[i], P - (h - l)), `s2[${i}]`);
    assert.ok(approx(r3[i], h + 2 * (P - l)), `r3[${i}]`);
    assert.ok(approx(s3[i], l - 2 * (h - P)), `s3[${i}]`);
  }
});
test('D2.2: new ta functions survive tick storms (streaming == full)', () => {
  const src = `//@version=5
indicator("T")
plot(ta.bb(close, 20, 2.0)[0]? 0.0 : 0.0, display=display.none)
[m, u, l] = ta.bb(close, 20, 2.0)
plot(m, "m")
plot(ta.wpr(14), "wpr")
plot(ta.cmo(9), "cmo")
plot(ta.uo(7, 14, 28), "uo")
plot(ta.aroon(14)[0]? 0.0 : 0.0, display=display.none)
[aup, adn] = ta.aroon(14)
plot(aup, "aup")
plot(ta.obv, "obv")
plot(ta.tsi(25, 13), "tsi")
`;
  const full = new ScriptRunner(compile(src), { bars });
  const streamed = new ScriptRunner(compile(src), { bars: [] });
  for (const b of bars) {
    streamed.onBar({ ...b });
    for (let t = 0; t < 3; t++) streamed.onTick({ ...b, close: b.close + (t + 1) * 0.25, high: b.high + 0.2, low: b.low - 0.2 });
    streamed.onTick({ ...b });
  }
  for (let k = 0; k < full.outputs().length; k++) {
    const a = full.outputs()[k].values.toArray();
    const c = streamed.outputs()[k].values.toArray();
    for (let i = 0; i < a.length; i++) assert.ok(approx(a[i], c[i], 1e-9), `plot ${full.outputs()[k].title}[${i}]: ${a[i]} vs ${c[i]}`);
  }
});

// ---------- D2.3 generics, D2.5 maps ----------
test('D2.3: array.new<T>() generic constructor', () => {
  const r = run(`//@version=5
indicator("T")
a = array.new<float>(3, 0.0)
a.push(1.5)
plot(array.get(a, 0) + array.get(a, 3))
plot(array.size(a) + 0.0)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(approx(r.plotValues(0).toArray()[0], 1.5));
  assert.equal(r.plotValues(1).toArray()[0], 4);
});
test('D2.3: nested generics array.new<array<float>>()', () => {
  const r = run(`//@version=5
indicator("T")
outer = array.new<array<float>>(2)
inner = array.new_float(0)
array.push(inner, close)
array.set(outer, 0, inner)
plot(array.get(array.get(outer, 0), 0))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(r.plotValues(0).toArray().every((v, i) => approx(v, closes[i])));
});
test('D2.3: comparisons still parse after generic support', () => {
  const r = run(`//@version=5
indicator("T")
x = close < open
y = 2 < 3
plot(x and y ? 1 : 0)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(r.plotValues(0).toArray().every((v, i) => v === (closes[i] < bars[i].open ? 1 : 0)));
});
test('D2.5: map.* put/get/remove/iterate', () => {
  const r = run(`//@version=5
indicator("T")
m = map.new<string, float>()
map.put(m, "a", 1.5)
map.put(m, "b", 2.5)
sz = map.size(m)
av = map.get(m, "a")
has = map.contains(m, "b")
map.remove(m, "b")
sz2 = map.size(m)
ks = map.keys(m)
plot(sz + av + (has ? 10 : 0) + sz2 * 0.0 + ks.size())
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(approx(r.plotValues(0).toArray()[0], 2 + 1.5 + 10 + 1));
});
test('D2.5: map rollback — tick storm equals full run', () => {
  const src = `//@version=5
indicator("T")
var m = map.new<string, float>()
if barstate.isfirst
    map.put(m, "count", 0.0)
v = map.get(m, "count")
map.put(m, "count", v + 1)
plot(map.get(m, "count"))
`;
  const full = new ScriptRunner(compile(src), { bars });
  const streamed = new ScriptRunner(compile(src), { bars: [] });
  for (const b of bars) {
    streamed.onBar({ ...b });
    for (let t = 0; t < 3; t++) streamed.onTick({ ...b, close: b.close + 1 });
    streamed.onTick({ ...b });
  }
  listEq(streamed.plotValues(0).toArray(), full.plotValues(0).toArray(), 'map-rollback');
});

test('D2.5 regression: var array mutated across bars survives tick storms', () => {
  const src = `//@version=5
indicator("T")
var a = array.new_float(0)
if barstate.isfirst
    array.push(a, 0.0)
array.push(a, 1.0)
plot(array.size(a) + 0.0)
`;
  const full = new ScriptRunner(compile(src), { bars });
  const streamed = new ScriptRunner(compile(src), { bars: [] });
  for (const b of bars) {
    streamed.onBar({ ...b });
    for (let t = 0; t < 3; t++) streamed.onTick({ ...b, close: b.close + 1 });
    streamed.onTick({ ...b });
  }
  listEq(streamed.plotValues(0).toArray(), full.plotValues(0).toArray(), 'var-array-rollback');
});
