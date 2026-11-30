// TradingView chart-protocol aggregator for custom intervals.
//
// The mirrored app talks to data.tradingview.com over a tiny JSON protocol:
//   ~m~<byteLen>~m~{"m":"<method>","p":[...]}
//
// Bars arrive as {"i":<index>,"v":[time,open,high,low,close,volume]} under a
// series (`s`) or study (`st`) key. The time scale is delivered separately in
// `timescale_update` as {index, zoffset, changes:[...times]}, where `changes`
// is a contiguous run of bar times starting at bar index `index` and
// `zoffset` is the negated first index.
//
// The live free feed refuses non-standard resolutions ("4", "7", "5S", ...)
// with `series_error: custom_resolution`. This module rewrites those requests
// to a base resolution the feed does serve (1 minute / 1 second) and folds the
// incoming base bars into the requested interval before the client sees them.
//
// Bars and studies are grouped positionally by base index:
//     group = Math.floor(baseIndex / multiplier)
// so the aggregated series and its server-side studies stay aligned. The
// time-scale update is compressed the same way.
'use strict';

const fs = require('fs');
const path = require('path');
const { aggregateFromStore } = require('./app-local/data/aggregate.js');
const { createReplayStore } = require('./app-local/data/replay-store.js');

// Resolutions the free feed already serves as-is.
const STANDARD_MINUTES = new Set([1, 3, 5, 15, 30, 45, 60, 120, 180, 240, 1440]);
const STANDARD_SECONDS = new Set([1, 5, 15, 30]);

// Special (non-time-series) plot indices used by studies.
const SPECIAL_INDEX = 1e6;

function parseResolution(res) {
  if (typeof res === 'number') res = String(res);
  if (typeof res !== 'string') return null;
  const s = res.trim();
  if (!s) return null;
  let m = /^(\d+)[Ss]$/.exec(s);
  if (m) return { raw: s, kind: 'seconds', value: +m[1], periodSec: +m[1] };
  m = /^(\d+)[Dd]$/.exec(s);
  if (m) return { raw: s, kind: 'days', value: +m[1], periodSec: +m[1] * 86400 };
  m = /^(\d+)[Ww]$/.exec(s);
  if (m) return { raw: s, kind: 'weeks', value: +m[1], periodSec: +m[1] * 7 * 86400 };
  m = /^(\d+)[Mm]$/.exec(s);
  if (m) return { raw: s, kind: 'months', value: +m[1], periodSec: +m[1] * 30 * 86400 };
  m = /^(\d+)$/.exec(s);
  if (m) return { raw: s, kind: 'minutes', value: +m[1], periodSec: +m[1] * 60 };
  return null;
}

function isStandard(r) {
  if (!r) return true;
  if (r.kind === 'minutes') return STANDARD_MINUTES.has(r.value);
  if (r.kind === 'seconds') return STANDARD_SECONDS.has(r.value);
  if (r.kind === 'days') return r.value === 1;
  if (r.kind === 'weeks') return r.value === 1;
  if (r.kind === 'months') return r.value === 1;
  return true;
}

function sameResolution(a, b) {
  if (!a || !b) return false;
  return a.kind === b.kind && a.value === b.value;
}

// Seconds per bar for a resolution string, or 0 when it cannot be expressed as
// a fixed step (months). Used by the store write-through to check that a batch
// of bars really belongs to the timeframe it is about to be filed under.
function tfSeconds(tf) {
  const s = String(tf || '').trim().toUpperCase();
  if (!s) return 0;
  if (s === 'D' || s === '1D') return 86400;
  if (s === 'W' || s === '1W') return 604800;
  const m = /^(\d+)$/.exec(s);
  if (m) return Number(m[1]) * 60;
  const h = /^(\d+)H$/.exec(s);
  if (h) return Number(h[1]) * 3600;
  return 0;
}

// Dominant spacing of a bar batch: { step, dominant } where dominant is the
// share of gaps equal to `step`. A batch with no reliable spacing returns 0.
function modalStep(rows) {
  if (!Array.isArray(rows) || rows.length < 8) return { step: 0, dominant: 0 };
  const hist = new Map();
  for (let i = 1; i < rows.length; i++) {
    const d = Math.round(rows[i].t - rows[i - 1].t);
    if (!(d > 0)) continue;
    hist.set(d, (hist.get(d) || 0) + 1);
  }
  let best = 0; let bestN = 0; let total = 0;
  for (const [d, n] of hist) { total += n; if (n > bestN) { bestN = n; best = d; } }
  if (!total) return { step: 0, dominant: 0 };
  return { step: best, dominant: bestN / total };
}

// Largest standard minute resolution that divides `n` exactly. Folding from a
// bigger base (e.g. 8h = 2 x 4h instead of 480 x 1m) keeps the requested base
// bar count small enough that the free feed will not trip its history limit.
function largestStandardMinuteDivisor(n) {
  let best = 1;
  for (const s of STANDARD_MINUTES) {
    if (s <= n && n % s === 0 && s > best) best = s;
  }
  return best;
}

// Requested custom resolution -> base resolution to fetch + multiplier.
function planFor(r) {
  if (!r) return null;
  if (r.kind === 'minutes' && r.value >= 2 && !STANDARD_MINUTES.has(r.value)) {
    const base = largestStandardMinuteDivisor(r.value);
    return { base: String(base), kind: 'minutes', mult: r.value / base, periodSec: r.value * 60 };
  }
  if (r.kind === 'days' && r.value >= 2) {
    return { base: '1D', kind: 'days', mult: r.value, periodSec: r.value * 86400 };
  }
  if (r.kind === 'weeks' && r.value >= 2) {
    return { base: '1W', kind: 'weeks', mult: r.value, periodSec: r.value * 7 * 86400 };
  }
  if (r.kind === 'months' && r.value >= 2) {
    return { base: '1M', kind: 'months', mult: r.value, periodSec: r.value * 30 * 86400 };
  }
  // Seconds are not servable: the free feed refuses even the 1S base with
  // `seconds_not_entitled`, so there is nothing to aggregate from. Leave the
  // request untouched and let the client's own `secondsIntervalNotPermitted`
  // handler fall back to 1 minute (its native graceful behaviour).
  return null;
}

class SeriesState {
  constructor(plan) {
    this.plan = plan;                 // {base, kind, mult, periodSec}
    this.groups = new Map();          // groupIndex -> {i, bars: Map(baseIndex -> v)}
    this.studyGroups = new Map();     // groupIndex -> {i, bars: Map(baseIndex -> v)}
    this.version = null;
    this.requested = null;
    this.symbolKey = null;
  }

  groupIndex(baseIndex) {
    return Math.floor(baseIndex / this.plan.mult);
  }

  // Fold one base OHLCV bar into its aggregate group. Volume is summed from
  // the per-base-bar values so repeated live updates of the same base bar do
  // not double count.
  addSeries(baseIndex, v) {
    const g = this.groupIndex(baseIndex);
    let grp = this.groups.get(g);
    if (!grp) { grp = { i: g, bars: new Map() }; this.groups.set(g, grp); }
    grp.bars.set(baseIndex, v);

    let t = null;
    let open;
    let high = -Infinity;
    let low = Infinity;
    let close;
    let volume = 0;
    const keys = Array.from(grp.bars.keys()).sort((a, b) => a - b);
    for (const k of keys) {
      const b = grp.bars.get(k);
      if (t === null) { t = b[0]; open = b[1]; }
      if (b[2] > high) high = b[2];
      if (b[3] < low) low = b[3];
      close = b[4];
      if (typeof b[5] === 'number') volume += b[5];
    }
    return { i: g, v: [t, open, high, low, close, volume] };
  }

  // Fold one study plot vector into its group; the group shows the vector of
  // its latest base bar.
  addStudy(baseIndex, v) {
    const g = this.groupIndex(baseIndex);
    let node = this.studyGroups.get(g);
    if (!node) { node = { i: g, bars: new Map() }; this.studyGroups.set(g, node); }
    node.bars.set(baseIndex, v);
    let maxK = null;
    let maxV = null;
    for (const [k, val] of node.bars) if (maxK === null || k > maxK) { maxK = k; maxV = val; }
    return { i: g, v: maxV };
  }

  groupTime(g) {
    const grp = this.groups.get(g);
    if (!grp || !grp.bars.size) return null;
    let minK = null;
    for (const k of grp.bars.keys()) if (minK === null || k < minK) minK = k;
    return grp.bars.get(minK)[0];
  }
}

// --- Bar-set styles (Renko / Kagi / Point & figure / Line break) ----------
// The paid `@tv-prostudies` bar-set studies are just calculators that turn a
// plain OHLC series into bricks; the client already ships the native brick
// renderer. The free feed refuses those studies on intraday resolutions
// (`study_not_auth:BarSetRenko@...`), after which the client falls back to
// Daily. So we strip the wrapper from the symbol descriptor, let the feed
// serve plain OHLC and rebuild the bar set locally as the series. Renko first.
const BARSET_KINDS = {
  BarSetRenko: 'renko',
  BarSetKagi: 'kagi',
  BarSetPriceBreak: 'pricebreak',
  BarSetPnF: 'pnf',
};

function parseSymbolDescriptor(str) {
  if (typeof str !== 'string') return null;
  const s = str.charAt(0) === '=' ? str.slice(1) : str;
  if (s.charAt(0) !== '{') return null;
  try { return JSON.parse(s); } catch { return null; }
}

// The chart's ticker string out of a resolve_symbol descriptor: a plain name
// passes through verbatim; a JSON descriptor contributes its nested `symbol`
// when that is a plain string. Bar-set descriptors nest an object there, so
// they resolve to null and never pollute the bar store.
function tickerOfDescriptor(d) {
  if (typeof d !== 'string') return null;
  const parsed = parseSymbolDescriptor(d);
  if (parsed && typeof parsed.symbol === 'string' && parsed.symbol) return parsed.symbol;
  const s = (d.charAt(0) === '=' ? d.slice(1) : d).trim();
  // Investing symbols are stored under their chart ticker, which carries the
  // instrument name after the id (`INV1122657:XLM/USD`). The former charset
  // rejected `/`, so every store and replay path skipped investing symbols
  // entirely. Accept any plain name without descriptor punctuation.
  if (s && !/[{}"]/.test(s) && /^[A-Za-z0-9_.:\-/+%$&@# ]+$/.test(s)) return s;
  return null;
}

function barSetKindOf(type) {
  if (typeof type !== 'string') return null;
  return BARSET_KINDS[type.split('@')[0]] || null;
}

// A copy of a `resolve_symbol` message with the bar-set study wrapper removed,
// so the feed answers with a plain OHLC series.
function stripBarSetWrapper(obj) {
  if (!obj || !obj.p || typeof obj.p[2] !== 'string') return obj;
  const parsed = parseSymbolDescriptor(obj.p[2]);
  if (!parsed || parsed.type === undefined) return obj;
  // The wrapper nests the real descriptor under `symbol`; the feed expects it
  // flat (same shape the client sends for a plain symbol), so hoist it.
  let flat;
  if (parsed.symbol && typeof parsed.symbol === 'object') {
    flat = Object.assign({}, parsed.symbol);
  } else {
    flat = {};
    for (const k of Object.keys(parsed)) {
      if (k !== 'type' && k !== 'inputs' && k !== 'symbol') flat[k] = parsed[k];
    }
    if (typeof parsed.symbol === 'string') flat.symbol = parsed.symbol;
  }
  const copy = { m: obj.m, p: obj.p.slice() };
  copy.p[2] = '=' + JSON.stringify(flat);
  return copy;
}

// TradingView time-scale mark "spans" (mirrors the client's TimescaleMark enum):
// coarser spans win, so each time gets the coarsest boundary it falls on.
const MARK_SPAN = { MINUTE: 20, MIN15: 21, MIN30: 22, HOUR: 30, DAY: 40, WEEK: 50, MONTH: 60, YEAR: 70 };

// Each bar-set brick carries the timestamp of the base bar that produced it.
// The chart's time axis labels come from these `marks`, so we rebuild one mark
// per distinct brick time using the coarsest calendar boundary it falls on,
// mirroring how the feed marks a plain series. Without them the axis is blank
// on every timeframe (the native feed used to supply them).
function markSpanForTime(t) {
  const d = new Date(t * 1000);
  const min = d.getUTCMinutes(), hr = d.getUTCHours();
  const day = d.getUTCDate(), mon = d.getUTCMonth(), dow = d.getUTCDay();
  if (mon === 0 && day === 1) return MARK_SPAN.YEAR;
  if (day === 1) return MARK_SPAN.MONTH;
  if (dow === 1) return MARK_SPAN.WEEK;
  if (hr === 0 && min === 0) return MARK_SPAN.DAY;
  if (min === 0) return MARK_SPAN.HOUR;
  if (min % 30 === 0) return MARK_SPAN.MIN30;
  if (min % 15 === 0) return MARK_SPAN.MIN15;
  return MARK_SPAN.MINUTE;
}

function barsetMarks(bricks, startIndex) {
  const out = [];
  let prev = null;
  for (let j = 0; j < bricks.length; j++) {
    const t = bricks[j].t;
    if (t === prev) continue;
    prev = t;
    out.push([markSpanForTime(t), t, startIndex + j]);
  }
  return out;
}

// Wilder ATR over an ordered bar list; null until the first full period.
function wilderAtr(bars, len) {
  const n = bars.length;
  const out = new Array(n).fill(null);
  if (!(len >= 1)) len = 14;
  let prevClose = null;
  let atr = null;
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    const tr = prevClose === null
      ? (b.h - b.l)
      : Math.max(b.h - b.l, Math.abs(b.h - prevClose), Math.abs(b.l - prevClose));
    prevClose = b.c;
    if (atr === null) {
      sum += tr; cnt++;
      if (cnt >= len) { atr = sum / len; out[i] = atr; }
    } else {
      atr = (atr * (len - 1) + tr) / len;
      out[i] = atr;
    }
  }
  return out;
}

// Rebuilds a Renko series from the plain OHLC bars the feed sends. Bricks are
// emitted with contiguous indices (the time scale for a bar set is brick
// count, not time); each brick carries the timestamp of the base bar that
// completed it. Wicks are not modelled yet (cosmetic only).
class RenkoState {
  constructor(inputs) {
    this.inputs = inputs || {};
    this.baseByTime = new Map();
    this.order = [];
    this.bricks = [];
    this.emitted = 0;
    this.version = null;
    this.symbolKey = null;
    this.session = null;
  }

  reset() {
    this.baseByTime.clear();
    this.order = [];
    this.bricks = [];
    this.emitted = 0;
  }

  ingest(entries) {
    for (const e of entries) {
      if (!e || typeof e.i !== 'number' || Math.abs(e.i) >= SPECIAL_INDEX) continue;
      const v = e.v;
      if (!Array.isArray(v) || typeof v[0] !== 'number') continue;
      const t = v[0];
      if (!this.baseByTime.has(t)) this.order.push(t);
      this.baseByTime.set(t, { t, o: v[1], h: v[2], l: v[3], c: v[4], v: typeof v[5] === 'number' ? v[5] : 0 });
    }
    this.order.sort((a, b) => a - b);
  }

  baseBars() {
    const out = [];
    for (const t of this.order) { const b = this.baseByTime.get(t); if (b) out.push(b); }
    return out;
  }

  computeBricks() {
    const bars = this.baseBars();
    const inp = this.inputs || {};
    const style = String(inp.style || 'Traditional');
    const pct = Number(inp.percentageLTP) > 0 ? Number(inp.percentageLTP) : 1;
    const trad = Number(inp.boxSize) > 0 ? Number(inp.boxSize) : null;
    const atrLen = Number(inp.atrLength) > 0 ? Number(inp.atrLength) : 14;
    const atr = style === 'ATR' ? wilderAtr(bars, atrLen) : null;

    const bricks = [];
    let lastClose = null;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      if (lastClose === null) { lastClose = b.c; continue; }
      let box = null;
      if (style === 'ATR') box = atr ? atr[i] : null;
      else if (style === 'Percentage') box = lastClose * pct / 100;
      else box = trad;
      if (!(box > 0)) continue;

      const diff = b.c - lastClose;
      if (diff >= box) {
        const n = Math.floor(diff / box + 1e-9);
        for (let k = 1; k <= n; k++) {
          const o = lastClose + (k - 1) * box;
          const c = lastClose + k * box;
          bricks.push({ t: b.t, o, h: c, l: o, c, v: 0 });
        }
        lastClose += n * box;
        bricks[bricks.length - 1].v = b.v;
      } else if (diff <= -box) {
        const n = Math.floor(-diff / box + 1e-9);
        for (let k = 1; k <= n; k++) {
          const o = lastClose - (k - 1) * box;
          const c = lastClose - k * box;
          bricks.push({ t: b.t, o, h: o, l: c, c, v: 0 });
        }
        lastClose -= n * box;
        bricks[bricks.length - 1].v = b.v;
      }
    }
    this.bricks = bricks;
    return bricks;
  }
}

