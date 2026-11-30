# pine-engine v5 (round 6) — Verification Result

**Audience:** the model/engineer who built `pine-engine`, and the host integrator.
**Companions:** `PINE-ENGINE-COMPLETION-SPEC.md`, `PINE-ENGINE-V2-DELTA.md`, `PINE-ENGINE-V3-DELTA.md`, `PINE-ENGINE-V4-DELTA.md`, `PINE-ENGINE-V5-DELTA.md`, `PINE-ENGINE-STRATEGY-MATRIX-SPEC.md`.
**Method:** every number below was produced by running the shipped tree with third-party harnesses. Nothing inferred from the README. The engine was not modified.

---

## 0. Verdict

Round 6 landed. `strategy.*` runs, the full `matrix.*` set is present, and `harness/strategy.mjs` — the acceptance gate written for this round — reports **0 failures**. The corpus holds at 157/162, streaming stays bit-identical, and the perf/step-back gates pass.

Two small defects remain. One is a wrong default; one is a dangerous silent no-op in `truncate`. Neither blocks using strategies, but both must be fixed before strategy backtests are trusted.

---

## 1. Measured result

| Metric | round 5 | **round 6** | Gate |
|---|---|---|---|
| Tests | 225 | **259 pass, 0 fail** | green |
| Corpus compile+run | 157/162 | **157/162** | — |
| Streaming == one-shot | 154/154 | **154/154, 0 mismatch** | must hold |
| `harness/strategy.mjs` | 29 failures | **0 failures** | exit 0 |
| Full recalc, 20k bars | 230.1 | **223.4 ms** | ≤300 ✓ |
| Per tick | 9.70 | **10.03 μs** | ≤22 ✓ |
| Per appended bar | 13.58 | **13.27 μs** | ≤24 ✓ |
| Step-back, 5k bars | 0.01–1.01 | **0.01–0.61 ms** | <2 ms ✓ |
| Source size | ~340 KB | **~470 KB** | — |

New source: `src/strategy.js` (50.8 KB), `src/matrix.js` (42.2 KB).

---

## 2. Strategy — verified by independent probes

`harness/strategy.mjs`: 44 checks, **0 failures**. Deep semantic probes on deterministic bar series:

| Check | Result |
|---|---|
| default fill at **next bar open**, price == `bars[1].open` | PASS |
| `process_orders_on_close=true` fills at **this bar's close** | PASS |
| short entry opens a negative position | PASS |
| commission reduces trade profit | PASS |
| slippage reduces trade profit | PASS |
| `strategy.exit` with `profit`/`loss` ticks forms trades | PASS |
| `pyramiding=0` keeps one entry; `=3` allows up to 3 | PASS |
| limit entry does **not** fill above the limit | PASS |
| fill alert carries `alert_message` (`strategy-fill:` event) | PASS |
| `strategy.opentrades / closedtrades / equity / netprofit / initial_capital / winrate` | PASS |
| **Invariant S**: streaming + tick storm == one-shot, bit-identical (orders/trades/equity) | PASS |
| `kind:'strategy'` output shape: orders/trades/openTrades/equity/summary | PASS |
| `equity[last] == initial + netprofit + openprofit` (1e-6) | PASS |
| `truncate(n)` downward == from-scratch at scattered points | PASS |

Other defaults are correct: `default_qty_type=strategy.fixed`, `default_qty_value=1`, `commission=0`, `slippage=0`, `pyramiding=0`, `process_orders_on_close=false`, `close_entries_rule="FIFO"`.

---

## 3. Matrix — complete

`harness/strategy.mjs` matrix section: **all checks PASS.** `concat, copy, reshape, reverse, swap_rows, swap_columns, mult, pow, transpose, submatrix, row, col, diag, identity, median, mode, sort, diff, is_square, is_symmetric, is_diagonal, is_zero, is_identity, det, inv, trace, kron` all present with correct known-answer results, plus a rollback test (matrix mutated across bars, tick storm == one-shot).

The round-5 defect is fixed: `matrix.row(m,0)` now returns a **1×n matrix** (`matrix.columns(matrix.row(m,0))` == n), not a bare array.

---

## 4. Defects to fix

### 4.1 `strategy()` default `initial_capital` is 10× too low

**Anchor:** `src/strategy.js` — `initialCapital: Math.max(0, fin(a.initial_capital, 100000))`.

**Measured:** `strategy("t")` with no `initial_capital` reports `summary.initialCapital == 100000`.

**Required:** the TradingView Pine default is **1000000** ("The default is 1000000." — Pine v5 declaration statements, `initial_capital`). Change the fallback to `1e6`.

**Test:** `strategy("t")` → `strategy.initial_capital == 1000000`; `strategy("t", initial_capital=5000)` → `5000`.

### 4.2 `truncate(n)` with `n >= current length` silently produces wrong output

**Anchor:** `ScriptRunner.truncate` → `ScriptRuntime` truncate path.

Measured on a 200-bar strategy (`ta.ema` cross), comparing against a from-scratch run over the same bar range:

```
truncate 200 -> 120 (down)                    : exact
truncate 120, then onBar forward to 150       : exact
truncate 120, then truncate(150) (up)         : WRONG  (silent)
```

`truncate` downward is exact, and forward stepping via `onBar` is exact. Asking `truncate` to move **forward** — a larger index than the current length — returns a result that does not match a from-scratch run, and reports no error.

This matters because the API is documented as the replay stepper ("cut history after index n"), and a stepper that walks `truncate(n-1), truncate(n), truncate(n+1)` will silently corrupt its own output. My own perf harness stepped forward with `truncate` and only measured time, not correctness, so it did not catch this.

**Required — pick one, explicitly documented:**

- **Option A (preferred):** `truncate(n)` with `n >= bars.length` **throws** a clear error (`truncate cannot re-advance; use onBar/applyBar/setHistory`). Forward stepping is `onBar`.
- **Option B:** keep the truncated-away bars in an internal buffer and re-advance deterministically (replay bars `len..n`), with the same rollback contract.

Either way, it must never return a silently-wrong series.

**Test:** `truncate(120)` then `truncate(150)` must equal a from-scratch run over bars 0..150 (Option B) or throw (Option A). Add `truncate`-forward to the invariant suite.

---

## 5. Spec correction (my error)

`PINE-ENGINE-STRATEGY-MATRIX-SPEC.md` §1.4 wrote the trade accessors as `closedtrades.<n>.<field>`. The engine is right and I was wrong: Pine uses **function-call accessors**, `strategy.closedtrades.entry_price(0)`, `strategy.closedtrades.profit(0)`, `strategy.opentrades.entry_price(0)`. `strategy.opentrades` / `strategy.closedtrades` bare are the counts. The engine already implements the call form correctly (`'strategy.closedtrades.entry_price' must be called as a function` when used bare). No change needed — record the correction so the spec does not mislead.

---

## 6. Corpus accounting (unchanged)

```
157 run  |  5 data-dependent: lower-timeframe feed, open-interest feed,
           fundamentals feed, needs >300 bars, 1 invalid Pine (TV rejects it too)
```

---

## 7. Definition of done for round 7

1. §4.1 default fixed → `1000000`.
2. §4.2 `truncate` forward: throw, or re-advance exactly; covered by a test.
3. All gates re-run green: 259+ tests, corpus ≥157, streaming 0 mismatches, perf 300/22/24, step-back <2 ms, `harness/strategy.mjs` exit 0.

Nothing else. The engine is otherwise complete: indicators, drawings, candles, user types, libraries, cross-symbol security, matrix, and strategies.