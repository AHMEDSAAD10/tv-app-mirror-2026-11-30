// strategy.* — TradingView's strategy runtime: the broker emulator, the
// order book, position/trade accounting and the strategy.* variables.
//
// One StrategyState lives on a strategy script's runtime (rt.strat). The
// Pine calculation and the broker emulator interleave exactly like on
// TradingView:
//
//   bar i   begin(i)  fills the orders waiting from earlier bars at bar i's
//                      open and along its intrabar price path
//           body      the script runs; strategy.entry()/exit()/close() only
//                      RECORD orders — nothing fills inside the calculation
//           end(i)    process_orders_on_close fills, mark-to-market,
//                      equity/drawdown for bar i, risk limits
//   commit            the bar's work becomes final
//   rollback          a tick on the forming bar discards the bar's work
//
// Every value a host can read (orders, trades, openTrades, equity,
// drawdown, summary and the strategy.* variables) is a pure function of the
// committed state plus the current bar, so a streaming run with tick storms
// is bit-identical to a one-shot calculation (Invariant S). Order and trade
// logs are append-only between commits: a record that changes during a bar
// is replaced in the log at commit time, never mutated in place, so
// checkpoints share the log arrays by reference (zero copy).
//
// Intrabar price path (TradingView's broker emulator assumption): open →
// high → low → close when the open is closer to the high than to the low,
// otherwise open → low → high → close. A bar that opens through a limit or
// stop fills the order at the open (gaps fill at the open of the bar that
// follows them). Limit orders fill at the limit or better; market and stop
// orders fill at the open/stop and are then penalised by `slippage` ticks.

import { NumBuf } from './numbuf.js';

const NAN = NaN;
const EPS = 1e-9;
const fin = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const num = (v) => (typeof v === 'number' && !Number.isNaN(v) ? v : NaN);
const arg = (a, i, d) => (i < a.length && a[i] !== undefined && a[i] !== null ? a[i] : d);
const bool = (v, d = false) => (typeof v === 'boolean' ? v : d);
const str = (v, d = '') => {
  if (typeof v === 'string') return v;
  if (v === undefined || v === null || v === false) return d;
  if (typeof v === 'number') return Number.isNaN(v) ? d : String(v);
  return d;
};
function clone(v) {
  if (Array.isArray(v)) { const c = new Array(v.length); for (let k = 0; k < v.length; k++) c[k] = clone(v[k]); return c; }
  if (v !== null && typeof v === 'object') { const c = {}; for (const k in v) c[k] = clone(v[k]); return c; }
  return v;
}
function periodSeconds(tf) {
  const s = String(tf == null ? '60' : tf).trim();
  let m = /^(\d+)S$/i.exec(s);
  if (m) return +m[1];
  m = /^(\d+)[Hh]/.exec(s);
  if (m) return +m[1] * 3600;
  m = /^(\d*)[Dd]/.exec(s);
  if (m) return (m[1] ? +m[1] : 1) * 86400;
  m = /^(\d*)[Ww]/.exec(s);
  if (m) return (m[1] ? +m[1] : 1) * 604800;
  m = /^(\d*)M$/.exec(s);
  if (m) return (m[1] ? +m[1] : 1) * 2592000;
  m = /^(\d+)([mM]|$)/.exec(s);
  return m ? +m[1] * 60 : 3600;
}

// ---- enum constants (mirrored in stdlib CONSTS as strategy.<name>) ------
export const QTY_TYPE = { fixed: 0, cash: 1, percent_of_equity: 2, percent_of_equity_leverage: 3 };
export const COMM_TYPE = { percent: 0, cash_per_contract: 1, cash_per_order: 2 };
export const OCA_TYPE = { none: 0, cancel: 1, reduce: 2 };
export const DIR = { both: 0, long: 1, short: -1 };

// the strategy.* members that are variables (not functions); the compiler
// routes them to rt.stratVar(name)
export const STRATEGY_VARS = new Set([
  'position_size', 'position_avg_price', 'position_entry_name', 'opentrades', 'closedtrades',
  'equity', 'netprofit', 'grossprofit', 'grossloss', 'openprofit', 'initial_capital',
  'max_drawdown', 'max_runup', 'max_drawdown_percent', 'max_runup_percent',
  'wintrades', 'losstrades', 'eventrades', 'winrate', 'avg_trade', 'avg_winning_trade',
  'avg_losing_trade', 'profit_factor', 'sharpe_ratio', 'sortino_ratio', 'account_currency',
]);

// order-placing functions: rejected at compile time inside request.security
export const STRATEGY_ORDER_FNS = new Set([
  'strategy.entry', 'strategy.order', 'strategy.exit', 'strategy.close', 'strategy.close_all',
  'strategy.cancel', 'strategy.cancel_all',
]);

const TRADE_FIELDS = [
  'entry_id', 'entry_price', 'entry_bar_index', 'entry_time', 'entry_comment',
  'exit_id', 'exit_price', 'exit_bar_index', 'exit_time', 'exit_comment',
  'size', 'profit', 'profit_percent', 'max_drawdown', 'max_runup', 'commission',
  'max_adverse_excursion', 'max_favorable_excursion',
];

// ------------------------------------------------------------------------
// Declaration -> runtime configuration (defaults per the Pine reference)
export function strategyConfig(args, rtConfig) {
  const a = args || {};
  const rc = rtConfig || {};
  const currency = str(a.currency, '');
  return {
    title: str(a.title, 'Strategy'),
    // Pine default: "if no specific value is provided in the settings or code,
    // the field is set to 1,000,000" (TradingView, Initial capital)
    initialCapital: Math.max(0, fin(a.initial_capital, 1000000)),
    // currency.NONE ('') selects the symbol's currency
    currency: currency !== '' ? currency : (rc.currency !== undefined && rc.currency !== '' ? String(rc.currency) : 'USD'),
    qtyType: fin(a.default_qty_type, QTY_TYPE.fixed),
    qtyValue: fin(a.default_qty_value, 1),
    commissionType: fin(a.commission_type, COMM_TYPE.percent),
    commissionValue: Math.max(0, fin(a.commission_value, 0)),
    slippage: Math.max(0, fin(a.slippage, 0)),
    pyramiding: Math.max(0, Math.trunc(fin(a.pyramiding, 0))),
    processOrdersOnClose: bool(a.process_orders_on_close),
    calcOnOrderFills: bool(a.calc_on_order_fills),
    calcOnEveryTick: bool(a.calc_on_every_tick),
    closeEntriesRule: str(a.close_entries_rule, 'FIFO').toUpperCase() === 'ANY' ? 'ANY' : 'FIFO',
    marginLong: fin(a.margin_long, NaN),
    marginShort: fin(a.margin_short, NaN),
    riskFreeRate: fin(a.risk_free_rate, 2),
    useBarMagnifier: bool(a.use_bar_magnifier),
    fillOrdersOnStandardOhlc: bool(a.fill_orders_on_standard_ohlc),
  };
}

// "HHMM-HHMM[:days]" session string -> { start, end } minutes of day, or
// null when the string is not a session
export function parseSession(s) {
  const m = /^\s*(\d{1,2}):?(\d{2})\s*-\s*(\d{1,2}):?(\d{2})/.exec(String(s == null ? '' : s));
  if (!m) return null;
  return { start: (+m[1]) * 60 + (+m[2]), end: (+m[3]) * 60 + (+m[4]) };
}

