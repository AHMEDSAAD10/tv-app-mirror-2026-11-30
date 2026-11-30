// app-local/data/bars-store.js — the bar store.
//
// The store is the app's source of truth for bars: every feed writes through
// it, charts read history from it, replay queries it. The socket is only the
// live tail writer. Rows carry the wire bar shape plus the feed that wrote
// them: {symbol, tf, t, o, h, l, c, v, src}.
//
// Conventions (PINE-DATA-ENGINE-HANDOFF §5):
//   * `t` and the *_t columns of bar_meta are Unix SECONDS (bar open time);
//     every other platform timestamp stays Unix milliseconds.
//   * `tf` is the chart resolution string, '1' being the base (seconds).
//   * symbols are stored verbatim as the chart names them, so 'FX:EURUSD'
//     and 'EURUSD' never collide.
//   * upserting the same row twice adds no row (idempotent count); re-sending
//     a bar time with new values updates in place, so ticks on the forming
//     bar land in the store too.
//
// Rows returned by range()/last()/first() are the app bar shape
// {t, o, h, l, c, v} — exactly what the host feeds the worker (`streamBarsOf`)
// and the wire converter, so no call site re-maps. upsert() input rows
// additionally carry symbol, tf and src. range() rows are shared and frozen:
// a window is materialised once per (symbol, tf) and then served as slices
// (~µs) instead of re-read (~1 ms/1 000 rows). Callers treat bar rows as
// read-only — copy before mutating. last()/first() return a fresh single row
// each call.
'use strict';

const now = () => Date.now();

// ------------------------------------------------------------------- gaps
// gap_json holds [[from,to],...] in Unix seconds. Intervals are kept sorted
// and merged when they overlap or touch; filling a hole subtracts the covered
// span, splitting whatever remains on either side.

function parseGaps(text) {
  if (!text) return [];
  try {
    const v = JSON.parse(text);
    if (!Array.isArray(v)) return [];
    return v.filter((g) => Array.isArray(g) && g.length === 2
      && Number.isFinite(g[0]) && Number.isFinite(g[1]));
  } catch {
    return [];
  }
}

function normalizeGaps(list) {
  const sorted = list.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const g of sorted) {
    const last = out[out.length - 1];
    if (last && g[0] <= last[1] + 1) {
      if (g[1] > last[1]) last[1] = g[1];
    } else {
      out.push([g[0], g[1]]);
    }
  }
  return out;
}

function subtractGaps(list, fromT, toT) {
  const out = [];
  for (const [a, b] of list) {
    if (b < fromT || a > toT) { out.push([a, b]); continue; }
    const lo = Math.max(a, fromT);
    const hi = Math.min(b, toT);
    if (a < lo) out.push([a, lo - 1]);
    if (hi < b) out.push([hi + 1, b]);
  }
  return out;
}

