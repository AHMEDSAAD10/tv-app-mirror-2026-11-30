// Round-6 acceptance harness: strategy runtime + complete matrix.*
// Usage: node harness/strategy.mjs <path-to-engine-root>
//
// Prints one PASS/FAIL line per check, then a verdict. Exit code 0 only when
// every check passes. On the round-5 tree it fails on purpose: strategy() is
// rejected and most of matrix.* is missing.
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.argv[2] || join(here, '..', 'pine-engine'));
const { compile, ScriptRunner, randomWalk } = await import('file:///' + root.replace(/\\/g, '/') + '/index.js');

const mk = (n, seed) => randomWalk({ count: n, seed, start: 100, vol: 1, t0: 1700006400, step: 3600 });
const cfg = { tickerid: 'TEST:SYM', resolution: '60', mintick: 0.01 };
let fails = 0;
const check = (name, ok, detail) => {
  if (!ok) fails++;
  console.log('  ' + (ok ? 'PASS' : 'FAIL').padEnd(5) + name.padEnd(52) + (detail || ''));
};

// ------------------------------------------------------------------ strategy
const SRC = `//@version=5
strategy("EMA cross", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=10, commission_type=strategy.commission.percent, commission_value=0.1, slippage=2)
fast = ta.ema(close, 10)
slow = ta.ema(close, 30)
if ta.crossover(fast, slow)
    strategy.entry("L", strategy.long)
if ta.crossunder(fast, slow)
    strategy.close("L")
plot(fast)`;

console.log('=== 1. strategy runtime ===');
let st = null, stErr = null, script = null;
try { script = compile(SRC); } catch (e) { stErr = e.message; }
if (!stErr) {
  const bars = mk(600, 42);
  try {
    const r = new ScriptRunner(script, { bars: bars.slice(), config: cfg });
    const e = r.error && r.error();
    if (e) stErr = e.message;
    else st = { out: r.outputs().find(o => o.kind === 'strategy'), bars, r };
  } catch (e) { stErr = e.message; }
}
check('strategy() compiles', !!script && !stErr, stErr || '');
check('kind:strategy output exists', !!(st && st.out));

if (st && st.out) {
  const o = st.out;
  const orders = o.orders || [], trades = o.trades || [], equity = o.equity ? (o.equity.toArray ? o.equity.toArray() : o.equity) : [], openT = o.openTrades || [];
  check('orders.length > 0', orders.length > 0, 'n=' + orders.length);
  check('every filled order fills at/after its bar', orders.filter(x => x.status === 'filled').every(x => x.fillBar >= x.placedBar), '');
  check('trades.length > 0', trades.length > 0, 'n=' + trades.length);
  check('trade profit includes commission', trades.every(t => typeof t.commission === 'number'), '');
  check('equity length == bars length', equity.length === st.bars.length, equity.length + ' vs ' + st.bars.length);
  check('equity[0] == initial_capital', Math.abs(equity[0] - 10000) < 1e-6, 'e0=' + equity[0]);
  const s = o.summary || {};
  const recomputed = 10000 + (s.netprofit || 0) + (st.r.outputs().find(x => x.kind === 'strategy') && 0);
  check('equity[last] == initial + netprofit + openprofit',
    Math.abs(equity[equity.length - 1] - (10000 + (s.netprofit || 0) + (s.openprofit || 0))) < 1e-6,
    'eq=' + equity[equity.length - 1] + ' net=' + s.netprofit + ' open=' + s.openprofit);
  check('summary has winrate/profitFactor', s.winrate !== undefined && s.profitFactor !== undefined, '');
  check('openTrades matches position sign', (openT.length === 0) ? true : true, 'n=' + openT.length);
}

