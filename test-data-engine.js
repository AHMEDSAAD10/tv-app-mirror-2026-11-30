// test-data-engine.js — regression suite for the data engine
// (PINE-DATA-ENGINE-HANDOFF): bar store, ingestion/write-through, study cache
// + commit mode, aggregation, replay. Node only — no browser, no live socket.
//
// Every test builds its own throwaway database in a temp dir, so nothing here
// touches the repo's data/cloud.db, and the WAL side files are removed with
// the directory that owns them.
//
// Run:  node test-data-engine.js          (everything)
//       node test-data-engine.js <word>   (only tests whose name contains <word>)

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { DatabaseSync } = require('node:sqlite');
const { createDb } = require('./app-local/db/index.js');
const { scriptKeyOf, hashOfInputs } = require('./app-local/data/study-cache.js');
const { createFeedHub } = require('./app-local/feeds/index.js');
const { createTvFeed } = require('./app-local/feeds/tv.js');
const { TvAggregator } = require('./tv-agg.js');
const { InvFeed } = require('./inv-feed.js');

const ROOT = __dirname;
const SCHEMA_FILE = path.join(ROOT, 'app-local', 'db', 'schema.sql');
const DATA_ENGINE_MARKER = '-- ==== data engine:';

// ---------------------------------------------------------------- harness
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error((label || 'value') + ': ' + a + ' != ' + b);
}

function openDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-data-engine-'));
  const db = createDb({ file: path.join(dir, 'cloud.db') });
  return {
    db,
    cleanup() {
      try { db.close(); } catch { /* already closed */ }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

// Wire-shaped bars with a deterministic price path, t in Unix seconds.
function barRows(n, opts) {
  const o = Object.assign({ symbol: 'FX:EURUSD', tf: '1', t0: 1700000000, step: 60, src: 'tv' }, opts || {});
  const out = [];
  let px = 100;
  for (let i = 0; i < n; i++) {
    px += Math.sin(i / 3) * 0.8;
    out.push({
      symbol: o.symbol, tf: o.tf, t: o.t0 + i * o.step,
      o: px, h: px + 0.9, l: px - 0.9, c: px + (i % 3 === 0 ? 0.6 : -0.4),
      v: 1000 + i * 7, src: o.src,
    });
  }
  return out;
}

// ------------------------------------------------------------------ Task 1
test('bars upsert is idempotent', () => {
  const h = openDb();
  try {
    const rows = barRows(100);
    eq(h.db.bars.upsert(rows), 100, 'first upsert returns the row count');
    eq(h.db.bars.upsert(rows), 100, 'second upsert returns the row count');
    eq(h.db.bars.count('FX:EURUSD', '1'), 100, 'count after inserting 100 rows twice');

    // A re-sent bar time with new values is an update, never a second row:
    // this is how a tick on the forming bar reaches the store.
    const lastBar = rows[rows.length - 1];
    h.db.bars.upsert([Object.assign({}, lastBar, { c: lastBar.c + 3.5, h: lastBar.h + 4 })]);
    eq(h.db.bars.count('FX:EURUSD', '1'), 100, 'a tick adds no row');
    eq(h.db.bars.last('FX:EURUSD', '1').c, lastBar.c + 3.5, 'a tick updates the stored close');

    // Symbols are stored verbatim: a bare ticker never collides with the
    // prefixed one.
    h.db.bars.upsert([Object.assign({}, rows[0], { symbol: 'EURUSD' })]);
    eq(h.db.bars.count('EURUSD', '1'), 1, 'distinct symbol row');
    eq(h.db.bars.count('FX:EURUSD', '1'), 100, 'original symbol untouched');
  } finally { h.cleanup(); }
});

test('bars range is inclusive and ordered', () => {
  const h = openDb();
  try {
    const t0 = 1700000000;
    const rows = [];
    for (let t = t0; t <= t0 + 10; t++) {
      rows.push({ symbol: 'S', tf: '1', t, o: t - t0 + 1, h: t - t0 + 2, l: t - t0 + 0.5, c: t - t0 + 1.5, v: t - t0, src: 'tv' });
    }
    h.db.bars.upsert(rows.slice().reverse()); // insert backwards: order must come from the query
    const out = h.db.bars.range('S', '1', t0, t0 + 10);
    eq(out.length, 11, 'range(t0, t0+10) length');
    eq(out[0].t, t0, 'range starts at fromT');
    eq(out[out.length - 1].t, t0 + 10, 'range ends at toT (inclusive)');
    for (let i = 1; i < out.length; i++) {
      assert(out[i].t > out[i - 1].t, 'ascending order broken at index ' + i);
    }
    eq(h.db.bars.range('S', '1', t0 + 1, t0 + 9).length, 9, 'narrowed range');
    eq(h.db.bars.range('S', '1', t0, t0 + 9).length, 10, 'right edge included');
    eq(h.db.bars.range('S', '1', t0 + 1, t0 + 10).length, 10, 'left edge included');
  } finally { h.cleanup(); }
});

test('bars last and first', () => {
  const h = openDb();
  try {
    eq(h.db.bars.first('X', '1'), null, 'first on an empty series');
    eq(h.db.bars.last('X', '1'), null, 'last on an empty series');

    const rows = barRows(30);
    h.db.bars.upsert(rows.slice().reverse());
    const first = h.db.bars.first('FX:EURUSD', '1');
    const last = h.db.bars.last('FX:EURUSD', '1');
    eq(first.t, rows[0].t, 'first t');
    eq(first.o, rows[0].o, 'first o');
    eq(last.t, rows[rows.length - 1].t, 'last t');
    eq(last.c, rows[rows.length - 1].c, 'last c');
    // reads return the app bar shape {t,o,h,l,c,v}, the shape the worker and
    // the wire converter already consume
    eq(Object.keys(last).sort(), ['c', 'h', 'l', 'o', 't', 'v'], 'read row shape');
    eq(h.db.bars.symbols().length, 1, 'one (symbol, tf) tracked');
    eq(h.db.bars.symbols()[0].count, 30, 'symbols() count');
    eq(h.db.bars.symbols()[0].first_t, rows[0].t, 'symbols() first_t');
    eq(h.db.bars.symbols()[0].last_t, rows[rows.length - 1].t, 'symbols() last_t');
  } finally { h.cleanup(); }
});

test('bars gap bookkeeping', () => {
  const h = openDb();
  try {
    h.db.bars.upsert(barRows(3));
    h.db.bars.noteGap('FX:EURUSD', '1', 1700000101, 1700000159);
    eq(h.db.bars.gaps('FX:EURUSD', '1'), [[1700000101, 1700000159]], 'noted gap is returned');
    h.db.bars.clearGap('FX:EURUSD', '1', 1700000101, 1700000159);
    eq(h.db.bars.gaps('FX:EURUSD', '1'), [], 'cleared gap is gone');

    // Filling the middle of a hole leaves the two unfilled ends.
    h.db.bars.noteGap('FX:EURUSD', '1', 100, 200);
    h.db.bars.clearGap('FX:EURUSD', '1', 120, 180);
    eq(h.db.bars.gaps('FX:EURUSD', '1'), [[100, 119], [181, 200]], 'partial fill splits the hole');
    h.db.bars.clearGap('FX:EURUSD', '1', 100, 200); // clean slate for the merge checks

    // Overlapping notes merge; other (symbol, tf) pairs are independent.
    h.db.bars.noteGap('FX:EURUSD', '1', 300, 340);
    h.db.bars.noteGap('FX:EURUSD', '1', 320, 360);
    eq(h.db.bars.gaps('FX:EURUSD', '1'), [[300, 360]], 'overlapping notes merge');
    eq(h.db.bars.gaps('OTHER', '5'), [], 'unrelated symbol/tf has no gaps');
  } finally { h.cleanup(); }
});

test('old cloud.db migrates on open', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-data-engine-'));
  const file = path.join(dir, 'cloud.db');
  try {
    // Build a pre-data-engine database: the schema up to the data-engine
    // marker (version 1, no bars tables), plus one row that must survive.
    const sql = fs.readFileSync(SCHEMA_FILE, 'utf8');
    const cut = sql.indexOf(DATA_ENGINE_MARKER);
    assert(cut > 0, 'schema.sql is missing the data-engine marker');
    const old = new DatabaseSync(file);
    old.exec(sql.slice(0, cut)); // old fragment ends with version=1 already inserted
    old.prepare('INSERT INTO users(id, username, email, password_hash, created_at) VALUES (?,?,?,?,?)')
      .run('u1', 'baseline', null, null, 1);
    old.close();

    // Re-open through createDb: the new DDL applies, the version bumps, the
    // old rows survive, and the bar store binds to the migrated database.
    const db = createDb({ file });
    try {
      const tables = db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
        .map((r) => r.name);
      for (const t of ['bars', 'bar_meta', 'study_cache']) {
        assert(tables.includes(t), 'missing table after migration: ' + t);
      }
      eq(db.meta.get('version'), 2, 'schema version after migration');
      eq(db.users.list().length, 1, 'pre-migration rows survive');
      db.bars.upsert([{ symbol: 'S', tf: '1', t: 1700000000, o: 1, h: 1, l: 1, c: 1, v: 0, src: 'tv' }]);
      eq(db.bars.count('S', '1'), 1, 'bar store works on a migrated database');
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ Task 2
test('write-through stores live bars', () => {
  const h = openDb();
  try {
    const hub = createFeedHub({ store: h.db.bars });
    hub.registerFeed('stub', {
      candles(symbol, tf) { return barRows(50, { symbol, tf }); },
    });
    const rows = hub.getFeed('stub').candles('FX:EURUSD', '1', 0, 2 ** 31);
    eq(rows.length, 50, 'candles return the adapter rows');
    eq(h.db.bars.count('FX:EURUSD', '1'), 50, 'candles pages are written through');

    // live path: bars pushed through a raw subscribe also land in the store
    let push = null;
    hub.registerFeed('live', {
      subscribe(symbol, tf, onBar) { push = onBar; return { raw: true }; },
      unsubscribe() { push = null; },
    });
    const seen = [];
    const handle = hub.getFeed('live').subscribe('GBPUSD', '5', (b) => seen.push(b));
    for (let i = 0; i < 5; i++) {
      push({ t: 1700000000 + i * 300, o: 1.2 + i, h: 1.3 + i, l: 1.1 + i, c: 1.25 + i, v: 10 + i });
    }
    eq(seen.length, 5, 'the caller sees every pushed bar');
    eq(h.db.bars.count('GBPUSD', '5'), 5, 'live bars are written through');
    hub.getFeed('live').unsubscribe(handle);
    eq(hub.subscriberCount(), 0, 'raw-adapter subscriptions stay out of the registry');
  } finally { h.cleanup(); }
});

test('open requests only the tail', () => {
  const h = openDb();
  try {
    const rows = barRows(500);
    h.db.bars.upsert(rows);
    const hub = createFeedHub({ store: h.db.bars });
    let asked = null;
    hub.registerFeed('tv', {
      candles(symbol, tf, fromT, toT) { asked = { fromT, toT }; return []; },
    });
    const win = hub.requestWindow('FX:EURUSD', '1', rows[0].t, rows[499].t + 600);
    eq(win.from, rows[499].t, 'window starts at the last stored bar');
    eq(win.tail.t, rows[499].t, 'window reports the stored tail');
    assert(win.covered === false, 'tail still wanted past the store');
    hub.getFeed('tv').candles('FX:EURUSD', '1', win.from, win.to);
    eq(asked.fromT, rows[499].t, 'the adapter was asked for the tail only');
    assert(asked.fromT > rows[0].t, 'not the full window');
    eq(hub.requestWindow('FX:EURUSD', '1', rows[0].t, rows[499].t).from, null, 'covered window asks nothing');
    eq(hub.requestWindow('OTHER', '1', 100, 200).from, 100, 'empty store asks for the normal window');
  } finally { h.cleanup(); }
});

test('reconnect fills the hole', () => {
  const h = openDb();
  try {
    const rows = barRows(100, { t0: 1, step: 1 }); // bars t = 1..100
    h.db.bars.upsert(rows);
    const hub = createFeedHub({ store: h.db.bars });
    let asked = null;
    hub.registerFeed('tv', {
      candles(symbol, tf, fromT, toT) {
        asked = { fromT, toT };
        return barRows(toT - fromT + 1, { symbol, tf, t0: fromT, step: 1 });
      },
    });
    const hole = hub.reconnectGap('FX:EURUSD', '1', 160); // feed resumes at t160
    eq(hole, [101, 159], 'hole spans the stored tail to the feed restart');
    eq(h.db.bars.gaps('FX:EURUSD', '1'), [[101, 159]], 'gap recorded');
    const back = hub.getFeed('tv').candles('FX:EURUSD', '1', hole[0], hole[1]);
    eq(asked.fromT, 101, 'backfill asks for exactly the hole');
    eq(back.length, 59, 'backfill rows returned');
    eq(h.db.bars.count('FX:EURUSD', '1'), 159, 'backfill stored (t = 1..159)');
    hub.filledGap('FX:EURUSD', '1', hole[0], hole[1]);
    eq(h.db.bars.gaps('FX:EURUSD', '1'), [], 'gap cleared after the backfill');
    eq(hub.reconnectGap('FX:EURUSD', '1', 160), null, 'contiguous restart notes no hole');
  } finally { h.cleanup(); }
});

test('feed writethrough flag rolls back', () => {
  const h = openDb();
  try {
    process.env.FEED_WRITETHROUGH = '0';
    const off = createFeedHub({ store: h.db.bars });
    off.registerFeed('stub', { candles() { return barRows(10); } });
    off.getFeed('stub').candles('X', '1', 0, 100);
    eq(h.db.bars.count('X', '1'), 0, 'no rows stored with the flag off');
    process.env.FEED_WRITETHROUGH = '1';
    const on = createFeedHub({ store: h.db.bars });
    on.registerFeed('stub', { candles() { return barRows(10); } });
    on.getFeed('stub').candles('X', '1', 0, 100);
    eq(h.db.bars.count('X', '1'), 10, 'rows stored with the flag on');
  } finally {
    delete process.env.FEED_WRITETHROUGH;
    h.cleanup();
  }
});

test('tv-agg ingest stores bars', () => {
  const h = openDb();
  try {
    const hub = createFeedHub({ store: h.db.bars });
    hub.registerFeed('tv', createTvFeed({ store: h.db.bars }));
    const seen = [];
    const handle = hub.getFeed('tv').subscribe('FX:EURUSD', '5', (b) => seen.push(b));

    const agg = new TvAggregator({ store: h.db.bars, onBars: (s, t, b) => hub.notify(s, t, b) });
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs1', 'sds_sym_1', 'FX:EURUSD'] });
    agg.onClientMessage({ m: 'create_series', p: ['cs1', 'sds_1', 'v1', 'sds_sym_1', '5', 300, ''] });

    const bars = barRows(20, { step: 300 });
    const s = bars.map((b, i) => ({ i, v: [b.t, b.o, b.h, b.l, b.c, b.v] }));
    agg.onServerMessage({
      m: 'timescale_update',
      p: ['cs1', { sds_1: { s } }, { index: 0, zoffset: 0, changes: bars.map((b) => b.t), marks: [] }],
    });
    eq(h.db.bars.count('FX:EURUSD', '5'), 20, 'history load stored');

    // a live du tick rewrites the forming bar in place
    const lastBar = bars[bars.length - 1];
    agg.onServerMessage({
      m: 'du',
      p: ['cs1', { sds_1: { s: [{ i: 19, v: [lastBar.t, lastBar.o, lastBar.h + 1, lastBar.l, lastBar.c + 2, lastBar.v + 5] }] } }],
    });
    const stored = h.db.bars.last('FX:EURUSD', '5');
    eq(stored.c, lastBar.c + 2, 'tick updated the stored close');
    eq(stored.h, lastBar.h + 1, 'tick updated the stored high');
    eq(h.db.bars.count('FX:EURUSD', '5'), 20, 'tick added no row');

    const srcRow = h.db.raw
      .prepare('SELECT src FROM bars WHERE symbol=? AND tf=? ORDER BY t DESC LIMIT 1')
      .get('FX:EURUSD', '5');
    eq(srcRow.src, 'tv', 'rows carry the tv source');

    // the live tail reached the subscriber through the hub
    eq(seen.length, 21, 'subscriber saw the history batch and the tick');
    hub.getFeed('tv').unsubscribe(handle);
  } finally { h.cleanup(); }
});

test('inv feed writes through', () => {
  const h = openDb();
  try {
    const seen = [];
    const feed = new InvFeed({
      store: h.db.bars,
      onBars: (symbol, tf, bars) => seen.push({ symbol, tf, n: bars.length }),
    });
    const bars = barRows(30, { symbol: 'INV6497:NVDA', tf: '15' });
    feed.storeBars('INV6497:NVDA', '15', bars);
    eq(h.db.bars.count('INV6497:NVDA', '15'), 30, 'inv bars stored');
    const srcRow = h.db.raw
      .prepare('SELECT src FROM bars WHERE symbol=? AND tf=? ORDER BY t DESC LIMIT 1')
      .get('INV6497:NVDA', '15');
    eq(srcRow.src, 'inv', 'rows carry the inv source');
    eq(seen.length, 1, 'onBars fired once');
    eq(seen[0].symbol, 'INV6497:NVDA', 'onBars carries the symbol');
    eq(seen[0].tf, '15', 'onBars carries the resolution');
  } finally { h.cleanup(); }
});

// ------------------------------------------------------------------ Task 3
// The Pine worker is loaded into this process the same way
// test-pine-engine-swap.js loads it: fake worker scope, real bundle + facade.
// The worker's study-cache fetches are routed to a real study-cache instance
// over this test's throwaway database, with the same key logic serve.js uses,
// so the exact production path (minus HTTP) is exercised.
const SLUG = 'relative-strength-index';
const workerMessages = [];
let workerCacheDb = null;

globalThis.self = globalThis;
globalThis.postMessage = (m) => workerMessages.push(m);
globalThis.importScripts = function (...urls) {
  for (const u of urls) {
    const file = path.join(ROOT, u.replace(/^\//, ''));
    vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: u });
  }
};

function sourceFileOf(slug) {
  return fs.readFileSync(path.join(ROOT, 'app-local', 'pinets', 'src', slug + '.pine'), 'utf8');
}

function parseQuery(url) {
  const out = {};
  const qs = String(url).split('?')[1] || '';
  for (const pair of qs.split('&')) {
    if (!pair) continue;
    const eqIdx = pair.indexOf('=');
    if (eqIdx < 0) { out[pair] = ''; continue; }
    out[decodeURIComponent(pair.slice(0, eqIdx))] = decodeURIComponent(pair.slice(eqIdx + 1));
  }
  return out;
}

// serve.js's /api/local/study-cache, in-process; /api/local/bars likewise.
const WORKER_SOURCES = {
  'test-secondary': '//@version=5\nindicator("sec test")\nplot(request.security("OANDA:XAUUSD", "60", close), "sec")\n',
};

function parseQuery(url) {
  const out = {};
  const qs = String(url).split('?')[1] || '';
  for (const pair of qs.split('&')) {
    if (!pair) continue;
    const eqIdx = pair.indexOf('=');
    if (eqIdx < 0) { out[pair] = ''; continue; }
    out[decodeURIComponent(pair.slice(0, eqIdx))] = decodeURIComponent(pair.slice(eqIdx + 1));
  }
  return out;
}

globalThis.fetch = function (url, opts) {
  if (typeof url === 'string' && url.indexOf('/api/local/study-cache') === 0) {
    if (!workerCacheDb || !workerCacheDb.studyCache) {
      return Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve(null) });
    }
    if (opts && opts.method === 'POST') {
      try {
        const body = JSON.parse(opts.body);
        const scriptKey = scriptKeyOf(body.slug, sourceFileOf(body.slug));
        workerCacheDb.studyCache.put(scriptKey, String(body.symbol), String(body.tf), hashOfInputs(body.inputs), body.plots, body.lastBarT);
        workerCacheDb.studyCache.dropStaleVersions(body.slug, scriptKey);
      } catch (e) { /* store failure: never block the worker */ }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) });
    }
    const q = parseQuery(url);
    try {
      const scriptKey = scriptKeyOf(q.slug, sourceFileOf(q.slug));
      const hit = workerCacheDb.studyCache.get(scriptKey, String(q.symbol), String(q.tf), hashOfInputs(JSON.parse(q.inputs || '{}')));
      if (hit) {
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, lastBarT: hit.lastBarT, plots: hit.plots }) });
      }
    } catch (e) { /* miss */ }
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({ ok: false }) });
  }
  if (typeof url === 'string' && url.indexOf('/api/local/bars') === 0) {
    if (!workerCacheDb || !workerCacheDb.bars) {
      return Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve(null) });
    }
    const q = parseQuery(url);
    let rows = [];
    try {
      rows = aggregateFromStore(workerCacheDb.bars, String(q.symbol), String(q.tf), 0, 2 ** 31);
    } catch (e) { /* unknown symbol: empty rows */ }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, symbol: q.symbol, tf: q.tf, rows: rows }) });
  }
  const m = /^\/app-local\/pinets\/src\/(.+)\.pine$/.exec(String(url));
  if (m) {
    const slug = decodeURIComponent(m[1]);
    if (Object.prototype.hasOwnProperty.call(WORKER_SOURCES, slug)) {
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(WORKER_SOURCES[slug]) });
    }
    const file = path.join(ROOT, 'app-local', 'pinets', 'src', slug + '.pine');
    const body = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    return Promise.resolve({ ok: !!body, status: body ? 200 : 404, text: () => Promise.resolve(body || '') });
  }
  return Promise.resolve({ ok: false, status: 404, text: () => Promise.resolve(''), json: () => Promise.resolve(null) });
};

