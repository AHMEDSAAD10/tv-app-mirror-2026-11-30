// Offline check for the Bar Replay resolution-change fix.
//
// Switching to a lower timeframe during an intraday replay makes the chart ask
// the feed for the new series; the feed answers from the live edge. With a
// replay point days back, every bar is later than the point, the replay cap
// drops them all and the chart goes blank.
//
// tv-agg now turns that resolution change into a remove+create that asks for
// enough bars to reach past the replay point, so the cap leaves a full
// pre-point window. It also drops state that belonged to the old timeframe:
// the recorded history (Forward must not append a 1h bar as a 5m bar), the
// prefetched block and the chart's next-bar index.
//
// Run: node test-replay-res.js
'use strict';

const assert = require('assert');
const { TvAggregator } = require('./tv-agg');

const fail = [];
function check(name, fn) {
  try { fn(); console.log('ok   ' + name); }
  catch (e) { fail.push(name + ': ' + e.message); console.log('FAIL ' + name + ': ' + e.message); }
}

const agg = new TvAggregator({ debug: false, trace: false, barsetRenko: false });
const RS = 'rs_test';
const CS = 'cs_test';
const SYM = 'OANDA:XAUUSD';
const seriesKey = 'sds_1';
const tpl = 'sds_sym_1';
const now = Math.floor(Date.now() / 1000);
// A replay point ~9 days back: further than the feed's default 300-bar 5m
// window reaches, but inside a 1200-bar 1h window.
const point = Math.floor((now - 9 * 86400) / 3600) * 3600;

function seriesObj(times) {
  const s = times.map(function (t, n) {
    return { i: n, v: [t, 100 + n, 101 + n, 99 + n, 100.5 + n, 10] };
  });
  return { [seriesKey]: { ns: { name: 'XAUUSD' }, t: seriesKey, s: s } };
}
function tsu(times) {
  return { m: 'timescale_update', p: [CS, seriesObj(times), { index: 0, changes: times.slice(), marks: [] }] };
}
function chartBars(res) {
  if (!res || !res.length) return null;
  for (const one of res) {
    if (one && one.m === 'timescale_update' && one.p && one.p[1] && one.p[1][seriesKey]) {
      const node = one.p[1][seriesKey];
      if (Array.isArray(node.s)) return node.s;
    }
  }
  return null;
}
function windowEndingAt(end, count, sec) {
  const out = [];
  for (let i = count - 1; i >= 0; i--) out.push(end - i * sec);
  return out;
}

// ---------------------------------------------------------------- 1h replay
agg.onClientMessage({ m: 'replay_create_session', p: [RS] });
agg.onClientMessage({ m: 'replay_get_depth', p: [RS, 's1', SYM, '60'] });
agg.onClientMessage({ m: 'replay_add_series', p: [RS, 's1', SYM, '60'] });
agg.onClientMessage({ m: 'replay_reset', p: [RS, 't0', point] });
agg.onServerMessage({ m: 'series_loading', p: [CS, seriesKey, 'replay'] });
const hourTimes = windowEndingAt(point, 1200, 3600);
let res = agg.onServerMessage(tsu(hourTimes));
agg.onServerMessage({ m: 'series_completed', p: [CS, seriesKey, 'replay'] });

check('1h replay load reaches the chart intact', function () {
  const bars = chartBars(res);
  assert(bars && bars.length === 1200, 'expected 1200 bars, got ' + (bars && bars.length));
  assert.strictEqual(bars[bars.length - 1].v[0], point, 'last bar is not the replay point');
});

// ------------------------------------------------- 1h -> 5m during replay
agg.onClientMessage({ m: 'replay_get_depth', p: [RS, 's1', SYM, '5'] });
agg.onClientMessage({ m: 'replay_add_series', p: [RS, 's1', SYM, '5'] });
agg.onClientMessage({ m: 'replay_remove_series', p: [RS, 's1', SYM, '60'] });

check('resolution switch drops the previous timeframe history', function () {
  assert.strictEqual(agg.takeNextBar(RS, now), null, 'a 1h bar is still served as the next 5m bar');
});

const rewrite = agg.onClientMessage({ m: 'modify_series', p: [CS, seriesKey, 's3', tpl, '5', ''] });

check('resolution change asks for a window deep enough to reach the point', function () {
  assert(Array.isArray(rewrite) && rewrite.length === 2, 'expected remove+create, got ' + JSON.stringify(rewrite));
  assert.strictEqual(rewrite[0].m, 'remove_series');
  const cs = rewrite[1];
  assert.strictEqual(cs.m, 'create_series');
  assert.strictEqual(cs.p[4], '5', 'wrong resolution on the deep create');
  const need = Math.ceil((now - point) / 300) + 300;
  assert(cs.p[5] >= Math.min(need, 5000), 'count ' + cs.p[5] + ' does not reach the point (need ~' + need + ')');
});

// The feed answers the deep create from the live edge.
const edge = Math.floor(now / 300) * 300;
const deepTimes = windowEndingAt(edge, rewrite[1].p[5], 300);
res = agg.onServerMessage(tsu(deepTimes));

check('deep window reaches the chart, ending at the replay point', function () {
  const bars = chartBars(res);
  assert(bars, 'no timescale_update for the switched series');
  assert(bars.length > 0, 'the chart got an empty series (the reported bug)');
  assert.strictEqual(bars[bars.length - 1].v[0], point, 'window does not end at the replay point');
  assert(bars.every(function (b) { return b.v[0] <= point; }), 'a bar later than the point leaked through');
});
agg.onServerMessage({ m: 'series_completed', p: [CS, seriesKey, 'replay'] });