class TvAggregator {
  constructor(opts) {
    opts = opts || {};
    this.series = new Map();          // "<session>|<seriesKey>" -> SeriesState
    this.studyParent = new Map();     // "<session>|<studyId>" -> "<session>|<seriesKey>"
    // "<session>" -> { point, res, resSec, symbol } : Bar Replay sessions we
    // track so we can translate intraday replay_step into replay_reset.
    this.replay = new Map();
    // Intraday replay fast-forward: a reset response contains the bars up to
    // the reset point, so prefetch a block ahead, cache those bars in the
    // proxy (never forwarding the reload to the chart) and serve each Forward
    // as a one-bar `du` delta, exactly like the feed does natively for daily.
    this.activeReplay = null;
    this.prefetchSeq = 0;
    // "<session>|<seriesKey>" -> Map(time -> bar): every bar the feed has sent
    // for a series, including the window loaded before replay started. An
    // intraday replay point near the live edge is served straight from here, so
    // no extra (and unreliable) live-edge reload is needed.
    this.history = new Map();
    // "<session>|<seriesKey>" -> { upstream, count } : the resolution string
    // last requested from the upstream feed and the client's requested bar
    // count. Custom minutes all alias to the base resolution "1", so an
    // interval switch can resolve to the exact same upstream resolution and
    // look like a no-op to the feed (which then resends nothing and the chart
    // keeps the previous interval's candles). We compare against this to force
    // a real remove+create reload whenever the upstream resolution is unchanged.
    this.upstreamMeta = new Map();
    // Bar-set styles. `barsetSym` holds a `resolve_symbol` whose paid bar-set
    // wrapper is pending the resolution decision; `barset` holds the active
    // local brick series (Renko) keyed by "<session>|<seriesKey>".
    // `barsetArgs` remembers which symbol keys were resolved as a bar set, so
    // a later create/modify can engage/reset even without a fresh resolve and
    // tell an interval change from a switch back to candles (a plain symbol).
    this.barsetSym = new Map();
    this.barset = new Map();
    this.barsetArgs = new Map();
    // Symbol keys whose wrapper-stripped resolve has already been forwarded to
    // the current feed session (re-sending one is a `duplicate id` error).
    this.barsetResolved = new Set();
    this.barsetEnabled = !!opts.barsetRenko;
    // --- Bar store write-through (data engine) ------------------------------
    // Every bar the feed sends lands in the store (src 'tv'), raw and at the
    // resolution actually served, before any folding rewrites it. The socket
    // is only the live tail writer; the store is the source of truth.
    // FEED_WRITETHROUGH=0 rolls this back (Task 2 rollback).
    this.store = opts.store || null;
    this.onBars = opts.onBars || null;
    this.writethrough = !!this.store
      && String(process.env.FEED_WRITETHROUGH || '').toLowerCase() !== '0';
    // resolve_symbol names the ticker a symbolKey carries; create_series binds
    // a seriesKey to a symbolKey. Both hops are needed to attribute an
    // incoming bar update to a store symbol.
    this.symbolOf = new Map();        // "<session>|<symbolKey>" -> descriptor
    this.seriesSymbolKey = new Map(); // "<session>|<seriesKey>" -> "<session>|<symbolKey>"
    // --- Store-backed history reads (data engine, Task 4) -------------------
    // When the bar store covers a series' requested window, the chart's
    // history load is answered from it immediately (the same message shapes
    // the investing feed answers with); the socket keeps the live tail. The
    // feed's own duplicate load reply is swallowed briefly (see
    // storeSwallow). AGG_FROM_STORE=0 rolls back to the pure socket path.
    this.aggFromStore = String(process.env.AGG_FROM_STORE || '').toLowerCase() !== '0';
    this.storeSwallow = new Map();    // "<session>|<seriesKey>" -> {until, updates, loading}
    // --- Store-driven replay (data engine, Task 5) ---------------------------
    // The replay cursor walks the stored bars: a step is one bar of the
    // chosen timeframe, straight from the store â€” no feed round-trip, no
    // prefetch. The chart's series during replay is the store's visible
    // window (t <= point). REPLAY_FROM_STORE=0 falls back to the prefetched
    // cache cursor.
    this.replayFromStore = !!this.store
      && String(process.env.REPLAY_FROM_STORE || '').toLowerCase() !== '0';
    this.replayStore = this.replayFromStore ? createReplayStore(this.store) : null;
    // Temporarily switchable: serve the chart's replay series window from the
    // store on its own series request. REPLAY_SERVE_WINDOW=0 leaves that one
    // request to the feed (diagnostic for replay-state loss).
    this.replayServeWindow = String(process.env.REPLAY_SERVE_WINDOW || '1').toLowerCase() !== '0';
    this.debug = !!opts.debug;
    this.trace = !!opts.trace;
    this.logPath = opts.logPath || path.join(__dirname, 'proxy-debug.log');
    this.logStream = null;
    if (this.debug) this.logStream = fs.createWriteStream(this.logPath, { flags: 'a' });
  }

  log(line) {
    if (this.logStream) { try { this.logStream.write(line + '\n'); } catch { /* ignore */ } }
  }

  key(session, seriesKey) { return String(session) + '|' + String(seriesKey); }

  replayInfo(session) { return this.replay.get(session) || null; }

  setReplayPoint(session, point) {
    const st = this.replay.get(session);
    if (st) st.point = point;
  }

  // Next bar strictly after the session's current point and not later than
  // `maxTime` (the last completed bar), or null. Consults both the prefetched
  // block and the recorded series history.
  takeNextBar(session, maxTime) {
    const st = this.replay.get(session);
    if (!st || typeof st.point !== 'number') return null;
    let best = null;
    const consider = (t, entry) => {
      if (t > st.point && (maxTime === undefined || t <= maxTime) && (!best || t < best.t)) best = { t, entry };
    };
    if (st.cache) for (const [t, e] of st.cache) consider(t, e);
    const h = (st.dataSession && st.seriesKey) ? this.history.get(this.key(st.dataSession, st.seriesKey)) : null;
    if (h) for (const [t, e] of h) consider(t, e);
    return best ? best.entry : null;
  }

  // How many completed bars are ready ahead of the point (cache + history).
  availableAhead(session, maxTime) {
    const st = this.replay.get(session);
    if (!st || typeof st.point !== 'number') return 0;
    const seen = new Set();
    const add = (t) => { if (t > st.point && (maxTime === undefined || t <= maxTime)) seen.add(t); };
    if (st.cache) for (const t of st.cache.keys()) add(t);
    const h = (st.dataSession && st.seriesKey) ? this.history.get(this.key(st.dataSession, st.seriesKey)) : null;
    if (h) for (const t of h.keys()) add(t);
    return seen.size;
  }

  consumeBar(session, time) {
    const st = this.replay.get(session);
    if (st && st.cache) st.cache.delete(time);
  }

  // The client appends one bar at a time; keep its next absolute index. Seeded
  // from the chart's own series load (see the replay cap in onServerMessage),
  // because the load carries the bars before the replay learns the series key.
  nextClientIndex(session) {
    const st = this.replay.get(session);
    if (!st) return 0;
    if (typeof st.clientIndex !== 'number') st.clientIndex = 299;
    st.clientIndex += 1;
    return st.clientIndex;
  }

  cacheSize(session) {
    const st = this.replay.get(session);
    return st && st.cache ? st.cache.size : 0;
  }

  isPrefetching(session) {
    const st = this.replay.get(session);
    return !!(st && st.prefetching);
  }

  // Drop any in-flight prefetch for this session. Used when the chart
  // reconfigures its series or selects a new point, so a stale reload reply can
  // never leave the session stuck in `prefetching` (which would swallow every
  // later chart update and freeze Forward/autoplay).
  abortPrefetch(session) {
    const st = this.replay.get(session);
    if (!st) return;
    st.prefetching = false;
    st.prefetch = null;
  }

  // Watchdog run on a timer. Releases a reset that has been held too long and
  // aborts a prefetch that never completed, returning any upstream message that
  // must be sent as a result.
  sweep(now) {
    const out = [];
    for (const [session, st] of this.replay) {
      if (st.pendingReset && now - (st.pendingReset.at || 0) > 1200) {
        const msg = st.pendingReset.msg;
        st.pendingReset = null;
        this.abortPrefetch(session);
        this.log('AGG release held reset session=' + session);
        if (msg) out.push({ up: msg });
      } else if (st.prefetching && st.prefetch && now - (st.prefetch.startedAt || 0) > 4000) {
        this.log('AGG prefetch timeout session=' + session);
        this.abortPrefetch(session);
      }
    }
    // A held bar-set resolve that never saw its series create/modify would
    // stall the symbol forever; release it raw after a short grace period.
    if (this.barsetEnabled) {
      for (const [k, bs] of this.barsetSym) {
        if (now - (bs.at || 0) > 800) {
          this.barsetSym.delete(k);
          this.log('AGG barset release orphan resolve ' + k);
          out.push({ up: bs.obj });
        }
      }
    }
    return out;
  }

  // A reset the chart asked for while a prefetch reload was in flight.
  takePendingReset(session) {
    const st = this.replay.get(session);
    if (!st || !st.pendingReset) return null;
    const msg = st.pendingReset.msg;
    st.pendingReset = null;
    return msg;
  }

  // The recorded history is keyed by "<session>|<seriesKey>" only, so bars of
  // the previous timeframe would be served as bars of the new one after a
  // resolution switch (Forward would append a 1h bar at a 5m point). Drop the
  // session's history when the chart changes resolution.
  clearHistory(session) {
    const prefix = String(session) + '|';
    for (const k of Array.from(this.history.keys())) {
      if (k.lastIndexOf(prefix, 0) === 0) this.history.delete(k);
    }
  }

  activeReplaySession() {
    return this.activeReplay && this.replay.has(this.activeReplay) ? this.activeReplay : null;
  }

