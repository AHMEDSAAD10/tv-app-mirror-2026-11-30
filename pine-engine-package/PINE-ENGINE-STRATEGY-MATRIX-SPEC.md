# pine-engine — Round 6 Work Order: Strategy Runtime + Complete Matrix

**Audience:** the model/engineer building `pine-engine`.
**Status:** this supersedes the earlier "`strategy.*` out of scope" decision. The host application is a TradingView-compatible chart, and TradingView strategies are a shipped product surface: users backtest, and users trade. `strategy.*` is now a **permanent requirement**, not optional.
**Companions:** `PINE-ENGINE-COMPLETION-SPEC.md`, `PINE-ENGINE-V2-DELTA.md`, `PINE-ENGINE-V3-DELTA.md`, `PINE-ENGINE-V4-DELTA.md`, `PINE-ENGINE-V5-DELTA.md`.

---

## 0. Baseline (verified by execution on the round-5 tree)

```
tests   : 225 pass
corpus  : 157 / 162  (remaining 5 are data feeds, not defects)
stream  : 154 / 154 bit-identical
perf    : 230.1 ms full recalc | 9.70 us/tick | 13.58 us/new bar
stepback: 0.01 - 1.01 ms at every cut
```

Two gaps remain, and both are now required:

1. **`strategy.*`** — every strategy script is rejected with `strategy() scripts are not supported in this build (indicator engine only)`. This is a product blocker.
2. **`matrix.*`** — partial. `new/get/set/rows` work; `cols`, `mult`, and the rest of the algebra do not.

---

## 1. Strategy runtime — required surface

### 1.1 Declaration

`strategy(title, ...)` must compile and configure the broker emulator. Accept the full v5/v6 argument surface; use the semantic ones, whitelist the rest so misspellings still error.

Semantic: `initial_capital`, `default_qty_type`, `default_qty_value`, `currency`, `commission_type`, `commission_value`, `slippage`, `pyramiding`, `process_orders_on_close`, `calc_on_order_fills`, `calc_on_every_tick`, `close_entries_rule`, `margin_long`, `margin_short`, `risk_free_rate`, `use_bar_magnifier`, `fill_orders_on_standard_ohlc`.
Known-but-ignored: `overlay`, `format`, `precision`, `scale`, `max_*_count`, `explicit_plot_zorder`, `dynamic_requests`, `behind_chart`, `max_bars_back`.

`default_qty_type` accepts `strategy.fixed`, `strategy.cash`, `strategy.percent_of_equity`, `strategy.percent_of_equity_leverage`.
`commission_type` accepts `strategy.commission.percent`, `strategy.commission.cash_per_contract`, `strategy.commission.cash_per_order`.

### 1.2 Order functions

Each accepts the full documented argument set, including `comment`, `alert_message`, `disable_alert`.

```
strategy.entry(id, direction, qty, limit, stop, oca_name, oca_type, comment, alert_message, disable_alert)
strategy.order(id, direction, qty, limit, stop, oca_name, oca_type, comment, alert_message, disable_alert)
strategy.exit(id, from_entry, qty, qty_percent, profit, limit, loss, stop,
              trail_price, trail_points, trail_offset, oca_name, comment, alert_message, disable_alert)
strategy.close(id, when, comment, alert_message, immediately, disable_alert)
strategy.close_all(when, comment, alert_message, disable_alert)
strategy.cancel(id, when, comment, disable_alert)
strategy.cancel_all(when, comment, disable_alert)
strategy.risk.allow_entry_in(direction)
strategy.risk.max_intraday_loss(value, type, alert_message)
strategy.risk.max_intraday_filled_orders(count, alert_message)
strategy.risk.max_intraday_time_period(session)
strategy.risk.max_position_size(contracts)
```

Direction constants: `strategy.long`, `strategy.short`, `strategy.oca.none`, `strategy.oca.cancel`, `strategy.oca.reduce`.

### 1.3 Broker emulator semantics (must match TradingView)

