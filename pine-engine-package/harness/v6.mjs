// Round-8 acceptance harness: the Pine v6 surface the corpus and users need.
// Usage: node harness/v6.mjs <path-to-engine-root>
//
// Prints one PASS/FAIL line per check, then a verdict. Exit code 0 only when
// every check passes. On the round-7 tree it fails on purpose: `enum`,
// runtime.log/warning and the chart.* host values are missing.
//
// Why these four:
//   enum               v6-only syntax; any pasted v6 script using it fails today
//   runtime.log        v6 Pine Logs pane; 0 uses in the corpus but users expect it
//   runtime.warning    same, non-fatal channel
//   chart.*_visible_*  compiles today but silently returns na without a host feed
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

// Run a source, return { value, runner, error } with value = last value of plot 0.
function run(src, opts = {}) {
  const bars = opts.bars || mk(60, 7);
  let script;
  try {
    script = compile(src);
  } catch (e) {
    return { runner: null, error: e.message, value: null, compileError: true };
  }
  try {
    const r = new ScriptRunner(script, { bars: bars.slice(), config: { ...cfg, ...(opts.config || {}) } });
    const err = r.error && r.error();
    const vals = r.plotValues(0);
    return { runner: r, error: err ? err.message : null, value: vals ? Array.from(vals.toArray()).at(-1) : null };
  } catch (e) {
    return { runner: null, error: e.message, value: null };
  }
}

// ------------------------------------------------------------------ enum
console.log('=== 1. enum (Pine v6) ===');
{
  const src = `//@version=6
indicator("t")
enum Direction
    long = "Long"
    short = "Short"
d = Direction.long
plot(d == "Long" ? 1 : 0)`;
  const r = run(src);
  check('enum declaration + member access', !r.error && r.value === 1, r.error || 'last=' + r.value);
}
{
  const src = `//@version=6
indicator("t")
enum Direction
    long = "Long"
    short = "Short"
Direction d = Direction.short
plot(d == "Short" ? 1 : 0)`;
  const r = run(src);
  check('enum name usable as a type annotation', !r.error && r.value === 1, r.error || 'last=' + r.value);
}
{
  const src = `//@version=6
indicator("t")
enum Direction
    up = "same"
    down = "same"
plot(1)`;
  const r = run(src);
  check('duplicate enum value is a CompileError', !!r.compileError, r.error ? r.error.split('\n')[0].slice(0, 70) : 'no error');
}
{
  const src = `//@version=6
indicator("t")
enum Direction
    long = "Long"
plot(Direction.up)`;
  const r = run(src);
  check('unknown enum member is a CompileError', !!r.compileError, r.error ? r.error.split('\n')[0].slice(0, 70) : 'no error');
}
{
  const src = `//@version=6
indicator("t")
enum Direction
    long = "Long"
    short = "Short"
f(Direction x) => x == Direction.long ? 10 : 20
plot(f(Direction.short))`;
  const r = run(src);
  check('enum as a function parameter', !r.error && r.value === 20, r.error || 'last=' + r.value);
}

{
  const src = `//@version=6
indicator("t")
enum Direction
    long = "Long"
    short = "Short"
type Pos
    Direction side
    float qty
var p = Pos.new(Direction.short, 1.0)
var arr = array.new<Direction>()
arr.push(Direction.long)
plot(arr.get(0) == "Long" and p.side == "Short" ? 1 : 0)`;
  const r = run(src);
  check('enum in a UDT field and an array', !r.error && r.value === 1, r.error || 'last=' + r.value);
}

