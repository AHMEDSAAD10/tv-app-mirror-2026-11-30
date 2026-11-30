import fs from 'node:fs';
const url = process.argv[2] || 'http://127.0.0.1:8288/chart/j3mUKCaZ/';
const html = await (await fetch(url)).text();
const sKey = 'initData.study_meta_info_map = ';
const i = html.indexOf(sKey);
if (i < 0) { console.log('no study_meta_info_map'); process.exit(0); }
const start = i + sKey.length;
const dIdx = html.indexOf('initData.defSymbol', start);
const semi = html.lastIndexOf(';', dIdx === -1 ? html.length : dIdx);
const map = JSON.parse(html.slice(start, semi).trim());
for (const k of Object.keys(map)) {
  const mi = map[k];
  if (!mi || !mi.graphics || !Object.keys(mi.graphics).length) continue;
  console.log('==== ' + k);
  console.log('graphics =', JSON.stringify(mi.graphics));
  console.log('defaults.graphics =', JSON.stringify(mi.defaults && mi.defaults.graphics));
  console.log('isRGB =', mi.isRGB, ' palettes =', JSON.stringify(mi.palettes));
  console.log('defaults keys =', Object.keys(mi.defaults || {}));
}
