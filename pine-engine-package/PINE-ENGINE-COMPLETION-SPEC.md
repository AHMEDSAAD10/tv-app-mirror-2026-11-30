# pine-engine — Verified Status, Defect List, and Completion Spec

**Audience:** the model/engineer who built `pine-engine` (v0.1.0, MIT, plain-JS incremental Pine Script v5 study engine).
**Purpose:** give you an exact, measured statement of what your engine does today, what it breaks on, and what must be added — with file/line anchors, reproducers, expected behaviour, and acceptance tests — so you can extend it **without losing any property it already has**.
**Method:** every number and every error string below was produced by executing the shipped code. Nothing here is inferred from reading alone. The engine was not modified.

---

## 0. How to read this document

- **Part 1** — what the engine is and what was measured (baseline).
- **Part 2** — the surface it already covers (do not regress this).
- **Part 3** — the host application context: what the engine exists to replace, and what it must **not** try to solve.
- **Part 4** — the defect list, in four tiers, each item with anchor → repro → cause → required behaviour → test.
- **Part 5** — the masking effect and the measurement protocol (this changes the order you should work in).
- **Part 6** — the output contract that the host depends on (freeze it).
- **Part 7** — non-negotiable constraints for any patch.
- **Part 8** — acceptance suite and definition of done.
- **Part 9** — recommended work order with effort classes.
- **Part 10** — explicitly out of scope, with reasons.

Code anchors are `path:line` inside `pine-engine/`.

---

## Part 1 — Verified baseline

### 1.1 What the engine is

`compile(source)` → closure tree (no `eval`, no `new Function`, no codegen). `ScriptRuntime` executes one bar at a time with TradingView's real model:

- `execBar(i)` with `i === lastBar` → **rollback**: restore committed global state, restore per-call-site state, truncate output buffers, re-execute the same bar.
- `i === lastBar + 1` → **commit** previous bar, execute the new one (O(1), no history replay).
- gap or jump backwards → full reset and replay from bar 0.

Per-call-site state (`src/site.js`) gives each syntactic `ta.*` call its own checkpoint, so rollback is exact. `varip` keeps its intrabar value; `var` reverts. Array contents are snapshotted on first mutation per bar.

### 1.2 Test suite (run, not assumed)

```
cd pine-engine
node --test test/          → 82 pass, 0 fail
node test/bench.perf.js    → BENCH OK
```

Their benchmark output:

```
bars:                 20000
compile:              3.69 ms
full recalc:          242.0 ms  (12097.73 us/bar)
per tick (this eng.): 15.0 us
per tick (recompute): 200.6 ms
speedup per tick:     13357x
per appended bar:     22.4 us
```

### 1.3 Independent benchmark (this audit)

Script: 8 plot outputs — `ta.macd` (tuple), `ta.rsi`, `ta.stoch`, `ta.sma` + `ta.stdev` bands, `ta.atr`, 5000 bars, 60-minute.

```
full run 5000 bars x 8 plots : 58 ms
error                        : none
new bar (onBar)              : 0.0080 ms/bar   (8 µs)
tick on forming bar (onTick) : 0.0260 ms/tick  (26 µs)
truncate / step backwards    : 43.19 ms/step   ← see Tier 4
```

### 1.4 Incremental correctness (the headline property)

```
streaming one bar at a time vs full-history run
400 bars x 8 plots = 40,000 points
bad points: 0     max diff: 0
```

Bit-identical. This is the property the whole integration rests on. **It must remain true after every change.**

### 1.5 Size

```
pine-engine/src/*.js           150,368 bytes  (~147 KB)
(nothing else required at runtime — zero dependencies)
```

For contrast, the host app currently ships ~1.26 MB of PineTS runtime + 14.2 MB of per-script compiled descriptors to do the same job worse. Bundle economy is a real argument for this engine.

---

## Part 2 — Surface that already works (freeze list)

Measured by compiling and running each construct.

### 2.1 Language

| Construct | Status |
|---|---|
| `//@version=4/5/6` header | accepted, ignored |
| `indicator()` / `study()` declaration | accepted (arg whitelist — see D1.3) |
| `strategy()` | rejected by design |
| `var`, `varip`, typed declarations (`var float x = na`) | OK |
| `if` / `else` blocks, nested | OK |
| `for i = a to b [by c]`, `for x in array` | OK |
| `while` | OK |
| `switch` with subject, `switch` without subject | OK |
| ternary, `and/or/not`, `?:` | OK |
| user functions, multi-statement bodies, recursion | OK |
| tuples `[a, b] = f()` and `[a, b] = [1, 2]` | OK |
| compound assign `+=`, `-=`, `*=`, `/=`, `%=` | OK |
| `+=` inside `if` blocks and loops | OK |
| multi-line calls with named args | OK |
| string literals, escapes, `#rrggbb` / `#aarrggbb` colors | OK |
| comments (whole-line, trailing, mid-block) | OK |
| `close[i]` with runtime-computed `i` | OK |
| arrays: init/push/get/set/size/slice/sort/... (35 fns) | OK |
| string fns (13), math fns (23) | OK |
| `hour/minute/dayofweek(time, tz)` with IANA timezone | OK (uses `Intl`) |
| `timestamp(...)` | OK |