  // Ask the feed for a block of bars ahead of the client's point. The reply is
  // captured into the cache and dropped, so the chart never sees the reload.
  beginPrefetch(session) {
    // Store-driven replay steps straight off the stored bars: a background
    // reload is a refetch the store makes unnecessary (budget: replay step
    // < 5 ms, no refetch).
    if (this.replayFromStore) return null;
    const st = this.replay.get(session);
    if (!st || !st.seriesKey || !(st.resSec > 0) || st.resSec >= 86400) return null;
    if (st.prefetching || typeof st.point !== 'number') return null;
    const now = Math.floor(Date.now() / 1000);
    // Near the live edge a reset to a future target is not answered with a
    // completed replay window; don't rely on it â€” the chart's own recorded
    // history already holds those bars.
    if ((now - st.resSec) - st.point < 60 * st.resSec) return null;
    // The feed replies to a reset with a ~300-bar window ending at the reset
    // point, so aim almost a full window ahead: the window then starts at or
    // just before the client's point and every following bar lands in the cache.
    let target = st.point + 295 * st.resSec;
    if (target > now) target = now - st.resSec;
    if (target <= st.point) return null;
    const turn = 'aggpf' + (this.prefetchSeq++);
    st.prefetch = { turn, target, ready: false, startedAt: Date.now() };
    st.prefetching = true;
    this.log('AGG prefetch start session=' + session + ' point=' + st.point + ' target=' + target);
    return { m: 'replay_reset', p: [session, turn, target] };
  }

  prefetchReady(session) {
    const st = this.replay.get(session);
    return !!(st && st.prefetch && st.prefetch.ready);
  }

