// Round-2 acceptance suite (PINE-ENGINE-V2-DELTA.md §4) — every fix's
// "Tests:" requirement: NA-sentinel coercion at read boundaries, arity
// overloads, fill/hline argument surface, variable-style builtins,
// ta.rci vs an independent reference, ticker.*, input.text_area,
// timeframe.change, request.earnings injection, security-scope capture,
// and tick-storm equivalence for all of the new state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, ScriptRunner, randomWalk, IMPLS, CONSTS } from '../index.js';

const bars = randomWalk({ count: 200, seed: 23, start: 100, vol: 1.5, t0: 1700000000, step: 60 });
const B = i => bars[i];
const approx = (a, b, eps = 1e-9) => (Number.isNaN(a) && Number.isNaN(b)) ||
  (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b)));
const run = (src, opts = {}) => new ScriptRunner(compile(src), Object.assign({ bars }, opts));
const vals = (r, idx = 0) => r.plotValues(idx).toArray();

// ---------- R1: na sentinel must never reach user arithmetic ----------
test('R1: global = call result, [1] on bar 0 is NaN in arithmetic (no TypeError)', () => {
  const r = run(`//@version=5
indicator("T")
ao = ta.sma(close, 3)
d  = ao - ao[1]
plot(d)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const v = vals(r);
  assert.ok(Number.isNaN(v[0]));
  assert.ok(Number.isFinite(v[5]));
});
test('R1: global = close, [1] arithmetic on bar 0 is NaN', () => {
  const r = run(`//@version=5
indicator("T")
ao = close
d = ao - ao[1]
plot(d)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(Number.isNaN(vals(r)[0]));
  assert.ok(approx(vals(r)[10], B(10).close - B(9).close));
});
test('R1: nz(ao[1]) and ao[1] == ao[1] see NaN, not the sentinel', () => {
  const r = run(`//@version=5
indicator("T")
ao = ta.sma(close, 3)
plot(nz(ao[1]))
plot(ao[1] == ao[1] ? 1 : 0)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.equal(vals(r)[0], 0);            // nz -> 0 on bar 0
  assert.equal(vals(r, 1)[0], 0);         // NaN == NaN is false
  assert.equal(vals(r, 1)[10], 1);        // a real value equals itself
});
test('R1: sentinel-free values inside math.* and comparisons', () => {
  const r = run(`//@version=5
indicator("T")
ao = ta.sma(close, 3)
plot(math.abs(ao[1]))
plot(ao[1] > 0 ? 1 : 0)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(Number.isNaN(vals(r)[0]));
  assert.equal(vals(r, 1)[0], 0);
});
test('R1: array.get out of range and map.get missing coerce to NaN in arithmetic', () => {
  const r = run(`//@version=5
indicator("T")
a = array.new_float(3, 0.0)
e = array.new_float(0)
m = map.new<string, float>()
plot(array.get(a, 99) + 1)
plot(map.get(m, "zz") * 2)
plot(array.last(e))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(Number.isNaN(vals(r)[5]));
  assert.ok(Number.isNaN(vals(r, 1)[5]));
  assert.ok(Number.isNaN(vals(r, 2)[0]));
});

// ---------- R2: ta.change / ta.mom 1-arg form ----------
const refChange = (v, len) => v.map((x, i) => (i - len >= 0 && !Number.isNaN(x) ? x - v[i - len] : NaN));
test('R2: ta.change(close) equals close - close[1]', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.change(close))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const ref = refChange(bars.map(b => b.close), 1), v = vals(r);
  for (let i = 0; i < bars.length; i++) assert.ok(approx(v[i], ref[i]), `bar ${i}: ${v[i]} vs ${ref[i]}`);
});
test('R2: ta.change(close, 2) and ta.mom(close)', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.change(close, 2))
plot(ta.mom(close))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const ref2 = refChange(bars.map(b => b.close), 2), ref1 = refChange(bars.map(b => b.close), 1);
  const v2 = vals(r), v1 = vals(r, 1);
  for (let i = 0; i < bars.length; i++) {
    assert.ok(approx(v2[i], ref2[i]));
    assert.ok(approx(v1[i], ref1[i]));
  }
});
test('R2: ta.change(close) inside a loop keeps one site per call location', () => {
  const r = run(`//@version=5
indicator("T")
s = 0.0
for i = 1 to 3
    s := s + ta.change(close)
plot(s)
plot(ta.change(close))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const ref = refChange(bars.map(b => b.close), 1), single = vals(r, 1);
  for (let i = 1; i < bars.length; i++) {
    // three reads of the same site on one bar are one bar's change each,
    // then re-entered (site restores state) — so the sum is 3x the change
    assert.ok(approx(vals(r)[i], 3 * ref[i]), `bar ${i}: ${vals(r)[i]} vs ${3 * ref[i]}`);
    assert.ok(approx(single[i], ref[i]));
  }
});
test('R2 audit: defaulted-arg overloads compile (bb/kc/linreg/alma/ao/tsi/uo/ppl/supertrend/sar/valuewhen)', () => {
  const r = run(`//@version=5
indicator("T")
[b1, b2, b3] = ta.bb(close, 20)
[k1, k2, k3] = ta.kc(20)
plot(ta.linreg(close, 9))
plot(ta.alma(close, 9))
plot(ta.ao())
plot(ta.tsi())
plot(ta.uo())
[p1, p2, p3] = ta.pivot_point_levels()
[st, tr] = ta.supertrend()
plot(ta.valuewhen(close > open, close))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
});

// ---------- R3: pivot 2-arg overload ----------
test('R3: ta.pivothigh(5,5) equals ta.pivothigh(high,5,5); pivotlow with low', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.pivothigh(5, 5))
plot(ta.pivothigh(high, 5, 5))
plot(ta.pivotlow(5, 5))
plot(ta.pivotlow(low, 5, 5))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  for (const [a, b] of [[0, 1], [2, 3]]) {
    const va = vals(r, a), vb = vals(r, b);
    for (let i = 0; i < bars.length; i++) assert.ok(approx(va[i], vb[i]), `bar ${i}`);
  }
});

// ---------- R4: fill / hline argument surface ----------
const fillOutputs = r => r.outputs().filter(o => o.kind === 'fill');
test('R4: fill accepts editable, show_last, fillgaps, display, visible, title', () => {
  const r = run(`//@version=5
indicator("T")
p1 = plot(close)
p2 = plot(open)
fill(p1, p2, editable=false, show_last=10, fillgaps=true, display=display.none, visible=false, title="F")
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const f = fillOutputs(r)[0];
  assert.equal(f.title, 'F');
  assert.equal(f.editable, false);
  assert.equal(f.show_last, 10);
  assert.equal(f.fillgaps, true);
  assert.equal(f.display, CONSTS['display.none']);
  assert.equal(f.visible, false);
  assert.equal(f.colors.length, bars.length);
});
test('R4: fill gradient form (top_color/bottom_color) emits per-bar color arrays', () => {
  const r = run(`//@version=5
indicator("T")
p1 = plot(close)
p2 = plot(open)
fill(p1, p2, top_color=color.red, bottom_color=color.blue)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const f = fillOutputs(r)[0];
  // single band documents top_color as the alias of color
  assert.ok(f.colors.toArray().every(v => v === CONSTS['color.red']));
  assert.ok(f.topColors.toArray().every(v => v === CONSTS['color.red']));
  assert.ok(f.bottomColors.toArray().every(v => v === CONSTS['color.blue']));
  assert.equal(f.topColors.length, bars.length);
  assert.equal(f.bottomColors.length, bars.length);
  // snapshot form exposes the gradient arrays too
  const snap = r.outputsSnapshot().filter(o => o.kind === 'fill')[0];
  assert.equal(snap.topColors.length, bars.length);
  assert.equal(snap.bottomColors.length, bars.length);
});
test('R4: hline accepts display (and keeps its existing params)', () => {
  const r = run(`//@version=5
indicator("T")
hline(70, "L", color= color.red, linestyle=hline.style_dashed, linewidth=2, editable=false, display=display.none)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const h = r.outputs().filter(o => o.kind === 'hline')[0];
  assert.equal(h.value, 70);
  assert.equal(h.display, CONSTS['display.none']);
  assert.equal(h.linestyle, CONSTS['hline.style_dashed']);
  assert.equal(h.editable, false);
});

// ---------- R5/R6: variable-style builtins ----------
test('R5: ta.accdist matches the reference formula', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.accdist)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  let total = 0;
  const ref = bars.map(b => {
    if (b.high !== b.low) total += ((b.close - b.low) - (b.high - b.close)) / (b.high - b.low) * b.volume;
    return total;
  });
  const v = vals(r);
  for (let i = 0; i < bars.length; i++) assert.ok(approx(v[i], ref[i]), `bar ${i}: ${v[i]} vs ${ref[i]}`);
});
const refIndex = (gt) => {
  // 1-based seed: the built-in "Positive/Negative volume index" scripts plot
  // ta.pvi * 1000, so the primitive itself is a ratio starting at 1.
  let v = 1;
  return bars.map((b, i) => {
    if (i > 0 && (gt ? b.volume > bars[i - 1].volume : b.volume < bars[i - 1].volume)) {
      v *= 1 + (b.close - bars[i - 1].close) / bars[i - 1].close;
    }
    return v;
  });
};
test('R5: ta.nvi and ta.pvi match their references', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.nvi)
plot(ta.pvi)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const refN = refIndex(false), refP = refIndex(true);
  const vn = vals(r), vp = vals(r, 1);
  for (let i = 0; i < bars.length; i++) {
    assert.ok(approx(vn[i], refN[i]), `nvi bar ${i}: ${vn[i]} vs ${refN[i]}`);
    assert.ok(approx(vp[i], refP[i]), `pvi bar ${i}: ${vp[i]} vs ${refP[i]}`);
  }
});
test('R5: ta.wad and ta.pvol match their references', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.wad)
plot(ta.pvol)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  let wad = 0;
  const refW = bars.map((b, i) => {
    if (i > 0) {
      if (b.close > bars[i - 1].close) wad += b.close - Math.min(b.low, bars[i - 1].close);
      else if (b.close < bars[i - 1].close) wad += b.close - Math.max(b.high, bars[i - 1].close);
    }
    return wad;
  });
  const refP = bars.map((b, i) => (i === 0 ? NaN : (b.close - bars[i - 1].close) / bars[i - 1].close * b.volume));
  const vw = vals(r), vp = vals(r, 1);
  for (let i = 0; i < bars.length; i++) {
    assert.ok(approx(vw[i], refW[i]), `wad bar ${i}`);
    assert.ok(approx(vp[i], refP[i]), `pvol bar ${i}: ${vp[i]} vs ${refP[i]}`);
  }
});
test('R6: bare ta.tr equals ta.tr(true) — previous close on bar 0', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.tr)
plot(ta.tr(true))
plot(ta.tr(false))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const bare = vals(r), t = vals(r, 1), f = vals(r, 2);
  assert.ok(approx(bare[0], bars[0].high - bars[0].low)); // handle_na form
  assert.ok(Number.isNaN(f[0]));                           // explicit false -> na on bar 0
  for (let i = 0; i < bars.length; i++) assert.ok(approx(bare[i], t[i]), `bar ${i}`);
});