function createBarsStore(db) {
  const raw = db.raw;

  // Same statement-cache pattern as db/index.js, but prepared lazily: opening
  // a readonly database that predates the data-engine tables must not fail
  // here — only an actual bars query would.
  const cache = new Map();
  function p(sql) {
    let s = cache.get(sql);
    if (!s) { s = raw.prepare(sql); cache.set(sql, s); }
    return s;
  }

  const UPSERT = `INSERT INTO bars(symbol, tf, t, o, h, l, c, v, src) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(symbol, tf, t) DO UPDATE SET
      o = excluded.o, h = excluded.h, l = excluded.l, c = excluded.c,
      v = excluded.v, src = excluded.src`;
  // Reads select the six bar fields only: symbol/tf are fixed per query and
  // src lives in the write path, so materialising them 5 000 times per range
  // query would be pure string-churn cost (§9: a 5 000-row range < 5 ms).
  const RANGE = `SELECT t, o, h, l, c, v FROM bars
    WHERE symbol = ? AND tf = ? AND t >= ? AND t <= ? ORDER BY t ASC`;
  const LAST = `SELECT t, o, h, l, c, v FROM bars
    WHERE symbol = ? AND tf = ? ORDER BY t DESC LIMIT 1`;
  const FIRST = `SELECT t, o, h, l, c, v FROM bars
    WHERE symbol = ? AND tf = ? ORDER BY t ASC LIMIT 1`;
  const COUNT = `SELECT COUNT(*) AS n FROM bars WHERE symbol = ? AND tf = ?`;
  const SYMBOLS = `SELECT symbol, tf, MIN(t) AS first_t, MAX(t) AS last_t, COUNT(*) AS count
    FROM bars GROUP BY symbol, tf ORDER BY symbol, tf`;
  const META_GET = `SELECT * FROM bar_meta WHERE symbol = ? AND tf = ?`;
  const META_PUT = `INSERT INTO bar_meta(symbol, tf, first_t, last_t, gap_json, updated_at)
    VALUES (?,?,?,?,?,?)
    ON CONFLICT(symbol, tf) DO UPDATE SET
      first_t = excluded.first_t, last_t = excluded.last_t,
      gap_json = excluded.gap_json, updated_at = excluded.updated_at`;

  // ------------------------------------------------------------ range cache
  // One materialised window per (symbol, tf), FIFO-capped. An upsert only
  // drops a window an upserted bar actually lands in, so a live tick on the
  // forming bar keeps every window that ends before it (replay, aggregation).
  const MAX_CACHED_WINDOWS = 8;
  const windowCache = new Map(); // key -> {symbol, tf, fromT, toT, rows(frozen)}
  const keyOf = (symbol, tf) => symbol + '\u0000' + tf;

  function dropWindow(symbol, tf, minT, maxT) {
    const key = keyOf(symbol, tf);
    const e = windowCache.get(key);
    if (e && minT <= e.toT && maxT >= e.fromT) windowCache.delete(key);
  }

  // rows are ascending by t with unique t (primary key), so bounds are two
  // binary searches over a frozen array.
  function sliceWindow(e, lo, hi) {
    const rows = e.rows;
    let a = 0, b = rows.length;
    while (a < b) { const m = (a + b) >> 1; if (rows[m].t < lo) a = m + 1; else b = m; }
    let c = a, d = rows.length;
    while (c < d) { const m = (c + d) >> 1; if (rows[m].t <= hi) c = m + 1; else d = m; }
    return rows.slice(a, c);
  }

  // -------------------------------------------------------------- bar_meta
  function readMeta(symbol, tf) {
    return p(META_GET).get(symbol, tf) || null;
  }
  function writeMeta(symbol, tf, firstT, lastT, gaps) {
    p(META_PUT).run(symbol, tf, firstT, lastT, JSON.stringify(gaps), now());
  }

  // Group incoming rows by (symbol, tf) with their time span: one pass feeds
  // both the meta refresh and the cache invalidation.
  function groupRows(list) {
    const byKey = new Map();
    for (const r of list) {
      const key = String(r.symbol) + '\u0000' + String(r.tf);
      let e = byKey.get(key);
      if (!e) {
        e = { symbol: String(r.symbol), tf: String(r.tf), minT: Infinity, maxT: -Infinity };
        byKey.set(key, e);
      }
      const t = Math.round(Number(r.t));
      if (t < e.minT) e.minT = t;
      if (t > e.maxT) e.maxT = t;
    }
    return [...byKey.values()];
  }

  // Keep bar_meta's coverage extremes widening as bars land. upsert never
  // deletes, so min/max can only grow; gaps pass through untouched.
  function refreshMeta(groups) {
    for (const e of groups) {
      const meta = readMeta(e.symbol, e.tf);
      const firstT = meta && meta.first_t != null ? Math.min(Number(meta.first_t), e.minT) : e.minT;
      const lastT = meta && meta.last_t != null ? Math.max(Number(meta.last_t), e.maxT) : e.maxT;
      writeMeta(e.symbol, e.tf, firstT, lastT, meta ? parseGaps(meta.gap_json) : []);
    }
  }

  // ------------------------------------------------------------------- api
  function upsert(rows) {
    const list = Array.isArray(rows) ? rows : (rows ? [rows] : []);
    if (!list.length) return 0;
    const written = db.tx(() => {
      for (const row of list) {
        const t = Number(row && row.t);
        if (!Number.isFinite(t)) {
          throw new Error('bars.upsert: bar needs a finite t (Unix seconds): ' + JSON.stringify(row));
        }
        p(UPSERT).run(
          String(row.symbol), String(row.tf), Math.round(t),
          Number(row.o), Number(row.h), Number(row.l), Number(row.c),
          row.v == null ? 0 : Number(row.v),
          row.src == null ? 'unknown' : String(row.src)
        );
      }
      return list.length;
    });
    const groups = groupRows(list);
    refreshMeta(groups);
    for (const e of groups) dropWindow(e.symbol, e.tf, e.minT, e.maxT);
    return written;
  }

  function range(symbol, tf, fromT, toT) {
    const sym = String(symbol);
    const name = String(tf);
    const from = Number(fromT);
    const to = Number(toT);
    if (!Number.isFinite(from) || !Number.isFinite(to)) {
      throw new Error('bars.range: fromT/toT must be finite Unix seconds');
    }
    const lo = Math.round(from);
    const hi = Math.round(to);
    const entry = windowCache.get(keyOf(sym, name));
    if (entry && entry.fromT <= lo && hi <= entry.toT) {
      return sliceWindow(entry, lo, hi);
    }
    const rows = p(RANGE).all(sym, name, lo, hi);
    for (const r of rows) Object.freeze(r);
    Object.freeze(rows);
    const key = keyOf(sym, name);
    windowCache.delete(key); // reset FIFO position on re-materialise
    windowCache.set(key, { symbol: sym, tf: name, fromT: lo, toT: hi, rows });
    if (windowCache.size > MAX_CACHED_WINDOWS) {
      windowCache.delete(windowCache.keys().next().value);
    }
    return rows;
  }

  function last(symbol, tf) { return p(LAST).get(String(symbol), String(tf)) || null; }
  function first(symbol, tf) { return p(FIRST).get(String(symbol), String(tf)) || null; }

  function count(symbol, tf) {
    const row = p(COUNT).get(String(symbol), String(tf));
    return row ? Number(row.n) : 0;
  }

  function gaps(symbol, tf) {
    const meta = readMeta(String(symbol), String(tf));
    return meta ? parseGaps(meta.gap_json) : [];
  }

  function noteGap(symbol, tf, fromT, toT) {
    const from = Number(fromT);
    const to = Number(toT);
    if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) {
      throw new Error('bars.noteGap: need fromT <= toT (Unix seconds)');
    }
    const meta = readMeta(String(symbol), String(tf));
    const merged = normalizeGaps(parseGaps(meta && meta.gap_json).concat([[Math.round(from), Math.round(to)]]));
    writeMeta(String(symbol), String(tf), meta ? meta.first_t : null, meta ? meta.last_t : null, merged);
    return merged;
  }

  function clearGap(symbol, tf, fromT, toT) {
    const from = Number(fromT);
    const to = Number(toT);
    if (!Number.isFinite(from) || !Number.isFinite(to)) {
      throw new Error('bars.clearGap: fromT/toT must be finite Unix seconds');
    }
    const meta = readMeta(String(symbol), String(tf));
    if (!meta) return [];
    const left = subtractGaps(parseGaps(meta.gap_json), Math.round(from), Math.round(to));
    writeMeta(String(symbol), String(tf), meta.first_t, meta.last_t, left);
    return left;
  }

  function symbols() {
    return p(SYMBOLS).all().map((r) => ({
      symbol: r.symbol,
      tf: r.tf,
      first_t: r.first_t == null ? null : Number(r.first_t),
      last_t: r.last_t == null ? null : Number(r.last_t),
      count: Number(r.count),
    }));
  }

  return { upsert, range, last, first, count, gaps, noteGap, clearGap, symbols };
}

module.exports = { createBarsStore };
