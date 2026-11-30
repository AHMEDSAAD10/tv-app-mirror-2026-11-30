// Round-6 strategy runtime: the broker emulator, order functions, risk
// rules, variables, trade accessors, alert events, and the rollback /
// checkpoint discipline (Invariant S: streaming + tick storms == one-shot;
// truncate(n) + re-advance == from-scratch).
//
// Every fixture in test/fixtures/strategy/*.pine runs over the same 13
// hand-made bars and is checked against fills computed by hand here.

import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { compile, ScriptRunner, randomWalk } from '../index.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => readFileSync(join(here, 'fixtures', 'strategy', name + '.pine'), 'utf8');

// 13 hand-made hourly bars (mintick 0.01). Path: open->high->low->close when
// the open is nearer the high, else open->low->high->close.
//   i : open,  high,  low,   close
//   0 : 100,   101,   99,    100.5
//   1 : 100.5, 102,   100,   101.5
//   2 : 101.5, 103,   101,   102.5   (path o,l,h,c)
//   3 : 102.5, 103,   101,   101.5   (path o,h,l,c)
//   4 : 101.5, 102,   100,   100.5
//   5 : 100.5, 101,   99,    99.5
//   6 : 99.5,  101.5, 99,    101     (path o,l,h,c)
//   7 : 101,   101.5, 99.5,  100
//   8 : 100,   100.5, 98.5,  99
//   9 : 100.5, 101.5, 99.5,  100     (gap up: open 100.5 after close 99)
//   10: 100,   102,   99.5,  101.5   (path o,l,h,c)
//   11: 101.5, 102.5, 100,   100.5
//   12: 100.5, 101,   99,    99.5
const OHLC = [
  [100, 101, 99, 100.5], [100.5, 102, 100, 101.5], [101.5, 103, 101, 102.5],
  [102.5, 103, 101, 101.5], [101.5, 102, 100, 100.5], [100.5, 101, 99, 99.5],
  [99.5, 101.5, 99, 101], [101, 101.5, 99.5, 100], [100, 100.5, 98.5, 99],
  [100.5, 101.5, 99.5, 100], [100, 102, 99.5, 101.5], [101.5, 102.5, 100, 100.5],
  [100.5, 101, 99, 99.5],
];
const bars = OHLC.map(([o, h, l, c], i) => ({ time: 1700006400 + i * 3600, open: o, high: h, low: l, close: c, volume: 1000 }));
const cfg = { tickerid: 'TEST:SYM', resolution: '60', mintick: 0.01, currency: 'USD' };

function run(src, config, upto) {
  const data = upto === undefined ? bars.slice() : bars.slice(0, upto + 1);
  const r = new ScriptRunner(compile(src), { bars: data, config: { ...cfg, ...(config || {}) } });
  assert.ok(!r.error(), r.error() && r.error().message);
  return r;
}
const strat = (r) => r.outputs().find(o => o.kind === 'strategy');
const equityOf = (r) => strat(r).equity.toArray();
const plotOf = (r, title) => {
  const p = r.outputs().find(o => o.kind === 'plot' && o.title === title);
  return p ? p.values.toArray() : null;
};
function near(actual, expected, what, eps = 1e-9) {
  assert.ok(typeof actual === 'number' && Math.abs(actual - expected) < eps, `${what}: ${actual} != ${expected}`);
}
function filledOrder(o, id) {
  const list = o.orders.filter(x => x.id === id);
  assert.ok(list.length > 0, `no order '${id}'`);
  return list;
}
const sig = (r) => {
  const s = strat(r);
  return JSON.stringify({ orders: s.orders, trades: s.trades, equity: s.equity.toArray(),
    drawdown: s.drawdown.toArray(), summary: s.summary, open: s.openTrades });
};
// stream the bars with a tick storm on every forming bar; the final tick
// restores the true bar so the committed history equals the one-shot data
function streamWithStorm(src, data, config) {
  const r = new ScriptRunner(compile(src), { bars: [], config: { ...cfg, ...(config || {}) } });
  for (let i = 0; i < data.length; i++) {
    const b = data[i];
    r.onBar(b);
    for (const d of [0.3, -0.4, 0.1]) {
      r.onTick({ ...b, close: b.close + d, high: Math.max(b.high, b.close + d), low: Math.min(b.low, b.close + d) });
    }
    r.onTick({ ...b });
  }
  assert.ok(!r.error(), r.error() && r.error().message);
  return r;
}

// ---------------------------------------------------------------- fixtures