1. **Fill timing.** An order issued while executing bar N fills at the **open of bar N+1** by default. With `process_orders_on_close=true` it fills at the **close of bar N**. Never fill at a price the bar did not trade.
2. **Market / limit / stop.**
   - market: fill at next open (or this close when `process_orders_on_close`).
   - limit: fill when price reaches the limit within the bar; buy fills at `min(limit, open)` when the bar opens through it, else at `limit`.
   - stop: fill when price crosses the stop; buy fills at `max(stop, open)`, sell at `min(stop, open)`.
   - Both stop and limit on one order: OCO-style, first touched wins.
3. **Gaps.** If the bar opens beyond a stop, fill at the open, not the stop.
4. **Pyramiding.** `pyramiding=0` means one open entry per direction; `n` allows n. Excess entries are ignored (TradingView logs them, does not error).
5. **Position.** `position_size` = signed units; `position_avg_price` = size-weighted average of open entries. Opposite-direction `entry` closes first, then opens.
6. **`strategy.exit`** attaches to an entry id; `profit`/`loss` are in **ticks** (`syminfo.mintick`); `limit`/`stop` are prices; trailing via `trail_points`/`trail_offset` updates per bar. `qty_percent` closes a fraction.
7. **`close_entries_rule`**: `"FIFO"` (default) or `"ANY"`.
8. **Commission and slippage.** Apply commission on every fill (`percent` of notional, `cash_per_contract` × qty, `cash_per_order`). Apply `slippage` in ticks, adverse to the fill. Commission must be reflected in trade profit and equity from the first fill.
9. **Equity.** `strategy.equity = initial_capital + netprofit + openprofit`, evaluated per bar at the close.
10. **`calc_on_every_tick`** — when true, re-evaluate and allow fills on intrabar ticks; when false (default), the script and fills run once per bar.

### 1.4 `strategy.*` variables and trade accessors

```
strategy.position_size, strategy.position_avg_price, strategy.position_entry_name
strategy.opentrades, strategy.closedtrades
strategy.equity, strategy.netprofit, strategy.grossprofit, strategy.grossloss,
strategy.openprofit, strategy.initial_capital
strategy.max_drawdown, strategy.max_runup,
strategy.max_drawdown_percent, strategy.max_runup_percent
strategy.wintrades, strategy.losstrades, strategy.eventrades, strategy.winrate,
strategy.avg_trade, strategy.avg_winning_trade, strategy.avg_losing_trade,
strategy.profit_factor, strategy.sharpe_ratio, strategy.sortino_ratio
strategy.account_currency
```

Trade accessors, both directions:

```
strategy.opentrades.<n>.<field>       closedtrades.<n>.<field>
  entry_id, entry_price, entry_bar_index, entry_time, entry_comment
  exit_id, exit_price, exit_bar_index, exit_time, exit_comment
  size, profit, profit_percent, max_drawdown, max_runup, commission
```

Indexing is 0-based from the oldest live/closed trade. Out-of-range returns `na`, never throws.

### 1.5 Output contract (what the host consumes)

Emit one output of `kind: 'strategy'`. Suggested shape — keep the same per-bar/plain-object discipline as `drawing`:

```js
{
  kind: 'strategy',
  id: <site id>,
  orders: [ { id, entryId, direction: 1|-1, type: 'market'|'limit'|'stop',
              qty, limitPrice, stopPrice, placedBar, placedTime,
              fillBar, fillTime, fillPrice, commission, status: 'filled'|'cancelled'|'pending' } ],
  trades: [ { entryId, direction, qty, entryBar, entryTime, entryPrice,
              exitBar, exitTime, exitPrice, profit, profitPercent, commission,
              maxDrawdown, maxRunup } ],
  openTrades: [ { entryId, direction, qty, entryBar, entryPrice, profit, commission } ],
  equity:      Float64 series, one value per bar, index-aligned,
  drawdown:    Float64 series, per bar,
  summary: { initialCapital, netprofit, grossprofit, grossloss, maxDrawdown,
             maxDrawdownPercent, maxRunup, wintrades, losstrades, eventrades,
             winrate, profitFactor, sharpe, sortino, avgTrade }
}
```

