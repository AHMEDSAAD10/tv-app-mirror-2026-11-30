# Message to send with the package

Paste this with `pine-engine-round8-v6-surface.zip` attached.

---

Round 7 is verified and accepted. Both defects are fixed and proven: bare `strategy("t")` now reports `initial_capital == 1000000`, and `truncate(n)` with `n >= bars.length` is bit-identical to a from-scratch run at every stop, or throws when the retained tail cannot serve it:

```
truncate(25/33/39) forward == from-scratch : true   (was false)
truncate(41/120) past the tail             : throws (was silent)
```

Gates on your round-7 tree: 275 tests (one flaky timing assertion, see item 3), corpus **157/162**, streaming **154/154 bit-identical**, `harness/strategy.mjs` **0 failures**, perf **275.7 ms / 11.90 µs / 15.95 µs**, step-back **0.95 ms** worst (one 2.07 ms outlier under load, medians 0.18 ms).

Three language gaps and one test fix are open. New gate: **`node harness/v6.mjs ../pine-engine`** — it reports **12 failures** on your tree today and must exit 0. Work order: `PINE-ENGINE-V8-SPEC.md`.

1. **`enum` is missing** (v6-only syntax, `Unexpected token '->'`). Full rule list in the spec, section R1: top-level only, `member = "const string"`, unique names and unique values, compile errors for duplicates/unknown members/non-string values, usable as a type annotation in variables, UDT fields, `array<Enum>`, `map<string, Enum>`, function parameters and returns, const-usable in `input` defaults and `switch` cases.

2. **`runtime.log` and `runtime.warning` are missing** (`Unknown function`). Section R2. Both non-fatal and output-neutral; new `runner.logs()` returns `{ level, message, bar, time }` oldest first, capped at 1000, a copy on every call. Rollback matters: after K ticks on the forming bar the records for that bar must be those of the last execution — no duplicates, no growth. `runtime.error` keeps aborting.

3. **`chart.left_visible_bar_time` / `chart.right_visible_bar_time` compile but always return na.** Section R3: read `config.chart = { leftVisibleBarTime, rightVisibleBarTime }` (epoch ms); with no config they stay na; a tick that changes the range re-executes the bar against the new values.

4. **`test/round4.test.js:468 D4.1` flakes on both trees**, not just yours — `cut 4997 took 6.91 ms` and `2.19 ms` against a `< 2 ms` bound. It is one GC pause inside one timed call; 60-sample medians are 0.18–0.24 ms. Fix the assertion, keep the exactness check: median of 3 timed cuts, or an 8 ms bound. Requirement: three consecutive full-suite runs entirely green.

Verify with:

```bash
node --test test/*.test.js                 # all green, 3 runs in a row
node harness/check.mjs    ../pine-engine   # corpus >= 157/162, invariant 0 mismatches
node harness/strategy.mjs ../pine-engine   # exit 0
node harness/v6.mjs       ../pine-engine   # exit 0   <- new gate
node --expose-gc harness/perf.mjs ../pine-engine
```

Do not regress any gate. Full recalc is the only number with real headroom left (275.7 ms, gate 300 ms, round 6 was 223.4 ms) — if this round costs recalc time, report it rather than absorb it silently. Nothing else is outstanding.