test('strategy fixture: market entry fills at the next bar open', () => {
  const r = run(fixture('market-entry'));
  const o = strat(r);
  const [e] = filledOrder(o, 'L');
  assert.deepStrictEqual([e.direction, e.type, e.qty, e.placedBar, e.fillBar, e.fillPrice, e.status],
    [1, 'market', 2, 1, 2, 101.5, 'filled']);
  const [x] = filledOrder(o, 'close');
  assert.deepStrictEqual([x.direction, x.qty, x.placedBar, x.fillBar, x.fillPrice, x.status],
    [-1, 2, 4, 5, 100.5, 'filled']);
  assert.strictEqual(o.orders.length, 2);
  assert.strictEqual(o.trades.length, 1);
  const t = o.trades[0];
  assert.deepStrictEqual([t.entryId, t.direction, t.qty, t.entryBar, t.entryPrice, t.exitBar, t.exitPrice], ['L', 1, 2, 2, 101.5, 5, 100.5]);
  near(t.profit, -2, 'profit');                 // (100.5 - 101.5) * 2
  near(t.commission, 0, 'commission');
  near(t.profitPercent, -2 / 203 * 100, 'profit %');
  near(t.maxRunup, 3, 'mfe');                    // high 103 on bars 2 and 3: (103 - 101.5) * 2
  near(t.maxDrawdown, -3, 'mae');               // low 100 on bar 4: (100 - 101.5) * 2
  const eq = equityOf(r);
  assert.strictEqual(eq.length, 13);
  near(eq[0], 10000, 'equity[0]'); near(eq[1], 10000, 'equity[1]');
  near(eq[2], 10002, 'equity[2]');            // (102.5 - 101.5) * 2 open
  near(eq[3], 10000, 'equity[3]'); near(eq[4], 9998, 'equity[4]');   // (100.5 - 101.5) * 2 open
  near(eq[5], 9998, 'equity[5]'); near(eq[12], 9998, 'equity[last]');
  const pos = plotOf(r, 'pos');
  assert.deepStrictEqual(pos.slice(0, 13).map(v => (Number.isNaN(v) ? null : v)), [0, 0, 2, 2, 2, 0, 0, 0, 0, 0, 0, 0, 0]);
  const s = o.summary;
  near(s.netprofit, -2, 'netprofit'); near(s.grossloss, -2, 'grossloss'); near(s.grossprofit, 0, 'grossprofit');
  assert.deepStrictEqual([s.closedtrades, s.wintrades, s.losstrades, s.eventrades, s.opentrades], [1, 0, 1, 0, 0]);
  near(s.winrate, 0, 'winrate'); near(s.profitFactor, 0, 'profit factor'); near(s.avgTrade, -2, 'avg trade');
  near(s.maxDrawdown, 4, 'max drawdown');       // peak 10002 (bar 2 close) -> 9998
  near(s.maxDrawdownPercent, 4 / 10002 * 100, 'max dd %');
  near(s.maxRunup, 2, 'max runup');
  near(s.openprofit, 0, 'openprofit');
});

test('strategy fixture: limit entry fills at the limit, at the open on gaps', () => {
  const o = strat(run(fixture('limit-entry')));
  const [l] = filledOrder(o, 'L');
  assert.deepStrictEqual([l.type, l.limitPrice, l.stopPrice, l.placedBar, l.fillBar, l.fillPrice], ['limit', 100.5, null, 1, 4, 100.5]);
  const [g] = filledOrder(o, 'G');
  assert.deepStrictEqual([g.placedBar, g.fillBar, g.fillPrice], [5, 6, 99.5]); // opens through the limit: the open wins (pyramiding=2)
  assert.strictEqual(o.trades.length, 0);
  assert.strictEqual(o.openTrades.length, 2);
  near(o.summary.openprofit, (99.5 - 100.5) + (99.5 - 99.5), 'open profit'); // marks at bar 12 close 99.5
});

test('strategy fixture: stop entry fills at the stop, at the open on gaps', () => {
  const o = strat(run(fixture('stop-entry')));
  const [s1] = filledOrder(o, 'S1');
  assert.deepStrictEqual([s1.type, s1.stopPrice, s1.placedBar, s1.fillBar, s1.fillPrice], ['stop', 103, 1, 2, 103]);
  const [s2] = filledOrder(o, 'S2');
  assert.deepStrictEqual([s2.stopPrice, s2.placedBar, s2.fillBar, s2.fillPrice], [100, 8, 9, 100.5]); // gap up through the stop
  const t = o.trades[0];
  assert.deepStrictEqual([t.entryBar, t.entryPrice, t.exitBar, t.exitPrice], [2, 103, 4, 101.5]);
  near(t.profit, -1.5, 'profit');
});

test('strategy fixture: strategy.exit bracket — the profit target fills, the stop cancels', () => {
  const o = strat(run(fixture('exit-profit')));
  const exits = o.orders.filter(x => x.id === 'X');
  assert.strictEqual(exits.length, 2);
  const lim = exits.find(x => x.type === 'limit'), stop = exits.find(x => x.type === 'stop');
  assert.deepStrictEqual([lim.entryId, lim.direction, lim.limitPrice, lim.placedBar, lim.fillBar, lim.fillPrice, lim.status],
    ['L', -1, 102.5, 2, 3, 102.5, 'filled']);
  assert.deepStrictEqual([stop.entryId, stop.stopPrice, stop.placedBar, stop.status, stop.fillBar], ['L', 101, 2, 'cancelled', null]);
  const t = o.trades[0];
  assert.deepStrictEqual([t.exitId, t.exitBar, t.exitPrice], ['X', 3, 102.5]);
  near(t.profit, 1, 'profit');
  near(o.summary.netprofit, 1, 'netprofit');
});

