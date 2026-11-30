// tools/tv-import-images.mjs — move the downloaded pasted images INTO cloud.db.
//
// The migration ends with the app owning its data: images are rows in
// `blobs`, keyed by the same path the chart asks for (`chart-images/<uid>/<f>.png`),
// so serve.js can answer /chart-images/... from the database alone.
//
// Usage: node tools/tv-import-images.mjs [imageDir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dbModule from '../app-local/db/index.js';

const { createDb } = dbModule;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DB_FILE = path.join(ROOT, 'data', 'cloud.db');
const DIR = process.argv[2] || path.join(ROOT, 'tradingview-user-uploads.b-cdn.net', 'chart-images');
const OWNER = '0eef2332-aff0-4821-9033-6ce62d0a84f4';

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(png|jpe?g|webp|gif)$/i.test(e.name)) out.push(p);
  }
  return out;
}

function mimeFor(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'application/octet-stream';
}

if (!fs.existsSync(DIR)) {
  console.error('image folder missing: ' + DIR);
  process.exit(1);
}

const files = walk(DIR);
console.log('image files on disk: ' + files.length + '  in ' + DIR);

const db = createDb({ file: DB_FILE });
let inserted = 0;
let updated = 0;
let bytes = 0;

try {
  for (const file of files) {
    const rel = path.relative(path.join(ROOT, 'tradingview-user-uploads.b-cdn.net'), file)
      .split(path.sep).join('/');                       // chart-images/<uid>/<f>.png
    const buf = fs.readFileSync(file);
    const r = db.blobs.put(OWNER, { storageKey: rel, mime: mimeFor(file), bytes: buf });
    if (r.updated) updated++; else inserted++;
    bytes += buf.length;
  }
} finally {
  const n = db.blobs.count(OWNER);
  db.close();
  console.log('\ninserted: ' + inserted + '   updated: ' + updated + '   bytes: ' + bytes.toLocaleString());
  console.log('blob rows for owner: ' + n);
}