// ------------------------------------------------------------------------
// Intrabar trigger search along a path of price points.
// dir = +1 for a buy order, -1 for a sell order. Returns {k, price} (index
// of the path point at which the order fills, fill price before slippage)
// or null when the bar does not reach the order.

export function hitLimit(pts, dir, level) {
  if (typeof level !== 'number' || Number.isNaN(level)) return null;
  if (dir > 0) {
    if (pts[0] <= level) return { k: 0, price: pts[0] };
    for (let k = 1; k < pts.length; k++) if (pts[k] <= level) return { k, price: level };
  } else {
    if (pts[0] >= level) return { k: 0, price: pts[0] };
    for (let k = 1; k < pts.length; k++) if (pts[k] >= level) return { k, price: level };
  }
  return null;
}

export function hitStop(pts, dir, level) {
  if (typeof level !== 'number' || Number.isNaN(level)) return null;
  if (dir > 0) {
    if (pts[0] >= level) return { k: 0, price: pts[0] };
    for (let k = 1; k < pts.length; k++) if (pts[k] >= level) return { k, price: level };
  } else {
    if (pts[0] <= level) return { k: 0, price: pts[0] };
    for (let k = 1; k < pts.length; k++) if (pts[k] <= level) return { k, price: level };
  }
  return null;
}

// Trailing stop. `state` ({extreme, active}) carries the best price seen
// since the entry and whether the activation level was reached — it is
// updated in place so the stop keeps its level on later bars. The stop
// follows the best price at `offset` (price units) once the price has
// reached `activation`.
export function hitTrail(pts, dir, activation, offset, state) {
  let extreme = state.extreme;
  const p0 = pts[0];
  if (dir > 0 ? p0 >= extreme : p0 <= extreme) {
    extreme = p0;
    if (dir > 0 ? extreme >= activation : extreme <= activation) state.active = true;
  } else if (state.active) {
    const level = dir > 0 ? extreme - offset : extreme + offset;
    if (dir > 0 ? p0 <= level : p0 >= level) return { k: 0, price: p0 };
  }
  for (let k = 1; k < pts.length; k++) {
    const p = pts[k];
    if (dir > 0) {
      if (p >= extreme) { extreme = p; if (extreme >= activation) state.active = true; continue; }
      if (state.active && p <= extreme - offset) { state.extreme = extreme; return { k, price: Math.min(extreme - offset, pts[k - 1]) }; }
    } else {
      if (p <= extreme) { extreme = p; if (extreme <= activation) state.active = true; continue; }
      if (state.active && p >= extreme + offset) { state.extreme = extreme; return { k, price: Math.max(extreme + offset, pts[k - 1]) }; }
    }
  }
  state.extreme = extreme;
  return null;
}

// ------------------------------------------------------------------------

export class StrategyState {
  constructor(rt, cfg) {
    this.rt = rt;
    this.cfg = strategyConfig(cfg, rt.config);
    this.orders = [];      // committed order log (records replaced, never mutated)
    this.trades = [];      // committed closed-trade log (append-only)
    this.work = this.freshWork();
    this.saved = clone(this.work);
    this.preview = [];     // calc_on_every_tick intrabar fill previews (data only)
    this.inRecalc = false;
    const self = this;
    this.slot = {
      kind: 'strategy', id: 'strategy', title: this.cfg.title,
      equity: new NumBuf(), drawdown: new NumBuf(),
      truncate(i) { this.equity.truncate(i); this.drawdown.truncate(i); },
      get orders() { return self.viewOrders(); },
      get trades() { return self.viewTrades(); },
      get openTrades() { return self.viewOpenTrades(); },
      get summary() { return self.summary(); },
      get intrabar() { return self.preview.slice(); },
    };
  }

  reset() {
    this.orders = [];
    this.trades = [];
    this.work = this.freshWork();
    this.saved = clone(this.work);
    this.preview = [];
    this.inRecalc = false;
    this.slot.equity.truncate(0);
    this.slot.drawdown.truncate(0);
  }

  freshWork() {
    return {
      position: 0, avgPrice: NAN, entryName: '',
      open: [], pending: [], exits: [], placed: [], intraday: [],
      touched: [], closed: [], fills: [],
      seq: 0, tid: 0,
      stats: {
        netprofit: 0, grossprofit: 0, grossloss: 0, closedtrades: 0,
        wintrades: 0, losstrades: 0, eventrades: 0,
        maxDrawdown: 0, maxDrawdownPct: 0, maxRunup: 0, maxRunupPct: 0,
        peak: NAN, trough: NAN, prevEquity: NAN,
        retN: 0, retMean: NAN, retM2: 0, dnN: 0, dnSum: 0,
      },
      equity: NAN, openProfit: 0,
      day: NAN, dayStartEquity: NAN, filledToday: 0, halted: false,
      risk: { allowLong: true, allowShort: true, maxLoss: null, maxFilled: null, session: null, maxPos: null },
    };
  }

  // ---------------- lifecycle ----------------
  begin(rt) {
    const w = this.work;
    const i = rt.i;
    const day = rt.barTradingDay();
    if (day !== w.day) {
      w.day = day;
      w.dayStartEquity = Number.isNaN(w.stats.prevEquity) ? this.cfg.initialCapital : w.stats.prevEquity;
      w.filledToday = 0;
      w.halted = false;
    }
    w.fills = [];
    // exit orders must cover every open trade they reference
    for (const spec of w.exits) this.ensureExitRecords(rt, spec);
    const pts = this.path(i);
    this.runPath(rt, pts, i, rt.bars.time[i], w.pending, w.exits, null);
    // with calc_on_order_fills the body execution that follows a fill is the
    // recalculation at the fill: its orders are live from the open
    this.inRecalc = this.cfg.calcOnOrderFills && w.fills.length > 0;
  }

  // calc_on_order_fills: TradingView recalculates the strategy right after
  // an order fills. The first body execution after the fills IS that
  // recalculation (runProgram then rolls the Pine state back and runs the
  // regular close calculation); its orders are live from the bar's open.
  recalcAfterFills() {
    return this.inRecalc;
  }
  takeIntradayOrders() {
    this.inRecalc = false;
    this.work.intraday = this.work.placed;
    this.work.placed = [];
  }

  end(rt) {
    const w = this.work;
    const i = rt.i;
    const b = rt.bars;
    const T = b.time[i];
    const c = b.close[i];
    // orders from a calc_on_order_fills recalculation are live from the open
    const liveExits = w.exits.filter(s => s.intraday);
    if (w.intraday.length || liveExits.length) {
      this.runPath(rt, this.path(i), i, T, w.intraday, liveExits, null);
      for (const s of liveExits) s.intraday = false;
      for (const rec of w.intraday) if (rec.status === 'pending') w.pending.push(rec);
      w.intraday = [];
    }
    if (this.cfg.processOrdersOnClose) {
      // orders recorded on this bar fill on its close instead of the next open
      this.runPath(rt, [c], i, T, w.placed, w.exits.filter(s => s.placedBar === i), null);
    }
    if (this.cfg.calcOnEveryTick && !rt.confirmed) {
      // preview only: intrabar fills never persist (they would break the
      // bit-identity of the committed state with the one-shot calculation)
      this.preview = [];
      const slip = this.slippage();
      for (const rec of w.placed) {
        if (rec.status !== 'pending' || rec.type !== 'market') continue;
        this.preview.push({ orderId: rec.id, entryId: rec.entryId, direction: rec.direction,
          qty: rec.qty, fillBar: i, fillTime: T, fillPrice: rec.direction > 0 ? c + slip : c - slip });
      }
    }
    // unfilled orders recorded this bar become active on the next bar
    for (const rec of w.placed) if (rec.status === 'pending') w.pending.push(rec);
    w.placed = [];
    this.pruneExits();
    // mark-to-market at the close
    const equity = this.equityNow(rt, c);
    w.equity = equity;
    w.openProfit = this.openProfitNow(c);
    for (const t of w.open) if (t.entryBar !== i) this.trackExtremes(t, b.high[i], b.low[i]);
    this.updateStats(equity);
    this.slot.equity.setPad(i, equity);
    this.slot.drawdown.setPad(i, w.stats.peak - equity);
    this.checkRisk(rt, equity);
  }

