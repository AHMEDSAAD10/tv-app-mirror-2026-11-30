// app-local/feeds/inv.js — investing.com behind the same adapter contract.
//
// Thin mapping over inv-provider: symbols are the chart's `INV<id>` names,
// intervals map from chart resolutions via toInvestingInterval, and every
// fetched page is written through the bar store (src 'inv') by the hub
// wrapper before the caller sees it. investing.com sits behind a Cloudflare
// challenge on many networks, so every call fails soft: an error answers
// empty rows or null and never blocks a chart open.
'use strict';

const inv = require('../../inv-provider.js');
const { invId, toBar } = require('../../inv-feed.js');

const SEARCH_PRICESCALE = 100;

function createInvFeedAdapter(opts) {
  const o = opts || {};
  const provider = o.inv || inv;
  const log = o.log || function () {};

  return {
    async search(query) {
      try {
        const rows = await provider.search(String(query || ''));
        return (rows || []).map((r) => ({
          symbol: r.symbol,
          description: r.description || r.name || '',
          exchange: r.exchange || 'INVESTING',
          pricescale: SEARCH_PRICESCALE,
          type: r.type || '',
        }));
      } catch (e) {
        log('inv search failed: ' + (e && e.message));
        return [];
      }
    },

    async meta(symbol) {
      try {
        const id = invId(symbol);
        if (!id) return null;
        const md = await provider.meta(id);
        const dp = md && typeof md.decimal_places === 'number'
          ? Math.max(0, Math.min(8, Math.round(md.decimal_places))) : 2;
        return {
          pricescale: Math.pow(10, dp),
          minmov: 1,
          session: '24x7',
          timezone: 'Etc/UTC',
        };
      } catch (e) {
        log('inv meta failed: ' + (e && e.message));
        return null;
      }
    },

    async candles(symbol, tf, fromT, toT) {
      try {
        const id = invId(symbol);
        if (!id) return [];
        const interval = provider.toInvestingInterval(tf);
        if (!interval) return [];
        const page = await provider.candles(id, interval, { limit: 5000 });
        const from = Math.round(Number(fromT));
        const to = Math.round(Number(toT));
        const bars = ((page && page.candles) || []).map(toBar).filter(Boolean);
        if (Number.isFinite(from) && Number.isFinite(to)) {
          return bars.filter((b) => b.t >= from && b.t <= to);
        }
        return bars; // the hub wrapper writes them through with src 'inv'
      } catch (e) {
        log('inv candles failed: ' + (e && e.message));
        return [];
      }
    },
  };
}

module.exports = { createInvFeedAdapter };