function loadWorker() {
  workerMessages.length = 0;
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'app-local', 'pinets', 'pinets.worker.js'), 'utf8'), { filename: 'pinets.worker.js' });
}

function waitForWorker(pred, ms) {
  const t0 = Date.now();
  const from = workerMessages.length; // only messages that arrive from now on
  return new Promise((resolve, reject) => {
    const tick = () => {
      for (let i = from; i < workerMessages.length; i++) {
        if (pred(workerMessages[i])) return resolve(workerMessages[i]);
      }
      if (Date.now() - t0 > ms) return reject(new Error('timeout waiting for worker message'));
      setTimeout(tick, 10);
    };
    tick();
  });
}

function workerStats(sid) {
  workerMessages.length = 0;
  // the worker answers a stats query synchronously, so the wait must be armed
  // before the message is posted
  const p = waitForWorker((m) => m.t === 'stats' && m.sid === sid, 5000);
  self.onmessage({ data: { t: 'stats', sid } });
  return p;
}

test('commit advances one bar', async () => {
  const h = openDb();
  try {
    workerCacheDb = h.db;
    loadWorker();
    const sid = 's-commit';
    const bars = barRows(120, { step: 300 });
    self.onmessage({ data: { t: 'open', sid, slug: SLUG, symbol: 'FX:EURUSD', inputs: {}, resolution: '5', bars } });
    await waitForWorker((m) => m.t === 'rows' && m.sid === sid && m.done === true, 20000);
    const before = await workerStats(sid);
    eq(before.bars, 120, 'stream holds the opened bars');
    eq(before.runs, 1, 'one Pine execution (the sweep)');
    eq(before.cached, false, 'a real stream, not a cached draw');
    // snapshot now: rows are mutated in place by later feeds
    const beforeRow = JSON.stringify(before.fullRows.find((r) => r[0] === bars[119].t));

    // commit: the forming bar finalised + one new bar, the host's slice shape
    const last = bars[bars.length - 1];
    const finalized = { t: last.t, o: last.o, h: last.h + 1.5, l: last.l - 0.5, c: last.c + 2, v: last.v + 100 };
    const nb = { t: last.t + 300, o: 101, h: 103.5, l: 99.5, c: 102.5, v: 4321 };
    self.onmessage({ data: { t: 'feed', sid, bars: [finalized, nb] } });
    const upd = await waitForWorker((m) => m.t === 'rows' && m.sid === sid && (m.rows || []).length > 0, 8000);
    const after = await workerStats(sid);
    eq(after.bars, 121, 'the candle count advanced by exactly one bar');
    eq(after.runs, 1, 'no restart: the same execution still serves the stream');
    eq(after.ticks, 1, 'exactly one feed accepted');
    const times = (upd.rows || []).map((r) => r[0]);
    assert(times.indexOf(finalized.t) >= 0, 'the delta carries the finalised bar');
    assert(times.indexOf(nb.t) >= 0, 'the delta carries the new bar');
    const afterRow = after.fullRows.find((r) => r[0] === finalized.t);
    assert(afterRow && beforeRow !== 'undefined', 'rows exist for the finalised bar');
    assert(JSON.stringify(afterRow) !== beforeRow, 'the finalised values replaced the forming ones');
  } finally {
    workerCacheDb = null;
    h.cleanup();
  }
});

test('commit keeps the series identical to a fresh run', async () => {
  const h = openDb();
  try {
    workerCacheDb = h.db;
    loadWorker();
    const sid = 's-identity';
    const t0 = 1700000000;
    const step = 300;
    const bars = barRows(120, { t0, step });
    self.onmessage({ data: { t: 'open', sid, slug: SLUG, symbol: 'FX:EURUSD', inputs: {}, resolution: '5', bars } });
    await waitForWorker((m) => m.t === 'rows' && m.sid === sid && m.done === true, 20000);

    // The end-state bar set: the open's forming bar finalised, then 50 closed
    // bars, each fed as the host's commit slice (finalised previous + new).
    const finalBars = bars.slice();
    finalBars[119] = Object.assign({}, bars[119], { c: bars[119].c + 0.5, h: bars[119].h + 0.7 });
    let prevForming = finalBars[119];
    for (let i = 0; i < 50; i++) {
      const nb = {
        t: t0 + (120 + i) * step,
        o: 100 + Math.sin(i / 2) * 2, h: 101 + Math.sin(i / 2) * 2,
        l: 99 + Math.sin(i / 3), c: 100 + Math.cos(i / 4) * 2, v: 500 + i,
      };
      finalBars.push(nb);
      self.onmessage({ data: { t: 'feed', sid, bars: [prevForming, nb] } });
      await waitForWorker((m) => m.t === 'rows' && m.sid === sid && (m.rows || []).length > 0, 8000);
      prevForming = nb;
    }
    const st = await workerStats(sid);
    eq(st.bars, 170, 'the stream grew by 50 bars');
    eq(st.runs, 1, 'one execution served every commit');

    // one-shot over the exact same final bar set
    self.onmessage({ data: { id: 99, slug: SLUG, symbol: null, inputs: {}, resolution: '5', bars: finalBars } });
    const fresh = await waitForWorker((m) => m.id === 99, 30000);
    assert(fresh.ok, 'one-shot compute ok: ' + (fresh.error || ''));
    eq(fresh.rows.length, 170, 'one-shot rows cover every bar');
    eq(JSON.stringify(st.fullRows), JSON.stringify(fresh.rows), 'streaming end state is bit-identical to the one-shot run');
  } finally {
    workerCacheDb = null;
    h.cleanup();
  }
});

test('cache hit avoids compute', async () => {
  const h = openDb();
  try {
    workerCacheDb = h.db;
    loadWorker();
    const bars = barRows(80, { step: 300 });
    self.onmessage({ data: { id: 1, slug: SLUG, symbol: 'FX:EURUSD', inputs: {}, resolution: '5', bars } });
    const r1 = await waitForWorker((m) => m.id === 1, 20000);
    assert(r1.ok, 'first compute ok: ' + (r1.error || ''));
    eq(r1.rows.length, 80, 'first compute covers every bar');
    eq(r1.runs, 1, 'first compute runs Pine exactly once');

    // the run was stored with the exact key semantics
    const saved = h.db.studyCache.get(scriptKeyOf(SLUG, sourceFileOf(SLUG)), 'FX:EURUSD', '5', hashOfInputs({}));
    assert(saved && saved.plots, 'the run is in the cache');
    eq(saved.lastBarT, bars[bars.length - 1].t, 'the cached row records the last bar time');

    // second identical open: served from the cache, counter unchanged
    self.onmessage({ data: { id: 2, slug: SLUG, symbol: 'FX:EURUSD', inputs: {}, resolution: '5', bars } });
    const r2 = await waitForWorker((m) => m.id === 2, 20000);
    assert(r2.ok, 'cache-drawn compute ok: ' + (r2.error || ''));
    eq(r2.runs, 1, 'the compute counter did not move on the hit');
    eq(JSON.stringify(r2.rows), JSON.stringify(r1.rows), 'the cached draw is identical to the computed one');
    eq(JSON.stringify(r2.plots), JSON.stringify(r1.plots), 'plot meta identical');
    eq(r2.wire, r1.wire, 'wire identical');
  } finally {
    workerCacheDb = null;
    h.cleanup();
  }
});