  commit() {
    const w = this.work;
    for (const rec of w.touched) {
      if (rec.logIdx < 0) { rec.logIdx = this.orders.length; this.orders.push(rec); }
      else this.orders[logIdxOf(rec)] = rec;
    }
    for (const t of w.closed) this.trades.push(t);
    w.touched = [];
    w.closed = [];
    w.fills = [];
    this.saved = clone(w);
  }

  rollback() {
    this.work = clone(this.saved);
    this.preview = [];
    this.inRecalc = false;
  }

  // checkpoint: logs are shared by reference (append-only between commits,
  // changed records are replaced), the committed working set is never
  // mutated in place — so a snapshot is three references
  snap() { return { orders: this.orders.slice(), trades: this.trades.slice(), saved: this.saved }; }
  restore(s) {
    this.orders = s.orders.slice();
    this.trades = s.trades.slice();
    this.saved = s.saved;
    this.work = clone(this.saved);
    this.preview = [];
    this.inRecalc = false;
  }

  // ---------------- market helpers ----------------
  path(i) {
    const b = this.rt.bars;
    const o = b.open[i], h = b.high[i], l = b.low[i], c = b.close[i];
    return (h - o <= o - l) ? [o, h, l, c] : [o, l, h, c];
  }
  slippage() {
    const mt = this.rt.config.mintick;
    return this.cfg.slippage * (mt > 0 ? mt : 0.01);
  }
  commission(price, qty) {
    const v = this.cfg.commissionValue;
    switch (this.cfg.commissionType) {
      case COMM_TYPE.cash_per_contract: return v * qty;
      case COMM_TYPE.cash_per_order: return qty > 0 ? v : 0;
      default: return v / 100 * price * qty; // percent of the order value
    }
  }
  roundQty(q) {
    if (!(q > 0) || !Number.isFinite(q)) return 0;
    const step = fin(this.rt.config.qtyStep, 1);
    if (!(step > 0)) return q;
    return Math.max(0, Math.floor(q / step + 1e-9) * step);
  }
  openProfitNow(c) {
    let op = 0;
    for (const t of this.work.open) op += (c - t.entryPrice) * t.qty * t.dir - t.commission;
    return op;
  }
  equityNow(rt, c) {
    const w = this.work;
    return this.cfg.initialCapital + w.stats.netprofit + this.openProfitNow(c === undefined ? rt.bars.close[rt.i] : c);
  }
  trackExtremes(t, high, low) {
    if (high > t.highest) t.highest = high;
    if (low < t.lowest) t.lowest = low;
  }
  excursion(t, qty) {
    const mfe = Math.max(0, (t.dir > 0 ? t.highest - t.entryPrice : t.entryPrice - t.lowest) * qty);
    const mae = Math.min(0, (t.dir > 0 ? t.lowest - t.entryPrice : t.entryPrice - t.highest) * qty);
    return { mfe, mae };
  }
  recomputePosition() {
    const w = this.work;
    let pos = 0, notional = 0, name = '';
    for (const t of w.open) { pos += t.dir * t.qty; notional += t.entryPrice * t.qty; name = t.id; }
    w.position = pos;
    w.avgPrice = pos === 0 ? NAN : notional / Math.abs(pos);
    w.entryName = pos === 0 ? '' : name;
  }

  updateStats(equity) {
    const s = this.work.stats;
    s.statBar = this.rt.i;
    if (Number.isNaN(s.peak)) { s.peak = equity; s.trough = equity; }
    if (equity > s.peak) s.peak = equity;
    if (equity < s.trough) s.trough = equity;
    const dd = s.peak - equity;
    if (dd > s.maxDrawdown) s.maxDrawdown = dd;
    if (s.peak > 0 && dd / s.peak * 100 > s.maxDrawdownPct) s.maxDrawdownPct = dd / s.peak * 100;
    const ru = equity - s.trough;
    if (ru > s.maxRunup) s.maxRunup = ru;
    if (s.trough > 0 && ru / s.trough * 100 > s.maxRunupPct) s.maxRunupPct = ru / s.trough * 100;
    // per-bar equity returns: Sharpe / Sortino inputs (Welford, O(1))
    const prev = Number.isNaN(s.prevEquity) ? this.cfg.initialCapital : s.prevEquity;
    s.prevEquity = equity;
    const r = prev !== 0 ? equity / prev - 1 : 0;
    const x = r - this.riskFreePerBar();
    s.retN++;
    if (x < 0) { s.dnN++; s.dnSum += x * x; }
    if (Number.isNaN(s.retMean)) { s.retMean = x; return; }
    const d1 = x - s.retMean;
    s.retMean += d1 / s.retN;
    s.retM2 += d1 * (x - s.retMean);
  }
  riskFreePerBar() {
    const sec = periodSeconds(this.rt.config.resolution);
    const perYear = sec > 0 ? (365 * 86400) / sec : 365;
    return Math.pow(1 + this.cfg.riskFreeRate / 100, 1 / perYear) - 1;
  }
  // return statistics including the forming bar's equity: during the body
  // execution the committed statistics stop at the previous close, while
  // strategy.equity is already marked at the current close
  withCurrent(eq) {
    const s = this.work.stats;
    if (s.statBar === this.rt.i) return s;
    const prev = Number.isNaN(s.prevEquity) ? this.cfg.initialCapital : s.prevEquity;
    const x = (prev !== 0 ? eq / prev - 1 : 0) - this.riskFreePerBar();
    const neg = x < 0;
    if (Number.isNaN(s.retMean)) return { retN: 1, retMean: x, retM2: 0, dnN: neg ? 1 : 0, dnSum: neg ? x * x : 0 };
    const n = s.retN + 1, d1 = x - s.retMean, mean = s.retMean + d1 / n;
    return { retN: n, retMean: mean, retM2: s.retM2 + d1 * (x - mean), dnN: s.dnN + (neg ? 1 : 0), dnSum: s.dnSum + (neg ? x * x : 0) };
  }
  sharpeOf(n, mean, m2) {
    if (n < 2) return NAN;
    const sd = Math.sqrt(m2 / (n - 1));
    return sd > 0 ? mean / sd : NAN;
  }
  sortinoOf(mean, dnN, dnSum) {
    if (dnN === 0) return NAN;
    const dd = Math.sqrt(dnSum / dnN);
    return dd > 0 ? mean / dd : NAN;
  }