  // `clientSend` (optional) posts a message to the chart client that sent the
  // current message â€” the store-backed load path (Task 4) answers history
  // from the bar store through it.
  onClientMessage(obj, clientSend) {
    if (!obj || !obj.m) return obj;
    const m = obj.m;
    const p = obj.p;
    if (!Array.isArray(p)) return obj;
    // A bar-set message may need a stripped `resolve_symbol` sent immediately
    // before the (forwarded) series message; the reset path fills this in.
    let barsetHead = null;

    if (this.trace && (m === 'create_series' || m === 'modify_series' || m === 'remove_series' || m === 'request_more_data' || m === 'request_more_tickmarks' || m === 'create_study' || m === 'remove_study' || m === 'modify_study')) {
      this.log('TRACE C ' + m + ' ' + JSON.stringify(p).slice(0, 900));
    }
    // Temporary: capture the full request that carries a chart-style change.
    if (this.trace && m === 'resolve_symbol') {
      this.log('TRACE CSYM ' + JSON.stringify(p).slice(0, 600));
    }
    if (this.trace && m === 'chart_create_session') {
      this.log('TRACE CSESS ' + JSON.stringify(p).slice(0, 300));
    }
    if (this.trace && m.lastIndexOf('replay_', 0) === 0) {
      this.log('TRACE CREPLAY ' + m + ' ' + JSON.stringify(p).slice(0, 400));
    }

    // --- Bar store attribution (data engine) ------------------------------
    // Record-only: the messages keep flowing exactly as before.
    if (m === 'resolve_symbol' && p.length >= 3 && typeof p[1] === 'string') {
      this.symbolOf.set(this.key(p[0], p[1]), p[2]);
    } else if ((m === 'create_series' || m === 'modify_series') && p.length >= 4 && typeof p[3] === 'string') {
      this.seriesSymbolKey.set(this.key(p[0], p[1]), this.key(p[0], p[3]));
    } else if (m === 'remove_series' && p.length >= 2 && typeof p[1] === 'string') {
      this.seriesSymbolKey.delete(this.key(p[0], p[1]));
    }

    // Bar-set styles: hold the symbol resolve so it can be re-sent without its
    // paid study wrapper once the create/modify tells us the resolution.
    if (this.barsetEnabled && m === 'resolve_symbol' && p.length >= 3) {
      const desc = parseSymbolDescriptor(p[2]);
      const kind = desc ? barSetKindOf(desc.type) : null;
      const k = this.key(p[0], p[1]);
      if (kind) {
        const info = { kind, inputs: (desc && desc.inputs) || {}, obj, at: Date.now() };
        this.barsetSym.set(k, info);
        this.barsetArgs.set(k, info);
        this.log('AGG barset hold resolve ' + p[1] + ' kind=' + kind +
          ' style=' + ((desc && desc.inputs && desc.inputs.style) || '?'));
        return null;
      }
      // A plain resolve supersedes any held one, and drops a bar-set series
      // that was bound to this symbol (e.g. the user switched back to candles).
      this.barsetSym.delete(k);
      for (const [bk, st] of this.barset) {
        if (st.session === p[0] && st.symbolKey === p[1]) {
          this.barset.delete(bk);
          this.log('AGG barset drop ' + bk);
        }
      }
    }

    // The chart reconfigures its own series on an interval/symbol change or when
    // entering replay; any prefetch in flight for that series is now stale.
    if ((m === 'create_series' || m === 'modify_series' || m === 'remove_series') && p.length >= 2) {
      const sid = this.activeReplay;
      const rst = sid ? this.replay.get(sid) : null;
      if (rst && rst.prefetching && rst.dataSession && p[0] === rst.dataSession) {
        this.log('AGG prefetch abort: series reconfigured ' + p[0] + '|' + p[1]);
        this.abortPrefetch(sid);
      }
    }

    if ((m === 'create_series' || m === 'modify_series') && p.length >= 5) {
      const session = p[0];
      const seriesKey = p[1];
      const version = p[2];
      const requested = p[4];
      const r = parseResolution(requested);

      // --- Bar-set synthesis (Renko) -------------------------------------
      // `barsetArgs` remembers every symbol key the client ever resolved as a
      // bar set, so re-selecting the style (which reuses the same symbol key
      // without a fresh resolve) still engages the synthesizer.
      const barsetK = this.key(session, seriesKey);
      const symK = this.key(session, p[3]);
      const bsArgs = this.barsetEnabled ? this.barsetArgs.get(symK) : null;
      if (bsArgs) {
        this.barsetSym.delete(symK);
        const active = this.barset.get(barsetK);
        if (active) {
          // Interval change: rebuild from the newly fetched base bars.
          active.inputs = bsArgs.inputs;
          active.reset();
          this.log('AGG barset reset (interval change) ' + seriesKey + ' res=' + requested);
          // The client sometimes switches to a fresh bar-set symbol key on
          // the same series; the modify below references it, so resolve it
          // first if it has not gone out yet in this session.
          if (!this.barsetResolved.has(symK)) {
            barsetHead = stripBarSetWrapper(bsArgs.obj);
            this.barsetResolved.add(symK);
          }
        } else {
          const bst = new RenkoState(bsArgs.inputs);
          bst.version = version;
          bst.symbolKey = p[3];
          bst.session = session;
          this.barset.set(barsetK, bst);
          this.series.delete(barsetK);
          this.log('AGG barset engage ' + seriesKey + ' v=' + version + ' kind=' + bsArgs.kind +
            ' res=' + requested + ' style=' + ((bsArgs.inputs && bsArgs.inputs.style) || '?'));
          const deep = 3000;
          this.upstreamMeta.set(barsetK, { upstream: String(requested), count: deep, custom: false });
          const tf = typeof p[6] === 'string' ? p[6] : '';
          const msgs = [];
          // The feed rejects a symbol resolved twice in one session. The paid
          // bar-set wrapper is never forwarded: the symbol is resolved once as
          // a plain OHLC series and reused for every timeframe, so a later
          // interval change must not re-resolve it.
          if (!this.barsetResolved.has(symK)) {
            msgs.push(stripBarSetWrapper(bsArgs.obj));
            this.barsetResolved.add(symK);
          }
          if (m === 'create_series') {
            msgs.push({ m: 'create_series', p: [session, seriesKey, version, p[3], requested, deep, tf] });
          } else {
            msgs.push({ m: 'remove_series', p: [session, seriesKey] });
            msgs.push({ m: 'create_series', p: [session, seriesKey, version, p[3], requested, deep, tf] });
          }
          return msgs;
        }
      } else if (this.barsetEnabled && this.barset.has(barsetK)) {
        // Switched back to a plain style: drop the bricks so the feed's own
        // OHLC flows through untouched.
        this.barset.delete(barsetK);
        this.log('AGG barset drop ' + barsetK + ' (plain series)');
      }

      const plan = planFor(r);
      const k = this.key(session, seriesKey);
      const desired = plan ? plan.base : String(r ? r.raw : requested);
      const mult = plan ? plan.mult : 1;

      const prevMeta = this.upstreamMeta.get(k);
      // Prefer the count the client sent on create; otherwise reuse the count
      // remembered for this series (modify_series carries no count).
      let baseCount = 300;
      if (m === 'create_series' && typeof p[5] === 'number' && p[5] > 0) baseCount = p[5];
      else if (prevMeta && prevMeta.count) baseCount = prevMeta.count;
      // The upstream resolution is unchanged, so the feed will treat this as a
      // no-op: force a genuine remove+create reload. Only needed when at least
      // one side is a custom interval that aliases onto the same base; a
      // native->native repeat (e.g. same resolution, new symbol) is handled by
      // the feed itself.
      const forceReload = m === 'modify_series' && !!prevMeta && prevMeta.upstream === desired &&
        (prevMeta.custom || !!plan);
      // Remember what this series is, not only what the feed was asked for:
      // the replay binding needs the ticker + resolution to find the chart
      // series the store window will be cut from. A feed-served chart never
      // passes through the store load, so this is the only place it is known.
      const seriesTicker = tickerOfDescriptor(this.symbolOf.get(this.key(session, p[3])));
      this.upstreamMeta.set(k, {
        upstream: desired, count: baseCount, custom: !!plan,
        ticker: seriesTicker || (prevMeta && prevMeta.ticker) || undefined,
        requested: r ? r.raw : requested,
        periodSec: r && r.periodSec ? r.periodSec : (prevMeta && prevMeta.periodSec) || 0,
      });

      // Store-driven replay first (Task 5): while a replay is active, every
      // series the replay owns is answered from the store's visible window at
      // the point. Ownership is read from the series' own symbol descriptor
      // (`{"replay":"<session>",...}`) or from the chart series the session
      // bound, so a series the client opens for the replay never falls through
      // to the feed's replay backend (#1350: never empty, never a refetch).
      const replaySid = (!plan && this.replayServeWindow)
        ? this.replaySidOf(session, seriesKey, p[3]) : null;
      let replayServed = false;
      if (replaySid) {
        replayServed = this.synthesizeReplayWindow(session, seriesKey, p[2], baseCount, clientSend, replaySid, requested);
      }

      if (plan) {
        const prev = this.series.get(k);
        const intervalChanged = !!prev && !sameResolution(prev.requested, r);
        if (!prev || prev.version !== version || intervalChanged) {
          const st = new SeriesState(plan);
          st.version = version;
          st.requested = r;
          st.symbolKey = p[3];
          this.series.set(k, st);
          this.log('AGG rewrite ' + seriesKey + ' v=' + version + ' ' + requested + ' -> base ' + plan.base + ' x' + plan.mult);
        } else {
          prev.plan = plan;
        }
      } else {
        if (this.series.delete(k)) this.log('AGG state-drop ' + seriesKey + ' requested=' + requested);
      }

      if (forceReload) {
        const count = baseCount * mult;
        this.log('AGG force-reload ' + seriesKey + ' v=' + version + ' ' + requested + ' -> ' + desired + ' via remove+create count=' + count);
        const repl = [
          { m: 'remove_series', p: [session, seriesKey] },
          { m: 'create_series', p: [session, seriesKey, version, p[3], desired, count, p[5]] },
        ];
        return barsetHead ? [barsetHead].concat(repl) : repl;
      }

      // Bar Replay: the store is the bar source while a replay is active, so
      // the feed is never asked for a series the replay owns. Two reasons.
      //
      // 1. The feed answers every series load from the live edge. That window
      //    holds bars *after* the replay point, so the chart would draw the
      //    future inside replay.
      // 2. The old workaround, a deep `remove_series` + `create_series` reload,
      //    destroyed the very series object the client's replay subscriber was
      //    bound to. `switchToRealtime` ran, the chart model left replay, the
      //    manager logged "Replay has been stopped due to no active replay
      //    series" and the toolbar's Play/Forward disappeared on the first
      //    click. Replay must keep the chart's series identity intact.
      //
      // A series is owned when its symbol descriptor names the replay session
      // (`{"replay":"rs_...","symbol":{...}}`) or when it is the chart series
      // the session bound. Every owned load is answered here: the stored
      // window when the store covers the point, a terminal empty window when
      // it does not. Forwarding that fallback leaves the client waiting on the
      // feed's replay backend, which answers `prepare history timeout` tens of
      // seconds later (and can surface a symbol error for symbols it refuses):
      // that is the long load after picking a replay point.
      if (replaySid) {
        if (replayServed) {
          this.log('AGG replay keep series ' + seriesKey + ' v=' + version + ' res=' + requested);
        } else {
          this.sendEmptyReplayWindow(session, seriesKey, p[2], replaySid, clientSend);
        }
        return barsetHead ? [barsetHead] : null;
      }

      p[4] = desired;
      // create_series has [.., resolution, count, timeframe]; ask for enough
      // base bars to build the same number of aggregated bars.
      if (m === 'create_series' && typeof p[5] === 'number' && p[5] > 0) {
        p[5] = p[5] * mult;
      }
      // Client-side bar sets (Renko / Kagi / Point & figure / Line break) are
      // rebuilt from these base bars, so a 300-bar window only yields a handful
      // of bricks. Ask the feed for a deeper intraday window instead; the chart
      // still only renders the visible part of it.
      if (m === 'create_series' && !plan && r && r.periodSec > 0 &&
          r.periodSec < 86400 && typeof p[5] === 'number' && p[5] > 0 &&
          p[5] < 1200) {
        p[5] = 1200;
        // merge, do not replace: a store-served entry may already carry the
        // Task 4 read-path fields on this same object
        const dm = this.upstreamMeta.get(k);
        if (dm) { dm.upstream = desired; dm.count = p[5]; dm.custom = false; }
        else this.upstreamMeta.set(k, { upstream: desired, count: p[5], custom: false });
      }

      // Store-backed history (data engine, Task 4): when the store covers the
      // window the socket is about to be asked for, answer the load from it
      // immediately â€” with the same count the socket request carries, so the
      // feed's live deltas stay index-aligned with the synthesized window.
      // Custom intervals keep the wire folding (the folding state is seeded
      // by the feed's own base bars).
      if (!plan) {
        const wantCount = (typeof p[5] === 'number' && p[5] > 0) ? p[5] : baseCount;
        this.tryStoreLoad(session, seriesKey, this.key(session, p[3]), p, r, wantCount, clientSend);
      }
    }

    // create_study: [session, studyId, turnaround, parentSeriesKey, script, inputs]
    if (m === 'create_study' && p.length >= 4) {
      this.studyParent.set(this.key(p[0], p[1]), this.key(p[0], p[3]));
    }
    if (m === 'remove_study' && p.length >= 2) {
      this.studyParent.delete(this.key(p[0], p[1]));
    }

    // request_more_data: [session, seriesKey, count]
    if (m === 'request_more_data' && p.length >= 3) {
      const st = this.series.get(this.key(p[0], p[1]));
      if (st && typeof p[2] === 'number' && p[2] > 0) p[2] = p[2] * st.plan.mult;
      // Scroll-back for a store-served series: older bars straight from the
      // store, prepended like the feed's own pager.
      this.tryStoreMore(p[0], p[1], p[2], clientSend);
    }

    // request_more_tickmarks: [session, seriesKey, count]
    // The store answered this series' history, so the chart already believes it
    // is streaming and immediately asks for future timescale slots. Forwarding
    // that to the feed races the feed's own series state (its create/load reply
    // is still in flight) and the feed answers
    //   critical_error: invalid series status / method: request_more_tickmarks.
    // Hold the request while the store's load guard is active; the feed answers
    // the next one normally once its series completed.
    if (m === 'request_more_tickmarks' && p.length >= 3 && typeof p[1] === 'string') {
      const tmKey = this.key(p[0], p[1]);
      const tmSw = this.storeSwallow.get(tmKey);
      if (tmSw && Date.now() <= tmSw.until) {
        // Answer the slots locally instead of forwarding: the feed would reject
        // the request with `critical_error: invalid series status` while its own
        // load reply is still in flight. The reply shape is the feed's own
        // (a timescale-only update with future timestamps at `index`), and the
        // chart places a real bar into the slot whose time it matches.
        const tmMeta = this.upstreamMeta.get(tmKey);
        if (tmMeta && tmMeta.storeServed && tmMeta.periodSec > 0 &&
            typeof tmMeta.tickNextT === 'number' && typeof clientSend === 'function') {
          const want = Math.max(1, Math.min(300, typeof p[2] === 'number' && p[2] > 0 ? Math.floor(p[2]) : 60));
          const changes = [];
          for (let i = 0; i < want; i++) changes.push(tmMeta.tickNextT + i * tmMeta.periodSec);
          clientSend({
            m: 'timescale_update',
            p: [p[0], {}, {
              index: tmMeta.tickNextIdx, zoffset: tmMeta.storeZoffset || 0,
              changes: changes, marks: [], index_diff: [],
            }],
          });
          tmMeta.tickNextIdx += want;
          tmMeta.tickNextT = changes[changes.length - 1] + tmMeta.periodSec;
          this.log('AGG store tickmarks ' + p[1] + ' +' + want + ' from=' + changes[0]);
          return null;
        }
        this.log('AGG hold tickmarks ' + p[1] + ' n=' + p[2]);
        return null;
      }
    }

    // --- Bar Replay -------------------------------------------------------
    // The free feed's replay backend refuses to *register* intraday series
    // (`replay_error: intraday_not_permitted`), so the client's replay manager
    // never gets a data reference and cannot step. However the feed still
    // honours `replay_reset` for intraday: it moves the replay point and trims
    // the chart's own series to it. So advance intraday replay by turning each
    // `replay_step` into a `replay_reset` at the advanced point, reusing the
    // client's turnaround so the feed's `replay_ok`/`replay_point` replies
    // resolve the pending step.
    if (m === 'replay_create_session') {
      if (this.replay.size > 500) this.replay.clear();
      this.replay.set(p[0], {
        point: null, res: null, resSec: 0, symbol: null,
        seriesKey: null, dataSession: null, clientIndex: null,
        cache: new Map(), prefetch: null, prefetching: false, pendingReset: null,
      });
    } else if (m === 'replay_delete_session') {
      this.endReplay(p[0], 'delete', clientSend);
    } else if (m === 'replay_stop' && p.length >= 2) {
      // Leaving replay. The chart reloads its series for the live edge right
      // after this, so every trace of the session must go now: the active
      // session, the store cursor, and the swallow entries that were holding
      // the feed's reply for the replay window. A leftover swallow ate the
      // live reload's timescale_update and left the chart frozen at the replay
      // point ("replay never comes back to live"). The reply is answered here:
      // the feed never registered an intraday replay, so it has nothing to say.
      const known = this.endReplay(p[0], 'stop');
      if (typeof clientSend === 'function') {
        clientSend({ m: 'replay_ok', p: [p[0], p[1]] });
      }
      this.log('AGG replay_stop answered session=' + p[0] + ' known=' + known);
      return null;
    } else if (m === 'replay_add_series' && p.length >= 4) {
      const st = this.replay.get(p[0]) || {};
      const r = parseResolution(p[3]);
      const resChanged = !!r && !!st.res && st.res !== p[3];
      if (r) { st.res = p[3]; st.resSec = r.periodSec; }
      // The client sends a symbol *descriptor* here (a JSON blob), but the bar
      // store keys rows by ticker. Binding the raw descriptor made every store
      // lookup miss, so replay had no window and every step fell back to the
      // feed, which refuses intraday. Keep the ticker.
      st.symbol = tickerOfDescriptor(p[2]) || p[2];
      // Store-driven replay (Task 5): bind the cursor to the chart's symbol +
      // timeframe. A timeframe switch re-queries and keeps the point (#1350).
      if (this.replayFromStore && this.replayStore) {
        try {
          if (this.replayStore.stats(p[0]) && (resChanged || (st.res && st.symbol))) {
            if (resChanged) this.replayStore.setTf(p[0], p[3]);
            else if (typeof st.point === 'number') this.replayStore.start(p[0], { symbol: st.symbol, tf: st.res, point: st.point });
          } else if (typeof st.point === 'number') {
            this.replayStore.start(p[0], { symbol: st.symbol, tf: st.res, point: st.point });
          }
          st.storeEnded = false;
        } catch (e) {
          this.log('AGG replay store bind failed: ' + (e && e.message));
        }
      }
      // Learn the chart-side series identity now, so the first reset can be
      // answered from the store instead of waiting for a reload reply that a
      // store-served chart may never produce.
      if (!st.seriesKey || !st.dataSession) {
        const found = this.findChartSeries(st.symbol, st.res);
        if (found) {
          st.seriesKey = found.seriesKey;
          st.dataSession = found.session;
          this.log('AGG replay bind key session=' + p[0] + ' data=' + found.session +
            ' series=' + found.seriesKey + ' res=' + st.res);
        }
      }
      if (resChanged) {
        // A switch to another timeframe during replay. The window, bar index,
        // prefetched block and recorded history all belong to the previous
        // timeframe: keep them and Forward appends bars of the old resolution,
        // and the chart's series accepts none of them.
        st.clientIndex = null;
        st.cache = new Map();
        st.prefetch = null;
        st.prefetching = false;
        st.pendingReset = null;
        // The chart session does too. The chart asks the feed for the new
        // timeframe on a different session, so a stale dataSession makes the
        // replay cap below skip that reply and live bars reach the chart: the
        // window runs to the live edge instead of the replay point. Clear it
        // and let the next reply (or `series_loading`) name the new session.
        // The series key survives a resolution change: the deep reload reuses
        // the key the client already has.
        st.dataSession = null;
        this.clearHistory(p[0]);
        this.log('AGG replay resolution change session=' + p[0] + ' res=' + p[3] +
          ' resSec=' + st.resSec + ' point=' + st.point);
        // The chart re-uses its series on a resolution change and sends a
        // series reload after this add (reference: the real feed answers
        // replay_add_series with replay_ok + replay_resolutions only, and the
        // window arrives on the reload). Painting here as well sent a second,
        // older-version window ahead of the real one and the chart discarded
        // both. Ack only; the reload below serves the bars.
      }
      if (st.resSec > 0 && st.resSec < 86400) {
        // One active replay per connection. The client creates a fresh session
        // each time it enters replay; a session it never explicitly stops used
        // to stay behind, and its stale point kept clipping the chart series
        // (frozen at the old candle, no live streaming).
        if (this.activeReplay && this.activeReplay !== p[0]) {
          this.endReplay(this.activeReplay, 'superseded');
        }
        this.activeReplay = p[0];
        st.cache = new Map();
        st.prefetch = null;
        st.prefetching = false;
        st.pendingReset = null;
      } else if (this.activeReplay === p[0]) {
        // Replaying daily/weekly/monthly: the feed handles those natively, so
        // stop treating this session as an intraday one we drive locally.
        this.activeReplay = null;
        this.abortPrefetch(p[0]);
      }
      this.replay.set(p[0], st);
      // Reference (`_addSeries`): ack the add turn and report the step
      // resolution immediately, before any chart series reload. For intraday
      // the feed answers this add with `intraday_not_permitted`; acking here
      // keeps the order the client expects (ok -> resolutions -> reload) and
      // the feed's late error is dropped as a duplicate.
      if (typeof clientSend === 'function' && st.resSec > 0 && st.resSec < 86400) {
        clientSend({ m: 'replay_ok', p: [p[0], p[1]] });
        clientSend({ m: 'replay_resolutions', p: [p[0], st.res, '1'] });
        st.ackedAdd = p[1];
        this.replay.set(p[0], st);
        this.log('AGG replay add ack session=' + p[0] + ' turn=' + p[1] + ' res=' + st.res);
      }
    } else if ((m === 'replay_get_depth' || m === 'replay_remove_series') && p.length >= 4) {
      // The client batches depth queries for every timing mode; only the first
      // entry is the resolution the chart is actually replaying in, so keep the
      // first one we see unless replay_add_series already named one.
      const st = this.replay.get(p[0]) || {};
      if (!st.res) { const r = parseResolution(p[3]); if (r) { st.res = p[3]; st.resSec = r.periodSec; } }
      st.symbol = st.symbol || tickerOfDescriptor(p[2]) || p[2];
      this.replay.set(p[0], st);
    } else if (m === 'replay_reset' && p.length >= 3) {
      const st = this.replay.get(p[0]) || {};
      st.point = p[2];
      // A reset reloads the series; drop any prefetched block and start over.
      if (st.cache) st.cache.clear();
      st.prefetch = null;
      // Store-driven replay (Task 5): the point moves onto the stored series
      // and the chart's series is re-cut to the visible window (#1330 â€” the
      // bars are actually cut at the point). When the chart-side series is
      // already known, the reply pair is answered here and the feed never
      // sees the reset, so nothing is refetched; otherwise the reset is
      // forwarded and the feed's trimmed reload teaches us the series key â€”
      // steps still run off the store either way.
      if (this.replayFromStore && this.replayStore && st.symbol && st.res
          && typeof p[2] === 'number' && typeof clientSend === 'function') {
        // The chart series may not have been visible yet when replay_add_series
        // ran. Retry the lookup now, so this reset can be answered from the
        // store instead of being forwarded into a feed reload.
        if ((!st.seriesKey || !st.dataSession) && typeof this.findChartSeries === 'function') {
          const found = this.findChartSeries(st.symbol, st.res);
          if (found) {
            st.seriesKey = found.seriesKey;
            st.dataSession = found.session;
            this.log('AGG replay bind on reset session=' + p[0] + ' data=' + found.session +
              ' series=' + found.seriesKey + ' res=' + st.res);
          }
        }
        try {
          this.replayStore.start(p[0], { symbol: st.symbol, tf: st.res, point: p[2] });
        } catch (e) {
          this.log('AGG replay store start failed: ' + (e && e.message));
        }
        st.cache = new Map();
        st.prefetch = null;
        st.prefetching = false;
        st.storeEnded = false;
        this.replay.set(p[0], st);
        if (this.replayTargets(st).length) {
          // Reference order (`_reset`): replay_ok, replay_point, then the
          // chart series reload. The reload is stamped with the version the
          // chart is actually showing (`chartVersion`), never with the turn id:
          // a node whose `t` names no series version is discarded by the client.
          clientSend({ m: 'replay_ok', p: [p[0], p[1]] });
          clientSend({ m: 'replay_point', p: [p[0], p[2]] });
          if (st.chartVersion != null) {
            this.paintReplayTargets(st, p[0], st.chartVersion, clientSend, true);
          }
          return null;
        }
      }
      if (st.prefetching) {
        // A background prefetch reload is in flight. Forwarding this reset now
        // would interleave two reloads; hold it and replay it once the
        // prefetch completes (or when the watchdog releases it).
        st.pendingReset = {
          at: Date.now(),
          msg: { m: 'replay_reset', p: [p[0], p[1], p[2]] },
        };
        this.replay.set(p[0], st);
        return null;
      }
      st.prefetching = false;
      this.replay.set(p[0], st);
    } else if (m === 'replay_step' && p.length >= 3) {
      const st = this.replay.get(p[0]);
      const now = Math.floor(Date.now() / 1000);
      if (st && st.resSec > 0 && st.resSec < 86400 && typeof st.point === 'number' &&
          typeof p[2] === 'number') {
        // Store-driven steps: advance the stored cursor and re-cut the window
        // here. Forwarding the step as a reset hands it back to the feed's
        // replay backend, which refuses intraday and leaves the chart frozen
        // at the selected point.
        if (this.replayFromStore && this.replayStore && this.replayTargets(st).length &&
            typeof clientSend === 'function') {
          const want = Math.max(1, Math.floor(p[2]));
          let moved = 0;
          let lastPoint = st.point;
          for (let i = 0; i < want; i++) {
            const s = this.replayStore.step(p[0]);
            if (!s) break;
            moved++;
            lastPoint = s.bar.t;
          }
          if (moved > 0) {
            st.point = lastPoint;
            this.replay.set(p[0], st);
            clientSend({ m: 'replay_ok', p: [p[0], p[1]] });
            clientSend({ m: 'replay_point', p: [p[0], lastPoint] });
            if (st.chartVersion != null) {
              this.paintReplayTargets(st, p[0], st.chartVersion, clientSend, true);
            }
            this.log('AGG replay_step local session=' + p[0] + ' moved=' + moved +
              ' res=' + st.res + ' point=' + lastPoint);
            return null;
          }
          this.log('AGG replay_step end-of-store session=' + p[0] + ' point=' + st.point);
        }
        const nextPoint = st.point + p[2] * st.resSec;
        if (nextPoint <= now) {
          st.point = nextPoint;
          this.log('AGG replay_step->reset session=' + p[0] + ' count=' + p[2] +
            ' res=' + st.res + ' newPoint=' + nextPoint);
          return { m: 'replay_reset', p: [p[0], p[1], nextPoint] };
        }
        // At/after "now": no future bars exist, so leave the step to the feed,
        // which refuses it and is converted to a harmless replay_ok.
        this.log('AGG replay_step at end-of-data session=' + p[0] + ' nextPoint=' + nextPoint + ' now=' + now);
      }
    }

    return barsetHead ? [barsetHead, obj] : obj;
  }