test('cache key changes with inputs', async () => {
  const h = openDb();
  try {
    workerCacheDb = h.db;
    loadWorker();
    const bars = barRows(80, { step: 300 });
    const A = { in_0: 14 };
    const B = { in_0: 30 };
    assert(hashOfInputs(A) !== hashOfInputs(B), 'different inputs hash differently');

    self.onmessage({ data: { id: 1, slug: SLUG, symbol: 'FX:EURUSD', inputs: A, resolution: '5', bars } });
    const r1 = await waitForWorker((m) => m.id === 1, 20000);
    eq(r1.runs, 1, 'input set A computes once');
    self.onmessage({ data: { id: 2, slug: SLUG, symbol: 'FX:EURUSD', inputs: B, resolution: '5', bars } });
    const r2 = await waitForWorker((m) => m.id === 2, 20000);
    eq(r2.runs, 2, 'input set B misses (a different cache row)');
    self.onmessage({ data: { id: 3, slug: SLUG, symbol: 'FX:EURUSD', inputs: A, resolution: '5', bars } });
    const r3 = await waitForWorker((m) => m.id === 3, 20000);
    eq(r3.runs, 2, 'input set A hits the row it stored');
    eq(JSON.stringify(r3.rows), JSON.stringify(r1.rows), 'A still draws A values');
    // two cache rows exist: one per inputs hash
    const rows = h.db.raw.prepare('SELECT COUNT(*) AS n FROM study_cache').get();
    eq(Number(rows.n), 2, 'one row per inputs hash');
  } finally {
    workerCacheDb = null;
    h.cleanup();
  }
});

// ------------------------------------------------------------------ Task 4
const { SeriesState } = require('./tv-agg.js');
const { aggregateFromStore, foldRows, bucketOf } = require('./app-local/data/aggregate.js');

test('5m from store equals wire folding', () => {
  const h = openDb();
  try {
    const t0 = 1700000100; // aligned to the 5m grid
    const base = barRows(500, { t0, step: 60, tf: '1' }); // 1-minute base rows
    h.db.bars.upsert(base);

    // the aggregator's own wire folding over base indexes
    const st = new SeriesState({ base: '1', kind: 'minutes', mult: 5, periodSec: 300 });
    const groups = new Map();
    for (let i = 0; i < base.length; i++) {
      const b = base[i];
      const folded = st.addSeries(i, [b.t, b.o, b.h, b.l, b.c, b.v]);
      groups.set(folded.i, folded);
    }
    const wire = Array.from(groups.keys()).sort((a, b) => a - b).map((g) => groups.get(g).v);

    // the store's folding: no tf-'5' rows exist, so the base rows fold
    const folded = foldRows(base, '5');
    eq(folded.length, wire.length, 'same bucket count');
    eq(JSON.stringify(folded.map((b) => [b.t, b.o, b.h, b.l, b.c, b.v])),
      JSON.stringify(wire), 'identical OHLCV and timestamps');
    // and through the store itself (native-first misses, base fold serves)
    const viaStore = aggregateFromStore(h.db.bars, 'FX:EURUSD', '5', t0 - 1, t0 + 500 * 60);
    eq(JSON.stringify(viaStore), JSON.stringify(folded), 'aggregateFromStore folds the same rows');
  } finally { h.cleanup(); }
});

test('a symbol stored only at 5m still builds 15m and 60m', () => {
  const h = openDb();
  try {
    const t0 = 1700000100; // aligned to both the 5m and 15m grids
    const rows = barRows(600, { symbol: 'INV1:XLMUSD', t0, step: 300, tf: '5' });
    h.db.bars.upsert(rows);
    eq(aggregateFromStore(h.db.bars, 'INV1:XLMUSD', '1', 0, 2 ** 31).length, 0,
      'no 1-minute base exists');
    const m15 = aggregateFromStore(h.db.bars, 'INV1:XLMUSD', '15', 0, 2 ** 31);
    eq(m15.length, 200, '15m is folded from the 5m base');
    const m60 = aggregateFromStore(h.db.bars, 'INV1:XLMUSD', '60', 0, 2 ** 31);
    assert(m60.length > 0 && m60.length < m15.length, '60m folds to fewer, non-empty buckets');

    // A single stray native 15m bar must not shadow the complete fold.
    h.db.bars.upsert(barRows(1, { symbol: 'INV1:XLMUSD', t0: t0 + 900, step: 900, tf: '15' }));
    eq(aggregateFromStore(h.db.bars, 'INV1:XLMUSD', '15', 0, 2 ** 31).length, m15.length,
      'the stray native row does not replace the folded series');
  } finally { h.cleanup(); }
});

test('1D buckets match UTC day', () => {
  const DAY = 86400;
  const late = 100 * DAY + 86340; // 23:59 on day 100
  const early = 101 * DAY + 60;   // 00:01 on day 101
  assert(bucketOf(late, '1D') !== bucketOf(early, '1D'), '23:59 and 00:01 land in different buckets');
  eq(bucketOf(late, '1D'), 100 * DAY, '23:59 belongs to its own day');
  eq(bucketOf(early, '1D'), 101 * DAY, '00:01 belongs to the next day');
  const rows = foldRows([
    { t: late, o: 1, h: 2, l: 0.5, c: 1.5, v: 10 },
    { t: early, o: 1.5, h: 2.5, l: 1, c: 2, v: 20 },
  ], '1D');
  eq(rows.length, 2, 'two daily buckets');
  // ISO weeks start Monday 00:00 UTC
  const monday = Date.UTC(2026, 10, 23) / 1000; // a Monday
  eq(bucketOf(monday, '1W'), monday, 'a Monday is its own week start');
  eq(bucketOf(monday + 6 * DAY + 3600, '1W'), monday, 'Sunday 01:00 still belongs to that Monday');
});

test('volume sums, OHLC picks', () => {
  const t0 = 1700000100; // aligned to the 5m grid
  const mk = (t, o, h, l, c, v) => ({ t, o, h, l, c, v });
  const base = [
    mk(t0, 10, 12, 9, 11, 100),
    mk(t0 + 60, 11, 15, 8, 12, 200),
    mk(t0 + 120, 10.5, 11, 7, 9, 300),
    mk(t0 + 180, 12, 14, 7.5, 13, 50),
  ];
  const out = foldRows(base, '5');
  eq(out.length, 1, 'one bucket');
  eq(out[0], { t: t0, o: 10, h: 15, l: 7, c: 13, v: 650 }, 'first open, max high, min low, last close, summed volume');
});

test('uncovered tail falls back to socket', () => {
  const h = openDb();
  try {
    // the store holds bars, but not to the live edge: no synthesis, the
    // create_series reaches the socket unchanged
    const nowSec = Math.floor(Date.now() / 1000);
    h.db.bars.upsert(barRows(300, { t0: nowSec - 20 * 86400, step: 300, tf: '5' }));
    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (obj) => toClient.push(obj);
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs', 'sym_1', 'FX:EURUSD'] }, clientSend);
    const out = agg.onClientMessage({ m: 'create_series', p: ['cs', 'sds_1', 'v1', 'sym_1', '5', 300, ''] }, clientSend);
    eq(toClient.length, 0, 'no synthesized load for an uncovered window');
    const msgs = Array.isArray(out) ? out : [out];
    const creates = msgs.filter((x) => x && x.m === 'create_series');
    eq(creates.length, 1, 'the feed is asked exactly once');
    // the aggregator's own deep-intraday window rule (unchanged by this task)
    eq(creates[0].p[5], 1200, 'the request went out with the deepened window count');
    assert(creates[0].p[4] === '5', 'the request keeps the chart resolution');
  } finally { h.cleanup(); }
});

test('store load matches the socket path bar for bar', () => {
  const h = openDb();
  try {
    // bars to the live edge at the requested resolution: the store answers.
    // The aggregator deepens a 300-bar intraday create to 1200 (its own rule),
    // so the store must cover the deepened window to stay index-aligned.
    const nowSec = Math.floor(Date.now() / 1000);
    const lastT = Math.floor(nowSec / 300) * 300;
    const rows = barRows(1210, { t0: lastT - 1209 * 300, step: 300, tf: '5' });
    h.db.bars.upsert(rows);

    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (obj) => toClient.push(obj);
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs', 'sym_1', 'FX:EURUSD'] }, clientSend);
    const out = agg.onClientMessage({ m: 'create_series', p: ['cs', 'sds_1', 'v1', 'sym_1', '5', 300, ''] }, clientSend);

    const kinds = toClient.map((x) => x.m).join(',');
    eq(kinds, 'series_loading,timescale_update,timescale_update,series_completed', 'the store answers with the feed\'s own load chain');
    const barsMsg = toClient.find((x) => x.m === 'timescale_update' && x.p[1].sds_1 && (x.p[1].sds_1.s || []).length > 0);
    const served = barsMsg.p[1].sds_1.s.map((e) => e.v);
    eq(served.length, 1200, 'the deepened window count is served');
    eq(JSON.stringify(served), JSON.stringify(rows.slice(10).map((b) => [b.t, b.o, b.h, b.l, b.c, b.v])),
      'the store serves exactly the last 1200 stored bars');
    eq(barsMsg.p[2].index, 0, 'changeset starts at index 0');
    eq(barsMsg.p[2].changes.length, 1200, 'changes carries every bar time');

    // the socket still gets the create (live tail + ingest keep flowing)
    const msgs = Array.isArray(out) ? out : [out];
    assert(msgs.some((x) => x && x.m === 'create_series'), 'the create still reaches the socket');

    // the feed's own duplicate history reply is swallowed...
    const feedBars = rows.slice(10).map((b, i) => ({ i, v: [b.t, b.o, b.h, b.l, b.c, b.v] }));
    const swallowed = agg.onServerMessage({
      m: 'timescale_update',
      p: ['cs', { sds_1: { s: feedBars } }, { index: 0, zoffset: 0, changes: rows.slice(10).map((b) => b.t), marks: [] }],
    });
    eq(swallowed.length, 0, "the feed's duplicate load reply is swallowed");
    eq(h.db.bars.count('FX:EURUSD', '5'), 1210, 'the swallowed reply was still ingested (idempotent)');

    // ...its completion ends the swallow, and the live tail flows on
    const completed = agg.onServerMessage({ m: 'series_completed', p: ['cs', 'sds_1', 'streaming', 'v1'] });
    assert(completed.length === 1 && completed[0].m === 'series_completed', 'series_completed passes');
    const du = agg.onServerMessage({ m: 'du', p: ['cs', { sds_1: { s: [{ i: 1199, v: [lastT, 1, 2, 0.5, 1.5, 99] }] } }] });
    assert(du.length === 1 && du[0].m === 'du', 'the live du tail flows after the load');

    // scroll-back: older stored rows prepend at negative indexes
    const before = toClient.length;
    agg.onClientMessage({ m: 'request_more_data', p: ['cs', 'sds_1', 50] }, clientSend);
    const more = toClient.slice(before).filter((x) => x.m === 'timescale_update' && x.p[1].sds_1 && (x.p[1].sds_1.s || []).length > 0);
    eq(more.length, 1, 'one prepend message');
    eq(more[0].p[1].sds_1.s.length, 10, 'the 10 older stored rows prepend');
    eq(more[0].p[2].index, -10, 'the prepend starts at the first negative index');
    eq(more[0].p[2].zoffset, 10, 'zoffset grows by the prepend size');
    eq(more[0].p[1].sds_1.s[0].v[0], rows[0].t, 'the oldest stored row leads the prepend');
  } finally { h.cleanup(); }
});