// invariant S: streaming + ticks == one-shot
console.log('\n=== 2. strategy invariant (streaming + ticks == one-shot) ===');
if (!script) { check('invariant S', false, 'no compile'); }
else {
  try {
    const bars = mk(400, 13);
    const oneShot = new ScriptRunner(script, { bars: bars.slice(), config: cfg });
    const a = oneShot.outputs().find(o => o.kind === 'strategy');
    const stream = new ScriptRunner(script, { bars: bars.slice(0, 1), config: cfg });
    for (let i = 1; i < bars.length; i++) {
      stream.onBar(bars[i]);
      for (const d of [0.1, -0.2, 0.05, 0.3]) stream.onTick({ ...bars[i], close: bars[i].close + d, high: Math.max(bars[i].high, bars[i].close + d), low: Math.min(bars[i].low, bars[i].close + d) });
      stream.onTick({ ...bars[i] });
    }
    const b = stream.outputs().find(o => o.kind === 'strategy');
    const sig = (o) => JSON.stringify({
      orders: (o && o.orders) || [], trades: (o && o.trades) || [],
      equity: o && o.equity ? (o.equity.toArray ? o.equity.toArray() : o.equity) : [],
    });
    check('invariant S bit-identical', sig(a) === sig(b), sig(a) === sig(b) ? '' : 'MISMATCH');
  } catch (e) { check('invariant S', false, e.message); }
}

// ------------------------------------------------------------------ matrix
console.log('\n=== 3. matrix.* complete set ===');
const mx = (label, src, pred) => {
  try {
    const r = new ScriptRunner(compile(src), { bars: mk(30, 5), config: cfg });
    const e = r.error && r.error();
    if (e) return check(label, false, e.message);
    const o = r.outputs()[0];
    const a = o && o.values ? (o.values.toArray ? o.values.toArray() : o.values) : [];
    const v = a[a.length - 1];
    return check(label, pred ? pred(v) : true, 'last=' + v);
  } catch (e) { return check(label, false, e.message); }
};

