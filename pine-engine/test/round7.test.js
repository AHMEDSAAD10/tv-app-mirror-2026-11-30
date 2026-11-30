// Round-7 contract for ScriptRunner.truncate(n) with n >= bars.length.
//
// Work order §4.2, option B: the bars cut away by an earlier truncate stay in
// the series, and a forward step rebuilds the state from the nearest clean
// checkpoint (or replays from bar 0 when there is none). So a truncate walk —
// backward and forward — equals a from-scratch run at every stop, with the
// checkpoint ladder and without it. A forward step that cannot be exact
// throws and leaves the runner untouched; it never returns a shortened or
// stale series silently.
//
// Rebuilding from a checkpoint has to restore the whole runtime state, not
// just the plot buffers: the output list with slots registered late, drawing
// records, request.security tuples of var collections, and the rollback
// baselines of a security sub-runtime parked inside a higher-timeframe bar.
// Each of those is a test here, plus the strategy() default for
// initial_capital (§4.1) and the function-call form of the trade accessors
// (§5).

import { test } from 'node:test';
import assert from 'node:assert';
import { compile, ScriptRunner, BarSeries, randomWalk } from '../index.js';

const N = 220;
const bars = randomWalk({ count: N, seed: 11, start: 100, vol: 1.5, t0: 1700006400, step: 3600 });
const cfg = { tickerid: 'TEST:SYM', resolution: '60' };
const NO_CKPT = { ...cfg, checkpointEvery: 1e9 };