// ---------- R7: ta.rci vs an independent reference ----------
function refRci(v, len) {
  const out = new Array(v.length).fill(NaN);
  for (let i = len - 1; i < v.length; i++) {
    const w = v.slice(i - len + 1, i + 1); // oldest -> newest
    // ranks by counting (ascending, 0-based, average ties)
    const rank = w.map(x => {
      let less = 0, eq = 0;
      for (const y of w) { if (y < x) less++; else if (y === x) eq++; }
      return less + (eq - 1) / 2;
    });
    // Pearson, centered form — different algebra than the engine's raw-sum version
    const mx = rank.reduce((a, b) => a + b, 0) / len;
    const my = (len - 1) / 2;
    let sxy = 0, sxx = 0, syy = 0;
    for (let k = 0; k < len; k++) {
      const dx = rank[k] - mx, dy = k - my;
      sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
    }
    out[i] = sxx > 0 && syy > 0 ? 100 * sxy / Math.sqrt(sxx * syy) : NaN;
  }
  return out;
}
test('R7: ta.rci(close, 9) matches the reference (ascending ranks, average ties, x100)', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.rci(close, 9))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const ref = refRci(bars.map(b => b.close), 9), v = vals(r);
  for (let i = 0; i < bars.length; i++) assert.ok(approx(v[i], ref[i]), `bar ${i}: ${v[i]} vs ${ref[i]}`);
});
test('R7: ta.rci extremes — monotonic window is +100 / -100; all-equal is na', () => {
  const rising = Array.from({ length: 20 }, (_, i) => ({ time: 1700000000 + i * 60, open: i, high: i + 1, low: i - 1, close: i, volume: 100 }));
  const r1 = new ScriptRunner(compile(`//@version=5
indicator("T")
plot(ta.rci(close, 9))
`), { bars: rising });
  const v1 = r1.plotValues(0).toArray();
  assert.equal(v1[19], 100);
  const falling = rising.map(b => ({ ...b, close: 100 - b.close }));
  const r2 = new ScriptRunner(compile(`//@version=5
indicator("T")
plot(ta.rci(close, 9))
`), { bars: falling });
  assert.equal(r2.plotValues(0).toArray()[19], -100);
  const flat = Array.from({ length: 20 }, (_, i) => ({ time: 1700000000 + i * 60, open: 5, high: 5, low: 5, close: 5, volume: 1 }));
  const r3 = new ScriptRunner(compile(`//@version=5
indicator("T")
plot(ta.rci(close, 9))
`), { bars: flat });
  assert.ok(Number.isNaN(r3.plotValues(0).toArray()[19])); // rank variance zero -> na
});
test('R7: ta.rci ties use average ranks (TV doc example 10,12,15,12 -> 0,1.5,3,1.5)', () => {
  const seq = [10, 12, 15, 12, 10, 12, 15, 12];
  const tb = Array.from({ length: 30 }, (_, i) => ({ time: 1700000000 + i * 60, open: 1, high: 2, low: 0, close: seq[i % seq.length], volume: 1 }));
  const r = new ScriptRunner(compile(`//@version=5
indicator("T")
plot(ta.rci(close, 4))
`), { bars: tb });
  const ref = refRci(tb.map(b => b.close), 4), v = r.plotValues(0).toArray();
  for (let i = 0; i < tb.length; i++) assert.ok(approx(v[i], ref[i]), `bar ${i}: ${v[i]} vs ${ref[i]}`);
});

