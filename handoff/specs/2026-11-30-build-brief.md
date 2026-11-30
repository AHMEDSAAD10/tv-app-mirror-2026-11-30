# BUILD BRIEF — rebuild the whole web application in Rust, identical to today

Document: `2026-11-30-build-brief.md`
Purpose: the one document to hand to a builder (human or machine). It states
exactly what is being built, exactly how it must look and behave, exactly what
tools to use, and exactly how acceptance is proven.

Read this document completely before writing a line of code. Where this document
and any other document disagree, this one wins. Where this document is silent,
read `2026-11-30-component-handoff.md`.

---

## 0. Mission

Replace the entire web application — currently TradingView's captured bundles
plus our own JavaScript — with our own Rust implementation that is
**indistinguishable to the user**.

The user's requirement, verbatim: *"I need exactly as what we have today.
Exactly, to the edge, to the 0.0000, to everything exactly the same."*

That is the acceptance criterion. It is not "similar", not "modernised", not
"improved". A user who knows today's application must open the new one and see
no difference at all — same pixels, same sizes, same colours, same behaviour,
same timing — while every byte served is ours.

### 0.1 What "whole web application" means here

In scope, and each one must exist:

```
screens        chart page, my charts, pine editor, scripts list, account settings
               (measured route inventory: §3.0)
chart          panes, candles, axes, grid, legend, crosshair, measurement,
               drawings, studies, volume, watermarks, alert lines
toolbars       main toolbar (24 controls), left drawing rail (8 groups, 74 tools),
               right widgetbar (7 buttons), bottom panel, floating selection
               toolbar, chart bottom toolbar (9 range presets + go-to + timezone)
panels         watchlist, data window, object tree, alerts, screener, news,
               pine editor
dialogs        218 measured; the mandatory set is listed in §3.7
menus          context menus, dropdowns, popups
overlays       tooltips, toasts, hints, floating tooltips, badges
interaction    hover, click, double click, drag, wheel, keyboard, touch
states         loading, streaming, reconnecting, replay, replay ending, error,
               offline, empty, permission-denied
persistence    layouts, chart settings, drawings, studies, templates, themes,
               watchlists, scripts, alerts, snapshots, share links
server APIs    all routes it calls: page, bars, cloud, persistence, pine,
               emulated upstream, uploads
Pine           editor, save, versions, run, diagnostics, all 265 study ids
```

Out of scope, explicitly: the Electron/desktop window shell, and TradingView's
monetisation surfaces (paywall, regwall, upgrade plans, contests, broker
onboarding). Those are *not* application surfaces of this product; see §8.1
family F for the one exception — the `/pro-plans/*` and `/quote_token/` routes
must still answer, because live pages call them. Answering is in scope;
building a purchase flow is not.

### 0.2 What must never appear in the result

```
no file from static.tradingview.com is served
no file from terminal/charting_library is served
no TradingView CSS is linked
no serve-time string patching of vendor code (patches.js logic deleted)
```

A single byte of vendor JavaScript or CSS in the shipped application fails the
build.

---

## 1. Non-negotiables

```
N1  Geometry is copied, never designed.   Every size comes from the measurement
                                          table in §5 or the parity rig.
N2  Colours are copied, never picked.     Every colour comes from the token dump.
N3  Text is identical.                    Same family, size, weight, spacing,
                                          feature settings (tnum, lnum).
N4  Behaviour is identical.               Same state transitions in the same order.
N5  No new features.                      No redesign. No "while we are here".
N6  No missing features.                  Every control in §3 exists.
N7  No vendor bytes.                      See §0.2.
N8  Every claim carries a number.         A gate that cannot print a number is
                                          not a gate.
```

---

## 2. Definition of "exactly the same" — seven dimensions

Each dimension has a number. All seven must pass before the application is
declared done.

| # | dimension | what is compared | pass threshold |
|---|---|---|---|
| 1 | geometry | every visible box: x, y, width, height | 0 px difference |
| 2 | pixels | screenshot, same viewport, same data, same time | 0 differing pixels outside anti-aliased edges |
| 3 | text | every label string, position, size, weight | 0 differences |
| 4 | colour | background, border, text, candle, accent | 0 differences, exact hex |
| 5 | behaviour | scripted interaction trace: clicks, keys, wheel, drags | identical state after each step, identical socket frames |
| 6 | data | bars, folds, replay frames, study outputs | byte-identical |
| 7 | timing | animation durations, tooltip delay, debounce, poll intervals | equal to the measured value |