test('strategy fixture: strategy.exit stop loss fills inside the bar', () => {
  const o = strat(run(fixture('exit-loss')));
  const stop = o.orders.find(x => x.type === 'stop');
  assert.deepStrictEqual([stop.stopPrice, stop.placedBar, stop.fillBar, stop.fillPrice, stop.status], [99, 6, 8, 99, 'filled']);
  near(o.trades[0].profit, -0.5, 'profit');
});

test('strategy fixture: trailing stop follows the high', () => {
  const o = strat(run(fixture('trailing-stop')));
  const trail = o.orders.find(x => x.id === 'T');
  // high 103 on bar 2 activates it; the stop sits at 103 - 0.6 = 102.4 and
  // bar 3's low 101 (after its high) fills it there
  assert.deepStrictEqual([trail.type, trail.fillBar, trail.fillPrice], ['stop', 3, 102.4]);
  near(o.trades[0].profit, 0.9, 'profit');
});

test('strategy fixture: pyramiding=2 keeps two entries, the third is ignored', () => {
  const o = strat(run(fixture('pyramiding')));
  assert.strictEqual(o.orders.length, 2);
  assert.deepStrictEqual(o.orders.map(x => x.status), ['filled', 'filled']);
  assert.deepStrictEqual(o.orders.map(x => x.fillPrice), [100.5, 101.5]);
  assert.strictEqual(o.openTrades.length, 2);
  const r = run(fixture('pyramiding-zero'));
  const z = strat(r);
  assert.strictEqual(z.orders.length, 1);
  assert.strictEqual(z.openTrades.length, 1);
  const open = plotOf(r, 'open');
  assert.strictEqual(open[3], 1);
});

test('strategy fixture: OCA cancel drops the sibling order', () => {
  const o = strat(run(fixture('oca-cancel')));
  const [hi] = filledOrder(o, 'Hi');
  assert.deepStrictEqual([hi.fillBar, hi.fillPrice, hi.status], [2, 103, 'filled']);
  const [lo] = filledOrder(o, 'Lo');
  assert.deepStrictEqual([lo.status, lo.fillBar], ['cancelled', null]);
  assert.strictEqual(o.trades.length, 0);
  assert.strictEqual(o.openTrades.length, 1);
});

test('strategy fixture: close_all closes every open entry', () => {
  const o = strat(run(fixture('close-all')));
  const closes = o.orders.filter(x => x.id === 'close_all');
  assert.deepStrictEqual(closes.map(x => [x.direction, x.placedBar, x.fillBar, x.fillPrice, x.status]),
    [[-1, 3, 4, 101.5, 'filled'], [-1, 3, 4, 101.5, 'filled']]);
  assert.deepStrictEqual(o.trades.map(t => [t.entryBar, t.entryPrice, t.exitPrice, t.profit]), [[1, 100.5, 101.5, 1], [2, 101.5, 101.5, 0]]);
  assert.deepStrictEqual([o.summary.wintrades, o.summary.eventrades, o.summary.closedtrades, o.summary.opentrades], [1, 1, 2, 0]);
});

test('strategy fixture: process_orders_on_close fills on the recording bar', () => {
  const o = strat(run(fixture('process-orders-on-close')));
  const [e] = filledOrder(o, 'L');
  assert.deepStrictEqual([e.placedBar, e.fillBar, e.fillPrice], [1, 1, 101.5]);
  const [x] = filledOrder(o, 'close');
  assert.deepStrictEqual([x.placedBar, x.fillBar, x.fillPrice], [4, 4, 100.5]);
  near(o.trades[0].profit, -1, 'profit');
  near(equityOf(run(fixture('process-orders-on-close')))[1], 10000, 'equity[1]'); // flat at the close: filled at the close
});

test('strategy fixture: percent-of-equity sizing uses the bar close', () => {
  const o = strat(run(fixture('percent-of-equity')));
  const entries = o.orders.filter(x => x.id === 'L');
  assert.deepStrictEqual(entries.map(x => x.qty), [9, 9]);       // floor(1000/101.5)=9, floor(999.1/101)=9
  assert.deepStrictEqual(entries.map(x => [x.fillBar, x.fillPrice]), [[2, 101.5], [7, 101]]);
  assert.deepStrictEqual(o.trades.map(t => t.profit).map(v => +v.toFixed(9)), [-9, -4.5]);
  near(o.summary.netprofit, -13.5, 'netprofit');
});