### 2.2 Indicators (`ta.*`, 45)

`sma ema rma wma hma vwma swma alma linreg rsi stoch macd cci mfi atr tr stdev variance dev correlation sar supertrend dmi crossover crossunder cross change mom roc highest lowest highestbars lowestbars range median barssince valuewhen cum vwap rising falling pivothigh pivotlow percentrank fixnan`

### 2.3 Outputs (8 kinds) and their object shapes

```
plot        { kind,id,title,style,linewidth,offset,join,editable,show_last,display,precision,format,histbase,values,colors,truncate }
shape       { kind,id,title,style,location,color,offset,text,textcolor,editable,size,show_last,display,values,colors,texts,truncate }   // plotshape
char        { ...same as shape..., char }                                                                                            // plotchar
hline       { kind,id,title,value,color,linestyle,linewidth,editable,truncate }
fill        { kind,id,a,b,title,display,colors,truncate }
bgcolor     { kind,id,offset,title,colors,truncate }
barcolor    { kind,id,offset,title,colors,truncate }
alert       { kind,id,title,message,values,truncate }                                                                                // alertcondition
```

- `values` / `colors` / `texts` are `NumBuf`/`ValBuf`, **indexed by bar index**, `toArray()` to copy, out-of-range reads return `NaN` (= Pine `na`).
- Colors are **packed ARGB uint32**, `0xAARRGGBB`. Verified: `color.green = 0xFF008000`, `color.red = 0xFFFF0000`.
- `fill.a` / `fill.b` reference the plot `id`s.
- `inputSpecList()` returns the input descriptors for a settings dialog.
- `outputsSnapshot()` returns a serializable copy (9 outputs observed, one per kind).

### 2.4 `request.security`

Real implementation, not a stub: it maintains its own `BarSeries`, buckets main bars into the HTF period, applies `gaps`/`lookahead`, runs a sub-runtime, and **rolls the forming HTF bar back on a main-bar tick**. Verified working:

```
h = request.security(syminfo.tickerid, "D", close)          → OK
h = request.security(syminfo.tickerid, "D", close[1])        → OK
h = request.security(syminfo.tickerid, "D", ta.sma(close,10))→ OK
plot(h[1])                                                   → OK
```

Limits: same symbol only, higher/equal timeframe only, no user functions inside the expression (see Tier 3).

---

## Part 3 — Host context (read before designing fixes)

The host is a TradingView-shaped charting client that renders candles and study panes. TradingView's **website** computes studies on its server; the **embedding library** computes them in a browser worker. The host uses the library model: it wants the study math **in the browser/worker**, and only data + storage + alerts on a server later.

The host today has three compute paths:
1. A captured vendor worker for ~76 built-in studies (leave it alone — it is correct and not our code).
2. 166 per-script compiled descriptor modules (14.2 MB) — to be **deleted**.
3. PineTS for downloaded/community scripts — to be **replaced by this engine**.

So `pine-engine` is being adopted as **the single Pine executor**. Its job is narrow and must stay narrow:

**It must produce, per bar, per output: values, colors, text, and plot metadata.** That is exactly what the chart draws.

**It must NOT:** render, know about canvases/DOM, own candles, own the bar store, do network I/O, do symbol resolution, aggregate timeframes for the chart (only inside `request.security`), or run strategies.

Consequences for the builder:

- **Drawings are not a rendering problem inside the engine.** If `label`/`line`/`box`/`table` are added, the engine emits *drawing objects* (coordinates + style) as a new output kind. A separate host-side bridge converts them into chart graphics. Do not add canvas code.
- **Cross-symbol `request.security` is a data problem, not a math problem.** The fix is an injectable bar source (`config.symbolBars(symbol, timeframe) → BarSeries`), not an internal fetcher.
- **Timeframe aggregation for the chart itself is out of scope.** The host does it from a bar store.

---

## Part 4 — Defects and missing features

Each item: **anchor → reproducer → cause → required behaviour → test to add**.

Severity classes used in Part 9: **S** = hours, **M** = 1–3 days, **L** = 1–2 weeks.

### Tier 1 — Parser / declaration breadth (blocks ordinary, correct Pine)

These are not exotic features. Each one makes *valid TradingView Pine* fail to compile. Ordered by measured impact on the host's 162-script corpus (see Part 5).

---

#### D1.1 — Trailing-dot float literal `0.` is mis-lexed — **blocks 14/162 scripts**

**Anchor:** `src/lexer.js:121-138`, specifically the back-off at line 134-135:

```js
// do not swallow a trailing dot that is a member access (e.g. `1.` then `foo`): Pine floats may be `1.`
if (sawDot && !isDigit(line[j - 1]) && !(line[j] === 'e' || line[j] === 'E')) { j--; sawDot = false; }
```

**Repro:**
```pine
var x = 0.
plot(x)
```
```
COMPILE Expected id but found '\n' (line 2, col 0)
```

**Cause:** `0.` is lexed as `num(0)` then `.`, because the back-off runs unconditionally when the last scanned char is the dot. The parser then treats `.` as member access and demands an identifier — and because `.` is not in `CONT_TRAIL`, the error surfaces on the *next* line, which makes diagnosis confusing. Pine's lexer must accept `0.`, `1.`, `100.` as float literals.

**Required:** `0.` alone, `0.` before `)`, `,`, whitespace, end-of-line, and operator all lex as a float. Only back off the dot when the following character starts an identifier **and** the token before the dot was not itself a number (e.g. `close.` member access is not valid Pine anyway; `1.foo` must not become a float).

Note the failing corpus shows the *knock-on* form: `var cumVol = 0.` also kills the following `cumVol += nz(volume)` line.

**Tests:**
```js
compile('var x = 0.\nplot(x)');                    // must compile, values 0
compile('x = 1.\nplot(x * 2.)');                   // must compile, values 2
compile('plot(close, linewidth=2.)');              // must compile
// regression: member access still works
compile('plot(ta.sma(close, 20))');                // unaffected
```

---

#### D1.2 — `indicator()` rejects standard arguments — **blocks 75/162 scripts**

**Anchor:** `src/runtime.js:32`

```js
'indicator': ['title', 'shorttitle', 'overlay', 'format', 'precision', 'linewidth', 'max_bars_back', 'calc_bars_count'],
```

**Repro:**
```pine
indicator("Accumulation/distribution", overlay=false, timeframe="", timeframe_gaps=true)
plot(close)
```
```
COMPILE Unknown argument 'timeframe' for indicator
```

**Cause:** strict whitelist in `constEvalCallArgs` (`src/compile.js:712-724`) throws on any name not in `PARAMS.indicator`.

**Required:** accept and ignore the full v5/v6 declaration surface. At minimum add:
`timeframe`, `timeframe_gaps`, `max_labels_count`, `max_lines_count`, `max_boxes_count`, `max_polylines_count`, `max_bars_back` (present), `explicit_plot_zorder`, `dynamic_requests`, `behind_chart`, `fitmethods`(sic, v6 typo form appears in real scripts), `calc_bars_count` (present).
Make it a **known-but-ignored** set, separate from the semantically-used set, so a genuinely misspelled argument still errors. Keeping strictness matters: silently ignoring typos hides bugs.

Note: `timeframe` on the declaration means "this study is evaluated on another timeframe" in TV. The host always compiles for the chart timeframe, so ignoring is correct **for now**; document it.

**Tests:** compile+run each of the 75 shapes; assert `decl.overlay` and `decl.title` still correct when other args are present.

---

#### D1.3 — v4-style generic `input(defval, title, ...)` is missing — **blocks 47/162 scripts**

**Anchor:** `src/stdlib.js` `IMPLS` has `input.int/float/bool/string/color/source/timeframe/symbol/session/price/time` but **no plain `input`**. Failure: `COMPILE Unknown function 'input'`.

**Repro:**
```pine
c = input(14, "Length")
plot(ta.sma(close, c))
```

**Required:** implement `input(defval, title, minval, maxval, step, options, tooltip, inline, group)` with type inference:
- number with integer math → `int`, other number → `float`
- boolean → `bool`
- string → `string` (with `options` if supplied)
- color → `color`

It must register in `inputSpecList()` exactly like `input.int` so the host's settings dialog is unaffected.

**Tests:** `input(14,"L")` yields int spec; `input(1.5,"F")` float; `input(true,"B")` bool; `input("EMA","T",options=["EMA","SMA"])` string with options.

---

#### D1.4 — Typed function parameters (`float x`, `simple string s`, `series float v`) — **blocks at least 3/162, hidden by masking**

**Anchor:** `src/parser.js` parameter list parsing.

**Repro:**
```pine
ma(float source, int length, simple string maType) =>
    maType == "EMA" ? ta.ema(source, length) : ta.sma(source, length)
plot(ma(close, 20, "EMA"))
```
```
COMPILE Expected ) but found 'string' (line 1, col 37)
```

**Required:** accept optional type qualifiers before a parameter name:
`int`, `float`, `bool`, `string`, `color`, and the qualifier prefixes `simple`, `series`, `const`, `input`, plus multi-word forms (`simple int`, `series float`). Qualifiers are **advisory** in this engine (no const-folding contract), so discard them after syntax validation.

Same treatment for typed variable declarations at any scope (`float x = ...`, `string s = ...`, `series int n = ...`) — top-level typed declarations already work; verify function-body and loop scopes.