  // ---------------- order book ----------------
  newRecord(rt, o) {
    const w = this.work;
    const rec = Object.assign({
      seq: ++w.seq, id: '', entryId: '', direction: 1, type: 'market', qty: 0,
      limitPrice: null, stopPrice: null, placedBar: rt.i, placedTime: rt.bars.time[rt.i],
      fillBar: null, fillTime: null, fillPrice: null, commission: null, status: 'pending',
      comment: '', alertMessage: '', disableAlert: false, ocaName: '', ocaType: OCA_TYPE.none,
      kind: 'order', logIdx: -1,
    }, o);
    w.touched.push(rec);
    return rec;
  }

  // register a committed record (logIdx >= 0) that changed during this bar
  // so commit() replaces its version in the log
  touch(rec) {
    const w = this.work;
    if (rec.logIdx >= 0 && !w.touched.includes(rec)) w.touched.push(rec);
  }

  cancelRecord(rec) {
    if (rec.status !== 'pending') return;
    rec.status = 'cancelled';
    this.touch(rec);
  }

  // is a new order in `dir` allowed right now (risk rules + pyramiding)
  canEnter(rt, dir, isEntry) {
    const w = this.work, k = w.risk;
    if (w.halted) return false;
    if (isEntry) {
      if (dir > 0 && !k.allowLong) return false;
      if (dir < 0 && !k.allowShort) return false;
      if (this.cfg.pyramiding < 1 ? this.openUnits(dir) > EPS : this.openCount(dir) + this.pendingCount(dir) >= this.cfg.pyramiding) return false;
    }
    if (k.maxFilled !== null && w.filledToday >= k.maxFilled) return false;
    if (k.session) {
      const p = rt.timeParts(rt.bars.time[rt.i], rt.config.timezone);
      const hm = p.hour * 60 + p.minute;
      const s = k.session;
      const inside = s.start <= s.end ? (hm >= s.start && hm < s.end) : (hm >= s.start || hm < s.end);
      if (!inside) return false;
    }
    return true;
  }
  openUnits(dir) { let q = 0; for (const t of this.work.open) if (t.dir === dir) q += t.qty; return q; }
  openCount(dir) { let n = 0; for (const t of this.work.open) if (t.dir === dir) n++; return n; }
  pendingCount(dir) {
    let n = 0;
    for (const r of this.work.pending) if (r.status === 'pending' && r.kind === 'entry' && r.direction === dir) n++;
    return n;
  }

  // cap an entry quantity by strategy.risk.max_position_size; 0 = reject
  capPosition(dir, qty) {
    const max = this.work.risk.maxPos;
    if (max === null) return qty;
    return Math.max(0, Math.min(qty, max - this.openUnits(dir)));
  }

  // default_qty_type sizing at order-generation time (close of this bar)
  orderQty(rt, a) {
    const q = a[2];
    if (typeof q === 'number' && Number.isFinite(q) && q > 0) return this.roundQty(q);
    const price = rt.bars.close[rt.i];
    switch (this.cfg.qtyType) {
      case QTY_TYPE.cash: return this.roundQty(this.cfg.qtyValue / price);
      case QTY_TYPE.percent_of_equity:
      case QTY_TYPE.percent_of_equity_leverage:
        return this.roundQty(this.equityNow(rt) * (this.cfg.qtyValue / 100) / price);
      default: return this.roundQty(this.cfg.qtyValue);
    }
  }

  placeEntry(rt, a, isEntry) {
    const w = this.work;
    const id = str(a[0]);
    if (id === '') return NAN;
    const dir = a[1] === DIR.short || a[1] === 'short' ? -1 : (a[1] === DIR.long || a[1] === 'long' ? 1 : NaN);
    if (Number.isNaN(dir)) throw new Error(`strategy.${isEntry ? 'entry' : 'order'}(): direction must be strategy.long or strategy.short`);
    if (!this.canEnter(rt, dir, isEntry)) return NAN;
    let qty = this.orderQty(rt, a);
    if (isEntry) { qty = this.capPosition(dir, qty); if (qty <= 0) return NAN; }
    const limit = num(a[3]), stop = num(a[4]);
    const hasLimit = !Number.isNaN(limit), hasStop = !Number.isNaN(stop);
    if (hasLimit && hasStop && !(dir > 0 ? stop <= limit : stop >= limit)) {
      throw new Error(`strategy.${isEntry ? 'entry' : 'order'}(): for a stop-limit order the limit price must be at or ${dir > 0 ? 'above' : 'below'} the stop price`);
    }
    // a pending order with the same id is modified in place
    let same = null;
    for (const list of [w.pending, w.placed, w.intraday]) {
      for (const r of list) if (r.status === 'pending' && r.id === id && (r.kind === 'entry' || r.kind === 'order')) { same = r; break; }
      if (same) break;
    }
    const rec = this.newRecord(rt, {
      id, entryId: id, direction: dir,
      type: hasLimit && hasStop ? 'stoplimit' : (hasLimit ? 'limit' : (hasStop ? 'stop' : 'market')),
      qty, limitPrice: hasLimit ? limit : null, stopPrice: hasStop ? stop : null,
      comment: str(a[7]), alertMessage: str(a[8]), disableAlert: bool(a[9]),
      ocaName: str(a[5]), ocaType: fin(a[6], OCA_TYPE.none),
      kind: isEntry ? 'entry' : 'order',
    });
    if (same) {
      Object.assign(same, { direction: dir, type: rec.type, qty, limitPrice: rec.limitPrice, stopPrice: rec.stopPrice,
        comment: rec.comment, alertMessage: rec.alertMessage, disableAlert: rec.disableAlert, ocaName: rec.ocaName, ocaType: rec.ocaType, kind: rec.kind });
      w.touched.pop(); // the new record is not needed: the pending one is updated
      if (!w.touched.includes(same)) w.touched.push(same);
      return NAN;
    }
    w.placed.push(rec);
    return NAN;
  }

  entry(rt, a) { return this.placeEntry(rt, a, true); }
  order(rt, a) { return this.placeEntry(rt, a, false); }

  // strategy.exit: the specification stays in the working set until the
  // referenced trades close or it is cancelled; it spawns one pending
  // order record per (part, trade) — a profit target (limit) and a loss
  // stop (stop), which form an implicit OCA group
  exit(rt, a) {
    const w = this.work;
    const id = str(a[0]);
    const qty = num(a[2]), qtyPct = num(a[3]);
    const profit = num(a[4]), limit = num(a[5]), loss = num(a[6]), stop = num(a[7]);
    const trailPrice = num(a[8]), trailPoints = num(a[9]), trailOffset = num(a[10]);
    if (!Number.isNaN(qty) && !Number.isNaN(qtyPct)) throw new Error('strategy.exit(): qty and qty_percent are mutually exclusive');
    if (Number.isNaN(profit) && Number.isNaN(limit) && Number.isNaN(loss) && Number.isNaN(stop)
        && Number.isNaN(trailPrice) && Number.isNaN(trailPoints) && Number.isNaN(trailOffset)) {
      throw new Error('strategy.exit(): at least one of profit, limit, loss, stop, trail_price, trail_points/trail_offset is required');
    }
    if ((!Number.isNaN(trailPrice) || !Number.isNaN(trailPoints)) && Number.isNaN(trailOffset)) {
      throw new Error('strategy.exit(): a trailing stop needs trail_offset together with trail_price or trail_points');
    }
    const fields = {
      from: str(a[1]), cancelled: false,
      qty: Number.isNaN(qty) ? null : qty, qtyPercent: Number.isNaN(qtyPct) ? null : qtyPct,
      profit, limit, loss, stop, trailPrice, trailPoints, trailOffset,
      comment: str(a[12]), alertMessage: str(a[13]), disableAlert: bool(a[14]),
      ocaName: str(a[11]), intraday: this.inRecalc,
    };
    if (this.inRecalc) fields.intraday = true;
    // the same exit id updates the earlier specification in place
    let spec = w.exits.find(s => s.id === id);
    if (spec) {
      const live = spec.intraday;
      Object.assign(spec, fields);
      spec.intraday = live || this.inRecalc;
      spec.filledQty = 0;
    } else {
      spec = Object.assign({ id, seq: ++w.seq, placedBar: rt.i, placedTime: rt.bars.time[rt.i], filledQty: 0 }, fields);
      w.exits.push(spec);
    }
    this.ensureExitRecords(rt, spec);
    return NAN;
  }

