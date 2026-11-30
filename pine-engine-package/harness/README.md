# pine-engine acceptance harness

Run these against the engine tree. Same instrument used to produce every delta report, so a
fix is proven by execution rather than claimed.

```bash
node --test test/*.test.js                         # the engine's own suite, must be fully green
node harness/check.mjs    ../pine-engine           # probes + 162-script corpus + streaming invariant
node harness/strategy.mjs ../pine-engine           # strategy runtime + complete matrix.*
node harness/v6.mjs       ../pine-engine           # round 8: enum, runtime.log/warning, chart.* feed
node harness/v9.mjs       ../pine-engine           # NEW (round 9): lower-timeframe security, security_lower_tf, open_interest, fundamentals, economic
node --expose-gc harness/perf.mjs ../pine-engine   # perf medians + backward-replay cost
```

## Round 9 baseline (v0.7.0, the tree to beat)

```
tests       : 324, all green
corpus      : 157 / 162
invariant   : 154 / 154 bit-identical, 0 mismatches
perf        : 279.3 ms full recalc | 13.83 us/tick | 13.02 us/new bar
strategy    : 0 failures.  v6 gate: 0 failures
v9 gate     : 32 failures  <- round-9 work: lower-timeframe request.security throws,
              request.security_lower_tf absent, open_interest absent, fundamentals call
              forms are CompileErrors, request.economic absent
```

## Baseline to beat (round 7, the accepted tree)

```
tests       : 275, all green except a flaky 2 ms timing assertion (D4.1)
corpus      : 157 / 162
invariant   : 154 / 154 bit-identical, 0 mismatches
probes      : 46 pass, 1 fail (import ta/6, roadmap not regression)
perf        : 275.7 ms full recalc | 11.90 us/tick | 15.95 us/new bar  (gates 300 / 22 / 24)
step-back   : 0.18 ms median, 0.95 ms worst per run (2.07 ms outlier under load)
strategy    : 0 failures, matrix.* complete
v6 gate     : 12 failures  <- round-8 work: enum, runtime.log/warning, chart.* feed
```

Round 6 was 259 tests, 223.4 ms / 10.03 us / 13.27 us. Round 5 was 225 tests,
230.1 ms / 9.70 us / 13.58 us.

## What the OPEN probe means

`check.mjs` keeps one deliberate failure: `import` of a library version this build does not
ship (`TradingView/ta/6`). It is roadmap, not a regression. Everything else passes.

## Non-defects in the corpus

The five remaining failures are data or invalid source, never engine gaps. Round 9 changes two of
them from "engine cannot" to "engine runs, data is na":

- `ultimate-oscillator.pine` — invalid Pine; it comma-separates two assignments on one line.
  TradingView rejects it too.
- `volume-weighted-average-price.pine` — needs a fundamentals feed.
- `open-interest.pine` — needs an open-interest feed (round 9 adds `open_interest`; the corpus
  script asks for a `<ticker>_OI` symbol, so it stays data-gated until the harness feeds one).
- `24-hour-volume.pine` — requests 1-minute data on an hourly chart. Round 9 makes that legal, so
  it runs and returns `na` without an intrabar feed instead of failing.
- `pring-039-s-special-k.pine` — needs 725+ bars; the harness supplies 300.

## Rules for a change to count as progress

1. `node --test test/*.test.js` is fully green, three runs in a row.
2. The streaming invariant stays at zero mismatches. A feature that breaks it is rejected
   even if the corpus number rises.
3. Perf gates hold: full recalc ≤ 300 ms, tick ≤ 22 us, new bar ≤ 24 us, step-back < 2 ms.
4. Report the **before → after** bucket table, not a single total. Buckets are the only way
   to tell a real fix from a masked failure: fixing one cause reveals the next failure in
   the same file.