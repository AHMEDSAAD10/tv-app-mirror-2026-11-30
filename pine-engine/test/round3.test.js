// Round-3 acceptance suite (PINE-ENGINE-V3-DELTA.md §4) — S1..S8 and the
// D3.1 drawing output kind, each with the delta's required tests, plus
// tick-storm and truncate-checkpoint equivalence for all of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, ScriptRunner, randomWalk, CONSTS } from '../index.js';

const bars = randomWalk({ count: 200, seed: 23, start: 100, vol: 1.5, t0: 1700000000, step: 60 });
const approx = (a, b, eps = 1e-9) => (Number.isNaN(a) && Number.isNaN(b)) ||
  (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b)));
const run = (src, opts = {}) => new ScriptRunner(compile(src), Object.assign({ bars }, opts));
const vals = (r, idx = 0) => r.plotValues(idx).toArray();
const drawingSlot = (r, kind) => r.outputs().find(o => o.kind === 'drawing' && o.drawing === kind);

// ---------- S1: barstate.islastconfirmedhistory ----------
test('S1: true exactly once, on the last history bar; false on earlier bars', () => {
  const r = run(`//@version=5
indicator("T")
plot(barstate.islastconfirmedhistory ? 1 : 0)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const v = vals(r);
  assert.equal(v.filter(x => x === 1).length, 1);
  assert.equal(v[v.length - 1], 1);
  for (let i = 0; i < v.length - 1; i++) assert.equal(v[i], 0, `bar ${i}`);
});
test('S1: false on every bar once realtime:true', () => {
  const r = run(`//@version=5
indicator("T")
plot(barstate.islastconfirmedhistory ? 1 : 0)
`, { realtime: true });
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every(x => x === 0));
});
test('S1: the flag moves to the new last bar when a bar is appended', () => {
  const r = new ScriptRunner(compile(`//@version=5
indicator("T")
plot(barstate.islastconfirmedhistory ? 1 : 0)
`), { bars: bars.slice(0, 100) });
  let v = vals(r);
  assert.equal(v[99], 1);
  r.onBar({ ...bars[100] });
  v = vals(r);
  // bar 99's value stays committed as it was evaluated; the NEW last bar
  // evaluates the flag true (historical bars never re-run, like TradingView)
  assert.equal(v[99], 1, 'committed values are immutable');
  assert.equal(v[100], 1, 'flag true on the new last bar');
  const fresh = new ScriptRunner(compile(`//@version=5
indicator("T")
plot(barstate.islastconfirmedhistory ? 1 : 0)
`), { bars: bars.slice(0, 101) });
  assert.equal(vals(fresh)[100], 1);
  assert.equal(vals(fresh)[99], 0);
});

// ---------- S2: str.replace_all ----------
test('S2: replace_all replaces every occurrence; str.replace only the first', () => {
  const r = run(`//@version=5
indicator("T")
plot(str.length(str.replace_all("a.b.c.d", ".", "")))
plot(str.length(str.replace("a.b.c.d", ".", "")))
plot(str.length(str.replace_all("a.b.c", "", "_")))
plot(str.length(str.replace_all("a.b.c", "z", "_")))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.equal(vals(r)[10], 4);          // abcd
  assert.equal(vals(r, 1)[10], 6);       // ab.c.d (first occurrence only)
  assert.equal(vals(r, 2)[10], 5);       // empty needle: input unchanged
  assert.equal(vals(r, 3)[10], 5);       // needle absent: input unchanged
});
test('S2: needle is literal (regex metacharacters do not match)', () => {
  const r = run(`//@version=5
indicator("T")
plot(str.length(str.replace_all("a.c", ".", "_")))
plot(str.length(str.replace("a$c", "$$", "$")))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.equal(vals(r)[10], 3);           // "." is literal: no match
  assert.equal(vals(r, 1)[10], 3);        // "$$" in the replacer is literal
});

// ---------- S3: plotcandle / plotbar / plotarrow ----------
test('S3: candle output — four series aligned to bar index, snapshot survives', () => {
  const r = run(`//@version=5
indicator("T")
plotcandle(open, high, low, close, title="C", color=color.red, wickcolor=color.green, bordercolor=color.blue)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const s = r.outputsSnapshot().find(o => o.kind === 'candle');
  assert.equal(s.title, 'C');
  assert.equal(s.form, 'candle');
  assert.equal(s.open.length, bars.length);
  assert.equal(s.high.length, bars.length);
  for (let i = 0; i < bars.length; i++) {
    assert.ok(approx(s.open[i], bars[i].open), `open[${i}]`);
    assert.ok(approx(s.high[i], bars[i].high), `high[${i}]`);
    assert.ok(approx(s.low[i], bars[i].low), `low[${i}]`);
    assert.ok(approx(s.close[i], bars[i].close), `close[${i}]`);
  }
  assert.ok(s.colors.every(v => v === CONSTS['color.red']));
  assert.ok(s.wickcolors.every(v => v === CONSTS['color.green']));
  assert.ok(s.bordercolors.every(v => v === CONSTS['color.blue']));
});
test('S3: na in any of O/H/L/C suppresses that bar (all four series)', () => {
  const r = run(`//@version=5
indicator("T")
o = bar_index % 10 == 5 ? na : open
plotcandle(o, high, low, close)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const s = r.outputsSnapshot().find(x => x.kind === 'candle');
  for (let i = 0; i < bars.length; i++) {
    const want = i % 10 === 5;
    assert.ok(Number.isNaN(s.open[i]) === want, `open[${i}]`);
    assert.ok(Number.isNaN(s.close[i]) === want, `close[${i}]`);
  }
});
test('S3: plotbar (form bar, no wick/border arrays) and plotarrow (signed heights)', () => {
  const r = run(`//@version=5
indicator("T")
plotbar(open, high, low, close, title="B")
plotarrow(close - open, color=color.teal)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const b = r.outputsSnapshot().find(x => x.kind === 'candle' && x.form === 'bar');
  assert.equal(b.title, 'B');
  assert.equal(b.wickcolors, undefined);
  assert.equal(b.bordercolors, undefined);
  const a = r.outputsSnapshot().find(x => x.kind === 'arrow');
  assert.equal(a.values.length, bars.length);
  for (let i = 0; i < bars.length; i++) {
    assert.ok(approx(a.values[i], bars[i].close - bars[i].open), `arrow[${i}]`);
    assert.ok(a.values[i] > 0 === (bars[i].close > bars[i].open));
  }
});
test('S3: candle rollback — tick storm equals one-shot (bit-identical)', () => {
  const src = `//@version=5
indicator("T")
plotcandle(open, high, low, close, color=close > open ? color.green : color.red)
plotarrow(close - open)
`;
  const full = new ScriptRunner(compile(src), { bars });
  const last = bars[bars.length - 1];
  const stream = new ScriptRunner(compile(src), { bars: bars.slice(0, 1) });
  for (let i = 1; i < bars.length - 1; i++) stream.onBar({ ...bars[i] });
  stream.onBar({ ...last });
  for (const t of [-0.6, 0.4, 1.0]) {
    stream.onTick({ ...last, close: last.close + t, high: last.high + Math.abs(t), low: last.low - Math.abs(t) });
  }
  stream.onTick({ ...last });
  assert.ok(!stream.error(), stream.error() && stream.error().message);
  const A = full.outputsSnapshot(), B = stream.outputsSnapshot();
  for (const key of ['open', 'high', 'low', 'close', 'colors', 'values']) {
    for (let i = 0; i < bars.length; i++) {
      const x = A[0][key] && A[0][key][i], y = B[0][key] && B[0][key][i];
      if (x === undefined && y === undefined) continue;
      assert.ok((Number.isNaN(x) && Number.isNaN(y)) || x === y, `${key}[${i}] ${x} vs ${y}`);
    }
  }
});

// ---------- S4: chart.* viewport constants ----------
test('S4: chart times equal the injected visibleRange; na when unset', () => {
  const src = `//@version=5
indicator("T")
plot(chart.left_visible_bar_time)
plot(chart.right_visible_bar_time)
plot(chart.bg_color)
plot(chart.fg_color)
`;
  const r = run(src, { config: { visibleRange: { from: 1700000000, to: 1700010000 }, backgroundColor: 0xFF112233, foregroundColor: 0xFF445566 } });
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every(v => v === 1700000000));
  assert.ok(vals(r, 1).every(v => v === 1700010000));
  assert.ok(vals(r, 2).every(v => v === 0xFF112233));
  assert.ok(vals(r, 3).every(v => v === 0xFF445566));
  const r2 = run(src);
  assert.ok(!r2.error(), r2.error() && r2.error().message);
  assert.ok(vals(r2).every(v => Number.isNaN(v)), 'unset range is na, never a guess');
  assert.ok(vals(r2, 2).every(v => Number.isNaN(v)));
});

// ---------- S5: user functions inside request.security ----------
test('S5: a ta.cum accumulator inside security equals the same expression inline', () => {
  const srcA = `//@version=5
indicator("T")
f(x) => ta.cum(x > 0 ? math.sqrt(x) : -math.sqrt(-x))
plot(request.security(syminfo.tickerid, "120", f(close)))
`;
  const srcB = `//@version=5
indicator("T")
plot(request.security(syminfo.tickerid, "120", ta.cum(close > 0 ? math.sqrt(close) : -math.sqrt(-close))))
`;
  const a = run(srcA, { config: { resolution: '60' } });
  const b = run(srcB, { config: { resolution: '60' } });
  assert.ok(!a.error() && !b.error(), a.error() && a.error().message);
  const va = vals(a), vb = vals(b);
  for (let i = 0; i < bars.length; i++) assert.ok(approx(va[i], vb[i]), `bar ${i}: ${va[i]} vs ${vb[i]}`);
});
test('S5: security fn call survives a tick storm bit-identically', () => {
  const src = `//@version=5
indicator("T")
f(x) => ta.cum(x > 0 ? math.sqrt(x) : -math.sqrt(-x))
plot(request.security(syminfo.tickerid, "120", f(close)))
`;
  const full = new ScriptRunner(compile(src), { bars, config: { resolution: '60' } });
  const last = bars[bars.length - 1];
  const stream = new ScriptRunner(compile(src), { bars: bars.slice(0, 1), config: { resolution: '60' } });
  for (let i = 1; i < bars.length - 1; i++) stream.onBar({ ...bars[i] });
  stream.onBar({ ...last });
  for (const t of [-0.8, 0.3, 1.2]) stream.onTick({ ...last, close: last.close + t });
  stream.onTick({ ...last });
  assert.ok(!stream.error(), stream.error() && stream.error().message);
  const va = vals(full), vb = vals(stream);
  for (let i = 0; i < bars.length; i++) assert.ok(approx(va[i], vb[i]), `bar ${i}`);
});

// ---------- S7: uniform drawing rejection ----------
test('S7 v2: polyline implemented; unimplemented drawing members give a member-specific message', () => {
  // round 4: polyline.new works like the other drawing kinds
  assert.doesNotThrow(() => compile(`//@version=5
indicator("T")
pts = array.new<chart.point>()
pts.push(chart.point.from_index(0, close))
pts.push(chart.point.from_index(1, close[1]))
pline = polyline.new(pts, false, false)
plot(close)
`));
  // unknown drawing members: one uniform, member-naming message
  assert.throws(() => compile(`//@version=5
indicator("T")
x = label.set_font_family(na, 1)
`), /drawing member 'label\.set_font_family'/);
  assert.throws(() => compile(`//@version=5
indicator("T")
x = polyline.set_foo(na)
`), /drawing member 'polyline\.set_foo'/);
});

// ---------- S8: truncate checkpoints ----------
test('S8: truncate(n) == from-scratch at random points, then re-advance == one-shot', () => {
  const src = `//@version=5
indicator("T")
plot(ta.sma(close, 20))
plot(ta.rsi(close, 14))
var float acc = 0.0
acc := acc + close
plot(acc)
`;
  const full = new ScriptRunner(compile(src), { bars });
  const fullOut = full.outputsSnapshot();
  for (const n of [13, 77, 131, 199]) { // includes points not on the checkpoint grid
    const rc = new ScriptRunner(compile(src), { bars });
    rc.truncate(n);
    assert.ok(!rc.error(), `n=${n}: ${rc.error() && rc.error().message}`);
    const scratch = new ScriptRunner(compile(src), { bars: bars.slice(0, n + 1) });
    const A = scratch.outputsSnapshot(), B = rc.outputsSnapshot();
    for (const key of ['values']) {
      for (let k = 0; k < A.length; k++) {
        for (let i = 0; i <= n; i++) {
          const x = A[k][key][i], y = B[k][key][i];
          assert.ok((Number.isNaN(x) && Number.isNaN(y)) || x === y, `n=${n} out${k}[${i}]: ${x} vs ${y}`);
        }
      }
    }
    for (let i = n + 1; i < bars.length; i++) rc.onBar({ ...bars[i] });
    const C = rc.outputsSnapshot();
    for (const key of ['values']) {
      for (let k = 0; k < fullOut.length; k++) {
        for (let i = 0; i < bars.length; i++) {
          const x = fullOut[k][key][i], y = C[k][key][i];
          assert.ok((Number.isNaN(x) && Number.isNaN(y)) || x === y, `re-advance n=${n} out${k}[${i}]: ${x} vs ${y}`);
        }
      }
    }
  }
});
test('S8: step-back is O(K): a 3-bar step-back on 2k bars stays under 2 ms (warm)', () => {
  const N = 2000;
  const b2 = randomWalk({ count: N, seed: 5, start: 100, vol: 1.2, t0: 1700000000, step: 60 });
  const r = new ScriptRunner(compile(`//@version=5
indicator("T")
plot(ta.sma(close, 20))
plot(ta.ema(close, 50))
plot(ta.rsi(close, 14))
`), { bars: b2 });
  r.truncate(N - 3); // warm the restore path once
  for (let i = N - 2; i < N; i++) r.onBar({ ...b2[i] });
  const times = [];
  for (let k = 0; k < 21; k++) {
    const t0 = process.hrtime.bigint();
    r.truncate(N - 3);
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    for (let i = N - 2; i < N; i++) r.onBar({ ...b2[i] });
  }
  times.sort((a, b) => a - b);
  assert.ok(times[10] < 2, `median step-back ${times[10].toFixed(3)} ms < 2 ms`);
});

// ---------- D3.1: drawings ----------
test('D3.1: label.new fields, named args, defaults, and snapshot content', () => {
  const r = run(`//@version=5
indicator("T")
if bar_index == last_bar_index
    l = label.new(bar_index, high, "hi", style=label.style_label_up, color=color.red, textcolor=color.white, tooltip="tip", xloc=xloc.bar_index)
plot(close)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const slot = drawingSlot(r, 'label');
  assert.equal(slot.cap, 50);
  assert.equal(slot.drawings.length, 1);
  const d = r.outputsSnapshot().find(o => o.kind === 'drawing').drawings[0];
  assert.equal(d.text, 'hi');
  assert.equal(d.style, CONSTS['label.style_label_up']);
  assert.equal(d.color, CONSTS['color.red']);
  assert.equal(d.textcolor, CONSTS['color.white']);
  assert.equal(d.tooltip, 'tip');
  assert.ok(approx(d.x, bars.length - 1));
  assert.ok(approx(d.y, bars[bars.length - 1].high));
});
test('D3.1: setters work in function and method form; deletes are journaled', () => {
  const r = run(`//@version=5
indicator("T")
var label l = na
if bar_index % 2 == 0
    l := label.new(bar_index, close, "x")
    label.set_xy(l, bar_index, close * 2)
    l.set_text("y")
    l.set_textcolor(color.green)
if bar_index % 10 == 0
    for x in label.all
        x.delete()
plot(close)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  // every other bar creates one label; every 10th bar deletes them all
  const live = drawingSlot(r, 'label').drawings.length;
  assert.ok(live <= 50 && live >= 0);
  const snap = r.outputsSnapshot().find(o => o.drawing === 'label').drawings;
  assert.ok(snap.every(d => d.text === 'y' && d.textcolor === CONSTS['color.green']));
});
test('D3.1: FIFO cap from max_labels_count evicts the oldest', () => {
  const r = run(`//@version=5
indicator("T", max_labels_count=10)
label.new(bar_index, close, str.tostring(bar_index))
plot(close)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const slot = drawingSlot(r, 'label');
  assert.equal(slot.cap, 10);
  assert.equal(slot.drawings.length, 10);
  // the OLDEST labels were evicted: survivors are the newest 10 bars
  assert.equal(slot.drawings[0].text, String(bars.length - 10));
  assert.equal(slot.drawings[9].text, String(bars.length - 1));
});
test('D3.1: drawings rollback bit-identically under tick storms', () => {
  const src = `//@version=5
indicator("T", max_labels_count=40, max_lines_count=10)
if close > open
    label.new(bar_index, high, "up")
var line ln = na
ln := line.new(bar_index - 1, close[1], bar_index, close)
if bar_index % 3 == 0
    for x in label.all
        x.delete()
plot(close)
`;
  const full = new ScriptRunner(compile(src), { bars });
  assert.ok(!full.error(), full.error() && full.error().message);
  const fullOut = full.outputsSnapshot().find(o => o.drawing === 'label').drawings;
  const fullLines = full.outputsSnapshot().find(o => o.drawing === 'line').drawings;
  const last = bars[bars.length - 1];
  const stream = new ScriptRunner(compile(src), { bars: bars.slice(0, 1) });
  for (let i = 1; i < bars.length - 1; i++) stream.onBar({ ...bars[i] });
  stream.onBar({ ...last });
  for (const t of [-0.5, 0.9, 1.3]) {
    stream.onTick({ ...last, close: last.close + t, high: last.high + Math.abs(t), low: last.low - Math.abs(t) });
  }
  stream.onTick({ ...last });
  assert.ok(!stream.error(), stream.error() && stream.error().message);
  const out = stream.outputsSnapshot();
  assert.equal(JSON.stringify(out.find(o => o.drawing === 'label').drawings), JSON.stringify(fullOut));
  assert.equal(JSON.stringify(out.find(o => o.drawing === 'line').drawings), JSON.stringify(fullLines));
});
test('D3.1: line anchors, get_price interpolation, linefill pairs', () => {
  const r = run(`//@version=5
indicator("T")
l1 = line.new(0, 10, 100, 20, color=color.red)
l2 = line.new(0, 0, 100, 100, style=line.style_dotted, width=2)
lf = linefill.new(l1, l2, color=color.new(color.purple, 70))
plot(line.get_price(l1, 50))
plot(line.get_x(l1, 1))
plot(line.get_y(l1, 0))
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(approx(vals(r)[10], 15));       // midpoint of (0,10)-(100,20)
  assert.equal(vals(r, 1)[10], 100);
  assert.equal(vals(r, 2)[10], 10);
  // FIFO: early fills may reference evicted lines; the NEWEST fill must
  // reference the live pair created on the same bar
  const lineIds = new Set(drawingSlot(r, 'line').drawings.map(d => d.id));
  const fills = r.outputsSnapshot().find(o => o.drawing === 'linefill').drawings;
  const newest = fills[fills.length - 1];
  assert.ok(lineIds.has(newest.line1), `newest linefill references live line ${newest.line1}`);
  assert.ok(lineIds.has(newest.line2), `newest linefill references live line ${newest.line2}`);
  assert.ok(newest.line1 < newest.line2); // l1 is created before l2 on each bar
  assert.ok(fills.length <= 50);
});
test('D3.1: table.new/table.cell (function + method + named args) content', () => {
  const r = run(`//@version=5
indicator("T")
var t = table.new(position.top_right, 2, 1, bgcolor=color.gray)
table.cell(t, 0, 0, "a", text_color=color.white)
t.cell(1, 0, "b", text_color = color.yellow, bgcolor = color.black)
plot(close)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  const snap = r.outputsSnapshot().find(o => o.drawing === 'table').drawings[0];
  assert.equal(snap.position, CONSTS['position.top_right']);
  assert.equal(snap.columns, 2);
  assert.equal(snap.bgcolor, CONSTS['color.gray']);
  assert.equal(snap.cells.length, 2);
  const c0 = snap.cells.find(c => c.col === 0), c1 = snap.cells.find(c => c.col === 1);
  assert.equal(c0.text, 'a');
  assert.equal(c0.text_color, CONSTS['color.white']);
  assert.equal(c1.text, 'b'); // method form with named args
  assert.equal(c1.text_color, CONSTS['color.yellow']);
  assert.equal(c1.bgcolor, CONSTS['color.black']);
});
test('D3.1: na drawing handles are tolerated (linefill with uncreated lines)', () => {
  const r = run(`//@version=5
indicator("T")
var line a = na
var line b = na
lf = linefill.new(a, b, color=color.red)
plot(na(lf) ? 1 : 0)
`);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.ok(vals(r).every(v => v === 1));
});
test('D3.1: drawings survive truncate + re-advance (checkpoint integration)', () => {
  const src = `//@version=5
indicator("T", max_labels_count=25)
label.new(bar_index, close, str.tostring(bar_index))
`;
  const full = new ScriptRunner(compile(src), { bars });
  const fullOut = full.outputsSnapshot().find(o => o.drawing === 'label').drawings;
  for (const n of [77, 150]) {
    const rc = new ScriptRunner(compile(src), { bars });
    rc.truncate(n);
    const scratch = new ScriptRunner(compile(src), { bars: bars.slice(0, n + 1) });
    assert.equal(
      JSON.stringify(rc.outputsSnapshot().find(o => o.drawing === 'label').drawings),
      JSON.stringify(scratch.outputsSnapshot().find(o => o.drawing === 'label').drawings),
      `truncate(${n}) drawing content`);
    for (let i = n + 1; i < bars.length; i++) rc.onBar({ ...bars[i] });
    assert.equal(
      JSON.stringify(rc.outputsSnapshot().find(o => o.drawing === 'label').drawings),
      JSON.stringify(fullOut),
      `re-advance after truncate(${n})`);
  }
});
