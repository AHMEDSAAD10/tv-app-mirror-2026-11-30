// Round-4 features: library imports (D3.3), user-defined types and methods
// (D2.6), chart.point, polyline drawings, matrix algebra (D2.4), cross-symbol
// request.security with an injectable feed (D3.2), tuple-valued security
// expressions, short-circuit and/or, and the dense checkpoint ladder (D4.1).
//
// The recurring theme: every feature carries state, and that state must roll
// back exactly — tick storms stay bit-identical to one-shot, and
// truncate(n) equals a from-scratch run.

import { test } from 'node:test';
import assert from 'node:assert';
import { compile, ScriptRunner, randomWalk } from '../index.js';

const bars = randomWalk({ count: 400, seed: 4, start: 100, vol: 1.5, t0: 1700006400, step: 3600 });
const cfg = { tickerid: 'TEST:SYM', resolution: '60' };

function run(src, opts = {}) {
  return new ScriptRunner(compile(src), { bars: bars.slice(), config: { ...cfg, ...opts } });
}

function snapshot(r) {
  return JSON.stringify(r.outputsSnapshot().map(o => {
    const s = { kind: o.kind, drawing: o.drawing };
    for (const k of ['values', 'colors', 'open', 'high', 'low', 'close']) {
      if (o[k]) s[k] = o[k].map(v => (typeof v === 'number' && Number.isNaN(v) ? 'na' : v));
    }
    if (o.drawings) s.drawings = o.drawings.map(d => JSON.stringify(d));
    return s;
  }));
}

// tick storm: re-execute the forming bar many times with modified closes;
// the final committed state must equal a clean one-shot run
function tickStorm(r, n = 30) {
  const last = bars[bars.length - 1];
  for (let k = 1; k <= n; k++) {
    r.onTick({ ...last, close: last.close + (k % 7) * 0.05 });
  }
  r.onTick({ ...last }); // restore the original close: identical final data
}