test('strategy fixture: short trade', () => {
  const r = run(fixture('short-trade'));
  const o = strat(r);
  const [s] = filledOrder(o, 'S');
  assert.deepStrictEqual([s.direction, s.fillBar, s.fillPrice], [-1, 2, 101.5]);
  const pos = plotOf(r, 'pos');
  assert.strictEqual(pos[3], -2);
  assert.strictEqual(pos[1], 0);
  near(o.trades[0].profit, 2, 'profit'); // (100.5 - 101.5) * 2 * -1
  near(o.summary.winrate, 100, 'winrate');
  assert.ok(Number.isNaN(o.summary.profitFactor), 'profit factor is na without a loss');
});

test('strategy fixture: commission and slippage are in the fills', () => {
  const r = run(fixture('commission-slippage'));
  const o = strat(r);
  const [e] = filledOrder(o, 'L');
  near(e.fillPrice, 101.52, 'entry fill');      // 101.5 + 2 ticks
  near(e.commission, 0.20304, 'entry commission'); // 0.1% of 101.52 * 2
  const [x] = filledOrder(o, 'close');
  near(x.fillPrice, 100.48, 'exit fill');       // 100.5 - 2 ticks
  near(x.commission, 0.20096, 'exit commission');
  near(o.trades[0].commission, 0.404, 'trade commission');
  near(o.trades[0].profit, -2.484, 'profit');
  const eq = equityOf(r);
  near(eq[4], 9997.75696, 'equity[4]');         // 10000 + (100.5 - 101.52) * 2 - 0.20304
  near(eq[5], 9997.516, 'equity[5]');
});

// ----------------------------------------------------------- invariants

const ALL_FIXTURES = ['market-entry', 'limit-entry', 'stop-entry', 'exit-profit', 'exit-loss', 'trailing-stop',
  'pyramiding', 'pyramiding-zero', 'oca-cancel', 'close-all', 'process-orders-on-close', 'percent-of-equity',
  'short-trade', 'commission-slippage'];

test('strategy: every fixture — streaming + tick storm on each bar == one-shot', () => {
  for (const name of ALL_FIXTURES) {
    const src = fixture(name);
    const one = run(src);
    const two = streamWithStorm(src, bars);
    assert.strictEqual(sig(two), sig(one), name);
  }
});

test('strategy: every fixture — truncate(n) + re-advance == from-scratch', () => {
  for (const name of ALL_FIXTURES) {
    const src = fixture(name);
    const full = sig(run(src));
    const r = new ScriptRunner(compile(src), { bars: bars.slice(), config: cfg });
    for (const cut of [11, 6, 4, 2, 0]) {
      r.truncate(cut);
      assert.ok(!r.error(), name + ' cut ' + cut + ': ' + (r.error() && r.error().message));
      const fresh = run(src, cut);
      const freshCut = new ScriptRunner(compile(src), { bars: bars.slice(0, cut + 1), config: cfg });
      assert.strictEqual(sig(r), sig(freshCut), name + ' after truncate(' + cut + ')');
      // re-advance bar by bar to the full history
      for (let k = cut + 1; k < bars.length; k++) r.onBar(bars[k]);
      assert.strictEqual(sig(r), full, name + ' re-advanced from ' + cut);
    }
  }
});

test('strategy: checkpoints carry the broker state (long history, cuts across checkpoints)', () => {
  const big = randomWalk({ count: 600, seed: 42, start: 100, vol: 1, t0: 1700006400, step: 3600 });
  const src = `//@version=5
strategy("EMA cross", initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=10,
     commission_type=strategy.commission.percent, commission_value=0.1, slippage=2, pyramiding=1)
fast = ta.ema(close, 10)
slow = ta.ema(close, 30)
if ta.crossover(fast, slow)
    strategy.entry("L", strategy.long)
if ta.crossunder(fast, slow)
    strategy.close("L")
strategy.exit("X", "L", loss=100)
plot(fast)
`;
  const one = new ScriptRunner(compile(src), { bars: big.slice(), config: cfg });
  assert.ok(!one.error(), one.error() && one.error().message);
  const full = sig(one);
  const r = new ScriptRunner(compile(src), { bars: big.slice(), config: cfg });
  for (const cut of [597, 512, 300, 33, 31, 5]) {
    r.truncate(cut);
    assert.ok(!r.error(), 'cut ' + cut + ': ' + (r.error() && r.error().message));
    const fresh = new ScriptRunner(compile(src), { bars: big.slice(0, cut + 1), config: cfg });
    assert.strictEqual(sig(r), sig(fresh), 'truncate(' + cut + ') == from-scratch');
    for (let k = cut + 1; k < big.length; k++) r.onBar(big[k]);
    assert.strictEqual(sig(r), full, 're-advanced from ' + cut);
  }
  assert.ok(strat(one).orders.length > 10, 'the scenario trades');
});

// ------------------------------------------------------- broker mechanics

