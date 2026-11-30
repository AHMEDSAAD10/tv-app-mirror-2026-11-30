#!/usr/bin/env node
// tools/p3-check.mjs — proves the P3 deploy-prep works on this machine.
//
// No Postgres server is required. It checks the things that must be true before
// a real deploy:
//   1. schema.postgres.sql matches schema.sql (same tables, same columns)
//   2. db-to-postgres dumps a seeded db 1:1 (row counts, JSONB, bytea, fallback)
//   3. the same dump over the real data/cloud.db preserves every row
//   4. backup-db makes a consistent copy that re-opens with equal counts
//
// Exit code 0 = all checks passed.
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { dump } from './db-to-postgres.mjs';
import { backup, verify } from './backup-db.mjs';

const require = createRequire(import.meta.url);
const { createDb } = require('../app-local/db/index.js');
const { DatabaseSync } = require('node:sqlite');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const TMP = path.join(ROOT, 'data');
const REAL_DB = path.join(ROOT, 'data', 'cloud.db');

let pass = 0;
let fail = 0;
function check(name, fn) {
  try {
    const detail = fn();
    console.log('PASS ' + name + (detail ? ' :: ' + detail : ''));
    pass++;
  } catch (e) {
    console.log('FAIL ' + name + ' :: ' + (e && e.message ? e.message : String(e)));
    fail++;
  }
}
function assert(cond, message) { if (!cond) throw new Error(message); }

// --- tiny SQL parser: table name -> [column names] ---------------------------
function sqlTables(sql) {
  const out = {};
  const re = /CREATE TABLE IF NOT EXISTS\s+"?(\w+)"?\s*\(([\s\S]*?)\);/g;
  let m;
  while ((m = re.exec(sql))) {
    const cols = [];
    for (const raw of m[2].split('\n')) {
      const t = raw.trim();
      if (!t || t.startsWith('--')) continue;
      const c = t.match(/^"?(\w+)"?\s+/);
      if (c) cols.push(c[1]);
    }
    out[m[1]] = cols;
  }
  return out;
}
function countInserts(sql, table) {
  const re = new RegExp('INSERT INTO ' + table + ' \\(', 'g');
  return (sql.match(re) || []).length;
}
function rm(file) { for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(file + s); } catch (e) { /* none */ } } }

// ---------------------------------------------------------------------------
const sqliteSchema = fs.readFileSync(path.join(ROOT, 'app-local', 'db', 'schema.sql'), 'utf8');
const pgSchema = fs.readFileSync(path.join(ROOT, 'app-local', 'db', 'schema.postgres.sql'), 'utf8');

check('schema parity: same table set', () => {
  const a = Object.keys(sqlTables(sqliteSchema)).sort();
  const b = Object.keys(sqlTables(pgSchema)).sort();
  assert(JSON.stringify(a) === JSON.stringify(b), 'sqlite=' + a.join(',') + ' postgres=' + b.join(','));
  return a.length + ' tables';
});

check('schema parity: same columns per table', () => {
  const a = sqlTables(sqliteSchema);
  const b = sqlTables(pgSchema);
  for (const t of Object.keys(a)) {
    assert(JSON.stringify(a[t]) === JSON.stringify(b[t]),
      t + ': sqlite=' + a[t].join(',') + ' postgres=' + (b[t] || []).join(','));
  }
  return Object.keys(a).length + ' tables matched';
});