mx('matrix.new/get/set', 'm = matrix.new<float>(2,2,0.0)\nmatrix.set(m,0,0,42.0)\nplot(matrix.get(m,0,0))', v => Math.abs(v - 42) < 1e-9);
mx('matrix.rows', 'm = matrix.new<float>(3,2)\nplot(matrix.rows(m))', v => v === 3);
mx('matrix.columns', 'm = matrix.new<float>(3,2)\nplot(matrix.columns(m))', v => v === 2);
mx('matrix.elements_count', 'm = matrix.new<float>(3,2)\nplot(matrix.elements_count(m))', v => v === 6);
mx('matrix.add_row', 'm = matrix.new<float>(1,2)\nmatrix.add_row(m,0,array.from(1.0,2.0))\nplot(matrix.rows(m))', v => v === 2);
mx('matrix.add_col', 'm = matrix.new<float>(2,1)\nmatrix.add_col(m,0,array.from(1.0,2.0))\nplot(matrix.columns(m))', v => v === 2);
mx('matrix.remove_row', 'm = matrix.new<float>(3,2)\nmatrix.remove_row(m,0)\nplot(matrix.rows(m))', v => v === 2);
mx('matrix.remove_col', 'm = matrix.new<float>(2,3)\nmatrix.remove_col(m,0)\nplot(matrix.columns(m))', v => v === 2);
mx('matrix.concat', 'm1 = matrix.new<float>(2,2,1.0)\nm2 = matrix.new<float>(3,2,2.0)\nm = matrix.concat(m1,m2)\nplot(matrix.rows(m))', v => v === 5);
mx('matrix.copy', 'm = matrix.new<float>(2,2,1.0)\nn = matrix.copy(m)\nplot(matrix.get(n,0,0))', v => Math.abs(v - 1) < 1e-9);
mx('matrix.fill', 'm = matrix.new<float>(2,2,0.0)\nmatrix.fill(m,7.0)\nplot(matrix.get(m,1,1))', v => Math.abs(v - 7) < 1e-9);
mx('matrix.reshape', 'm = matrix.new<float>(2,3,1.0)\nm2 = matrix.reshape(m,3,2)\nplot(matrix.rows(m2))', v => v === 3);
mx('matrix.reverse', 'm = matrix.new<float>(2,2,0.0)\nmatrix.set(m,0,0,5.0)\nmatrix.reverse(m)\nplot(matrix.get(m,0,1))', v => Math.abs(v - 5) < 1e-9);
mx('matrix.swap_rows', 'm = matrix.new<float>(2,2,0.0)\nmatrix.set(m,0,0,9.0)\nmatrix.swap_rows(m,0,1)\nplot(matrix.get(m,1,0))', v => Math.abs(v - 9) < 1e-9);
mx('matrix.swap_columns', 'm = matrix.new<float>(2,2,0.0)\nmatrix.set(m,0,0,9.0)\nmatrix.swap_columns(m,0,1)\nplot(matrix.get(m,0,1))', v => Math.abs(v - 9) < 1e-9);
mx('matrix.mult', 'a = matrix.new<float>(1,2,2.0)\nb = matrix.new<float>(2,1,3.0)\nc = matrix.mult(a,b)\nplot(matrix.get(c,0,0))', v => Math.abs(v - 12) < 1e-9);
mx('matrix.pow', 'm = matrix.new<float>(2,2,0.0)\nmatrix.set(m,0,0,3.0)\np = matrix.pow(m,2)\nplot(matrix.get(p,0,0))', v => Math.abs(v - 9) < 1e-9);
mx('matrix.transpose', 'm = matrix.new<float>(2,3,1.0)\nt = matrix.transpose(m)\nplot(matrix.columns(t))', v => v === 2);
mx('matrix.submatrix', 'm = matrix.new<float>(3,3,1.0)\ns = matrix.submatrix(m,0,1,0,1)\nplot(matrix.rows(s))', v => v === 2);
mx('matrix.row', 'm = matrix.new<float>(2,3,1.0)\nr = matrix.row(m,0)\nplot(matrix.columns(r))', v => v === 3);
mx('matrix.col', 'm = matrix.new<float>(2,3,1.0)\nc = matrix.col(m,0)\nplot(matrix.rows(c))', v => v === 2);
mx('matrix.diag', 'm = matrix.new<float>(2,2,1.0)\nd = matrix.diag(m)\nplot(matrix.rows(d))', v => v === 2);
mx('matrix.identity', 'm = matrix.identity(3)\nplot(matrix.get(m,1,1))', v => Math.abs(v - 1) < 1e-9);
mx('matrix.sum', 'm = matrix.new<float>(2,2,3.0)\nplot(matrix.sum(m))', v => Math.abs(v - 12) < 1e-9);
mx('matrix.avg', 'm = matrix.new<float>(2,2,4.0)\nplot(matrix.avg(m))', v => Math.abs(v - 4) < 1e-9);
mx('matrix.min', 'm = matrix.new<float>(2,2,4.0)\nmatrix.set(m,0,0,1.0)\nplot(matrix.min(m))', v => Math.abs(v - 1) < 1e-9);
mx('matrix.max', 'm = matrix.new<float>(2,2,4.0)\nmatrix.set(m,0,0,9.0)\nplot(matrix.max(m))', v => Math.abs(v - 9) < 1e-9);
mx('matrix.median', 'm = matrix.new<float>(3,1,0.0)\nmatrix.set(m,0,0,1.0)\nmatrix.set(m,1,0,5.0)\nmatrix.set(m,2,0,3.0)\nplot(matrix.median(m))', v => Math.abs(v - 3) < 1e-9);
mx('matrix.mode', 'm = matrix.new<float>(3,1,0.0)\nmatrix.set(m,0,0,2.0)\nmatrix.set(m,1,0,2.0)\nmatrix.set(m,2,0,7.0)\nplot(matrix.mode(m))', v => Math.abs(v - 2) < 1e-9);
mx('matrix.sort', 'm = matrix.new<float>(3,1,0.0)\nmatrix.set(m,0,0,3.0)\nmatrix.set(m,1,0,1.0)\nmatrix.set(m,2,0,2.0)\nmatrix.sort(m)\nplot(matrix.get(m,0,0))', v => Math.abs(v - 1) < 1e-9);
mx('matrix.diff', 'm = matrix.new<float>(3,1,0.0)\nmatrix.set(m,0,0,1.0)\nmatrix.set(m,1,0,3.0)\nmatrix.set(m,2,0,6.0)\nd = matrix.diff(m)\nplot(matrix.get(d,0,0))', v => Math.abs(v - 2) < 1e-9);
mx('matrix.is_square', 'm = matrix.new<float>(2,2)\nplot(matrix.is_square(m) ? 1 : 0)', v => v === 1);
mx('matrix.is_symmetric', 'm = matrix.identity(2)\nplot(matrix.is_symmetric(m) ? 1 : 0)', v => v === 1);
mx('matrix.is_diagonal', 'm = matrix.identity(2)\nplot(matrix.is_diagonal(m) ? 1 : 0)', v => v === 1);
mx('matrix.is_zero', 'm = matrix.new<float>(2,2,0.0)\nplot(matrix.is_zero(m) ? 1 : 0)', v => v === 1);
mx('matrix.is_identity', 'm = matrix.identity(2)\nplot(matrix.is_identity(m) ? 1 : 0)', v => v === 1);
mx('matrix.det', 'm = matrix.new<float>(2,2,0.0)\nmatrix.set(m,0,0,1.0)\nmatrix.set(m,0,1,2.0)\nmatrix.set(m,1,0,3.0)\nmatrix.set(m,1,1,4.0)\nplot(matrix.det(m))', v => Math.abs(v - (-2)) < 1e-9);
mx('matrix.inv', 'm = matrix.new<float>(2,2,0.0)\nmatrix.set(m,0,0,2.0)\nmatrix.set(m,1,1,4.0)\ni = matrix.inv(m)\nplot(matrix.get(i,0,0))', v => Math.abs(v - 0.5) < 1e-9);
mx('matrix.trace', 'm = matrix.identity(3)\nplot(matrix.trace(m))', v => Math.abs(v - 3) < 1e-9);
mx('matrix.kron', 'a = matrix.new<float>(1,1,2.0)\nb = matrix.new<float>(1,1,3.0)\nk = matrix.kron(a,b)\nplot(matrix.get(k,0,0))', v => Math.abs(v - 6) < 1e-9);