**Tests:** all 4 qualifier forms; multi-word `series float`; typed params inside `request.security` expression; typed loop variable.

---

#### D1.5 — `na(x)` call form — **affects a large share of scripts once D1.2/D1.3 stop masking them**

**Anchor:** `src/parser.js:466`

```js
if (t.v === 'na') { this.next(); return { type: 'Na', line: t.line }; }
```

**Repro:**
```pine
var float x = na
x := na(x) ? 1 : x
plot(x)
```
```
COMPILE Unknown function call
```

**Cause:** the parser converts the identifier `na` into a literal `Na` node unconditionally, without looking at the next token. `na(x)` therefore becomes `Na` followed by `(`, which no call path handles (`src/compile.js:708`).

**Required:** treat `na` as a literal only when the next token is **not** `(`. When it is `(`, compile as a normal builtin call. `IMPLS['na']` already exists.

**Tests:** `na(close)` → true on missing bars; `na(x) ? a : b` in a declaration and inside a function; `not na(x)`; `nz(na(x))`.

---

#### D1.6 — Plot-family unknown-but-harmless arguments

**Anchor:** `src/runtime.js:24-31` `PARAMS`.

**Repro:**
```pine
plot(close, explicit_plot_zorder=true)
```
```
COMPILE Unknown argument 'explicit_plot_zorder' for plot
```
Also observed: `input.float(..., active=...)`, `input.string(..., display=display.none)`, `indicator(..., max_lines_count=...)`, `input.symbol(..., "BTCUSD")` named form.

**Required:** extend the known-but-ignored set per function: `plot`/`plotshape`/`plotchar`: `explicit_plot_zorder`, `force_overlay`, `display` (already), `editable` (already). `input.*`: `display`, `active`, `confirm`, `multiline`, `extended_tooltip`. `input.symbol`: positional-arg support and named `defval`/`title`.

---

#### D1.7 — Positional `options` array on `input.string`

**Repro:**
```pine
t = input.string("EMA", "MA type", ["EMA", "SMA"])
```
Real scripts pass `options` positionally in slot 3, and v6 `input.string(defval, title, options, ...)`.

**Required:** accept an array literal in the `options` slot for `input.string` and `input.int`/`input.float` (TV allows options there too).

---

#### D1.8 — `alert()` function (immediate alert), not just `alertcondition`

**Repro:**
```pine
if close > open
    alert("bull", alert.freq_once_per_bar)
plot(close)
```
```
COMPILE Unknown function 'alert'
```

**Required:** implement `alert(message, freq)` as a per-bar event output:
`{ kind:'alertcall', id, message, freq, barIndex }`, fired at most once per `freq` per bar. `alert()` differs from `alertcondition` (a static condition) and both are needed by real scripts. The host evaluates alerts server-side later, so the engine only needs to expose the events.

**Tests:** once-per-bar vs all vs once-per-bar-close semantics; no duplicate fire on tick rollback of the same bar.

---

#### D1.9 — `runtime.error(msg)`

**Repro:** `if close > 0\n    runtime.error("boom")` → `COMPILE Unknown identifier 'runtime'`.

**Required:** `runtime.error(msg)` aborts the current bar and sets `rt.error` exactly like a thrown error, so the study stops and the host shows a study error. Add `runtime` to `NAMESPACES`.

Small, but real scripts use it as a guard (`if syminfo.type != "crypto"` → error).

---

#### D1.10 — Series history on a call result: `ta.sma(close,20)[1]`

**Repro:**
```pine
plot(ta.sma(close, 20)[1])
```
```
RUN-ERR [] indexing is only valid on series (history) or arrays
```

**Cause:** `compileIndex` (`src/compile.js:545-582`) supports `[]` on BUILTIN_SERIES, globals, arrays, and `request.security` results — not on arbitrary call results. In Pine every expression is a series, so `f(x)[1]` is legal.

**Required:** per-call-site value ring buffer. Each site already has an id; push its result each committed bar into a `NumBuf`-like buffer and index it. Rollback must truncate the buffer to the committed length (the same discipline as `plot` values).

**Tests:** `ta.sma(close,20)[1]`; `(close + open)[2]`; inside a function body; inside a loop; equivalence with `x = ta.sma(close,20)` then `x[1]`.

---

### Tier 2 — Semantics and types

#### D2.1 — `[]` history on local variables — **explicitly rejected today**

**Anchor:** `src/compile.js:556-562`

```js
if (scope.securityCtx) this.err(`History referencing on '${name}' is not supported inside request.security expressions`, node.line);
...
if (b.kind === 'local') this.err(`History referencing with [] is not supported on local variable '${name}'`, node.line);
```

**Repro:**
```pine
f() =>
    y = close
    y[1]
plot(f())
```