// ---------- R8: ticker.* + input.symbol ----------
test('R8: ticker.* string transforms', () => {
  const call = (name, args) => IMPLS[name].step(null, args);
  assert.equal(call('ticker.new', ['NASDAQ', 'AAPL']), 'NASDAQ:AAPL');
  assert.equal(call('ticker.new', ['', 'AAPL']), 'AAPL');
  assert.equal(call('ticker.heikinashi', ['NASDAQ:AAPL']), 'H_A:NASDAQ:AAPL');
  assert.equal(call('ticker.renko', ['NASDAQ:AAPL']), 'R_A:NASDAQ:AAPL');
  assert.equal(call('ticker.standard', ['H_A:NASDAQ:AAPL']), 'NASDAQ:AAPL');
  assert.equal(call('ticker.standard', ['R_A:NASDAQ:AAPL']), 'NASDAQ:AAPL');
  assert.equal(call('ticker.modify', ['NASDAQ:AAPL']), 'NASDAQ:AAPL');
  assert.equal(call('ticker.inherit', ['NASDAQ:AAPL']), 'NASDAQ:AAPL');
  assert.equal(call('ticker.tostring', ['NASDAQ:AAPL']), 'NASDAQ:AAPL');
});
test('R8: ticker.* usable in scripts (namespace resolves)', () => {
  const r = run(`//@version=5
indicator("T")
m = ticker.modify(syminfo.tickerid)
plot(str.length(m) > 0 ? 1 : 0)
plot(str.contains(ticker.standard(ticker.heikinashi("NASDAQ:AAPL")), "NASDAQ:AAPL") ? 1 : 0)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every(v => v === 1));
  assert.ok(vals(r, 1).every(v => v === 1));
});
test('R8: input.symbol with named args (confirm/display) and usable value', () => {
  const r = run(`//@version=5
indicator("T")
s = input.symbol("GOOG", "Symbol", confirm=true)
t = input.symbol("AAPL", "Sym2", tooltip="tip", inline="i", group="g")
plot(str.length(s))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every(v => v === 4));
  const specs = r.inputSpecs();
  assert.equal(specs[0].kind, 'symbol');
  assert.equal(specs[1].defval, 'AAPL');
});

