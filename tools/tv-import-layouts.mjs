// tools/tv-import-layouts.mjs — import the account's saved layouts.
//
// Input (staging):
//   tvmig-my-charts.json          GET /my-charts/  (list metadata)
//   tvmig-layout-<uid>.json       GET /chart/<uid>/json/  (full layout)
//
// Output: data/layouts.json, the store serve.js reads for /my-charts/ and
// /chart/<uid>/json/. The original account's layouts replace same-uid entries;
// the file is backed up first.
//
// Usage: node tools/tv-import-layouts.mjs [stagingDir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const STAGING = process.argv[2] || 'C:\\Users\\Trading\\AppData\\Local\\Temp\\opencode\\tv-live';
const STORE = path.join(ROOT, 'data', 'layouts.json');

const mtime = (dateStr) => {
  const t = Date.parse(dateStr || '');
  return Number.isFinite(t) ? Math.floor(t / 1000) : 0;
};

const myChartsPath = path.join(STAGING, 'tvmig-my-charts.json');
if (!fs.existsSync(myChartsPath)) {
  console.error('missing ' + myChartsPath);
  process.exit(1);
}
const myCharts = JSON.parse(fs.readFileSync(myChartsPath, 'utf8'));
const metaByUid = new Map(myCharts.map((m) => [m.image_url || m.url, m]));

const layoutFiles = fs.readdirSync(STAGING).filter((f) => /^tvmig-layout-.+\.json$/.test(f));
if (!layoutFiles.length) {
  console.error('no tvmig-layout-*.json in ' + STAGING);
  process.exit(1);
}

let previous = {};
if (fs.existsSync(STORE)) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  fs.mkdirSync(path.join(ROOT, 'data', 'backups'), { recursive: true });
  fs.copyFileSync(STORE, path.join(ROOT, 'data', 'backups', 'layouts-' + stamp + '.json'));
  previous = JSON.parse(fs.readFileSync(STORE, 'utf8'));
}

const store = { ...previous };
let imported = 0;

for (const f of layoutFiles) {
  const layout = JSON.parse(fs.readFileSync(path.join(STAGING, f), 'utf8'));
  const uid = layout.uid || /^tvmig-layout-(.+)\.json$/.exec(f)[1];
  const meta = metaByUid.get(uid) || {};
  if (!layout.content) {
    console.error('SKIP ' + f + ': no content');
    continue;
  }
  const content = typeof layout.content === 'string' ? layout.content : JSON.stringify(layout.content);
  const studyMap = layout.content_study_meta
    ? (typeof layout.content_study_meta === 'string' ? layout.content_study_meta : JSON.stringify(layout.content_study_meta))
    : '{}';

  store[uid] = {
    id: layout.id || meta.id || null,
    name: layout.name || meta.name || uid,
    symbol: meta.symbol || '',
    short_name: meta.short_name || layout.name || uid,
    resolution: meta.resolution || '1D',
    content,
    study_meta_info_map: studyMap,
    modified: meta.modified || new Date().toISOString().slice(0, 10),
    modified_iso: Math.floor(Number(layout.last_modified) || Date.now() / 1000),
    created: meta.created || '',
    created_timestamp: mtime(meta.created),
    favorite: !!meta.favorite,
  };
  imported++;
  console.log('  ok  ' + uid.padEnd(12) + ' "' + store[uid].name + '"  '
    + store[uid].symbol + ' ' + store[uid].resolution
    + '  content=' + content.length + '  studyMap=' + studyMap.length);
}

// Entries whose content is not a chart document (leftovers from earlier test
// saves) cannot open and would clutter the layout list.
let dropped = 0;
for (const [uid, s] of Object.entries(store)) {
  const c = typeof s.content === 'string' ? s.content.trim() : '';
  const looksLikeLayout = c.length > 2 && (c[0] === '{' || c[0] === '[');
  if (!looksLikeLayout) {
    delete store[uid];
    dropped++;
    console.log('  drop ' + uid + ' (content is not a layout document)');
  }
}

fs.writeFileSync(STORE, JSON.stringify(store));
console.log('\nimported layouts: ' + imported + '   dropped junk: ' + dropped + '   store now: ' + Object.keys(store).length);