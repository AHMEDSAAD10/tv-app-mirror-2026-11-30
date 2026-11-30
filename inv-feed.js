'use strict';
// Investing.com feed adapter for the chart data socket.
//
// Symbols the chart wants from investing.com are namespaced `INV<id>` (the id is
// the investing instrument id), optionally suffixed with the ticker for display,
// e.g. `INV6497:NVDA`. The symbol-search response (serve.js) hands these rows to
// the chart alongside the TradingView ones; when the user picks one, wsproxy
// routes that symbol's series messages here instead of forwarding them to
// data.tradingview.com. Every other symbol is unchanged.
//
// This module maps the chart's own series protocol (resolve_symbol /
// create_series / modify_series / request_more_data) onto investing candles and
// answers with the same frame shapes the real feed sends, so the page's chart
// and its local (PineTS) studies render investing bars unchanged.
//
// Contract (confirmed against live frames and the bundled chart-api-mock):
//   - history load  : timescale_update [session, {seriesKey:{s:[{i,v}]}},
//                     {index:0,zoffset:0,changes:[times],...}] + series_completed
//   - scroll-back   : the older bars are PREPENDED at negative indices, and the
//                     changeset carries {index:-N, zoffset:N} (firstIndex -= N,
//                     zoffset += N). Old bar indices are unchanged.
//   - bar value v   = [timeSeconds, open, high, low, close, volume]

const inv = require('./inv-provider.js');
// The time axis draws its labels from the `marks` changeset, not from the bar
// timestamps: an empty `marks` renders a blank axis (see barsetMarks in tv-agg).
const { barsetMarks } = require('./tv-agg');

const INITIAL_BARS = 5000;   // one investing page; deeper history pages in on scroll
const PAGE = 5000;

// Investing intervals below one day ("pt1m", "pt1h", ...) are intraday. Their
// axis only ever carries minute/hour marks plus a day mark at midnight: a
// week/month/year span on an intraday series paints every bar of that day with
// the same calendar label (a whole Monday of 1-minute bars reads "16 16 16").
function isIntradayInterval(iv) { return /^pt/i.test(String(iv || '')); }

// Time-scale span codes the client understands (matches tv-agg's MARK_SPAN).
const SPAN = { MINUTE: 20, MIN15: 21, MIN30: 22, HOUR: 30, DAY: 40 };

// One mark per bar: [span, time, index]. Intraday bars are never marked as a
// calendar boundary, so the coarsest span they can get is DAY at midnight.
function marksFor(bars, startIndex, interval) {
  if (!isIntradayInterval(interval)) return barsetMarks(bars, startIndex);
  const out = new Array(bars.length);
  for (let j = 0; j < bars.length; j++) {
    const t = bars[j].t;
    const d = new Date(t * 1000);
    const min = d.getUTCMinutes(), hr = d.getUTCHours();
    let span = SPAN.MINUTE;
    if (hr === 0 && min === 0) span = SPAN.DAY;
    else if (min === 0) span = SPAN.HOUR;
    else if (min % 30 === 0) span = SPAN.MIN30;
    else if (min % 15 === 0) span = SPAN.MIN15;
    out[j] = [span, t, startIndex + j];
  }
  return out;
}

// Bar length in seconds for an investing token ("pt1m", "pt1h", "p1d", ...).
// Used to derive the last bar's close time for the chart's countdown.
function intervalSeconds(interval) {
  const m = /^p(?:t(\d+)([mh])|(\d+)([dwm]))$/i.exec(String(interval || ''));
  if (!m) return null;
  if (m[1]) return (m[2].toLowerCase() === 'h' ? 3600 : 60) * (+m[1]);
  const n = +m[3];
  const u = m[4].toLowerCase();
  if (u === 'd') return n * 86400;
  if (u === 'w') return n * 604800;
  return n * 2592000; // month ~ 30 days
}

// The chart's own symbol id for an investing instrument: `INV<id>` or
// `INV<id>:<TICKER>`. Also accepts the older `INV:<id>` form.
const INV_RE = /^INV:?(\d+)(?::(.*))?$/i;

function isInv(nm) { return typeof nm === 'string' && INV_RE.test(nm.trim()); }
function invId(nm) { const m = INV_RE.exec(String(nm || '').trim()); return m ? m[1] : null; }
function invTicker(nm) { const m = INV_RE.exec(String(nm || '').trim()); return (m && m[2]) ? m[2] : ''; }

