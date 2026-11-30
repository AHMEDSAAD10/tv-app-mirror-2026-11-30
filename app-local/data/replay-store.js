// app-local/data/replay-store.js — replay state machine over stored bars.
//
// One session per replay: the chart's symbol + timeframe and a `point`
// (Unix seconds). The visible series is every stored bar with t <= point;
// a step is exactly one bar of the chosen timeframe: the first stored bar
// after the point becomes the new point. The cursor is derived from the
// point, so resetting the point (a new start) re-cuts the series and a
// timeframe switch (setTf) re-queries while keeping the point — the series
// is never empty and never refetched.
'use strict';

const { aggregateFromStore } = require('./aggregate.js');

// Last index with rows[i].t <= point (rows ascending, unique t).
function cursorFor(rows, point) {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].t <= point) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1; // -1 when every bar is after the point
}

function createReplayStore(store) {
  // session -> {symbol, tf, point, rows, cursor}
  const sessions = new Map();

  // The stored series for a (symbol, tf): native rows when the store holds
  // them, otherwise base-'1' rows folded into the requested timeframe — so
  // a replay on any timeframe is served from whatever the store has.
  function rowsFor(symbol, tf) {
    return aggregateFromStore(store, symbol, tf, 0, 2 ** 31);
  }

  // Investing.com rows are archived under the instrument's own name
  // (`INV1122657:XLM/USD`) while the TradingView chart carries the exchange
  // ticker (`CRYPTO:XLMUSD`). The TradingView side is a shallow cache: a year
  // of 5m candles with holes. The investing archive is a continuous 5000-bar
  // page. When the two names normalise to the same instrument and the investing
  // twin is deeper, replay reads the investing rows.
  function normalizeName(name) {
    const s = String(name || '');
    const bar = s.lastIndexOf(':');
    const tail = bar >= 0 ? s.slice(bar + 1) : s;
    return tail.toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function deeperTwin(symbol, tf) {
    if (typeof store.count !== 'function' || typeof store.symbols !== 'function') return null;
    // Daily and above are answered by the feed natively (daily replay works);
    // only intraday needs the deep archive.
    if (/^[0-9]*D$|^[0-9]*W$|^[0-9]*M$/i.test(String(tf))) return null;
    const key = normalizeName(symbol);
    if (!key) return null;
    let list = [];
    try { list = store.symbols(); } catch (e) { return null; }
    // Depth is the best stored timeframe for a symbol: the twin is chosen on
    // how much data the symbol has at all, not on a matching tf key, because
    // investing rows are archived at 5m only and folded up on read.
    const depth = new Map();
    for (const s of list) {
      const prev = depth.get(s.symbol) || 0;
      if (Number(s.count) > prev) depth.set(s.symbol, Number(s.count));
    }
    const own = depth.get(symbol) || 0;
    let best = null;
    for (const s of list) {
      if (!/^INV/i.test(s.symbol)) continue;
      if (normalizeName(s.symbol) !== key) continue;
      const n = depth.get(s.symbol) || 0;
      if (!(n > own)) continue;
      if (!best || n > best.n) best = { symbol: s.symbol, n: n };
    }
    return best ? best.symbol : null;
  }

  function seriesFor(symbol, tf) {
    const twin = deeperTwin(symbol, tf);
    const src = twin || symbol;
    const rows = rowsFor(src, tf);
    return { src: src, rows: rows };
  }

  function start(session, opts) {
    const o = opts || {};
    if (typeof o.symbol !== 'string' || !o.symbol) throw new Error('replayStore.start: symbol required');
    if (typeof o.tf !== 'string' || !o.tf) throw new Error('replayStore.start: tf required');
    const point = Number(o.point);
    if (!Number.isFinite(point)) throw new Error('replayStore.start: point (Unix seconds) required');
    const s = seriesFor(o.symbol, o.tf);
    const st = {
      symbol: o.symbol,
      srcSymbol: s.src,
      tf: o.tf,
      point: Math.round(point),
      rows: s.rows,
      cursor: cursorFor(s.rows, Math.round(point)),
    };
    sessions.set(String(session), st);
    return st;
  }

  function stOf(session) {
    return sessions.get(String(session)) || null;
  }

  function point(session) {
    const st = stOf(session);
    return st ? st.point : null;
  }

  // Every stored bar with t <= point, ascending.
  function visible(session) {
    const st = stOf(session);
    if (!st || st.cursor < 0) return [];
    return st.rows.slice(0, st.cursor + 1);
  }

  // One step = one bar of the chosen timeframe: the first stored bar after
  // the point. Advances the point; null at the end of the stored data.
  function step(session) {
    const st = stOf(session);
    if (!st) return null;
    const next = st.cursor + 1;
    if (next >= st.rows.length) return null;
    const bar = st.rows[next];
    st.cursor = next;
    st.point = bar.t;
    return { nextPoint: bar.t, bar: bar };
  }

  // Timeframe switch during replay: re-query the stored series, keep the
  // point. The visible window becomes the new tf's bars up to the point.
  function setTf(session, tf) {
    const st = stOf(session);
    if (!st) return false;
    if (typeof tf !== 'string' || !tf || tf === st.tf) return true;
    st.tf = tf;
    const s = seriesFor(st.symbol, tf);
    st.srcSymbol = s.src;
    st.rows = s.rows;
    st.cursor = cursorFor(st.rows, st.point);
    return true;
  }

  function stop(session) {
    return sessions.delete(String(session));
  }

  function stats(session) {
    const st = stOf(session);
    if (!st) return null;
    return {
      symbol: st.symbol, src: st.srcSymbol || st.symbol, tf: st.tf, point: st.point,
      bars: st.rows.length, visible: st.cursor + 1,
    };
  }

  return { start, point, visible, step, setTf, stop, stats, source: seriesFor };
}

module.exports = { createReplayStore };