  // --- Bar store write-through (data engine) --------------------------------
  // Every bar the feed sends â€” history load, live `du` tick, replay prefetch,
  // scroll-back page â€” lands in the store raw and at the resolution actually
  // served (the base resolution for custom intervals, before folding), keyed
  // by the chart's own ticker string. Store failures are logged, never fatal:
  // a persistence problem must not break the chart path.
  ingest(session, objects) {
    if (!this.store || !this.writethrough) return;
    if (!objects || typeof objects !== 'object') return;
    const sess = String(session);
    for (const seriesKey of Object.keys(objects)) {
      const node = objects[seriesKey];
      if (!node || !Array.isArray(node.s) || !node.s.length) continue;
      const k = this.key(sess, seriesKey);
      const meta = this.upstreamMeta.get(k);
      if (!meta || !meta.upstream) continue; // resolution unknown: do not guess
      const symK = this.seriesSymbolKey.get(k);
      if (!symK) continue;
      const ticker = tickerOfDescriptor(this.symbolOf.get(symK));
      if (!ticker) continue;
      const tf = String(meta.upstream);
      const rows = [];
      for (const e of node.s) {
        const v = e && e.v;
        if (!Array.isArray(v)) continue;
        if (typeof v[0] !== 'number' || !Number.isFinite(v[0])) continue;
        if (typeof v[1] !== 'number' || typeof v[2] !== 'number'
            || typeof v[3] !== 'number' || typeof v[4] !== 'number') continue;
        rows.push({
          t: Math.round(v[0]), o: v[1], h: v[2], l: v[3], c: v[4],
          v: typeof v[5] === 'number' ? v[5] : 0,
        });
      }
      if (process.env.TV_INGEST_TRACE) {
        const step = rows.length > 1 ? rows[1].t - rows[0].t : 0;
        this.log('INGEST sess=' + sess + ' key=' + seriesKey + ' tf=' + tf + ' n=' + rows.length
          + ' t0=' + (rows[0] && rows[0].t) + ' t1=' + (rows[rows.length - 1] && rows[rows.length - 1].t)
          + ' step=' + step + ' symKey=' + symK + ' ticker=' + ticker);
      }
      // Guard: a batch can still carry the PREVIOUS resolution's bars when a
      // series is re-created or modified right as the resolution changes (the
      // series key is reused, so upstreamMeta already says the new tf while the
      // payload is still the old one). Storing those bars mixes granularities
      // under one (symbol, tf) key and every store-backed read then serves the
      // wrong candles. Derive the batch's real spacing and refuse the write when
      // it contradicts the claimed timeframe; the correct batch follows.
      const claimSec = tfSeconds(tf);
      const modal = modalStep(rows);
      if (claimSec && modal && modal.dominant >= 0.8 && modal.step > 0
          && (modal.step % claimSec !== 0 || modal.step / claimSec >= 2)) {
        this.log('INGEST reject wrong-resolution batch sess=' + sess + ' key=' + seriesKey
          + ' claimed=' + tf + ' step=' + modal.step + ' n=' + rows.length + ' ticker=' + ticker);
        continue;
      }
      if (!rows.length) continue;
      try {
        this.store.upsert(rows.map((r) => ({
          symbol: ticker, tf: tf, t: r.t, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v, src: 'tv',
        })));
      } catch (err) {
        this.log('AGG store upsert failed: ' + (err && err.message));
        continue;
      }
      if (this.onBars) {
        try { this.onBars(ticker, tf, rows); } catch { /* subscriber error, not ours */ }
      }
    }
  }

  // --- Store-driven replay (data engine, Task 5) -----------------------------
  // Serve the chart's series during replay from the store: the visible window
  // (t <= point), bounded to the requested count from the right. Same load
  // chain as the store load, with completion marked 'replay' (what the feed
  // reports for a replay window); the feed's own reload is swallowed and its
  // live deltas are already deleted for replay series, so the window stays
  // exactly what the store served. Returns true when the store answered.
  // Find the chart-side series identity (data session + series key) that the
  // replay cursor must re-cut. `replay_add_series` names the symbol and the
  // timeframe but not the chart's own series key; without it every reset
  // falls through to the feed, which refuses intraday replay and leaves the
  // chart frozen at the selected point.
  findChartSeries(symbol, tf) {
    const want = tickerOfDescriptor(String(symbol || '')) || String(symbol || '');
    const wantTf = String(tf || '');
    if (!want || !wantTf) return null;
    let best = null;
    for (const [k, meta] of this.upstreamMeta) {
      if (!meta) continue;
      const bar = k.indexOf('|');
      if (bar < 0) continue;
      if (String(meta.ticker || '') !== want) continue;
      if (String(meta.requested || '') !== wantTf) continue;
      // A store-served window is the one the replay will re-cut; prefer it.
      const score = meta.storeServed ? 2 : 1;
      if (!best || score >= best.score) {
        best = { session: k.slice(0, bar), seriesKey: k.slice(bar + 1), score: score };
      }
    }
    return best;
  }

  // Which replay session, if any, owns this series. The client opens an extra
  // series per replay with a descriptor that carries the session id
  // (`{"replay":"rs_...","symbol":{...}}`); that descriptor names its owner
  // directly. The chart's own series carries a plain symbol, so it is matched
  // through the session's bound target instead. Returns null for every live
  // series, which keeps the non-replay path untouched.
  replaySidOf(session, seriesKey, symbolKey) {
    const sess = String(session);
    const desc = this.symbolOf.get(this.key(sess, symbolKey || seriesKey));
    if (typeof desc === 'string') {
      const parsed = parseSymbolDescriptor(desc);
      const sid = parsed && parsed.replay;
      if (typeof sid === 'string' && sid) {
        const st = this.replay.get(sid);
        if (st && typeof st.point === 'number') return sid;
      }
    }
    for (const [sid, st] of this.replay) {
      if (!st || typeof st.point !== 'number') continue;
      if (st.targets && st.targets.has(sess + '|' + seriesKey)) return sid;
      if (st.seriesKey === seriesKey && st.dataSession === sess) return sid;
    }
    return null;
  }

  // Every chart series a replay session has painted, so a reset/step re-cuts
  // all of them (a second chart on the same replay included), not just the
  // one that loaded last.
  rememberReplayTarget(st, session, seriesKey, count, version) {
    if (!st.targets) st.targets = new Map();
    const key = String(session) + '|' + seriesKey;
    const prev = st.targets.get(key);
    const n = (typeof count === 'number' && count > 0) ? count : (prev ? prev.count : 0);
    st.targets.set(key, {
      session: String(session), seriesKey: seriesKey, count: n,
      // Keep the client's own series version so a window pushed from
      // `replay_add_series` (no chart reload follows) ends the load with the
      // version the chart is actually showing.
      version: version != null ? version : (prev ? prev.version : null),
    });
  }

  // Drop a replay session completely. Leaving replay must hand the chart back
  // to the live feed, which means the swallow entries for the series the replay
  // painted have to go too: they exist to hide the feed's duplicate reply to a
  // store-served window, and a replay that ends within that window would
  // otherwise swallow the live reload and stay frozen at the replay point.
  endReplay(sid, reason, clientSend) {
    const st = this.replay.get(sid);
    this.abortPrefetch(sid);
    let targets = 0;
    if (st) {
      for (const t of this.replayTargets(st)) {
        targets++;
        this.storeSwallow.delete(this.key(t.session, t.seriesKey));
      }
      if (st.dataSession && st.seriesKey) {
        this.storeSwallow.delete(this.key(st.dataSession, st.seriesKey));
      }
    }
    if (this.replayStore) {
      try { this.replayStore.stop(sid); } catch (e) { /* ignore */ }
    }
    this.replay.delete(sid);
    if (this.activeReplay === sid) this.activeReplay = null;
    this.log('AGG replay ' + reason + ' session=' + sid + ' painted=' + targets + ' known=' + !!st);
    // Leaving replay must land on the live edge. The real feed answers
    // `replay_delete_session` with nothing and then streams live `du` bars on
    // the chart series under a new version; the client reads that as "replay
    // over" and jumps to now. The feed's own post-replay reload arrives empty,
    // so the chart keeps the replay window and the viewport never moves until
    // the user changes symbol. Serve the live tail here instead.
    if (st && reason === 'delete') this.resumeLive(st, clientSend);
    return !!st;
  }

  // Repaint a series that just left replay with the live-edge window from the
  // store, completed as `streaming` (not `replay`). That completion status is
  // what clears the client's replay state; the bars are what move the chart to
  // the current candle.
  resumeLive(st, clientSend) {
    if (!st || !this.store || !this.aggFromStore || typeof clientSend !== 'function') return 0;
    const ticker = tickerOfDescriptor(st.symbol);
    const r = parseResolution(st.res);
    if (!ticker || !r || !(r.periodSec > 0)) return 0;
    const nowSec = Math.floor(Date.now() / 1000);
    // Same data source the replay used: the investing twin when it is deeper.
    let srcTicker = ticker;
    try {
      if (this.replayStore && typeof this.replayStore.source === 'function') {
        const s = this.replayStore.source(ticker, r.raw);
        if (s && s.src) srcTicker = s.src;
      }
    } catch (e) { /* keep the chart ticker */ }
    const targets = this.replayTargets(st);
    let painted = 0;
    for (const t of targets) {
      const count = Math.max(300, t.count || 0);
      const fromT = nowSec - Math.ceil(count * r.periodSec) - 2 * 86400;
      let rows;
      try { rows = aggregateFromStore(this.store, srcTicker, r.raw, fromT, nowSec + r.periodSec); }
      catch (e) { this.log('AGG resume live failed: ' + (e && e.message)); continue; }
      if (!Array.isArray(rows) || !rows.length) continue;
      if (rows.length > count) rows = rows.slice(rows.length - count);
      const ver = st.chartVersion || st.version || 's1';
      const s = rows.map((b, i) => ({ i: i, v: [b.t, b.o, b.h, b.l, b.c, b.v] }));
      const stamp = () => ({ t: Math.floor(Date.now() / 1000), t_ms: Date.now() });
      clientSend({ m: 'series_loading', p: [t.session, t.seriesKey, ver], ...stamp() });
      clientSend({
        m: 'timescale_update',
        p: [t.session, { [t.seriesKey]: { s: [], ns: { d: '', indexes: [] }, t: ver } },
          { index: 0, zoffset: 0, changes: [], marks: [], index_diff: [], last_session_switches: {} }],
        ...stamp(),
      });
      clientSend({
        m: 'timescale_update',
        p: [t.session, {
          [t.seriesKey]: {
            s: s,
            ns: { d: '', indexes: [] },
            t: ver,
            lbs: { bar_close_time: rows[rows.length - 1].t + r.periodSec },
          },
        }, {
          index: 0, zoffset: 0, changes: rows.map((b) => b.t),
          marks: barsetMarks(rows, 0), index_diff: [], last_session_switches: {},
        }],
        ...stamp(),
      });
      clientSend({ m: 'series_completed', p: [t.session, t.seriesKey, 'streaming', ver, { rt_update_period: 1 }], ...stamp() });
      this.storeSwallow.set(this.key(t.session, t.seriesKey), { until: Date.now() + 15000, updates: 2, loading: 2 });
      this.log('AGG replay resume-live ' + t.seriesKey + ' ' + ticker + ' res=' + r.raw +
        ' bars=' + rows.length + ' v=' + ver);
      painted++;
    }
    return painted;
  }

