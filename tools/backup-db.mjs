#!/usr/bin/env node
// tools/backup-db.mjs — WAL-safe backup, list and restore for the cloud db.
//
//   node tools/backup-db.mjs                  # backup data/cloud.db -> backups/cloud-<ts>.db
//   node tools/backup-db.mjs --list           # list existing backups
//   node tools/backup-db.mjs --restore <file> # restore a backup (saves the current db first)
//   node tools/backup-db.mjs --db <f> --dir <d>
//
// The copy is made with SQLite's `VACUUM INTO`, which writes one consistent,
// fully-checkpointed file — safe to run while the mirror is writing, and no
// loose -wal/-shm sidecars to copy by hand.
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const TABLES = ['users', 'resources', 'scripts', 'script_versions', 'drawings', 'blobs', 'sessions'];

function stamp(d) {
  d = d || new Date();
  const p = (n, w) => String(n).padStart(w || 2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}
function lit(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }

// One consistent snapshot. Requires the target file not to exist.
export function backup({ dbFile, dir }) {
  if (!fs.existsSync(dbFile)) throw new Error('db not found: ' + dbFile);
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, 'cloud-' + stamp() + '.db');
  const raw = new DatabaseSync(dbFile);
  try { raw.exec('VACUUM INTO ' + lit(dest) + ';'); } finally { raw.close(); }
  return { file: dest };
}

// Row counts per table (null when a table is absent). Used to prove a backup.
export function verify(dbFile) {
  const raw = new DatabaseSync(dbFile, { readOnly: true });
  const counts = {};
  try {
    for (const t of TABLES) {
      try { counts[t] = raw.prepare('SELECT COUNT(*) AS n FROM ' + t).get().n; }
      catch (e) { counts[t] = null; }
    }
  } finally { raw.close(); }
  return counts;
}

export function list(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /^cloud-\d{8}-\d{6}\.db$/.test(f)).sort();
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = { db: path.join(ROOT, 'data', 'cloud.db'), dir: path.join(ROOT, 'backups'), restore: null, list: false };
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a === '--db') args.db = process.argv[++i];
    else if (a === '--dir') args.dir = process.argv[++i];
    else if (a === '--restore') args.restore = process.argv[++i];
    else if (a === '--list') args.list = true;
  }
  if (args.list) {
    const items = list(args.dir);
    console.log(items.length ? items.join('\n') : '(no backups in ' + args.dir + ')');
  } else if (args.restore) {
    if (!fs.existsSync(args.restore)) { console.error('backup not found: ' + args.restore); process.exit(2); }
    if (fs.existsSync(args.db)) {
      const safety = backup({ dbFile: args.db, dir: args.dir });
      console.log('pre-restore safety backup: ' + safety.file);
    }
    fs.mkdirSync(path.dirname(args.db), { recursive: true });
    fs.copyFileSync(args.restore, args.db);
    for (const suffix of ['-wal', '-shm']) { try { fs.unlinkSync(args.db + suffix); } catch (e) { /* none */ } }
    console.log('restored ' + args.restore + ' -> ' + args.db);
    console.log(JSON.stringify(verify(args.db)));
  } else {
    const out = backup({ dbFile: args.db, dir: args.dir });
    console.log('backed up ' + args.db + ' -> ' + out.file);
    console.log(JSON.stringify(verify(out.file)));
  }
}