Alerts: order fills emit `alert` events with the order's `alert_message` when set, so the host can route them to a broker. `disable_alert=true` suppresses; `strategy.alert.freq_*` honoured.

**No rendering, no network, no broker.** The engine emits orders, fills, trades and equity. The host draws them and, when the user chooses, forwards a fill alert to an execution endpoint.

### 1.6 Incrementality and rollback

This is the hard requirement and the reason the engine exists.

- Strategy state is per-bar state: open orders, open trades, position, equity, commissions, drawdown high-water marks.
- On a tick, roll back to the committed state of the forming bar and re-execute that one bar. A half-filled order, a partially closed trade, or a trailing stop updated mid-bar must revert exactly.
- Journal strategy mutations per bar the same way drawings are journaled.
- **Invariant S**: streaming bars + a tick storm produces orders, trades, equity and summary **bit-identical** to a one-shot run. A backtest that changes when the user switches a chart to live is worthless.
- Checkpoints must include strategy state: `truncate(n)` then re-advance equals a from-scratch run.

### 1.7 Interaction with `request.security`

Allowed inside a strategy: `request.security` for higher-timeframe filters. Not allowed: filling orders from a security sub-runtime (orders are chart-level). Reject with a clear message.

---

## 2. `matrix.*` — complete set

Implement the full v5 matrix namespace over the existing generic type machinery. Each function must be rollback-safe (a matrix is mutable state: snapshot on first mutation per bar, restore on tick) and must not rescan history.

```
matrix.new<type>(rows, cols, initial)
matrix.get(m, r, c)            matrix.set(m, r, c, v)
matrix.rows(m)                 matrix.columns(m)          matrix.elements_count(m)

matrix.add_row(m, r, values)   matrix.add_col(m, c, values)
matrix.remove_row(m, r)        matrix.remove_col(m, c)
matrix.concat(m1, m2)          matrix.copy(m)
matrix.fill(m, v, from, to, row, col)
matrix.reshape(m, rows, cols)
matrix.reverse(m)
matrix.swap_rows(m, r1, r2)    matrix.swap_columns(m, c1, c2)
matrix.swap_columns_rows(m)

matrix.mult(m1, m2)            matrix.pow(m, n)
matrix.transpose(m)            matrix.submatrix(m, from, to, row, col)
matrix.row(m, r)               matrix.col(m, c)
matrix.diag(m, k?)             matrix.identity(n)          matrix.kron(m1, m2)

matrix.sum(m)                  matrix.avg(m)               matrix.min(m)
matrix.max(m)                  matrix.mode(m)              matrix.median(m)
matrix.sort(m, order)          matrix.diff(m)

matrix.is_square(m)            matrix.is_symmetric(m)      matrix.is_identity(m)
matrix.is_antidiagonal(m)      matrix.is_diagonal(m)       matrix.is_triangular(m)
matrix.is_stochastic(m)        matrix.is_zero(m)           matrix.is_binary(m)

matrix.det(m)                  matrix.inv(m)               matrix.trace(m)
matrix.eigenvalues(m)          matrix.eigenvectors(m)      matrix.pinv(m)
```

Note `matrix.columns`, not `matrix.cols` — the Pine name is `columns`. `matrix.col(m, c)` returns a column vector; `matrix.row` returns a row vector; both return matrices of dimension 1×n / n×1.

Type rules: `matrix.new<float>` / `<int>` / `<string>` / `<bool>` / `<color>`; generics nest (`matrix.new<array<float>>`). Arithmetic functions require numeric element types and must throw a clear compile error on a string matrix, not silently coerce.

### 2.1 Measured current state (round 5, `harness/strategy.mjs`)

Present and correct: `new`, `get`, `set`, `rows`, `columns`, `elements_count`, `add_row`, `add_col`, `remove_row`, `remove_col`, `sum`, `avg`, `min`, `max`, `fill`, `col`.