// structural equality of two outputsSnapshot()s: NaN-aware, bit-exact on
// numbers, list order and member sets included
function same(a, b, path = '', out = []) {
  if (typeof a === 'function' || typeof b === 'function') return true;
  if (typeof a === 'number' && typeof b === 'number') {
    const ok = a === b || (Number.isNaN(a) && Number.isNaN(b));
    if (!ok && out.length < 4) out.push(`${path}: ${a} vs ${b}`);
    return ok;
  }
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    if (out.length < 4) out.push(`${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
    return false;
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    if (out.length < 4) out.push(`${path}: array vs object`);
    return false;
  }
  const keep = (o, k) => o[k] !== undefined && typeof o[k] !== 'function';
  const ka = Object.keys(a).filter(k => keep(a, k));
  const kb = Object.keys(b).filter(k => keep(b, k));
  if (ka.length !== kb.length) {
    if (out.length < 4) out.push(`${path}: ${ka.length} members vs ${kb.length} ([${ka.slice(0, 5)}] vs [${kb.slice(0, 5)}])`);
    return false;
  }
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) {
      if (out.length < 4) out.push(`${path}.${k}: missing on the right`);
      return false;
    }
    if (!same(a[k], b[k], `${path}.${k}`, out)) return false;
  }
  return true;
}

const programs = new Map();
function program(src) {
  if (!programs.has(src)) programs.set(src, compile(src));
  return programs.get(src);
}
function walker(src, config = cfg) {
  return new ScriptRunner(program(src), { bars: bars.slice(), config });
}

// reference: a from-scratch run over bars 0..k (cached while `data` is the
// untouched history)
const refs = new Map();
function fromScratch(src, k, data = bars) {
  const key = data === bars ? `${k}|${src}` : null;
  if (key && refs.has(key)) return refs.get(key);
  const r = new ScriptRunner(program(src), { bars: data.slice(0, k + 1), config: cfg });
  const ref = { error: r.error(), snapshot: r.outputsSnapshot() };
  if (key) refs.set(key, ref);
  return ref;
}

// the runner must hold exactly bars 0..k, computed as a from-scratch run over
// them
function check(r, src, k, what, data = bars) {
  assert.ok(!r.error(), `${what}: truncate(${k}) raised a runtime error: ${r.error() && r.error().message}`);
  assert.strictEqual(r.bars.length, k + 1, `${what}: truncate(${k}) left ${r.bars.length} bar(s)`);
  const ref = fromScratch(src, k, data);
  assert.ok(!ref.error, `${what}: the reference run over bars 0..${k} failed: ${ref.error && ref.error.message}`);
  const out = [];
  assert.ok(same(r.outputsSnapshot(), ref.snapshot, '', out),
    `${what}: truncate(${k}) differs from a from-scratch run over bars 0..${k}: ${out.join('; ')}`);
}

// outputs compared by slot (kind, drawing kind, title, id) instead of list
// position, without the drawing records of a script that reads the last-bar
// barstate flags: a feed that starts from one bar runs every bar as the last
// one, so such a script creates its table per bar — on a live chart too
function canonical(r) {
  const key = o => `${o.kind}|${o.drawing || ''}|${o.title || ''}|${o.id === undefined ? '' : o.id}`;
  return r.outputsSnapshot()
    .map(o => {
      if (o.drawing && r.runtime().usesLastBarstate) { const c = { ...o }; delete c.drawings; return c; }
      return o;
    })
    .sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

// the outputs from bar `from` on — the bars a feed delivered. Before that
// the two runners lived different sessions (history vs live), which a script
// reading the last-bar barstate flags writes into its plot values
function fedSince(r, from) {
  return canonical(r).map(o => {
    const c = { ...o };
    for (const k of ['values', 'colors', 'open', 'high', 'low', 'close', 'topColors', 'bottomColors', 'wickcolors', 'bordercolors', 'texts', 'messages']) {
      if (Array.isArray(c[k])) c[k] = c[k].slice(from);
    }
    return c;
  });
}

// scripts: a strategy, a study with every stateful slot kind, a security
// tuple of var collections, and two studies that read the last-bar barstate
// flags (checkpoints taken at a bar that ran as the last bar are not used)
const STRATEGY = `//@version=5
strategy("S", initial_capital=20000, commission_type=strategy.commission.percent, commission_value=0.05)
fast = ta.ema(close, 9)
slow = ta.ema(close, 21)
if ta.crossover(fast, slow)
    strategy.entry("L", strategy.long)
if ta.crossunder(fast, slow)
    strategy.close("L")
plot(fast, "fast")
plot(strategy.equity, "equity")
plot(strategy.closedtrades > 0 ? strategy.closedtrades.profit(strategy.closedtrades - 1) : na, "last profit")
`;

const RICH = `//@version=5
indicator("R", overlay=true)
var array<float> acc = array.new_float()
var matrix<float> m = matrix.new<float>()
var map<string, float> weights = map.new<string, float>()
if bar_index % 3 == 0
    array.push(acc, close)
if bar_index % 5 == 0
    matrix.add_row(m, 0, array.from<float>(close, volume))
map.put(weights, str.tostring(bar_index % 4), close)
var table t = na
if bar_index == 60
    t := table.new(position.top_right, 2, 1)
if not na(t) and bar_index % 20 == 0
    table.cell(t, 0, 0, str.tostring(array.size(acc)))
plot(array.size(acc), "size")
plot(matrix.rows(m), "rows")
plot(map.get(weights, str.tostring(bar_index % 4)), "weight")
plot(ta.rsi(close, 14), "rsi")
hline(70)
if bar_index >= 130
    plot(close, "late")
if ta.crossover(close, ta.sma(close, 10))
    label.new(bar_index, high, str.tostring(array.size(acc)))
if bar_index % 40 == 7
    line.new(bar_index - 5, low, bar_index, high, width=2)
barcolor(bar_index % 7 == 0 ? color.red : na)
alertcondition(ta.crossover(close, open), "x", "cross up")
`;

const SEC = `//@version=5
indicator("SEC")
dayData() =>
    var matrix<float> m = matrix.new<float>()
    var array<float> a = array.new_float()
    matrix.add_row(m, 0, array.from<float>(close, open))
    array.push(a, high)
    [m, a]
[m, a] = request.security(syminfo.tickerid, "1D", dayData(), lookahead=barmerge.lookahead_on)
plot(matrix.rows(m), "rows")
plot(array.size(a), "size")
plot(array.get(a, 0), "first")
plot(matrix.get(m, 0, 0), "cell")
`;

const LAST = `//@version=5
indicator("L", overlay=true)
var table t = table.new(position.top_right, 2, 2)
if barstate.islast
    table.cell(t, 0, 0, str.tostring(close))
    table.cell(t, 1, 0, str.tostring(ta.sma(close, 20)))
    label.new(bar_index, high, "last")
plot(barstate.isconfirmed ? 1 : na, "confirmed")
plot(barstate.islastconfirmedhistory ? high : na, "lastconfirmed")
plot(ta.sma(close, 20), "sma")
`;

const SEASON = SEC.replace('plot(matrix.get(m, 0, 0), "cell")', `plot(matrix.get(m, 0, 0), "cell")
var table t = table.new(position.bottom_right, 2, 1)
if barstate.islast
    table.cell(t, 0, 0, str.tostring(matrix.rows(m)))
    table.cell(t, 1, 0, str.tostring(array.size(a)))`);

const SCRIPTS = [['strategy', STRATEGY], ['rich study', RICH], ['security tuple', SEC], ['last-bar study', LAST], ['seasonality', SEASON]];

// backward / forward alternation; every distance class: within one checkpoint
// interval, across several, to and from the ends, and single steps
const STOPS = [180, 60, 0, 20, 219, 100, 101, 5, 219, 37, 36, 130, 219];

function storm(r, k) {
  const b = bars[k];
  for (const d of [0.1, -0.2, 0.05, 0.3]) {
    r.onTick({ ...b, close: b.close + d, high: Math.max(b.high, b.close + d), low: Math.min(b.low, b.close + d) });
  }
  r.onTick({ ...b }); // ends on the original bar
}

// record the checkpoints a forward/backward step restores and the bars it
// replays
function spy(r) {
  const rt = r.runtime();
  const rec = { restored: [], runs: 0, rewound: 0, reset: 0 };
  const restore = rt.restoreCkpt.bind(rt);
  rt.restoreCkpt = cp => { rec.restored.push(cp.bar); return restore(cp); };
  const run = rt.runProgram.bind(rt);
  rt.runProgram = () => { rec.runs++; return run(); };
  const rewind = rt.rewind.bind(rt);
  rt.rewind = () => { rec.rewound++; return rewind(); };
  const reset = rt.reset.bind(rt);
  rt.reset = () => { rec.reset++; return reset(); };
  return rec;
}

const unchanged = (r, snap, k, what) => {
  assert.strictEqual(r.bars.length, snap.length, `${what}: truncate(${k}) was rejected but changed the length`);
  const out = [];
  assert.ok(same(r.outputsSnapshot(), snap.outputs, '', out), `${what}: truncate(${k}) was rejected but changed the outputs: ${out.join('; ')}`);
  assert.strictEqual(r.runtime().lastBar, snap.lastBar, `${what}: truncate(${k}) was rejected but moved the runtime`);
};
const before = r => ({ length: r.bars.length, lastBar: r.runtime().lastBar, outputs: r.outputsSnapshot() });

// ------------------------------------------------------------- §4.1
test('V6 §4.1: strategy() default initial_capital is 1,000,000; an explicit value is kept', () => {
  const read = src => {
    const r = new ScriptRunner(compile(src), { bars: bars.slice(), config: cfg });
    assert.ok(!r.error(), r.error() && r.error().message);
    assert.strictEqual(r.runtime().stratVar('initial_capital'), r.plotValues(0).get(N - 1), 'strategy.initial_capital == stratVar');
    return r.plotValues(0).get(N - 1);
  };
  assert.strictEqual(read(`//@version=5
strategy("t")
plot(strategy.initial_capital)
`), 1000000);
  assert.strictEqual(read(`//@version=5
strategy("t", initial_capital=5000)
plot(strategy.initial_capital)
`), 5000);
});

// ------------------------------------------------------------- §4.2
test('V6 §4.2: truncate(120) then truncate(150) == a from-scratch run over bars 0..150', () => {
  for (const [name, src] of SCRIPTS) {
    for (const [label, config] of [['checkpoints', cfg], ['no checkpoints', NO_CKPT]]) {
      const r = walker(src, config);
      r.truncate(120);
      check(r, src, 120, `${name} (${label})`);
      assert.strictEqual(r.bars.retained, N, `${name}: the cut bars are retained`);
      r.truncate(150);
      check(r, src, 150, `${name} (${label})`);
    }
  }
});

test('V6 §4.2: a backward/forward walk == from-scratch at every stop', () => {
  for (const [name, src] of SCRIPTS) {
    for (const [label, config] of [['checkpoints', cfg], ['no checkpoints', NO_CKPT]]) {
      const r = walker(src, config);
      for (const k of STOPS) {
        r.truncate(k);
        check(r, src, k, `${name} walk (${label})`);
      }
    }
  }
});

test('V6 §4.2: tick storms restored at every stop keep the cut bars usable', () => {
  for (const [name, src] of SCRIPTS) {
    const r = walker(src);
    for (const k of STOPS) {
      r.truncate(k);
      storm(r, k);
      check(r, src, k, `${name} storm`);
    }
  }
});

test('V6 §4.2: a forward step that cannot be exact throws and leaves the runner untouched', () => {
  // nothing was ever cut
  const whole = new ScriptRunner(program(RICH), { bars: bars.slice(0, 121), config: cfg });
  const snap = before(whole);
  assert.throws(() => whole.truncate(150), /truncate\(150\): cannot re-advance/);
  unchanged(whole, snap, 150, 'never cut');
  // a storm in progress: the forming bar differs from the bar the tail was kept for
  const r = walker(RICH);
  r.truncate(100);
  const b = bars[100];
  const changed = { ...b, close: b.close + 0.25, high: Math.max(b.high, b.close + 0.25) };
  r.onTick(changed);
  const mid = before(r);
  assert.throws(() => r.truncate(110), /cannot re-advance.*forming bar changed/);
  unchanged(r, mid, 110, 'storm in progress');
  r.onTick({ ...b }); // the storm ends on the original bar: the tail is back
  r.truncate(110);
  check(r, RICH, 110, 'after the storm');
});

test('V6 §4.2: a bar that changed and became final ends the tail; feeding bars by hand == streaming the revised data', () => {
  const K = 100, STEP = 10;
  for (const [name, src] of SCRIPTS) {
    const r = walker(src);
    r.truncate(K);
    const b = bars[K];
    const changed = { ...b, close: b.close + 0.25, high: Math.max(b.high, b.close + 0.25) };
    r.onTick(changed);
    r.onBar(bars[K + 1]); // the changed bar is final now
    const snap = before(r);
    assert.throws(() => r.truncate(K + STEP), /cannot re-advance/, `${name}: forward over the revised bar`);
    unchanged(r, snap, K + STEP, `${name} revised bar`);
    // back onto the revised bar itself is exact
    r.truncate(K);
    const revised = bars.slice();
    revised[K] = changed;
    check(r, src, K, `${name} revised`, revised);
    assert.throws(() => r.truncate(K + STEP), /cannot re-advance/, `${name}: forward with nothing retained`);
    // new data goes in with onBar(): the result is the one a feed gets
    for (let j = K + 1; j <= K + STEP; j++) r.onBar(bars[j]);
    const stream = new ScriptRunner(program(src), { bars: revised.slice(0, 1), config: cfg });
    for (let j = 1; j <= K + STEP; j++) stream.onBar(revised[j]);
    assert.ok(!stream.error() && !r.error(), `${name}: ${String((stream.error() || r.error() || {}).message)}`);
    const out = [];
    assert.ok(same(fedSince(r, K + 1), fedSince(stream, K + 1), '', out), `${name}: bars fed by hand differ from streaming: ${out.join('; ')}`);
    if (!r.runtime().usesLastBarstate) {
      // without last-bar dependence both are also the from-scratch run
      check(r, src, K + STEP, `${name} fed by hand`, revised);
    }
  }
});

test('V6 §4.2: re-sent bars — identical bars keep the tail, a differing bar ends it', () => {
  const r = walker(RICH);
  r.truncate(100);
  r.onBar({ ...bars[101] }); // the same bar again, nothing changed
  r.truncate(150);
  check(r, RICH, 150, 'identical re-sent bar');
  r.truncate(100);
  const other = { ...bars[101], close: bars[101].close + 0.5 };
  r.onBar(other); // this bar is not the one that was cut away
  const revised = bars.slice();
  revised[101] = other;
  r.truncate(101);
  check(r, RICH, 101, 'differing re-sent bar', revised);
  assert.throws(() => r.truncate(102), /cannot re-advance/, 'the bars after the differing one are not its continuation');
});

test('V6 §4.2: truncate(-1) empties the series in place; a forward step from there == from-scratch', () => {
  for (const [name, src] of SCRIPTS) {
    const r = walker(src);
    const ladder = r.runtime().ckpts.length;
    assert.ok(ladder > 0, `${name}: checkpoints were taken`);
    const rec = spy(r);
    r.truncate(-1);
    assert.strictEqual(r.bars.length, 0, `${name}: truncate(-1)`);
    assert.strictEqual(rec.rewound, 1, `${name}: truncate(-1) rewinds in place`);
    assert.strictEqual(rec.reset, 0, `${name}: truncate(-1) does not reset`);
    assert.strictEqual(r.runtime().ckpts.length, ladder, `${name}: the checkpoints further on survive`);
    r.truncate(0);
    check(r, src, 0, `${name} from empty`);
    r.truncate(N - 1);
    check(r, src, N - 1, `${name} from empty`);
  }
});

test('V6 §4.2: a forward step restores the nearest checkpoint ahead and replays only up to the stop', () => {
  // checkpoints at 31, 63, 95, 127, 159, 191 for a 220-bar history
  const r = walker(RICH);
  r.truncate(60);
  let rec = spy(r);
  r.truncate(190);
  assert.deepStrictEqual(rec.restored, [159], 'restored the checkpoint at 159');
  assert.strictEqual(rec.runs, 190 - 159, 'replayed bars 160..190');
  check(r, RICH, 190, 'forward over three checkpoints');
  // a single step over a checkpoint boundary takes it too
  rec = spy(r);
  r.truncate(220 - 1);
  assert.deepStrictEqual(rec.restored, [191], 'restored the checkpoint at 191');
  assert.strictEqual(rec.runs, (220 - 1) - 191, 'replayed bars 192..219');
  check(r, RICH, 219, 'forward onto the last checkpoint');
  // without a ladder the forward step continues from the live bar
  const s = walker(RICH, NO_CKPT);
  s.truncate(60);
  rec = spy(s);
  s.truncate(190);
  assert.deepStrictEqual(rec.restored, [], 'no checkpoint to restore');
  assert.strictEqual(rec.runs, 190 - 60, 'replayed bars 61..190');
  check(s, RICH, 190, 'forward without checkpoints');
});

test('V6 §4.2: restored state is exact — late slots, slot order, drawings, a var table created mid-history', () => {
  const r = walker(RICH);
  assert.deepStrictEqual(r.outputs().map(o => o.title || o.drawing || o.kind), fromScratch(RICH, N - 1).snapshot.map(o => o.title || o.drawing || o.kind));
  const titles = snap => snap.map(o => o.title || o.drawing || o.kind);
  const full = titles(fromScratch(RICH, N - 1).snapshot);
  assert.ok(full.includes('late'), 'the late plot is listed by a from-scratch run');
  for (const k of [100, 129, 130, 131, 160, 219, 59, 60, 61]) {
    r.truncate(k);
    assert.deepStrictEqual(r.outputs().map(o => o.title || o.drawing || o.kind), titles(fromScratch(RICH, k).snapshot), `slot list at truncate(${k})`);
    check(r, RICH, k, 'rich study');
  }
  const tables = snap => snap.filter(o => o.drawing === 'table').map(o => o.drawings);
  assert.deepStrictEqual(tables(r.outputsSnapshot()), tables(fromScratch(RICH, 61).snapshot), 'table record after the walk');
  assert.strictEqual(r.outputsSnapshot().filter(o => o.drawing === 'table').length, 1, 'one table');
  assert.strictEqual(r.outputsSnapshot().filter(o => o.drawing === 'table')[0].drawings.length, 1, 'one table record');
});

test('V6 §4.2: request.security tuple of var collections — the parked sub-runtime keeps its rollback baselines', () => {
  for (const [name, src] of [['security tuple', SEC], ['seasonality', SEASON]]) {
    for (const config of [cfg, NO_CKPT]) {
      const r = walker(src, config);
      const ref = fromScratch(src, N - 1).snapshot;
      const rows = i => ref.find(o => o.title === 'rows').values[i];
      // rows only grows when a higher-timeframe bar closes
      let grown = 0;
      for (let i = 1; i < N; i++) if (rows(i) !== rows(i - 1)) grown++;
      assert.ok(grown >= 5, `${name}: the tuple grows over the history (${grown} times)`);
      for (const k of [150, 100, 101, 219, 130, 131, 60, 219]) {
        r.truncate(k);
        check(r, src, k, `${name}`);
        assert.strictEqual(r.plotValues('rows').get(k), rows(k), `${name}: rows at truncate(${k})`);
      }
    }
  }
});

test('V6 §4.2: a script that reads the last-bar barstate flags — walk == from-scratch', () => {
  for (const [name, src] of [['last-bar study', LAST], ['seasonality', SEASON]]) {
    for (const config of [cfg, NO_CKPT]) {
      const r = walker(src, config);
      assert.ok(r.runtime().usesLastBarstate, `${name}: the script reads the last-bar flags`);
      for (const k of STOPS) {
        r.truncate(k);
        check(r, src, k, `${name} walk`);
        // a checkpoint taken at a bar that ran as the last bar is never used
        assert.ok(r.runtime().ckpts.every(c => !c.last), `${name}: no checkpoint of the ladder is marked at truncate(${k})`);
      }
    }
  }
});

test('V6 §4.2: after a streaming session the first backward cut replays, the steps after it restore', () => {
  // every bar arrived live, so every bar ran as the last one
  const r = new ScriptRunner(program(LAST), { bars: bars.slice(0, 1), config: cfg });
  for (let k = 1; k < N; k++) r.onBar(bars[k]);
  assert.ok(r.runtime().ckpts.length > 0 && r.runtime().ckpts.every(c => c.last), 'every checkpoint was taken at a bar that ran as the last one');
  let rec = spy(r);
  r.truncate(100);
  assert.deepStrictEqual(rec.restored, [], 'no usable checkpoint: replay from bar 0');
  assert.strictEqual(rec.runs, 101, 'replayed bars 0..100');
  check(r, LAST, 100, 'last-bar study after streaming');
  rec = spy(r);
  r.truncate(101); // one bar forward
  assert.deepStrictEqual(rec.restored, [95], 'the checkpoint re-taken by the replay is used');
  assert.strictEqual(rec.runs, 101 - 95, 'replayed bars 96..101');
  check(r, LAST, 101, 'last-bar study, one bar forward');
  // a script without last-bar dependence restores straight away
  const s = new ScriptRunner(program(RICH), { bars: bars.slice(0, 1), config: cfg });
  for (let k = 1; k < N; k++) s.onBar(bars[k]);
  rec = spy(s);
  s.truncate(100);
  assert.deepStrictEqual(rec.restored, [95], 'checkpoints taken by onBar() are clean');
  assert.strictEqual(rec.runs, 100 - 95, 'replayed bars 96..100');
  check(s, RICH, 100, 'rich study after streaming');
});

test('V6 §4.2: bad n is a RangeError and changes nothing', () => {
  const r = walker(RICH);
  r.truncate(120);
  const snap = before(r);
  for (const n of [1.5, NaN, '2', -2, Infinity]) {
    assert.throws(() => r.truncate(n), RangeError, `truncate(${String(n)})`);
    unchanged(r, snap, n, 'bad n');
  }
  r.truncate(150); // still usable
  check(r, RICH, 150, 'after bad n');
});

test('V6 §4.2: BarSeries keeps the bars cut away and reports where the usable tail ends', () => {
  // visible bars 0..2, the forming bar is 2; forwardLimit() is the last
  // index a forward step can reach
  const bs = new BarSeries(bars.slice(0, 5));
  bs.truncate(3);
  assert.strictEqual(bs.length, 3);
  assert.strictEqual(bs.retained, 5);
  assert.strictEqual(bs.tailBlocked(), false);
  assert.strictEqual(bs.forwardLimit(), 4, 'the whole tail');
  // a storm on the forming bar blocks the tail only while it lasts
  const changed = { ...bars[2], close: bars[2].close + 1 };
  bs.updateBar(changed);
  assert.strictEqual(bs.tailBlocked(), true);
  assert.strictEqual(bs.forwardLimit(), 2);
  assert.throws(() => bs.reveal(4), RangeError);
  bs.updateBar(bars[2]);
  assert.strictEqual(bs.tailBlocked(), false);
  assert.strictEqual(bs.forwardLimit(), 4);
  // a changed bar that becomes final ends the tail after it
  bs.updateBar(changed);
  bs.appendBar(bars[3]);
  assert.strictEqual(bs.retained, 4);
  assert.strictEqual(bs.tailBlocked(), false);
  assert.strictEqual(bs.forwardLimit(), 3);
  assert.throws(() => bs.reveal(5), /exceeds the 4 retained/);
  bs.truncate(3); // the changed bar is the forming bar again, as it became final
  assert.strictEqual(bs.forwardLimit(), 3);
  bs.updateBar(bars[2]); // any change to it blocks what follows
  assert.strictEqual(bs.tailBlocked(), true);
  assert.strictEqual(bs.forwardLimit(), 2);
  // a re-sent bar: identical keeps the tail, a differing one ends after it
  const rs = new BarSeries(bars.slice(0, 5));
  rs.truncate(2);
  rs.appendBar({ ...bars[2] });
  assert.strictEqual(rs.forwardLimit(), 4);
  rs.truncate(2);
  rs.appendBar({ ...bars[2], close: bars[2].close + 1 });
  assert.strictEqual(rs.forwardLimit(), 2);
  // a cut below a changed forming bar: it is final as it stands
  const cut = new BarSeries(bars.slice(0, 5));
  cut.truncate(4);
  cut.updateBar({ ...bars[3], close: bars[3].close + 1 });
  cut.truncate(1);
  assert.strictEqual(cut.forwardLimit(), 3);
});

// ------------------------------------------------------------- §5
test('V6 §5: trade accessors are function calls; the bare names are the counts', () => {
  const src = `//@version=5
strategy("S")
if bar_index == 10
    strategy.entry("L", strategy.long)
if bar_index == 15
    strategy.close("L")
plot(strategy.closedtrades, "n")
plot(strategy.closedtrades.entry_price(0), "ep")
plot(strategy.closedtrades.profit(0), "pr")
plot(strategy.opentrades, "on")
plot(strategy.opentrades.entry_price(0), "oep")
`;
  const r = new ScriptRunner(compile(src), { bars: bars.slice(), config: cfg });
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(r.plotValues('n').get(N - 1), 1, 'one closed trade at the end');
  assert.strictEqual(r.plotValues('on').get(N - 1), 0, 'none open at the end');
  assert.strictEqual(r.plotValues('n').get(14), 0, 'the trade is still open at its exit bar');
  assert.strictEqual(r.plotValues('ep').get(N - 1), bars[11].open, 'a market order fills at the next open');
  assert.ok(Number.isFinite(r.plotValues('pr').get(N - 1)), 'profit is a number');
  assert.ok(Number.isNaN(r.plotValues('oep').get(N - 1)), 'entry_price of a trade that is not open');
  // the same through a truncate round trip
  r.truncate(100);
  r.truncate(N - 1);
  check(r, src, N - 1, 'trade accessors');
});
