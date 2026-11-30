'use strict';
// Offline tests for inv-provider.js — no network. Run: node test-inv-provider.js
const assert = require('assert');
const inv = require('./inv-provider.js');

let pass = 0, fail = 0;
function ok(name) { pass++; console.log('ok   - ' + name); }
function bad(name, e) { fail++; console.log('FAIL - ' + name + ': ' + e.message); }
async function t(name, fn) { try { await fn(); ok(name); } catch (e) { bad(name, e); } }

// ---- fake transport: records URLs, returns canned investing payloads ------
const calls = [];
inv._setTransport(async (url) => {
  calls.push(url);
  if (url.includes('/instruments/search')) {
    return { instruments: [
      { id: 68, display_symbol: 'XAU/USD', long_name: 'Gold', client_type: 'Currency',
        exchange_short_name: 'Real-time Currencies', country: '', currency_code: 'USD' },
    ] };
  }
  if (url.includes('/charts/candles/')) {
    if (!url.includes('cursor=')) {
      return {
        candles: [
          { t: '2026-11-20T00:00:00Z', o: 1, h: 2, l: 0.5, c: 1.5, v: 0 },
          { t: '2026-11-21T00:00:00Z', o: 1.5, h: 2, l: 1, c: 1.8, v: 0 },
        ],
        next_page_cursor: 'CUR1',
      };
    }
    return {
      candles: [
        { t: '2026-11-21T00:00:00Z', o: 1.5, h: 2, l: 1, c: 1.8, v: 0 }, // dup, must dedupe
        { t: '2026-11-19T00:00:00Z', o: 1, h: 2, l: 0.5, c: 1.2, v: 0 },
      ],
      next_page_cursor: null,
    };
  }
  if (url.includes('instrument_ids=')) {
    return [{ id: 1, realtime: true, price: { last: 1.0968 } }];
  }
  throw new Error('unexpected url ' + url);
});

(async () => {
  // ---- sync: symbol namespace ----
  await t('formatInvSymbol / parseInvSymbol round-trip', () => {
    assert.strictEqual(inv.formatInvSymbol(68), 'INV:68');
    assert.strictEqual(inv.parseInvSymbol('INV:68'), '68');
    assert.strictEqual(inv.parseInvSymbol('inv:1057391'), '1057391');
    assert.strictEqual(inv.parseInvSymbol('BINANCE:BTCUSDT'), null);
    assert.strictEqual(inv.parseInvSymbol('INV:abc'), null);
    assert.strictEqual(inv.parseInvSymbol(null), null);
  });

  // ---- sync: interval mapping ----
  await t('toInvestingInterval maps UI resolutions', () => {
    assert.strictEqual(inv.toInvestingInterval('1'), 'pt1m');
    assert.strictEqual(inv.toInvestingInterval('2'), 'pt2m');
    assert.strictEqual(inv.toInvestingInterval('5'), 'pt5m');
    assert.strictEqual(inv.toInvestingInterval('15'), 'pt15m');
    assert.strictEqual(inv.toInvestingInterval('60'), 'pt1h');
    assert.strictEqual(inv.toInvestingInterval('240'), 'pt4h');
    assert.strictEqual(inv.toInvestingInterval('1D'), 'p1d');
    assert.strictEqual(inv.toInvestingInterval('1W'), 'p1w');
    assert.strictEqual(inv.toInvestingInterval('1M'), 'p1m');
  });
  await t('toInvestingInterval passes tokens and rejects junk', () => {
    assert.strictEqual(inv.toInvestingInterval('pt3m'), 'pt3m');
    assert.strictEqual(inv.toInvestingInterval('p2d'), 'p2d');
    assert.strictEqual(inv.toInvestingInterval('weird'), null);
    assert.strictEqual(inv.toInvestingInterval('0'), null);
    assert.strictEqual(inv.toInvestingInterval(null), null);
  });

  // ---- sync: asset class ----
  await t('assetClass maps client_type', () => {
    assert.strictEqual(inv.assetClass('Currency'), 'forex');
    assert.strictEqual(inv.assetClass('Stock'), 'stock');
    assert.strictEqual(inv.assetClass('Crypto'), 'crypto');
    assert.strictEqual(inv.assetClass('Index'), 'index');
    assert.strictEqual(inv.assetClass('Commodity'), 'commodity');
    assert.strictEqual(inv.assetClass(''), 'unknown');
  });

  // ---- async: search ----
  await t('search maps instruments to INV rows', async () => {
    const rows = await inv.search('gold');
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].symbol, 'INV:68');
    assert.strictEqual(rows[0].provider, 'Real-time Currencies');
    assert.strictEqual(rows[0].type, 'forex');
    assert.strictEqual(rows[0].exchange, 'INVESTING');
  });

  // ---- async: candlesDeep follows cursor + dedupes + sorts ----
  await t('candlesDeep follows next_page_cursor, dedupes, sorts asc', async () => {
    calls.length = 0;
    const bars = await inv.candlesDeep(68, 'pt1m', 10);
    assert.strictEqual(bars.length, 3, 'expected 3 unique bars');
    assert.strictEqual(bars[0].t, '2026-11-19T00:00:00Z', 'oldest first');
    assert.strictEqual(bars[2].t, '2026-11-21T00:00:00Z', 'newest last');
    assert.ok(calls.some((u) => u.includes('cursor=CUR1')), 'second page requested with cursor');
  });

  // ---- async: quotes build repeated instrument_ids ----
  await t('quotes builds repeated instrument_ids and returns array', async () => {
    calls.length = 0;
    const q = await inv.quotes([1, 68]);
    assert.ok(Array.isArray(q));
    const u = calls[0];
    assert.ok(u.includes('instrument_ids=1'), 'has id 1');
    assert.ok(u.includes('instrument_ids=68'), 'has id 68');
    assert.strictEqual(q[0].price.last, 1.0968);
  });

  await t('quotes([]) short-circuits with no request', async () => {
    calls.length = 0;
    const q = await inv.quotes([]);
    assert.deepStrictEqual(q, []);
    assert.strictEqual(calls.length, 0);
  });

  inv._setTransport(null); // restore real transport

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
