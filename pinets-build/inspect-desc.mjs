import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const ROOT = String.raw`C:\Users\Trading\Documents\Default Project\_captures\tv-app-mirror-dataonly`;
const P = join(ROOT, 'app-local', 'pine');
const reg = JSON.parse(readFileSync(join(P, 'registry.json'), 'utf8'));
console.log('registry keys:', Object.keys(reg));
console.log('build:', JSON.stringify(reg.build));
const scripts = reg.scripts;
console.log('scripts type:', Array.isArray(scripts) ? 'array len ' + scripts.length : 'object keys ' + Object.keys(scripts).length);
const list = Array.isArray(scripts) ? scripts : Object.values(scripts);
console.log('entry keys sample:', JSON.stringify(list[0], null, 1).slice(0, 900));
console.log('\n--- a stdName entry (for a built-in) ---');
const std = list.find((s) => s.stdName && s.ok);
console.log('pick:', std && std.id, 'stdName=', std && std.stdName);
if (std) {
  const src = readFileSync(join(P, std.id + '.js'), 'utf8');
  const holder = {};
  new Function('self', 'window', 'document', src)(holder, undefined, undefined);
  const d = (holder.__PINE_DESCRIPTORS__ || [])[0];
  console.log('descriptor keys:', Object.keys(d));
  console.log('sourceType:', d.sourceType, 'name:', d.name);
  console.log('metainfo keys:', d.metainfo ? Object.keys(d.metainfo) : null);
  console.log('metainfo.id:', d.metainfo && d.metainfo.id);
  console.log('metainfo.inputs:', JSON.stringify(d.metainfo && d.metainfo.inputs).slice(0, 400));
  console.log('metainfo.plots:', JSON.stringify(d.metainfo && d.metainfo.plots).slice(0, 300));
  console.log('constructorSource type/len:', typeof d.constructorSource, String(d.constructorSource).length);
  console.log('constructorSource head:\n' + String(d.constructorSource).slice(0, 700));
}
