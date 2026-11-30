# pine-engine

An **incremental Pine Script v5-compatible study engine** in plain JavaScript. No chart library, no server, no dependencies: bars go in, plot series come out.

It exists because the common Pine runtimes (including pineTS-style ports) **recompute the entire history on every tick**. This engine implements TradingView's actual execution model instead — per-bar **commit** and per-tick **rollback** — so a tick on the forming bar re-executes exactly *one* bar:

| | full recompute | this engine |
| --- | --- | --- |
| 20 000 bars, ~10 plot script | ~160 ms | **13 µs** per tick (GC-controlled median; **~12 000× faster**) |
| new bar arrives | ~160 ms | 17 µs |
| initial full calc | — | 175 ms (one-time) |
| bar-replay step-back (5 000 bars, 10 plots) | full replay ~55 ms | **≤ 0.6 ms at every cut** (checkpoint ladder) |

Measured with `test/bench.perf.js` and a GC-controlled micro-benchmark (median of 5, `--expose-gc`; Node 24, single thread). Raw bench runs without GC discipline fluctuate ±30% around the tick number — the medians above are the stable figures.

The headline correctness property, verified by the test suite: **streaming bars in one at a time, with several ticks on each forming bar, produces outputs identical to running the full history in one shot** (352 tests as of v0.8.0, `node --test test/*.test.js`), including every drawing, candle, and user-object output.

