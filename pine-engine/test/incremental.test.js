import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, ScriptRunner, BarSeries, randomWalk } from '../index.js';

// The core correctness property of the engine: streaming bars in one at a
// time with several ticks on each forming bar (state rolled back and
// recomputed per tick) must produce EXACTLY the same outputs as running the
// full history in one shot. This is what TradingView's rollback model buys
// and what a full-recompute engine (like the pineTS port) can't do.

const bars = randomWalk({ count: 220, seed: 5, start: 50, vol: 1.5 });

const SCRIPTS = {
  rsi: `//@version=5
indicator("RSI")
len = input.int(14, "Length")
src = input.source(close, "Source")
v = ta.rsi(src, len)
plot(v, "RSI", color=#7E57C2)
hline(70)
hline(30)
`,
  macd: `//@version=5
indicator("MACD")
[macdLine, signalLine, histLine] = ta.macd(close, 12, 26, 9)
plot(macdLine, "MACD", color=#2962FF)
plot(signalLine, "Signal", color=#FF6D00)
plot(histLine, "Histogram", style=plot.style_histogram, color=#26a69a)
`,
  bbFill: `//@version=5
indicator("BB", overlay=true)
length = input.int(20)
mult = input.float(2.0)
basis = ta.sma(close, length)
dev = mult * ta.stdev(close, length)
p1 = plot(basis, "Basis")
p2 = plot(basis + dev, "Upper")
p3 = plot(basis - dev, "Lower")
fill(p2, p3, color=color.new(#2962FF, 90), title="Bg")
`,
  supertrend: `//@version=5
indicator("Supertrend", overlay=true)
factor = input.float(3.0)
atrPeriod = input.int(10)
[st, dir] = ta.supertrend(factor, atrPeriod)
plot(st, "Supertrend", color=dir == 1 ? color.green : color.red)
plot(dir, "Dir", display=display.none)
`,
  varCounter: `//@version=5
indicator("Counters")
myArr = array.new_float(0)
var int upCount = 0
var float runSum = 0.0
varip float ipSum = 0.0
if close > open
    upCount := upCount + 1
    array.push(myArr, close)
runSum := runSum + close
ipSum := ipSum + close
plot(upCount, "Up", style=plot.style_histogram)
plot(runSum, "Sum")
plot(array.size(myArr) + 0.0, "Arr", display=display.none)
plot(ipSum, "IP", display=display.none)
barcolor(close > open ? #26a69a : #ef5350)
`,
  shapes: `//@version=5
indicator("Shapes")
bull = close > open
plotshape(bull, style=shape.triangleup, location=location.belowbar, color=#26a69a, size=size.tiny)
plotshape(not bull, style=shape.triangledown, location=location.abovebar, color=#ef5350, size=size.tiny)
plotchar(ta.crossover(close, ta.sma(close, 10)), char="X", location=location.abovebar)
bgcolor(close > open ? color.new(#26a69a, 85) : color.new(#ef5350, 85))
alertcondition(ta.crossover(close, ta.sma(close, 10)), "Cross up", "price crossed SMA10")
`,
  loops: `//@version=5
indicator("Loops")
float acc = 0.0
for i = 0 to 9
    acc := acc + close[i] / 10
w = 0.0
k = 0
while k < 5
    w := w + high[k]
    k := k + 1
vals = array.new_float(0)
for x in array.from(close, open, high, low)
    array.push(vals, x)
plot(acc, "Acc")
plot(w, "W")
plot(array.sum(vals), "VSum", display=display.none)
`,
};

function fullOutputs(name, inputs) {
  const script = compile(SCRIPTS[name]);
  const runner = new ScriptRunner(script, { bars, inputs });
  return runner.outputsSnapshot();
}

function streamedOutputs(name, inputs) {
  const script = compile(SCRIPTS[name]);
  const runner = new ScriptRunner(script, { bars: [], inputs });
  for (let i = 0; i < bars.length; i++) {
    runner.onBar({ ...bars[i] });
    // 4 ticks per bar with perturbed prices, settling back on the true bar
    for (let t = 0; t < 4; t++) {
      const cur = bars[i];
      runner.onTick({
        ...cur,
        close: cur.close + (t + 1) * 0.3 * (i % 2 ? 1 : -1),
        high: cur.high + (t + 1) * 0.3,
        low: cur.low - (t + 1) * 0.3,
      });
    }
    runner.onTick({ ...bars[i] }); // settle
  }
  // extra unsettled ticks on the last bar, then settle
  const last = bars[bars.length - 1];
  runner.onTick({ ...last, close: last.close + 5 });
  runner.onTick({ ...last, close: last.close - 3 });
  runner.onTick({ ...last });
  return runner.outputsSnapshot();
}