test('strategy: calc_on_order_fills recalculates at the fill', () => {
  const src = (on) => `//@version=5
strategy("COF", initial_capital=10000, default_qty_value=1, calc_on_order_fills=${on})
if bar_index == 1
    strategy.entry("L", strategy.long)
if strategy.position_size > 0
    strategy.exit("X", "L", profit=50)
plot(close)
`;
  const on = strat(run(src(true)));
  // the exit is placed by the recalculation at bar 2's open and is live
  // from there: bar 2's high 103 reaches 101.5 + 0.5 = 102 on the way up
  assert.deepStrictEqual([on.trades[0].exitBar, on.trades[0].exitPrice], [2, 102]);
  near(on.trades[0].profit, 0.5, 'profit');
  const off = strat(run(src(false)));
  // without it the exit is placed at bar 2's close: bar 3 opens at 102.5
  assert.deepStrictEqual([off.trades[0].exitBar, off.trades[0].exitPrice], [3, 102.5]);
  near(off.trades[0].profit, 1, 'profit');
  assert.strictEqual(sig(streamWithStorm(src(true), bars)), sig(run(src(true))), 'invariant S with calc_on_order_fills');
});

test('strategy: alert_message on fills, disable_alert suppresses, placeholders expand', () => {
  const r = run(fixture('commission-slippage'));
  const fills = r.runtime().alertEvents.filter(e => e.kind === 'order_fill');
  assert.strictEqual(fills.length, 1);          // the exit has disable_alert=true
  assert.deepStrictEqual([fills[0].barIndex, fills[0].orderId, fills[0].message], [2, 'L', 'entry buy']);
  const src = `//@version=5
strategy("Alerts", initial_capital=10000, default_qty_value=3)
if bar_index == 1
    strategy.entry("L", strategy.long, comment="c1", alert_message="{{strategy.order.id}} {{strategy.order.contracts}} @ {{strategy.order.price}} pos {{strategy.position_size}}")
plot(close)
`;
  const ev = run(src).runtime().alertEvents.filter(e => e.kind === 'order_fill');
  assert.strictEqual(ev.length, 1);
  assert.strictEqual(ev[0].message, 'L 3 @ 101.5 pos 3');
});

test('strategy: strategy.order nets the position, strategy.entry reverses it', () => {
  const src = (cmd) => `//@version=5
strategy("Net", initial_capital=10000, default_qty_value=2)
if bar_index == 1
    strategy.entry("L", strategy.long)
if bar_index == 3
    ${cmd}
plot(strategy.position_size, "pos")
`;
  const net = plotOf(run(src('strategy.order("S", strategy.short, qty=5)')), 'pos');
  assert.deepStrictEqual(net.slice(0, 8), [0, 0, 2, 2, -3, -3, -3, -3]); // placed bar 3, fills bar 4: closes 2, opens 3 short
  const rev = plotOf(run(src('strategy.entry("S", strategy.short)')), 'pos');
  assert.deepStrictEqual(rev.slice(0, 8), [0, 0, 2, 2, -2, -2, -2, -2]); // the entry's qty is the target position
  const trades = strat(run(src('strategy.entry("S", strategy.short)'))).trades;
  assert.deepStrictEqual(trades.map(t => [t.entryId, t.exitId]), [['L', 'S']]); // the reversal closes "L"
});

test('strategy: commission types — cash per contract and cash per order', () => {
  const src = (type) => `//@version=5
strategy("Comm", initial_capital=10000, default_qty_value=4, commission_type=${type}, commission_value=0.5)
if bar_index == 1
    strategy.entry("L", strategy.long)
if bar_index == 4
    strategy.close("L")
plot(close)
`;
  const cpc = strat(run(src('strategy.commission.cash_per_contract'))).trades[0];
  near(cpc.commission, 4, 'cash_per_contract: 0.5 * 4 units * 2 fills');
  const cpo = strat(run(src('strategy.commission.cash_per_order'))).trades[0];
  near(cpo.commission, 1, 'cash_per_order: 0.5 * 2 orders');
  near(cpo.profit, -5, 'profit');               // (100.5 - 101.5) * 4 - 1
});