**Corpus:** 157 / 162 real-world TradingView scripts compile and run bit-identically under streaming (154 with tick storms compared bit-for-bit); the remaining 5 need data this engine has no feed for — open interest (`open-interest.pine`, the script's own guard), a lower-timeframe feed (`24-hour-volume.pine` requests 1-minute data on hourly charts), the fundamentals feed (`volume-weighted-average-price.pine`), more bars than the 300-bar acceptance harness provides (`pring-039-s-special-k` requires 725+, passes with longer history) — plus `ultimate-oscillator.pine`, which TradingView itself rejects (comma-separated assignments).

---

## Quick start

```js
import { compile, ScriptRunner, BarSeries } from './pine-engine/index.js'; // adjust path

const script = compile(`
//@version=5
indicator("RSI", overlay=false)
len = input.int(14, "Length")
plot(ta.rsi(close, len), "RSI", color=#7E57C2, linewidth=2)
hline(70)
hline(30)
`);

const bars = new BarSeries(historyBars);          // [{time,open,high,low,close,volume}] seconds
const runner = new ScriptRunner(script, {
  bars,
  inputs: { Length: 21 },                         // optional, by input title
  config: { tickerid: 'BINANCE:BTCUSDT', resolution: '60', mintick: 0.01 },
  onChange(r, ev) { /* ev: {mode, index, from, realtime} */ },
});

runner.plotValues('RSI').toArray();              // number[] with NaN for na

// live feed:
runner.onBar(bar);                                // new bar  -> commit previous, compute this
runner.onTick(bar);                               // update   -> rollback + recompute ONE bar
runner.applyBar(bar);                             // auto: append or update by bar.time
runner.truncate(n);                               // bar replay: cut history after index n
runner.setInputs({ Length: 9 });                  // full recalc with new inputs
runner.setHistory(newBars);                       // replace dataset (symbol/interval switch)
```

## API

### `compile(source) → CompiledScript`
Parses and compiles a Pine v5/v6-syntax script. Throws `CompileError` with a line number for unsupported syntax or unknown identifiers. The result is reusable: one `compile()` per script, many `ScriptRunner`s (one per chart/symbol).

### `new ScriptRunner(compiled, opts)`
| option | meaning |
| --- | --- |
| `bars` | `BarSeries` or a plain array of bars |
| `inputs` | input values keyed by **title** (or by spec key from `inputSpecs()`) |
| `config` | `{tickerid, symbol, description, currency, mintick, timezone, resolution, type, fundamentals, economics, openInterest, symbolBars, chart, visibleRange, backgroundColor, foregroundColor, targetPrice*, checkpointEvery, checkpointMax, checkpointKeep}` — feeds `syminfo.*` / `timeframe.*` / `request.earnings.*` / `request.economic` / `open_interest` / `chart.*` / `request.security`'s cross-symbol and intrabar paths / the truncate checkpoints (`chart` is the round-8 `{leftVisibleBarTime, rightVisibleBarTime}` feed of `chart.left/right_visible_bar_time`, epoch milliseconds; `visibleRange` is the older form of the same feed; `checkpointKeep` is accepted for older hosts and has no effect) |
| `realtime` | sets `barstate.isrealtime` (default `false`) |
| `onChange` | callback `(runner, {mode, index, from, realtime, confirmed})` — modes: `history`, `bar`, `tick`, `inputs`, `truncate`, `recalc`, `error` |

`config.fundamentals` is the injection point for `request.earnings.<field>` (and any other `request.<group>.<field>`): `fundamentals: { earnings: { morning: 1.25 } }` makes `request.earnings.morning` return `1.25`; fields you do not supply are `na`. Without a feed nothing is invented — the value is `na`, never a silent `0`. Since round 9 the *call* forms read the same feed: `request.earnings(tickerid, field, gaps, lookahead)`, `request.dividends(…)`, `request.splits(…)`, `request.financial(symbol, financial_id, period)` (`period` is `"FQ" | "FY" | "TTM"`, anything else is `na`), and a `field` may be a string or the field token the `request.<group>.<field>` (or bare `earnings.<field>`-style) constant compiles to — a value that is its number wherever a number is expected and carries its group/key to the call. `config.economics = { US: { gdp: 21.4 } }` feeds `request.economic("US", "gdp")` the same way.

`config.openInterest` (round 9) is an array of numbers indexed by chart bar: it feeds the `open_interest` builtin series (`open_interest[1]` works; a missing, non-numeric or past-the-end element is `na`). Without it the series is `na`.

`config.symbolBars(symbol, timeframe)` (round 9 extends it) returns that symbol's bars at that timeframe as `{time, open, high, low, close, volume}` with `time` in seconds. It is consulted whenever a `request.security` timeframe is **lower** than the chart's (chart symbol or not) and for every cross-symbol request; `request.security_lower_tf` uses the same feed. An intrabar is visible on chart bar `i` once `intrabar.time + requestedPeriodSec <= bars.time[i] + chartPeriodSec`; the expression runs once per newly revealed intrabar, so `close[1]` inside it is the previous *intrabar*'s close. `na`/empty without a feed, never a guess; a malformed feed aborts the study with a message naming the provider call.

`config.chart` is the same idea for the visible range: `chart: { leftVisibleBarTime: 1700006400000, rightVisibleBarTime: 1700020800000 }` makes `chart.left_visible_bar_time` / `chart.right_visible_bar_time` return those numbers, passed through unchanged (epoch milliseconds — the host's unit; the engine converts nothing). Without a feed, or when a side is not a number, that side is `na`. The values are read on every bar execution: change `runner.runtime().config.chart` and the next tick or bar computes against the new range (history keeps the values it was computed with), while `setConfig({ chart })` merges and recalculates everything.

Methods: `onBar`, `onTick`, `applyBar`, `truncate`, `setHistory`, `setInputs`, `setConfig`, `recalcAll`, `outputs()`, `outputsSnapshot()`, `plotValues(titleOrIndex)`, `inputSpecs()`, `logs()`, `error()`, `runtime()`.

### Output model (what your renderer consumes)
Every entry has `kind` and `id` (site id), and **per-bar arrays** aligned with bar indices (`NaN` = not drawn):

- `plot` — `values`, `colors` (per-bar 0xAARRGGBB ints; `NaN` = default), `title`, `style` (`plot.style_*`), `linewidth`, `offset`, `display`, `histbase`, `show_last`
- `shape` / `char` — `plotshape`/`plotchar`: `values` (present/absent + y for `location.absolute`), `colors`, `texts`, `style` (shape id), `location`, `size`
- `candle` — `plotcandle` (`form:'candle'`) / `plotbar` (`form:'bar'`): per-bar `open/high/low/close` (na in any suppresses the bar), `colors`, `wickcolors`/`bordercolors` (plotcandle only), `borderWidth`, `title`, `display`, `show_last`
- `arrow` — `plotarrow`: signed `values` (height; positive up / negative down / na none), `colors`, `offset`
- `hline` — static `value`, `linestyle`, `color`, `display`
- `fill` — references two plot/hline ids; `colors` per bar, plus `topColors`/`bottomColors` per bar for the gradient form (`fill(p1, p2, top_color=…, bottom_color=…)`; without an explicit `color`, `colors` mirrors `top_color` — the host draws a single band, gradient-capable hosts read the pair)
- `drawing` — one slot per kind (`label`, `line`, `box`, `table`, `linefill`): `drawings` is the ordered live list of plain objects (`id`, coordinates, text, colors, styles; `cells` for tables, line-id pairs for linefills). Mutations are per-bar journaled: a tick rolls back creates/sets/deletes exactly; FIFO caps follow `max_*_count` (default 50, tables 5); `label.all`/`line.all` iterate the live handles. Data only — a host bridge turns these into visuals.
- `bgcolor`, `barcolor` — `colors` per bar
- `alert` — `alertcondition` hits (`values` 1/NaN), `title`, `message`

Color helpers: `colorToCssString(int) → 'rgb(...)'/'rgba(...)'`.

Live buffers expose `get(i)`, `toArray()`; on a `tick` event only index `from..last` changed — redraw just that range.

### Inputs
`input.int/float/bool/string/color/source/timeframe` are supported (plus `options`, `minval`, `maxval`, `step` in specs), and since round 8 `input.enum(defval, title, …)` — a string input whose spec has `kind: 'enum'`; the generic `input(Direction.long, "Side")` resolves to it, and an enum member is accepted as the default of `input.string` too. `runner.inputSpecs()` returns descriptors for building a settings dialog; `setInputs()` recalculates. `input.source` resolves built-in sources (`close`, `hl2`, `hlc3`, …).

### Data side
`BarSeries` — ascending Unix-**seconds** times, `appendBar` / `updateBar` / `applyBar` / `truncate` / `load`. A `klinecharts`-style feed maps directly: call `onBar` when the feed appends, `onTick` when it updates the last candle.

---

## Execution model (why ticks are O(1))

TradingView's model, reimplemented:

- The script body executes **once per bar**, top to bottom.
- When a **new bar** arrives, the previous bar's values are **committed** (globals, plot points, `ta.*` internal states).
- When a **tick** updates the forming bar, everything from that bar's execution is **rolled back** — globals revert to committed values (`var` reverts; plain variables re-initialize; `varip` deliberately keeps its intrabar value), `ta.*` states restore from per-site checkpoints, the forming bar's outputs are dropped — then the single bar re-executes.
- Collection mutations (arrays) are snapshotted on first mutation per bar and restored on rollback — so realtime output always equals a clean replay.

Per-site state: every `ta.*` call in the source has its own checkpointed state keyed to its syntactic position, including calls in loops (deterministic re-entry semantics).

## Pine support

**Language:** v5 and v6 syntax — `var`/`varip`, typed declarations with qualifiers (`simple`/`series`/`const`/`input`), `if`/`else` (as statement and expression), `for`/`for … in`/`while`, `switch`, user functions with typed parameters (incl. recursion), tuples + destructuring (`[a,b,c] = ta.macd(...)`), method-call syntax (`arr.push(x)`), `?:`, history `[]` (on built-ins, globals, **locals, params, and any call result**), `na` as literal *and* `na(x)` test, trailing-dot float literals (`0.`), generic constructors (`array.new<float>()`, `map.new<string,float>()`), color literals, multi-line expressions, **`enum` declarations** and **typed function results** (`f(int n) => Direction` + indented block) — both round 8, see below.

**`ta.*` (72 functions):** sma, ema, wma, rma, vwma, hma, swma, alma, linreg, rsi, stoch, macd, atr, tr, stdev/variance/dev, cci, mfi, correlation, sar, supertrend, dmi, crossover/crossunder/cross, change/mom/roc (1-arg `ta.change(source)` included), highest/lowest/highestbars/lowestbars (incl. the 1-arg `high`/`low` overload), barssince, valuewhen, cum, vwap, rising/falling, pivothigh/pivotlow (incl. the 2-arg `pivothigh(leftbars, rightbars)` overload with source defaulting to `high`/`low`), percentrank, median, range, fixnan, **bb, bbw, kc, kcw, dc, obv, pvt, wpr, ao, cmo, tsi, uo, cog, mode, percentile_linear_interpolation, percentile_nearest_rank, min, max, sum, aroon, pivot_point_levels** (traditional/classic/fibonacci/camarilla/woodie/demark, D/W/M anchors), **rci** (TradingView's definition: ascending price ranks with average ties, correlation vs bar index, ×100 — +100 strictly rising, −100 strictly falling, `na` on all-equal). Variable-style (no parens): `ta.obv`, `ta.pvt`, **`ta.accdist`, `ta.nvi`, `ta.pvi`, `ta.wad`, `ta.pvol`** (classic formulas, start 1000/0), and **bare `ta.tr`** (= `ta.tr(true)`). Optional-argument overloads are accepted wherever the formula defaults one (`ta.bb(src, len)`, `ta.kc(len)`, `ta.linreg(src, len)`, `ta.supertrend()`, …). Seeding matches TradingView (EMA/RMA SMA-seeded; RSI/ATR/DMI Wilder; stdev population; `ta.macd` signal = EMA while the built-in MACD's "Simple" default = SMA — `examples/macd.pine` exposes both).

**Other namespaces:** `math.*`, `str.*` (**incl. `str.replace` first-occurrence-only and `str.replace_all`, literal needles**), `array.*` (incl. generic `array.new<T>`, `array.avg`, rollback-safe mutation), **`map.*`** (put/get/remove/contains/keys/values/size/clear/copy, rollback-safe), `color.*`, `input.*` (typed **plus v4-style generic `input(defval, …)` with type inference**; positional `options` arrays; `display`/`active`/`confirm`/`tooltip` accepted; **`input.text_area`** records `multiline: true` in the spec; `input.symbol` accepts `confirm`/`display`), **`ticker.*`** (`new/modify/standard/heikinashi/renko/inherit/tostring` — pure string transforms; the engine's qualifier format is documented: `H_A:`/`R_A:` prefixes that `ticker.standard()` strips, session/adjustment args accepted but not encoded), `na/nz/fixnan`, `alertcondition` **and `alert(message, freq)`** (freq semantics with rollback-safe dedupe; events in `runner.runtime().alertEvents` and per-bar `alertcall` output slots), `runtime.error(msg)` (stops the study like TradingView), **`runtime.log(message)` / `runtime.warning(message)`** (non-fatal, output-neutral records collected by `runner.logs()`, round 8),`plot/plotshape/plotchar/plotcandle/plotbar/plotarrow/hline/fill/bgcolor/barcolor` (with the full known-arg surface: `explicit_plot_zorder`, `force_overlay`, `trackprice`, `fill`'s `editable/show_last/fillgaps/visible/top_color/bottom_color`, …), **`label.*` / `line.*` / `box.*` / `table.*` / `linefill.*`** (drawing functions + method-call forms + style/size/position/xloc/yloc/extend constants; `label.all`/`line.all`; `line.get_price` interpolation; FIFO caps; na handles tolerated), `max_bars_back()` (no-op — full history is kept), `barstate.*` (**incl. `islastconfirmedhistory`**), `syminfo.*` (**incl. `target_price_high/low/average/date`** via `config.targetPrice*`, na when unset), `timeframe.*` **incl. `timeframe.in_seconds()` and `timeframe.change(res)`** (true on the first bar of a new `res` period; the chart's first bar counts as a period start), **`chart.left/right_visible_bar_time`** (via `config.chart`, round 8 — the older `config.visibleRange` still feeds them; na without a feed), **`chart.bg_color`, `chart.fg_color`** (via `backgroundColor`/`foregroundColor`, na when unset), `request.earnings.*` (via `config.fundamentals`, `na` without a feed — and since round 9 the `request.earnings(tickerid, field, gaps, lookahead)` / `request.dividends` / `request.splits` / `request.financial` call forms work off it, as does `request.economic(country, field)` off `config.economics`), **`open_interest`** (a per-bar series from `config.openInterest`, `na` without a feed — behaves like `close`, `open_interest[1]` included), `time()/time_close()` (**incl. the `time_close("1M")` resolution form and `time_close[1]` history**), `year()/hour()…` (fixed-offset and IANA timezones) **and the calendar builtins as per-bar variables** (`year`, `month`, `dayofmonth`, `dayofweek`, `hour`, `minute`, `second` — `year % 10` reads the bar's year; round 9).

**Declarations:** `indicator()`/`study()` accept the full v5/v6 argument surface — semantic args are used, the rest (`timeframe`, `timeframe_gaps`, `max_*_count`, `explicit_plot_zorder`, `dynamic_requests`, `behind_chart`, `fitmethods`, `scale`, `hide_overlay`, `linked_to`, …) is known-but-ignored, so real scripts compile while misspellings still error.

**`request.security`** — three paths, one call. Same symbol at the chart timeframe or above: the expression runs in a sub-runtime over locally aggregated HTF bars with the same rollback semantics — non-repainting by default (last closed HTF bar), `lookahead_on` and `gaps_on` supported, the `close[1]` idiom works, `input.*` values, simple globals, **the parameters/locals of an enclosing function, and user-function calls** (security-compiled variants running on the sub-runtime, per-site state keyed there) usable inside the expression; var-global reads and global assignments inside it are rejected with clear errors. Cross symbol (round 4): bars come from `config.symbolBars(symbol, timeframe)`, revealed once they close at or before the chart bar's close, `na` without a feed. **Lower timeframe (round 9): the same reveal rule over the intrabar feed, the expression evaluated once per newly revealed intrabar** — `close[1]` is the previous intrabar's close, `ta.*`/`var`/arrays advance once per intrabar; `gaps_off` gives the last visible intrabar's value (the documented repaint on the live bar), `gaps_on` is `na` on a chart bar that revealed no intrabar, and `lookahead` has no effect (bit-identical). **`request.security_lower_tf(symbol, timeframe, expression)`** (round 9) returns a fresh array of the expression's values on the intrabars revealed on the current chart bar, oldest first — empty without a feed, and the timeframe must be lower than the chart's or the study aborts.

**Not yet supported** (clear compile errors unless noted): `import` of a library this build has no clean-room source for (the one open probe of the acceptance harness: `import TradingView/ta/6`); typed loop variables (`for float v in a` is not parsed, for any type); `varip` rollback (by design — it captures intrabar behavior a replay cannot reproduce). Data the host does not inject is `na` or an empty array, never a thrown guess and never a silent `0` — an intrabar or cross-symbol feed (`config.symbolBars`), `open_interest` (`config.openInterest`), fundamentals and economics (`config.fundamentals` / `config.economics`) all follow that rule. Known looseness rather than errors: `plot()` of a string value is accepted and plots `na` (as far as I know Pine rejects such a call — not verified against its reference), and a block-form `switch` written inside a call's parentheses is a parse error (assign it to a variable first; an `if` block in the same position parses). What earlier versions listed here — `import` of supplied libraries, user-defined types + `method`, `polyline.*`, cross-symbol `request.security`, `matrix.*` — landed in round 4, `strategy.*` in round 6, and the lower-timeframe `request.security` / `request.security_lower_tf` / `open_interest` / the fundamentals call forms / `request.economic` in round 9.

**Deliberate deviations:** `and`/`or` evaluate both operands (Pine does too); `+` between number and string silently concatenates instead of erroring; int-division truncation is inferred statically (covers `len/2` patterns); comparisons with `na` are `false`; `while` loops are capped at 1M iterations; `ta.mode` counts exact values where TradingView bins them; `alert(freq_all)` keeps one record per bar per call site (the last message); qualifiers (`simple`/`series`/…) are validated then discarded — there is no const-folding contract; `ta.accdist/nvi/pvi/wad/pvol` are classic textbook formulas (TradingView has no bare-variable built-ins under these names — they exist because real-world scripts reference them bare); the internal `na` sentinel is coerced to `NaN` at every read boundary (`x[1]` on bar 0, `array.get` out of range, `map.get` missing key) so it can never reach arithmetic.

---

## Round 2 (v2.1) — fixes and verificationDriven by an external verification pass against a 162-script corpus (46 ran at v2). All 11 stop-line items of the round-2 work order are done; every fix has reproducer-based tests in `test/round2.test.js` and every new state survives tick storms bit-identically:

- **NA-sentinel leak** — `x[1]` before bar 0 (and conditional globals' history, `array.get` out-of-range, `map.get` missing) threw a JS `TypeError` in arithmetic. Coerced to `NaN` at every read boundary.
- **Arity guards vs defaulted bodies** — `ta.change(source)`, `ta.mom(source)`, and every `ta.*` whose step already defaults an argument (`bb/kc/kcw/linreg/alma/ao/tsi/uo/valuewhen/supertrend/sar/pivot_point_levels`) no longer reject the shorter call.
- **`ta.pivothigh(left, right)` / `ta.pivotlow(left, right)`** — 2-arg overload, source defaulting to `high`/`low`.
- **`fill()`/`hline()` surface** — `editable`, `show_last`, `fillgaps`, `display`, `visible`, `title`; the gradient form emits per-bar `topColors`/`bottomColors`.
- **Variable-style builtins** — `ta.accdist/nvi/pvi/wad/pvol` and bare `ta.tr` (handle-na semantics: bar 0 uses `high - low`).
- **`ta.rci`** — TradingView's documented definition, reference-tested.
- **`ticker.*`** + `input.symbol(confirm=/display=)`.
- **`input.text_area`** — string input recording `multiline: true`.
- **`timeframe.change(res)`**; **`request.earnings.*`** via `config.fundamentals` (function form rejected with a message naming the missing feed).
- **Parameters/locals visible inside `request.security` expressions** (captured, not re-derived) — the `ratio(t1, t2, source)` pattern compiles; cross-symbol still throws with the Tier-3 message.
- **Performance** — full-recalc/tick/append recovered past v1 levels: history ValBufs are only kept for globals that actually need them (history-referenced, `var`, or nested-block-assigned), `histRecord` is a single fused write+read, `NumBuf.setPad` no longer double-calls, and the runtime's tick rollback shares the site checkpoint (`softRollback`) instead of deep-copying it — safe because the runtime always re-enters sites through `enter()` before any `step()`. 20k bars: **175 ms full recalc / 13 µs tick / 17 µs per appended bar** (GC-controlled medians; gates ≤300 ms / ≤22 µs / ≤24 µs).

---

## Round 3 (v3) — drawings, checkpoints, and the corpus scoreboard

Driven by the v3 verification pass against a 162-script real-world corpus (81/162 at v2.1). The corpus went **81 → 134 / 162**; every remaining failure is Tier-3 (`import` 14, UDT/`type` 7, cross-symbol 5), one by-design rejection (fundamentals feed) and one invalid script. All items have reproducer-based tests in `test/round3.test.js` and survive tick storms bit-identically (134/134, drawings included — drawing ids are rolled back deterministically so replays are byte-equal):

- **`barstate.islastconfirmedhistory`** — true only on the final historical bar, moves by itself as bars append, false in realtime.
- **`str.replace_all`** (every occurrence, literal needle) — and `str.replace` fixed to Pine's first-occurrence-only semantics.
- **`plotcandle` / `plotbar` / `plotarrow`** — new `candle`/`arrow` output kinds; na in any of O/H/L/C suppresses the bar; per-bar colour arrays.
- **`chart.left/right_visible_bar_time`, `chart.bg_color`, `chart.fg_color`** — `config.visibleRange` (unix seconds) / `backgroundColor` / `foregroundColor`, na when unset (never a guess).
- **User functions inside `request.security`** — security-compiled variants run on the sub-runtime (own site ids, exact rollback); var-global reads and global assignments rejected with clear messages.
- **Uniform drawing rejection** — unimplemented drawing members all yield one message instead of generic errors.
- **`truncate()` checkpoints** — periodic zero-copy snapshots (append-only buffers keep references; mutable small state is copied), tiered retention (every K=128 bars, coarse grid every 8K). Step-back of 3 bars on 5 000 bars / 10 plots: **0.11 ms** (was ~55 ms); full recalc unchanged (~160 ms @ 20k, the checkpoints cost nothing measurable). Correctness is invariant C: `truncate(n) == from-scratch` at random points, then re-advance == one-shot, maxdiff 0.
- **Drawings as `kind:'drawing'` outputs** — `label/line/box/table/linefill`: function + method forms, style/size constants, `label.all`/`line.all`, `line.get_price`, tables with cells (including `t.cell(...)` with named args), FIFO caps from `max_*_count`, na-handle tolerance, per-bar mutation journals rolled back on ticks, checkpoint integration (drawings survive truncate + re-advance byte-identically).
- Corpus-driven gaps found on the way: `time_close("1M")` resolution form + `time_close[n]` history, `array.avg`, `plot(trackprice=)`, `max_bars_back()`, `syminfo.target_price_*` (config-injected, na when unset), `line.set_xy1/2` aliases, named-argument method calls.

## Round 4 (v4) — libraries, user types, cross-symbol security

Driven by the v4 verification pass (134/162 at v3). The corpus went **134 → 157 / 162**; every remaining failure needs a data feed the harness does not provide (open interest, a lower-timeframe feed), more history than the harness's 300 bars (`pring-039-s-special-k` requires 725+), the fundamentals feed, or is invalid Pine (`ultimate-oscillator.pine`, comma-separated assignments — TradingView rejects it too). All items have reproducer-based tests in `test/round4.test.js` and survive tick storms bit-identically (154/154):

- **`import` resolution (D3.3)** — a library compiles once as a module namespace: `export` functions become members, `type` blocks export as qualified types (`zigzag.Pivot`), module-level code runs on the importing timeline, module scopes never see importer globals. Unaliased `import TradingView/ta/12` binds `ta` — library exports win, `ta.sma` still falls through to the builtin. Sources come from the built-in registry (`src/libraries.js`, clean-room implementations — TradingView's library code is their IP and is not vendored) plus `compile(src, { libraries: { path } })` overlays; unknown paths fail with a message naming the path.
- **User-defined types + `method` (D2.6)** — `type` blocks with defaults, `Name.new(...)` constructors (positional/named args), field reads/writes with strict static validation when the declared type is known, method dispatch by runtime type tag (`__t`), qualified module types (`zigzag.ZigZag.update()`), methods on `array<float>`/`array<UDT>` and on drawing handles (`method addCell(table t, …)`), `chart.point` (`new`/`from_index`/`from_time`/`copy`, point-aware `line.new`/`set_first_point`). Field mutations journal pre-bar values (like array contents) so tick rollback restores content, not identity — references survive.
- **Cross-symbol `request.security` (D3.2)** — the host injects `config.symbolBars(symbol, timeframe)` returning the symbol's bars; they become visible only once closed at/before the main bar's close (non-repainting), with the same rollback contract. Without a feed the request is na (missing data is na, never invented). `""` means the chart symbol; security expressions may now return tuples/arrays (ValBuf-backed), and globals — `var` included — are readable from security expressions like Pine does (writes stay rejected).
- **`polyline.new` (T4)** — the last drawing kind: points array + curved/closed flags, FIFO cap from `max_polylines_count`, same journal/rollback/checkpoint discipline. The uniform drawing message now names the exact member (`drawing member 'label.set_font_family' is not supported…`).
- **`matrix.*` (D2.4)** — matrices are arrays of row arrays: `new/get/set/rows/columns/row/col/add_row/add_col/remove_row/remove_col/avg/sum/max/min/stdev/fill`, element matrices (`matrix<pivotGraphic>`), v6 bool-anchored `ta.pivot_point_levels` with `developing`. Mutations mark the outer matrix and touched rows, so rollback restores both.
- **Checkpoint ladder (D4.1)** — fine checkpoints every 32 bars retained across the whole history (cap 2048, config `checkpointEvery/Keep/Max`), sticky coarse tier every 256: **every** truncate cut on 5 000 bars × 10 plots is ≤ 0.6 ms (the round-4 goal was < 2 ms per cut, previously 5.2 ms worst). Checkpoints deep-copy object-holding globals (reference-sharing preserved) so `var array<Gap>` scripts truncate correctly.
- Language fixes surfaced by the newly-running scripts: `and`/`or` short-circuit, `break`/`continue` inside loop bodies (loopDepth ordering), for-in over na iterates zero times, tuple-destructure statements return the whole tuple, `5m` minutes vs `5M` months, `time("", session, tz)` session form and `bars_back`, `str.startswith/endswith`, `array.join`, `request.currency_rate` (na without an FX feed), `line.get_x1/x2/y1/y2` + endpoint setters, `table.merge_cells`, drawing-cast `line(na)`/`label(na)`, namespace roots shared with user variables (`display` table + `display.none` const), `export method` declarations.

## Round 6 (v0.5.0) — `strategy.*` runtime and the complete `matrix.*` set

`strategy()` is now a first-class script type: the compiler no longer rejects it and `strategy.*` is never rejected. `src/strategy.js` holds the broker emulator (order book, fills, position and trade accounting, equity, statistics, risk rules); `src/runtime.js` interleaves it with the Pine calculation bar by bar.

**Broker emulator.** Orders fill on the *next* bar's open unless `process_orders_on_close=true` (then on the recording bar's close). Intrabar path: open -> high -> low -> close when the open is nearer the high, otherwise open -> low -> high -> close. A bar that opens through a limit/stop fills at the open; otherwise a buy limit fills at the limit, a buy stop at the stop. `strategy.entry` reverses the position (the order carries the open position's size), `strategy.order` nets it. `pyramiding` 0 and 1 both mean one entry per direction; excess entries are ignored. `strategy.exit` brackets (profit/loss in ticks, `trail_price`/`trail_points` + `trail_offset`, `qty_percent`) are OCO: the part that fills cancels its sibling. Commission on every fill (percent, cash per contract, cash per order); `slippage` in ticks, adverse on market and stop orders, never on limits. `strategy.equity = initial_capital + netprofit + openprofit`.

**Output.** One output of `kind: 'strategy'` with `orders`, `trades`, `openTrades`, `equity` and `drawdown` (index-aligned series) and `summary`. Fills emit `alert` events carrying the order's `alert_message` (placeholders such as `{{strategy.order.action}}` are expanded); `disable_alert=true` suppresses them.

**Rollback discipline (Invariant S).** Strategy state is journaled per bar: a tick on the forming bar restores the committed working set, `truncate(n)` plus re-advance equals a from-scratch calculation, and checkpoints carry the order/trade logs. Tested with tick storms on every bar for all 14 fixtures and with cuts across checkpoints on a 600-bar history.

**`matrix.*`** is complete (note `matrix.columns`, not `matrix.cols`): creation, row/column editing, `concat`/`copy`/`fill`/`reshape`/`reverse`/`swap_*`, `mult`/`pow`/`transpose`/`submatrix`/`kron`, `row`/`col`/`diag`, `sort`/`diff`, all statistics, the `is_*` predicates, `det`/`inv`/`trace`/`rank`/`eigenvalues`. Mutations are journaled like every other series, so matrices survive tick storms and truncation bit-identically. Algebra on a non-numeric matrix is a compile error when the element type is statically known.

**Modelling assumptions** (TradingView's emulator is not public; these are the choices made here):
- `calc_on_every_tick` is preview-only: intrabar fills are exposed as `strategy.intrabar` on the output and never persisted, otherwise a streaming run could not equal the one-shot calculation.
- `calc_on_order_fills`: the first body execution after a fill is the recalculation at the fill; its orders and exits are live from the bar's open. The Pine state is then rolled back and the regular close calculation runs.
- Quantity for `strategy.cash`, `strategy.percent_of_equity` and `strategy.percent_of_equity_leverage` is computed when the order is generated (that bar's close and equity) and floored to `config.qtyStep` (default 1; 0 units means the order is ignored).
- `openprofit` subtracts the entry commission. Sharpe and Sortino use per-bar equity returns without annualisation; the risk-free rate is converted per bar from the resolution with a 365-day year. Drawdown and run-up are measured close to close. `profit_factor` is `na` when there is no losing trade.
- `max_intraday_loss` compares equity with the equity at the start of the trading day (the previous close's equity; the initial capital on the first bar). A breach cancels pending orders, closes the position at the next open and refuses entries until the next trading day. `max_intraday_filled_orders` counts every fill.
- `margin_long`/`margin_short` are stored and reported only; `use_bar_magnifier` and `fill_orders_on_standard_ohlc` are accepted and not modelled.
- `strategy.exit` placed before its entry exists picks the entry up when it fills; a `strategy.close` whose trade is already gone is cancelled.
- Quirks mode (scripts without `//@version=5` or 6): per-row `matrix.reverse` and one-argument `matrix.diff`, as in Pine v4. The v5/v6 rule was checked against the Pine v6 reference: `matrix.diff(id1, id2)` subtracts a matrix or a scalar and has no one-argument form there (searchable v6 reference at pinescriptstrategy.com; tradingview.com's release notes never mention `matrix.diff`).

**Harness premises that differ from TradingView:** `matrix.row`/`matrix.col` return one-dimensional arrays that double as 1 x n / n x 1 matrices; the in-place matrix mutators return the matrix (TradingView returns `void`).

**Non-numeric algebra is a compile error.** A binding carries its matrix element type when the initializer pins it down (`m = matrix.new<string>(…)`, a `matrix<T>` annotation, or a shape-preserving call such as `matrix.copy` on either), so `matrix.sum(s)` on a `matrix<string>` — namespace or method form — is rejected by the compiler with `matrix.sum() requires a numeric matrix (matrix<int> or matrix<float>); this is matrix<string>`. Unparameterised `matrix.new(…)` stays runtime-checked, and the runtime check remains as a backstop.

**Tests:** `test/strategy.test.js` (14 fixtures under `test/fixtures/strategy/` with hand-computed fills, plus broker mechanics, risk rules, accessors, statistics recomputed independently, declaration surface, security) and `test/matrix.test.js` (every function, three element types, rollback).

## Round 7 (v0.6.0) — `truncate(n)` forward, exact restore, `initial_capital`

**`truncate(n)` with `n >= bars.length` re-advances (work order §4.2, option B).** The bars cut away by an earlier `truncate` stay in the series (`BarSeries.retained`) and a forward step makes the series bars `0..n` again, computed exactly as a from-scratch run over them: from the nearest clean checkpoint at or before `n-1` when the ladder holds one at or after the live bar (O(K) whatever the distance), otherwise replayed bar by bar. It was chosen over the throwing option because a bar-replay stepper legitimately moves in both directions, and because the round-7 performance harness itself steps forward (`4997 → 2500 → 100 → 0 → 4980 → 3000`).

The contract, in full:

- `truncate(n)`, `n < bars.length` — cut, as before.
- `truncate(n)`, `n >= bars.length` — re-advance; the result is bit-identical to a from-scratch run over bars `0..n`, with and without checkpoints.
- It **throws** (`truncate(n): cannot re-advance — …`) and changes nothing when the result could not be exact: no cut was ever made; the forming bar currently differs from the bar the tail was kept for (a tick storm in progress — the storm ending on the original bar makes the tail usable again); a bar that differs became final (a changed forming bar followed by the next bar, or a re-sent bar with other values) — then the tail ends at that bar, and `truncate(that bar)` is exact over the revised data. The message names `onBar()/applyBar()` and `setHistory()` for moving over new data. A non-integer or `n < -1` is a `RangeError`.
- `truncate(-1)` empties the series in place (checkpoints further on survive); a forward step from there replays from bar 0.
- Bars fed by hand after a changed tick (`onBar`) equal what a feed streaming the revised data produces.

It never returns a stale or shortened series silently; `v0.5.0` returned the unchanged outputs for such a call (the round-7 strategy harness reported it as a silent wrong result).

**Restore is exact.** A forward step restores checkpoints that a backward cut never reached, and the corpus-wide oracle (`scripts/verify-v6.mjs`: a backward/forward walk with tick storms at every stop, 151 scripts) exposed what a restore still got wrong — all fixed: the output list (slots registered late leave it and are re-listed in creation order), drawing handles (immutable `{__kind, id}` indirections, so a copied `var line` keeps pointing at the live drawing), object graphs (one memo per snapshot and per restore: an object reachable from several globals, `var` stores or `request.security` values stays one object), the rollback baselines of a `request.security` sub-runtime parked inside a higher-timeframe bar, and `table.cell` reading the live record.

**Scripts that read `barstate.islast` / `isconfirmed` / `islastconfirmedhistory`.** Such a script writes different values at a bar that ran as the last bar than a from-scratch run does. Checkpoints taken there are marked and never used; the nearest clean one is restored instead, or the replay starts from bar 0. On restore the buffer prefixes are copied, and a position reached without a restore gets private copies before its bar runs as the last one, so no replay ever writes into an array an older checkpoint references. One consequence for hosts: after a streaming session (every bar arrived live) the first `truncate` is one full replay — 17 ms on 5 000 bars — and the steps after it restore normally.

**`strategy()` default `initial_capital` is 1,000,000** (was 100,000). TradingView: "By default, if no specific value is provided in the settings or code, the field is set to 1,000,000." (Help Center, *Initial capital*, https://www.tradingview.com/support/solutions/43000777193-initial-capital). `strategy.initial_capital` reports 1000000 for a bare `strategy("t")` and the script's value otherwise.

**Spec correction (§5): trade accessors are function calls.** Pine reads a trade's field with `strategy.closedtrades.entry_price(0)`, `strategy.closedtrades.profit(0)`, `strategy.opentrades.entry_price(0)` and so on; `strategy.opentrades` and `strategy.closedtrades` bare are the counts. The engine implements the call form and the counts; no change was needed. The wording in the completion spec §1.4 (`closedtrades.<n>.<field>`) is wrong and should read `closedtrades.<field>(<n>)`.

## Round 8 (v0.7.0) — `enum`, `runtime.log` / `runtime.warning`, the `chart.*` feed

**`enum` (Pine v6 syntax).** A top-level declaration, one `member = "title"` line per member:

```pine
//@version=6
indicator("Side")
enum Direction
    long = "Long"
    short = "Short"

Direction side = bar_index % 2 == 0 ? Direction.long : Direction.short
var array<Direction> history = array.new<Direction>()
history.push(side)
plot(side == Direction.long ? 1 : -1, title = "Side")
```

Every rule of the work order is a **compile-time** check — a `CompileError` naming the enum and the member: a member without a value; a duplicate member name; a duplicate value; a value that is not a compile-time constant string (a number, a bool, `na`, a non-constant expression); an unknown member (`Direction.up`); a plain string assigned to an enum-typed target; a declaration inside a function, an `if`, a `for` or a `while`. An enum name cannot be a built-in or namespace name, a `type` name, or a second enum. At runtime a member **is** its string: equality, concatenation, `str.tostring(member)`, storage in variables, UDT fields, arrays and maps, and rollback under ticks all behave as for any other string. A member is `const`: it is accepted as an `input.*` default and as a `switch` case value.

The enum name is a type annotation wherever a type is accepted today: `Direction d = …`, `var Direction v = na`, UDT fields (`type P` / `Direction side`), `array<Direction>` (`array.new<Direction>(n, member)`, `array.from<Direction>(…)`, `push`/`unshift`/`insert`/`set`), `map<string, Direction>` and `map<Direction, float>` (`put`), function parameters (`f(Direction x)`) and function results. A result type is written `f(int n) => Direction` followed by an indented block whose last expression must be a member of that enum. Enum-typed targets accept `na` and members of the same enum; a member of a *different* enum is rejected with a message naming both.

The checks are static and see what the compiler can know: literals, annotated variables, a variable whose initializer is visible (`s = "Long"`), concatenations, `str.*` results, conditional expressions, the result of a function with a declared result type, the constructor call of a typed UDT. A value whose type the compiler cannot know — the result of `input.string()`, say — passes, as it does through every other annotation in this engine.

Enums of an imported library are reached under the alias — `L.Dir.up`, `L.Dir d = L.Dir.down`, `L.which(L.Dir.up)`, a UDT field of type `L.Dir` — and follow the same rules. A library's `enum` is exported with or without `export`, as its `type`s are; a library enum and a local enum stay separate types even when they share a name.

Where this differs from TradingView's reference, so it is not a surprise: a member without a value is a `CompileError` here, where TradingView defaults the title to the member name (the work order asks for the error); an enum is not a distinct runtime type, so `Direction.long == Other.x` compiles and compares the two strings (every *assignment* the compiler can see is checked); `input.enum(defval, title)` exists and the generic `input(member, title)` resolves to it (spec `kind: 'enum'`, a string input); `enum` is accepted whatever `@version` says, the version being a syntax hint here; the `=> Type` result syntax is the work order's and could not be checked against TradingView's documentation.

**`runtime.log(message)` / `runtime.warning(message)`.** Exactly one argument (`message =` named form included), coerced to a string exactly as `str.tostring(value)` does in this engine: `runtime.log(1.5)` records `"1.5"`, `runtime.log(na)` `"NaN"`, `runtime.log(true)` `"true"`. No argument, or a second one, is a `CompileError`. Neither call is fatal and neither is an output: `outputs()` / `outputsSnapshot()` hold the same slots with the same values as without the calls, and the study runs on.

`runner.logs()` returns the records, oldest first: `{ level: 'log' | 'warning', message, bar, time }` — `bar` is the index of the bar the call ran on, `time` that bar's time (the number `time` returns there). Records follow the rollback contract of every other output: the records of an execution that is rolled back are discarded, so after K ticks on the forming bar that bar's records are exactly those of its last execution — no duplicates, no growth with K — and after `truncate(n)` the log is what a from-scratch run over bars `0..n` produces (`recalcAll()` rebuilds it). A call inside `request.security` is attributed to the chart bar. At most the **1000 most recent** records are kept per runner (`LOG_LIMIT`, exported). `logs()` always returns fresh copies — the array and every record — so the host may keep or change them freely. Records written before a `runtime.error(msg)` stay readable; `runtime.error` itself is unchanged (it aborts the study and sets `runner.error()`).

**`config.chart`.** `chart: { leftVisibleBarTime, rightVisibleBarTime }` (epoch milliseconds) feeds `chart.left_visible_bar_time` / `chart.right_visible_bar_time`; the numbers are passed through unchanged and are read on every bar execution, so a tick after a range change recomputes the forming bar against the new values. Without a feed both are `na` — nothing is invented — and a side that is not a number is `na` on its own. The older `config.visibleRange = { from, to }` still feeds both; `config.chart` wins when both are set.

**Found on the way.** Method-call form on a map — `m.get(k)`, `m.size()`, `m.keys()`, `m.contains(k)` — reached `array.*` and threw (`array.get() expects an array`); only `m.put()` had an alias. A `Map` receiver is now routed to `map.<name>` whenever that implementation exists. And the step-back timing test `round4.test.js` D4.1 was flaky on a loaded machine: it now times three runners per stop and asserts the median is under 2 ms, keeping the exactness check.

**Verification** (the acceptance harness unmodified): 324 tests green three runs in a row (`test/round8.test.js` names each rule of the work order); `harness/v6.mjs` 20/20 — the round-7 tree failed 12; `harness/check.mjs` 157/162 with the same five non-defects as before and 154/154 bit-identical streaming; `harness/strategy.mjs` 0 failures; `harness/perf.mjs` on the final tree, median of 5 runs: full recalc 180.8 ms (178.7–183.9; gate ≤ 300), 7.01 µs per tick (≤ 22), 9.14 µs per new bar (≤ 24), step-back worst 0.77 ms (0.75–0.81; goal < 2). An interleaved A/B against the round-7 tree on the same machine (15 rounds, order alternated): full recalc 175.6 vs 176.4 ms median (paired median −6.1 ms — the same tree run against itself medians 180.5 vs 181.6, which is the noise floor), 7.29 vs 7.74 µs per tick, 8.88 vs 8.95 µs per bar. The one measurable difference is the harness's first step-back cut, taken cold: 0.78 vs 0.74 ms median (paired +0.05 ms). That is warm-up, not work — repeated in one process the same cut takes 0.08–0.12 ms on both trees.

## Round 9 (v0.8.0) — the data-feed round

**`request.security` at a timeframe lower than the chart.** The request used to throw unconditionally; it now resolves through the intrabar feed, `na` on every bar without one (never a throw, never an invented value). `config.symbolBars(symbol, timeframe)` — the same provider cross-symbol requests have used since round 4 — is now consulted whenever the requested timeframe is lower than the chart's, for the chart symbol as well. An intrabar becomes visible on chart bar `i` once `intrabar.time + requestedPeriodSec <= bars.time[i] + chartPeriodSec` (the cross-symbol reveal rule), in feed order, once; the expression is evaluated on **each newly revealed intrabar** in a sub-runtime with the engine's normal per-bar execution, so `close[1]` inside the expression is the previous intrabar's close and every stateful call (`ta.*`, `var`, arrays) advances once per intrabar, not once per chart bar. `gaps_off` (the default) gives the value of the last visible intrabar — on a closed chart bar that is the chart bar's close, on the live bar it updates as intrabars close, the documented repaint; `gaps_on` is `na` on a chart bar that revealed no intrabar; `lookahead` has no effect (bit-identical output, as TradingView documents for intrabars). The invalid-timeframe throw and everything else about the call are unchanged — higher- and same-timeframe requests produce byte-identical output to v0.7.0 (golden values from the old tree are pinned in `test/round9.test.js`).

**`request.security_lower_tf(symbol, timeframe, expression)`** returns an array of the expression's values on every intrabar revealed on the current chart bar, oldest first. Element types follow the expression (numbers, tuples, arrays); every call returns a **fresh** array, so a reference stored on an earlier bar never changes and nothing aliases the engine's buffers. No feed, a null provider result, or no visible intrabar → an empty array, never `na`, never a throw; a malformed feed aborts the study with the `request.security_lower_tf:`-prefixed provider messages. The timeframe must be lower than the chart's — otherwise the study aborts with `request.security_lower_tf: timeframe '<tf>' must be lower than the chart timeframe '<chart>'`; an unparsable one gives the `invalid timeframe` form.

**Rollback, ticks, truncate.** The intrabar states live in `rt.securitySites` like every security state, so the checkpoint/restore machinery covers them. The subtle part is a re-entry (a tick on the forming chart bar): the reveal cannot change — the feed is fixed at state creation and the forming bar's close time does not move — so the series and the per-intrabar values are left exactly as the first execution left them (a committed prefix plus one live intrabar), and only that live intrabar is re-evaluated, from its pre-bar baselines. Re-running the whole range from a checkpoint would reorder the rolling sums' float operations and drift by an ulp; this way K ticks equal one execution bit-for-bit, streaming with tick storms equals one-shot, and `truncate(n)` — backward and forward — equals a from-scratch run over bars `0..n`.

**`open_interest`** is a builtin float series fed by `config.openInterest` (an array indexed by chart bar), `na` without a feed and `na` for a missing, non-numeric or past-the-end element. It behaves like `close`: `open_interest[1]` reads the previous bar, arithmetic and `na()` work, it flows through `plot`, `plotcandle` and `request.security`, and assignment is rejected the same way assignment to `close` is.

**The fundamentals call forms** read the feed their constants always used: `request.earnings(tickerid, field, gaps, lookahead)`, `request.dividends(…)`, `request.splits(…)`, `request.financial(symbol, financial_id, period)` with `period` `"FQ" | "FY" | "TTM"` (anything else is `na`, not a throw). A `field` may be a string naming it or the field token the `request.<group>.<field>` / bare `earnings.<field>` constant compiles to — an object carrying `{__fundField, key}` whose `Symbol.toPrimitive` is the configured number (`na` when unset), so `nz(token)`, arithmetic, `plot(token)` and the call forms all see what they need. `request.economic(country_code, field, …)` follows the same pattern off `config.economics`. The old "needs a fundamentals feed this build does not have" rejection is gone with its `UNSUPPORTED` entry.

Two small closures the round forced: the **calendar builtins as variables** (`year % 10` — the corpus's VWAP script reaches `year` once its fundamentals calls compile; the function forms `year(time)` already existed) and the map-method dispatch noted in round 8 stays.

**Verification** (the acceptance harness unmodified; `harness/v9.mjs` was reconstructed from the work order — the package that arrived carried only the spec — and it reports the work order's **32 failures on the v0.7.0 tree** and 0 here): 352 tests green three runs in a row (`test/round9.test.js` is the work order's 25-test list, each streaming test feeding bars one at a time with three ticks on the final forming bar); corpus **159/162** (24-hour-volume now runs with `na` values, VWAP now runs too); streaming invariant 156/156 bit-identical; `strategy.mjs` 0 failures; `v6.mjs` 0 failures. Perf on the final tree, median of 5: full recalc 184.5 ms (≤ 300), 7.30 µs per tick (≤ 22), 9.04 µs per new bar (≤ 24), step-back worst 0.78 ms (< 2) — an interleaved A/B against the v0.7.0 tree (15 rounds) shows no cost for a script with no data-feed calls (paired median −1.8 ms; the same tree run against itself differs by ~3 ms). The new intrabar scenario (2 000 chart bars × 60 one-minute intrabars, one `request.security` at `"1"`): full recalc 416 ms (gate ≤ 4 000), tick on the forming bar 0.04 ms (gate ≤ 3).

## Tests & benchmarks

```
node --test test/*.test.js   # 352 tests: math references, tick storms,
                             # request.security, tier1 syntax acceptance,
                             # tier2 semantics acceptance, round2/round3/round4
                             # fixes (drawings, checkpoints, libraries, UDTs,
                             # cross-symbol, polyline), strategy.* fixtures with
                             # hand-computed fills, matrix.* known answers,
                             # round 7 (truncate forward walk, throw cases,
                             # exact restore, last-bar scripts, initial_capital),
                             # round 8 (every enum rule, runtime.log/warning
                             # records and their rollback, the chart feed, map
                             # method form), round 9 (the work order's 25-test
                             # data-feed list: the intrabar reveal and its
                             # worked example, security_lower_tf arrays,
                             # open_interest, fundamentals call forms and
                             # tokens, request.economic — each streaming test
                             # with three ticks on the forming bar vs one-shot),
                             # examples
node test/bench.perf.js      # BARS=20000 TICKS=2000
```

The tick-storm suites (`test/incremental.test.js`, the storm cases inside the tier1/tier2/round2 files) are the ones to keep green when you change anything: they stream every script bar-by-bar with perturbed ticks per bar and assert bitwise-identical outputs to a full run.

## Files

```
index.js            public API (compile, ScriptRunner, BarSeries, …)
src/lexer.js        Pine tokenization (indentation blocks, continuations,
                    trailing-dot floats)
src/parser.js       grammar → AST (typed params + qualifiers, generic type
                    args, na(x) call form, enum declarations, typed function
                    results)
src/compile.js      AST → closures; scopes, sites, int-inference, local &
                    call-result history, input() type inference, ignored-arg
                    whitelists, the enum table and its compile-time checks,
                    the intrabar/fundamentals request forms
src/site.js         per-site state checkpoint/rollback machinery
src/runtime.js      ScriptRuntime: bar exec, commit/rollback, plot/alert
                    slots, history buffers, inputs, barstate/time,
                    request.security (aggregated, cross-symbol, intrabar) +
                    request.security_lower_tf, map tracking, runtime.log
                    records, open_interest, the fundamentals calls
src/ta.js           ta.* formulas (72 functions, TV seeding/na semantics)
src/stdlib.js       math/str/array/map/matrix/color/input/ticker + constants
src/libraries.js    built-in library registry (clean-room Pine sources for
                    the corpus's imports; overlaid via compile options)
src/engine.js       ScriptRunner facade
test/               352 tests + benchmark
examples/           7 .pine scripts + runnable example.js
```

## Roadmap (in measured impact order)

1. **Strategy runtime** — shipped in v0.5.0: `strategy.*` broker emulator (market/stop/limit fills next-bar-open, pyramiding, commission) + equity/trade outputs (see Round 6 above).
2. **Codegen** — emit JS source instead of closure trees (~3–5× full-recalc speed) for very large histories; blocked on CSP constraints in some hosts.
3. **Data feeds** — the engine-side surface is complete as of round 9 (`config.symbolBars` for cross-symbol and intrabar bars, `config.openInterest`, `config.fundamentals`, `config.economics`); what remains is host integration: a charting library bridge that actually injects them.

Landed in round 4: `import` resolution, UDTs + `method` + `chart.point`, cross-symbol `request.security`, `polyline`, `matrix.*`, the <2 ms step-back ladder.

Landed in round 3: drawings (`kind:'drawing'`), `plotcandle/plotbar/plotarrow`, `truncate()` checkpoints, `chart.*`, `timeframe.change`, security-scope user functions.

## License & trademarks

MIT (see `LICENSE`). This is an independent, clean-room implementation of a compatible subset from public documentation and public formulas. **Pine Script® and TradingView® are trademarks of TradingView, Inc. — this project is not affiliated with or endorsed by TradingView**, and must not ship their proprietary code, data, or ~100k community scripts (which are their authors' IP). If you launch a product on this engine, brand your scripting language under your own name.