  replayTargets(st) {
    const out = [];
    if (st && st.targets) for (const t of st.targets.values()) out.push(t);
    if (st && !out.length && st.dataSession && st.seriesKey) {
      out.push({ session: st.dataSession, seriesKey: st.seriesKey, count: 0 });
    }
    return out;
  }

  // Re-cut every series the replay has painted. `allowEmpty` closes a series
  // the store cannot cover with a terminal empty window instead of leaving a
  // half-painted chart waiting on a feed reply.
  paintReplayTargets(st, sid, version, clientSend, allowEmpty) {
    let painted = 0;
    for (const t of this.replayTargets(st)) {
      const ver = t.version != null ? t.version : version;
      if (this.synthesizeReplayWindow(t.session, t.seriesKey, ver, t.count, clientSend, sid, st && st.res)) {
        painted++;
      } else if (allowEmpty) {
        this.sendEmptyReplayWindow(t.session, t.seriesKey, ver, sid, clientSend);
        painted++;
      }
    }
    return painted;
  }

  // The store has no bars at the replay point for this series. The feed cannot
  // answer that load either, so close it locally with a terminal empty window:
  // the chart shows "no data" at the point instead of spinning until the
  // provider's replay history times out.
  sendEmptyReplayWindow(session, seriesKey, version, sid, clientSend) {
    const rst = sid ? this.replay.get(sid) : null;
    if (!rst || typeof rst.point !== 'number' || typeof clientSend !== 'function') return false;
    const ver = version != null ? version : 's1';
    rst.version = ver;
    this.log('AGG replay empty window ' + seriesKey + ' res=' + rst.res +
      ' point=' + rst.point + ' (store has no bars, feed not asked)');
    const stamp = () => ({ t: Math.floor(Date.now() / 1000), t_ms: Date.now() });
    clientSend({ m: 'series_loading', p: [session, seriesKey, ver], ...stamp() });
    clientSend({
      m: 'timescale_update',
      p: [session, { [seriesKey]: { s: [], ns: { d: '', indexes: [] }, t: ver } },
        { index: 0, zoffset: 0, changes: [], marks: [], index_diff: [], last_session_switches: {} }],
      ...stamp(),
    });
    clientSend({ m: 'series_completed', p: [session, seriesKey, 'replay', ver, { rt_update_period: 0 }], ...stamp() });
    return true;
  }

  synthesizeReplayWindow(session, seriesKey, version, count, clientSend, sid, requestedTf) {
    if (!this.replayFromStore || !this.replayStore || typeof clientSend !== 'function') return false;
    const rsid = sid || this.activeReplay;
    const rst = rsid ? this.replay.get(rsid) : null;
    if (!rst || typeof rst.point !== 'number') return false;
    // The chart's series load is authoritative for the timeframe. The client
    // changes resolution without always sending `replay_add_series` (the return
    // to an already-visited timeframe sends only the series load), so serving
    // from the cursor's stored tf handed 60m bricks to a 5m series and broke
    // the chart. Re-target the cursor to the requested resolution first.
    if (requestedTf && typeof requestedTf === 'string' && requestedTf !== rst.res) {
      try { this.replayStore.setTf(rsid, requestedTf); } catch (e) { /* ignore */ }
      rst.res = requestedTf;
      const rr = parseResolution(requestedTf);
      if (rr) rst.resSec = rr.periodSec;
      this.log('AGG replay serve-tf session=' + rsid + ' res=' + requestedTf);
    }
    let rows;
    try {
      rows = this.replayStore.visible(rsid);
    } catch (e) {
      return false;
    }
    if (!Array.isArray(rows) || !rows.length) return false;
    // Back history matters for replay: the chart asks for its usual count
    // (300), which left only a few hours behind the point. Serve at least one
    // full investing page deep so Forward/Back and scroll-back have real bars.
    const floor = Number(process.env.REPLAY_WINDOW_MIN || 5000);
    const want = Math.max(typeof count === 'number' && count > 0 ? count : 0, floor);
    if (rows.length > want) rows = rows.slice(rows.length - want);
    const srcStat = (() => { try { return this.replayStore.stats(rsid) || {}; } catch (e) { return {}; } })();
    // learn the chart-side series identity for the step deltas
    rst.seriesKey = seriesKey;
    rst.dataSession = session;
    this.rememberReplayTarget(rst, session, seriesKey, rows.length, version);
    rst.clientIndex = rows.length - 1;
    const ver = version != null ? version : 's1';
    rst.version = ver;
    rst.chartVersion = ver;
    const s = [];
    for (let i = 0; i < rows.length; i++) {
      const b = rows[i];
      s.push({ i: i, v: [b.t, b.o, b.h, b.l, b.c, b.v] });
    }
    // The real feed stamps every series node with its turnaround (`t`) and a
    // nonseries descriptor (`ns`), and every message with server time. The
    // client routes a timescale_update to the series version named in the node;
    // an unstamped node is ignored and the chart stays at size 0.
    const stamp = () => ({ t: Math.floor(Date.now() / 1000), t_ms: Date.now() });
    const periodSec = rst.resSec > 0 ? rst.resSec : 0;
    const lastClose = periodSec > 0 ? rows[rows.length - 1].t + periodSec : undefined;
    clientSend({ m: 'series_loading', p: [session, seriesKey, ver], ...stamp() });
    clientSend({
      m: 'timescale_update',
      p: [session, { [seriesKey]: { s: [], ns: { d: '', indexes: [] }, t: ver } },
        { index: 0, zoffset: 0, changes: [], marks: [], index_diff: [], last_session_switches: {} }],
      ...stamp(),
    });
    clientSend({
      m: 'timescale_update',
      p: [session, {
        [seriesKey]: {
          s: s,
          ns: { d: '', indexes: [] },
          t: ver,
          ...(lastClose !== undefined ? { lbs: { bar_close_time: lastClose } } : {}),
        },
      }, {
        index: 0, zoffset: 0, changes: rows.map((b) => b.t),
        marks: barsetMarks(rows, 0), index_diff: [], last_session_switches: {},
      }],
      ...stamp(),
    });
    clientSend({ m: 'series_completed', p: [session, seriesKey, 'replay', ver, { rt_update_period: 0 }], ...stamp() });
    this.storeSwallow.set(this.key(session, seriesKey), { until: Date.now() + 15000, updates: 2, loading: 2 });
    this.log('AGG replay window ' + seriesKey + ' res=' + rst.res + ' point=' + rst.point +
      ' bars=' + rows.length + ' src=' + (srcStat.src || rst.symbol || '?'));
    return true;
  }

  // --- Store-backed history load (data engine, Task 4) ----------------------
  // Answer a series' history window from the bar store. Emits the same chain
  // the investing feed answers with (loading -> empty reset -> bars ->
  // completed, the shapes the chart already renders) so the store's bars draw
  // exactly like the feed's; the create/modify still goes to the socket, so
  // the live tail keeps streaming and the write-through keeps ingesting. The
  // feed's own duplicate load reply is swallowed briefly in onServerMessage.
  // Returns true when the store answered.
  tryStoreLoad(session, seriesKey, symbolKey, p, r, count, clientSend) {
    if (!this.store || !this.aggFromStore || typeof clientSend !== 'function') return false;
    if (!r || !(r.periodSec > 0)) return false;
    const k = this.key(session, seriesKey);
    if (this.barset && this.barset.has(k)) return false;
    // Intraday replay reconfigures series windows itself; leave it alone.
    if (this.activeReplaySession()) return false;
    const ticker = tickerOfDescriptor(this.symbolOf.get(symbolKey));
    if (!ticker) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    const fromT = nowSec - Math.ceil(count * r.periodSec) - 2 * 86400;
    let rows;
    try {
      rows = aggregateFromStore(this.store, ticker, r.raw, fromT, nowSec + r.periodSec);
    } catch (e) {
      this.log('AGG store load failed: ' + (e && e.message));
      return false;
    }
    if (!Array.isArray(rows) || !rows.length) return false;
    // The window must reach the live edge: a stale store would end the
    // synthesized history early and the feed's live deltas would then land
    // on the wrong candles (the exact bug class this round exists to end).
    if (nowSec - rows[rows.length - 1].t > r.periodSec + 60) return false;
    if (rows.length < count) return false; // not enough history stored yet
    if (rows.length > count) rows = rows.slice(rows.length - count);
    const version = p && p.length >= 3 && p[2] != null ? p[2] : 's1';
    const s = [];
    for (let i = 0; i < rows.length; i++) {
      const b = rows[i];
      s.push({ i: i, v: [b.t, b.o, b.h, b.l, b.c, b.v] });
    }
    clientSend({ m: 'series_loading', p: [session, seriesKey, version] });
    if (this.trace) this.log('TRACE SYNTH load ' + seriesKey + ' n=' + rows.length + ' v=' + version + ' sess=' + session);
    // Reset first: a modify reuses the series key, and the previous series'
    // tail would otherwise survive and mix two windows' prices.
    clientSend({ m: 'timescale_update', p: [session, { [seriesKey]: { s: [] } }, { index: 0, zoffset: 0, changes: [], marks: [], index_diff: [] }] });
    clientSend({
      m: 'timescale_update',
      p: [session, { [seriesKey]: { s: s } }, {
        index: 0, zoffset: 0, changes: rows.map((b) => b.t),
        marks: barsetMarks(rows, 0), index_diff: [], clear: false,
      }],
    });
    clientSend({ m: 'series_completed', p: [session, seriesKey, 'streaming', version] });
    const meta = this.upstreamMeta.get(k);
    if (meta) {
      meta.storeServed = true;
      meta.ticker = ticker;
      meta.requested = r.raw;
      meta.periodSec = r.periodSec;
      meta.turnaround = version;
      meta.storeFirstIdx = 0;
      meta.storeZoffset = 0;
      meta.storeFirstT = rows[0].t;
      meta.storeLastIdx = rows.length - 1;
      meta.storeLastT = rows[rows.length - 1].t;
      meta.tickNextIdx = rows.length;
      meta.tickNextT = rows[rows.length - 1].t + r.periodSec;
    }
    this.storeSwallow.set(k, { until: Date.now() + 15000, updates: 2, loading: 2 });
    this.log('AGG store load ' + seriesKey + ' ' + ticker + ' res=' + r.raw + ' bars=' + rows.length);
    return true;
  }

  // Scroll-back (request_more_data) for a store-served series: prepend older
  // rows at negative indexes exactly like the investing feed's pager, so the
  // chart grows history to the left without a socket round-trip.
  tryStoreMore(session, seriesKey, count, clientSend) {
    if (!this.store || !this.aggFromStore || typeof clientSend !== 'function') return false;
    const k = this.key(session, seriesKey);
    const meta = this.upstreamMeta.get(k);
    if (!meta || !meta.storeServed || !meta.storeFirstT || !(meta.periodSec > 0)) return false;
    if (this.series.has(k)) return false; // custom folding keeps the wire path
    const want = typeof count === 'number' && count > 0 ? count : 300;
    const fromT = meta.storeFirstT - Math.ceil(want * meta.periodSec) - 2 * 86400;
    let rows;
    try {
      rows = aggregateFromStore(this.store, meta.ticker, meta.requested, fromT, meta.storeFirstT - 1);
    } catch (e) {
      return false;
    }
    if (!Array.isArray(rows) || !rows.length) return false;
    if (rows.length > want) rows = rows.slice(rows.length - want);
    const N = rows.length;
    const firstIndex = (meta.storeFirstIdx || 0) - N;
    const zoffset = (meta.storeZoffset || 0) + N;
    const s = [];
    for (let j = 0; j < N; j++) {
      const b = rows[j];
      s.push({ i: firstIndex + j, v: [b.t, b.o, b.h, b.l, b.c, b.v] });
    }
    const turn = meta.turnaround || 's1';
    clientSend({ m: 'series_loading', p: [session, seriesKey, turn] });
    clientSend({
      m: 'timescale_update',
      p: [session, { [seriesKey]: { s: s } }, {
        index: firstIndex, zoffset: zoffset, changes: rows.map((b) => b.t),
        marks: barsetMarks(rows, firstIndex), index_diff: [], clear: false,
      }],
    });
    clientSend({ m: 'series_completed', p: [session, seriesKey, 'streaming', turn, { rt_update_period: null }] });
    clientSend({ m: 'timescale_completed', p: [true] });
    meta.storeFirstIdx = firstIndex;
    meta.storeZoffset = zoffset;
    meta.storeFirstT = rows[0].t;
    this.storeSwallow.set(k, { until: Date.now() + 15000, updates: 2, loading: 2 });
    this.log('AGG store more ' + seriesKey + ' +' + N + ' first=' + rows[0].t);
    return true;
  }

