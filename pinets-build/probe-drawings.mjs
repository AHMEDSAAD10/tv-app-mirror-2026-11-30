// Probe: what exactly does PineTS hand back for Pine drawing objects?
import { PineTS } from 'pinets';

const candles = [];
let px = 100;
for (let i = 0; i < 300; i++) {
  const o = px;
  const c = px + Math.sin(i / 11) * 2;
  const h = Math.max(o, c) + 0.8;
  const l = Math.min(o, c) - 0.8;
  candles.push({ open: o, high: h, low: l, close: c, volume: 1000, openTime: 1704067200000 + i * 86400000 });
  px = c;
}

const SRC = `//@version=6
indicator("DrawProbe", overlay=true)
if bar_index % 50 == 0
    label.new(bar_index, high, "hi " + str.tostring(bar_index), color=color.red, style=label.style_label_down, textcolor=color.white, size=size.small)
if bar_index % 60 == 0 and bar_index > 5
    line.new(bar_index - 5, low, bar_index, high, color=color.blue, width=2, style=line.style_dashed, extend=extend.right)
if bar_index % 70 == 0 and bar_index > 10
    box.new(bar_index - 10, high + 1, bar_index, low - 1, border_color=color.green, bgcolor=color.new(color.green, 80), text="box")
bgcolor(bar_index % 3 == 0 ? color.new(color.red, 90) : na)
plotshape(bar_index % 40 == 0, style=shape.triangleup, location=location.belowbar)
plot(close)
`;

function show(v, depth = 0) {
  const pad = '  '.repeat(depth);
  if (v === null) return 'null';
  if (Array.isArray(v)) {
    if (v.length === 0) return '[]';
    return '[\n' + v.slice(0, 6).map((x) => pad + '  ' + show(x, depth + 1)).join(',\n') + (v.length > 6 ? ',\n' + pad + '  ...(' + v.length + ')' : '') + '\n' + pad + ']';
  }
  if (typeof v === 'object') {
    const keys = Object.keys(v);
    if (keys.length > 12) return '{' + keys.slice(0, 12).join(',') + ',...(' + keys.length + ')}';
    return '{ ' + keys.map((k) => k + ': ' + show(v[k], depth + 1)).join(', ') + ' }';
  }
  return JSON.stringify(v);
}

const pine = new PineTS(candles, 'SYNTH', '1D', candles.length);
pine.setImportResolver(async () => null);
let res;
try {
  res = await pine.run(SRC);
} catch (e) {
  console.log('RUN ERROR:', e && e.message);
  process.exit(0);
}
const keys = Object.keys(res.plots || {});
console.log('plot keys:', JSON.stringify(keys));
for (const ch of ['__labels__', '__lines__', '__boxes__', '__tables__', '__linefills__', '__polylines__']) {
  const d = res.plots[ch];
  if (!d) continue;
  console.log('\n=== ' + ch + ' data.length=' + (d.data ? d.data.length : 0));
  console.log(show(d.data));
}
for (const k of keys.filter((k) => k.startsWith('bgcolor#'))) {
  console.log('\n=== ' + k + ' data.length=' + res.plots[k].data.length);
  console.log(show(res.plots[k].data.slice(0, 4)));
}