// ------------------------------------------------------------------ runtime.* channels
console.log('=== 2. runtime.log / runtime.warning ===');
{
  const src = `//@version=6
indicator("t")
runtime.log("hello " + str.tostring(bar_index))
plot(close)`;
  const r = run(src);
  const logs = r.runner && typeof r.runner.logs === 'function' ? r.runner.logs() : null;
  check('runtime.log compiles and runs', !r.error && r.value !== null, r.error || 'last=' + r.value);
  check('runner.logs() returns the record', !!logs && logs.length > 0
    && logs[logs.length - 1].message === 'hello 59'
    && logs[logs.length - 1].level === 'log', logs ? JSON.stringify(logs[logs.length - 1]) : 'runner.logs() missing');
}
{
  // a log call must not change the price output
  const withLog = run(`//@version=6
indicator("t")
runtime.log("noise")
plot(ta.ema(close, 5))`);
  const without = run(`//@version=6
indicator("t")
plot(ta.ema(close, 5))`);
  check('runtime.log does not change the output', !withLog.error && withLog.value === without.value,
    withLog.error || `${withLog.value} vs ${without.value}`);
}
{
  const src = `//@version=6
indicator("t")
runtime.warning("careful")
plot(close)`;
  const r = run(src);
  const logs = r.runner && typeof r.runner.logs === 'function' ? r.runner.logs() : null;
  check('runtime.warning compiles and runs', !r.error && r.value !== null, r.error || 'last=' + r.value);
  check('runtime.warning lands as level "warning"', !!logs && logs.some(l => l.level === 'warning' && l.message === 'careful'),
    logs ? logs.map(l => l.level + ':' + l.message).join(', ') : 'runner.logs() missing');
}
{
  const src = `//@version=6
indicator("t")
runtime.error("boom")
plot(close)`;
  const r = run(src);
  check('runtime.error still aborts the study', !!r.error && /boom/.test(r.error), r.error || 'no error');
}

// ------------------------------------------------------------------ version flag
console.log('=== 3. @version flag semantics ===');
{
  const diff = (v) => `//@version=${v}
indicator("t")
m = matrix.new<float>(2, 2, 1)
q = matrix.diff(m)
plot(matrix.get(q, 0, 0))`;
  const v4 = run(diff(4));
  const v5 = run(diff(5));
  const v6 = run(diff(6));
  check('v4 quirks: one-argument matrix.diff accepted', !v4.error && v4.value === 0, v4.error || 'last=' + v4.value);
  check('v5 rule: one-argument matrix.diff rejected', !!v5.compileError, v5.error ? 'as expected' : 'accepted (wrong)');
  check('v6 rule: one-argument matrix.diff rejected', !!v6.compileError, v6.error ? 'as expected' : 'accepted (wrong)');
}

// ------------------------------------------------------------------ chart.* host values
console.log('=== 4. chart.* host feed ===');
{
  const src = `//@version=5
indicator("t")
plot(chart.left_visible_bar_time)`;
  const withFed = run(src, { config: { chart: { leftVisibleBarTime: 1700006400000, rightVisibleBarTime: 1700020800000 } } });
  check('chart.left_visible_bar_time uses config.chart', !withFed.error && withFed.value === 1700006400000,
    withFed.error || 'last=' + withFed.value);
  const noFeed = run(src);
  check('chart.left_visible_bar_time is na without a feed', !noFeed.error && Number.isNaN(noFeed.value),
    noFeed.error || 'last=' + noFeed.value);
}
{
  const src = `//@version=5
indicator("t")
plot(chart.right_visible_bar_time)`;
  const r = run(src, { config: { chart: { leftVisibleBarTime: 1700006400000, rightVisibleBarTime: 1700020800000 } } });
  check('chart.right_visible_bar_time uses config.chart', !r.error && r.value === 1700020800000,
    r.error || 'last=' + r.value);
}

// ------------------------------------------------------------------ rollback safety
console.log('=== 5. logs survive rollback without duplicates ===');
{
  const src = `//@version=6
indicator("t")
runtime.log("bar " + str.tostring(bar_index))
plot(close)`;
  const bars = mk(50, 11);
  let r = null, cerr = null;
  try { r = new ScriptRunner(compile(src), { bars: bars.slice(), config: cfg }); } catch (e) { cerr = e.message; }
  const logsOf = () => (r && typeof r.logs === 'function' ? r.logs() : null);
  const base = logsOf();
  if (!base) {
    check('tick storms do not duplicate log records', false, cerr || 'runner.logs() missing');
  } else {
    const n49 = base.filter(l => l.bar === 49).length;
    for (let i = 0; i < 10; i++) r.onTick({ ...bars[49], close: bars[49].close + i * 0.01 });
    const after = logsOf();
    const n49b = after.filter(l => l.bar === 49).length;
    check('tick storms do not duplicate log records', n49b === n49, `${n49} -> ${n49b} records for bar 49`);
    check('log records stay in execution order', after.every((l, i) => i === 0 || l.bar >= after[i - 1].bar),
      after.map(l => l.bar).join(','));
  }
}

// ------------------------------------------------------------------ verdict
console.log('\n=== summary ===');
console.log('  failures:', fails);
console.log('  RESULT:', fails === 0 ? 'v6 surface accepted' : 'v6 surface INCOMPLETE');
process.exit(fails === 0 ? 0 : 1);