// ---------- R10: input.text_area ----------
test('R10: input.text_area is a string input recording multiline: true', () => {
  const r = run(`//@version=5
indicator("T")
t = input.text_area("note text", "Notes")
plot(str.length(t))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every(v => v === 9));
  const spec = r.inputSpecs()[0];
  assert.equal(spec.kind, 'text_area');
  assert.equal(spec.defval, 'note text');
  assert.equal(spec.multiline, true);
  assert.equal(spec.title, 'Notes');
});

// ---------- R11: timeframe.change + request.earnings ----------
test('R11: timeframe.change(res) is true on the first bar of a new res period', () => {
  const r = run(`//@version=5
indicator("T")
plot(timeframe.change("60") ? 1 : 0)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const v = vals(r);
  // reference: hourly buckets over 1-minute bars (t0 not hour-aligned)
  const ref = bars.map((b, i) => {
    const cur = Math.floor(b.time / 3600);
    const prev = i > 0 ? Math.floor(bars[i - 1].time / 3600) : null;
    return prev === null || cur !== prev ? 1 : 0;
  });
  for (let i = 0; i < bars.length; i++) assert.equal(v[i], ref[i], `bar ${i}`);
  assert.equal(v[0], 1); // first bar counts as a period start
});
test('R11: request.earnings.* is na without a feed, provided via config.fundamentals', () => {
  const src = `//@version=5
indicator("T")
plot(request.earnings.morning)
`;
  const r = run(src);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every(v => Number.isNaN(v)));
  const r2 = run(src, { config: { fundamentals: { earnings: { morning: 1.25 } } } });
  assert.ok(!r2.error(), r2.error() && r2.error().message);
  assert.ok(vals(r2).every(v => v === 1.25));
});
// round 9 (R4): the call form works off the same feed — na without one (the
// round-8 message "needs a fundamentals feed" is gone with UNSUPPORTED)
test('R11: request.earnings() (the function) is na without a feed, the value with one', () => {
  const src = `//@version=5
indicator("T")
plot(request.earnings(syminfo.tickerid, "morning"))
`;
  const r = run(src);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every(v => Number.isNaN(v)));
  const r2 = run(src, { config: { fundamentals: { earnings: { morning: 1.25 } } } });
  assert.ok(!r2.error(), r2.error() && r2.error().message);
  assert.ok(vals(r2).every(v => v === 1.25));
});