Anti-aliased edge definition, so it cannot be argued: a pixel is "edge" if it
differs between two renders of the **same** implementation at 1x vs 2x device
pixel ratio. Everything else is a real difference.

### 2.1 Why exact pixels are achievable, and the one rule that makes them so

The current chart draws with **Canvas 2D**, which rasterises through Skia. Any
other rasteriser differs in sub-pixel ways on curves and text.

```
axis-aligned rectangles (candles, grid, volume, fills, panes)
    any rasteriser produces identical pixels -> use the fastest (tiny-skia)

text, dashes, thin curves, anti-aliased strokes
    only the original rasteriser is exact  -> keep canvas 2D fillText / stroke
```

Both live in the same canvas per frame. This is the rule; it is not negotiable,
because it is the only way to deliver the number in dimension 2.

Fonts: exactness is defined on the same machine and browser as the reference
capture (Chrome, en-US, UTC, DPR 1 and 2). Self-host the redistributable faces
(Roboto Apache-2.0, Ubuntu OFL) via `@font-face`. `-apple-system`,
`BlinkMacSystemFont`, `Trebuchet MS` and `EuclidCircularSemibold` cannot be
redistributed; the reference machine resolves them from its own system stack, so
parity holds there and only there. Off-reference glyph drift is outside the
claim, not a defect.

Tolerance, one rule for every numeric comparison:

```
counts, colours, shapes, timings       0 difference, exact
numeric plot values                    |a-b| <= 1e-9 * max(1,|a|,|b|)
anything outside that                  a defect, not a tolerance question
```

Device pixel ratio: the canvas backing store is `css_size × devicePixelRatio`,
and the context is scaled by the same factor. Anything else changes every
apparent size.

---

## 3. Full inventory — what has to exist

### 3.0 Pages — measured route inventory

Taken from the running server (`serve.js`, 3,232 lines) and the live app. These
six page surfaces exist; each must exist in the new application and return the
same content shape.

```
/                             302 -> /www.tradingview.com/chart/j3mUKCaZ/
/www.tradingview.com/chart/<uid>/        chart page (HTML surgery target)
/chart/<uid>/                            same page, short path
/chart/<uid>/json/                       saved layout chart state, 404 for unknown
/my-charts/                              my charts list page
/terminal/...                            terminal-era rewrite prefix, still reachable
/pine-facade.tradingview.com/pine-facade/  script + source + versions
```

The chart page is a JS shell: the HTML carries the mount points, and the
application is assembled at runtime. So page parity is not "same HTML bytes";
it is §2 dimensions 1–7 on the rendered result.

Everything else that has to exist is a control, panel, dialog or route, listed
below and in §8.1.

### 3.1 The frame (measured at 1000x700)

```
body                        1000 x 700
layout__area--topleft         52 x  38   at (0,0)
layout__area--top            948 x  38   at (52,0)
layout__area--left            52 x 658   at (0,42)
layout__area--center         895 x 616   at (56,42)
  chart-container            895 x 577
  chart-toolbar              895 x  39   at (56,619)
layout__area--right           45 x 658   at (955,42)
layout__area--bottom         895 x  38   at (56,662)
gutter                         4 px
```

Inside the chart container:

```
pane canvas       833 x 591
price axis         62 x 591
time axis         833 x  28
legend row        821 x  24  at (60,46)
```

### 3.2 Main toolbar — 24 controls, every one 38 px tall

```
symbol search 128x28 (text "XLM/USD")   data type 32x28    compare 38x38
intervals 1m 31x38 · 5m 31x38 · 1h 27x38 · D 21x38 · menu 24x38
chart style 38x38    indicators 109x38 (or 38x38 collapsed)
favourite indicators 24x38   create alert 78x38   bar replay 88x38
undo 38x38   redo 38x38   layout setup 38x38   save state 72x38
manage layouts 24x38   layout tab 28x38   quick search 38x38
settings 38x38   fullscreen 38x38   snapshot 38x38   account 52x38
```

