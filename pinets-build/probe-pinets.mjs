import { PineTS } from 'pinets';

// Synthetic candles — no network. Shape matches the README's custom-data API.
const candles = [];
let px = 100;
for (let i = 0; i < 60; i++) {
  const o = px;
  const c = px + (Math.sin(i / 5) * 2 + (i % 3 - 1));
  const h = Math.max(o, c) + 1;
  const l = Math.min(o, c) - 1;
  candles.push({ open: o, high: h, low: l, close: c, volume: 1000 + i * 10, openTime: 1704067200000 + i * 86400000 });
  px = c;
}

async function tryRun(label, src) {
  try {
    const pineTS = new PineTS(candles);
    const res = await pineTS.run(src);
    const keys = Object.keys(res || {});
    const plots = res && res.plots ? Object.keys(res.plots) : [];
    let detail = [];
    for (const k of plots) {
      const d = res.plots[k] && res.plots[k].data;
      const n = Array.isArray(d) ? d.length : (d == null ? 'null' : typeof d);
      let last = null;
      try { last = Array.isArray(d) ? d[d.length - 1] : d; } catch {}
      detail.push(`${k}: n=${n} last=${JSON.stringify(last)}`);
    }
    console.log(`\n[OK] ${label}`);
    console.log('   result keys: ' + keys.join(', '));
    console.log('   plots: ' + (detail.join(' | ') || '(none)'));
  } catch (e) {
    console.log(`\n[FAIL] ${label}: ${e && e.message}`);
  }
}

await tryRun('sma+rsi', `
//@version=6
indicator("Basic", overlay=true)
plot(ta.sma(close, 20), "SMA20")
plot(ta.rsi(close, 14), "RSI14")
`);

await tryRun('switch assignment (transpiler FAILED this)', `
//@version=6
indicator("Switch", overlay=false)
x = switch
    close > open => 1.0
    close < open => -1.0
    => 0.0
plot(x, "dir")
`);

await tryRun('ta.pvi (transpiler had no ta.pvi)', `
//@version=6
indicator("PVI", overlay=false)
plot(ta.pvi, "PVI")
plot(ta.nvi, "NVI")
`);

await tryRun('matrix namespace (transpiler lacks matrix)', `
//@version=6
indicator("Matrix", overlay=false)
m = matrix.new<float>(2, 2, 0.0)
matrix.set(m, 0, 0, 42.0)
plot(matrix.get(m, 0, 0), "M00")
`);

await tryRun('label.new drawings (transpiler dropped these)', `
//@version=6
indicator("Labels", overlay=true)
if ta.crossover(ta.sma(close, 5), ta.sma(close, 20))
    label.new(bar_index, low, "BUY", color=color.green)
plot(ta.sma(close, 5), "fast")
`);

await tryRun('bgcolor (transpiler dropped these)', `
//@version=6
indicator("BG", overlay=true)
bgcolor(close > open ? color.new(color.green, 80) : color.new(color.red, 80))
plot(close, "close")
`);

console.log('\ndone');