**Required:** give every local binding a per-site ring buffer with commit/rollback semantics equal to globals. Pine scripts use this constantly (`src = close`, later `src[1]`). The rollback rule: a local written on a bar must expose only values committed for that bar; an aborted tick restores the previous entry.

**Tests:** local history inside a function called every bar; inside a loop (per-iteration shadowing); combined with `var`; must equal the global-variable equivalent; must survive tick rollback.

---

#### D2.2 — Missing `ta.*` functions (23 of the common set)

Agent list measured against a standard indicator set:

```
bb  bbw  kc  kcw  dc  obv  pvt  wpr  ao  cmo  tsi  uo  cog
mode  percentile_linear_interpolation  percentile_nearest_rank
min  max  sum  pivot_point_levels  localtrough  localpeaks  aroon
```

Most are one-liners over existing primitives (`ta.bb` = `ta.sma` ± k·`ta.stdev`; `ta.wpr` = `(highest(high,n) - close)/(highest - lowest) * -100`; `ta.obv` = cumulative signed volume; `ta.dc` = `ta.highest`/`ta.lowest` with pivot confirmation). `ta.max/min/sum` are the rolling-window forms of existing fns. `ta.percentile_*` needs a sorted window.

**Required:** each must be a real site (state per call site), correct on the forming bar, and verified against a reference over a fixed series. Do not implement them as full-window recomputes on ticks if a stateful form exists — the engine's value is that ticks cost O(1).

---

#### D2.3 — `array.new<T>()` generic form, and typed array literals

**Repro:** `array.new<float>(3, 0.0)`
```
COMPILE Unknown constant 'array.new'
```
(`array.new_float(...)` works.)

**Required:** parse `<...>` type arguments after any `array.*`/`matrix.*`/`map.*` constructor and discard them (engine is dynamically typed). Nested forms too: `array.new<array<float>>(0)`.

**Tests:** `array.new<float>()`, `array.new<array<float>>(0)` nested (engine stores arrays of arrays), `map.new<string,float>()`.

---

#### D2.4 — `matrix.*`

Status: namespace reserved, zero implementations (`COMPILE Unknown constant 'matrix.new'`).

**Required (if in scope):** `matrix.new`, `matrix.get`, `matrix.set`, `matrix.rows`, `matrix.columns`, `matrix.mult`, `matrix.transpose`, `matrix.inv`, `matrix.pinv`, `matrix.concat`, `matrix.sum`, `matrix.avg`, `matrix.det`, `matrix.rank`, `matrix.eigenvalues`, `matrix.eigenvectors`, `matrix.fill`, `matrix.submatrix`, `matrix.copy`, `matrix.is_*`. Real scripts use matrices for regression, correlation and covariance. Mark **optional** — only `seasonality`-class scripts need it.

---

#### D2.5 — `map.*`

Status: parse fails on the generic comma (`Unexpected token ','`).

**Required:** `map.new`, `map.put`, `map.get`, `map.remove`, `map.contains`, `map.keys`, `map.values`, `map.size`, `map.clear`, `map.copy`. Iteration (`for [k, v] in map`) if cheap.

---

#### D2.6 — User-defined types (`type`) and `method` declarations

**Repro:**
```pine
type P
    float x
```
```
COMPILE Unexpected token '->'   // `type` is parsed as an identifier expression
```
```pine
method f(float x) => x
```
```
COMPILE Unknown identifier 'method'
```

Also `x.max()` on a series/UDT instance: `Property access on values is not supported`.

**Required (minimum):**
- `type Name` blocks with fields (declaration only, no inheritance).
- Object construction `Name.new(...)`, field read/write `obj.field`, `na` objects.
- `method` declarations bound to a type; dispatch on the first argument's runtime type.
- Built-in methods on series (`close.max()`) — see METHODS: the table exists (37 entries) but is only reachable through array/string receivers.

This is the largest Tier 2 item. Most indicator scripts do not need it; a meaningful minority do.

---

#### D2.7 — Assorted small gaps found

| Repro | Error | Note |
|---|---|---|
| `ta.lowest(len)` (1-arg form) | `'ta.lowest' expects at least 2 arguments` | TV has a 1-arg overload; verify its source default (`low` for `lowest`, `high` for `highest`) before implementing |
| `input.symbol(close, "Sym")` with named args | `Named arguments are not supported for 'input.symbol'` | add a `PARAMS` entry |
| `Unexpected token '+' in expression` | one corpus script | unary `+` on a parenthesised expression |
| `Unexpected token ','` | one corpus script | generic parameter list (D2.3) |

---

### Tier 3 — Subsystems

#### D3.1 — Drawing objects: `label`, `line`, `box`, `table`, `polyline`, `linefill`

**Anchor:** `src/compile.js:30-40` — rejected deliberately with a clear message. Keep the message; change the behaviour.

**Repro:**
```pine
indicator("x")
label.new(bar_index, high, "hi")
```
```
COMPILE drawing objects (label/line/box/table) are not supported in this build
```