Arithmetic, stated because it does not close and must not be "fixed" by a
designer: these widths sum to 1,002 px with indicators collapsed and 1,073 px
with the 109 px label, against a 948 px toolbar. So at 1000 px viewport **not
every control is visible** — this list is the union across viewports, and the
visibility mask per viewport is measured by the rig in P0. Never widen or drop a
control to make the sum fit.

Each has a popup. Each popup is part of the required surface.

### 3.3 Left drawing rail — 8 groups, 74 tools

```
linetool-group-cursors                     Cross              "Cursors"
linetool-group-trend-line                  Trendline          "Trend tools"
linetool-group-gann-and-fibonacci          Fib retracement    "Gann and Fibonacci tools"
linetool-group-patterns                    XABCD pattern      "Patterns"
linetool-group-prediction-and-measurement  Long position      "Forecasting and measurement tools"
linetool-group-geometric-shapes            Brush              "Geometric shapes"
linetool-group-annotation                  Text               "Annotation tools"
linetool-group-font-icons                  icon set           "Font icons"
```

Group button 52x38; a second 11x34 arrow target at x=41 opens the group menu.

The 74 tools, by group, with the property model extracted from each chunk:
`vendor/tools.md`. Every one must draw, edit, move, delete, lock, hide, group,
copy, paste, template and alert.

### 3.4 Right widgetbar — 7 buttons, 44x44, pitch 46

```
"Watchlist, details, and news"
"Alerts"                        badge with count
"Object tree and data window"
"Screeners"
"Pine Editor"
"Products"
"Help"
```

### 3.5 Bottom panel

```
tab bar 817x38 · tab 205x38 · tab menu 22x22
"Open panel" 38x38 · "Maximize panel" 38x38 · resize handle 895x7
```

### 3.6 Chart overlays

```
legend row 24 px: symbol button, interval button, flag 28x24, more 28x24,
                  OHLC values, volume
price axis:       ticks 11 px + 0.4 letter-spacing, last-price pill, alert pills
                  auto-scale 20x22 at (898,607), log-scale 20x22 at (922,607)
zoom controls:    zoom out 24x24 (396,535) · zoom in (428,535)
                  scroll left (468,535) · right (500,535) · reset (540,535)
                  latest bar (845,535)
chart toolbar:    date-ranges-menu 107x38 · 9 presets 28-37x38 · go-to 38x38
                  timezone 111x38
floating toolbar: 35 px high, 12 widgets 35x35, drag handle 22x35
```

### 3.7 Dialogs that are mandatory — 25, out of 218 measured

```
chart properties · symbol settings · price/time scale · alerts · change interval
custom interval · date range · go to · study search · study settings · templates
object tree · line tool settings · compare symbols · chart export · data export
create/rename/delete layout · replay properties · replay ending · hotkeys
account settings · change password · pine script properties · save/publish script
```

### 3.8 Panels

```
watchlist   lists, sections, columns, colours, drag reorder, mini sparkline
data window live values per visible plot
object tree all drawings and studies, visibility, lock, z-order, drag reorder
alerts      list, edit, trigger history
screener    filter table, virtual rows
news        symbol news feed
pine editor code, console, run, save, versions
```

### 3.9 States that must look and behave the same

```
loading bars          skeleton/placeholder exactly as today
streaming             "streaming" status, live tail
reconnecting          status text, retry timing
replay active         selected point, step controls, countdown, ending dialog
error                 message text, position, dismissal
empty                 empty watchlist, no studies, no alerts
offline               server unreachable state
```

---

## 4. Technology mapping — every component

### 4.1 What the application is written in today (measured)

```
chrome        React 18.2.0 + CSS modules (hashed class names), webpack 5
chart         Canvas 2D immediate mode; 7 canvases per screen, all 2d
              (webgl false, webgpu false)
engine        hand-written JavaScript, 10,625 lines, no framework
compiler      hand-written JS string rewriting (Pine v4 -> v5)
editor        Monaco, 7.86 MB, 10 chunks
worker        Web Worker + postMessage
bundles       2,575 unique chunks, 94 MB JS, 5.45 MB CSS
page          2,067 DOM nodes, 294 stylesheets, 1,908 CSS custom properties
```

### 4.2 What replaces each layer in Rust

