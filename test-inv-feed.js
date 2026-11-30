'use strict';
// Offline tests for inv-feed.js — no network. Run: node test-inv-feed.js
//
// The feed routes on the symbol: chart symbols named `INV<id>` (as produced by
// the investing rows the search response carries) are answered from investing
// candles; every other symbol is forwarded to TradingView untouched.
const assert = require('assert');
const inv = require('./inv-provider.js');
const { InvFeed, toBar, marksFor } = require('./inv-feed.js');

let pass = 0, fail = 0;
function ok(name) { pass++; console.log('ok   - ' + name); }
function bad(name, e) { fail++; console.log('FAIL - ' + name + ': ' + e.message); }
async function t(name, fn) { try { await fn(); ok(name); } catch (e) { bad(name, e); } }

function iso(dayOffset) {
  // deterministic ascending times, 1 day apart, from 2020-01-01
  return new Date(Date.UTC(2020, 0, 1) + dayOffset * 86400000).toISOString();
}

const INV_SYM = 'INV6497:NVDA';

// ---- fake transport: three candle pages -----------------------------------
const calls = [];
function defaultTransport(url) {
  calls.push(url);
  if (url.includes('/charts/candles/')) {
    if (url.includes('cursor=C1')) {
      // older page: 5 bars, times 0..4
      return {
        candles: [0, 1, 2, 3, 4].map((d) => ({ t: iso(d), o: 1 + d, h: 2 + d, l: 0.5 + d, c: 1.5 + d, v: 10 + d })),
        next_page_cursor: null,
      };
    }
    // newest page: 5 bars, times 5..9
    return {
      candles: [5, 6, 7, 8, 9].map((d) => ({ t: iso(d), o: 1 + d, h: 2 + d, l: 0.5 + d, c: 1.5 + d, v: 10 + d })),
      next_page_cursor: 'C1',
    };
  }
  throw new Error('unexpected url ' + url);
}
inv._setTransport(defaultTransport);

function collector() {
  const frames = [];
  const send = (o) => frames.push(o);
  return { frames, send };
}
async function waitFor(fn, ms) {
  const end = Date.now() + (ms || 2000);
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('timeout waiting');
}

// helper: drive a full initial load for an investing symbol
async function loadSeries(feed, proName, session, key, symKey, res) {
  feed.route({ m: 'resolve_symbol', p: [session, symKey, '=' + JSON.stringify({ symbol: proName })] }, () => {});
  const { frames, send } = collector();
  const handled = feed.route({ m: 'create_series', p: [session, key, 's1', symKey, res, 300, ''] }, send);
  assert.strictEqual(handled, true, 'create_series is handled locally');
  await waitFor(() => frames.find((f) => f.m === 'series_completed') || frames.find((f) => f.m === 'series_error'));
  return frames;
}