test('strategy: risk rules — max_position_size, allow_entry_in, max_intraday_filled_orders, max_intraday_loss', () => {
  const cap = strat(run(`//@version=5
strategy("Cap", initial_capital=10000, default_qty_value=5)
strategy.risk.max_position_size(1)
if bar_index == 1
    strategy.entry("L", strategy.long)
plot(close)
`)).orders;
  assert.deepStrictEqual(cap.map(o => [o.qty, o.status]), [[1, 'filled']]);

  const dir = strat(run(`//@version=5
strategy("Dir", initial_capital=10000, default_qty_value=1)
strategy.risk.allow_entry_in(strategy.short)
if bar_index == 1
    strategy.entry("L", strategy.long)
if bar_index == 2
    strategy.entry("S", strategy.short)
plot(close)
`)).orders;
  assert.deepStrictEqual(dir.map(o => [o.id, o.direction]), [['S', -1]]);   // the long entry is never placed

  const counted = strat(run(`//@version=5
strategy("Count", initial_capital=10000, default_qty_value=1, pyramiding=3)
strategy.risk.max_intraday_filled_orders(1)
if bar_index <= 2
    strategy.entry("L", strategy.long)
plot(close)
`)).orders;
  assert.strictEqual(counted.length, 1);       // after the first fill the day's budget is used up

  const loss = strat(run(`//@version=5
strategy("Loss", initial_capital=10000, default_qty_value=5)
strategy.risk.max_intraday_loss(1, strategy.cash)
if bar_index == 1
    strategy.entry("L", strategy.long)
if bar_index == 6
    strategy.entry("L", strategy.long)
plot(close)
`));
  // bar 4 closes at 100.5: 5 units * -1 = -5 for the day -> halt: the
  // position is closed on bar 5's open and the bar-6 entry is refused
  assert.deepStrictEqual(loss.orders.map(o => [o.id, o.direction, o.placedBar, o.fillBar, o.status]),
    [['L', 1, 1, 2, 'filled'], ['risk:max_intraday_loss', -1, 4, 5, 'filled']]);
  assert.strictEqual(loss.summary.opentrades, 0);
  near(loss.trades[0].profit, -5, 'profit');
});

test('strategy: trade accessors — every field, na out of range', () => {
  const src = `//@version=5
strategy("Acc", initial_capital=10000, default_qty_value=2)
if bar_index == 1
    strategy.entry("L", strategy.long, comment="why")
if bar_index == 4
    strategy.close("L", comment="because")
plot(strategy.opentrades.entry_price(0), "oep")
plot(strategy.opentrades.size(0), "osz")
plot(strategy.opentrades.profit(0), "opr")
plot(strategy.opentrades.commission(0), "ocm")
plot(strategy.opentrades.exit_price(0), "oxp")
plot(strategy.closedtrades.profit(0), "cpr")
plot(strategy.closedtrades.profit(5), "oob")
plot(strategy.closedtrades.exit_bar_index(0), "ceb")
plot(strategy.closedtrades.max_drawdown(0), "cmd")
plot(strategy.equity, "eq")
plot(strategy.netprofit, "np")
plot(strategy.winrate, "wr")
plot(strategy.position_avg_price, "ap")
plot(strategy.account_currency == "USD" ? 1 : 0, "cc")
`;
  const r = run(src);
  const st = r.runtime();
  const stOpen = run(src, { }, 4).runtime(); // history through bar 4's close: the trade is still open
  assert.strictEqual(stOpen.strat.tradeField('open', 'entry_id', 0), 'L');
  assert.strictEqual(stOpen.strat.tradeField('open', 'entry_comment', 0), 'why');
  assert.strictEqual(st.strat.tradeField('closed', 'entry_comment', 0), 'why');
  assert.strictEqual(st.strat.tradeField('closed', 'exit_comment', 0), 'because');
  assert.ok(Number.isNaN(st.strat.tradeField('closed', 'entry_id', 3)), 'out of range is na');
  assert.ok(Number.isNaN(st.strat.tradeField('open', 'entry_id', 0)), 'no open trade at the end: na');
  const oep = plotOf(r, 'oep'), osz = plotOf(r, 'osz'), opr = plotOf(r, 'opr'), oxp = plotOf(r, 'oxp');
  assert.deepStrictEqual([oep[2], oep[3], oep[4]], [101.5, 101.5, 101.5]);
  assert.ok(Number.isNaN(oep[5]), 'accessor of a closed trade is na');
  assert.deepStrictEqual([osz[2], osz[3]], [2, 2]);
  assert.deepStrictEqual(opr.slice(2, 6), [2, 0, -2, NaN]); // marked at each close: 102.5, 101.5, 100.5
  assert.ok(oxp.every(Number.isNaN), 'exit_* of an open trade is na');
  const cpr = plotOf(r, 'cpr'), ceb = plotOf(r, 'ceb'), cmd = plotOf(r, 'cmd');
  assert.ok(Number.isNaN(cpr[4]));
  near(cpr[5], -2, 'closed profit'); near(ceb[5], 5, 'closed exit bar'); near(cmd[5], -3, 'closed MAE');
  assert.ok(plotOf(r, 'oob').every(Number.isNaN));
  const eq = plotOf(r, 'eq'), np = plotOf(r, 'np'), wr = plotOf(r, 'wr'), ap = plotOf(r, 'ap');
  near(eq[4], 9998, 'strategy.equity during the bar'); near(np[4], 0, 'netprofit while open'); near(np[5], -2, 'netprofit after close');
  near(wr[5], 0, 'winrate'); near(ap[3], 101.5, 'avg price'); assert.ok(Number.isNaN(ap[5]), 'avg price flat: na');
  assert.deepStrictEqual(plotOf(r, 'cc').slice(0, 3), [1, 1, 1]);
});

