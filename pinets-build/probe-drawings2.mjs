import { PineTS } from 'pinets';
const candles = [];
let px = 100;
for (let i = 0; i < 300; i++) {
  const o = px, c = px + Math.sin(i / 11) * 2, h = Math.max(o, c) + 0.8, l = Math.min(o, c) - 0.8;
  candles.push({ open: o, high: h, low: l, close: c, volume: 1000, openTime: 1704067200000 + i * 86400000 });
  px = c;
}
const SRC = `//@version=6
indicator("DrawProbe", overlay=true)
if bar_index % 50 == 0
    label.new(bar_index, high, "hi", color=color.red, style=label.style_label_down, textcolor=color.white, size=size.small)
if bar_index % 60 == 0 and bar_index > 5
    line.new(bar_index - 5, low, bar_index, high, color=color.blue, width=2, style=line.style_dashed, extend=extend.right)
if bar_index % 70 == 0 and bar_index > 10
    box.new(bar_index - 10, high + 1, bar_index, low - 1, border_color=color.green, bgcolor=color.new(color.green, 80), text="box")
t = table.new(position.top_right, 2, 2)
if barstate.islast
    t.cell(0, 0, "a")
    t.cell(0, 1, "b")
plot(close)
`;
const pine = new PineTS(candles, 'SYNTH', '1D', candles.length);
pine.setImportResolver(async () => null);
const res = await pine.run(SRC);
const pick = (ch) => { const d = res.plots[ch]; const v = d && d.data && d.data[0] && d.data[0].value; return Array.isArray(v) ? v[0] : null; };
console.log('LABEL:', JSON.stringify(pick('__labels__'), null, 1));
console.log('LINE:', JSON.stringify(pick('__lines__'), null, 1));
console.log('BOX:', JSON.stringify(pick('__boxes__'), null, 1));
console.log('TABLE:', JSON.stringify(pick('__tables__'), null, 1));
