// Tier 1 acceptance suite (spec §8.2) — parser/declaration breadth fixed in
// this release: trailing-dot floats, indicator() argument surface, generic
// input(), typed params/qualifiers, na(x), ignored plot args, alert(),
// runtime.error(), series history on call results.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, ScriptRunner, BarSeries, randomWalk } from '../index.js';

const bars = randomWalk({ count: 120, seed: 17, start: 100, vol: 1.5 });
const run = (src, opts = {}) => {
  const runner = new ScriptRunner(compile(src), { bars, config: { tickerid: 'TEST:SYM', resolution: '60' }, ...opts });
  return runner;
};
const approx = (a, b, eps = 1e-9) => (Number.isNaN(a) && Number.isNaN(b)) ||
  (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b)));

// ---- D1.1 trailing-dot float literals ----
test('D1.1: `0.` in a declaration compiles and evaluates to 0', () => {
  const r = run(`//@version=5
indicator("T")
var x = 0.
plot(x + 0.0)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const v = r.plotValues(0).toArray();
  assert.ok(v.every(x => x === 0));
});
test('D1.1: `1.` / `2.` in expressions and named args', () => {
  const r = run(`//@version=5
indicator("T")
x = 1.
y = x * 2.
plot(x + y)
plot(close, linewidth=2.)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const v = r.plotValues(0).toArray();
  assert.ok(v.every(x => x === 3));
});
test('D1.1: `0.` before operators, commas, parens, end of line', () => {
  const r = run(`//@version=5
indicator("T")
a = 0. + 1
b = math.max(0., 0.5)
c = (0.)
d = -1. + 0.
plot(a + b + c + d)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(r.plotValues(0).toArray().every(x => approx(x, 0.5)));
});
test('D1.1 regression: member access still works after a number', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.sma(close, 20))
`);
  assert.ok(!r.error());
  assert.ok(r.plotValues(0).toArray().slice(25).some(x => !Number.isNaN(x)));
});
test('D1.1 regression: `1.foo` still fails (number + member, not a float)', () => {
  assert.throws(() => compile(`//@version=5
indicator("T")
x = 1.foo
plot(x)
`), /Cannot access field 'foo' on a number/);
});

// ---- D1.2 indicator() argument surface ----
test('D1.2: full indicator() argument surface is accepted', () => {
  const cases = [
    `indicator("AD", overlay=false, timeframe="", timeframe_gaps=true)`,
    `indicator("X", max_labels_count=500)`,
    `indicator("X", max_lines_count=500, max_boxes_count=100)`,
    `indicator("X", max_polylines_count=10, max_tables_count=5)`,
    `indicator("X", explicit_plot_zorder=true)`,
    `indicator("X", dynamic_requests=false)`,
    `indicator("X", behind_chart=false)`,
    `indicator("X", fitmethods=1)`,
    `indicator("X", scale=1, hide_overlay=true)`,
    `indicator("X", "X2", overlay=true, timeframe="D", timeframe_gaps=false, max_labels_count=1, max_lines_count=2, max_boxes_count=3, max_polylines_count=4, explicit_plot_zorder=true, dynamic_requests=true)`,
    `study("Old", overlay=true, max_bars_back=100)`,
  ];
  for (const decl of cases) {
    const src = `//@version=5\n${decl}\nplot(close)\n`;
    const script = compile(src); // must not throw
    const r = new ScriptRunner(script, { bars });
    assert.ok(!r.error(), decl + ' → ' + (r.error() && r.error().message));
  }
});
test('D1.2: overlay/title still read correctly with other args present', () => {
  const script = compile(`//@version=5
indicator("My Study", "MS", overlay=true, timeframe="", max_labels_count=1)
plot(close)
`);
  assert.equal(script.decl.title, 'My Study');
  assert.equal(script.decl.shorttitle, 'MS');
  assert.equal(script.decl.overlay, true);
});
test('D1.2: misspelled indicator args still error (strictness kept)', () => {
  assert.throws(() => compile(`//@version=5
indicator("X", timefram="D")
plot(close)
`), /Unknown argument 'timefram'/);
});

// ---- D1.3 generic input() ----
test('D1.3: input(14, "L") infers int', () => {
  const r = run(`//@version=5
indicator("T")
c = input(14, "Length")
plot(ta.sma(close, c))
`);
  assert.ok(!r.error());
  const spec = r.inputSpecs().find(s => s.title === 'Length');
  assert.equal(spec.kind, 'int');
  assert.equal(spec.defval, 14);
});
test('D1.3: input(1.5, "F") infers float; input(true, "B") bool; input("EMA", "T") string', () => {
  const r = run(`//@version=5
indicator("T")
f = input(1.5, "F")
b = input(true, "B")
t = input("EMA", "T")
plot(f)
`);
  const specs = r.inputSpecs();
  assert.equal(specs.find(s => s.title === 'F').kind, 'float');
  assert.equal(specs.find(s => s.title === 'B').kind, 'bool');
  assert.equal(specs.find(s => s.title === 'T').kind, 'string');
});
test('D1.3: input with options array (positional) works', () => {
  const r = run(`//@version=5
indicator("T")
t = input("EMA", "MA type", ["EMA", "SMA"])
plot(t == "EMA" ? close : open)
`);
  assert.ok(!r.error());
  const spec = r.inputSpecs().find(s => s.title === 'MA type');
  assert.ok(spec.options);
  assert.deepEqual(spec.options, ['EMA', 'SMA']);
});
test('D1.3: generic input values are honored via setInputs', () => {
  const src = `//@version=5
indicator("T")
c = input(14, "Length")
plot(ta.sma(close, c))
`;
  const r = new ScriptRunner(compile(src), { bars });
  r.setInputs({ 'Length': 30 });
  const a = r.plotValues(0).toArray();
  const r2 = new ScriptRunner(compile(`//@version=5
indicator("T")
plot(ta.sma(close, 30))
`), { bars });
  const b = r2.plotValues(0).toArray();
  for (let i = 0; i < a.length; i++) assert.ok(approx(a[i], b[i]), `i=${i}`);
});

// ---- D1.4 typed parameters + qualifiers ----
test('D1.4: typed function parameters compile and run', () => {
  const r = run(`//@version=5
indicator("T")
ma(float source, int length, simple string maType) =>
    maType == "EMA" ? ta.ema(source, length) : ta.sma(source, length)
plot(ma(close, 20, "EMA"))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const ref = [];
  for (let i = 0; i < bars.length; i++) ref.push(NaN);
  // reference: ema(close, 20)
  let prev = NaN, sum = 0, cnt = 0;
  for (let i = 0; i < bars.length; i++) {
    cnt++; sum += bars[i].close;
    if (cnt === 20) prev = sum / 20;
    else if (cnt > 20) prev = (2 / 21) * bars[i].close + (19 / 21) * prev;
    ref[i] = cnt >= 20 ? prev : NaN;
  }
  const got = r.plotValues(0).toArray();
  for (let i = 0; i < bars.length; i++) assert.ok(approx(got[i], ref[i]), `i=${i}`);
});
test('D1.4: multi-word qualifiers on variables and declarations', () => {
  const r = run(`//@version=5
indicator("T")
var series float x = 0.0
const string s = "hi "
simple int n = 2
x := x + close / n
for i = 0 to 1
    float inner = i + 1.
    x := x + inner * 0.0
plot(x)
plotstr = s
plot(close, title=plotstr)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const v = r.plotValues(0).toArray();
  // x accumulates close/2 per bar
  let acc = 0;
  for (let i = 0; i < bars.length; i++) {
    acc += bars[i].close / 2;
    assert.ok(approx(v[i], acc), `i=${i} ${v[i]} vs ${acc}`);
  }
});

// ---- D1.5 na(x) ----
test('D1.5: na(x) call form in conditionals, nz, functions', () => {
  const r = run(`//@version=5
indicator("T")
var float x = na
x := na(x) ? 1 : x
y = nz(na(x) ? na : 5)
f(v) => na(v) ? -1 : v
plot(x)
plot(y)
plot(f(na))
plot(f(close))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.equal(r.plotValues(0).toArray()[0], 1);
  assert.equal(r.plotValues(1).toArray()[0], 5);
  assert.equal(r.plotValues(2).toArray()[0], -1);
  assert.ok(approx(r.plotValues(3).toArray()[0], bars[0].close));
});
test('D1.5: bare `na` literal still works', () => {
  const r = run(`//@version=5
indicator("T")
var float x = na
plot(nz(x, 42))
`);
  assert.ok(!r.error());
  assert.ok(r.plotValues(0).toArray().every(v => v === 42));
});

// ---- D1.6/D1.7 plot-family + input ignored args, positional options ----
test('D1.6: plot-family ignored args accepted', () => {
  const r = run(`//@version=5
indicator("T")
plot(close, explicit_plot_zorder=true, force_overlay=false)
plotshape(close > open, style=shape.arrowup, force_overlay=true)
plotchar(close > open, char="X", explicit_plot_zorder=true)
hline(100, force_overlay=true)
bgcolor(color.new(#26a69a, 90))
alertcondition(close > open, "t", "m", force_overlay=true)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
});
test('D1.6: input.* ignored args accepted', () => {
  const r = run(`//@version=5
indicator("T")
a = input.float(1.5, "F", active=true, display=display.pane)
b = input.string("EMA", "T", options=["EMA", "SMA"], confirm=false)
c = input.int(14, "L", tooltip="len", extended_tooltip="x")
plot(a + 0.0 * b.length() + c * 0.0)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
});
test('D1.7: positional options on input.string/int', () => {
  const r = run(`//@version=5
indicator("T")
t = input.string("EMA", "MA type", ["EMA", "SMA"])
n = input.int(2, "N", [1, 2, 3])
plot(t == "EMA" and n == 2 ? 1 : 0)
`);
  assert.ok(!r.error());
  assert.ok(r.plotValues(0).toArray().every(v => v === 1));
});

// ---- D1.8 alert() ----
test('D1.8: alert() once per bar (freq 0) fires once per bar, not per call', () => {
  const r = run(`//@version=5
indicator("T")
if close > open
    alert("bull")
    alert("bull again")
plot(close)
`);
  assert.ok(!r.error());
  const slot = r.outputs().find(o => o.kind === 'alertcall');
  assert.ok(slot, 'alertcall slot exists');
  const vals = i => slot.values.get(i);
  const msgs = i => slot.messages.get(i);
  for (let i = 0; i < bars.length; i++) {
    const bull = bars[i].close > bars[i].open;
    assert.equal(vals(i), bull ? 1 : NaN, `bar ${i}`);
    if (bull) assert.equal(msgs(i), 'bull'); // FIRST call's message wins
  }
  // events list: exactly one per bull bar
  assert.equal(r.runtime().alertEvents.length, 2 * bars.filter(b => b.close > b.open).length);
});
test('D1.8: alert() rollback — tick storm keeps one event per bar', () => {
  const src = `//@version=5
indicator("T")
if close > open
    alert("bull")
plot(close)
`;
  const streamed = new ScriptRunner(compile(src), { bars: [] });
  for (const b of bars) {
    streamed.onBar({ ...b });
    for (let t = 0; t < 3; t++) streamed.onTick({ ...b, close: b.close + (t + 1) });
    streamed.onTick({ ...b });
  }
  const ev = streamed.runtime().alertEvents;
  const perBar = new Map();
  for (const e of ev) perBar.set(e.barIndex, (perBar.get(e.barIndex) || 0) + 1);
  for (const [, n] of perBar) assert.equal(n, 1, 'no duplicate alert per bar');
  assert.equal(ev.length, bars.filter(b => b.close > b.open).length);
});
test('D1.8: alert(freq_all) records on every bar where reached', () => {
  const r = run(`//@version=5
indicator("T")
if close > open
    alert(str.tostring(close), alert.freq_all)
plot(close)
`);
  assert.ok(!r.error());
  const slot = r.outputs().find(o => o.kind === 'alertcall');
  assert.equal(slot.freq, 2);
  const vals = i => slot.values.get(i);
  const msgs = i => slot.messages.get(i);
  for (let i = 0; i < bars.length; i++) {
    const bull = bars[i].close > bars[i].open;
    assert.equal(vals(i), bull ? 1 : NaN, 'bar ' + i);
    if (bull) assert.equal(msgs(i), String(bars[i].close));
  }
});

// ---- D1.9 runtime.error() ----
test('D1.9: runtime.error stops the study with the message', () => {
  const r = run(`//@version=5
indicator("T")
if bar_index == 10
    runtime.error("boom on purpose")
plot(close)
`);
  assert.ok(r.error(), 'error set');
  assert.match(r.error().message, /boom on purpose/);
  assert.equal(r.error().barIndex, 10);
  // sticky: another tick keeps the error
  const last = bars[bars.length - 1];
  r.onTick({ ...last, close: last.close + 1 });
  assert.ok(r.error());
  // recalcAll clears it (and errors again at the same bar)
  r.recalcAll();
  assert.ok(r.error());
});

// ---- D1.10 series history on call results ----
test('D1.10: ta.sma(close,20)[1] equals the shifted sma', () => {
  const r = run(`//@version=5
indicator("T")
plot(ta.sma(close, 20)[1])
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const got = r.plotValues(0).toArray();
  // reference sma
  const ref = new Array(bars.length).fill(NaN);
  for (let i = 19; i < bars.length; i++) {
    let s = 0;
    for (let j = 0; j < 20; j++) s += bars[i - j].close;
    ref[i] = s / 20;
  }
  for (let i = 0; i < bars.length; i++) {
    const expect = i >= 20 ? ref[i - 1] : NaN;
    assert.ok(approx(got[i], expect), `i=${i} ${got[i]} vs ${expect}`);
  }
});
test('D1.10: (close + open)[2] and equivalence with a named variable', () => {
  const r = run(`//@version=5
indicator("T")
plot((close + open)[2])
x = close + open
plot(x[2])
`);
  const a = r.plotValues(0).toArray();
  const b = r.plotValues(1).toArray();
  for (let i = 0; i < bars.length; i++) {
    const expect = i >= 2 ? bars[i - 2].close + bars[i - 2].open : NaN;
    assert.ok(approx(a[i], expect), `expr i=${i}`);
    assert.ok(approx(b[i], expect), `var i=${i}`);
  }
});
test('D1.10: call-result history survives tick rollback (storm == full)', () => {
  const src = `//@version=5
indicator("T")
plot(ta.sma(close, 20)[1])
plot(ta.rsi(close, 14)[2])
`;
  const full = new ScriptRunner(compile(src), { bars });
  const streamed = new ScriptRunner(compile(src), { bars: [] });
  for (const b of bars) {
    streamed.onBar({ ...b });
    for (let t = 0; t < 3; t++) streamed.onTick({ ...b, close: b.close + (t + 1) * 0.3 });
    streamed.onTick({ ...b });
  }
  for (let k = 0; k < 2; k++) {
    const a = full.outputs()[k].values.toArray();
    const c = streamed.outputs()[k].values.toArray();
    for (let i = 0; i < a.length; i++) assert.ok(approx(a[i], c[i]), `plot${k}[${i}] ${a[i]} vs ${c[i]}`);
  }
});

// ---- D2.7 small gaps ----
test('D2.7: 1-arg ta.highest/ta.lowest use high/low', () => {
  const r = run(`//@version=5
indicator("T")
h = ta.highest(5)
l = ta.lowest(5)
plot(h)
plot(l)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const hi = r.plotValues(0).toArray();
  const lo = r.plotValues(1).toArray();
  for (let i = 4; i < bars.length; i++) {
    let hh = -Infinity, ll = Infinity;
    for (let j = 0; j < 5; j++) { hh = Math.max(hh, bars[i - j].high); ll = Math.min(ll, bars[i - j].low); }
    assert.ok(approx(hi[i], hh));
    assert.ok(approx(lo[i], ll));
  }
});
test('D2.7: unary plus on parenthesised expressions', () => {
  const r = run(`//@version=5
indicator("T")
x = +(close + open) / 2
plot(x)
`);
  assert.ok(!r.error());
  assert.ok(approx(r.plotValues(0).toArray()[5], (bars[5].close + bars[5].open) / 2));
});
test('D2.7: input.symbol with named/positional args', () => {
  const r = run(`//@version=5
indicator("T")
s = input.symbol("TEST:SYM", "Sym", tooltip="t")
plot(0)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const spec = r.inputSpecs().find(x => x.title === 'Sym');
  assert.equal(spec.defval, 'TEST:SYM');
});
test('D2.7: timeframe.in_seconds()', () => {
  const r = run(`//@version=5
indicator("T")
plot(timeframe.in_seconds("D") + timeframe.in_seconds())
`, { config: { tickerid: 'TEST:SYM', resolution: '60' } });
  assert.ok(!r.error());
  assert.ok(r.plotValues(0).toArray().every(v => v === 86400 + 3600));
});
