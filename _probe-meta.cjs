const { PineTS, Indicator } = require("./pinets-build/node_modules/pinets/dist/pinets.min.cjs");
const candles = [];
let px = 100;
for (let i = 0; i < 300; i++) {
  const o = px, c = px + Math.sin(i/11)*2 + ((i*7)%5-2);
  candles.push({ open:o, high:Math.max(o,c)+0.8, low:Math.min(o,c)-0.8, close:c, volume:1000+((i*37)%900), openTime:1704067200000 + i*86400000 });
  px = c;
}
const src = '//@version=6\nindicator("MikroTik", overlay=true)\nlen = input.int(14, "Length")\nplot(ta.sma(close, len), "SMA", color=color.red)';
(async () => {
  const ind = new Indicator(src);
  try { ind.prepare(); } catch (e) { console.log("prepare err", e.message); }
  let im = [];
  try { im = ind.getInputsMeta() || []; } catch(e){ console.log('inputsMeta err', e.message); }
  console.log("inputs", JSON.stringify(im));
  const pine = new PineTS(candles, "SYNTH", "1D", candles.length);
  const res = await pine.run(ind);
  const plots = res.plots || {};
  console.log("plot keys", Object.keys(plots).filter(k=>k.indexOf('__')!==0));
  console.log("overlay prop", ind.prop && ind.prop.overlay);
})().catch(e=>console.log('ERR',e.message));
