// Performance + step-back harness for pine-engine.
// Usage: node --expose-gc harness/perf.mjs <path-to-engine-root>
//
// Reports median-of-5 for full recalc / per tick / per new bar on the shipped
// bench script, then measures backward replay (truncate) which is still O(N).
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engineRoot = resolve(process.argv[2] || join(here, '..', 'pine-engine'));
const { compile, ScriptRunner, randomWalk } = await import('file:///' + engineRoot.replace(/\\/g, '/') + '/index.js');

const SRC = `indicator("perf", overlay=false)
plot(ta.rsi(close,14))
plot(ta.ema(close,21))
plot(ta.sma(close,9))
plot(ta.atr(14))
plot(ta.macd(close,12,26,9)[2])
plot(ta.stoch(close,high,low,14))
plot(ta.bb(close,20,2)[0])
plot(ta.obv)
plot(ta.wpr(14))
plot(ta.mfi(14))`;
const CFG = { tickerid: 'T:S', resolution: '60' };
const bars = randomWalk({ count: 20000, seed: 1, start: 100, vol: 1, t0: 1700006400, step: 3600 });
const gc = globalThis.gc || (() => {});
if (!globalThis.gc) console.log('note: run with --expose-gc for stable medians');

const fulls = [], ticks = [], newbars = [];
for (let k = 0; k < 5; k++) {
  gc();
  const sc = compile(SRC);
  gc();
  let t = process.hrtime.bigint();
  const r = new ScriptRunner(sc, { bars: bars.slice(), config: CFG });
  fulls.push(Number(process.hrtime.bigint() - t) / 1e6);
  gc();
  const last = bars[19999];
  t = process.hrtime.bigint();
  for (let i = 0; i < 2000; i++) r.onTick({ ...last, close: last.close + (i % 7) * 0.01 });
  ticks.push(Number(process.hrtime.bigint() - t) / 1e6 / 2000 * 1000);
  gc();
  t = process.hrtime.bigint();
  for (let i = 0; i < 500; i++) r.onBar({ ...last, time: last.time + (i + 1) * 3600 });
  newbars.push(Number(process.hrtime.bigint() - t) / 1e6 / 500 * 1000);
}
const med = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
const full = med(fulls), tick = med(ticks), bar = med(newbars);

console.log('GC-controlled median of 5, 20k bars, 10 plots:');
console.log('  full recalc :', full.toFixed(1), 'ms   gate <= 300   ', full <= 300 ? 'PASS' : 'FAIL');
console.log('  per tick    :', tick.toFixed(2), 'us   gate <= 22    ', tick <= 22 ? 'PASS' : 'FAIL');
console.log('  per new bar :', bar.toFixed(2), 'us   gate <= 24    ', bar <= 24 ? 'PASS' : 'FAIL');

const script = compile(SRC);
const b5 = randomWalk({ count: 5000, seed: 2, start: 100, vol: 1, t0: 1700006400, step: 3600 });
const r5 = new ScriptRunner(script, { bars: b5.slice(), config: CFG });
console.log('\nbackward replay (truncate), 5000 bars x 10 plots — goal < 2 ms:');
let worst = 0;
for (const n of [4997, 2500, 100, 0, 4980, 3000]) {
  const t = process.hrtime.bigint();
  r5.truncate(n);
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  if (ms > worst) worst = ms;
  console.log('  truncate to ' + String(n).padStart(4) + ' :', ms.toFixed(2), 'ms');
}
console.log('  worst       :', worst.toFixed(2), 'ms', worst < 2 ? 'PASS' : '<-- still O(N) replay, D4.1 open');