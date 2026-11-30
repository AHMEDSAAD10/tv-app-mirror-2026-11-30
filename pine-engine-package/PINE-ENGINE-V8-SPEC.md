# pine-engine — round 8 work order: the missing v6 surface

Baseline: the round-7 tree (returned as `pine-engine-v6.zip`). It is accepted:
275 tests with only a flaky timing assertion, corpus 157/162, streaming 154/154
bit-identical, `strategy.*` and the full `matrix.*` complete, `initial_capital`
default 1000000, `truncate` forward exact-or-throws.

Measured on that tree, four gaps remain. Each one is proven by execution, not by reading
the README:

```
node harness/v6.mjs <root>        -> 12 failures, exit 1
```

```
  FAIL enum declaration + member access            Unexpected token '->' (line 4, col 5)
  FAIL enum name usable as a type annotation       Unexpected token '->' (line 4, col 5)
  FAIL enum as a function parameter                Unexpected token '->' (line 4, col 5)
  FAIL enum in a UDT field and an array            Unexpected token '->' (line 4, col 5)
  FAIL runtime.log compiles and runs               Unknown function 'runtime.log'
  FAIL runner.logs() returns the record            runner.logs() missing
  FAIL runtime.log does not change the output      Unknown function 'runtime.log'
  FAIL runtime.warning compiles and runs           Unknown function 'runtime.warning'
  FAIL runtime.warning lands as level "warning"    runner.logs() missing
  FAIL chart.left_visible_bar_time uses config.chart   last=NaN
  FAIL chart.right_visible_bar_time uses config.chart  last=NaN
  FAIL tick storms do not duplicate log records    Unknown function 'runtime.log'
```

The gate is `harness/v6.mjs` in this package. It exits 0 only when all of it passes.
Do not edit the harness to make it pass.

---

## R1 — `enum` (Pine v6 syntax)

Grammar, top level only:

```
enum Identifier
    memberName = "const string"
    memberName = "const string"
```

Rules:

1. Members must be `identifier = const string literal`. A missing value is a `CompileError`.
2. Member names must be unique inside the enum; a duplicate name is a `CompileError`.
3. Member values must be unique inside the enum; a duplicate value is a `CompileError`.
4. Non-string member values (int, float, bool) are a `CompileError`.
5. `Enum.member` resolves at compile time to its string value. `Enum.unknownMember` is a
   `CompileError` that names the member.
6. `Enum` is usable as a type annotation everywhere a type is accepted today: `Enum x = ...`,
   UDT fields (`Direction side`), `array<Enum>`, `map<string, Enum>`, function parameter and
   return types.
7. Assigning a plain `string` to an `Enum`-typed variable is a `CompileError`; assigning
   `Enum.member` to a `string` variable is fine.
8. An enum member is `const`: usable as an `input` default and as a `switch` case value.
9. `str.tostring(Enum.member)` returns the member value.
10. A declaration nested inside a function or an `if` block is a `CompileError`.
11. Runtime representation may be the plain string; the guarantee required is compile-time
    validation plus normal string behaviour (equality, concatenation, storage, rollback).

## R2 — `runtime.log` and `runtime.warning`

1. `runtime.log(msg)` and `runtime.warning(msg)` accept one argument, coerced to string the
   same way `str.tostring` does. One or zero arguments is a `CompileError` only for zero.
2. Both are non-fatal: the study keeps running and every output is unchanged. Verified by
   comparing a script with a `runtime.log` call against the same script without it.
3. New API on `ScriptRunner`: `runner.logs()` returns an array of records, oldest first:
   `{ level: 'log' | 'warning', message: string, bar: number, time: number }` where `bar` is
   the bar index at the call and `time` is that bar's time.
4. Records are bounded: keep at most the **1000** most recent per runner, dropping the oldest.
5. Records are not outputs: nothing is added to `outputs()`.
6. Rollback contract: a record produced by an execution that is then rolled back is
   discarded. After K ticks on the forming bar, the records for that bar are those of the
   last execution — no duplicates, no growth with K, still in bar order.
7. `logs()` returns a copy; mutating the returned objects or array must not affect the engine.
8. `runtime.error(msg)` keeps its current behaviour: it aborts the study and sets
   `runner.error()`.

## R3 — `chart.*` host feed

1. Optional config: `config.chart = { leftVisibleBarTime, rightVisibleBarTime }`, values are
   epoch milliseconds.
2. `chart.left_visible_bar_time` and `chart.right_visible_bar_time` return those values.
3. With no `config.chart`, both are `na` (today's behaviour) — never invented values.
4. Values are read at bar execution, so a tick that changes the visible range re-executes
   the bar against the new values, like any other host input.

## R4 — flaky timing assertion in your own suite (test change, not engine)

`test/round4.test.js:468 D4.1` fails about 2 runs in 5 on both the round-6 and round-7
trees, on a single timed call:

```
cut 4997 took 6.91 ms (goal < 2 ms)
cut 4997 took 2.19 ms (goal < 2 ms)
```

Cause is one GC pause inside one measured call, and the test's own comment already admits
12 ms outliers under load. Measured medians over 60 samples: 0.18 ms (round 7) and 0.24 ms
(round 6). Fix the assertion, keep the exactness check:

- take the median of 3 timed cuts per stop and assert `< 2 ms`, or
- keep one timed cut and assert `< 8 ms`.

The requirement: three consecutive `node --test test/*.test.js` runs must be fully green.

## R5 — no regressions

```bash
node --test test/*.test.js                                  # all green, 3 runs in a row
node harness/check.mjs    ../pine-engine                     # corpus >= 157/162, invariant 0 mismatches
node harness/strategy.mjs ../pine-engine                     # exit 0
node harness/v6.mjs       ../pine-engine                     # exit 0  <- new gate
node --expose-gc harness/perf.mjs ../pine-engine             # full <= 300 ms, tick <= 22 us, bar <= 24 us, step-back < 2 ms
```

Round-7 numbers to hold or beat: corpus 157/162, streaming 154/154 bit-identical,
strategy harness 0 failures, perf 275.7 ms / 11.90 µs / 15.95 µs, step-back worst 0.95 ms
(one 2.07 ms outlier seen under load).

Full recalc is the one number with real headroom left (275.7 ms against a 300 ms gate,
was 223.4 ms in round 6). If anything in this round costs measurable recalc time, say so
in the return note instead of hiding it.

## Out of scope, deliberately

- `runtime.log` does **not** need a UI surface here; the host renders `runner.logs()`.
- No `chart.bg_color` / `chart.fg_color` / theme plumbing. Only the two visible-time values.
- No v4 support. `@version` stays a syntax hint: v5 grammar, v6 surface where it overlaps,
  and the existing v4 quirk for one-argument `matrix.diff` when the version is absent or not 5/6.

## Definition of done

`node harness/v6.mjs <root>` exits 0, every gate above is green, the suite is green three
runs in a row, and the return note lists the measured numbers.