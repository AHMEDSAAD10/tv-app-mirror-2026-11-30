import fs from 'node:fs';

const file = process.argv[2] || 'tmp-content.json';
const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
console.log('top:', Object.keys(obj).join(','));
const charts = obj.charts || [];
console.log('charts', charts.length);
function findSources(o, depth) {
  if (depth > 6 || o == null) return null;
  if (typeof o === 'string') {
    const t = o.trim();
    if (t.startsWith('{')) { try { return findSources(JSON.parse(t), depth + 1); } catch { return null; } }
    return null;
  }
  if (Array.isArray(o)) { for (const x of o) { const r = findSources(x, depth + 1); if (r) return r; } return null; }
  if (typeof o === 'object') {
    if (Array.isArray(o.sources)) return o;
    for (const k of Object.keys(o)) { const r = findSources(o[k], depth + 1); if (r) return r; }
  }
  return null;
}
const lay = findSources(obj, 0);
if (!lay) { console.log('no sources found'); process.exit(0); }
console.log('layout keys:', Object.keys(lay).join(','));
const src = lay.sources || [];
console.log('sources', src.length);
for (const it of src) {
  if (it.type !== 'Study') continue;
  const st = it.state || {};
  const inputs = st.inputs || {};
  console.log('\n=== Study id=' + it.id + ' stateKeys=' + Object.keys(st).join(','));
  console.log('  inputs:', Object.keys(inputs).join(','));
  console.log('  pineId=' + inputs.pineId + ' v=' + inputs.pineVersion + ' scriptIdPart=' + st.scriptIdPart + ' desc=' + st.description + ' mi=' + st.__metainfoVersion);
  console.log('  ' + JSON.stringify(st).slice(0, 1100));
}