  onServerMessage(obj) {
    if (!obj || !obj.m) return [obj];
    const m = obj.m;
    const p = obj.p;
    if (!Array.isArray(p)) return [obj];

    if (this.trace && m.lastIndexOf('replay_', 0) === 0) {
      this.log('TRACE SRVREPLAY ' + m + ' ' + JSON.stringify(p).slice(0, 400));
    }
    if (this.trace && /study|error|critical|permission|access/i.test(m)) {
      this.log('TRACE SRVSTUDY ' + m + ' ' + JSON.stringify(p).slice(0, 900));
    }

    // Bar store write-through runs on the raw objects, before the bar-set and
    // folding rewrites, so the store keeps the base-resolution bars the feed
    // actually sent.
    if ((m === 'timescale_update' || m === 'du') && p.length >= 2 && p[1] && typeof p[1] === 'object') {
      this.ingest(p[0], p[1]);
    }

    // --- store-served series: swallow the feed's duplicate load reply -------
    // The store already answered this series' history (tryStoreLoad); the
    // feed's own window would overwrite it with a possibly different span.
    // Its live tail flows on: the swallow self-expires (the feed's
    // series_completed clears it once the reply was actually swallowed; a 15 s timeout is the fallback for a feed that never answers).
    if (m === 'series_loading' && p.length >= 2 && typeof p[1] === 'string') {
      const swk = this.key(p[0], p[1]);
      const sw = this.storeSwallow.get(swk);
      if (this.trace) {
        this.log('TRACE swallow probe loading ' + p[1] + ' found=' + !!sw +
          (sw ? ' age=' + (Date.now() - (sw.until - 15000)) + ' loading=' + sw.loading : ''));
      }
      if (sw && Date.now() <= sw.until && sw.loading > 0) {
        sw.loading--;
        this.log('AGG swallow series_loading ' + p[1]);
        return [];
      }
    } else if (m === 'series_completed' && p.length >= 2 && typeof p[1] === 'string') {
      const swc = this.storeSwallow.get(this.key(p[0], p[1]));
      // Only drop the window once both the load reply and its completion were
      // actually swallowed. A slow feed can answer after the chart has already
      // drawn the store window; dropping the guard on the completion alone
      // would then let a second, differently spanned load through.
      if (swc && swc.loading <= 0 && swc.updates <= 0) {
        this.storeSwallow.delete(this.key(p[0], p[1]));
        this.log('AGG swallow ends ' + p[1]);
      }
    } else if (m === 'timescale_update' && p.length >= 2 && p[1] && typeof p[1] === 'object') {
      let swallowed = 0;
      for (const key of Object.keys(p[1])) {
        const node = p[1][key];
        // Only a full history window is a duplicate of what the store sent.
        // A one-bar series node is a live update and must always reach the
        // chart (holding it back would freeze the current candle).
        if (!node || !Array.isArray(node.s) || node.s.length < 2) continue;
        const swk = this.key(p[0], key);
        const sw = this.storeSwallow.get(swk);
        if (!sw) continue;
        if (Date.now() > sw.until) { this.storeSwallow.delete(swk); continue; }
        if (sw.updates > 0) { sw.updates--; delete p[1][key]; swallowed++; }
      }
      if (swallowed && !Object.keys(p[1]).length) {
        this.log('AGG swallow load reply ' + m + ' session=' + p[0]);
        return [];
      }
    }

    // While a prefetch is in flight, the feed's replay replies and the replay
    // series reload belong to the prefetch, not to the chart: capture the bars
    // and swallow the messages.
    const prefetchState = () => {
      const sid = this.activeReplay;
      const st = sid ? this.replay.get(sid) : null;
      return st && st.prefetching ? st : null;
    };

    if (m === 'replay_point') {
      const st = this.replay.get(p[0]);
      if (st) {
        if (st.prefetching) return [];
        // For an intraday replay we drive ourselves, only the confirmation of
        // the client's own selection may pass. The feed also reports the point
        // it parked at for the background prefetch; forwarding that would yank
        // the chart to the live edge.
        if (st.resSec > 0 && st.resSec < 86400 && typeof st.point === 'number' &&
            Math.abs(p[1] - st.point) > st.resSec) {
          this.log('AGG drop stray replay_point session=' + p[0] + ' feed=' + p[1] + ' ours=' + st.point);
          return [];
        }
        st.point = p[1];
      }
      return [obj];
    }

    if (m === 'replay_ok' || m === 'replay_error') {
      const st = this.replay.get(p[0]);
      if (st && st.prefetching && st.prefetch && p[1] === st.prefetch.turn) {
        if (m === 'replay_error') {
          this.log('AGG prefetch failed reason=' + p[2]);
          st.prefetching = false;
          st.prefetch = null;
        }
        return [];
      }
    }

    // Resolutions belong to the load we are shadowing, not to the chart.
    if (m === 'replay_resolutions') {
      if (prefetchState()) return [];
    }

    // End of data. For an intraday replay we drive locally, the feed reports
    // end-of-data as soon as a prefetch reset parks its own point at the live
    // edge, which has nothing to do with the chart's point. Forwarding it made
    // the client stop replay and jump back to realtime. Swallow it for tracked
    // intraday sessions; the proxy synthesizes one only when the local cache
    // truly reaches the live edge. Daily+ keeps the feed's native signal.
    if (m === 'replay_data_end') {
      const st = this.replay.get(p[0]);
      if (st && st.resSec > 0 && st.resSec < 86400) {
        this.log('AGG drop replay_data_end session=' + p[0]);
        return [];
      }
    }

    // The free feed's replay backend gates intraday series with
    // `replay_error: intraday_not_permitted`, so the client's replay manager
    // never obtains a data reference and cannot step forward. The feed still
    // trims the chart's own series to the replay point, so report the add as
    // accepted and let reset/step drive the trims.
    if (m === 'replay_error' && p[2] === 'intraday_not_permitted') {
      const st = this.replay.get(p[0]);
      if (st && st.ackedAdd === p[1]) {
        this.log('AGG drop duplicate replay_error ack turn=' + p[1]);
        return [];
      }
      this.log('AGG convert replay_error intraday_not_permitted -> replay_ok turn=' + p[1]);
      // The acceptance alone is not enough: the client's replay manager only
      // finishes switching a model into replay once the session has reported
      // its resolution set. A real daily+ replay gets this reply from the
      // feed; an intraday replay never does, which left the toolbar's Play and
      // Forward buttons permanently disabled. Report the set ourselves: the
      // requested resolution is the base, and one minute is the finest the
      // store reliably holds.
      return [
        { m: 'replay_ok', p: [p[0], p[1]] },
        { m: 'replay_resolutions', p: [p[0], (st && st.res) || '', '1'] },
      ];
    }

    // An intraday replay never registers a series, so removing one the client
    // never managed to add answers `no_series`. Expected here; the client logs
    // it as an error ("Unknown error reason for add/remove series") when the
    // chart changes resolution during replay.
    if (m === 'replay_error' && p[2] === 'no_series') {
      const st = this.replay.get(p[0]);
      if (st && st.resSec > 0 && st.resSec < 86400) {
        this.log('AGG convert replay_error no_series -> replay_ok turn=' + p[1]);
        return [{ m: 'replay_ok', p: [p[0], p[1]] }];
      }
    }

    if (m === 'series_error') {
      const seriesKey = p[1];
      const reason = p[3];
      // Only swallow the refusal for a resolution we actually re-served (a
      // custom minute interval). Seconds/ticks and anything else must reach the
      // client so its normal plan-restricted fallback can revert the interval;
      // swallowing those would leave the chart waiting on data forever.
      let owned = false;
      for (const k of this.series.keys()) { if (k.endsWith('|' + seriesKey)) { owned = true; break; } }
      this.log('SRV series_error ' + seriesKey + ' reason=' + reason + ' owned=' + owned);
      if (owned && (reason === 'custom_resolution' || reason === 'resolution_not_entitled')) {
        this.log('AGG suppress series_error ' + seriesKey + ' reason=' + reason);
        return [];
      }
      return [obj];
    }
    if (m === 'series_loading' && p.length >= 3) {
      const st = prefetchState();
      if (st && p[1] === st.seriesKey) return [];
      // Never re-bind the active replay's data session from a load: a chart
      // reload after leaving replay reuses this message, and rebinding made a
      // stale session clip the live series past its old point (chart frozen at
      // the replay point, no streaming). Ownership comes from the session's
      // targets and its symbol descriptor instead.
      this.log('SRV series_loading ' + p[1] + ' v=' + p[2]);
      return [obj];
    }
    if (m === 'series_completed') {
      this.log('SRV series_completed ' + p[1] + ' v=' + p[2]);
      // A prefetch reply may complete as `replay` or, when its target reached
      // the live edge and the feed keeps streaming, as `streaming`. Both end the
      // prefetch; anything else would leave the session stuck swallowing every
      // later chart update.
      const pf = prefetchState();
      if (pf && p[1] === pf.seriesKey) {
        pf.prefetching = false;
        if (pf.prefetch) pf.prefetch.ready = true;
        this.log('AGG prefetch complete series=' + p[1] + ' cached=' + pf.cache.size + ' v=' + p[2]);
        return [];
      }
      if (p[2] === 'replay') {
        // The feed answered a replay-tagged load: that series belongs to the
        // active replay, so remember it as a target. Only a replay completion
        // may bind this way; a plain live load after replay must not (that is
        // what kept a stale session clipping the chart).
        const sid = this.activeReplay;
        const active = sid ? this.replay.get(sid) : null;
        if (active) {
          if (!active.seriesKey) active.seriesKey = p[1];
          if (!active.dataSession) active.dataSession = p[0];
          this.rememberReplayTarget(active, p[0], p[1], 0);
        }
      }
      return [obj];
    }

    // --- Bar-set synthesis (Renko): rewrite the plain OHLC series as bricks.
    if (this.barsetEnabled && (m === 'timescale_update' || m === 'du') && p.length >= 2) {
      const bsSession = p[0];
      const bsObjects = p[1];
      let bsTouched = false;
      const bsSynth = [];
      if (bsObjects && typeof bsObjects === 'object') {
        for (const bkey of Object.keys(bsObjects)) {
          const bst = this.barset.get(this.key(bsSession, bkey));
          if (!bst) continue;
          bsTouched = true;
          const bnode = bsObjects[bkey];
          if (bnode && Array.isArray(bnode.s)) bst.ingest(bnode.s);
          const all = bst.computeBricks();
          if (m === 'timescale_update') {
            if (bnode && typeof bnode === 'object') {
              bnode.s = all.map((b, i) => ({ i, v: [b.t, b.o, b.h, b.l, b.c, b.v] }));
              if (Array.isArray(bnode.st)) bnode.st = [];
            }
            if (p[2] && typeof p[2] === 'object') {
              const cs = p[2];
              cs.index = 0;
              cs.zoffset = 0;
              cs.changes = all.map((b) => b.t);
              cs.marks = barsetMarks(all, 0);
              delete cs.index_diff;
              delete cs.last_session_switches;
            }
            this.log('AGG barset timescale ' + bkey + ' base=' + bst.baseByTime.size + ' bricks=' + all.length);
            bst.emitted = all.length;
          } else {
            const fresh = all.slice(bst.emitted);
            delete bsObjects[bkey];
            if (fresh.length) {
              bsSynth.push({
                m: 'timescale_update',
                p: [
                  bsSession,
                  { [bkey]: { s: fresh.map((b, j) => ({ i: bst.emitted + j, v: [b.t, b.o, b.h, b.l, b.c, b.v] })) } },
                  { index: bst.emitted, zoffset: 0, changes: fresh.map((b) => b.t), marks: barsetMarks(fresh, bst.emitted) },
                ],
              });
              this.log('AGG barset du +' + fresh.length + ' ' + bkey + ' total=' + all.length);
            }
            bst.emitted = all.length;
          }
        }
      }
      if (bsTouched) {
        if (m === 'du') return bsSynth;
        return [obj];
      }
    }

    if ((m === 'timescale_update' || m === 'du') && p.length >= 2) {
      const session = p[0];
      const objects = p[1];
      if (this.trace && objects && typeof objects === 'object') {
        for (const key of Object.keys(objects)) {
          const n = objects[key];
          if (n && Array.isArray(n.s) && n.s.length) {
            this.log('TRACE RAW ' + m + ' s ' + key + ' n=' + n.s.length + ' idx=' + n.s[0].i + '..' + n.s[n.s.length - 1].i + ' t=' + n.s[0].v[0] + '..' + n.s[n.s.length - 1].v[0] + ' close=' + n.s[n.s.length - 1].v[4]);
          }
        }
        if (m === 'timescale_update' && p[2]) {
          const cs = p[2];
          this.log('TRACE CS-before index=' + cs.index + ' zoffset=' + cs.zoffset + ' changes=' + ((cs.changes || []).length) + ' keys=' + Object.keys(objects).join(',') + ' head=' + JSON.stringify((cs.changes || []).slice(0, 3)) + ' tail=' + JSON.stringify((cs.changes || []).slice(-3)));
        }
      }
      if (objects && typeof objects === 'object') {
        for (const key of Object.keys(objects)) {
          const node = objects[key];
          if (!node || typeof node !== 'object') continue;
          let st = this.series.get(this.key(session, key));
          if (!st) {
            const parent = this.studyParent.get(this.key(session, key));
            if (parent) st = this.series.get(parent);
          }
          if (!st) continue;
          if (Array.isArray(node.s)) node.s = this.aggregateSeries(node.s, st);
          if (Array.isArray(node.st)) node.st = this.aggregateStudies(node.st, st);
          if (this.trace && Array.isArray(node.s) && node.s.length && node.s[0].i >= 0) {
            this.log('TRACE AGG ' + m + ' s ' + key + ' n=' + node.s.length + ' idx=' + node.s[0].i + '..' + node.s[node.s.length - 1].i + ' t=' + node.s[0].v[0] + '..' + node.s[node.s.length - 1].v[0] + ' lastClose=' + node.s[node.s.length - 1].v[4] + ' lastHigh=' + node.s[node.s.length - 1].v[2] + ' lastLow=' + node.s[node.s.length - 1].v[3]);
          }
        }
      }
      // Record every bar the feed sends, per series. A chart loads its recent
      // window before replay starts, so an intraday replay point near the live
      // edge can be stepped straight from this history instead of an extra
      // reload (which the feed may never complete at the edge).
      if (objects && typeof objects === 'object') {
        for (const key of Object.keys(objects)) {
          const node = objects[key];
          if (!node || !Array.isArray(node.s) || !node.s.length) continue;
          const hk = this.key(session, key);
          // Keep a store-served series' future-slot cursor past any real bar the
          // feed delivers, so a later tickmark request cannot re-add a time.
          const hm = this.upstreamMeta.get(hk);
          if (hm && hm.storeServed && hm.periodSec > 0) {
            const lastBar = node.s[node.s.length - 1];
            if (lastBar && Array.isArray(lastBar.v) && typeof lastBar.v[0] === 'number' &&
                lastBar.v[0] >= (hm.tickNextT || 0)) {
              hm.tickNextIdx = (lastBar.i || 0) + 1;
              hm.tickNextT = lastBar.v[0] + hm.periodSec;
            }
          }
          let h = this.history.get(hk);
          if (!h) { h = new Map(); this.history.set(hk, h); }
          for (const e of node.s) {
            if (e && Array.isArray(e.v) && typeof e.v[0] === 'number') h.set(e.v[0], e);
          }
          if (h.size > 8000) {
            const times = Array.from(h.keys()).sort((a, b) => a - b);
            for (let i = 0; i < times.length - 5000; i++) h.delete(times[i]);
          }
        }
      }
      // Track the replay series and cache prefetched bars. Prefetch replies are
      // dropped so the chart never sees the background reload. Match on the
      // chart session too: different charts reuse the same series-key names, and
      // a stray update from another chart must never feed this cache.
      const sid = this.activeReplay;
      const rst = sid ? this.replay.get(sid) : null;
      if (rst && rst.seriesKey && objects && typeof objects === 'object' &&
          (!rst.dataSession || session === rst.dataSession)) {
        const node = objects[rst.seriesKey];
        if (node && Array.isArray(node.s)) {
          if (rst.prefetching) {
            rst.dataSession = rst.dataSession || p[0];
            const lastClosed = Math.floor(Date.now() / 1000) - rst.resSec;
            let added = 0;
            for (const e of node.s) {
              if (!e || !Array.isArray(e.v)) continue;
              if (e.v[0] > rst.point && e.v[0] <= lastClosed) { rst.cache.set(e.v[0], e); added++; }
            }
            this.log('AGG prefetch cache +' + added + ' total=' + rst.cache.size + ' m=' + m);
            return [];
          }
          rst.dataSession = p[0];
          const last = node.s[node.s.length - 1];
          if (last && typeof last.i === 'number' && Array.isArray(last.v) &&
              last.v[0] <= rst.point + rst.resSec) {
            rst.clientIndex = last.i;
          }
        }
      }
      if (m === 'timescale_update' && p[2] && typeof p[2] === 'object') {
        this.transformChangeset(p[2], session, objects);
        if (this.trace) {
          const cs = p[2];
          this.log('TRACE CS-after index=' + cs.index + ' zoffset=' + cs.zoffset + ' changes=' + ((cs.changes || []).length) + ' head=' + JSON.stringify((cs.changes || []).slice(0, 3)) + ' tail=' + JSON.stringify((cs.changes || []).slice(-3)));
        }
      }
      // While an intraday replay is active the chart's series is trimmed to the
      // replay point and advanced by our own synthesized `du` deltas. Live `du`
      // bars for that series from the feed must not bleed in and drag the chart
      // to realtime.
      if (m === 'du') {
        const sid = this.activeReplay;
        const rst = sid ? this.replay.get(sid) : null;
        if (rst && rst.resSec > 0 && rst.resSec < 86400 && rst.seriesKey &&
            (!rst.dataSession || session === rst.dataSession) &&
            objects && typeof objects === 'object' && objects[rst.seriesKey]) {
          delete objects[rst.seriesKey];
          if (!Object.keys(objects).length) return [];
        }
      }
      // Hard cap for intraday replay. When the chart changes resolution it asks
      // the feed for the new series, and the feed answers from the live edge. The
      // feed only trims a series it registered for replay, which it refuses for
      // intraday. So trim every series on the replay's own session to the replay
      // point here: the chart must never receive a bar later than the point, on
      // any timeframe. Without this the chart jumps to the live price on a
      // resolution change.
      if (rst && rst.resSec > 0 && rst.resSec < 86400 && typeof rst.point === 'number' &&
          rst.dataSession && session === rst.dataSession && objects && typeof objects === 'object') {
        let clipped = 0;
        let emptied = 0;
        let emptiedKey = null;
        for (const key of Object.keys(objects)) {
          const node = objects[key];
          if (!node || !Array.isArray(node.s)) continue;
          const kept = node.s.filter(function (e) {
            return !(e && Array.isArray(e.v) && typeof e.v[0] === 'number' && e.v[0] > rst.point);
          });
          if (kept.length !== node.s.length) {
            clipped += node.s.length - kept.length;
            if (!kept.length && node.s.length) {
              emptied += node.s.length;
              if (!emptiedKey) emptiedKey = key;
            }
            node.s = kept;
          }
        }
        // The feed answered from the live edge and the cap above removed every
        // bar: that response is live-edge data, not chart history. Drop what it
        // put in the step history or Forward jumps days ahead.
        if (emptied && m !== 'du' && (!rst.seriesKey || emptiedKey === rst.seriesKey) && emptiedKey) {
          const hk = this.key(session, emptiedKey);
          const h = this.history.get(hk);
          if (h) {
            for (const t of Array.from(h.keys())) { if (t > rst.point) h.delete(t); }
          }
        }
        // Seed the chart's next bar index from its own series load. The load
        // carrying the replay bars usually arrives before the replay learns that
        // series' key, so the tracking block above cannot sync it and Forward
        // would send an index the chart does not have (and be ignored). The
        // chart's window ends at the point; take the largest index among series
        // whose last bar sits at or before the point. Keep the max so a later
        // reload never regresses an index we already advanced past.
        let baseIdx = -1;
        for (const key of Object.keys(objects)) {
          if (rst.seriesKey && key !== rst.seriesKey) continue;
          const node = objects[key];
          if (!node || !Array.isArray(node.s) || !node.s.length) continue;
          const last = node.s[node.s.length - 1];
          if (last && typeof last.i === 'number' && Array.isArray(last.v) &&
              last.v[0] <= rst.point + rst.resSec && last.i > baseIdx) baseIdx = last.i;
        }
        if (baseIdx >= 0 && (typeof rst.clientIndex !== 'number' || baseIdx > rst.clientIndex)) {
          rst.clientIndex = baseIdx;
        }
        if (clipped && m === 'timescale_update' && p[2] && typeof p[2] === 'object') {
          const cs = p[2];
          if (typeof cs.index === 'number' && Array.isArray(cs.changes)) {
            const keptChanges = cs.changes.filter(function (t) {
              return !(typeof t === 'number' && t > rst.point);
            });
            const lastIdx = cs.index + keptChanges.length - 1;
            cs.changes = keptChanges;
            if (Array.isArray(cs.marks)) {
              cs.marks = cs.marks.filter(function (mk) {
                return !(Array.isArray(mk) && typeof mk[2] === 'number' && Math.abs(mk[2]) < SPECIAL_INDEX && mk[2] > lastIdx);
              });
            }
          }
        }
        if (clipped) this.log('AGG clip ' + clipped + ' replay bars > point=' + rst.point + ' m=' + m + ' res=' + rst.res + ' sess=' + session);
      }
      return [obj];
    }

    return [obj];
  }