// ---------------------------------------------------------------- D3.3 import
test('D3.3: import resolves a library as a module namespace; exports run with per-site state', () => {
  const r = run(`//@version=5
indicator("T")
import TradingView/ta/11 as TVta
[up, dn] = TVta.aroon(14)
plot(up, "up")
plot(dn, "down")
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const up = r.plotValues('up').toArray();
  const dn = r.plotValues('down').toArray();
  assert.ok(up.slice(20).every(x => x >= 0 && x <= 100), 'aroon up in 0..100');
  assert.ok(dn.slice(20).every(x => x >= 0 && x <= 100), 'aroon down in 0..100');
  // tick storms on library state stay bit-identical
  const one = run(`//@version=5
indicator("T")
import TradingView/ta/11 as TVta
[up, dn] = TVta.aroon(14)
plot(up, "up")
plot(dn, "down")
`);
  tickStorm(one);
  assert.strictEqual(snapshot(one), snapshot(r), 'streaming == one-shot');
});

test('D3.3: unaliased import binds the default alias; builtin ta.* still resolves', () => {
  const r = run(`//@version=5
indicator("T")
import TradingView/ta/8
[up, down, delta] = ta.requestUpAndDownVolume("1")
plot(up)
plot(ta.sma(close, 10))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(r.plotValues(0).toArray().slice(5).every(x => x >= 0));
});

test('D3.3: unknown library paths fail with a message naming the path', () => {
  assert.throws(() => compile(`//@version=5
indicator("T")
import Other/Lib/1 as ol
plot(ol.f(1))
`), /library 'Other\/Lib\/1' is not available in this build/);
});

test('D3.3: user-provided library sources overlay the registry via compile options', () => {
  const src = `//@version=5
indicator("T")
import Mine/Math/1 as mm
plot(mm.inc(4))
`;
  const prog = compile(src, { libraries: { 'Mine/Math/1': '//@version=5\nlibrary("Math")\nexport inc(x) => x + 1\n' } });
  const r = new ScriptRunner(prog, { bars: bars.slice(), config: cfg });
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(r.plotValues(0).get(3), 5);
});

test('D3.3: library globals are module-scoped — no collision with importer names', () => {
  const r = run(`//@version=5
indicator("T")
import TradingView/ta/11 as TVta
volatility = 42
plot(volatility)
[up, dn] = TVta.aroon(9)
plot(dn)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(r.plotValues(0).get(10), 42);
});

// ---------------------------------------------------------------- D2.6 UDT
test('D2.6: type blocks, constructors (positional, named, defaults), field reads', () => {
  const r = run(`//@version=5
indicator("T")
type Point
    float x
    float y = 1.5
    string tag = "p"
p = Point.new(3)
q = Point.new(1, 2, "q")
plot(p.x + q.x + p.y + q.y)
plot(p.tag == "p" ? 1 : 0)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(r.plotValues(0).get(5), 3 + 1 + 1.5 + 2);
  assert.strictEqual(r.plotValues(1).get(5), 1);
});

test('D2.6: named constructor args map to fields; unknown fields are strict errors', () => {
  assert.doesNotThrow(() => compile(`//@version=5
indicator("T")
type P
    float a
    float b
p = P.new(b = 2, a = 1)
plot(p.a)
`));
  assert.throws(() => compile(`//@version=5
indicator("T")
type P
    float a
p = P.new(c = 2)
plot(p.a)
`), /type 'P' has no field 'c'/);
  assert.throws(() => compile(`//@version=5
indicator("T")
type P
    float a
P p = P.new(1)
plot(p.b)
`), /type 'P' has no field 'b'/);
});

test('D2.6: methods dispatch by receiver type; var UDTs survive tick storms bit-identically', () => {
  const src = `//@version=5
indicator("T")
type Counter
    int n
    float total
method add(Counter this, float v) =>
    this.n += 1
    this.total += v
    this.total
var c = Counter.new(0, 0.0)
if bar_index % 2 == 0
    c.add(close)
plot(c.n)
plot(c.total)
`;
  const one = run(src);
  assert.ok(!one.error(), one.error() && one.error().message);
  const streamed = run(src);
  tickStorm(streamed);
  assert.strictEqual(snapshot(streamed), snapshot(one), 'field mutations roll back exactly');
  // the counter advanced on every even bar
  const n = one.plotValues(0).toArray();
  assert.ok(n[399] > 100 && n[399] < 400, 'counter advanced: ' + n[399]);
});

test('D2.6: methods on array<float> and array<UDT>; drawing-kind receivers (table)', () => {
  const r = run(`//@version=5
indicator("T")
method nonNA(array<float> this) =>
    int result = 0
    for v in this
        if not na(v)
            result += 1
    result
a = array.from(1.0, na, 2.0, na)
plot(a.nonNA())
type P
    float v
method sumV(array<P> this) =>
    float s = 0.0
    for p in this
        s += p.v
    s
ps = array.from(P.new(1.5), P.new(2.5))
plot(ps.sumV())
var t = table.new(position.top_right, 1, 1)
method putCell(table this, string txt) =>
    this.cell(0, 0, txt, text_color = color.white)
putCell("x")
plot(close)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(r.plotValues(0).get(10), 2);
  assert.strictEqual(r.plotValues(1).get(10), 4);
});

test('D2.6: chart.point.new/from_index/from_time/copy and point-aware line setters', () => {
  const r = run(`//@version=5
indicator("T")
p = chart.point.from_index(bar_index, close)
q = chart.point.copy(p)
plot(p.price)
plot(q.index)
var l = na
l := line.new(chart.point.from_time(time, open), chart.point.from_time(time, close), xloc = xloc.bar_time)
line.set_first_point(l, chart.point.from_index(0, high))
plot(l.get_x2())
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(Math.abs(r.plotValues(0).get(100) - bars[100].close) < 1e-9);
});

test('D2.6: qualified module types — alias.Type.new, fields, methods', () => {
  const r = run(`//@version=5
indicator("T")
import TradingView/ZigZag/7 as zigzag
var zigZag = zigzag.newInstance(zigzag.Settings.new(1.0, 10, color(na), false, false, false, false, "Absolute", false))
zigZag.update()
plot(zigZag.pivots.size())
lp = zigZag.lastPivot()
plot(not na(lp) ? lp.end.price : 0)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const pivots = r.plotValues(0).toArray();
  assert.ok(pivots[399] >= 2, 'pivots confirmed on a random walk: ' + pivots[399]);
});

test('D2.6: ZigZag state rolls back bit-identically under tick storms', () => {
  const src = `//@version=5
indicator("T")
import TradingView/ZigZag/7 as zigzag
var zigZag = zigzag.newInstance(zigzag.Settings.new(1.0, 10, color(na), false, false, false, false, "Absolute", false))
zigZag.update()
plot(zigZag.pivots.size())
lp = zigZag.lastPivot()
plot(not na(lp) ? lp.end.price : 0)
`;
  const one = run(src);
  const streamed = run(src);
  tickStorm(streamed, 50);
  assert.strictEqual(snapshot(streamed), snapshot(one), 'mutating ZigZag state: streaming == one-shot');
});

// ---------------------------------------------------------------- polyline
test('T4: polyline.new creates a drawing slot; per-kind caps follow the declaration', () => {
  const r = run(`//@version=5
indicator("T", max_polylines_count = 3)
var pts = array.new<chart.point>()
pts.push(chart.point.from_index(bar_index, close))
if bar_index % 50 == 0
    pts.push(chart.point.from_index(bar_index, high))
    polyline.new(pts, false, false, color = color.red)
plot(close)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const slot = r.outputs().find(o => o.kind === 'drawing' && o.drawing === 'polyline');
  assert.ok(slot, 'polyline slot exists');
  assert.strictEqual(slot.cap, 3);
  assert.ok(slot.drawings.length <= 3, 'cap respected');
  assert.ok(slot.drawings.length >= 1, 'drawings created');
});

test('T4: unimplemented drawing members give the member-specific message', () => {
  assert.throws(() => compile(`//@version=5
indicator("T")
x = label.set_font_family(na, 1)
plot(x)
`), /drawing member 'label\.set_font_family' is not supported/);
});

// ---------------------------------------------------------------- D2.4 matrix
test('D2.4: matrix.new/get/set/rows/cols and row/col extraction', () => {
  const r = run(`//@version=5
indicator("T")
m = matrix.new<float>(2, 3, 0.0)
m.set(0, 1, 3.5)
m.set(1, 2, 7.25)
plot(matrix.get(m, 0, 1))
plot(matrix.rows(m) * 10 + matrix.columns(m))
plot(array.sum(matrix.row(m, 1)))
plot(matrix.avg(m))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(r.plotValues(0).get(5), 3.5);
  assert.strictEqual(r.plotValues(1).get(5), 23);
  assert.strictEqual(r.plotValues(2).get(5), 7.25);
  assert.ok(Math.abs(r.plotValues(3).get(5) - (3.5 + 7.25) / 6) < 1e-12);
});

test('D2.4: add_row/remove_row with UDT elements (pivot-points shape) + rollback', () => {
  const src = `//@version=5
indicator("T")
type Cell
    float v
var matrix<Cell> grid = matrix.new<Cell>()
if bar_index % 20 == 0
    grid.add_row(array_id = array.from(Cell.new(close), Cell.new(high)))
if grid.rows() > 5
    grid.remove_row(0)
plot(grid.rows())
if grid.rows() > 0
    plot(grid.get(grid.rows() - 1, 0).v)
else
    plot(0)
`;
  const one = run(src);
  assert.ok(!one.error(), one.error() && one.error().message);
  const streamed = run(src);
  tickStorm(streamed);
  assert.strictEqual(snapshot(streamed), snapshot(one), 'matrix mutations roll back exactly');
  const rows = one.plotValues(0).toArray();
  assert.ok(rows[399] >= 1 && rows[399] <= 6, 'rows bounded: ' + rows[399]);
});

test('D2.4: matrix.col(i).avg()/stdev(false) — seasonality shape', () => {
  const r = run(`//@version=5
indicator("T")
var matrix<float> dm = matrix.new<float>(0, 13)
if bar_index % 30 == 0
    dm.add_row()
dm.set(dm.rows() - 1, 1, close)
plot(dm.col(1).avg())
plot(dm.col(1).stdev(false))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(r.plotValues(0).toArray().slice(50).every(x => Number.isFinite(x)));
});

// ---------------------------------------------------------------- D3.2 security
test('D3.2: cross-symbol security is na without a feed; values flow with symbolBars', () => {
  const rNa = run(`//@version=5
indicator("T")
d = request.security("OTHER:SYM", "D", close)
plot(d)
`);
  assert.ok(!rNa.error(), rNa.error() && rNa.error().message);
  assert.ok(rNa.plotValues(0).toArray().every(x => Number.isNaN(x)));

  const feed = randomWalk({ count: 40, seed: 21, start: 55, vol: 2, t0: 1700006400, step: 86400 });
  const rFeed = run(`//@version=5
indicator("T")
d = request.security("OTHER:SYM", "D", close)
plot(d)
`, { symbolBars: () => feed });
  assert.ok(!rFeed.error(), rFeed.error() && rFeed.error().message);
  const v = rFeed.plotValues(0).toArray();
  // non-repainting: values appear from the second closed feed bar (bar 48+)
  assert.ok(v.slice(50).every(x => Number.isFinite(x)), 'finite with a feed');
  // the value is always a CLOSED feed bar, derived from the reveal rule
  const mainClose = bars[399].time + 3600;
  const revealed = feed.filter(b => b.time + 86400 <= mainClose).length;
  assert.strictEqual(v[399], feed[revealed - 2].close, 'last closed feed bar value');
});

test('D3.2: cross-symbol feed values roll back bit-identically under tick storms', () => {
  const src = `//@version=5
indicator("T")
d = request.security("OTHER:SYM", "D", ta.ema(close, 3))
plot(d)
`;
  const feed = randomWalk({ count: 40, seed: 21, start: 55, vol: 2, t0: 1700006400, step: 86400 });
  const one = run(src, { symbolBars: () => feed });
  const streamed = run(src, { symbolBars: () => feed });
  tickStorm(streamed);
  assert.strictEqual(snapshot(streamed), snapshot(one), 'cross-symbol streaming == one-shot');
});

test('D3.2: "" means the chart symbol (technical-ratings form); tuples flow through security', () => {
  const r = run(`//@version=5
indicator("T")
f() => [ta.sma(close, 5), ta.ema(close, 5)]
[a, b] = request.security("", "D", f())
plot(a)
plot(b)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const a = r.plotValues(0).toArray();
  assert.ok(a.slice(120).every(x => Number.isFinite(x)), 'tuple values, not na');
  // 'a' is the daily SMA — one value per day, constant inside the day
  assert.strictEqual(a[100], a[101], 'non-repainting daily value');
});

test('D3.2: globals (var included) are readable inside security expressions (S5 v2)', () => {
  const r = run(`//@version=5
indicator("T")
var float scale = 2.0
g(x) => x * scale
d = request.security(syminfo.tickerid, "D", g(close))
plot(d)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const d = r.plotValues(0).toArray();
  assert.ok(Math.abs(d[399] - 2 * bars[Math.floor(399 / 24) * 24].close) < 1e-9 || Number.isNaN(d[0]));
  assert.ok(d.slice(24).every(x => Number.isFinite(x)));
});

// ---------------------------------------------------------------- language
test('and/or short-circuit: guarded field chains are safe', () => {
  const r = run(`//@version=5
indicator("T")
type P
    float v
var arr = array.new<P>()
if arr.size() > 0 and arr.last().v > 0
    plot(1)
else
    plot(0)
arr.push(P.new(1))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(r.plotValues(0).get(0), 0, 'empty array: guard held, no field read');
});

test('for-in over na iterates zero times; break/continue work inside if-blocks', () => {
  const r = run(`//@version=5
indicator("T")
x = na
n = 0
for v in x
    n += 1
plot(n)
total = 0
for i = 0 to 9
    if i == 3
        continue
    if i == 8
        break
    total += i
plot(total)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(r.plotValues(0).get(1), 0);
  assert.strictEqual(r.plotValues(1).get(1), 25); // 0+1+2+4+5+6+7
});

test('a user variable can share a namespace root: methods dispatch, builtins win', () => {
  const r = run(`//@version=5
indicator("T")
var table display = table.new(position.top_right, 1, 1)
method addCell(table this, string txt) =>
    this.cell(0, 0, txt)
display.addCell("hello")
plot(display.none)
plot(timeframe.in_seconds("D"))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(r.plotValues(0).get(5), 0); // display.none const
  assert.strictEqual(r.plotValues(1).get(5), 86400);
});

// ---------------------------------------------------------------- D4.1 ladder
test('D4.1: every truncate cut on 5k bars is fast AND correct (UDT + array globals)', () => {
  const src = `//@version=5
indicator("T")
type P
    float v
var ps = array.new<P>()
ps.push(P.new(close))
if ps.size() > 3
    ps.shift()
plot(ps.size())
plot(ps.last().v)
plot(ta.ema(close, 10))
`;
  const big = randomWalk({ count: 5000, seed: 9, start: 100, vol: 1.2, t0: 1700006400, step: 3600 });
  // Three runners walk the same sequence of cuts; a stop's time is the MEDIAN
  // of its three cuts. One timed cut is at the mercy of a GC pause or a
  // scheduler hiccup under the whole-suite load — the cut itself is a few
  // hundred microseconds, so the goal stays < 2 ms (round 8, R4).
  const runners = [0, 1, 2].map(() => new ScriptRunner(compile(src), { bars: big.slice(), config: cfg }));
  for (const r of runners) {
    assert.ok(!r.error(), r.error() && r.error().message);
    // warm-up cut: the first restore/replay after startup pays JIT and GC
    // costs that are not the step-back itself (under the whole-suite load this
    // produced one-off 12 ms outliers); every measured cut below is warm
    r.truncate(4999);
    assert.ok(!r.error(), 'warm-up: ' + (r.error() && r.error().message));
  }

  for (const cut of [4997, 4211, 3999, 2500, 100]) {
    const fresh = new ScriptRunner(compile(src), { bars: big.slice(0, cut + 1), config: cfg });
    const times = [];
    for (const r of runners) {
      const t = process.hrtime.bigint();
      r.truncate(cut);
      times.push(Number(process.hrtime.bigint() - t) / 1e6);
      assert.ok(!r.error(), `cut ${cut}: ` + (r.error() && r.error().message));
      assert.strictEqual(snapshot(r), snapshot(fresh), `cut ${cut}: truncate == from-scratch`);
    }
    times.sort((a, b) => a - b);
    assert.ok(times[1] < 2, `cut ${cut} took a median of ${times[1].toFixed(2)} ms `
      + `(${times.map(ms => ms.toFixed(2)).join(' / ')} ms over 3 cuts; goal < 2 ms)`);
  }
});

// ---------------------------------------------------------------- misc
test('str.startswith/endswith, array.join, request.currency_rate', () => {
  const r = run(`//@version=5
indicator("T")
plot(str.endswith("60T", "T") ? 1 : 0)
plot(str.startswith("60T", "6") ? 1 : 0)
plot(array.join(array.from(1, 2), "-") == "1-2" ? 1 : 0)
plot(request.currency_rate("USD", "USD"))
plot(request.currency_rate("USD", "EUR"))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(r.plotValues(0).get(2), 1);
  assert.strictEqual(r.plotValues(1).get(2), 1);
  assert.strictEqual(r.plotValues(2).get(2), 1);
  assert.strictEqual(r.plotValues(3).get(2), 1);
  assert.ok(Number.isNaN(r.plotValues(4).get(2)), 'no FX feed: na');
});

test('resolution strings: 5m is minutes, 5M is months (case matters)', async () => {
  const { parseRes } = await import('../src/runtime.js');
  assert.strictEqual(parseRes('5m').periodSec, 300);
  assert.strictEqual(parseRes('5M').kind, 'month');
  assert.strictEqual(parseRes('5M').periodSec, 5 * 2592000);
});

test('time() with "" and bars_back: the next period\'s open', () => {
  const r = run(`//@version=5
indicator("T")
plot(time("", bars_back = -1) - time(""))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(r.plotValues(0).get(10), 3600, 'next bar open is one bar away');
});

test('time(tf, session, tz): bar time inside the session, na outside', () => {
  // bars start at 2023-11-15 00:00 UTC — a 02:00-04:00 session catches bars 2 and 3
  const r = run(`//@version=5
indicator("T")
plot(time("", "0200-0400", "UTC"))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const v = r.plotValues(0).toArray();
  assert.ok(Number.isFinite(v[2]) && Number.isNaN(v[5]), 'in-session bars only');
});
