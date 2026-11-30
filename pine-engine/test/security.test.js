import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, ScriptRunner, BarSeries, randomWalk } from '../index.js';

// Hourly bars; request.security("D") aggregates them into daily buckets.
// t0 = a Monday 00:00 UTC so day/week boundaries are clean.
const T0 = 1700006400; // 2023-11-13 00:00 UTC (Monday)
const bars = [];
{
  let price = 100;
  let s = 42;
  const rand = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 0x100000000; };
  for (let i = 0; i < 24 * 40; i++) { // 40 days of hourly bars
    const o = price;
    const h = o + 1 + 2 * rand();
    const l = o - 1 - 2 * rand();
    const c = l + (h - l) * rand();
    price = c;
    bars.push({ time: T0 + i * 3600, open: o, high: Math.max(h, o, c), low: Math.min(l, o, c), close: c, volume: 500 + 1000 * rand() });
  }
}

function dailyRef(fn) {
  // aggregate hourly bars -> daily, run fn per day
  const days = [];
  for (const b of bars) {
    const d = Math.floor((b.time - T0) / 86400);
    if (days[d] === undefined) days[d] = { time: T0 + d * 86400, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
    else {
      const x = days[d];
      x.high = Math.max(x.high, b.high);
      x.low = Math.min(x.low, b.low);
      x.close = b.close;
      x.volume += b.volume;
    }
  }
  return fn(days);
}

const approx = (a, b, eps = 1e-9) => (Number.isNaN(a) && Number.isNaN(b)) ||
  (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b)));

test('request.security: daily close on hourly chart (non-repainting)', () => {
  const src = `//@version=5
indicator("HTF")
d = request.security(syminfo.tickerid, "D", close)
plot(d, "DailyClose")
`;
  const script = compile(src);
  const runner = new ScriptRunner(script, { bars, config: { tickerid: 'TEST:SYM', resolution: '60' } });
  const got = runner.plotValues('DailyClose').toArray();

  // reference: with lookahead_off, bar i shows the last CLOSED day's close:
  // bars of day k (the first hourly bar included) show day k-1's close.
  const daily = dailyRef(days => days.map(x => x.close));
  for (let i = 0; i < bars.length; i++) {
    const d = Math.floor((bars[i].time - T0) / 86400);
    const expect = d > 0 ? daily[d - 1] : NaN;
    assert.ok(approx(got[i], expect), `bar ${i} (day ${d}): got ${got[i]}, expected ${expect}`);
  }
});

test('request.security: daily sma over aggregated closes', () => {
  const src = `//@version=5
indicator("HTF SMA")
d = request.security(syminfo.tickerid, "D", ta.sma(close, 3))
plot(d, "DailySMA3")
`;
  const script = compile(src);
  const runner = new ScriptRunner(script, { bars, config: { tickerid: 'TEST:SYM', resolution: '60' } });
  const got = runner.plotValues('DailySMA3').toArray();
  const dailySma = dailyRef(days => {
    const out = [];
    for (let k = 0; k < days.length; k++) {
      if (k < 2) { out[k] = NaN; continue; }
      out[k] = (days[k].close + days[k - 1].close + days[k - 2].close) / 3;
    }
    return out;
  });
  for (let i = 0; i < bars.length; i++) {
    const d = Math.floor((bars[i].time - T0) / 86400);
    const expect = d > 0 ? dailySma[d - 1] : NaN; // last closed day's sma
    assert.ok(approx(got[i], expect), `bar ${i} (day ${d}): got ${got[i]}, expected ${expect}`);
  }
});

test('request.security: close[1] idiom (confirmed daily value)', () => {
  const src = `//@version=5
indicator("HTF confirmed")
d = request.security(syminfo.tickerid, "D", close[1])
plot(d, "PrevClose")
`;
  const script = compile(src);
  const runner = new ScriptRunner(script, { bars, config: { tickerid: 'TEST:SYM', resolution: '60' } });
  const got = runner.plotValues('PrevClose').toArray();
  const daily = dailyRef(days => days.map(x => x.close));
  for (let i = 0; i < bars.length; i++) {
    const d = Math.floor((bars[i].time - T0) / 86400);
    // close[1] evaluated on the daily context: the closed day's PREVIOUS close
    const expect = d > 1 ? daily[d - 2] : NaN;
    assert.ok(approx(got[i], expect), `bar ${i} (day ${d}): got ${got[i]}, expected ${expect}`);
  }
});