| layer | today | Rust | why |
|---|---|---|---|
| component shell | React 18.2 + CSS modules | **Dioxus 0.7.10** + our CSS from tokens | DOM controls; CSS is the geometry; no SSR needed |
| chart drawing logic | JS over Canvas 2D | **bt-chart** (pure Rust) | one crate, no framework, testable |
| candle/fill raster | Canvas 2D | **tiny-skia** | rects identical in any rasteriser; no JS bridge |
| text/dash/curve raster | Canvas 2D | **canvas 2D via web-sys** | only the original rasteriser is exact |
| overflow path if slow | — | **wgpu 26** for the layer that measured slow | GPU only where proven needed |
| geometry maths | JS | **kurbo** | curves, flattening, hit distance |
| stroke tessellation | JS | **lyon** | joins/caps identical to canvas stroke |
| hit testing | JS linear scans | **rstar** | thousands of anchors per mouse move |
| colour maths | JS | **palette** | same alpha compositing |
| engine | hand-written JS | **bt-pine**: `logos` + hand parser + `bumpalo` + `wide` | DFA lexer, controlled errors, SIMD ta |
| engine host | Web Worker | **bt-pine-wasm** in a Worker, same messages | contract preserved |
| editor | Monaco | **Monaco embedded** behind `PineEditorHost` | no Rust equivalent; isolated |
| HTTP | Node `http` | **axum 0.8 + tokio** | typed routes, WS, SSE |
| storage | SQLite via Node | **rusqlite** + r2d2 | same file, same schema |
| bundling | webpack 5 | **cargo + dx build + wasm-opt + lightningcss** | one wasm, one CSS |
| patching vendor | `patches.js`, 962 lines | deleted | code is ours |

### 4.3 Component table (condensed; full version in the handoff)

| component | today | Rust |
|---|---|---|
| toolbars, rails, buttons | React components | Dioxus + `bt-ui` |
| dialogs, menus, tooltips | React portals | Dioxus + `bt-ui` on native `<dialog>` |
| watchlist, data window, object tree | React tables | Dioxus + `bt-ui::Table/Tree` |
| legend row, study rows | React DOM | Dioxus DOM |
| candles, grid, volume | Canvas 2D | tiny-skia |
| axes, ticks, crosshair, drawings | Canvas 2D | tiny-skia + canvas 2D text |
| price/alert pills | Canvas 2D | tiny-skia + canvas 2D text |
| watermark | Canvas 2D | tiny-skia image |
| pane splitters | DOM drag | Dioxus pointer |
| pine editor | Monaco | Monaco behind host |
| tree of all 74 tools | 144 chunks | `bt-chart::tools` registry |

---

## 5. Exact constants (copy, never retype from memory)

### 5.1 Colour — shell

```
body bg                #1a1020
chart page bg          #281732
bg primary             #211428
bg secondary           #1a1020
border                 #321d3e
divider                #3f254d
border table           #281732
text primary           #e0d5e5
text secondary         #8a6f97
text tertiary          #9c83a7
brand                  #7c5cff
brand hover            #6a49f0
brand active           #583ad6
selection bg           #3a2b7a
glass primary          #160f1ed9
glass secondary        #160f1ebf
```

Purple ramp:

```
50 #faf7fb   100 #f4eef6   150 #ece4ef   200 #e0d5e5
300 #c0adc8  400 #9c83a7   450 #8a6f97   550 #735a82
700 #3f254d  750 #321d3e   800 #281732   850 #211428   900 #1a1020
```

### 5.2 Colour — chart canvas

```
up candles            #089981
down candles          #f23645
candle border         #378658
wick                  #737375
grid                  rgba(242,242,242,.2)
crosshair             #9c9c9c
pane background       #0f0f0f
volume up             rgba(8,153,129,.5)
volume down           rgba(242,54,69,.5)
```

Full token sets: `vendor/tokens-shell.md` (936) and `vendor/tokens-chart.md` (953).

### 5.3 Typography

```
UI stack    -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif
display     EuclidCircularSemibold 48/56 600
mono        monospace
sizes       11 (axis, letter-spacing .4px) · 12 · 13 (13/18) · 14 (14/32)
            16 · 18 · 24 · 48
features    font-feature-settings: "tnum" 1, "lnum" 1   — everywhere
```

### 5.4 Geometry

```
toolbar button        38 x 38      rail button 52 x 38 (left) / 44 x 44 (right)
checkbox              18 x 18 r3   input height 32
radius                4 controls · 6 widgets · 10 panels
gutter                4
dialog section header 48
body min width        320
html, body            height 100%, overflow hidden
```

