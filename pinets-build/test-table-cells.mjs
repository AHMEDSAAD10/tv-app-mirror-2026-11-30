// Unit-check the drawing->wire converter for a multi-cell table: unique cell
// ids, 0-based row/col, and a table id that cell.tid points back to.
import fs from 'node:fs';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = String.raw`C:\Users\Trading\Documents\Default Project\_captures\tv-app-mirror-dataonly`;
const workerSrc = readFileSync(join(ROOT, 'app-local', 'pinets', 'pinets.worker.js'), 'utf8');
const sandbox = { self: { postMessage() {}, PineTSLib: {} }, importScripts() {} };
vm.createContext(sandbox);
vm.runInContext(workerSrc, sandbox);
const buildWire = sandbox.buildWire;

const candles = [];
for (let i = 0; i < 10; i++) candles.push({ open: 1, high: 2, low: 0, close: 1.5, volume: 10, openTime: 1704067200000 + i * 86400000 });

const mkCell = (t) => ({ text: t, width: 0, height: 0, text_color: '#112233', text_halign: 'center', text_valign: 'center', text_size: 'normal', bgcolor: '#445566', tooltip: '', text_font_family: null, text_formatting: null });
const table = {
  id: 7, position: 'top_right', rows: 2, columns: 3,
  bgcolor: '#ffffff', frame_color: null, frame_width: 0, border_color: null, border_width: 0,
  force_overlay: false,
  cells: [
    [mkCell('A'), mkCell('B'), mkCell('C')],
    [mkCell('D'), mkCell('E'), mkCell('F')],
  ],
};
const plots = { __tables__: { data: [{ value: [table] }] } };
const wire = buildWire(plots, candles);
if (!wire) { console.log('no wire'); process.exit(1); }
console.log('tables:', JSON.stringify(wire.create.dwgtables));
console.log('cells:');
for (const c of wire.create.dwgtablecells[0].data) {
  console.log('  id=' + c.id + ' tid=' + c.tid + ' row=' + c.row + ' col=' + c.col + ' text=' + c.t);
}
const ids = wire.create.dwgtablecells[0].data.map((c) => c.id);
console.log('unique ids:', new Set(ids).size === ids.length, 'count:', ids.length);
console.log('ties to table:', wire.create.dwgtablecells[0].data.every((c) => c.tid === table.id));