  specTrades(spec) {
    const w = this.work;
    if (spec.from !== '' && this.cfg.closeEntriesRule !== 'ANY') return w.open.filter(t => t.id === spec.from);
    return w.open.slice(); // FIFO order: the oldest entry first
  }

  // the exit levels for one trade: a profit target (limit) and/or a loss
  // stop (stop) and/or a trailing stop
  exitParts(spec, t) {
    const mt = this.rt.config.mintick > 0 ? this.rt.config.mintick : 0.01;
    const parts = [];
    if (!Number.isNaN(spec.limit)) parts.push({ type: 'limit', level: spec.limit });
    else if (!Number.isNaN(spec.profit)) parts.push({ type: 'limit', level: t.entryPrice + spec.profit * mt * t.dir });
    if (!Number.isNaN(spec.stop)) parts.push({ type: 'stop', level: spec.stop });
    else if (!Number.isNaN(spec.loss)) parts.push({ type: 'stop', level: t.entryPrice - spec.loss * mt * t.dir });
    if (!Number.isNaN(spec.trailOffset) && (!Number.isNaN(spec.trailPrice) || !Number.isNaN(spec.trailPoints))) {
      const act = !Number.isNaN(spec.trailPrice) ? spec.trailPrice : t.entryPrice + spec.trailPoints * mt * t.dir;
      if (!spec.trailState) spec.trailState = {};
      if (!spec.trailState[t.tid]) spec.trailState[t.tid] = { extreme: t.entryPrice, active: false };
      parts.push({ type: 'trail', activation: act, offset: spec.trailOffset * mt, state: spec.trailState[t.tid] });
    }
    return parts;
  }

  exitQtyFor(spec, t) {
    if (spec.qtyPercent !== null) return t.qty * spec.qtyPercent / 100;
    if (spec.qty !== null) return Math.max(0, Math.min(t.qty, spec.qty - spec.filledQty));
    return t.qty;
  }

  ensureExitRecords(rt, spec) {
    if (spec.cancelled) return;
    for (const t of this.specTrades(spec)) {
      for (const part of this.exitParts(spec, t)) {
        if (!spec.recs) spec.recs = {};
        const key = t.tid + ':' + part.type;
        const existing = spec.recs[key];
        if (existing && existing.status === 'pending') {
          existing.qty = this.exitQtyFor(spec, t);
          existing.limitPrice = part.type === 'limit' ? part.level : existing.limitPrice;
          existing.stopPrice = part.type === 'stop' ? part.level : (part.type === 'trail' ? part.activation : existing.stopPrice);
          this.touch(existing);
          continue;
        }
        spec.recs[key] = this.newRecord(rt, {
          id: spec.id, entryId: t.id, direction: -t.dir,
          type: part.type === 'limit' ? 'limit' : 'stop',
          qty: this.exitQtyFor(spec, t),
          limitPrice: part.type === 'limit' ? part.level : null,
          stopPrice: part.type === 'stop' ? part.level : (part.type === 'trail' ? part.activation : null),
          placedBar: spec.placedBar, placedTime: spec.placedTime,
          comment: spec.comment, alertMessage: spec.alertMessage, disableAlert: spec.disableAlert,
          ocaName: spec.ocaName, ocaType: OCA_TYPE.none,
          kind: 'exit', exitRef: { tid: t.tid, part: part.type },
        });
      }
    }
  }

  cancelSpec(spec) {
    spec.cancelled = true;
    if (spec.recs) for (const k in spec.recs) this.cancelRecord(spec.recs[k]);
  }

  // drop exit specifications whose trades are all closed or that were
  // cancelled; cancel records for trades that no longer exist
  pruneExits() {
    const w = this.work;
    for (const spec of w.exits) {
      if (spec.cancelled) continue;
      const trades = this.specTrades(spec);
      if (trades.length === 0) { this.cancelSpec(spec); continue; }
      if (spec.recs) for (const k in spec.recs) {
        const rec = spec.recs[k];
        if (rec.status === 'pending' && !trades.some(t => t.tid === rec.exitRef.tid)) this.cancelRecord(rec);
      }
    }
    w.exits = w.exits.filter(s => !s.cancelled);
  }

  closeTrades(rt, a, all) {
    const w = this.work;
    const id = str(a[0]);
    const immediately = bool(a[4], false);
    const comment = str(a[2]), alertMessage = str(a[3]), disableAlert = bool(a[5]);
    const targets = all ? w.open.slice() : w.open.filter(t => t.id === id);
    if (!all && targets.length === 0) return NAN;
    for (const t of targets) {
      const rec = this.newRecord(rt, {
        id: all ? 'close_all' : 'close', entryId: t.id, direction: -t.dir, type: 'market', qty: t.qty,
        comment, alertMessage, disableAlert, kind: 'close', closeTid: t.tid, immediately,
      });
      if (immediately) {
        // fills on this bar's close regardless of process_orders_on_close
        this.fillRecord(rt, rec, this.rt.bars.close[rt.i], rt.i, rt.bars.time[rt.i], [this.rt.bars.close[rt.i]], 0);
      } else {
        w.placed.push(rec);
      }
    }
    return NAN;
  }

  close(rt, a) { return this.closeTrades(rt, a, false); }
  closeAll(rt, a) { return this.closeTrades(rt, a, true); }

  cancel(rt, a) {
    const id = str(a[0]);
    for (const rec of this.allPending()) if (rec.id === id) this.cancelRecord(rec);
    for (const spec of this.work.exits) if (spec.id === id) this.cancelSpec(spec);
    return NAN;
  }
  cancelAll(rt) {
    for (const rec of this.allPending()) this.cancelRecord(rec);
    for (const spec of this.work.exits) this.cancelSpec(spec);
    return NAN;
  }
  allPending() {
    const w = this.work, out = [];
    for (const r of w.pending) if (r.status === 'pending') out.push(r);
    for (const r of w.placed) if (r.status === 'pending') out.push(r);
    for (const r of w.intraday) if (r.status === 'pending') out.push(r);
    for (const s of w.exits) if (s.recs) for (const k in s.recs) if (s.recs[k].status === 'pending') out.push(s.recs[k]);
    return out;
  }