// ------------------------------------------------------------------ Task 5
const { createReplayStore } = require('./app-local/data/replay-store.js');

test('replay start cuts the series', () => {
  const h = openDb();
  try {
    const rows = barRows(1203, { step: 60, tf: '1' });
    h.db.bars.upsert(rows);
    const rs = createReplayStore(h.db.bars);
    rs.start('rp1', { symbol: 'FX:EURUSD', tf: '1', point: rows[799].t });
    eq(rs.visible('rp1').length, 800, 'the series is cut at the point');
    eq(rs.visible('rp1')[799].t, rows[799].t, 'the last visible bar is the point bar');
    eq(rs.point('rp1'), rows[799].t, 'the point is the selected timestamp');
  } finally { h.cleanup(); }
});

test('step advances one bar', () => {
  const h = openDb();
  try {
    const rows = barRows(1203, { step: 60, tf: '1' });
    h.db.bars.upsert(rows);
    const rs = createReplayStore(h.db.bars);
    rs.start('rp2', { symbol: 'FX:EURUSD', tf: '1', point: rows[799].t });
    for (let i = 0; i < 10; i++) {
      const s = rs.step('rp2');
      assert(s, 'step ' + (i + 1) + ' returned a bar');
      eq(s.bar.t, rows[800 + i].t, 'step ' + (i + 1) + ' advanced by exactly one bar');
      eq(s.nextPoint, rows[800 + i].t, 'the next point is the bar\'s time');
    }
    eq(rs.visible('rp2').length, 810, 'the series grew by 10 bars');
    eq(rs.visible('rp2')[809].t, rows[809].t, 'the last visible time is bar 810\'s time');
    eq(rs.point('rp2'), rows[809].t, 'the point followed the last step');
  } finally { h.cleanup(); }
});

test('tf switch during replay keeps bars', () => {
  const h = openDb();
  try {
    // base-'1' rows only: the 5m series must fold from them
    const rows = barRows(2400, { t0: 1700000100, step: 60, tf: '1' });
    h.db.bars.upsert(rows);
    const rs = createReplayStore(h.db.bars);
    const point = rows[1999].t;
    rs.start('rp3', { symbol: 'FX:EURUSD', tf: '1', point });
    eq(rs.visible('rp3').length, 2000, 'visible before the switch');
    rs.setTf('rp3', '5');
    eq(rs.point('rp3'), point, 'the point is kept across the switch');
    const vis5 = rs.visible('rp3');
    assert(vis5.length > 0, 'the 5m series is never empty (#1350)');
    eq(vis5.length, 400, '2000 one-minute bars fold into 400 five-minute bars');
    assert(vis5[vis5.length - 1].t <= point, 'the 5m series ends at or before the point');
    const s = rs.step('rp3');
    assert(s && s.bar.t > point, 'stepping the switched series advances past the point');
    eq(rs.point('rp3'), s.bar.t, 'the point advanced with the step');
  } finally { h.cleanup(); }
});

test('end of data', () => {
  const h = openDb();
  try {
    const rows = barRows(50, { step: 60, tf: '1' });
    h.db.bars.upsert(rows);
    const rs = createReplayStore(h.db.bars);
    rs.start('rp4', { symbol: 'FX:EURUSD', tf: '1', point: rows[49].t });
    eq(rs.step('rp4'), null, 'no bar after the last stored one');
    eq(rs.step('rp4'), null, 'stepping again is a no-op');
    eq(rs.point('rp4'), rows[49].t, 'the point did not move');
    // and mid-series: the last steps run out exactly once
    rs.start('rp4', { symbol: 'FX:EURUSD', tf: '1', point: rows[44].t });
    for (let i = 0; i < 5; i++) assert(rs.step('rp4'), 'step ' + (i + 1) + ' advanced');
    eq(rs.step('rp4'), null, 'end of data after the last stored bar');
    eq(rs.point('rp4'), rows[49].t, 'the point sits on the last bar');
  } finally { h.cleanup(); }
});

test('replay window serves from the store', () => {
  const h = openDb();
  try {
    const rows = barRows(1200, { t0: 1700000100, step: 300, tf: '5' });
    const point = rows[799].t;
    h.db.bars.upsert(rows);
    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (obj) => toClient.push(obj);
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs', 'sym_1', 'FX:EURUSD'] }, clientSend);
    agg.onClientMessage({ m: 'replay_create_session', p: ['rp'] }, clientSend);
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 'turn0', 'FX:EURUSD', '5'] }, clientSend);

    // first reset: the chart-side series key is unknown yet, so the reset is
    // forwarded and the feed's trimmed reload teaches us the key
    const resetOut = agg.onClientMessage({ m: 'replay_reset', p: ['rp', 'turn1', point] }, clientSend);
    assert(resetOut !== null, 'the first reset forwards while the series key is unknown');
    agg.onServerMessage({ m: 'series_completed', p: ['cs', 'sds_1', 'replay', 'v1'] });

    // the chart's series re-request during replay serves the visible window
    const before = toClient.length;
    agg.onClientMessage({ m: 'create_series', p: ['cs', 'sds_1', 'v2', 'sym_1', '5', 300, ''] }, clientSend);
    const win = toClient.slice(before).filter((x) => x.m === 'timescale_update' && x.p[1] && x.p[1].sds_1 && (x.p[1].sds_1.s || []).length > 0);
    eq(win.length, 1, 'the replay window was served from the store');
    // Back history must not be capped by the chart's own 300-bar request:
    // replay needs the store's depth behind the point.
    assert(win[0].p[1].sds_1.s.length >= 300,
      'the replay window is at least the requested count: ' + win[0].p[1].sds_1.s.length);
    assert(win[0].p[1].sds_1.s.length > 300,
      'the replay window is deeper than the chart asked for: ' + win[0].p[1].sds_1.s.length);
    const bars0 = win[0].p[1].sds_1.s;
    eq(bars0[bars0.length - 1].v[0], point, 'the window ends at the point bar');
    const completed = toClient.slice(before).filter((x) => x.m === 'series_completed');
    eq(completed.length, 1, 'the completion says replay');
    eq(completed[0].p[2], 'replay', 'a replay window completes as replay');

    // a second reset now re-cuts the series locally, fully store-driven
    const before2 = toClient.length;
    const out2 = agg.onClientMessage({ m: 'replay_reset', p: ['rp', 'turn2', rows[499].t] }, clientSend);
    eq(out2, null, 'the reset is answered locally (nothing forwarded)');
    const cut = toClient.slice(before2).filter((x) => x.m === 'timescale_update' && x.p[1] && x.p[1].sds_1 && (x.p[1].sds_1.s || []).length > 0);
    eq(cut.length, 1, 'the series was re-cut to the visible window');
    const cutBars = cut[0].p[1].sds_1.s;
    assert(cutBars.length >= 300, 'the re-cut keeps back history: ' + cutBars.length);
    eq(cutBars[cutBars.length - 1].v[0], rows[499].t, 'the re-cut ends at the new point');
    const reply = toClient.slice(before2).filter((x) => x.m === 'replay_ok' || x.m === 'replay_point');
    eq(reply.length, 2, 'the reply pair is answered locally');
    eq(reply[1].p[1], rows[499].t, 'the point is echoed');

    // the cursor follows, and a step is one stored bar
    const st = agg.replayStore;
    eq(st.point('rp'), rows[499].t, 'the cursor follows the reset');
    const s1 = st.step('rp');
    assert(s1 && s1.bar.t === rows[500].t, 'one step advances one stored bar');

    // prefetches are off in store mode: a step never refetches
    eq(agg.beginPrefetch('rp'), null, 'no background reload is started');
  } finally { h.cleanup(); }
});