---

## 6. Renderer contract (`bt-chart`)

### 6.1 Layers per frame

```
1  background + pane fill
2  grid
3  candles / bars / line / area / volume / studies
4  drawings (74 tools)
5  text: axes, legend values, price pills, study values, watermark
6  overlays: crosshair, selection handles, measurement, replay point
```

Layers 1–4 and 6: tiny-skia into the frame bitmap.
Layer 5: canvas 2D `fillText` on the same canvas.
One composite per frame; dirty-rect updates only.

### 6.2 Coordinate maths — single source of truth

```
x = (i - left_index) * bar_spacing + pane.left + right_offset
y = pane.bottom - (p - min) / (max - min) * pane.height              (linear)
y = pane.bottom - (ln p - ln min) / (ln max - ln min) * pane.height  (log)
```

These two functions are used by candles, grid, axes, crosshair, drawings,
measurement and hit-testing. A second copy anywhere is a defect.

### 6.3 Drawings

```
Drawing { id, tool, z, points: Vec<Anchor>, props, state }
Anchor  { bar_index | timestamp, price, snap: None | OHLC | Grid }
```

Per-tool property keys: `vendor/tools.md`. The property editor, floating toolbar
and templates are generated from those keys.

### 6.4 Text metrics

Text width is measured with the real font at runtime, then used for layout.
Never estimated, never padded by eye. Axis labels use 11 px with 0.4 px letter
spacing, exactly as today.

### 6.5 Performance targets

```
5,000 candles      60 fps
100,000 bars       scroll without allocation per frame
5,000 drawings     hit test < 0.5 ms
symbol change      < 250 ms to first paint from local store
```

---

## 7. Engine contract (`bt-pine`)

```
lexer      logos
parser     hand-written recursive descent
AST        bumpalo arena
compiler   AST -> IR (bytecode), series slots, call sites
runtime    VM, per-bar execution, checkpoints every 32 bars
ta         wide (SIMD) over columns
language   Pine v5/v6: var/varip, tuples, UDTs, enums, methods, imports,
           switch, loops, arrays, matrices, maps, request.security,
           drawings, full plot family, strategy broker, alerts
host       wasm worker, message shapes unchanged
```

Worker protocol (must not change):

```
in   {t:'open'|'feed'|'restart'|'close'|'stats'}
out  {t:'rows'|'error'|'restart'|'stats'}
```

Acceptance: differential test against the current JS engine on all 166 saved
indicators and every user script — plots, colours, shapes, orders, errors —
zero differences. Only then may the JS engine be deleted.

---

## 8. Server and data contract

### 8.1 Routes (all families must answer with the same shapes)

```
A  page + static      / · /chart/<uid>/ · /chart/<uid>/json/ · /<host>/... · /terminal/...
B  bar data           /api/local/bars · tick · engine · study-cache
C  cloud API          /api/cloud/v1/*  auth, resources, scripts, drawings, blobs
D  persistence        /savesettings/ · /snapshot/ · /x/<id>/ · /charts-storage/* ·
                      /drawing-templates/* · /themes/ · /api/v1/study-templates ·
                      /api/v1/charts/save|count|delete|clone · /my-charts/
E  pine               /pine-facade/* · registry.json · src/<slug>.pine
F  emulated upstream  /pricealerts/* · /scanner/* · /screener-* · /news-mediator/* ·
                      /notifications*/news/channel (SSE) · /economic-calendar/* ·
                      /s3-symbol-logo/* · /telemetry/* · /snowplow-pixel/* ·
                      /crud-storage/* · /textnotes/* · /pro-plans/* · /quote_token/ ·
                      /tvcoins/* · /__ss/*
G  uploads            /charts/uploads/generate-link/ · /chart-images/* · /x/<id>/
```

### 8.2 Nine behaviours that are bugs if missed

```
1  traversal guard after decodeURIComponent, compare with separator
2  stub handlers drain the request body
3  SSE ends on response close, not request close
4  multipart hand-parsed: boundary, .gz field names, binary slice
5  upstream missing: 502 JSON or captured fixture, never a hang
6  pricealerts replies raw {s,id,r}; numeric ids on delete
7  storage writes are deltas; null deletes
8  mirrored bytes: no gzip, no range, no conditional GET
9  store-served loads swallow the feed's duplicate 2+2 replies for 15 s
```