test('strategy: close_entries_rule — FIFO keeps exits on their entry, ANY closes any entry', () => {
  const src = (rule) => `//@version=5
strategy("Rule", initial_capital=10000, default_qty_value=1, pyramiding=2, close_entries_rule="${rule}")
if bar_index == 0
    strategy.entry("A", strategy.long)
if bar_index == 1
    strategy.entry("B", strategy.long)
strategy.exit("X", "B", profit=200)
plot(strategy.closedtrades, "closed")
`;
  const fifo = plotOf(run(src('FIFO')), 'closed');
  const any = plotOf(run(src('ANY')), 'closed');
  assert.strictEqual(fifo[3], 0);  // "X" only guards "B" (target 103.5): bar 3 leaves it alone
  assert.strictEqual(any[3], 1);   // ANY: "A" is eligible and its target 102.5 fills at bar 3's open
  assert.deepStrictEqual(strat(run(src('ANY'))).trades.map(t => t.entryId), ['A']);
});

test('strategy: cancel and cancel_all drop pending orders', () => {
  const r = run(`//@version=5
strategy("Cancel", initial_capital=10000, default_qty_value=1)
if bar_index == 1
    strategy.entry("L", strategy.long, limit=90)
if bar_index == 3
    strategy.cancel("L")
if bar_index == 4
    strategy.entry("M", strategy.long, limit=90)
if bar_index == 5
    strategy.cancel_all()
plot(close)
`);
  const o = strat(r);
  assert.deepStrictEqual(o.orders.map(x => [x.id, x.status, x.fillBar]), [['L', 'cancelled', null], ['M', 'cancelled', null]]);
});

test('strategy: stop-limit entry — the stop triggers, the limit caps the price', () => {
  const o = strat(run(`//@version=5
strategy("SL", initial_capital=10000, default_qty_value=1, slippage=0)
if bar_index == 1
    strategy.entry("SL", strategy.long, stop=102, limit=102.5)
plot(close)
`));
  const [rec] = filledOrder(o, 'SL');
  assert.deepStrictEqual([rec.type, rec.stopPrice, rec.limitPrice, rec.fillBar, rec.fillPrice], ['stop', 102, 102.5, 2, 102]);
});

test('strategy: slippage is adverse on stops, never on limits', () => {
  const src = `//@version=5
strategy("Slip", initial_capital=10000, default_qty_value=1, slippage=3)
if bar_index == 1
    strategy.entry("ST", strategy.long, stop=103)
if bar_index == 1
    strategy.entry("LM", strategy.long, limit=100.5)
plot(close)
`;
  const o = strat(run(src, { ...cfg }));
  // stop: 103 + 0.03 on bar 2; limit (after the stop entry, same direction,
  // pyramiding 0) is refused -> use a pyramiding=2 variant for the limit
  near(filledOrder(o, 'ST')[0].fillPrice, 103.03, 'stop fill + slippage');
  const o2 = strat(run(src.replace('slippage=3', 'slippage=3, pyramiding=2')));
  near(filledOrder(o2, 'LM')[0].fillPrice, 100.5, 'limit fill: no slippage');
});

test('strategy: statistics recomputed independently from the equity curve', () => {
  const r = run(fixture('percent-of-equity'));
  const s = strat(r).summary;
  const eq = equityOf(r);
  const prev = [10000, ...eq.slice(0, -1)];
  const rf = Math.pow(1.02, 1 / (365 * 24)) - 1;
  const x = eq.map((e, i) => e / prev[i] - 1 - rf);
  const mean = x.reduce((a, b) => a + b, 0) / x.length;
  const sd = Math.sqrt(x.reduce((a, b) => a + (b - mean) ** 2, 0) / (x.length - 1));
  near(s.sharpe, mean / sd, 'sharpe', 1e-12);
  const dn = x.filter(v => v < 0);
  near(s.sortino, mean / Math.sqrt(dn.reduce((a, b) => a + b * b, 0) / dn.length), 'sortino', 1e-12);
  let peak = -Infinity, maxDd = 0, maxDdPct = 0;
  for (const e of eq) { peak = Math.max(peak, e); maxDd = Math.max(maxDd, peak - e); maxDdPct = Math.max(maxDdPct, (peak - e) / peak * 100); }
  near(s.maxDrawdown, maxDd, 'max drawdown', 1e-12);
  near(s.maxDrawdownPercent, maxDdPct, 'max dd %', 1e-12);
  near(s.avgTrade, -13.5 / 2, 'avg trade');
  near(s.avgTrade, -6.75, 'avg trade');
  // Pine-side variables agree with the summary on the last bar
  const v = run(`//@version=5
strategy("V", initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=10)
if bar_index == 1
    strategy.entry("L", strategy.long)
if bar_index == 4
    strategy.close("L")
if bar_index == 6
    strategy.entry("L", strategy.long)
if bar_index == 8
    strategy.close("L")
plot(strategy.sharpe_ratio, "sh")
plot(strategy.sortino_ratio, "so")
plot(strategy.max_drawdown, "dd")
plot(strategy.max_drawdown_percent, "ddp")
plot(strategy.max_runup, "ru")
plot(strategy.avg_losing_trade, "alt")
plot(strategy.closedtrades, "ct")
plot(strategy.opentrades, "ot")
plot(strategy.initial_capital, "ic")
`);
  near(plotOf(v, 'sh')[12], s.sharpe, 'strategy.sharpe_ratio', 1e-12);
  near(plotOf(v, 'so')[12], s.sortino, 'strategy.sortino_ratio', 1e-12);
  near(plotOf(v, 'dd')[12], s.maxDrawdown, 'strategy.max_drawdown', 1e-12);
  near(plotOf(v, 'ddp')[12], s.maxDrawdownPercent, 'strategy.max_drawdown_percent', 1e-12);
  near(plotOf(v, 'alt')[12], -6.75, 'strategy.avg_losing_trade');
  assert.deepStrictEqual([plotOf(v, 'ct')[12], plotOf(v, 'ot')[12], plotOf(v, 'ic')[12]], [2, 0, 10000]);
});