// --------------------------------------------------- live edge still capped
// A stray live-edge update must not repopulate the step history.
const before = agg.takeNextBar(RS, now);
check('live-edge bars are dropped and never become the next Forward bar', function () {
  res = agg.onServerMessage(tsu(windowEndingAt(edge, 300, 300)));
  const bars = chartBars(res);
  assert(bars && bars.length === 0, 'live-edge bars reached the chart');
  const nx = agg.takeNextBar(RS, now);
  assert(!nx || nx.v[0] <= point, 'Forward would jump to ' + (nx && nx.v[0]));
});

// ----------------------------------------------------------------- Forward
const pfMsg = agg.beginPrefetch(RS);
check('Forward prefetch asks for the block after the point', function () {
  assert(pfMsg && pfMsg.m === 'replay_reset', 'no prefetch reset requested');
  assert(pfMsg.p[2] > point, 'prefetch target is not after the point');
});
const target = pfMsg.p[2];
const pfTimes = windowEndingAt(target, 300, 300);
res = agg.onServerMessage({ m: 'series_loading', p: [CS, seriesKey, 'replay'] });
check('prefetch reload is not forwarded', function () {
  assert.deepStrictEqual(res, []);
});
res = agg.onServerMessage(tsu(pfTimes));
check('prefetch bars are cached, not drawn', function () {
  assert.deepStrictEqual(res, []);
  assert(agg.cacheSize(RS) > 0, 'nothing cached');
});
res = agg.onServerMessage({ m: 'series_completed', p: [CS, seriesKey, 'replay'] });
check('prefetch completion is swallowed', function () {
  assert.deepStrictEqual(res, []);
});

const next = agg.takeNextBar(RS, now);
check('Forward advances one 5m bar, not one 1h bar', function () {
  assert(next, 'no next bar available after the prefetch');
  assert.strictEqual(next.v[0], point + 300, 'next bar at ' + next.v[0] + ', expected ' + (point + 300));
});

check('Forward index continues from the reloaded window', function () {
  const idx = agg.nextClientIndex(RS);
  assert(idx > 299 && idx < 6000, 'unexpected next client index ' + idx);
});

// -------------------------------------- 5m -> 1h, back to the original timeframe
// The chart asks the feed for the 1h series on a brand-new chart session. The
// tracked series key and data session still named the 5m load, so the replay
// cap never matched that reply and live 1h bars reached the chart: the window
// ran to the live edge and the price scale squeezed everything into a sliver.
const CS2 = 'cs_test2';
agg.onClientMessage({ m: 'replay_get_depth', p: [RS, 's1', SYM, '60'] });
agg.onClientMessage({ m: 'replay_add_series', p: [RS, 's1', SYM, '60'] });

check('switching back drops the chart session of the old timeframe', function () {
  const st = agg.replay.get(RS);
  assert.strictEqual(st.dataSession, null, 'data session from the previous timeframe is still tracked');
  assert.strictEqual(st.seriesKey, seriesKey, 'the series key the client reuses was dropped');
});

// An hourly default window already reaches nine days back, so the switch back
// needs no deep create: the plain modify_series is correct here.
const back = agg.onClientMessage({ m: 'modify_series', p: [CS, seriesKey, 's3', tpl, '60', ''] });
check('switch back leaves an already deep hourly window alone', function () {
  // The message is forwarded as-is, so no remove+create rewrite comes back.
  assert(back && back.m === 'modify_series', 'unexpected rewrite: ' + JSON.stringify(back));
  assert.strictEqual(back.p[4], '60');
});

// The feed answers from the live edge on a chart session it never used before.
const edgeH = Math.floor(now / 3600) * 3600;
agg.onServerMessage({ m: 'series_loading', p: [CS2, seriesKey, 'replay'] });
res = agg.onServerMessage({ m: 'timescale_update', p: [CS2, seriesObj(windowEndingAt(edgeH, 300, 3600)), { index: 0, changes: [], marks: [] }] });

check('switch back never draws live hourly bars past the point', function () {
  assert.strictEqual(agg.replay.get(RS).dataSession, CS2, 'the new chart session was not adopted');
  const bars = chartBars(res);
  assert(bars && bars.length > 0, 'the chart got an empty series');
  assert.strictEqual(bars[bars.length - 1].v[0], point, 'window does not end at the replay point');
  assert(bars.every(function (b) { return b.v[0] <= point; }), 'a bar later than the point leaked through');
});
agg.onServerMessage({ m: 'series_completed', p: [CS2, seriesKey, 'replay'] });

check('Forward still steps one hour after the switch back', function () {
  const st = agg.replay.get(RS);
  const nx = agg.takeNextBar(RS, now);
  assert(!nx || (nx.v[0] > point - 1 && nx.v[0] <= now), 'Forward would jump to ' + (nx && nx.v[0]));
  assert.strictEqual(st.resSec, 3600, 'session is not tracking the 1h resolution');
});

// ------------------------------------------------------------- reporting
if (fail.length) {
  console.error('\n' + fail.length + ' check(s) failed');
  process.exit(1);
}
console.log('\nPASS (all checks)');