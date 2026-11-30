// STEP 1 — true PineTS failure count on RAW TradingView sources.
// Fetches the UN-normalized `get/STD;*` source for every built-in study, then
// runs it through PineTS with a live import resolver backed by the local mirror.
// No fetch-source.js normalization is applied to the main script or to libraries.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// PINETS_ENTRY selects the bundle under test (`pinets` or a local build), and
// PINETS_OUT names the result file so a rebuild run does not clobber the
// published baseline in pinets-raw-result.json.
const ENTRY = process.env.PINETS_ENTRY || 'pinets';
const OUT_NAME = process.env.PINETS_OUT || 'pinets-raw-result.json';
const { PineTS } = await import(ENTRY);

const ROOT = String.raw`C:\Users\Trading\Documents\Default Project\_captures\tv-app-mirror-dataonly`;
const BASE = 'http://127.0.0.1:8288/pine-facade.tradingview.com/pine-facade';
const LIST_FILES = [
  join(ROOT, 'pine-facade.tradingview.com', 'pine-facade', 'list-7c2c823b94c56.html'),
  join(ROOT, 'pine-facade.tradingview.com', 'pine-facade', 'list-0ceda9546bd118.html'),
];
const RAW = join(ROOT, 'pine-build', 'raw');
const enc = (s) => encodeURIComponent(s);

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url.slice(BASE.length, BASE.length + 80));
  return r.json();
}
async function getSource(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url.slice(BASE.length, BASE.length + 80));
  const t = await r.text();
  if (t.charAt(0) === '{') { try { return JSON.parse(t).source; } catch {} }
  return t;
}

const libCache = new Map();
async function resolveLibSource(user, name, version) {
  const ck = user + '/' + name + '/' + version;
  if (libCache.has(ck)) return libCache.get(ck);
  const p = (async () => {
    const info = await getJSON(BASE + '/get_lib_export_data/' + enc(user) + '/' + enc(name) + '/' + (version || 'last'));
    const part = info.libInfo.scriptIdPart;
    const ver = info.libInfo.version;
    const j = await getJSON(BASE + '/get/' + enc(part) + '/' + enc(ver));
    return j.source;
  })();
  libCache.set(ck, p);
  return p;
}

// Resolver handed to PineTS for each run. Returns RAW library source.
function makeResolver() {
  return async (path, info) => {
    try {
      const s = await resolveLibSource(info.user, info.name, info.version);
      return s || null;
    } catch (e) {
      return null;
    }
  };
}

// 300 synthetic candles.
const candles = [];
let px = 100;
for (let i = 0; i < 300; i++) {
  const o = px;
  const c = px + Math.sin(i / 11) * 2 + ((i * 7) % 5 - 2);
  const h = Math.max(o, c) + 0.8;
  const l = Math.min(o, c) - 0.8;
  candles.push({ open: o, high: h, low: l, close: c, volume: 1000 + ((i * 37) % 900), openTime: 1704067200000 + i * 86400000 });
  px = c;
}

const CH = ['__labels__', '__lines__', '__boxes__', '__linefills__', '__polylines__', '__tables__'];
function summarize(res) {
  const plots = Object.keys(res.plots || {});
  let series = 0, seriesPts = 0, drawings = 0, bg = 0;
  for (const k of plots) {
    if (CH.includes(k)) continue;
    if (/^bgcolor#/.test(k)) { bg++; continue; }
    const d = res.plots[k] && res.plots[k].data;
    const arr = Array.isArray(d) ? d : [];
    series++; seriesPts += arr.filter((x) => x && typeof x.value === 'number' && isFinite(x.value)).length;
  }
  for (const k of CH) {
    const d = res.plots[k] && res.plots[k].data;
    const arr = Array.isArray(d) ? d : [];
    for (const e of arr) if (e && Array.isArray(e.value)) drawings += e.value.length;
  }
  return { series, seriesPts, drawings, bg };
}
function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ' + ms + 'ms')), ms))]);
}

mkdirSync(RAW, { recursive: true });

const list = LIST_FILES.flatMap((f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return []; } });
const seen = new Set();
const wanted = list.filter((s) => {
  if (!s.scriptIdPart || seen.has(s.scriptIdPart)) return false;
  seen.add(s.scriptIdPart);
  if (s.scriptIdPart.indexOf('STD;') !== 0) return false;
  if (s.scriptAccess !== 'open_no_auth') return false;
  if (s.extra && s.extra.kind !== 'study') return false;
  return true;
});
const slugify = (n) => String(n).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'script';

let fetched = 0, fetchFail = 0;
const rows = [];
for (const s of wanted) {
  const slug = slugify(s.scriptName);
  const file = join(RAW, slug + '.pine');
  let rawSrc = null;
  try {
    if (existsSync(file)) rawSrc = readFileSync(file, 'utf8');
    else {
      rawSrc = await getSource(BASE + '/get/STD;' + enc(s.scriptIdPart.slice(4)) + '/' + enc(s.version));
      writeFileSync(file, rawSrc, 'utf8');
    }
    fetched++;
  } catch (e) {
    fetchFail++;
    rows.push({ file: slug + '.pine', ok: false, phase: 'fetch', err: String(e && e.message).slice(0, 160) });
    continue;
  }
  const t0 = Date.now();
  const row = { file: slug + '.pine' };
  try {
    const pineTS = new PineTS(candles, 'SYNTH', '1D', candles.length);
    pineTS.setImportResolver(makeResolver());
    const res = await withTimeout(pineTS.run(rawSrc), 25000);
    Object.assign(row, summarize(res), { ok: true, ms: Date.now() - t0 });
  } catch (e) {
    row.ok = false; row.phase = 'run'; row.err = String((e && e.message) || e).slice(0, 200); row.ms = Date.now() - t0;
  }
  rows.push(row);
  console.log(`${row.ok ? 'ok  ' : 'FAIL'} ${row.file.padEnd(40)} ${row.ok ? `series=${row.series} pts=${row.seriesPts} draw=${row.drawings}` : row.err}`);
}

const ok = rows.filter((r) => r.ok).length;
const fail = rows.length - ok;
const withSeries = rows.filter((r) => r.ok && r.series > 0).length;
const silent = rows.filter((r) => r.ok && r.series === 0).length;
console.log(`\n=== RAW TOTAL wanted=${wanted.length} fetched=${fetched} fetchFail=${fetchFail}`);
console.log(`=== RAW RESULT total=${rows.length} ok=${ok} fail=${fail} (withSeries=${withSeries}, silent=${silent}) ===`);
console.log('\n--- RAW FAILURES ---');
for (const r of rows.filter((x) => !x.ok)) console.log(`  ${r.file} [${r.phase}]: ${r.err}`);
writeFileSync(join(ROOT, 'pinets-build', OUT_NAME), JSON.stringify({ entry: ENTRY, total: rows.length, ok, fail, withSeries, silent, rows }, null, 2));
console.log('\nwrote ' + OUT_NAME);