// ------------------------------------------------------- compile surface

test('strategy: declaration surface — every documented argument, misspellings error, constants resolve', () => {
  const full = `//@version=5
strategy("Full", shorttitle="F", overlay=true, format=format.price, precision=2, scale=scale.right,
     max_bars_back=100, max_lines_count=5, max_labels_count=5, max_boxes_count=5, max_polylines_count=5, max_tables_count=5,
     explicit_plot_zorder=true, dynamic_requests=true, behind_chart=false,
     initial_capital=5000, currency=currency.EUR, default_qty_type=strategy.percent_of_equity_leverage, default_qty_value=25,
     commission_type=strategy.commission.cash_per_order, commission_value=1.5, slippage=1, pyramiding=4,
     process_orders_on_close=true, calc_on_order_fills=true, calc_on_every_tick=true, close_entries_rule="ANY",
     margin_long=10, margin_short=20, risk_free_rate=0, use_bar_magnifier=true, fill_orders_on_standard_ohlc=true)
plot(strategy.initial_capital)
plot(strategy.account_currency == "EUR" ? 1 : 0)
plot(strategy.long + strategy.short + strategy.both + strategy.direction.long + strategy.direction.short)
plot(strategy.fixed + strategy.cash + strategy.percent_of_equity + strategy.percent_of_equity_leverage)
plot(strategy.commission.percent + strategy.commission.cash_per_contract + strategy.commission.cash_per_order)
plot(strategy.oca.none + strategy.oca.cancel + strategy.oca.reduce)
plot(strategy.alert.freq_all + strategy.alert.freq_once_per_bar + strategy.alert.freq_once_per_bar_close)
`;
  const prog = compile(full);
  const r = new ScriptRunner(prog, { bars: bars.slice(), config: cfg });
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(strat(r).summary.initialCapital, 5000);
  const untitled = r.outputs().filter(o => o.kind === 'plot');
  assert.strictEqual(untitled[0].values.toArray()[0], 5000);
  assert.strictEqual(untitled[1].values.toArray()[0], 1);
  assert.strictEqual(strat(r).orders.length, 0);
  assert.deepStrictEqual([prog.decl.kind, prog.decl.overlay, prog.decl.strategy.pyramiding, prog.decl.strategy.close_entries_rule], ['strategy', true, 4, 'ANY']);
  assert.throws(() => compile('//@version=5\nstrategy("x", initial_capitl=1)\nplot(close)\n'), /Unknown argument 'initial_capitl' for strategy/);
  assert.throws(() => compile('//@version=5\nstrategy("x")\nstrategy.entry("L", strategy.long, qtyy=1)\nplot(close)\n'), /Unknown argument 'qtyy'/);
  const failing = (src) => { const x = new ScriptRunner(compile(src), { bars: bars.slice(), config: cfg }); return x.error() ? x.error().message : 'no error'; };
  assert.match(failing('//@version=5\nstrategy("x")\nstrategy.exit("X", "L", qty=1, qty_percent=50)\nplot(close)\n'), /mutually exclusive/);
  assert.match(failing('//@version=5\nstrategy("x")\nstrategy.exit("X", "L")\nplot(close)\n'), /at least one of profit/);
});

test('strategy: request.security is allowed in a strategy, order calls inside it are rejected', () => {
  const src = `//@version=5
strategy("Sec", initial_capital=10000, default_qty_value=1)
d = request.security(syminfo.tickerid, "D", close[1], barmerge.gaps_off, barmerge.lookahead_off)
if bar_index == 1
    strategy.entry("L", strategy.long)
plot(d)
plot(close)
`;
  const r = run(src);
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(strat(r).orders.length, 1);
  assert.throws(() => compile(src.replace('strategy.entry("L", strategy.long)', 'x = request.security(syminfo.tickerid, "D", strategy.entry("L", strategy.long))')), /cannot place orders inside request\.security/);
  assert.throws(() => compile(src.replace('plot(d)', 'plot(request.security(syminfo.tickerid, "D", strategy.position_size))')), /request\.security/);
});