(async () => {
  await t('toBar parses investing candle to seconds bar', () => {
    const b = toBar({ t: '2020-01-02T00:00:00Z', o: '1', h: '2', l: '0.5', c: '1.5', v: '3' });
    assert.strictEqual(b.t, 1577923200);
    assert.deepStrictEqual([b.o, b.h, b.l, b.c, b.v], [1, 2, 0.5, 1.5, 3]);
    assert.strictEqual(toBar({ t: 'nope' }), null);
    assert.strictEqual(toBar(null), null);
  });

  await t('non-investing symbol is forwarded, not intercepted', () => {
    const feed = new InvFeed();
    const { frames, send } = collector();
    // resolve of a TradingView symbol: forwarded, no local symbol_resolved
    assert.strictEqual(feed.route({ m: 'resolve_symbol', p: ['cs', 'sds_sym_1', '=' + JSON.stringify({ symbol: 'NASDAQ:AAPL' })] }, send), false);
    // create_series for the same symbol: forwarded (proName is not INV)
    assert.strictEqual(feed.route({ m: 'create_series', p: ['cs', 'sds_1', 's1', 'sds_sym_1', '60', 300, ''] }, send), false);
    assert.strictEqual(frames.length, 0, 'no local frames for a TV symbol');
  });

  await t('investing symbol resolve is answered locally with a descriptor', async () => {
    const feed = new InvFeed();
    const { frames, send } = collector();
    const handled = feed.route({ m: 'resolve_symbol', p: ['cs', 'sds_sym_1', '=' + JSON.stringify({ symbol: INV_SYM })] }, send);
    assert.strictEqual(handled, true, 'resolve intercepted');
    // The descriptor is emitted after the instrument meta lookup (a promise),
    // so it never lands in the same tick as the route call.
    const sr = await waitFor(() => frames.find((f) => f.m === 'symbol_resolved'));
    assert.ok(sr, 'symbol_resolved emitted');
    assert.strictEqual(sr.p[0], 'cs');
    assert.strictEqual(sr.p[1], 'sds_sym_1');
    assert.strictEqual(sr.p[2].exchange, 'Investing.com', 'source label');
    assert.strictEqual(sr.p[2].pro_name, INV_SYM, 'proName preserved');
    assert.strictEqual(sr.p[2].name, 'NVDA', 'ticker shown');
  });

  await t('investing create_series emits loading + reset + data + completed', async () => {
    const feed = new InvFeed();
    const frames = await loadSeries(feed, INV_SYM, 'cs_A', 'sds_1', 'sds_sym_1', '1D');
    const names = frames.map((f) => f.m);
    // The reset (empty changeset) must precede the data: a symbol/resolution
    // change reuses the series key and the chart only overwrites the indices a
    // frame carries, so without the reset the old series' tail survives.
    assert.deepStrictEqual(names, ['series_loading', 'timescale_update', 'timescale_update', 'series_completed']);

    const reset = frames[1];
    assert.deepStrictEqual(reset.p[1], { sds_1: { s: [] } }, 'reset carries an empty series');
    assert.deepStrictEqual(reset.p[2].changes, [], 'reset changeset has no changes');
    assert.deepStrictEqual(reset.p[2].marks, [], 'reset changeset has no marks');
    assert.deepStrictEqual(reset.p[2].index_diff, [], 'reset changeset has no index diffs');

    const tu = frames[2];
    assert.strictEqual(tu.p[0], 'cs_A');
    const bars = tu.p[1].sds_1.s;
    assert.strictEqual(bars.length, 5);
    assert.strictEqual(bars[0].i, 0, 'first index 0');
    assert.strictEqual(bars[4].i, 4, 'last index 4');
    assert.strictEqual(bars[0].v.length, 6, 'v = [t,o,h,l,c,v]');
    assert.strictEqual(bars[0].v[0], 1577836800 + 5 * 86400, 'oldest of newest page first');
    const cs = tu.p[2];
    assert.strictEqual(cs.index, 0);
    assert.strictEqual(cs.zoffset, 0);
    assert.strictEqual(cs.changes.length, 5);
    assert.strictEqual(cs.marks.length, 5, 'every bar time carries an axis mark');
    assert.strictEqual(cs.marks[0][1], cs.changes[0], 'mark time mirrors bar time');
    assert.strictEqual(cs.marks[0][2], 0, 'mark index mirrors bar index');
    assert.deepStrictEqual(cs.index_diff, []);
    assert.strictEqual(cs.clear, false);
    assert.strictEqual(tu.p[1].sds_1.s[0].v[0], cs.changes[0], 'changes mirror bar times');
    // Countdown: the newest bar's close time rides along as lbs.bar_close_time.
    assert.strictEqual(tu.p[1].sds_1.lbs.bar_close_time, bars[4].v[0] + 86400, 'lbs.bar_close_time = last bar close');

    const done = frames.find((f) => f.m === 'series_completed');
    assert.strictEqual(done.p[0], 'cs_A');
    assert.strictEqual(done.p[1], 'sds_1');
    assert.strictEqual(done.p[2], 'streaming');
  });

  await t('a symbol change on the same series key resets before the new data', async () => {
    // Regression: switching XAU/USD -> EUR/USD reuses sds_1. Without the reset
    // the poller-appended gold tail survived and mixed into the EUR bars.
    const feed = new InvFeed();
    await loadSeries(feed, 'INV68:XAU/USD', 'cs_R', 'sds_1', 'sds_sym_1', '1D');
    feed.route({ m: 'resolve_symbol', p: ['cs_R', 'sds_sym_2', '=' + JSON.stringify({ symbol: INV_SYM })] }, () => {});
    const { frames, send } = collector();
    assert.strictEqual(feed.route({ m: 'modify_series', p: ['cs_R', 'sds_1', 's2', 'sds_sym_2', '1D', ''] }, send), true);
    await waitFor(() => frames.find((f) => f.m === 'series_completed'));
    assert.deepStrictEqual(frames.map((f) => f.m),
      ['series_loading', 'timescale_update', 'timescale_update', 'series_completed'], 'modify resets before data');
    assert.deepStrictEqual(frames[1].p[1], { sds_1: { s: [] } }, 'the reset empties the reused series key');
    assert.strictEqual(frames[2].p[1].sds_1.s.length, 5, 'data follows the reset');
  });

  await t('intervalSeconds maps investing tokens to a bar length', () => {
    const { intervalSeconds } = require('./inv-feed.js');
    assert.strictEqual(intervalSeconds('pt1m'), 60);
    assert.strictEqual(intervalSeconds('pt15m'), 900);
    assert.strictEqual(intervalSeconds('pt1h'), 3600);
    assert.strictEqual(intervalSeconds('p1d'), 86400);
    assert.strictEqual(intervalSeconds('p1w'), 604800);
    assert.strictEqual(intervalSeconds('p1m'), 2592000);
    assert.strictEqual(intervalSeconds('bogus'), null);
    assert.strictEqual(intervalSeconds(null), null);
  });

  await t('scroll-back: request_more_data prepends older bars at negative indices', async () => {
    const feed = new InvFeed();
    await loadSeries(feed, INV_SYM, 'cs_B', 'sds_1', 'sds_sym_1', '1D');

    const { frames, send } = collector();
    assert.strictEqual(feed.route({ m: 'request_more_data', p: ['cs_B', 'sds_1', 200] }, send), true);
    const tu = await waitFor(() => frames.find((f) => f.m === 'timescale_update'));
    const bars = tu.p[1].sds_1.s;
    assert.strictEqual(bars.length, 5);
    assert.strictEqual(bars[0].i, -5, 'first prepended index -N');
    assert.strictEqual(bars[4].i, -1, 'last prepended index -1');
    const cs = tu.p[2];
    assert.strictEqual(cs.index, -5);
    assert.strictEqual(cs.zoffset, 5);
    assert.strictEqual(cs.marks.length, 5, 'prepended bars carry axis marks too');
    assert.strictEqual(cs.marks[0][2], -5, 'mark index mirrors the negative bar index');
    assert.strictEqual(bars[0].v[0], 1577836800, 'oldest bar (day 0) first');
    assert.strictEqual(bars[4].v[0], 1577836800 + 4 * 86400, 'day 4 last');

    // The page must be closed the way the bundled chart-api-mock does it, or the
    // chart's page request never resolves and it stops asking for history.
    const order = frames.map((f) => f.m);
    assert.deepStrictEqual(order, ['series_loading', 'timescale_update', 'series_completed', 'timescale_completed'], 'page frame order');
    const done = frames[2];
    assert.strictEqual(done.p[0], 'cs_B');
    assert.strictEqual(done.p[1], 'sds_1');
    assert.strictEqual(done.p[3], 's1', 'turnaround echoed back (client drops a mismatched series_completed)');
    assert.strictEqual(done.p[4].data_completed, 'end', 'last page reports end of data');
    assert.deepStrictEqual(frames[3].p, [true], 'timescale_completed carries endOfData');
  });

  await t('scroll-back is idempotent when the feed has no more history', async () => {
    const feed = new InvFeed();
    await loadSeries(feed, INV_SYM, 'cs_C', 'sds_1', 'sds_sym_1', '1D');
    const c1 = collector();
    feed.route({ m: 'request_more_data', p: ['cs_C', 'sds_1', 200] }, c1.send);
    await waitFor(() => c1.frames.find((f) => f.m === 'timescale_completed'));
    // cursor now null -> the next request still closes the page, with no bars
    const c2 = collector();
    feed.route({ m: 'request_more_data', p: ['cs_C', 'sds_1', 200] }, c2.send);
    await waitFor(() => c2.frames.find((f) => f.m === 'timescale_completed'));
    assert.deepStrictEqual(c2.frames.map((f) => f.m), ['series_loading', 'series_completed', 'timescale_completed'], 'exhausted page still completes');
    assert.strictEqual(c2.frames[1].p[4].data_completed, 'end');
    assert.deepStrictEqual(c2.frames[2].p, [true]);
  });

  await t('scroll-back twice: prepend indexes accumulate in the fixed base', async () => {
    // Page 2 must leave the chart able to accept page 3: the second prepend
    // starts at -2N (not -N again), and zoffset grows to 2N. Reusing -N made
    // the chart reject the page with "Wrong range" and stop at 10 000 bars.
    inv._setTransport(async (url) => {
      if (!url.includes('/charts/candles/')) throw new Error('unexpected url ' + url);
      if (url.includes('cursor=P2')) {
        return {
          candles: [0, 1, 2, 3, 4].map((d) => ({ t: iso(d), o: 1, h: 2, l: 0.5, c: 1.5, v: 10 })),
          next_page_cursor: 'P3',
        };
      }
      if (url.includes('cursor=P3')) {
        return {
          candles: [-1, -2, -3, -4, -5].map((d) => ({ t: iso(d), o: 1, h: 2, l: 0.5, c: 1.5, v: 10 })),
          next_page_cursor: null,
        };
      }
      return {
        candles: [5, 6, 7, 8, 9].map((d) => ({ t: iso(d), o: 1, h: 2, l: 0.5, c: 1.5, v: 10 })),
        next_page_cursor: 'P2',
      };
    });
    try {
      const feed = new InvFeed();
      await loadSeries(feed, INV_SYM, 'cs_2P', 'sds_1', 'sds_sym_2', '1D');

      const c1 = collector();
      feed.route({ m: 'request_more_data', p: ['cs_2P', 'sds_1', 200] }, c1.send);
      const tu1 = await waitFor(() => c1.frames.find((f) => f.m === 'timescale_update'));
      assert.strictEqual(tu1.p[2].index, -5, 'first prepend starts at -N');
      assert.strictEqual(tu1.p[2].zoffset, 5);
      assert.strictEqual(tu1.p[1].sds_1.s[0].i, -5);
      await waitFor(() => c1.frames.find((f) => f.m === 'timescale_completed'));

      const c2 = collector();
      feed.route({ m: 'request_more_data', p: ['cs_2P', 'sds_1', 200] }, c2.send);
      const tu2 = await waitFor(() => c2.frames.find((f) => f.m === 'timescale_update'));
      assert.strictEqual(tu2.p[2].index, -10, 'second prepend continues from the running first index');
      assert.strictEqual(tu2.p[2].zoffset, 10, 'zoffset is cumulative');
      const bars2 = tu2.p[1].sds_1.s;
      assert.strictEqual(bars2[0].i, -10);
      assert.strictEqual(bars2[4].i, -6);
      assert.strictEqual(tu2.p[2].marks[0][2], -10, 'marks follow the same accumulated index');
      await waitFor(() => c2.frames.find((f) => f.m === 'timescale_completed'));
      assert.deepStrictEqual(c2.frames.map((f) => f.m), ['series_loading', 'timescale_update', 'series_completed', 'timescale_completed']);
    } finally {
      inv._setTransport(defaultTransport);
    }
  });

  await t('unsupported resolution fails with series_error', async () => {
    const feed = new InvFeed();
    feed.route({ m: 'resolve_symbol', p: ['cs_E', 'sds_sym_1', '=' + JSON.stringify({ symbol: INV_SYM })] }, () => {});
    const { frames, send } = collector();
    assert.strictEqual(feed.route({ m: 'create_series', p: ['cs_E', 'sds_1', 's1', 'sds_sym_1', '1S', 300, ''] }, send), true);
    const err = await waitFor(() => frames.find((f) => f.m === 'series_error'));
    assert.strictEqual(err.p[0], 'cs_E');
    assert.strictEqual(err.p[1], 'sds_1');
  });

  await t('parseDesc handles "=" JSON and malformed descriptions', () => {
    const feed = new InvFeed();
    assert.strictEqual(feed.parseDesc('=' + JSON.stringify({ symbol: 'INV6497:NVDA' })), 'INV6497:NVDA');
    assert.strictEqual(feed.parseDesc('{"symbol":"TVC:GOLD"}'), 'TVC:GOLD');
    assert.strictEqual(feed.parseDesc('={"symbol":"NASDAQ:AAPL"...broken'), 'NASDAQ:AAPL');
    assert.strictEqual(feed.parseDesc('BINANCE:BTCUSDT'), 'BINANCE:BTCUSDT');
    assert.strictEqual(feed.parseDesc('INTERNAL:SEASONALS'), 'INTERNAL:SEASONALS');
    assert.strictEqual(feed.parseDesc(null), null);
  });

  await t('INTERNAL: series are forwarded to TradingView, not intercepted', () => {
    const feed = new InvFeed();
    feed.route({ m: 'resolve_symbol', p: ['cs_H', 'sds_sym_2', 'INTERNAL:SEASONALS'] }, () => {});
    const { frames, send } = collector();
    const handled = feed.route({ m: 'create_series', p: ['cs_H', 'sds_2', 's1', 'sds_sym_2', '1D', 300, ''] }, send);
    assert.strictEqual(handled, false, 'forwarded upstream');
    assert.strictEqual(frames.length, 0, 'no local frames');
  });

  await t('create_series with an unresolved symbolKey is forwarded', () => {
    const feed = new InvFeed();
    const { frames, send } = collector();
    // no resolve for sds_sym_unknown -> proName unknown -> forward to TV
    const handled = feed.route({ m: 'create_series', p: ['cs_G', 'sds_2', 's1', 'sds_sym_unknown', '1D', 300, ''] }, send);
    assert.strictEqual(handled, false);
    assert.strictEqual(frames.length, 0);
  });

  await t('series-scoped requests are absorbed only for an investing series', async () => {
    const feed = new InvFeed();
    // unknown series: forwarded (false)
    for (const m of ['request_more_tickmarks', 'get_first_bar_time', 'create_pointset', 'modify_pointset', 'remove_pointset']) {
      assert.strictEqual(feed.route({ m: m, p: ['cs', 'sds_1', 1] }, () => {}), false, m + ' forwarded when unknown');
    }
    await loadSeries(feed, INV_SYM, 'cs', 'sds_1', 'sds_sym_1', '1D');
    for (const m of ['request_more_tickmarks', 'get_first_bar_time', 'create_pointset', 'modify_pointset', 'remove_pointset']) {
      assert.strictEqual(feed.route({ m: m, p: ['cs', 'sds_1', 1] }, () => {}), true, m + ' absorbed for investing series');
    }
  });

  await t('remove_series drops server-side state and is swallowed', async () => {
    const feed = new InvFeed();
    await loadSeries(feed, INV_SYM, 'cs_F', 'sds_1', 'sds_sym_1', '1D');
    assert.strictEqual(feed.route({ m: 'remove_series', p: ['cs_F', 'sds_1'] }, () => {}), true);
    assert.strictEqual(feed.series.has('cs_F|sds_1'), false);
  });

  await t('remove_series for an unknown series is forwarded', () => {
    const feed = new InvFeed();
    assert.strictEqual(feed.route({ m: 'remove_series', p: ['cs_F', 'sds_1'] }, () => {}), false);
  });

  await t('intraday axis marks never carry a week/month/year span', () => {
    // A whole Monday of 1-minute bars. Calendar spans (>= 50) here made the
    // chart paint the same date on every bar of the day ("16 16 16 16").
    const monday = Math.floor(Date.UTC(2026, 10, 16, 0, 0, 0) / 1000);
    const bars = [];
    for (let i = 0; i < 1380; i++) bars.push({ t: monday + i * 60, o: 1, h: 1, l: 1, c: 1, v: 0 });
    const marks = marksFor(bars, -1380, 'pt1m');
    assert.strictEqual(marks.length, bars.length, 'one mark per bar');
    for (const [span] of marks) assert.ok(span < 50, 'intraday span stays below WEEK, got ' + span);
    assert.deepStrictEqual(marks[0], [40, monday, -1380], 'midnight is the single day mark');
    assert.strictEqual(marks[1][0], 20, 'next minute is a minute mark');
    assert.deepStrictEqual(marks[1380 - 1].slice(1), [bars[1379].t, -1], 'indices mirror the negative bar indices');
  });

  inv._setTransport(null);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