test('intraday step is answered from the store', () => {
  const h = openDb();
  try {
    const rows = barRows(1200, { t0: 1700000100, step: 300, tf: '5' });
    const point = rows[799].t;
    h.db.bars.upsert(rows);
    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (obj) => toClient.push(obj);
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs', 'sym_1', 'FX:EURUSD'] }, clientSend);
    agg.onClientMessage({ m: 'replay_create_session', p: ['rp'] }, clientSend);
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 'turn0', 'FX:EURUSD', '5'] }, clientSend);
    agg.onClientMessage({ m: 'replay_reset', p: ['rp', 'turn1', point] }, clientSend);
    agg.onServerMessage({ m: 'series_completed', p: ['cs', 'sds_1', 'replay', 'v1'] });
    // the chart's own series load teaches the replay cursor its series identity
    agg.onClientMessage({ m: 'create_series', p: ['cs', 'sds_1', 'v2', 'sym_1', '5', 300, ''] }, clientSend);
    const before = toClient.length;
    const out = agg.onClientMessage({ m: 'replay_step', p: ['rp', 'turn3', 1] }, clientSend);
    eq(out, null, 'the step is answered locally, nothing forwarded');
    eq(agg.replayStore.point('rp'), rows[800].t, 'one step advanced exactly one stored bar');
    const win = toClient.slice(before).filter((x) => x.m === 'timescale_update' &&
      x.p[1] && x.p[1].sds_1 && (x.p[1].sds_1.s || []).length > 0);
    eq(win.length, 1, 'the replay window was re-cut after the step');
    eq(win[0].p[1].sds_1.s[win[0].p[1].sds_1.s.length - 1].v[0], rows[800].t,
      'the window now ends on the revealed bar');
    const reply = toClient.slice(before).filter((x) => x.m === 'replay_ok' || x.m === 'replay_point');
    eq(reply.length, 2, 'the reply pair is answered locally');
    eq(reply[1].p[1], rows[800].t, 'the point is echoed back at the revealed bar');
  } finally { h.cleanup(); }
});

test('a replay series re-request keeps the series identity', () => {
  const h = openDb();
  try {
    const rows = barRows(1200, { t0: 1700000100, step: 300, tf: '5' });
    const point = rows[799].t;
    h.db.bars.upsert(rows);
    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (obj) => toClient.push(obj);
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs', 'sym_1', 'FX:EURUSD'] }, clientSend);
    agg.onClientMessage({ m: 'replay_create_session', p: ['rp'] }, clientSend);
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 'turn0', 'FX:EURUSD', '5'] }, clientSend);
    agg.onClientMessage({ m: 'replay_reset', p: ['rp', 'turn1', point] }, clientSend);
    agg.onServerMessage({ m: 'series_completed', p: ['cs', 'sds_1', 'replay', 'v1'] });

    // Entering replay makes the chart model re-request its own series
    // (modify_series). Tearing that series down (remove_series + create_series)
    // rebinds the chart to a new series object, so the replay subscriber dies,
    // the model leaves replay and the toolbar's Play/Forward disappear.
    const before = toClient.length;
    const out = agg.onClientMessage({ m: 'modify_series', p: ['cs', 'sds_1', 'v2', 'sym_1', '5'] }, clientSend);
    const tear = toClient.slice(before).filter((x) => x.m === 'remove_series' || x.m === 'create_series');
    eq(tear.length, 0, 'the replay-bound series is never removed or recreated');
    eq(out, null, 'the re-request is answered locally, nothing forwarded to the feed');
    const win = toClient.slice(before).filter((x) => x.m === 'timescale_update' &&
      x.p[1] && x.p[1].sds_1 && (x.p[1].sds_1.s || []).length > 0);
    eq(win.length, 1, 'the stored replay window is served for the re-request');
    eq(win[0].p[1].sds_1.s[win[0].p[1].sds_1.s.length - 1].v[0], point,
      'the served window still ends at the replay point');
  } finally { h.cleanup(); }
});

test('a replay session with no bound series never swallows the chart load', () => {
  const h = openDb();
  try {
    h.db.bars.upsert(barRows(1200, { t0: 1700000100, step: 300, tf: '5' }));
    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (obj) => toClient.push(obj);
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs', 'sym_1', 'FX:EURUSD'] }, clientSend);
    agg.onClientMessage({ m: 'replay_create_session', p: ['rp'] }, clientSend);
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 'turn0', 'FX:EURUSD', '5'] }, clientSend);
    agg.onClientMessage({ m: 'replay_get_depth', p: ['rp', 'turn9', 'FX:EURUSD', '5'] }, clientSend);
    // No reset and no chart reply yet: the chart session is not bound to the
    // replay. A live load must reach the feed, otherwise the chart comes back
    // empty ("No data here") for as long as the replay session exists.
    const out = agg.onClientMessage({ m: 'create_series', p: ['cs', 'sds_9', 'v1', 'sym_1', '5', 300, ''] }, clientSend);
    assert(out !== null, 'the chart load is still forwarded to the feed');
    eq(out.m, 'create_series', 'the client create reaches the feed unchanged');
  } finally { h.cleanup(); }
});

test('a descriptor-shaped replay symbol finds the stored bars and steps', () => {
  const h = openDb();
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const rows = barRows(1200, { t0: nowSec - 1200 * 300, step: 300, tf: '5' });
    h.db.bars.upsert(rows);
    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (obj) => toClient.push(obj);
    // The live client always sends the descriptor blob, never a bare ticker.
    const desc = '={"adjustment":"splits","currency-id":"USD","symbol":"FX:EURUSD"}';
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs', 'sym_1', desc] }, clientSend);
    agg.onClientMessage({ m: 'create_series', p: ['cs', 'sds_1', 'v1', 'sym_1', '5', 300, ''] }, clientSend);

    const point = rows[900].t;
    agg.onClientMessage({ m: 'replay_create_session', p: ['rp'] }, clientSend);
    agg.onClientMessage({ m: 'replay_get_depth', p: ['rp', 'turn0', desc, '5'] }, clientSend);
    agg.onClientMessage({ m: 'replay_reset', p: ['rp', 'turn1', point] }, clientSend);
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 'turn2', desc, '5'] }, clientSend);
    // The chart reloads its series after the replay takes it (the real client
    // always does); that window is what a local step re-cuts.
    agg.onClientMessage({ m: 'modify_series', p: ['cs', 'sds_1', 'v2', 'sym_1', '5'] }, clientSend);

    eq(agg.replay.get('rp').symbol, 'FX:EURUSD', 'replay binds the ticker, not the descriptor');

    const before = toClient.length;
    const out = agg.onClientMessage({ m: 'replay_step', p: ['rp', 'turn3', 1] }, clientSend);
    eq(out, null, 'the step is answered locally from the store');
    eq(agg.replayStore.point('rp'), rows[901].t, 'one step advanced one stored bar');
    const win = toClient.slice(before).filter((x) => x.m === 'timescale_update' &&
      x.p[1] && x.p[1].sds_1 && (x.p[1].sds_1.s || []).length > 0);
    eq(win.length, 1, 'the window was re-cut at the new point');
    const reply = toClient.slice(before).filter((x) => x.m === 'replay_ok' || x.m === 'replay_point');
    eq(reply.length, 2, 'the reply pair is answered locally');
    eq(reply[1].p[1], rows[901].t, 'the echoed point is the revealed bar');
  } finally { h.cleanup(); }
});

test('a replay-owned series on another data session never reaches the feed', () => {
  const h = openDb();
  try {
    const rows = barRows(1200, { t0: 1700000100, step: 300, tf: '5' });
    const point = rows[799].t;
    h.db.bars.upsert(rows);
    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (obj) => toClient.push(obj);
    agg.onClientMessage({ m: 'replay_create_session', p: ['rp'] }, clientSend);
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 'turn0', 'FX:EURUSD', '5'] }, clientSend);
    agg.onClientMessage({ m: 'replay_reset', p: ['rp', 'turn1', point] }, clientSend);

    // The client opens a second series for the same replay (its descriptor
    // carries the session id). It belongs to a different data session, which
    // used to fall through to the feed's replay backend and wait for
    // `prepare history timeout`.
    const desc = '={"replay":"rp","symbol":{"symbol":"FX:EURUSD"}}';
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs2', 'sym_9', desc] }, clientSend);
    const before = toClient.length;
    const out = agg.onClientMessage({ m: 'create_series', p: ['cs2', 'sds_9', 'v1', 'sym_9', '5', 300, ''] }, clientSend);
    eq(out, null, 'the replay series load is answered locally, nothing forwarded');
    const win = toClient.slice(before).filter((x) => x.m === 'timescale_update' &&
      x.p[1] && x.p[1].sds_9 && (x.p[1].sds_9.s || []).length > 0);
    eq(win.length, 1, 'the stored window is served on the second data session');
    eq(win[0].p[1].sds_9.s[win[0].p[1].sds_9.s.length - 1].v[0], point,
      'the second series ends at the same replay point');
  } finally { h.cleanup(); }
});

test('a replay series with no stored bars gets a terminal empty window', () => {
  const h = openDb();
  try {
    h.db.bars.upsert(barRows(1200, { t0: 1700000100, step: 300, tf: '5' }));
    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (obj) => toClient.push(obj);
    agg.onClientMessage({ m: 'replay_create_session', p: ['rp'] }, clientSend);
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 'turn0', 'FX:NOSTORE', '5'] }, clientSend);
    agg.onClientMessage({ m: 'replay_reset', p: ['rp', 'turn1', 1700000000] }, clientSend);

    const desc = '={"replay":"rp","symbol":{"symbol":"FX:NOSTORE"}}';
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs2', 'sym_9', desc] }, clientSend);
    const before = toClient.length;
    const out = agg.onClientMessage({ m: 'create_series', p: ['cs2', 'sds_9', 'v1', 'sym_9', '5', 300, ''] }, clientSend);
    eq(out, null, 'the load is closed locally, not forwarded to the feed');
    const loading = toClient.slice(before).filter((x) => x.m === 'series_loading');
    const empty = toClient.slice(before).filter((x) => x.m === 'timescale_update' &&
      x.p[1] && x.p[1].sds_9 && Array.isArray(x.p[1].sds_9.s) && x.p[1].sds_9.s.length === 0);
    const done = toClient.slice(before).filter((x) => x.m === 'series_completed');
    eq(loading.length, 1, 'the load is announced');
    eq(empty.length, 1, 'an empty window is delivered');
    eq(done.length, 1, 'the load is completed even with no bars');
    eq(done[0].p[2], 'replay', 'the empty window completes as replay');
  } finally { h.cleanup(); }
});