  // ---------------- risk rules ----------------
  allowEntryIn(rt, a) {
    let d = fin(a[0], DIR.both);
    if (typeof a[0] === 'string') {
      const s = a[0].toLowerCase();
      d = s === 'short' ? DIR.short : (s === 'long' ? DIR.long : DIR.both);
    }
    const k = this.work.risk;
    k.allowLong = d === DIR.long || d === DIR.both;
    k.allowShort = d === DIR.short || d === DIR.both;
    return NAN;
  }
  maxIntradayLoss(rt, a) {
    this.work.risk.maxLoss = { value: fin(a[0], NaN), type: fin(a[1], QTY_TYPE.cash), alert: str(a[2]) };
    return NAN;
  }
  maxIntradayFilledOrders(rt, a) { this.work.risk.maxFilled = fin(a[0], null); return NAN; }
  maxIntradayTimePeriod(rt, a) {
    const s = parseSession(a[0]);
    if (!s) throw new Error(`strategy.risk.max_intraday_time_period(): invalid session string "${str(a[0])}" (expected "HHMM-HHMM")`);
    this.work.risk.session = s;
    return NAN;
  }
  maxPositionSize(rt, a) { this.work.risk.maxPos = fin(a[0], null); return NAN; }

  checkRisk(rt, equity) {
    const w = this.work, k = w.risk;
    if (k.maxLoss !== null && !Number.isNaN(k.maxLoss.value) && !Number.isNaN(w.dayStartEquity)) {
      const limit = k.maxLoss.type === QTY_TYPE.percent_of_equity ? Math.abs(w.dayStartEquity) * k.maxLoss.value / 100 : k.maxLoss.value;
      if (limit > 0 && w.dayStartEquity - equity >= limit) this.halt(rt, 'max_intraday_loss');
    }
  }
  // cancel pending orders, close open positions on the next open, stop
  // opening new positions until the next trading day
  halt(rt, reason) {
    const w = this.work;
    if (w.halted) return;
    w.halted = true;
    for (const rec of this.allPending()) this.cancelRecord(rec);
    for (const spec of w.exits) this.cancelSpec(spec);
    for (const t of w.open.slice()) {
      const rec = this.newRecord(rt, {
        id: 'risk:' + reason, entryId: t.id, direction: -t.dir, type: 'market', qty: t.qty,
        comment: 'risk ' + reason, kind: 'close', closeTid: t.tid,
      });
      w.pending.push(rec);
    }
  }

  // ---------------- broker emulator ----------------
  triggerOf(rec, pts) {
    const dir = rec.direction;
    switch (rec.type) {
      case 'market': return { k: 0, price: pts[0] };
      case 'limit': return hitLimit(pts, dir, rec.limitPrice);
      case 'stop': return hitStop(pts, dir, rec.stopPrice);
      case 'stoplimit': {
        const s = hitStop(pts, dir, rec.stopPrice);
        if (!s) return null;
        if (dir > 0 ? s.price <= rec.limitPrice : s.price >= rec.limitPrice) return s;
        const sub = pts.slice(s.k);
        sub[0] = s.price;
        const l = hitLimit(sub, dir, rec.limitPrice);
        return l ? { k: s.k + l.k, price: l.price } : null;
      }
      default: return null;
    }
  }

  // evaluate a set of order records and exit specifications against a bar
  // (or a single close price); fills apply in price-path order
  runPath(rt, pts, i, T, recs, specs, _unused) {
    const w = this.work;
    const cands = [];
    for (const rec of recs) {
      if (rec.status !== 'pending') continue;
      const t = this.triggerOf(rec, pts);
      if (t) cands.push({ k: t.k, seq: rec.seq, rec, price: t.price });
    }
    for (const spec of specs) {
      if (spec.cancelled) continue;
      for (const t of this.specTrades(spec)) {
        for (const part of this.exitParts(spec, t)) {
          const dir = -t.dir;
          const hit = part.type === 'limit' ? hitLimit(pts, dir, part.level)
            : part.type === 'stop' ? hitStop(pts, dir, part.level)
              : hitTrail(pts, t.dir, part.activation, part.offset, part.state);
          if (hit) cands.push({ k: hit.k, seq: spec.seq, exit: { spec, t, part }, price: hit.price });
        }
      }
    }
    cands.sort((p, q) => p.k - q.k || p.seq - q.seq);
    for (const c of cands) {
      if (c.rec) {
        if (c.rec.status !== 'pending') continue;
        this.fillRecord(rt, c.rec, c.price, i, T, pts, c.k);
      } else {
        const { spec, t, part } = c.exit;
        if (spec.cancelled || t.qty <= EPS || !w.open.includes(t)) continue;
        const q = this.exitQtyFor(spec, t);
        if (q <= EPS) continue;
        const rec = spec.recs ? spec.recs[t.tid + ':' + part.type] : null;
        if (rec && rec.status !== 'pending') continue;
        this.fillExit(rt, rec, spec, t, c.price, q, i, T, pts, c.k);
      }
    }
  }

  // close `qty` units of open trade `t` at `price`; returns the closed-trade record
  closeTrade(rt, t, qty, exit, i, T, commission, pts, k) {
    const w = this.work;
    qty = Math.min(qty, t.qty);
    const entryComm = t.commission * (qty / t.qty);
    t.commission -= entryComm;
    // excursions up to the fill point of the path
    if (pts) for (let j = (t.entryBar === i && t.entryK !== undefined ? t.entryK : 0); j <= k; j++) this.trackExtremes(t, pts[j], pts[j]);
    this.trackExtremes(t, exit.price, exit.price);
    const { mfe, mae } = this.excursion(t, qty);
    const profit = (exit.price - t.entryPrice) * qty * t.dir - entryComm - commission;
    const rec = {
      entryId: t.id, direction: t.dir, qty, entryBar: t.entryBar, entryTime: t.entryTime, entryPrice: t.entryPrice,
      exitId: exit.id, exitBar: i, exitTime: T, exitPrice: exit.price,
      entryComment: t.entryComment, exitComment: exit.comment,
      profit, profitPercent: t.entryPrice > 0 ? profit / (t.entryPrice * qty) * 100 : NAN,
      commission: entryComm + commission, maxDrawdown: mae, maxRunup: mfe,
    };
    w.closed.push(rec);
    t.qty -= qty;
    if (t.qty <= EPS) {
      const idx = w.open.indexOf(t);
      if (idx >= 0) w.open.splice(idx, 1);
      this.cancelExitRecordsFor(t.tid);
    }
    this.recomputePosition();
    const s = w.stats;
    s.netprofit += profit;
    if (profit > 0) { s.grossprofit += profit; s.wintrades++; }
    else if (profit < 0) { s.grossloss += profit; s.losstrades++; }
    else s.eventrades++;
    s.closedtrades++;
    return rec;
  }

  fillExit(rt, rec, spec, t, price, qty, i, T, pts, k) {
    const w = this.work;
    if (rec && rec.type === 'limit') { /* limit exits fill at the limit: no slippage */ } else {
      const slip = this.slippage();
      price = t.dir > 0 ? price - slip : price + slip;
    }
    const commission = this.commission(price, qty);
    this.closeTrade(rt, t, qty, { id: spec.id, price, comment: spec.comment }, i, T, commission, pts, k);
    spec.filledQty += qty;
    if (rec) {
      rec.status = 'filled'; rec.fillBar = i; rec.fillTime = T; rec.fillPrice = price; rec.qty = qty; rec.commission = commission;
      this.touch(rec);
    }
    // OCO: the other bracket part for this trade is cancelled
    if (spec.recs) for (const key in spec.recs) {
      const r = spec.recs[key];
      if (r !== rec && r.status === 'pending' && r.exitRef.tid === t.tid) this.cancelRecord(r);
    }
    this.alertFill(rt, rec || spec, price, qty, i, T);
  }