Missing (`Unknown function`): `concat`, `copy`, `reshape`, `reverse`, `swap_rows`, `swap_columns`, `swap_columns_rows`, `mult`, `pow`, `transpose`, `submatrix`, `diag`, `identity`, `median`, `mode`, `sort`, `diff`, `is_square`, `is_symmetric`, `is_diagonal`, `is_zero`, `is_identity`, `is_antidiagonal`, `is_triangular`, `is_stochastic`, `is_binary`, `det`, `inv`, `trace`, `eigenvalues`, `eigenvectors`, `pinv`, `kron`.

**Wrong:** `matrix.row(m, 0)` returns a plain **array** of length n, not a 1×n matrix. `matrix.columns(matrix.row(m,0))` is `na` and `matrix.get(matrix.row(m,0),0,0)` is `na`. Pine returns a matrix. Fix it to return a 1×n matrix (and confirm `matrix.col` returns n×1, which it currently does).

That is 29 failing checks in `harness/strategy.mjs` on the round-5 tree.

---

## 3. Acceptance

### 3.1 Gate set (unchanged, must stay green)

```
node --test test/*.test.js            -> all pass (225 at round 5, plus new round6 tests)
node harness/check.mjs   <root>       -> corpus >= 157, invariant 0 mismatches
node --expose-gc harness/perf.mjs <root>
                                      -> full <= 300 ms, tick <= 22 us, bar <= 24 us, stepback < 2 ms
```

### 3.2 New acceptance: `harness/strategy.mjs`

Ships with this round. It runs a fixed, realistic strategy and asserts the output contract:

```pine
//@version=5
strategy("EMA cross", overlay=true, initial_capital=10000,
     default_qty_type=strategy.percent_of_equity, default_qty_value=10,
     commission_type=strategy.commission.percent, commission_value=0.1, slippage=2)
fast = ta.ema(close, 10)
slow = ta.ema(close, 30)
if ta.crossover(fast, slow)
    strategy.entry("L", strategy.long)
if ta.crossunder(fast, slow)
    strategy.close("L")
```

Checks:
1. Outputs include `kind:'strategy'`.
2. `orders.length > 0`; every filled order has `fillBar > placedBar` (or `==` with `process_orders_on_close`).
3. `trades.length > 0`; each trade's `profit` includes commission and slippage.
4. `equity.length == bars.length`, `equity[0] == initial_capital`.
5. `equity[last] == initial_capital + netprofit + openprofit` within 1e-6.
6. `openTrades` size equals `strategy.position_size` sign and magnitude.
7. **Invariant S**: streaming + ticks == one-shot, bit-identical, for orders/trades/equity/summary.
8. `truncate` + re-advance == from-scratch, maxdiff 0.

Exit code 0 only if every check passes. This harness prints `STRATEGY: PASS/FAIL` per check and a final verdict.

### 3.3 Strategy fixtures

Add `test/fixtures/strategy/*.pine` covering: market entry, limit entry, stop entry, `strategy.exit` with profit/loss, trailing stop, pyramiding, OCA cancel, `close_all`, `process_orders_on_close`, percent-of-equity sizing, short trades, commission and slippage. Each fixture gets a reference test with hand-computed expected fills.

### 3.4 Matrix tests

Every function in §2 with a known-answer test, plus rollback (mutate a matrix across bars, tick storm, assert equal to one-shot) and a generic-type test for `float` / `int` / `string`.

---

## 4. Explicit non-goals

- No chart rendering, DOM, canvas, timers, network, or I/O in `src/`.
- No order submission. The engine records fills; the host decides whether to send them anywhere.
- No margin-call emulation beyond `margin_long`/`margin_short` reporting; full margin liquidation is a later item.
- No multi-symbol portfolio backtest in this round; a strategy runs on one chart symbol.

---

## 5. Definition of done

1. A user pastes any of the `test/fixtures/strategy/*.pine` scripts and sees orders, trades, equity and the summary stats.
2. `harness/strategy.mjs` exits 0, including invariant S.
3. `matrix.*` in §2 all compile and pass their known-answer tests.
4. The gate set in §3.1 is unchanged: corpus ≥157, invariant 0 mismatches, perf gates hold, stepback <2 ms.
5. `strategy.*` is never rejected again. `strategy()` is a first-class script type alongside `indicator()`.