**Required design (important):** do **not** add rendering. Add a new output kind family and lifecycle:

- `label.new/delete/set_*`, `line.new/delete/set_*`, `box.new/delete/set_*`, `table.new/cell/set_*`, `polyline.new`, `linefill.new`.
- Each object carries: `id`, `x1,y1,x2,y2` in **bar index + price** space (plus `xloc`/`yloc` for time-based), style fields (color, width, style, text, size, align), and `bar_index` of creation.
- Objects are emitted as `{ kind:'drawing', op:'create'|'update'|'delete', obj:{...} }` into a per-bar event list, and the **live set** is queryable (`drawings()`), because the host must redraw the existing set on every repaint.
- Rollback: an object created on the forming bar must vanish when the tick is rolled back (same discipline as plot values). An object deleted on the forming bar must reappear.
- `max_labels_count` / `max_lines_count` / `max_boxes_count` from the declaration must cap retention with FIFO eviction — scripts rely on that to stay bounded.

Rationale: this exact output makes pivot points, seasonality boxes, session backgrounds, auto-fib and every "drawing indicator" work. The host converts these to its own graphics commands.

**Tests:** create on bar N, verify present after N+50; delete; rollback on tick; max-count eviction; `label.new` with `xloc.bar_time`; table with 2x2 cells.

---

#### D3.2 — Cross-symbol `request.security`

**Anchor:** `src/runtime.js:226-229` — throws `only the chart symbol (syminfo.tickerid) is supported in this build`.

**Required:** injectable resolver. Add to config:

```js
config.symbolBars = (symbol, timeframe) => BarSeries | null
```

Behaviour: same-symbol path unchanged (proven correct). For another symbol, ask the resolver; if it returns bars, bucket them into the same sub-runtime; if it returns `null`, produce `na` for that expression and set a study error the host can display (`ignore_invalid_symbol=true` → `na`, otherwise error). Never perform I/O inside the engine.

Also required: multiple concurrent securities on different symbols must not share site state.

---

#### D3.3 — Pine libraries (`import`)

**Repro:** `import TradingView/ta/6 as ta2` → `COMPILE Unknown identifier 'import'`.

**Required (optional):** `compile(source, { resolveLibrary: (spec) => source })`, recursive compile, namespace aliasing (`ta2.sma(...)`). Only worth doing if the host ships community scripts that import.

---

#### D3.4 — `strategy.*`

Correctly out of scope. No strategy UI ships, no backtest engine. Keep the explicit error.

---

### Tier 4 — Execution model detail

#### D4.1 — Backward `truncate()` is O(N): 43 ms/step

**Measured:** `truncate(length-2)` 100 times → 43.19 ms/step. Cause: `execBar(i)` with `i < lastBar` is documented as "gap / jump back → full reset and replay from bar 0".

This is fine for correctness and unacceptable for bar replay stepping backwards.