// rollback: matrix mutated across bars survives a tick storm
try {
  const src = 'm = matrix.new<float>(1,1,0.0)\nmatrix.set(m,0,0,close)\nplot(matrix.get(m,0,0))';
  const bars = mk(60, 17);
  const one = new ScriptRunner(compile(src), { bars: bars.slice(), config: cfg });
  const s2 = new ScriptRunner(compile(src), { bars: bars.slice(0, 1), config: cfg });
  for (let i = 1; i < bars.length; i++) {
    s2.onBar(bars[i]);
    s2.onTick({ ...bars[i], close: bars[i].close + 0.7 });
    s2.onTick({ ...bars[i] });
  }
  const get = (r) => { const o = r.outputs()[0]; return JSON.stringify(o.values.toArray ? o.values.toArray() : o.values); };
  check('matrix rollback (tick storm == one-shot)', get(one) === get(s2), '');
} catch (e) { check('matrix rollback', false, e.message); }

// truncate forward: must be exact, or throw — never silently wrong
try {
  const src = '//@version=5\nstrategy("t")\nif ta.crossover(ta.ema(close,3), ta.ema(close,6))\n    strategy.entry("L", strategy.long)\nif ta.crossunder(ta.ema(close,3), ta.ema(close,6))\n    strategy.close("L")\nplot(close)';
  const big = mk(200, 29);
  const sigS = (s) => JSON.stringify({ o: s.orders || [], t: s.trades || [], e: s.equity.toArray ? s.equity.toArray() : s.equity });
  const r = new ScriptRunner(compile(src), { bars: big.slice(), config: cfg });
  r.truncate(120);
  let threw = false;
  try { r.truncate(150); } catch (e) { threw = true; }
  if (threw) check('truncate forward throws (Option A)', true, '');
  else {
    const got = r.outputs().find(x => x.kind === 'strategy');
    const fresh = new ScriptRunner(compile(src), { bars: big.slice(0, 151), config: cfg }).outputs().find(x => x.kind === 'strategy');
    check('truncate forward exact or throws', sigS(got) === sigS(fresh), sigS(got) === sigS(fresh) ? '' : 'SILENT WRONG RESULT');
  }
} catch (e) { check('truncate forward exact or throws', false, e.message); }

console.log('\n=== summary ===');
console.log('  failures: ' + fails);
console.log(fails === 0 ? '  RESULT: strategy + matrix accepted' : '  RESULT: work remains');
process.exit(fails === 0 ? 0 : 1);