// app-local/feeds/oi.js — the open-interest feed.
//
// OI series live in the bar store under `<chart ticker>_OI` — the symbol the
// open-interest corpus script derives via
// `str.format('{0}_OI', ticker.standard(syminfo.tickerid))`. The adapter is
// the registry's read side over those rows; a real OI source (or an operator
// seeding a capture) ingests them with src 'oi', and every consumer — charts,
// request.security through /api/local/bars, this adapter — reads them through
// the same store-first path as any other feed.
'use strict';

const { aggregateFromStore } = require('../../app-local/data/aggregate.js');

function createOiFeedAdapter(opts) {
  const o = opts || {};
  const store = o.store || null;
  const log = o.log || function () {};

  const isOiSymbol = (symbol) => typeof symbol === 'string' && symbol.slice(-3) === '_OI';

  return {
    candles(symbol, tf, fromT, toT) {
      if (!store || !isOiSymbol(symbol)) return [];
      const from = Number.isFinite(Number(fromT)) ? Math.round(Number(fromT)) : 0;
      const to = Number.isFinite(Number(toT)) ? Math.round(Number(toT)) : 2 ** 31;
      try {
        return aggregateFromStore(store, symbol, tf, from, to);
      } catch (e) {
        log('oi candles failed: ' + (e && e.message));
        return [];
      }
    },

    // OI series the store actually holds.
    async search(query) {
      if (!store) return [];
      const q = String(query || '').toUpperCase();
      const out = [];
      for (const s of store.symbols()) {
        if (!isOiSymbol(s.symbol)) continue;
        if (!q || String(s.symbol).toUpperCase().includes(q)) {
          out.push({ symbol: s.symbol, description: 'Open Interest ' + s.symbol, exchange: '', pricescale: 1, type: 'sop' });
        }
      }
      return out;
    },

    // OI has no symbol metadata of its own; the chart's own symbol resolve
    // owns that. Null means unknown and callers must treat it so.
    async meta() { return null; },
  };
}

module.exports = { createOiFeedAdapter };