### 8.3 Socket protocol

```
client -> server   resolve_symbol, create_series, modify_series, remove_series,
                   request_more_data, request_more_tickmarks, create_study,
                   remove_study, get_first_bar_time, pointsets, replay_*
server -> client   symbol_resolved, series_loading, timescale_update, du,
                   series_completed, timescale_completed, series_error,
                   critical_error, replay_ok, replay_point, replay_error,
                   replay_resolutions, replay_data_end
```

Replay reply order is contractual:

```
add_series      replay_ok -> replay_resolutions[res,"1S"]   (no bars)
reset           replay_ok -> replay_point -> reload paints window
step            replay_ok -> (replay_point) -> one-bar du
end             replay_ok -> replay_data_end
stop            replay_ok
delete_session  no reply -> live repaint completes "streaming"
```

### 8.4 Data invariants

```
bars keyed (symbol, tf, t); t = bar open in Unix seconds; unique, ascending
fold is path-pinned, two functions, both required (builder-answers §9):
  fold_time  bucket floor(t/60n); 1D UTC; 1W ISO Monday; 1M month;
             emitted t = bucket floor; store read paths
  fold_index group floor(i/n) over base array; emitted t = first base bar's t;
             live wire (tv-agg custom resolution + bar rewrite)
aggregate O first, H max, L min, C last, V sum (identical in both folds)
the two folds diverge on offset t0 and on market gaps: 20/20 intraday pairs
  diverge on the fixtures; a build where they agree everywhere dropped one
nodes carry t (turnaround) and ns; top-level t/t_ms
lbs.bar_close_time = last.t + period
one replay per connection; a new add supersedes
replay-owned series: no bar with t > point; live du deleted
intraday replay uses the deeper INV* twin
```

### 8.5 Storage

```
11 tables: users, sessions, resources, scripts, script_versions, drawings,
blobs, bars, bar_meta, study_cache, schema_meta
WAL on, FK on, single writer, BEGIN IMMEDIATE
60,156 bars, 19 symbols, quick_check = ok
```

---

## 9. Verification protocol — how "exact" is proven

### 9.1 Rig

`tools/parity/` — browser control over CDP, no new dependencies:

```
shot.mjs     screenshot at fixed viewport, DPR, locale en-US, timezone UTC
probe.mjs    layout dump: tag, class, id, label, rect, computed style
trace.mjs    scripted clicks/keys/wheel, records socket frames
diff.mjs     pixel diff, returns changed rectangles
tokens.mjs   compares computed custom properties
```

### 9.2 Procedure, per screen

```
1  open reference application, set symbol/interval/viewport/timezone/locale
2  shot reference.png, probe reference.json, trace reference.frames
3  do the same on the new application
4  diff geometry, labels, tokens, pixels, frames, timings
5  record the six numbers
```

### 9.3 Report format (this is the only accepted evidence)

```
screen     chart page, 1280x720, INV1122657:XLM/USD 5m, dark
geometry   boxes 412   mismatched 0
labels     labels 187  mismatched 0
tokens     rows 1889  mismatched 0
pixels     differing 0 boxes []
messages   frames 91   sequence equal
timing     animations 4  tooltip 1  debounce 2  mismatched 0
```

A statement like "it should look the same" is not evidence and is rejected.
The token line is 1,889 declared rows (936 shell + 953 chart), not 936.

### 9.4 Data parity

```
fold_time (store reads) vs JS      0 ulp on 60,156 bars
fold_index (live wire) vs JS       identical emitted t and OHLCV on every captured
                                   intraday series, gap-bearing included
fold cross-check                   the two folds diverge where the fixtures diverge
                                   (20/20 intraday pairs) — agreement everywhere is
                                   a defect, see builder-answers §9
replay window vs probe-inv-replay  byte-identical
study outputs vs current engine      0 difference, all 165 registry indicators
socket trace replay                  identical sequence
re-export of the bar store          7,418,441 bytes, byte-identical (not merely equal)
```

**Re-export bytes.** The bar store re-exports as NDJSON and the byte count is a
gate, so every formatting decision below is normative, not stylistic:

```
record     one JSON object per line, keys in this order:
           symbol, tf, t, o, h, l, c, v, src
separators compact: "," and ":", no space after either
lines      LF (\n) between records; no trailing newline at end of file
integers   t emitted as a JSON integer, no decimal point
floats     ECMAScript Number::toString, i.e. what JSON.stringify prints:
           shortest round-trip form; integral doubles print 2 not 2.0;
           exponent form is 1e+21 / 1e-7 (sign always present, threshold at
           exponent < -6 or >= 21); negative zero prints 0
encoding   UTF-8, no BOM
```

`serde_json` alone fails this gate: it prints `2.0` for `2.0f64` and `1e21`
without the `+`. The formatter must emit ECMAScript number text (the `ryu-js`
crate does exactly this) on every wire and store path. A serializer that is
"numerically equal" fails P1.

See builder-answers §11 for the normative statement of the same rule.

---

## 10. Phases and gates

```
P0  parity rig              gate: two runs of the same page differ by 0 px; the
                                  unpublished measurements in `2026-12-03-builder-answers.md`
                                  §6 are captured (3 viewports, timings, visibility mask)
P1  bt-core + bt-store      gate: fold_time parity 0 ulp on the store path, and
                                  fold_index identical on the wire path (two
                                  functions, builder-answers §9); replay window
                                  byte-identical
P2  bt-proto + server       gate: page loads through new server, live bars, 0 console
                                  errors, 102 endpoint shapes all answer (83 serve.js
                                  + 14 cloud + 5 symbols), 1,000 sockets
P3  bt-replay               gate: one-take 5m -> 15m -> 60m -> back -> X -> live
P4  bt-pine                 gate: 165 registry indicators + all scripts, 0 difference
P5  bt-chart + shell        gate: pixel diff 0 at 3 viewports; 5,000 candles 60 fps
P6  panels + dialogs        gate: every control in §3 exists, measured sizes equal
P7  features                gate: watchlist, alerts, screener, news parity
P8  trading                 DROPPED. not built. routes answer, no UI.
P9  multi-user              gate: Postgres, S3, CSRF, Secure cookies, rate limits
```

P1–P8 are parity by definition. P9 is the only phase that changes behaviour.

---

## 11. Definition of done

The application is done when, on the reference machine, with the reference data:

```
1  every control in §3 exists, at the measured size, with the measured label
2  every dialog listed in §3.7 opens and behaves identically
3  the chart matches pixel for pixel at 1280x720, 1440x900, 390x844
4  all 74 drawing tools draw, edit and persist identically
5  all 165 registry indicators render identical output
6  replay behaves identically end to end, in one take
7  the socket transcript is identical for the same interactions
8  no vendor byte is served
9  all seven dimensions in §2 report zero
```

---

## Appendix A — documents and artifacts

```
docs/superpowers/specs/
  2026-11-30-build-brief.md              this document (authoritative)
  2026-11-30-component-handoff.md        component detail, tool reasons, repo layout
  2026-11-30-ui-technology-map.md        UI component: now -> Rust, canvas rules
  2026-11-30-rewrite-blueprint.md        stack, phases, dependency lists
  2026-11-30-full-application-contract.md coverage ledger and census
  2026-11-30-full-application-anatomy.md file census
  vendor/
    tokens-shell.md      936 shell tokens with light/dark pairs
    tokens-chart.md      953 chart tokens
    tools.md             74 drawing tools with property keys
    studies.md           265 study ids
    ui-strings.txt       19,549 English labels
    classes.md           component class families
    index.json           every vendor file: path, kind (js/css), bytes — 3,988 rows
  census.md            family assignment for all 3,988 files, 30 families
    census.md            family census
    chunks-named.txt     1,074 named feature chunks
```

## Appendix B — measured reference values

```
viewport tested       1000 x 700
DOM nodes             2,067
stylesheets           294
CSS custom props      1,908
canvases              7, all 2d
toolbar controls      25
drawing groups        8, tools 74
right rail buttons    7
chart toolbar         9 presets + go-to + timezone
```

## Appendix C — the builder's first five actions

```
1  read this document fully, then component-handoff §3 (measured controls)
2  stand up tools/parity and capture reference screenshots of every screen
3  build bt-core fold and prove 0 ulp against the JS fold
4  build the candle renderer and prove 0 pixel diff on a static scene
5  report the five numbers from §9.3 for each screen as it is completed
```

No phase is reported complete without its numbers.