test('request.security: tick storm equals full recompute', () => {
  const src = `//@version=5
indicator("HTF live")
d = request.security(syminfo.tickerid, "D", close)
s = request.security(syminfo.tickerid, "D", ta.sma(close, 5))
plot(d, "DailyClose")
plot(s, "DailySMA")
`;
  const script = compile(src);
  const full = new ScriptRunner(script, { bars, config: { tickerid: 'TEST:SYM', resolution: '60' } });
  const fullOut = full.outputsSnapshot();

  const streamed = new ScriptRunner(script, { bars: [], config: { tickerid: 'TEST:SYM', resolution: '60' } });
  for (let i = 0; i < bars.length; i++) {
    streamed.onBar({ ...bars[i] });
    for (let t = 0; t < 3; t++) {
      const cur = bars[i];
      streamed.onTick({ ...cur, close: cur.close + (t + 1) * 0.2, high: cur.high + 0.2 * (t + 1), low: cur.low - 0.2 * (t + 1) });
    }
    streamed.onTick({ ...bars[i] });
  }
  const streamOut = streamed.outputsSnapshot();
  assert.equal(streamOut.length, fullOut.length);
  for (let k = 0; k < fullOut.length; k++) {
    assert.equal(fullOut[k].title, streamOut[k].title);
    const a = fullOut[k].values, b = streamOut[k].values;
    assert.equal(a.length, b.length, `plot ${fullOut[k].title} length`);
    for (let i = 0; i < a.length; i++) {
      assert.ok(approx(a[i], b[i]), `plot ${fullOut[k].title}[${i}]: full=${a[i]} streamed=${b[i]}`);
    }
  }
});

test('request.security: input values are usable inside the expression', () => {
  const src = `//@version=5
indicator("HTF input")
len = input.int(3, "Daily Length")
d = request.security(syminfo.tickerid, "D", ta.sma(close, len))
plot(d, "DailySMA")
`;
  const script = compile(src);
  const runner = new ScriptRunner(script, { bars, inputs: { 'Daily Length': 5 }, config: { tickerid: 'TEST:SYM', resolution: '60' } });
  const got = runner.plotValues('DailySMA').toArray();
  const dailySma5 = dailyRef(days => {
    const out = [];
    for (let k = 0; k < days.length; k++) {
      if (k < 4) { out[k] = NaN; continue; }
      let s = 0;
      for (let j = 0; j < 5; j++) s += days[k - j].close;
      out[k] = s / 5;
    }
    return out;
  });
  for (let i = 0; i < bars.length; i++) {
    const d = Math.floor((bars[i].time - T0) / 86400);
    const expect = d > 0 ? dailySma5[d - 1] : NaN;
    assert.ok(approx(got[i], expect), `bar ${i}: got ${got[i]}, expected ${expect}`);
  }
});

test('request.security: na without a feed (D3.2), na on lower tf too (round 9 R1)', () => {
  const s1 = compile(`//@version=5
indicator("X")
d = request.security("OTHER:SYM", "D", close)
plot(d)
`);
  const r1 = new ScriptRunner(s1, { bars, config: { tickerid: 'TEST:SYM', resolution: '60' } });
  // round 4: cross-symbol without a feed is na, not an error
  assert.ok(!r1.error(), r1.error() && r1.error().message);
  assert.ok(r1.plotValues(0).toArray().every(x => Number.isNaN(x)));

  // round 9 (R1.1/R1.2): a lower timeframe no longer throws — without an
  // intrabar feed every value of the request is na, never a throw
  const s2 = compile(`//@version=5
indicator("X")
d = request.security(syminfo.tickerid, "5", close)
plot(d)
`);
  const r2 = new ScriptRunner(s2, { bars, config: { tickerid: 'TEST:SYM', resolution: '60' } });
  assert.ok(!r2.error(), r2.error() && r2.error().message);
  assert.ok(r2.plotValues(0).toArray().every(x => Number.isNaN(x)));
});

test('request.security: user functions run as variants; globals read the main context (S5 v2)', () => {
  // S5 v2 (round 4): pure user functions run as variants; globals — var
  // globals included — are read from the main context at call time (Pine
  // semantics); history refs resolve against the main timeline. Writing a
  // global from the security context stays rejected.
  assert.doesNotThrow(() => compile(`//@version=5
indicator("X")
f(x) => x * 2
d = request.security(syminfo.tickerid, "D", f(close))
plot(d)
`));
  assert.doesNotThrow(() => compile(`//@version=5
indicator("X")
myGlobal = 5
d = request.security(syminfo.tickerid, "D", myGlobal[1])
plot(d)
`));
  assert.doesNotThrow(() => compile(`//@version=5
indicator("X")
var float g = 1.0
f(x) => x * g
d = request.security(syminfo.tickerid, "D", f(close))
plot(d)
`));
  const r = new ScriptRunner(compile(`//@version=5
indicator("X")
var float g = 1.0
f(x) => x * g
d = request.security(syminfo.tickerid, "D", f(close))
plot(d)
`), { bars: bars.slice(), config: { tickerid: 'TEST:SYM', resolution: '60' } });
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.throws(() => compile(`//@version=5
indicator("X")
g2 = 0.0
f(x) =>
    g2 := x
    g2
d = request.security(syminfo.tickerid, "D", f(close))
plot(d)
`), /Cannot assign global 'g2' inside request\.security/);
});
