// tools/tv-import.mjs — load the harvested TradingView storage payloads into cloud.db.
//
// Input: staging folder of `tvmig-storage-<layoutUid>-cid<chartId>.json`, each
// file the raw response of
//   https://charts-storage.tradingview.com/charts-storage/get/layout/<uid>/sources?chart_id=<id>
// i.e. `{ success: true, payload: { sources: {...} } }`.
//
// We store the INNER payload, because serve.js re-wraps it with jsonReply().
// Key format must match chartStorageKey(): `<storePath>|<chart_id>` where
// storePath is `layout/<uid>/sources`.
//
// Usage: node tools/tv-import.mjs [stagingDir]
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dbModule from '../app-local/db/index.js';

const { createDb } = dbModule;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DB_FILE = path.join(ROOT, 'data', 'cloud.db');
const STAGING = process.argv[2] || 'C:\\Users\\Trading\\AppData\\Local\\Temp\\opencode\\tv-live';
const OWNER = '0eef2332-aff0-4821-9033-6ce62d0a84f4';

function backupDb() {
  const dir = path.join(ROOT, 'data', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const out = path.join(dir, 'cloud-' + stamp + '.db');
  const db = createDb({ file: DB_FILE });
  try {
    // VACUUM INTO writes a consistent snapshot even while serve.js holds the
    // live connection, and it folds in the WAL.
    db.raw.exec("VACUUM INTO '" + out.replace(/'/g, "''") + "'");
  } finally {
    db.close();
  }
  return out;
}

// Dominant symbol per layer, for the drawings.symbol column. Informational
// only; the app keys drawings by storage_key.
function dominantSymbol(sources) {
  const counts = new Map();
  for (const o of Object.values(sources)) {
    if (!o || !o.state) continue;
    const s = o.symbol || null;
    if (s) counts.set(s, (counts.get(s) || 0) + 1);
  }
  let best = null;
  let bestN = 0;
  for (const [s, n] of counts) if (n > bestN) { best = s; bestN = n; }
  return best;
}

function main() {
  if (!fs.existsSync(STAGING)) {
    console.error('staging folder missing: ' + STAGING);
    process.exit(1);
  }

  const files = fs.readdirSync(STAGING)
    .filter((f) => /^tvmig-storage-.+-cid.+\.json$/.test(f))
    .sort();

  if (!files.length) {
    console.error('no tvmig-storage-* files in ' + STAGING);
    process.exit(1);
  }

  const backup = backupDb();
  console.log('backup: ' + backup);

  const db = createDb({ file: DB_FILE });
  const results = [];
  let imported = 0;
  let objects = 0;

  try {
    for (const f of files) {
      const m = /^tvmig-storage-(.+)-cid(.+)\.json$/.exec(f);
      if (!m) continue;
      const layoutId = m[1];
      const chartId = m[2];

      let raw;
      try { raw = JSON.parse(fs.readFileSync(path.join(STAGING, f), 'utf8')); }
      catch (e) { console.error('SKIP ' + f + ': ' + e.message); continue; }

      const payload = raw && raw.payload && typeof raw.payload === 'object' ? raw.payload : raw;
      const sources = payload && payload.sources;
      if (!sources || typeof sources !== 'object') {
        console.error('SKIP ' + f + ': no payload.sources');
        continue;
      }

      const n = Object.values(sources).filter(Boolean).length;
      const storageKey = 'layout/' + layoutId + '/sources|' + chartId;

      // The chart client restores only objects whose `clientId` differs from the
      // layer's origin clientId; objects stamped with the layer's own token that
      // are not in its local model get dropped on the next save. TradingView's
      // read response omits clientId entirely, so give the layer one token and
      // every imported object another: the client then adopts them as another
      // client's work, restores them, and keeps them when it saves.
      const layerClientId = layoutId + '/' + chartId + '/import-l' +
        createHash('sha1').update('layer|' + layoutId + '|' + chartId).digest('base64url').slice(0, 8);
      const objectClientId = layoutId + '/' + chartId + '/import-o' +
        createHash('sha1').update('object|' + layoutId + '|' + chartId).digest('base64url').slice(0, 8);
      const data = Object.assign({}, payload);
      data.clientId = layerClientId;
      if (!data.drawing_groups || typeof data.drawing_groups !== 'object') data.drawing_groups = {};
      for (const obj of Object.values(data.sources)) {
        if (!obj || typeof obj !== 'object' || !obj.state) continue;
        obj.clientId = objectClientId;
      }

      db.drawings.upsert(OWNER, {
        layoutId,
        storageKey,
        symbol: dominantSymbol(sources),
        data,
      });

      imported++;
      objects += n;
      results.push({ file: f, storageKey, objects: n });
      console.log('  ok  ' + storageKey.padEnd(38) + String(n).padStart(6) + ' obj');
    }
  } finally {
    db.close();
  }

  const check = createDb({ file: DB_FILE, readOnly: true });
  const rows = check.drawings.list(OWNER);
  let dbObjects = 0;
  console.log('\n--- rows now in cloud.db ---');
  for (const r of rows) {
    const n = Object.keys((r.data || {}).sources || {}).length;
    dbObjects += n;
    console.log('  ' + String(r.storageKey).padEnd(38) + String(n).padStart(6) + ' obj  symbol=' + (r.symbol || '-'));
  }
  const total = check.drawings.count(OWNER);
  check.close();

  console.log('\nimported files: ' + imported + '   objects written: ' + objects);
  console.log('drawing rows: ' + total + '   sources total across rows: ' + dbObjects);
  if (imported !== results.length) console.log('WARNING: some files were skipped');
}

main();