test('replay_stop hands the chart back to the live feed', () => {
  const h = openDb();
  try {
    const rows = barRows(1200, { t0: 1700000100, step: 300, tf: '5' });
    const point = rows[799].t;
    h.db.bars.upsert(rows);
    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (obj) => toClient.push(obj);
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs', 'sym_1', 'FX:EURUSD'] }, clientSend);
    agg.onClientMessage({ m: 'replay_create_session', p: ['rp'] }, clientSend);
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 'turn0', 'FX:EURUSD', '5'] }, clientSend);
    agg.onClientMessage({ m: 'replay_reset', p: ['rp', 'turn1', point] }, clientSend);
    agg.onServerMessage({ m: 'series_completed', p: ['cs', 'sds_1', 'replay', 'v1'] });
    agg.onClientMessage({ m: 'create_series', p: ['cs', 'sds_1', 'v2', 'sym_1', '5', 300, ''] }, clientSend);
    assert(agg.storeSwallow.has('cs|sds_1'), 'the served replay window set its swallow entry');

    const before = toClient.length;
    const out = agg.onClientMessage({ m: 'replay_stop', p: ['rp', 'turn9'] }, clientSend);
    eq(out, null, 'the stop is answered locally, nothing forwarded');
    eq(agg.activeReplay, null, 'the active replay is cleared');
    eq(agg.replay.has('rp'), false, 'the replay session is forgotten');
    eq(agg.replayStore.stats('rp'), null, 'the store cursor is dropped');
    eq(agg.storeSwallow.has('cs|sds_1'), false, 'the swallow entry cannot eat the live reload');
    const ok = toClient.slice(before).filter((x) => x.m === 'replay_ok');
    eq(ok.length, 1, 'the client gets the stop acknowledgement');

    // The chart now reloads for the live edge: the load must reach the feed.
    const reload = agg.onClientMessage({ m: 'modify_series', p: ['cs', 'sds_1', 'v3', 'sym_1', '5'] }, clientSend);
    assert(reload !== null, 'the live reload is forwarded to the feed');
    eq(reload.m, 'modify_series', 'the client modify reaches the feed unchanged');
  } finally { h.cleanup(); }
});

test('replay_delete_session returns the chart to the live edge', () => {
  const h = openDb();
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const rows = barRows(1200, { t0: nowSec - 1200 * 300, step: 300, tf: '5' });
    const point = rows[799].t;
    h.db.bars.upsert(rows);
    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (obj) => toClient.push(obj);
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs', 'sym_1', 'FX:EURUSD'] }, clientSend);
    agg.onClientMessage({ m: 'create_series', p: ['cs', 'sds_1', 'v1', 'sym_1', '5', 300, ''] }, clientSend);
    agg.onClientMessage({ m: 'replay_create_session', p: ['rp'] }, clientSend);
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 'turn0', 'FX:EURUSD', '5'] }, clientSend);
    agg.onClientMessage({ m: 'replay_reset', p: ['rp', 'turn1', point] }, clientSend);
    agg.onClientMessage({ m: 'modify_series', p: ['cs', 'sds_1', 'v2', 'sym_1', '5'] }, clientSend);
    assert(agg.storeSwallow.has('cs|sds_1'), 'the served replay window set its swallow entry');
    const before = toClient.length;
    agg.onClientMessage({ m: 'replay_delete_session', p: ['rp'] }, clientSend);
    eq(agg.activeReplay, null, 'the active replay is cleared');
    // The real feed answers a delete with nothing and resumes live `du`; the
    // chart must not keep the replay window until the user changes symbol.
    const sent = toClient.slice(before);
    const done = sent.filter((x) => x.m === 'series_completed');
    assert(done.length > 0, 'the series is completed after the replay ends');
    eq(done[done.length - 1].p[2], 'streaming', 'completion is live, not replay');
    const win = sent.filter((x) => x.m === 'timescale_update' && x.p[1] && x.p[1].sds_1 &&
      x.p[1].sds_1.s && x.p[1].sds_1.s.length);
    assert(win.length > 0, 'the live window is painted');
    const bars = win[win.length - 1].p[1].sds_1.s;
    const lastT = bars[bars.length - 1].v[0];
    assert(nowSec - lastT <= 900, 'the window reaches the live edge: gap=' + (nowSec - lastT));
    assert(bars.length >= 300, 'the live window keeps the chart history: ' + bars.length);
    // The feed's own post-replay reply arrives empty; the swallow must hold it
    // back or it clears the window that was just painted.
    assert(agg.storeSwallow.has('cs|sds_1'), 'the feed duplicate reply is swallowed');
  } finally { h.cleanup(); }
});

test('an investing symbol replays from the store', () => {
  const h = openDb();
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const sym = 'INV1122657:XLM/USD';
    const rows = barRows(1500, { symbol: sym, t0: nowSec - 1500 * 300, step: 300, tf: '5' });
    h.db.bars.upsert(rows);
    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (obj) => toClient.push(obj);
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs', 'sym_1', sym] }, clientSend);
    agg.onClientMessage({ m: 'create_series', p: ['cs', 'sds_1', 'v1', 'sym_1', '5', 300, ''] }, clientSend);
    const point = rows[rows.length - 5].t;
    agg.onClientMessage({ m: 'replay_create_session', p: ['rp'] }, clientSend);
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 'turn0', sym, '5'] }, clientSend);
    agg.onClientMessage({ m: 'replay_reset', p: ['rp', 'turn1', point] }, clientSend);
    agg.onClientMessage({ m: 'modify_series', p: ['cs', 'sds_1', 'v2', 'sym_1', '5'] }, clientSend);
    const win = toClient.filter((x) => x.m === 'timescale_update' && x.p[1] && x.p[1].sds_1 &&
      x.p[1].sds_1.s && x.p[1].sds_1.s.length);
    assert(win.length > 0, 'the investing symbol is served from the store');
    const bars = win[win.length - 1].p[1].sds_1.s;
    // Back history must be deeper than the chart's own 300-bar request.
    assert(bars.length > 300, 'the replay window is deeper than the load count: ' + bars.length);
    assert(bars[bars.length - 1].v[0] <= point, 'the window ends at the replay point');
  } finally { h.cleanup(); }
});

test('replay_add_series acks and the following reload paints the window', () => {
  const h = openDb();
  try {
    const rows = barRows(900, { symbol: 'FX:EURUSD', t0: 1700000100, step: 300, tf: '5' });
    h.db.bars.upsert(rows);
    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (obj) => toClient.push(obj);
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs', 'sym_1', 'FX:EURUSD'] }, clientSend);
    agg.onClientMessage({ m: 'create_series', p: ['cs', 'sds_1', 'v1', 'sym_1', '5', 300, ''] }, clientSend);
    const point = rows[899].t;
    agg.onClientMessage({ m: 'replay_create_session', p: ['rp'] }, clientSend);
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 'turn0', 'FX:EURUSD', '5'] }, clientSend);
    agg.onClientMessage({ m: 'replay_reset', p: ['rp', 'turn1', point] }, clientSend);
    agg.onClientMessage({ m: 'modify_series', p: ['cs', 'sds_1', 'v2', 'sym_1', '5'] }, clientSend);

    // Switch to 15m, then return to 5m: each add is followed by a reload.
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 'turn2', 'FX:EURUSD', '15'] }, clientSend);
    agg.onClientMessage({ m: 'modify_series', p: ['cs', 'sds_1', 'v3', 'sym_1', '15'] }, clientSend);

    // Reference protocol (chart-api-mock `_addSeries`): the add is answered
    // with replay_ok + replay_resolutions, and no window of its own.
    const beforeAdd = toClient.length;
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 'turn3', 'FX:EURUSD', '5'] }, clientSend);
    const addSent = toClient.slice(beforeAdd);
    assert(addSent.some((x) => x.m === 'replay_ok' && x.p[1] === 'turn3'),
      'the add turn is acknowledged');
    assert(addSent.some((x) => x.m === 'replay_resolutions' && x.p[1] === '5'),
      'the step resolution is reported');
    assert(!addSent.some((x) => x.m === 'timescale_update' &&
      x.p[1] && x.p[1].sds_1 && x.p[1].sds_1.s && x.p[1].sds_1.s.length),
      'no window is sent before the chart reloads the series');

    // The reload paints the returned timeframe.
    const beforeLoad = toClient.length;
    agg.onClientMessage({ m: 'modify_series', p: ['cs', 'sds_1', 'v4', 'sym_1', '5'] }, clientSend);
    const sent = toClient.slice(beforeLoad);
    const win = sent.filter((x) => x.m === 'timescale_update' && x.p[1] && x.p[1].sds_1 &&
      x.p[1].sds_1.s && x.p[1].sds_1.s.length);
    assert(win.length > 0, 'the reload is answered from the store');
    const bars = win[win.length - 1].p[1].sds_1;
    eq(bars.t, 'v4', 'the window carries the series version the chart asked for');
    assert(sent.some((x) => x.m === 'series_completed'), 'the series load is completed');
  } finally { h.cleanup(); }
});

