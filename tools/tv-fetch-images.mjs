// tools/tv-fetch-images.mjs — download every pasted LineToolImage PNG.
//
// Object states point at `/chart-images/<userId>/<hash>.png` on the page origin.
// The real bytes live on the public Bunny CDN
// (tradingview-user-uploads.b-cdn.net), so no session is needed.
//
// Files land in `<repo>/tradingview-user-uploads.b-cdn.net/chart-images/<uid>/`,
// which is where serve.js will read them from.
//
// Usage: node tools/tv-fetch-images.mjs [urlsJson]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const URLS = process.argv[2] || 'C:\\Users\\Trading\\AppData\\Local\\Temp\\opencode\\tv-live\\image-urls.json';
const CDN = 'https://tradingview-user-uploads.b-cdn.net';
const CONCURRENCY = 6;

const urls = JSON.parse(fs.readFileSync(URLS, 'utf8'));
const work = [];
let skipped = 0;

for (const u of urls) {
  const rel = u.replace(/^https?:\/\/[^/]+/, '');           // /chart-images/<uid>/<file>.png
  const dest = path.join(ROOT, 'tradingview-user-uploads.b-cdn.net', rel.replace(/^\//, ''));
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) { skipped++; continue; }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  work.push({ url: CDN + rel, dest });
}

console.log('urls: ' + urls.length + '   already present: ' + skipped + '   to download: ' + work.length);

let ok = 0;
let failed = 0;
let bytes = 0;
const failures = [];

async function one(item) {
  try {
    const r = await fetch(item.url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 64) throw new Error('tiny body ' + buf.length + ' B');
    fs.writeFileSync(item.dest, buf);
    ok++;
    bytes += buf.length;
  } catch (e) {
    failed++;
    failures.push({ url: item.url, error: e.message });
    console.error('FAIL ' + item.url + ' :: ' + e.message);
  }
}

async function worker() {
  while (work.length) await one(work.shift());
}

await Promise.all(Array.from({ length: CONCURRENCY }, worker));

console.log('\ndownloaded: ' + ok + '   failed: ' + failed + '   bytes: ' + bytes.toLocaleString());
if (failures.length) {
  fs.writeFileSync(path.join(path.dirname(URLS), 'image-failures.json'), JSON.stringify(failures, null, 1));
  console.log('failures written to image-failures.json');
  process.exitCode = 1;
}