// Chart requests that name a series TradingView never created for this session.
// Forwarding them makes the feed answer `critical_error: unknown series id`, so
// they are absorbed locally for series investing owns.
const SERIES_LOCAL = new Set([
  'request_more_tickmarks', 'get_first_bar_time',
  'create_pointset', 'modify_pointset', 'remove_pointset',
]);

function sk(session, key) { return String(session) + '|' + String(key); }

// One investing candle -> {t: seconds, o,h,l,c,v}. `t` is an ISO string.
function toBar(c) {
  if (!c || typeof c.t !== 'string') return null;
  const t = Math.floor(Date.parse(c.t) / 1000);
  if (!Number.isFinite(t)) return null;
  return { t: t, o: +c.o, h: +c.h, l: +c.l, c: +c.c, v: +(c.v || 0) };
}

// The `symbol_resolved` descriptor the chart expects, built for an investing
// symbol. Investing has no TradingView exchange/session, so this carries sane
// defaults (24x7 session, price-scaled) plus the ticker for the label.
function resolvedDescriptor(nm, decimalPlaces) {
  const ticker = invTicker(nm) || nm;
  // Price scale from the instrument's own decimal_places (EUR/USD = 4). A fixed
  // 100 draws every FX pair as "1.09"; the caller passes the meta value.
  const dp = (typeof decimalPlaces === 'number' && decimalPlaces >= 0 && decimalPlaces <= 8)
    ? Math.round(decimalPlaces) : 2;
  return {
    source2: { id: 'INVESTING', name: 'Investing.com', description: 'Investing.com' },
    currency_code: '', source_id: 'INVESTING', subsession_id: 'regular',
    provider_id: 'investing', currency_id: '', pro_perm: '',
    volume_type: 'base', measure: 'price', allowed_adjustment: 'none',
    short_description: ticker, variable_tick_size: '', rt_update_period: 1,
    name: ticker, full_name: nm, pro_name: nm, base_name: [nm],
    description: ticker, exchange: 'Investing.com',
    pricescale: Math.pow(10, dp), pointvalue: 1, minmov: 1, minmove2: 0,
    session: '24x7', session_display: '24x7',
    subsessions: [{ description: 'Regular', id: 'regular', private: false, session: '24x7', 'session-display': '24x7' }],
    type: 'stock', typespecs: [], has_intraday: true, fractional: false,
    listed_exchange: 'Investing.com', legs: [nm], is_tradable: true,
    timezone: 'Etc/UTC', aliases: [], alternatives: [], is_replayable: false,
    has_adjustment: false, has_extended_hours: false, update_mode: 'streaming',
    bar_source: 'trade', bar_transform: 'none', bar_fillgaps: false,
    visible_plots_set: 'ohlcv', 'is-tickbars-available': true,
    exchange_listed_name: 'Investing.com',
  };
}

class InvFeed {
  constructor(opts) {
    opts = opts || {};
    this.log = opts.log || function () {};
    this.series = new Map();   // "session|seriesKey" -> { id, interval, cursor, earliest }
    this.symIds = new Map();   // "session|symbolKey" -> symbol descriptor string
    this.timers = new Map();   // "session|seriesKey" -> live poll interval
    // --- Bar store write-through (data engine) -----------------------------
    // Every investing bar — initial page, live poll, scroll-back page — is
    // stored (src 'inv') with the chart's own symbol name and resolution
    // string before the chart sees it. Failures are logged, never fatal.
    this.store = opts.store || null;
    this.onBars = opts.onBars || null;
  }

  // Write a batch of {t,o,h,l,c,v} bars through the store, then hand the
  // plain bars to the live-tail subscribers (hub notify).
  storeBars(symbol, tf, bars) {
    if (!this.store || !Array.isArray(bars) || !bars.length) return;
    const sym = String(symbol);
    const name = String(tf);
    const rows = [];
    for (const b of bars) {
      if (!b || typeof b.t !== 'number' || !Number.isFinite(b.t)) continue;
      rows.push({ symbol: sym, tf: name, t: Math.round(b.t), o: +b.o, h: +b.h, l: +b.l, c: +b.c, v: +(b.v || 0), src: 'inv' });
    }
    if (!rows.length) return;
    try { this.store.upsert(rows); } catch (e) { this.log('store upsert failed: ' + (e && e.message)); return; }
    if (this.onBars) {
      try { this.onBars(sym, name, rows.map((r) => ({ t: r.t, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v }))); } catch { /* subscriber error, not ours */ }
    }
  }