// --- seeded db --------------------------------------------------------------
const seedFile = path.join(TMP, 'p3-check.db');
rm(seedFile);
const db = createDb({ file: seedFile });
const ownerId = 'u-p3';
db.raw.prepare('INSERT INTO users(id,username,email,password_hash,created_at) VALUES(?,?,?,?,?)').run(ownerId, 'p3', null, null, 1);
db.raw.prepare('INSERT INTO sessions(token,user_id,created_at,expires_at) VALUES(?,?,?,?)').run('tok', ownerId, 1, 2);
db.raw.prepare('INSERT INTO resources(id,owner_id,type,external_id,name,data,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
  .run('r1', ownerId, 'layout', null, 'L', '{"a":1}', 1, 1, 1);
db.raw.prepare('INSERT INTO resources(id,owner_id,type,external_id,name,data,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
  .run('r2', ownerId, 'raw', 'x', 'R', 'not json', 1, 1, 1);
db.raw.prepare('INSERT INTO scripts(id,owner_id,script_id_part,name,created_at,updated_at) VALUES(?,?,?,?,?,?)').run('s1', ownerId, 'part1', 'S', 1, 1);
db.raw.prepare('INSERT INTO script_versions(id,script_id,version,source,metainfo,created_at) VALUES(?,?,?,?,?,?)').run('v1', 's1', '1.0', 'src', '{"m":1}', 1);
db.raw.prepare('INSERT INTO drawings(id,owner_id,layout_id,storage_key,symbol,data,updated_at) VALUES(?,?,?,?,?,?,?)').run('d1', ownerId, null, 'k', 'BTC', '{"d":2}', 1);
db.raw.prepare('INSERT INTO blobs(id,owner_id,mime,bytes,storage_key,created_at) VALUES(?,?,?,?,?,?)').run('b1', ownerId, 'text/plain', Buffer.from('hi'), null, 1);
db.close();

const seedDump = dump({ dbFile: seedFile, outFile: path.join(TMP, 'p3-check.sql') });

check('dump: begins with BEGIN and ends with COMMIT', () => {
  assert(seedDump.text.includes('BEGIN;'), 'no BEGIN');
  assert(seedDump.text.trimEnd().endsWith('COMMIT;'), 'no closing COMMIT');
  return 'ok';
});
check('dump: every seeded table dumped 1:1', () => {
  const want = { users: 1, sessions: 1, resources: 2, scripts: 1, script_versions: 1, drawings: 1, blobs: 1 };
  for (const t of Object.keys(want)) {
    assert(seedDump.counts[t] === want[t], t + ' dumped ' + seedDump.counts[t] + ' want ' + want[t]);
    assert(countInserts(seedDump.text, t) === want[t], t + ' INSERT count mismatch');
  }
  return JSON.stringify(seedDump.counts);
});
check('dump: object columns become JSONB', () => {
  assert(seedDump.text.includes("'{\"a\":1}'::jsonb"), 'no ::jsonb for a JSON object');
  assert(seedDump.text.includes("'{\"m\":1}'::jsonb"), 'no ::jsonb for metainfo');
  return 'ok';
});
check('dump: non-JSON text falls back instead of aborting', () => {
  assert(seedDump.text.includes('to_jsonb('), 'no to_jsonb fallback for "not json"');
  return 'ok';
});
check('dump: BLOB becomes bytea', () => {
  assert(seedDump.text.includes("decode('6869', 'hex')"), 'no decode() for the blob');
  return 'ok';
});

// --- real db ----------------------------------------------------------------
if (fs.existsSync(REAL_DB)) {
  const realDump = dump({ dbFile: REAL_DB, outFile: path.join(TMP, 'cloud-postgres.sql') });
  check('real db: dump row counts equal source', () => {
    const raw = new DatabaseSync(REAL_DB, { readOnly: true });
    try {
      for (const t of Object.keys(realDump.counts)) {
        const n = raw.prepare('SELECT COUNT(*) AS n FROM ' + t).get().n;
        assert(realDump.counts[t] === n, t + ' dumped ' + realDump.counts[t] + ' source ' + n);
      }
    } finally { raw.close(); }
    return JSON.stringify(realDump.counts);
  });
  check('real db: no NULL business rows lost', () => {
    assert(realDump.counts.resources >= 1, 'no resources');
    assert(realDump.counts.scripts >= 1, 'no scripts');
    return 'resources=' + realDump.counts.resources + ' scripts=' + realDump.counts.scripts;
  });
} else {
  check('real db present', () => { throw new Error('data/cloud.db missing'); });
}

// --- backup -----------------------------------------------------------------
check('backup: consistent copy re-opens with equal counts', () => {
  const before = verify(seedFile);
  const out = backup({ dbFile: seedFile, dir: path.join(TMP, 'p3-backups') });
  const after = verify(out.file);
  assert(fs.existsSync(out.file), 'backup file missing');
  assert(JSON.stringify(before) === JSON.stringify(after),
    'counts differ: ' + JSON.stringify(before) + ' vs ' + JSON.stringify(after));
  fs.unlinkSync(out.file);
  return path.basename(out.file);
});

// cleanup temp dbs/sql
rm(seedFile);
for (const f of ['p3-check.sql', 'cloud-postgres.sql']) { try { fs.unlinkSync(path.join(TMP, f)); } catch (e) { /* none */ } }

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