  fillRecord(rt, rec, price, i, T, pts, k) {
    const w = this.work;
    const dir = rec.direction;
    const slip = rec.type === 'limit' ? 0 : this.slippage();
    price = dir > 0 ? price + slip : price - slip;
    if (rec.kind === 'close') {
      const t = w.open.find(x => x.tid === rec.closeTid);
      if (!t) { this.cancelRecord(rec); return; }
      const q = t.qty;
      const commission = this.commission(price, q);
      this.closeTrade(rt, t, q, { id: rec.id, price, comment: rec.comment }, i, T, commission, pts, k);
      rec.status = 'filled'; rec.fillBar = i; rec.fillTime = T; rec.fillPrice = price; rec.qty = q; rec.commission = commission;
      this.touch(rec);
      this.ocaAfterFill(rec, q);
      this.alertFill(rt, rec, price, q, i, T);
      return;
    }
    let qty = rec.qty;
    // strategy.entry reverses: TradingView adds the open position's size to the order
    if (rec.kind === 'entry' && w.position !== 0 && Math.sign(w.position) === -dir) qty += Math.abs(w.position);
    if (qty <= EPS) { this.cancelRecord(rec); return; }
    const commission = this.commission(price, qty);
    let remaining = qty, closedComm = 0;
    if (w.position !== 0 && Math.sign(w.position) === -dir) {
      while (remaining > EPS && w.open.length > 0 && w.open[0].dir === -dir) {
        const t = w.open[0];
        const q = Math.min(remaining, t.qty);
        const c = commission * (q / qty);
        this.closeTrade(rt, t, q, { id: rec.id, price, comment: rec.comment }, i, T, c, pts, k);
        closedComm += c;
        remaining -= q;
      }
    }
    if (remaining > EPS) {
      w.open.push({
        tid: ++w.tid, id: rec.id, dir, qty: remaining, entryPrice: price, entryBar: i, entryTime: T,
        entryComment: rec.comment, commission: commission - closedComm, highest: price, lowest: price, entryK: k,
      });
      const nt = w.open[w.open.length - 1];
      if (pts) for (let j = k + 1; j < pts.length; j++) this.trackExtremes(nt, pts[j], pts[j]);
    }
    this.recomputePosition();
    rec.status = 'filled'; rec.fillBar = i; rec.fillTime = T; rec.fillPrice = price; rec.qty = qty; rec.commission = commission;
    this.touch(rec);
    this.ocaAfterFill(rec, qty);
    this.alertFill(rt, rec, price, qty, i, T);
    // an exit placed before its entry existed picks the new trade up
    for (const spec of w.exits) this.ensureExitRecords(rt, spec);
  }

  cancelExitRecordsFor(tid) {
    for (const spec of this.work.exits) {
      if (!spec.recs) continue;
      for (const k in spec.recs) { const r = spec.recs[k]; if (r.exitRef.tid === tid && r.status === 'pending') this.cancelRecord(r); }
    }
  }

  ocaAfterFill(rec, qty) {
    if (!rec.ocaName || rec.ocaType === OCA_TYPE.none) return;
    for (const r of this.allPending()) {
      if (r === rec || r.ocaName !== rec.ocaName || r.status !== 'pending') continue;
      if (rec.ocaType === OCA_TYPE.cancel || r.kind === 'exit') this.cancelRecord(r);
      else { r.qty -= qty; if (r.qty <= EPS) this.cancelRecord(r); }
    }
  }

  alertFill(rt, rec, price, qty, i, T) {
    const w = this.work;
    w.filledToday++;
    w.fills.push({ id: rec.id, price, qty, direction: rec.direction, barIndex: i, time: T });
    if (rec.disableAlert) return;
    const msg = typeof rec.alertMessage === 'string' ? rec.alertMessage : '';
    if (!msg) return;
    rt.alertEvents.push({ id: 'strategy-fill:' + rec.seq, message: expandPlaceholders(msg, rec, price, qty, w.position),
      freq: 2, barIndex: i, orderId: rec.id, kind: 'order_fill' });
  }

  // ---------------- views ----------------
  publicOrder(rec) {
    return {
      id: rec.id, entryId: rec.entryId, direction: rec.direction,
      type: rec.type === 'stoplimit' ? 'stop' : rec.type,
      qty: rec.qty, limitPrice: rec.limitPrice, stopPrice: rec.stopPrice,
      placedBar: rec.placedBar, placedTime: rec.placedTime,
      fillBar: rec.fillBar, fillTime: rec.fillTime, fillPrice: rec.fillPrice,
      commission: rec.commission, status: rec.status, comment: rec.comment,
    };
  }
  viewOrders() {
    const out = new Array(this.orders.length);
    for (let k = 0; k < out.length; k++) out[k] = this.publicOrder(this.orders[k]);
    for (const rec of this.work.touched) {
      if (rec.logIdx >= 0) out[rec.logIdx] = this.publicOrder(rec);
      else out.push(this.publicOrder(rec));
    }
    return out;
  }
  viewTrades() {
    const w = this.work;
    const out = new Array(this.trades.length + w.closed.length);
    for (let k = 0; k < this.trades.length; k++) out[k] = Object.assign({}, this.trades[k]);
    const base = this.trades.length;
    for (let k = 0; k < w.closed.length; k++) out[base + k] = Object.assign({}, w.closed[k]);
    return out;
  }
  publicOpenTrade(rt, t) {
    const c = rt.bars.close[rt.i];
    const profit = (c - t.entryPrice) * t.qty * t.dir - t.commission;
    const { mfe, mae } = this.excursion(t, t.qty);
    return {
      entryId: t.id, direction: t.dir, qty: t.qty, entryBar: t.entryBar, entryTime: t.entryTime, entryPrice: t.entryPrice,
      profit, profitPercent: t.entryPrice > 0 ? profit / (t.entryPrice * t.qty) * 100 : NAN,
      commission: t.commission, maxDrawdown: mae, maxRunup: mfe,
    };
  }
  viewOpenTrades() {
    const rt = this.rt;
    return this.work.open.map(t => this.publicOpenTrade(rt, t));
  }
  summary() {
    const w = this.work, s = w.stats, rt = this.rt;
    const eq = this.equityNow(rt);
    const peak = Math.max(s.peak, eq), trough = Math.min(s.trough, eq);
    return {
      initialCapital: this.cfg.initialCapital,
      netprofit: s.netprofit, grossprofit: s.grossprofit, grossloss: s.grossloss,
      openprofit: this.openProfitNow(rt.bars.close[rt.i]),
      closedtrades: s.closedtrades, opentrades: w.open.length,
      wintrades: s.wintrades, losstrades: s.losstrades, eventrades: s.eventrades,
      winrate: s.closedtrades > 0 ? s.wintrades / s.closedtrades * 100 : NAN,
      profitFactor: s.grossloss < 0 ? s.grossprofit / -s.grossloss : NAN,
      avgTrade: s.closedtrades > 0 ? s.netprofit / s.closedtrades : NAN,
      maxDrawdown: Math.max(s.maxDrawdown, peak - eq),
      maxDrawdownPercent: peak > 0 ? Math.max(s.maxDrawdownPct, (peak - eq) / peak * 100) : NAN,
      maxRunup: Math.max(s.maxRunup, eq - trough),
      maxRunupPercent: trough > 0 ? Math.max(s.maxRunupPct, (eq - trough) / trough * 100) : NAN,
      sharpe: this.sharpeOf(s.retN, s.retMean, s.retM2),
      sortino: this.sortinoOf(s.retMean, s.dnN, s.dnSum),
    };
  }

