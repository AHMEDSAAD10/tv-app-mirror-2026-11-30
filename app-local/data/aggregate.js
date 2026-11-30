// app-local/data/aggregate.js — build any chart timeframe from stored rows.
//
// Rules (PINE-DATA-ENGINE-HANDOFF §7):
//   * '1' returns base rows unchanged.
//   * Intraday n-minute buckets are Math.floor(t / (60*n)) * 60*n in UTC,
//     aligned exactly like tv-agg's wire folding, so a chart already showing
//     a series does not shift.
//   * '1D' buckets by UTC session day; '1W' by ISO week starting Monday
//     00:00 UTC; '1M' by calendar month (UTC).
//   * OHLCV per bucket: first open, max high, min low, last close, volume
//     summed over the base bars.
//
// aggregateFromStore prefers the store's own rows for the exact tf (a chart
// on that resolution already wrote them through ingest — they are the
// feed's own values), then folds the finest stored base whose bucket evenly
// divides the requested one. A symbol collected at 5m only (no 1m rows) can
// still build 15m/60m/1D from its 5m series; without this the chart showed
// "No data here" on every coarser timeframe. Unsupported timeframes (months,
// and multi-day/week buckets from bases that do not divide them) return []
// so the caller falls back to the socket path.
'use strict';

const DAY = 86400;

function parseTf(tf) {
  if (typeof tf === 'number') tf = String(tf);
  if (typeof tf !== 'string') return null;
  const s = tf.trim();
  if (!s) return null;
  let m = /^(\d+)S$/i.exec(s);
  if (m) return { kind: 'seconds', value: +m[1] };
  m = /^(\d+)D$/i.exec(s);
  if (m) return { kind: 'days', value: +m[1] };
  m = /^(\d+)W$/i.exec(s);
  if (m) return { kind: 'weeks', value: +m[1] };
  m = /^(\d+)M$/i.exec(s);
  if (m) return { kind: 'months', value: +m[1] };
  m = /^(\d+)$/.exec(s);
  if (m) return { kind: 'minutes', value: +m[1] };
  return null;
}

// Bucket start (Unix seconds) of a bar time under a chart resolution string.
function bucketOf(t, tf) {
  if (t == null || !Number.isFinite(Number(t))) return null;
  const sec = Math.round(Number(t));
  const r = parseTf(tf);
  if (!r || !(r.value > 0)) return null;
  if (r.kind === 'minutes' || r.kind === 'seconds') {
    const w = r.kind === 'minutes' ? r.value * 60 : r.value;
    return Math.floor(sec / w) * w;
  }
  if (r.kind === 'days') {
    if (r.value !== 1) return null; // nD groups align to sessions, not epochs
    return Math.floor(sec / DAY) * DAY;
  }
  if (r.kind === 'weeks') {
    if (r.value !== 1) return null;
    const dt = new Date(sec * 1000);
    const dayStart = Math.floor(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()) / 1000);
    const dowMon0 = (new Date(dayStart * 1000).getUTCDay() + 6) % 7; // 0 = Monday
    return dayStart - dowMon0 * DAY;
  }
  if (r.kind === 'months') {
    if (r.value !== 1) return null;
    const dt = new Date(sec * 1000);
    return Math.floor(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1) / 1000);
  }
  return null;
}

// Fold ascending base rows into buckets. Rows are the store's {t,o,h,l,c,v}
// shape; the output is the same shape with t = bucket start.
function foldRows(base, tf) {
  const out = [];
  let cur = null;
  let curT = null;
  for (let i = 0; i < base.length; i++) {
    const b = base[i];
    const bt = bucketOf(b.t, tf);
    if (bt === null) return [];
    if (cur && bt === curT) {
      if (b.h > cur.h) cur.h = b.h;
      if (b.l < cur.l) cur.l = b.l;
      cur.c = b.c;
      cur.v += b.v;
    } else {
      cur = { t: bt, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v };
      curT = bt;
      out.push(cur);
    }
  }
  return out;
}

// Store timeframes that can serve as a fold base, finest first. A base is
// only used when its bucket length evenly divides the target's.
const BASE_TFS = ['1', '5', '15', '30', '60', '120', '240', '1D'];

// Bucket length in seconds for a fold base/target, or null when the tf has no
// fixed length (months) or is not a supported bucket.
function baseSeconds(tf) {
  const r = parseTf(tf);
  if (!r || !(r.value > 0)) return null;
  if (r.kind === 'seconds') return r.value;
  if (r.kind === 'minutes') return r.value * 60;
  if (r.kind === 'days') return r.value === 1 ? DAY : null;
  if (r.kind === 'weeks') return r.value === 1 ? DAY * 7 : null;
  return null; // months align to sessions, not fixed buckets
}

function aggregateFromStore(store, symbol, tf, fromT, toT) {
  if (!store) return [];
  // Exact-tf rows when the store already holds this resolution: a chart on it
  // wrote them through ingest and they are the feed's own values. But a single
  // stray native bar (e.g. one that arrived while the chart was empty) must not
  // shadow a complete folded series, so the denser of the two wins.
  const native = store.range(symbol, tf, fromT, toT);
  const target = baseSeconds(tf);
  if (target == null) return native; // months/unsupported: native or nothing
  let folded = [];
  // Fold the finest stored base that evenly divides the target bucket.
  // Preference order is finest -> coarsest; the first base present wins, so 1m
  // is used when collected and 5m fills in when it is not.
  for (const raw of BASE_TFS) {
    if (raw === tf) continue;
    const baseSec = baseSeconds(raw);
    if (baseSec == null || baseSec >= target) continue;
    if (target % baseSec !== 0) continue;
    const base = store.range(symbol, raw, fromT, toT);
    if (!base.length) continue;
    folded = foldRows(base, tf);
    if (folded.length) break;
  }
  return native.length >= folded.length ? native : folded;
}

module.exports = { aggregateFromStore, foldRows, bucketOf, parseTf };