  proName(session, seriesKey, symKey) {
    return this.parseDesc(this.symIds.get(sk(session, symKey)));
  }

  parseDesc(d) {
    if (typeof d !== 'string') return null;
    const s = d.charAt(0) === '=' ? d.slice(1) : d;
    try {
      const o = JSON.parse(s);
      if (o && o.symbol) return String(o.symbol);
    } catch (e) { /* fall through to the scan below */ }
    const m = /"symbol"\s*:\s*"([^"]+)"/.exec(s);
    if (m) return m[1];
    // Some resolves carry the proName directly (e.g. "BINANCE:BTCUSDT"), and
    // internal TradingView series arrive as bare names ("INTERNAL:SEASONALS").
    const raw = s.trim();
    if (raw && !/[{}"]/.test(raw) && /^[A-Za-z0-9_.:\-]+$/.test(raw)) return raw;
    return null;
  }

  // proName -> investing instrument id. Investing symbols carry their id in the
  // name (`INV<id>`), so resolution is direct; there is nothing to look up.
  resolveId(proName) {
    return Promise.resolve(invId(proName));
  }

  // Returns true when the message was handled here and must not be forwarded.
  // Only symbols that resolve to investing are intercepted; every other message
  // (TradingView symbols, INTERNAL: series, quote traffic) returns false.
  route(obj, send) {
    if (!obj || !Array.isArray(obj.p)) return false;
    const m = obj.m, p = obj.p;
    if (m === 'resolve_symbol' && p.length >= 3) {
      const nm = this.parseDesc(p[2]);
      if (typeof p[1] === 'string') this.symIds.set(sk(p[0], p[1]), p[2]);
      if (nm && isInv(nm)) {
        // TradingView cannot resolve an investing symbol: answer it ourselves.
        // The price scale comes from the instrument's own decimal_places so a
        // 4-decimal FX pair is not drawn as "1.09".
        const sid = p[0], skey = p[1];
        inv.meta(invId(nm))
          .then((md) => { try { send({ m: 'symbol_resolved', p: [sid, skey, resolvedDescriptor(nm, md && md.decimal_places)] }); } catch (e) { /* closed */ } })
          .catch(() => { try { send({ m: 'symbol_resolved', p: [sid, skey, resolvedDescriptor(nm)] }); } catch (e) { /* closed */ } });
        return true;
      }
      return false; // TradingView still supplies the metadata for its own symbols
    }
    if (m === 'remove_series' && p.length >= 2) {
      const key = sk(p[0], p[1]);
      if (!this.series.has(key)) return false;
      this.stopStream(key);
      this.series.delete(key);
      return true;
    }
    if ((m === 'create_series' || m === 'modify_series') && p.length >= 5) {
      const nm = this.proName(p[0], p[1], p[3]);
      if (nm && isInv(nm)) { this.load(p, send, nm); return true; }
      return false; // TV and INTERNAL: series keep their own feed
    }
    if (m === 'request_more_data' && p.length >= 3) {
      const key = sk(p[0], p[1]);
      if (!this.series.has(key)) return false;
      this.more(p, send);
      return true;
    }
    if (SERIES_LOCAL.has(m) && p.length >= 2 && this.series.has(sk(p[0], p[1]))) return true;
    return false;
  }

  // build the bars map: { seriesKey: { s: [{i,v}] } }
  // `closeTime` (unix seconds) is the close of the newest bar. The chart's
  // countdown reads it back as lbs.bar_close_time; without it the countdown
  // stays blank (see prepareDataUpdateObjects in the chart bundle).
  barsNode(seriesKey, bars, startIndex, closeTime) {
    const s = new Array(bars.length);
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      s[i] = { i: startIndex + i, v: [b.t, b.o, b.h, b.l, b.c, b.v] };
    }
    const series = { s: s };
    if (typeof closeTime === 'number' && isFinite(closeTime)) {
      series.lbs = { bar_close_time: closeTime };
    }
    const node = {};
    node[seriesKey] = series;
    return node;
  }

  load(p, send, proName) {
    const session = p[0], seriesKey = p[1], version = p[2], resolution = p[4];
    const interval = inv.toInvestingInterval(resolution);
    const key = sk(session, seriesKey);
    this.log('load ' + seriesKey + ' sym=' + proName + ' res=' + resolution + ' -> ' + interval);
    if (!interval) { this.fail(send, session, seriesKey, 'unsupported resolution ' + resolution); return; }
    // A resolution/symbol change reuses the same series key: drop the old poller.
    this.stopStream(key);
    const secs = intervalSeconds(interval);

    this.resolveId(proName)
      .then((id) => {
        if (!id) throw new Error('no investing match for ' + proName);
        return inv.candles(id, interval, { limit: INITIAL_BARS }).then((page) => ({ id: id, page: page }));
      })
      .then((r) => {
        const bars = ((r.page && r.page.candles) || []).map(toBar).filter(Boolean);
        if (!bars.length) throw new Error('no candles for id ' + r.id);
        const last = bars[bars.length - 1];
        const closeTime = secs ? last.t + secs : null;
        // Store the page before the chart sees it (data engine write-through).
        this.storeBars(proName, resolution, bars);
        const st = {
          id: r.id, interval: interval, secs: secs, turnaround: version || 's1',
          symbolName: proName, resolution: resolution,
          cursor: (r.page && r.page.next) || null,
          earliest: bars[0].t, firstIndex: 0, zoffset: 0,
          session: session, seriesKey: seriesKey, send: send,
          lastBar: { t: last.t, o: last.o, h: last.h, l: last.l, c: last.c, v: last.v },
          closeTime: closeTime,
          index: bars.length - 1, polling: false,
        };
        this.series.set(key, st);
        send({ m: 'series_loading', p: [session, seriesKey, version || 's1'] });
        // A fresh load must reset the series first. A symbol/resolution change
        // reuses the series key, and the previous series may still hold bars the
        // poller appended; a new timescale_update only overwrites the indices it
        // carries, so the old tail would survive and mix two instruments' prices.
        // An empty changeset (empty changes/marks/index_diff) makes the chart
        // clear the series, exactly as the real feed does on modify_series.
        send({
          m: 'timescale_update',
          p: [session, { [seriesKey]: { s: [] } }, {
            index: 0, zoffset: 0, changes: [], marks: [], index_diff: [],
          }],
        });
        send({
          m: 'timescale_update',
          p: [session, this.barsNode(seriesKey, bars, 0, closeTime), {
            index: 0, zoffset: 0, changes: bars.map((b) => b.t),
            marks: marksFor(bars, 0, interval), index_diff: [], clear: false,
          }],
        });
        send({ m: 'series_completed', p: [session, seriesKey, 'streaming', version || 's1'] });
        this.log('ready ' + seriesKey + ' bars=' + bars.length + ' cursor=' + ((r.page && r.page.next) || '-'));
        // Investing candles update in place; poll the current bar so the chart
        // moves without a manual timeframe switch.
        this.startStream(key, st);
      })
      .catch((e) => {
        this.log('fail ' + seriesKey + ': ' + (e && e.message));
        this.fail(send, session, seriesKey, (e && e.message) || 'investing error');
      });
  }

  // --- live stream ---------------------------------------------------------
  // The candle endpoint returns the forming bar already bucketed by investing,
  // so a short poll of the last few candles is enough: the bar updates in place
  // (`du`) and a new bucket appends (`timescale_update`).
  startStream(key, st) {
    const timer = setInterval(() => { this.poll(key); }, 1000);
    if (timer.unref) timer.unref();
    this.timers.set(key, timer);
  }

  stopStream(key) {
    const t = this.timers.get(key);
    if (t) { clearInterval(t); this.timers.delete(key); }
  }

  // Called when the chart socket closes so the pollers of a closed tab die.
  dropSession(session) {
    const prefix = String(session) + '|';
    for (const key of Array.from(this.timers.keys())) {
      if (key.indexOf(prefix) === 0) this.stopStream(key);
    }
    for (const key of Array.from(this.series.keys())) {
      if (key.indexOf(prefix) === 0) this.series.delete(key);
    }
  }

  poll(key) {
    const st = this.series.get(key);
    if (!st || st.polling || !st.lastBar) return;
    st.polling = true;
    inv.candles(st.id, st.interval, { limit: 3 })
      .then((page) => {
        const fresh = ((page && page.candles) || []).map(toBar).filter((b) => b && b.t >= st.lastBar.t);
        if (!fresh.length) return;
        // Store the updated/added bars before the chart sees them.
        this.storeBars(st.symbolName, st.resolution, fresh);
        const latest = fresh[fresh.length - 1];
        const added = fresh.filter((b) => b.t > st.lastBar.t);
        if (!added.length) {
          st.lastBar = latest;
          if (st.secs) st.closeTime = latest.t + st.secs;
          const node = this.barsNode(st.seriesKey, [latest], st.index, st.closeTime);
          st.send({ m: 'du', p: [st.session, node] });
          return;
        }
        const start = st.index + 1;
        st.lastBar = added[added.length - 1];
        st.index += added.length;
        if (st.secs) st.closeTime = st.lastBar.t + st.secs;
        const node = this.barsNode(st.seriesKey, added, start, st.closeTime);
        st.send({
          m: 'timescale_update',
          p: [st.session, node, {
            index: start, zoffset: 0, changes: added.map((b) => b.t),
            marks: marksFor(added, start, st.interval), index_diff: [],
          }],
        });
      })
      .catch((e) => { this.log('poll fail ' + key + ': ' + (e && e.message)); })
      .finally(() => { st.polling = false; });
  }

  // A history page is finished only when the feed reports series_completed and
  // timescale_completed (see `requestMoreData` in the bundled chart-api-mock).
  // Without them the chart's page request stays pending and it never asks for
  // older bars again, which caps the chart at the first page.
  pageDone(send, session, seriesKey, turnaround, end) {
    const info = { rt_update_period: null };
    if (end) info.data_completed = 'end';
    try { send({ m: 'series_completed', p: [session, seriesKey, 'streaming', turnaround || 's1', info] }); } catch (e) { /* closed */ }
    try { send({ m: 'timescale_completed', p: [!!end] }); } catch (e) { /* closed */ }
  }

  more(p, send) {
    const session = p[0], seriesKey = p[1];
    const st = this.series.get(sk(session, seriesKey));
    if (!st) return;
    const turnaround = st.turnaround || 's1';
    if (st.pending) { st.again = true; return; }
    const cursor = st.cursor;
    try { send({ m: 'series_loading', p: [session, seriesKey, turnaround] }); } catch (e) { /* closed */ }
    if (!cursor) {
      this.log('more ' + seriesKey + ' no cursor');
      this.pageDone(send, session, seriesKey, turnaround, true);
      return;
    }
    st.pending = true;
    inv.candles(st.id, st.interval, { limit: PAGE, cursor: cursor })
      .then((page) => {
        const next = (page && page.next) || null;
        st.cursor = next;
        const older = ((page && page.candles) || []).map(toBar)
          .filter((b) => b && b.t < st.earliest);
        if (!older.length) {
          st.pending = false;
          this.log('more ' + seriesKey + ' no older bars');
          this.pageDone(send, session, seriesKey, turnaround, true);
          return;
        }
        // Store the prepended history page before the chart sees it.
        this.storeBars(st.symbolName, st.resolution, older);
        const N = older.length;
        // Prepended indexes live in the chart's fixed index base: every page
        // shifts the first index further negative and grows the running
        // `zoffset`. Repeating `-N` makes page 3 collide with page 2 and the
        // chart drops it ("Wrong range").
        const firstIndex = (st.firstIndex || 0) - N;
        const zoffset = (st.zoffset || 0) + N;
        send({
          m: 'timescale_update',
          p: [session, this.barsNode(seriesKey, older, firstIndex, st.closeTime), {
            index: firstIndex, zoffset: zoffset, changes: older.map((b) => b.t),
            marks: marksFor(older, firstIndex, st.interval), index_diff: [], clear: false,
          }],
        });
        st.earliest = older[0].t;
        st.firstIndex = firstIndex;
        st.zoffset = zoffset;
        st.pending = false;
        this.pageDone(send, session, seriesKey, turnaround, !next);
        this.log('prepend ' + seriesKey + ' +' + N + ' cursor=' + (next || '-'));
        if (st.again) { st.again = false; this.more(p, send); }
      })
      .catch((e) => {
        st.cursor = cursor;
        st.pending = false;
        this.log('more fail ' + seriesKey + ': ' + (e && e.message));
        this.pageDone(send, session, seriesKey, turnaround, false);
      });
  }

  fail(send, session, seriesKey, msg) {
    try { send({ m: 'series_error', p: [session, seriesKey, 0, String(msg).slice(0, 200)] }); } catch (e) { /* closed */ }
  }
}

module.exports = { InvFeed, toBar, isInv, invId, resolvedDescriptor, marksFor, intervalSeconds };
