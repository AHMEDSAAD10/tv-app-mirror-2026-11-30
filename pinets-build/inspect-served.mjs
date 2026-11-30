import fs from 'node:fs';
const url = process.argv[2] || 'http://127.0.0.1:8288/chart/j3mUKCaZ/';
const html = await (await fetch(url)).text();
console.log('html length', html.length);
const sKey = 'initData.study_meta_info_map = ';
const i = html.indexOf(sKey);
if (i < 0) { console.log('no study_meta_info_map'); process.exit(0); }
const start = i + sKey.length;
const dIdx = html.indexOf('initData.defSymbol', start);
const semi = html.lastIndexOf(';', dIdx === -1 ? html.length : dIdx);
const raw = html.slice(start, semi).trim();
const map = JSON.parse(raw);
const ks = Object.keys(map);
console.log('map entries', ks.length);
for (const k of ks) {
  const mi = map[k];
  const g = mi && mi.graphics;
  console.log('\n==== ' + k);
  console.log('  top keys:', mi ? Object.keys(mi).join(',') : '-');
  console.log('  isRGB=', mi && mi.isRGB, ' plots=', mi && mi.plots ? Object.keys(mi.plots).length : 0,
    ' styles=', mi && mi.styles ? Object.keys(mi.styles).length : 0,
    ' defaults=', mi && mi.defaults ? Object.keys(mi.defaults).join(',') : '-',
    ' palettes=', mi && mi.palettes ? Object.keys(mi.palettes).join(',') : '-');
  if (g && Object.keys(g).length) {
    console.log('  graphics=', JSON.stringify(g).slice(0, 1200));
    console.log('  defaults.graphics=', JSON.stringify(mi.defaults && mi.defaults.graphics));
  }
}