**Required:** periodic state checkpoints. Snapshot the full runtime state (globals, `varStore`, every site's buffers, `securitySites`, output buffer lengths) every *K* bars (K=64 or 128, configurable). `truncate(n)` = restore the nearest checkpoint ≤ n, then replay forward. Expected cost: ~1 bar of work + up to K bars, i.e. sub-millisecond, instead of 43 ms.

**Constraint:** the checkpoint must be **exactly** equivalent — the strongest possible test is: for random truncation points, outputs after restore must equal outputs from a from-scratch run (`maxdiff = 0`).

**Tests:** truncate/step-back equivalence at 200 random points on a 5000-bar series with 8 plots and a `request.security` site; checkpoint memory must not grow unbounded (cap or ring).

#### D4.2 — Multi-symbol / multi-timeframe scaling (informational)

`request.security` creates a sub-runtime per call site. 10 securities × 5000 bars is fine (measured indirectly by the 8-plot bench), but the host may run 20+ studies. Recommendation: document a per-study memory estimate and expose `dispose()` to release site buffers (the host swaps studies often). Not a bug; a hygiene item.

---

## Part 5 — The masking effect (this dictates work order)

Failures cascade. A script that fails on line 2 never reveals that it also fails on line 40. Measured on the host's 162-script corpus:

```
corpus files 162 | compile+run 2 | failed 160

 75  compile: unknown arg 'timeframe'
 47  compile: unknown fn 'input'
 14  compile: trailing-dot float / parse
  3  compile: property access on value        (UDT)
  3  compile: v4 arrow / type decl            (typed params)
  2  Expected ) but found 'string'            (typed params, would be more if not masked)
  1  unknown id 'source'                       (v4 `source` builtin?)
  1  unknown arg 'explicit_plot_zorder'
  1  Named arguments ... for 'input.symbol'
  1  arg 'active'
  1  arg 'dynamic_requests'
  1  arg 'max_labels_count' / 'max_lines_count' / 'max_boxes_count'
  1  runtime: request.security cross-symbol
  1  runtime: security lower TF
  1  user fn inside request.security
  1  unknown fn 'timeframe.in_seconds'
  1  unknown id 'import'
  ...
```

**136 of 160 failures come from three trivial fixes** (D1.2 = 75, D1.3 = 47, D1.1 = 14). But the counts are **lower bounds**: every script that dies at `indicator(..., timeframe=)` never reaches its typed parameters, its `na(...)` calls, its `matrix.new`, its `label.new`.

**Protocol:** after each tier, re-run the whole corpus and re-bucket. Never estimate the value of a fix from a pre-fix measurement. Report `before → after` counts per bucket.

Corpus location (host app, read-only for you):
```
<host>/app-local/pinets/src/*.pine        162 real scripts, v6, mixed difficulty
<host>/app-local/pinets/registry.json     165 entries: id, name, metaId, overlay, metainfo
```

The same corpus is the natural **compatibility test suite**. Suggested gate:
- Tier 1 done → expect **≥ 120 / 162** compiling and running with ≥1 plot.
- Tier 2 done → expect **≥ 145 / 162**.
- Tier 3 (drawings) done → expect the drawing cohort to run, with outputs of kind `drawing`.

Do not treat the remaining handful (cross-symbol data, libraries) as engine failures; they are host-side data work.

---

## Part 6 — Output contract (freeze)

The host will code against these. Any change is a breaking change.

1. `compile(source)` returns an opaque compiled object; throws `CompileError` with `.line`.
2. `new ScriptRunner(script, { bars, inputs, config, realtime, onChange })`.
3. Methods: `applyBar(bar)`, `onBar(bar)`, `onTick(bar)`, `truncate(n)`, `setHistory(bars)`, `setInputs(inputs)`, `setConfig(config)`, `recalcAll()`, `outputs()`, `outputsSnapshot()`, `inputSpecs()`, `error()`, `runtime()`.
4. `bars`: `{ time (unix seconds, strictly increasing), open, high, low, close, volume }`. The forming bar may be updated in place.
5. Output objects: exactly the shapes in Part 2.3, `values/colors/texts` indexed by bar index, `NaN` = `na`.
6. Colors: packed ARGB uint32.
7. `error()` semantics: study stops like TradingView, error is sticky until `setHistory`/`recalcAll`/`setInputs`.
8. `onChange(runner, { mode, index, from, realtime, confirmed })` after each successful bar.
9. Determinism: same bars + same inputs + same script ⇒ identical outputs, regardless of arrival pattern (streaming vs one-shot). **This is the invariant to protect.**

Additions are allowed (new keys, new kinds). Removals and renamed fields are not.

---

## Part 7 — Non-negotiable constraints

1. **Zero dependencies.** No npm packages. No `node:` imports anywhere in `src/`. (Verified today: no `require`, `node:`, `process.`, `eval(`, `new Function`, `Buffer` in `src/`.) Keep it that way — the engine must run in a Web Worker on web, Windows, macOS, iOS, Android.
2. **No codegen.** Compile to closures only. `eval`/`new Function` break CSP and mobile WebViews.
3. **No rendering, no DOM, no canvas, no timers, no I/O.** Bar data and symbol data come in through the API.
4. **Tick cost stays O(1) per study.** Any new `ta.*`/drawing implementation must carry state, not re-scan the window. If a function genuinely needs a window (percentile), keep a sorted structure, not a rescan.
5. **Bar-close cost stays O(1).** A new bar must never replay history.
6. **Rollback stays exact.** Every new piece of state (site buffer, local history, drawing object, alert event) must implement commit/rollback. The equivalence test is the gate.
7. **Keep the 82 tests green.** Add a test for every defect fixed.
8. **Do not weaken error messages.** Clear `CompileError`/runtime messages are a feature; add a known-but-ignored argument list rather than removing validation.

---

## Part 8 — Acceptance suite

### 8.1 Existing

```bash
node --test test/          # 82 pass, 0 fail — must stay green
node test/bench.perf.js    # BENCH OK — must stay within 2x of today
```

### 8.2 Add (one file per tier)

`test/tier1.syntax.test.js`
- trailing-dot literals: `0.`, `1.`, `2.` in expressions, args, declarations
- full `indicator(...)` argument surface, each arg individually and combined
- generic `input(...)` type inference (4 types + options)
- typed params: `float`, `int`, `simple string`, `series float`, multi-word
- `na(x)` in conditionals, nested in `nz`, inside user functions
- plot-family ignored args
- `alert()` freq semantics
- `runtime.error()` stops the study
- `f(x)[1]` on call results

`test/tier2.semantics.test.js`
- local `[]` history: function, loop, `var` combination
- each new `ta.*` against a reference series (fixed data, fixed expected values)
- `array.new<T>()` incl. nested generics
- `matrix.*` basic algebra (if implemented)
- `map.*` put/get/remove/iterate
- UDT construction, field access, method dispatch

`test/tier3.drawings.test.js`
- label/line/box/table lifecycle, `max_*_count` eviction, tick rollback of a creation
- table cells, polyline points, linefill pairs
- cross-symbol `request.security` with an injected resolver + `ignore_invalid_symbol`

`test/tier4.checkpoint.test.js`
- 200 random `truncate` points: outputs identical to from-scratch (`maxdiff = 0`)
- checkpoint memory bound
- step-back latency budget (< 2 ms for K=128)

### 8.3 Invariants (run after every tier)

```js
// 1. streaming == one-shot, on every script in the corpus that compiles
// 2. tick == clean replay of the forming bar
// 3. truncate == from-scratch, at random points
```

Failure of any invariant blocks the release, regardless of feature count.

### 8.4 Corpus gate

```
Tier 1 complete → ≥ 120/162 compile+run with ≥1 output
Tier 2 complete → ≥ 145/162
Tier 3 complete → drawing cohort runs, emits kind:'drawing'
```

Report a before/after bucket table with each release.

---

## Part 9 — Recommended work order

| # | Item | Class | Why here |
|---|---|---|---|
| 1 | D1.1 trailing-dot literal | S | 14 scripts, trivial, lexer-only |
| 2 | D1.2 `indicator()` args | S | 75 scripts, whitelist-only |
| 3 | D1.3 generic `input()` | S | 47 scripts, one impl + spec |
| 4 | D1.6/D1.7 plot+input args, positional options | S | clears stragglers |
| 5 | D1.4 typed parameters | S–M | unlocks everything behind D1.2 |
| 6 | D1.5 `na(x)` | S | parser one-liner |
| 7 | D1.10 `f(x)[n]` | M | per-site value buffer |
| 8 | D2.1 local `[]` history | M | high real-world frequency |
| 9 | D2.2 missing `ta.*` (23) | M | breadth, cheap per function |
| 10 | D1.8 `alert()`, D1.9 `runtime.error` | S | product-relevant later |
| 11 | D2.3–D2.6 generics, matrix, map, UDT | L | optional by script class |
| 12 | D3.1 drawings | L | unlocks the drawing cohort; needs a host bridge |
| 13 | D3.2 cross-symbol security | M | data injection, not math |
| 14 | D4.1 checkpoints | M | replay step-back latency |
| 15 | D3.3 libraries | M | only if community imports matter |

Stop line for a first shippable release: **items 1–9**. That yields a Pine executor that runs the overwhelming majority of ordinary indicator scripts, incrementally, in the browser, with no per-script engineering.

---

## Part 10 — Out of scope (decided, with reasons)

| Feature | Decision | Reason |
|---|---|---|
| Rendering / chart drawing | not the engine's job | host owns pixels; engine emits data |
| `strategy.*`, backtesting | excluded | no strategy product ships |
| Network, symbol resolution, feed I/O | excluded | must stay pure and deterministic |
| Chart-timeframe aggregation | excluded | host aggregates from its bar store |
| Python/other languages, `library()` export | excluded | not needed |
| Lookahead-bypass behaviours | excluded | must match TV semantics, not exceed them |

---

## Appendix A — Exact reproducers used in this audit

All runnable against the shipped tree with `node`. Files used: `dialect.mjs`, `probe2.mjs`, `probe3.mjs`, `probe4.mjs`, `probe5.mjs`, `buckets.mjs` (harness scratch, not part of the engine).

Representative cases:

```pine
// D1.1
var x = 0.
plot(x)

// D1.2
indicator("AD", overlay=false, timeframe="", timeframe_gaps=true)
plot(close)

// D1.3
c = input(14, "Length")
plot(ta.sma(close, c))

// D1.4
ma(float source, int length, simple string maType) =>
    maType == "EMA" ? ta.ema(source, length) : ta.sma(source, length)
plot(ma(close, 20, "EMA"))

// D1.5
var float x = na
x := na(x) ? 1 : x
plot(x)

// D1.10
plot(ta.sma(close, 20)[1])

// D2.1
f() =>
    y = close
    y[1]
plot(f())

// D2.3
a = array.new<float>(3, 0.0)
plot(array.get(a, 0))

// D3.1
label.new(bar_index, high, "hi")
```

## Appendix B — What "done" means, in one sentence

> Any ordinary Pine v5 indicator script that TradingView can run without drawings, strategies, libraries, or cross-symbol data must compile and run here, produce bit-identical output whether fed bar-by-bar or all at once, cost O(1) per new bar and per tick, and expose its plots, shapes, hlines, fills, background/bar colors and alerts in the shapes listed in Part 6.

## Appendix C — One correction to a claim in this audit

During diagnosis, a `switch` without `=>` on the first branch was initially suspected. On verification it is **not** a defect: this engine handles both `switch` forms correctly, and the probe that failed was invalid Pine. It is recorded here so the defect list is not inflated.