  // Fold a batch of base bars into aggregate groups. Several base bars share
  // one group (e.g. base 2g and 2g+1 -> group g for a 2x interval), so the
  // batch must be emitted exactly once per group, using the fully folded
  // aggregate. Emitting one row per *base* bar duplicated every bar and drew
  // each custom candle twice (a partial first sub-bar plus the complete bar).
  aggregateSeries(entries, st) {
    const groups = new Map();
    const passthrough = [];
    let folded = false;
    for (const e of entries) {
      if (!e || !Array.isArray(e.v) || typeof e.i !== 'number' || Math.abs(e.i) >= SPECIAL_INDEX) {
        passthrough.push(e);
        continue;
      }
      folded = true;
      const bar = st.addSeries(e.i, e.v);
      groups.set(bar.i, bar);
    }
    if (!folded) return entries;
    const out = Array.from(groups.keys()).sort((a, b) => a - b).map((g) => groups.get(g));
    return out.concat(passthrough);
  }

  aggregateStudies(entries, st) {
    const groups = new Map();
    const passthrough = [];
    let folded = false;
    for (const e of entries) {
      if (!e || !Array.isArray(e.v) || typeof e.i !== 'number' || Math.abs(e.i) >= SPECIAL_INDEX) {
        passthrough.push(e);
        continue;
      }
      folded = true;
      const plot = st.addStudy(e.i, e.v);
      groups.set(plot.i, plot);
    }
    if (!folded) return entries;
    const out = Array.from(groups.keys()).sort((a, b) => a - b).map((g) => groups.get(g));
    return out.concat(passthrough);
  }

  // Find the custom-resolution state that owns this timescale update.
  primaryState(session, objects) {
    if (objects && typeof objects === 'object') {
      for (const key of Object.keys(objects)) {
        const st = this.series.get(this.key(session, key));
        if (st) return st;
      }
    }
    for (const [k, st] of this.series) {
      if (k.startsWith(String(session) + '|')) return st;
    }
    return null;
  }

  // Server tick marks arrive for the base resolution: one per base bar for the
  // finest span (minutes) plus coarser ones (5m/15m/30m/1h/day...). Dividing
  // the index by `mult` makes several of them land on the same aggregated bar,
  // and the client keeps only the first one it sees (usually the finest span),
  // so the axis loses every usable coarse label. Keep the coarsest span per
  // bar instead, which is the one the axis would pick anyway.
  compressMarks(cs, mult) {
    if (!Array.isArray(cs.marks)) return;
    const best = new Map();
    const passthrough = [];
    for (const mk of cs.marks) {
      if (!Array.isArray(mk) || mk.length < 3 || typeof mk[2] !== 'number' || Math.abs(mk[2]) >= SPECIAL_INDEX) {
        passthrough.push(mk);
        continue;
      }
      const gi = Math.floor(mk[2] / mult);
      const prev = best.get(gi);
      if (!prev || mk[0] > prev[0]) best.set(gi, [mk[0], mk[1], gi]);
    }
    cs.marks = Array.from(best.values()).concat(passthrough);
  }

  transformChangeset(cs, session, objects) {
    const st = this.primaryState(session, objects);
    if (!st) return;

    const mult = st.plan.mult;
    if (mult > 1) this.compressMarks(cs, mult);

    const changes = cs.changes;
    if (!Array.isArray(changes) || changes.length === 0) return;
    if (typeof cs.index !== 'number') return;

    const B0 = cs.index;
    const Blast = B0 + changes.length - 1;
    const g0 = Math.floor(B0 / mult);
    const g1 = Math.floor(Blast / mult);

    if (g0 === B0 && mult === 1) return;

    const out = [];
    for (let g = g0; g <= g1; g++) {
      const t = st.groupTime(g);
      if (t !== null) {
        out.push(t);
      } else {
        // Empty group (no bar): fall back to the closest base time.
        let b = g * mult;
        if (b < B0) b = B0;
        if (b > Blast) b = Blast;
        out.push(changes[b - B0]);
      }
    }

    cs.index = g0;
    cs.zoffset = Math.ceil((typeof cs.zoffset === 'number' ? cs.zoffset : 0) / mult);
    cs.changes = out;

    // Marks were already compressed above (see compressMarks).

    // index_diff: [[oldIndex, newIndex], ...]
    if (Array.isArray(cs.index_diff)) {
      for (const pair of cs.index_diff) {
        if (!Array.isArray(pair)) continue;
        for (let j = 0; j < pair.length; j++) {
          if (typeof pair[j] === 'number' && Math.abs(pair[j]) < SPECIAL_INDEX) {
            pair[j] = Math.floor(pair[j] / mult);
          }
        }
      }
    }

    // last_session_switches: {seriesKey: {market: index}}
    if (cs.last_session_switches && typeof cs.last_session_switches === 'object') {
      for (const key of Object.keys(cs.last_session_switches)) {
        const st2 = this.series.get(this.key(session, key));
        if (!st2) continue;
        const sw = cs.last_session_switches[key];
        if (sw && typeof sw === 'object' && typeof sw.market === 'number' && Math.abs(sw.market) < SPECIAL_INDEX) {
          sw.market = Math.floor(sw.market / mult);
        }
      }
    }
  }
}

module.exports = {
  TvAggregator,
  RenkoState,
  parseResolution,
  isStandard,
  planFor,
  SeriesState,
  STANDARD_MINUTES,
  STANDARD_SECONDS,
  markSpanForTime,
  barsetMarks,
};