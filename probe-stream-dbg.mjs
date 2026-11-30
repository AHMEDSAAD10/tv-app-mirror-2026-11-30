import create from './app-local/pinets/pine-engine-facade.js';
import * as engine from './pine-engine/index.js';
const New = create(engine);

function bars(n, seed, base = 1.0969, stepSec = 60) {
  let px = base, s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const out = [];
  for (let i = 0; i < n; i++) {
    px += (rnd() - 0.5) * (base * 0.012) + Math.sin(i / 7) * base * 0.002;
    const o = px, c = px + (rnd() - 0.5) * base * 0.008;
    out.push({ open: o, high: Math.max(o, c) + rnd() * base * 0.005, low: Math.min(o, c) - rnd() * base * 0.005, close: c, volume: 1000 + rnd() * 500, openTime: 1700000000000 + i * stepSec * 1000 });
  }
  return out;
}
const SRC = `//@version=6
indicator("t")
r = ta.rsi(close, 14)
plot(r, "RSI")`;
const vals = (p, k) => ((p[k] && p[k].data) || []).map((e) => (e ? e.value : null));

const HIST = 200, LIVE = 20, TICKS = 4;
const history = bars(HIST, 11);
const provider = {
  queue: [],
  pushAll(cs) { for (const c of cs) this.queue.push(c); },
  getMarketData(t, tf, limit, sDate) {
    if (sDate == null) return history.map((b) => ({ ...b }));
    return this.queue.splice(0);
  },
};
const pt = new New.PineTS(provider, 'FX:EURUSD', '1', HIST);
const finals = [];
const done = new Promise((resolve) => {
  const h = pt.stream(new New.Indicator(SRC), { live: true, interval: 2 });
  h.on('error', (e) => resolve({ err: String(e && e.message || e) }));
  h.on('data', (ev) => {
    finals.push(ev.idx);
    if (ev.idx === HIST + LIVE - 1) { h.stop(); resolve({ plots: ev.plots }); }
  });
});

let px = history[HIST - 1].close;
const lastTicks = [];
for (let k = 0; k < LIVE; k++) {
  px += Math.sin(k / 5) * 0.0012;
  const t = history[HIST - 1].openTime + (k + 1) * 60000;
  const group = [];
  for (let q = 0; q < TICKS; q++) {
    const c = px + (q - (TICKS - 1) / 2) * 0.00012;
    group.push({ open: px, high: Math.max(px, c) + 0.00008, low: Math.min(px, c) - 0.00008, close: c, volume: 1000 + q, openTime: t });
  }
  provider.pushAll(group);
  lastTicks.push(group[group.length - 1]);
}

const out = await done;
if (out.err) { console.log('ERR', out.err); process.exit(1); }
const all = history.concat(lastTicks);
const oneShot = (await new New.PineTS(all, 'FX:EURUSD', '1', all.length).run(new New.Indicator(SRC))).plots;
const a = vals(out.plots, 'RSI'), b = vals(oneShot, 'RSI');
console.log('stream len', a.length, 'oneshot len', b.length, 'events', finals.length, finals.slice(0, 4), finals.slice(-3));
console.log('stream  tail', a.slice(-4));
console.log('oneshot tail', b.slice(-4));
let firstDiff = -1;
for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) { firstDiff = i; break; }
console.log('first diff at', firstDiff, firstDiff >= 0 ? [a[firstDiff], b[firstDiff]] : '');
console.log('times stream  ', ((out.plots.RSI.data) || []).slice(-3).map((e) => e && e.time));
console.log('times oneshot ', ((oneShot.RSI.data) || []).slice(-3).map((e) => e && e.time));