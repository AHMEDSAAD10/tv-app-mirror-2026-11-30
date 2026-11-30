// Performance benchmarks: compile time, full recalc, and — the number that
// matters for a live chart — the per-tick cost of a realtime update.
// Compares the incremental engine against the full-recompute strategy
// (what the slow pineTS-style engines do on every tick).
import { compile, ScriptRunner, BarSeries, randomWalk } from '../index.js';

const N = Number(process.env.BARS || 20000);
const TICKS = Number(process.env.TICKS || 2000);

const SCRIPT = `//@version=5
indicator("Bench", overlay=false)
// ~4 sites, mixed recursive + window functions, dynamic colors, shapes
rsi = ta.rsi(close, 14)
[macdLine, signalLine, histLine] = ta.macd(close, 12, 26, 9)
sma20 = ta.sma(close, 20)
sma50 = ta.sma(close, 50)
upper = sma20 + 2 * ta.stdev(close, 20)
lower = sma20 - 2 * ta.stdev(close, 20)
cross = ta.crossover(sma20, sma50)
vol = ta.atr(14)
trendUp = sma20 > sma50
plot(rsi, "RSI")
plot(macdLine, "MACD")
plot(signalLine, "Signal")
plot(histLine, "Hist", style=plot.style_histogram, color=histLine >= 0 ? #26a69a : #ef5350)
plot(sma20, "SMA20")
plot(upper, "Upper")
plot(lower, "Lower")
plot(vol, "ATR")
plotshape(cross, style=shape.arrowup, location=location.belowbar)
bgcolor(trendUp ? color.new(#26a69a, 92) : color.new(#ef5350, 92))
`;

function ms(t0) { return Number(process.hrtime.bigint() - t0) / 1e6; }

// ---- compile ----
let t0 = process.hrtime.bigint();
const script = compile(SCRIPT);
const compileMs = ms(t0);

// ---- full history calc ----
const bars = randomWalk({ count: N, seed: 3, start: 100, vol: 1.5, t0: 1700000000, step: 60 });
t0 = process.hrtime.bigint();
const runner = new ScriptRunner(script, { bars });
const fullMs = ms(t0);

// ---- per-tick cost (incremental) ----
const last = bars[bars.length - 1];
t0 = process.hrtime.bigint();
for (let k = 0; k < TICKS; k++) {
  runner.onTick({
    ...last,
    close: last.close + Math.sin(k / 97) * 0.8,
    high: last.high + Math.cos(k / 61) * 0.4,
    low: last.low - Math.cos(k / 71) * 0.4,
    volume: last.volume + (k % 50),
  });
}
const ticksMs = ms(t0);
const perTickUs = (ticksMs * 1000) / TICKS;

// ---- full recompute per tick (the slow engine's strategy) ----
const SAMPLE = 30;
t0 = process.hrtime.bigint();
for (let k = 0; k < SAMPLE; k++) {
  const r2 = new ScriptRunner(script, { bars });
  r2.onTick({ ...last, close: last.close + 0.5 });
}
const recomputePerTick = ms(t0) / SAMPLE;

// ---- bar-append cost (live streaming of new bars) ----
const streamRunner = new ScriptRunner(script, { bars: bars.slice(0, N - 500) });
t0 = process.hrtime.bigint();
for (let k = N - 500; k < N; k++) runnerAppend(streamRunner, bars, k);
const appendPerBar = ms(t0) / 500;
function runnerAppend(r, bs, k) {
  r.onBar({ ...bs[k] });
  r.onTick({ ...bs[k] });
}

console.log(`bars:                 ${N}`);
console.log(`compile:              ${compileMs.toFixed(2)} ms`);
console.log(`full recalc:          ${fullMs.toFixed(1)} ms  (${(fullMs * 1e6 / N).toFixed(2)} us/bar)`);
console.log(`per tick (this eng.): ${perTickUs.toFixed(1)} us`);
console.log(`per tick (recompute): ${recomputePerTick.toFixed(1)} ms`);
console.log(`speedup per tick:     ${(recomputePerTick * 1000 / perTickUs).toFixed(0)}x`);
console.log(`per appended bar:     ${(appendPerBar * 1000).toFixed(1)} us`);

const ok = perTickUs < 200 && recomputePerTick * 1000 / perTickUs > 20;
console.log(ok ? 'BENCH OK' : 'BENCH REGRESSION');
process.exit(ok ? 0 : 1);