// ---------- R13/R14: parameters visible inside request.security ----------
test('R13: a function parameter flows into the security expression (capture)', () => {
  const r = run(`//@version=5
indicator("T")
f(src) => request.security(syminfo.tickerid, timeframe.period, src)
plot(f(close))
`, { config: { resolution: '1' } });
  assert.ok(!r.error(), r.error() && r.error().message);
  const v = vals(r);
  assert.ok(v.slice(2).every(x => Number.isFinite(x)));
});
test('R14: a parameter literally named "source" resolves (not a builtin)', () => {
  const r = run(`//@version=5
indicator("T")
f(source) => request.security(syminfo.tickerid, timeframe.period, source)
plot(f(open))
`, { config: { resolution: '1' } });
  assert.ok(!r.error(), r.error() && r.error().message);
  const v = vals(r);
  assert.ok(v.slice(2).every(x => Number.isFinite(x)));
});
test('R13 v2 (round 4): cross-symbol request.security is na without a feed, values with one (D3.2)', () => {
  // D3.2: no feed -> the request degrades to na (missing data is na, never
  // invented); with config.symbolBars injected the values flow through
  const r = run(`//@version=5
indicator("T")
ratio(t1, t2, source) =>
    request.security(t1, timeframe.period, source) / request.security(t2, timeframe.period, source)
plot(ratio("USI:ADVN.NY", "USI:DECL.NY", close))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every(x => Number.isNaN(x)), 'no feed: all values na');

  const bars2 = randomWalk({ count: 60, seed: 11, start: 100, vol: 1, t0: 1700006400, step: 3600 });
  const feed = randomWalk({ count: 30, seed: 12, start: 40, vol: 1, t0: 1700006400, step: 3600 });
  const s = compile(`//@version=5
indicator("T")
d = request.security("USI:ADVN.NY", timeframe.period, close)
plot(d)
`);
  const r2 = new ScriptRunner(s, { bars: bars2, config: { tickerid: 'TEST:SYM', resolution: '60', symbolBars: () => feed } });
  assert.ok(!r2.error(), r2.error() && r2.error().message);
  const v2 = r2.plotValues(0).toArray();
  assert.ok(v2.slice(25).every(x => Number.isFinite(x)), 'with a feed: finite values');
  assert.ok(Math.abs(v2[59] - feed[28].close) < 1e-9, 'value is the other symbol close (last closed feed bar)');
});
test('R13 v2: locals are captured; [] history inside security reads the main timeline (round 4)', () => {
  const r = run(`//@version=5
indicator("T")
g(t) =>
    x = t * 2
    request.security(syminfo.tickerid, timeframe.period, x)
plot(g(close))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  // S5 v2: history references now resolve against the main context's
  // committed history — compiled, not rejected
  assert.doesNotThrow(() => compile(`//@version=5
indicator("T")
f(src) => request.security(syminfo.tickerid, timeframe.period, src[1])
plot(f(close))
`));
  const r2 = run(`//@version=5
indicator("T")
myGlobal = close
d = request.security(syminfo.tickerid, timeframe.period, myGlobal[1])
plot(d)
`);
  assert.ok(!r2.error(), r2.error() && r2.error().message);
});
// ---------- round-2 state survives tick storms (invariant A on new sites) ----------
function stormEqualsOneShot(src, opts = {}) {
  const full = new ScriptRunner(compile(src), Object.assign({ bars }, opts));
  if (full.error()) return { ok: false, why: full.error().message };
  const fullOut = full.outputsSnapshot();
  const len = bars.length;
  const stream = new ScriptRunner(compile(src), { bars: bars.slice(0, 1), config: opts.config });
  for (let i = 1; i < len - 1; i++) stream.onBar({ ...bars[i] });
  // 4 perturbed ticks on the forming bar, then a restoring tick
  const last = bars[len - 1];
  stream.onBar({ ...last });
  for (const t of [-0.7, 0.3, 1.1, -0.2]) {
    stream.onTick({ ...last, close: last.close + t, high: last.high + Math.abs(t), low: last.low - Math.abs(t) });
  }
  stream.onTick({ ...last });
  if (stream.error()) return { ok: false, why: stream.error().message };
  const streamOut = stream.outputsSnapshot();
  if (streamOut.length !== fullOut.length) return { ok: false, why: 'output count differs' };
  for (let k = 0; k < fullOut.length; k++) {
    const a = fullOut[k], b = streamOut[k];
    for (const key of ['values', 'colors', 'topColors', 'bottomColors']) {
      if (!a[key]) continue;
      for (let i = 0; i < len; i++) {
        const x = a[key][i], y = b[key][i];
        const same = (Number.isNaN(x) && Number.isNaN(y)) || x === y;
        if (!same) return { ok: false, why: `output ${k}.${key}[${i}]: ${x} vs ${y}` };
      }
    }
  }
  return { ok: true };
}
test('tick storms: round-2 features are bit-identical to one-shot', () => {
  const cases = [
    [`indicator("T")\nplot(ta.rci(close, 9))\nplot(ta.accdist)\nplot(ta.nvi)\nplot(ta.tr)`, {}],
    [`indicator("T")\ns = 0.0\nfor i = 1 to 3\n    s := s + ta.change(close)\nplot(s)\nplot(ta.pivothigh(5, 5))`, {}],
    [`indicator("T")\np1 = plot(close)\np2 = plot(open)\nfill(p1, p2, top_color=color.red, bottom_color=color.blue)\nplot(timeframe.change("60") ? 1 : 0)`, {}],
    [`indicator("T")\nplot(request.earnings.morning)`, { config: { fundamentals: { earnings: { morning: 2 } } } }],
  ];
  for (const [src, opts] of cases) {
    const res = stormEqualsOneShot(src, opts);
    assert.ok(res.ok, res.why);
  }
});