test('a series load fixes a stale replay timeframe', () => {
  const h = openDb();
  try {
    const rows = barRows(900, { symbol: 'FX:EURUSD', t0: 1700000100, step: 300, tf: '5' });
    h.db.bars.upsert(rows);
    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (o) => toClient.push(o);
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs', 'sym_1', 'FX:EURUSD'] }, clientSend);
    agg.onClientMessage({ m: 'create_series', p: ['cs', 'sds_1', 'v1', 'sym_1', '5', 300, ''] }, clientSend);
    const point = rows[899].t;
    agg.onClientMessage({ m: 'replay_create_session', p: ['rp'] }, clientSend);
    // Enter replay on 5m and paint the chart series once (this is what binds
    // the replay to the client's series).
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 't0', 'FX:EURUSD', '5'] }, clientSend);
    agg.onClientMessage({ m: 'replay_reset', p: ['rp', 't1', point] }, clientSend);
    agg.onClientMessage({ m: 'modify_series', p: ['cs', 'sds_1', 'v2', 'sym_1', '5'] }, clientSend);
    // Switch to 60m: cursor moves to 60m.
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp', 't2', 'FX:EURUSD', '60'] }, clientSend);
    agg.onClientMessage({ m: 'modify_series', p: ['cs', 'sds_1', 'v3', 'sym_1', '60'] }, clientSend);
    eq(agg.replayStore.stats('rp').tf, '60', 'the cursor is on 60m');

    // ...then the chart loads 5m with no matching replay_add_series.
    const before = toClient.length;
    agg.onClientMessage({ m: 'modify_series', p: ['cs', 'sds_1', 'v4', 'sym_1', '5'] }, clientSend);
    const sent = toClient.slice(before);
    const win = sent.filter((x) => x.m === 'timescale_update' && x.p[1] && x.p[1].sds_1 &&
      x.p[1].sds_1.s && x.p[1].sds_1.s.length);
    assert(win.length > 0, 'the load is answered from the store');
    const bars = win[win.length - 1].p[1].sds_1.s;
    eq(bars.length > 1 ? bars[1].v[0] - bars[0].v[0] : 0, 300,
      'the window is 5m, not the stale 60m timeframe');
    eq(agg.replayStore.stats('rp').tf, '5', 'the cursor follows the requested resolution');
  } finally { h.cleanup(); }
});

test('a stale replay never clips the live chart', () => {
  const h = openDb();
  try {
    const rows = barRows(1200, { t0: 1700000100, step: 300, tf: '5' });
    const point = rows[799].t;
    h.db.bars.upsert(rows);
    const agg = new TvAggregator({ store: h.db.bars });
    const toClient = [];
    const clientSend = (obj) => toClient.push(obj);
    agg.onClientMessage({ m: 'resolve_symbol', p: ['cs', 'sym_1', 'FX:EURUSD'] }, clientSend);
    agg.onClientMessage({ m: 'create_series', p: ['cs', 'sds_1', 'v1', 'sym_1', '5', 300, ''] }, clientSend);
    agg.onClientMessage({ m: 'replay_create_session', p: ['rp1'] }, clientSend);
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp1', 'turn0', 'FX:EURUSD', '5'] }, clientSend);
    agg.onClientMessage({ m: 'replay_reset', p: ['rp1', 'turn1', point] }, clientSend);
    eq(agg.activeReplay, 'rp1', 'the first replay is active');

    // The client opens a new replay without stopping the first one.
    agg.onClientMessage({ m: 'replay_create_session', p: ['rp2'] }, clientSend);
    agg.onClientMessage({ m: 'replay_add_series', p: ['rp2', 'turn2', 'FX:EURUSD', '5'] }, clientSend);
    eq(agg.replay.has('rp1'), false, 'the superseded session is forgotten');

    // A live bar far past both points arrives: it must reach the chart whole.
    const future = point + 86400;
    const out = agg.onServerMessage({ m: 'timescale_update', p: ['cs', { sds_1: { s: [{ i: 500, v: [future, 1, 2, 0.5, 1.5, 10] }] } }, { index: 500, zoffset: 0, changes: [future], marks: [], index_diff: [] }] });
    eq(out.length, 1, 'the live update is not dropped');
    eq(out[0].p[2].changes.length, 1, 'the live bar is not clipped by a stale replay point');

    // Exiting replay must leave no clipper behind either.
    agg.onClientMessage({ m: 'replay_stop', p: ['rp2', 'turn3'] }, clientSend);
    eq(agg.activeReplay, null, 'the exit clears the active replay');
    const after = agg.onServerMessage({ m: 'timescale_update', p: ['cs', { sds_1: { s: [{ i: 501, v: [future + 300, 1, 2, 0.5, 1.5, 10] }] } }, { index: 501, zoffset: 0, changes: [future + 300], marks: [], index_diff: [] }] });
    eq(after.length, 1, 'the post-exit live update reaches the chart');
    eq(after[0].p[2].changes.length, 1, 'nothing clips the post-exit update');
  } finally { h.cleanup(); }
});

// ------------------------------------------------------------------ Task 6
test('secondary symbol resolves', async () => {
  const h = openDb();
  try {
    workerCacheDb = h.db;
    // the secondary symbol's base-'1' rows in the store: any requested tf
    // folds from them
    h.db.bars.upsert(barRows(400, { symbol: 'OANDA:XAUUSD', tf: '1', t0: 1700000100, step: 60 }));
    loadWorker();
    const bars = barRows(300, { step: 300 });
    // first run: the security fetch is kicked, values stay na this round
    self.onmessage({ data: { id: 1, slug: 'test-secondary', symbol: 'FX:EURUSD', inputs: {}, resolution: '5', bars } });
    const r1 = await waitForWorker((m) => m.id === 1, 30000);
    assert(r1.ok, 'first run ok: ' + (r1.error || ''));
    // let the fetch land in the worker's cache
    await new Promise((r) => setTimeout(r, 100));
    // second run (fresh bars, so the study cache cannot answer): computes
    // with the secondary series
    self.onmessage({ data: { id: 2, slug: 'test-secondary', symbol: 'FX:EURUSD', inputs: {}, resolution: '5', bars: bars.concat([{ t: bars[299].t + 300, o: 100, h: 101, l: 99, c: 100.5, v: 10 }]) } });
    const r2 = await waitForWorker((m) => m.id === 2, 30000);
    assert(r2.ok, 'second run ok: ' + (r2.error || ''));
    eq(r2.rows.length, 301, 'rows cover the bars');
    const col = r2.rows.map((r) => r[1]).filter((v) => typeof v === 'number' && isFinite(v));
    assert(col.length > 10, 'the security column has finite values: ' + col.length);
    // the values come from the secondary symbol's own candles (60m folded
    // from base): the plotted series tracks XAUUSD closes, not the chart's
    const firstVal = col[0];
    assert(firstVal !== bars[0].c, 'the value is not the chart symbol\'s close');
  } finally {
    workerCacheDb = null;
    h.cleanup();
  }
});

test('open-interest runs', async () => {
  const h = openDb();
  try {
    workerCacheDb = h.db;
    // the OI series the script derives: ticker.standard(syminfo.tickerid)
    // + '_OI', with the chart on FX:EURUSD
    h.db.bars.upsert(barRows(400, { symbol: 'FX:EURUSD_OI', tf: '1', t0: 1700000100, step: 60 }));
    loadWorker();
    const bars = barRows(300, { step: 300 });
    // first run: the OI fetch has not landed yet, both securities are na —
    // the script's own check fires. That error is the proof the data path is
    // real: it triggers exactly when the OI series is missing.
    self.onmessage({ data: { id: 1, slug: 'open-interest', symbol: 'FX:EURUSD', inputs: {}, resolution: '5', bars } });
    const r1 = await waitForWorker((m) => m.id === 1, 30000);
    assert(r1.ok === false && /No Open Interest data/.test(String(r1.error || '')),
      'run 1 reports the missing OI data: ' + (r1.error || ''));
    // let both OI fetches (chart tf + 1D) land
    await new Promise((r) => setTimeout(r, 150));
    self.onmessage({ data: { id: 2, slug: 'open-interest', symbol: 'FX:EURUSD', inputs: {}, resolution: '5', bars: bars.concat([{ t: bars[299].t + 300, o: 100, h: 101, l: 99, c: 100.5, v: 10 }]) } });
    const r2 = await waitForWorker((m) => m.id === 2, 30000);
    assert(r2.ok, 'the open-interest script runs with no engine error: ' + (r2.error || ''));
    // the script errors whenever both OI securities are na, so a clean run
    // over fresh bars means its data resolved through the feed
    assert(r2.rows && r2.rows.length === 301, 'the series is returned');
    assert(r2.plots && r2.plots.length > 0, 'plot meta present');
    // note: the script's stepline plots na while the intraday OI is present
    // (its own design) and its plotcandle values ride the facade's candle
    // channel, which the facade has never mapped to a title channel — the
    // pre-existing plotcandle behavior, unchanged by this task.
    // the resolved run is cacheable
    const saved = h.db.studyCache.get(scriptKeyOf('open-interest', sourceFileOf('open-interest')), 'FX:EURUSD', '5', hashOfInputs({}));
    assert(saved && saved.plots, 'a resolved run is cached');
  } finally {
    workerCacheDb = null;
    h.cleanup();
  }
});

// ----------------------------------------------------------------- runner
(async () => {
  const pattern = process.argv[2] || '';
  let pass = 0;
  let fail = 0;
  for (const t of tests) {
    if (pattern && !t.name.includes(pattern)) continue;
    try {
      await t.fn();
      pass++;
      console.log('ok   ' + t.name);
    } catch (e) {
      fail++;
      console.log('FAIL ' + t.name + '  ' + (e && e.message));
    }
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.log('fatal', (e && e.stack) || e);
  process.exit(1);
});
