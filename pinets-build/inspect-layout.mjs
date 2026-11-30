import fs from 'node:fs';
const o = JSON.parse(fs.readFileSync('data/layouts.json', 'utf8'));
for (const uid of Object.keys(o)) {
  const s = o[uid];
  if (!s || !s.study_meta_info_map) continue;
  const m = JSON.parse(s.study_meta_info_map);
  console.log('== layout', uid, s.name, 'entries', Object.keys(m).length);
  for (const k of Object.keys(m)) {
    const mi = m[k];
    console.log(' ', k);
    console.log('     id=', mi && mi.id, 'isRGB=', mi && mi.isRGB, 'graphics=', JSON.stringify(mi && mi.graphics), 'palettes=', JSON.stringify(mi && mi.palettes));
  }
}