function sameOutputs(a, b, name) {
  const fmt = v => (typeof v === 'symbol' ? 'NA' : String(v));
  assert.equal(a.length, b.length, `${name}: output count differs`);
  for (let k = 0; k < a.length; k++) {
    const x = a[k], y = b[k];
    assert.equal(x.kind, y.kind, `${name}[${k}]: kind`);
    assert.equal(x.title, y.title, `${name}[${k}]: title`);
    for (const field of ['values', 'colors', 'texts']) {
      if (x[field] === undefined && y[field] === undefined) continue;
      assert.ok(x[field] !== undefined && y[field] !== undefined, `${name}[${k}]: ${field} presence`);
      assert.equal(x[field].length, y[field].length, `${name}[${k}]: ${field} length`);
      for (let i = 0; i < x[field].length; i++) {
        const u = x[field][i], v = y[field][i];
        const uneq = typeof u === 'number' || typeof v === 'number'
          ? !(Number.isNaN(u) && Number.isNaN(v)) && u !== v
          : u !== v;
        assert.ok(!uneq, `${name}[${k}].${field}[${i}]: streamed=${fmt(v)} full=${fmt(u)}`);
      }
    }
    if (x.kind === 'hline') assert.equal(x.value, y.value, `${name}[${k}]: hline value`);
    if (x.kind === 'fill') { assert.equal(x.a, y.a); assert.equal(x.b, y.b); }
  }
}

test('tick storm equivalence: rsi', () => sameOutputs(fullOutputs('rsi'), streamedOutputs('rsi'), 'rsi'));
test('tick storm equivalence: macd', () => sameOutputs(fullOutputs('macd'), streamedOutputs('macd'), 'macd'));
test('tick storm equivalence: bbFill', () => sameOutputs(fullOutputs('bbFill'), streamedOutputs('bbFill'), 'bbFill'));
test('tick storm equivalence: supertrend', () => sameOutputs(fullOutputs('supertrend'), streamedOutputs('supertrend'), 'supertrend'));
test('tick storm equivalence: varCounter (var + arrays + barcolor; varip excluded by design)', () => {
  // varip accumulates across intrabar executions by definition (TradingView
  // semantics), so its values CANNOT equal a one-execution-per-bar replay —
  // that divergence is the feature. Everything else must match exactly.
  const a = fullOutputs('varCounter').filter(o => o.title !== 'IP');
  const b = streamedOutputs('varCounter').filter(o => o.title !== 'IP');
  sameOutputs(a, b, 'varCounter');
});
test('tick storm equivalence: shapes (plotshape/plotchar/bgcolor/alertcondition)', () => {
  sameOutputs(fullOutputs('shapes'), streamedOutputs('shapes'), 'shapes');
});
test('tick storm equivalence: loops (for/for-in/while + history refs)', () => {
  sameOutputs(fullOutputs('loops'), streamedOutputs('loops'), 'loops');
});

test('input change triggers consistent recalculation', () => {
  const a = fullOutputs('rsi', { 'Length': 9 });
  const script = compile(SCRIPTS.rsi);
  const runner = new ScriptRunner(script, { bars });
  runner.setInputs({ 'Length': 9 });
  const b = runner.outputsSnapshot();
  sameOutputs(a, b, 'rsi9');
});

test('truncate (bar replay) then re-extend matches fresh run', () => {
  const script = compile(SCRIPTS.macd);
  const runner = new ScriptRunner(script, { bars });
  runner.truncate(100);
  const trunc = runner.outputsSnapshot();
  // fresh run on first 101 bars
  const fresh = new ScriptRunner(compile(SCRIPTS.macd), { bars: bars.slice(0, 101) });
  sameOutputs(fresh.outputsSnapshot(), trunc, 'macd-truncate');
  // re-extend: replay remaining bars one at a time
  for (let i = 101; i < bars.length; i++) {
    runner.onBar({ ...bars[i] });
    runner.onTick({ ...bars[i] });
  }
  const full = new ScriptRunner(compile(SCRIPTS.macd), { bars });
  sameOutputs(full.outputsSnapshot(), runner.outputsSnapshot(), 'macd-replay-extend');
});

test('many small ticks on one bar stay cheap and consistent', () => {
  const script = compile(SCRIPTS.macd);
  const runner = new ScriptRunner(script, { bars: bars.slice(0, 150) });
  const last = bars[149];
  for (let t = 0; t < 200; t++) {
    runner.onTick({ ...last, close: last.close + Math.sin(t) * 0.5 });
  }
  runner.onTick({ ...last });
  const full = new ScriptRunner(compile(SCRIPTS.macd), { bars: bars.slice(0, 150) });
  sameOutputs(full.outputsSnapshot(), runner.outputsSnapshot(), 'macd-200ticks');
});
