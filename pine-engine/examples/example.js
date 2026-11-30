// Runnable end-to-end example: compile a script, load history, stream live
// bars and ticks, read the outputs. Run with:
//   node examples/example.js
import { readFileSync } from 'node:fs';
import { compile, ScriptRunner, BarSeries, randomWalk, colorToCssString } from '../index.js';

const source = readFileSync(new URL('./rsi.pine', import.meta.url), 'utf8');

// 1. Compile once (throws CompileError with a line number on bad scripts).
const script = compile(source);
console.log(`compiled "${script.decl.title}" (overlay=${script.decl.overlay}, ${script.nSites} call sites)`);

// 2. History: your app's bars (Unix seconds, ascending). Demo uses a
//    deterministic random walk; replace with your feed's OHLCV.
const history = randomWalk({ count: 5000, seed: 42, start: 100, vol: 1.2 });
const bars = new BarSeries(history);

// 3. Attach. `onChange` fires after every recalculation/tick.
const runner = new ScriptRunner(script, {
  bars,
  inputs: { 'Length': 21 },        // by input title (see runner.inputSpecs())
  config: { tickerid: 'BINANCE:BTCUSDT', resolution: '60', mintick: 0.01 },
  onChange(r, ev) {
    if (ev.mode === 'tick') { /* redraw from ev.from .. last */ }
  },
});

// 4. Read outputs (live NumBuf objects — .toArray() copies).
const rsi = runner.plotValues('RSI').toArray();
const last = bars.length - 1;
console.log(`RSI(${21}) on bar ${last}: ${rsi[last].toFixed(2)}`);
console.log(`outputs: ${runner.outputs().map(o => o.kind + (o.title ? `:"${o.title}"` : '')).join(', ')}`);

// 5. Live updates — the whole point: a tick recomputes ONE bar (O(1)).
const live = history[last];
let t0 = process.hrtime.bigint();
for (let k = 0; k < 1000; k++) {
  runner.onTick({ ...live, close: live.close + Math.sin(k / 53) * 0.7, volume: live.volume + k });
}
const perTick = Number(process.hrtime.bigint() - t0) / 1e6 / 1000;
console.log(`per-tick cost: ${(perTick * 1000).toFixed(1)} µs`);

// a new bar arrives:
runner.onBar({
  time: live.time + 3600, open: live.close, high: live.close + 0.5,
  low: live.close - 0.5, close: live.close + 0.2, volume: 100,
});
console.log(`after new bar: RSI = ${runner.plotValues('RSI').toArray()[last + 1].toFixed(2)}`);

// 6. Shapes/colors demo on another script.
const src2 = readFileSync(new URL('./supertrend.pine', import.meta.url), 'utf8');
const r2 = new ScriptRunner(compile(src2), { bars, config: { tickerid: 'BINANCE:BTCUSDT', resolution: '60' } });
const st = r2.outputs().find(o => o.title === 'Supertrend');
const i = bars.length - 1;
console.log(`Supertrend: ${st.values.get(i).toFixed(2)}, color ${colorToCssString(st.colors.get(i))} (direction applied per bar)`);

// 7. Input introspection for building a settings dialog:
console.log('inputs:', r2.inputSpecs().map(s => `${s.kind} "${s.title}" default=${s.defval}`).join(', '));
