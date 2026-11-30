// app-local/feeds/tv.js — the upstream TradingView feed as an adapter.
//
// The upstream path is the chart data socket (wsproxy + tv-agg): bars flow
// through tv-agg's ingest, which writes them into the store (src 'tv') and
// pushes the live tail into the hub. This adapter is the read side of that
// pipe: history comes from the store — a feed never owns history — and live
// bars come from the hub's subscriber registry. No raw subscribe is defined
// on purpose: the wrapped adapter's subscribe is the registry, fed by
// hub.notify() from tv-agg's ingest.
'use strict';

// Default price scale for search rows; the store carries OHLCV only, so the
// real per-symbol metadata still comes from the chart's symbol resolve.
const SEARCH_PRICESCALE = 100;

function createTvFeed(opts) {
  const o = opts || {};
  const store = o.store || null;

  return {
    candles(symbol, tf, fromT, toT) {
      if (!store) return [];
      return store.range(symbol, tf, fromT, toT);
    },

    // Search over what the store actually holds. The chart's own symbol
    // search still flows through serve.js's symbols API; this is the registry
    // view for store-side consumers (request.security routing, diagnostics).
    async search(query) {
      if (!store) return [];
      const q = String(query || '').toUpperCase();
      const out = [];
      for (const s of store.symbols()) {
        if (!q || String(s.symbol).toUpperCase().includes(q)) {
          out.push({
            symbol: s.symbol,
            description: s.symbol,
            exchange: '',
            pricescale: SEARCH_PRICESCALE,
            type: '',
          });
        }
      }
      return out;
    },

    // Per-symbol metadata is owned by the chart's symbol resolve
    // (resolve_symbol / symbols-api); the adapter answers null until that
    // routing is wired in a later task. Callers must treat null as unknown.
    async meta() { return null; },
  };
}

module.exports = { createTvFeed };