  // ---------------- strategy.* variables and trade accessors ----------------
  var(name) {
    const rt = this.rt, w = this.work, s = w.stats;
    switch (name) {
      case 'position_size': return w.position;
      case 'position_avg_price': return w.position === 0 ? NAN : w.avgPrice;
      case 'position_entry_name': return w.position === 0 ? NAN : w.entryName;
      case 'opentrades': return w.open.length;
      case 'closedtrades': return s.closedtrades;
      case 'equity': return this.equityNow(rt);
      case 'netprofit': return s.netprofit;
      case 'grossprofit': return s.grossprofit;
      case 'grossloss': return s.grossloss;
      case 'openprofit': return this.openProfitNow(rt.bars.close[rt.i]);
      case 'initial_capital': return this.cfg.initialCapital;
      case 'wintrades': return s.wintrades;
      case 'losstrades': return s.losstrades;
      case 'eventrades': return s.eventrades;
      case 'winrate': return s.closedtrades > 0 ? s.wintrades / s.closedtrades * 100 : NAN;
      case 'avg_trade': return s.closedtrades > 0 ? s.netprofit / s.closedtrades : NAN;
      case 'avg_winning_trade': return s.wintrades > 0 ? s.grossprofit / s.wintrades : NAN;
      case 'avg_losing_trade': return s.losstrades > 0 ? s.grossloss / s.losstrades : NAN;
      case 'profit_factor': return s.grossloss < 0 ? s.grossprofit / -s.grossloss : NAN;
      case 'sharpe_ratio': { const c = this.withCurrent(this.equityNow(rt)); return this.sharpeOf(c.retN, c.retMean, c.retM2); }
      case 'sortino_ratio': { const c = this.withCurrent(this.equityNow(rt)); return this.sortinoOf(c.retMean, c.dnN, c.dnSum); }
      case 'account_currency': return this.cfg.currency;
      case 'max_drawdown': return Math.max(s.maxDrawdown, Math.max(s.peak, this.equityNow(rt)) - this.equityNow(rt));
      case 'max_drawdown_percent': { const eq = this.equityNow(rt), pk = Math.max(s.peak, eq); return pk > 0 ? Math.max(s.maxDrawdownPct, (pk - eq) / pk * 100) : NAN; }
      case 'max_runup': { const eq = this.equityNow(rt); return Math.max(s.maxRunup, eq - Math.min(s.trough, eq)); }
      case 'max_runup_percent': { const eq = this.equityNow(rt), tr = Math.min(s.trough, eq); return tr > 0 ? Math.max(s.maxRunupPct, (eq - tr) / tr * 100) : NAN; }
      default: return NAN;
    }
  }

  // strategy.opentrades.<field>(index) / strategy.closedtrades.<field>(index)
  tradeField(which, field, idx) {
    if (typeof idx !== 'number' || Number.isNaN(idx) || idx < 0) return NAN;
    idx = Math.trunc(idx);
    const rt = this.rt;
    if (which === 'open') {
      const t = this.work.open[idx];
      if (!t) return NAN;
      const pub = this.publicOpenTrade(rt, t);
      switch (field) {
        case 'entry_id': return t.id;
        case 'entry_price': return t.entryPrice;
        case 'entry_bar_index': return t.entryBar;
        case 'entry_time': return t.entryTime;
        case 'entry_comment': return t.entryComment;
        case 'size': return t.dir * t.qty;
        case 'profit': return pub.profit;
        case 'profit_percent': return pub.profitPercent;
        case 'max_drawdown': case 'max_adverse_excursion': return pub.maxDrawdown;
        case 'max_runup': case 'max_favorable_excursion': return pub.maxRunup;
        case 'commission': return t.commission;
        default: return NAN; // exit_* of an open trade is na
      }
    }
    const n = this.trades.length;
    const t = idx < n ? this.trades[idx] : this.work.closed[idx - n];
    if (!t) return NAN;
    if (field === 'size') return t.direction * t.qty;
    const KEYS = { entry_bar_index: 'entryBar', exit_bar_index: 'exitBar', entry_time: 'entryTime', exit_time: 'exitTime' };
    const v = t[KEYS[field] || field.replace(/_([a-z])/g, (_, c) => c.toUpperCase())];
    return v === undefined ? NAN : v;
  }
}

function logIdxOf(rec) { return rec.logIdx; }

// alert_message placeholders ({{strategy.order.action}} etc.)
export function expandPlaceholders(msg, rec, price, qty, position) {
  return msg.replace(/\{\{strategy\.([\w.]+)\}\}/g, (m, key) => {
    switch (key) {
      case 'order.action': return rec.direction > 0 ? 'buy' : 'sell';
      case 'order.id': return String(rec.id);
      case 'order.comment': return String(rec.comment || '');
      case 'order.contracts': return String(qty);
      case 'order.price': case 'order.fill_price': return String(price);
      case 'order.alert_message': return String(rec.alertMessage || '');
      case 'position_size': return String(position);
      default: return m;
    }
  });
}

// strategy.* builtin functions (merged into IMPLS by the runtime)
export const STRATEGY_IMPLS = {
  'strategy.entry': { site: false, step: (rt, a) => rt.strat.entry(rt, a) },
  'strategy.order': { site: false, step: (rt, a) => rt.strat.order(rt, a) },
  'strategy.exit': { site: false, step: (rt, a) => rt.strat.exit(rt, a) },
  'strategy.close': { site: false, step: (rt, a) => rt.strat.close(rt, a) },
  'strategy.close_all': { site: false, step: (rt, a) => rt.strat.closeAll(rt, a) },
  'strategy.cancel': { site: false, step: (rt, a) => rt.strat.cancel(rt, a) },
  'strategy.cancel_all': { site: false, step: (rt, a) => rt.strat.cancelAll(rt, a) },
  'strategy.risk.allow_entry_in': { site: false, step: (rt, a) => rt.strat.allowEntryIn(rt, a) },
  'strategy.risk.max_intraday_loss': { site: false, step: (rt, a) => rt.strat.maxIntradayLoss(rt, a) },
  'strategy.risk.max_intraday_filled_orders': { site: false, step: (rt, a) => rt.strat.maxIntradayFilledOrders(rt, a) },
  'strategy.risk.max_intraday_time_period': { site: false, step: (rt, a) => rt.strat.maxIntradayTimePeriod(rt, a) },
  'strategy.risk.max_position_size': { site: false, step: (rt, a) => rt.strat.maxPositionSize(rt, a) },
};
for (const f of TRADE_FIELDS) {
  STRATEGY_IMPLS['strategy.opentrades.' + f] = { site: false, step: (rt, a) => rt.strat.tradeField('open', f, a[0]) };
  STRATEGY_IMPLS['strategy.closedtrades.' + f] = { site: false, step: (rt, a) => rt.strat.tradeField('closed', f, a[0]) };
}
