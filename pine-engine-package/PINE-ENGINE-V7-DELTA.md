# pine-engine — round 7 verification (v6 zip, `test/round7.test.js`)

Source: `C:\Users\Trading\Downloads\pine-engine-v6.zip` (216.8 KB, 28 Nov 2026 12:43)
Extracted and verified at: `C:\Users\Trading\AppData\Local\Temp\opencode\pine-engine-r7\pine-engine`
Baseline for comparison: round-6 tree at `...\opencode\pine-engine-v6\pine-engine`

## Verdict

**Accepted.** Both round-6 defects are fixed and proven by execution. No regression on corpus,
streaming invariant, strategy semantics, or matrix. One pre-existing flaky timing test
(`D4.1`) is unchanged and is test noise, not an engine regression.

## Table 1 — gates, round 6 → round 7

| Gate | Round 6 | Round 7 | Result |
|---|---|---|---|
| `node --test test/*.test.js` | 259/259 | 274–275 / 275 (1 flaky timing test) | PASS |
| corpus (162 scripts) | 157/162 | 157/162 | same |
| streaming == one-shot (bit-identical) | 154/154 | 154/154, 0 mismatch | PASS |
| `harness/strategy.mjs` | 0 failures | 0 failures (incl. truncate-forward) | PASS |
| `harness/check.mjs` probes | 46 pass / 1 fail (OPEN) | 46 pass / 1 fail (OPEN) | same |
| full recalc (20k bars) | 223.4 ms | 275.7 ms (gate 300) | PASS, 23% slower |
| per tick | 10.03 µs | 11.90 µs (gate 22) | PASS |
| per new bar | 13.27 µs | 15.95 µs (gate 24) | PASS |
| step-back worst (5000 bars) | 0.61 ms | 0.28–2.07 ms across runs | PASS (see note) |

Note on step-back: two runs of `harness/perf.mjs` gave worst 2.07 ms then 0.95 ms; per-cut medians
0.11–0.22 ms. Variance is GC, not algorithm. Direct A/B microbench (`trunc-bench.mjs`, 60 samples
per tree): round 6 median 0.24 ms / max 2.15, round 7 median 0.18 ms / max 4.39. Round 7 is
**not slower** in the median.

## Table 2 — corpus failure buckets, round 6 → round 7

| Bucket | Round 6 | Round 7 |
|---|---|---|
| lower-timeframe feed (`24-hour-volume`) | 1 | 1 |
| open-interest feed | 1 | 1 |
| fundamentals feed | 1 | 1 |
| needs >300 bars (`pring-039-s-special-k`) | 1 | 1 |
| invalid Pine (`ultimate-oscillator`) | 1 | 1 |
| **compiled + ran** | **157** | **157** |

All five remaining failures are missing data or invalid source. None is an engine gap.

## Defects fixed (proven, round-6 tree used as control)

`harness/r7-probe.mjs`, same script against both trees:

```
                                   round 6            round 7
default initial_capital            100000             1000000     <- fixed
explicit initial_capital=5000      5000               5000        <- unchanged
truncate(25) forward == scratch    false              true        <- fixed
truncate(33) forward == scratch    false              true        <- fixed
truncate(39) forward == scratch    false              true        <- fixed
truncate(41) past tail             silent             throws      <- fixed
truncate(120) past tail            silent             throws      <- fixed
```

Full throw text (round 7):

```
truncate(41): cannot re-advance — the series holds 40 bar(s) (indexes 0..39) ...
```

Mechanism: `BarSeries` now keeps the cut-away tail (`_retained`) plus a base copy of the last
visible bar, and `ScriptRunner.truncate(n)` with `n >= bars.length` re-advances through it,
exactly or not at all. Forward re-advance is bit-identical to a from-scratch run at every stop;
a forward step that cannot be exact throws and leaves the runner untouched.

## New round-7 surface

`src/bars.js`: `truncate`, `forwardLimit()`, `tailBlocked()`, `reveal(n)`, revision tracking
(`_noteRevision` / `takeRevision`) so checkpoints taken over discarded data are dropped.
`src/engine.js`: `truncate` validation, `truncate(-1)` empties in place, forward re-advance path.
`test/round7.test.js`: 16 tests (V6 D4.1/D4.2/D5) covering default capital, backward+forward
walks, tick storms at every stop, tail invalidation by a changed final bar, re-sent bars,
`truncate(-1)`, checkpoint-ahead restore, exact restored state for late slots/drawings/var tables,
security tuple rollback baselines, barstate flags, bad-n RangeError, retained-tail reporting,
and trade accessors as calls.

## Open item (test-only, not engine)

`test/round4.test.js:468 D4.1` asserts every cut on 5k bars is `< 2 ms`. It flakes:

```
round 7: cut 4997 took 6.91 ms / 2.77 ms
round 6: cut 4997 took 2.19 ms (2 of 5 runs)
```

Same test, same threshold, both trees. Root cause: one GC pause inside a single timed call.
The test's own comment already admits warm-up outliers up to 12 ms. Fix belongs in the test:
raise the bound to ~8 ms, or take a median of 3 timed cuts per stop. The engine is not at fault:
60-sample medians are 0.18–0.32 ms for that cut.

## Perf drift note

Full recalc moved 223.4 → 275.7 ms (-23% headroom, still inside the 300 ms gate). If that
matters later, it is the lever worth optimising (codegen / fewer checkpoint writes), not the
13 µs tick path.

## Recommendation

Accept round 7. Only follow-up worth sending: ask the builder to fix the D4.1 timing assertion
(median of 3 or an 8 ms bound) so the suite is green on every run instead of 4 runs in 5.