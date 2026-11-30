# Component handoff — every part of the application, and the tool that builds it

Date: 2026-11-30
Scope: front end, chart library, engine and compiler, server, back end, build.
Audience: the person who builds this next, and the person who has to accept it.
Companion documents:

- `2026-11-30-full-application-contract.md` — what exists, measured
- `2026-11-30-rewrite-blueprint.md` — stack, phases, gates
- `vendor/` — the extracted tokens, tools, studies, labels, chunk index

---

## 0. The parity law

The requirement, in the user's words: *"same look, same functionality, exactly
like we didn't change anything — but it's not TradingView's."*

That is a testable statement, so it is written here as a law that every
component below must satisfy.

```
PARITY LAW
1. Same geometry.    Every box, gutter, radius and font size equals the
                     measured value from the running application.
2. Same state machine. Every click produces the same state transition, in the
                     same order, with the same visible result.
3. Same data.        Same bars, same folding boundaries, same replay frames.
4. Different code.   No vendor file is shipped. No vendor CSS is linked.
                     No vendor JS is executed. The bytes are ours.
```

Two of those four can be proven by machine, and are:

```
geometry   screenshot diff, same viewport, same data, same time
state      scripted interaction trace, before and after, compared step by step
data       byte compare of frames emitted by both implementations
code       grep: no file under static.tradingview.com or terminal/ is served
```

The one thing that cannot be proven by machine is "does it feel the same". That
is the user's acceptance, and it is accepted or rejected on a side-by-side
screenshot, not on an argument.

### Why the vendor code cannot simply be reused

Three independent blockers, any one of which is fatal:

```
licence      the charting library and the site bundles are not ours to ship
minification 94 MB of minified webpack output, no source, no types, no licence header
coupling     every chunk resolves through the vendor module registry; taking one
             file means taking the registry, then the runtime, then everything
```

So parity is achieved by rebuilding components against measured contracts, not
by copying. That is why the token dump, the tool property keys and the label
list were extracted first: they *are* the contract.

### What "indistinguishable" means concretely

At the end of P5, with the same symbol, interval, viewport, theme and bar data,
these must be true:

```
pixel diff vs today's page        0 pixels outside anti-aliased edges at 1280x720
label text                        identical, from the same 19,549-string set
control geometry                  identical to ±0 px (measured table in §3)
interaction order                 identical message sequence on the socket
colour                            identical hex values, from the same tokens
font                              identical family, size, weight, letter-spacing
animation timing                  identical durations and easings
```

Anything less is a difference the user will see.

---

## 1. The measurement rig — the tool that decides acceptance

Before any component, there must be a machine that can say "same" or "not
same". Without it, every claim in this document is an opinion.

### 1.1 What it does

```
shot <url> <out.png>            deterministic screenshot at a fixed viewport and DPR
probe <url>                     layout dump: tag, class, id, label, rect, computed style
trace <url> <script>            scripted clicks/keys, recorded socket messages
tokendiff                       compare computed custom properties between two pages
framediff <old.png> <new.png>   pixel diff, report bounding boxes of differences
```

### 1.2 How it is built

| part | tool | why |
|---|---|---|
| browser control | Chrome DevTools Protocol over WebSocket | the app already ships `tools/cdp-*.mjs`; no new dependency, no Playwright install |
| screenshot | `Page.captureScreenshot`, `deviceScaleFactor=1`, fixed 1280x720 / 1440x900 / 390x844 | deterministic pixels |
| layout probe | `Runtime.evaluate` returning `getBoundingClientRect` + `getComputedStyle` per node | this is how §3 numbers were obtained |
| pixel diff | `pixelmatch`-style comparison in Rust or Node | bounded output: changed rectangles, not a 4 MB bitmap |
| socket trace | `Network.webSocketFrameSent/Received` | proves state-machine parity, not just visual |
| determinism | freeze `Date.now`, pin locale to `en-US`, pin timezone to `UTC` | removes flake |

### 1.3 Deliverable

`tools/parity/` with a `run.mjs` that, given two URLs, prints:

```
geometry   boxes compared 412   mismatched 0
labels     labels compared 187  mismatched 0
tokens     props compared 936   mismatched 0
pixels     differing pixels 0   bounding boxes []
messages   frames compared 91   sequence equal
```

**Pass test:** that output, pasted, is the acceptance evidence. Not a sentence.

---

## 2. System map

### 2.1 Processes

```
┌──────────────────────────────────────────── browser ────────────────────────────────────────────┐
│  apps/web  (Dioxus, wasm)                                                                       │
│    shell: toolbar, rails, panels, dialogs, watchlist, pine editor                                │
│    bt-chart (wasm): tiny-skia rects + canvas 2D text, one canvas per frame                       │
│    bt-pine-wasm (web worker): indicator execution, postMessage contract                          │
│         │ one WebSocket per chart                    │ fetch: bars, layouts, scripts, alerts     │
└─────────┼───────────────────────────────────────────────────────────────┼────────────────────────┘
          │ ws://…/ws   ~m~ framed JSON                                  │ https://…/api/…
┌─────────▼───────────────────────────────────────────────────────────────▼────────────────────────┐
│  apps/server (axum, tokio)                                                                       │
│    route families A–G (§7)   auth   static   SSE   uploads   upstream proxy                       │
│    bt-proto: message types + framing        bt-replay: state machine                              │
│         │                                                                                        │
│         ├── bt-feeds ──► upstream TV feed (ws) + investing (https) + open interest (https)        │
│         └── bt-store ──► SQLite: bars, users, scripts, drawings, study cache, blobs                │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 Crates and what each owns

```
crates/bt-core        bars, resolution plan, folding, changesets, marks     no I/O, no framework
crates/bt-proto       wire types, ~m~ framing, version stamps               no I/O
crates/bt-store       SQLite schema, repositories, migrations               no HTTP
crates/bt-feeds       feed trait + tv / investing / open-interest           no HTTP server
crates/bt-replay      replay state machine                                  no I/O
crates/bt-pine        lexer, parser, IR, VM, ta, matrix, strategy           no I/O
crates/bt-chart       renderer, drawing model, study rendering              no framework types
crates/bt-ui          design tokens, control primitives, icon set           no chart knowledge
crates/bt-pine-wasm   wasm-bindgen façade over bt-pine                      no DOM except postMessage
apps/server           axum binary, wires bt-* together
apps/web              Dioxus binary (wasm), wires bt-chart + bt-pine-wasm
```

Hard rule, restated because it protects the whole plan: **no framework type
crosses into `bt-core`, `bt-proto`, `bt-chart`, `bt-pine`.** If Dioxus is
replaced in two years, those crates do not change.

### 2.3 Dependency direction

```
bt-core ◄── bt-store ◄── bt-feeds        (data flows one way)
   ▲           ▲
   │           └──── bt-replay
   └── bt-proto ──► apps/server
   └── bt-chart (depends on bt-core only)
   └── bt-pine  (depends on bt-core only)
```

No cycles. `bt-chart` cannot call the network; `bt-pine` cannot call the
renderer. Data arrives as values, never as callbacks into a framework.

---

## 3. Front end — the shell

Everything in this section was measured on the running application at
`127.0.0.1:8289/chart/j3mUKCaZ/` in a 1000x700 viewport, by walking the DOM and
reading `getBoundingClientRect`. Those numbers are the acceptance values.

### 3.0 The frame, as measured

```
body                        1000 x 700
.panel-*                    1000 x 700   radius, neutral border
.layout__area--topleft        52 x  38   at (0,0)
.layout__area--top           948 x  38   at (52,0)
.layout__area--left           52 x 658   at (0,42)
.layout__area--center        895 x 616   at (56,42)
  .chart-container           895 x 577
  .chart-toolbar             895 x  39   at (56,619)
.layout__area--right          45 x 658   at (955,42)
.layout__area--bottom        895 x  38   at (56,662)
gutter                        4 px       38+4=42, 52+4=56
```

Reading: a 38 px top strip, a 52 px left rail, a 45 px right rail, a 38 px
bottom strip, 4 px gutters between all of them, chart fills the rest.

| component | what it is | why it exists | built with | why this tool | parity source |
|---|---|---|---|---|---|
| frame + splitters | five layout areas and their resize handles | the product is a chart surrounded by instruments | CSS grid in `apps/web`, `bt-ui::layout` | grid gives exact track sizes; flex would distribute rounding differently | measured boxes above |
| area persistence | remembers pane sizes per layout | users resize once and expect it forever | `localStorage` via `web-sys` + server layout JSON | same storage shape as today, so saved layouts keep working | `charts-storage` layout JSON |
| theme switch | applies token set | purple theme is the product identity | CSS custom properties on `html[data-theme][data-tvtheme]` | the running app already switches this way; changing mechanism changes timing | `theme-purple.css` |

**Pass test:** the five rectangles, at three viewports, differ by 0 px from the
recorded values.

### 3.1 `layout__area--topleft` — account and layout button

```
52 x 38 button
aria-label: "Logged in as local\nActive layout: us30 copy"
```

One button. It opens the account/layout menu: user identity, layout name, save,
rename, delete, share. It is the only surface in the top-left.

| component | what | why | tool | why this tool | parity |
|---|---|---|---|---|---|
| account button | avatar/identity + current layout | single place to know who you are and what layout you are in | Dioxus component + `bt-ui::Button` | must hit 52x38 exactly; a generic button component with a size token gets it | measured label text |
| account menu | popup list | layout management lives here | Dioxus overlay + `bt-ui::Menu` | needs focus trap, escape, click-outside: same behaviours as the vendor menu | `context-menu` chunk |

### 3.2 `layout__area--top` — the main toolbar

Measured children, left to right, at 1000 px width (the collapsible variant
drops text labels below a threshold — both states exist in the running app):

```
symbol search        128 x 28   label "Symbol search"      text "XLM/USD"
switch data type      32 x 28   label "Switch data type"
compare symbols       38 x 38   label "Compare symbols"
interval 1m           31 x 38   label "1 minute"     text "1m"
interval 5m           31 x 38   label "5 minutes"    text "5m"
interval 1h           27 x 38   label "1 hour"       text "1h"
interval D            21 x 38   label "1 day"        text "D"
interval menu         24 x 38   label "Chart interval"
chart style           38 x 38   label "Candles"
indicators           109 x 38   label "Indicators, metrics, and strategies"  text "Indicators"
favorite indicators   24 x 38   label "Favorite indicators and indicators templates"
create alert          78 x 38   label "Create alert"   text "Alert"
bar replay            88 x 38   label "Bar replay"     text "Replay"
undo                  38 x 38   (disabled state measured)
redo                  38 x 38   (disabled state measured)
layout setup          38 x 38   label "Layout setup"
save state            72 x 38   label "All changes saved"  text "us30 copy"
manage layouts        24 x 38   label "Manage layouts"
layout tab            28 x 38   label "us30 copy"   text "U"
quick search          38 x 38   label "Quick search"
settings              38 x 38   label "Settings"
fullscreen            38 x 38   label "Fullscreen mode"
snapshot              38 x 38   label "Take a snapshot"
```

24 controls, every one 38 px tall, every one a separate component with its own
popup. Below the breakpoint the text-bearing buttons collapse to 38 px icon
buttons — that is the second measured state, and it must be reproduced, not
approximated.

| component | what | why | tool | why this tool | parity |
|---|---|---|---|---|---|
| symbol search button | shows current symbol, opens search | primary navigation | Dioxus + `bt-ui::Button`, opens `SearchDialog` | text width drives layout: 128 px measured; must measure text with the same font metrics to get it identical | `symbol-search` chunks, 51 symbol chunks |
| interval buttons | four presets + menu | second most used control | `bt-ui::SegmentedButton` | vendor groups them in one pill with shared borders; a segmented control encodes exactly that | 31/27/21 px measured |
| chart style menu | candles/bars/line/area | changes renderer mode | `bt-ui::IconMenu` + `bt-chart` style enum | the enum is shared with the renderer, so menu and render cannot drift | `series-icons-map` |
| indicators dialog | 265 studies, search, favourites | the reason the product exists | Dioxus dialog + `bt-pine` registry | registry is generated from `vendor/studies.md`; one source of truth | `study-technicals-search-dialog` |
| alert button | creates price alert | user-defined notifications | dialog + `bt-store::alerts` | alert payload shape is contractual (`{s,id,r}`) | `pricealerts` fixtures |
| replay button | enters replay mode | the feature we spent the last sessions on | `bt-replay` + overlay UI | state machine already extracted and tested | `replay-ending-dialog`, protocol doc |
| undo/redo | drawing undo stack | second-most-used keyboard pair | `bt-chart::history` (command stack) | the stack must be shared by all 74 tools, not per-tool | measured disabled state |
| layout setup / save / tabs | layout CRUD | persistence of user work | server layout JSON | delta-merge semantics already implemented today | `charts-storage` |
| settings | chart + symbol settings | overrides and defaults | Dioxus dialog, `bt-ui::Form` | 3 dialogs: chart properties, symbol, scales | `general-chart-properties-dialog` |
| fullscreen | browser fullscreen | trader focus mode | `web-sys Fullscreen` | one API call, no library | measured 38x38 |
| snapshot | PNG of chart | sharing | `canvas.toBlob()` on the same canvas → PNG | must capture exactly what the canvas shows | `chart-screenshot-hint` |

**Pass test:** 24 controls present, each with the measured size, label and
popup; collapsing behaviour reproduced at the breakpoint.

### 3.3 `layout__area--left` — drawing rail

```
52 px wide, 8 groups, each 52 x 38, arrow affordance 11 x 34 at x=41
groups measured in order:
  linetool-group-cursors                     Cross                "Cursors"
  linetool-group-trend-line                  Trendline            "Trend tools"
  linetool-group-gann-and-fibonacci          Fib retracement      "Gann and Fibonacci tools"
  linetool-group-patterns                    XABCD pattern        "Patterns"
  linetool-group-prediction-and-measurement  Long position        "Forecasting and measurement tools"
  linetool-group-geometric-shapes            Brush                "Geometric shapes"
  linetool-group-annotation                  Text                 "Annotation tools"
  linetool-group-font-icons                  (icons)              "Font icons"
```

Seven groups are visible in a 658 px rail, plus the eighth below them: 8 x 38 px
= 304 px, so all eight fit and none scrolls. Vertical pitch between rail buttons
must be read from the rig in P0, not assumed. Each group button
selects its last-used tool and the small arrow opens the group menu — that
two-target pattern is the behaviour to copy, not a dropdown button.

| component | what | why | tool | why this tool | parity |
|---|---|---|---|---|---|
| rail | 8 group buttons + scroll | access to 74 tools without a menu tree | `bt-ui::Rail`, `bt-chart::tools` registry | one registry drives rail, menus, hotkeys and renderer | measured 52x38, 8 groups |
| group menu | list of tools in group | discovery | `bt-ui::Menu` with icon grid | vendor shows icon+label rows; grid must match | `drawing-toolbar` chunk |
| cursor modes | cross, dot, arrow | precision of placement | `bt-chart::input::CursorMode` | magnet maths depends on mode | `linetool-group-cursors` |
| magnet toggle | snapping strength | drawings must attach to OHLC | `bt-chart::snap` | snapping uses the same bar index/price mapping as the renderer | vendor magnet enum |

**Pass test:** 74 tools reachable, 8 groups in the measured order, each button
52x38 with an 11 px arrow target.

### 3.4 `layout__area--center` — the chart surface

Measured inside the 895x577 container:

```
canvas #1  833 x 591  aria-label="pane-canvas"          (backing store)
canvas #2  833 x 591  aria-label="Chart for INV1122657:XLM/USD, 5 minutes"
.price-axis-container  62 x 591  at x=889
.time-axis             833 x 28  at y=633
legend row             821 x 24  at (60,46)
```

So: 62 px price axis on the right, 28 px time axis at the bottom, legend
overlaid inside the pane at 4 px inset. Two canvases today (one is the pane
bitmap, one is the composited chart); in the rebuild they become one canvas with
three raster paths: tiny-skia for rects and fills, canvas 2D for text and thin
curves, wgpu only for a layer the pixel diff proves too slow.

| component | what | why | tool | why this tool | parity |
|---|---|---|---|---|---|
| pane canvas | candles, grid, studies, drawings | the product | `tiny-skia` + `bt-chart` | 5,000–100,000 quads; instanced draws; DOM/SVG cannot hit 60 fps | measured 833x591 |
| text layer | axis labels, legend, tooltips | text must be crisp and metric-identical | `canvas 2D` `fillText` via `web-sys` | only the original rasteriser is exact for text; metrics are measured at runtime from the real font, never estimated | font stack from tokens |
| legend | symbol, interval, OHLC, study rows | read values without a cursor | `bt-chart::legend` | must sit at 4 px inset, 24 px row, and hide on narrow panes exactly as today | `legend-view-renderer` |
| crosshair | cursor following price/time | precision entry | `bt-chart::crosshair` | needs axis labels on both scales and magnet modes | `series-chart-crosshair-legend` |
| measurement | drag-to-measure | risk sizing | `bt-chart::measure` | same anchor snapping as drawings | `linetool-group-prediction-and-measurement` |
| zoom/scroll controls | 6 floating buttons 24x24 at y=535 | discoverability | `bt-ui::FloatingButtons` | measured positions: zoom out x=396, zoom in x=428, left x=468, right x=500, reset x=540, latest x=845 | measured |
| pane splitter | drag to add panes | multi-timeframe study | `bt-chart::panes` | pane layout is a tree, not a list | `study-pane-views` |

### 3.5 Price axis

```
62 px wide, full pane height
price-axis__modeButtons  60 x 30 at bottom (two 20 px buttons, 30 px slots)
  "Toggle auto scale"  (activated state measured)
  "Toggle log scale"
```

The axis draws ticks and labels, the last price line, and hosts two mode
buttons at its base.

| component | what | why | tool | why this tool | parity |
|---|---|---|---|---|---|
| tick engine | chooses tick spacing per zoom | readable prices at any range | `bt-chart::scale` (Rust, tested) | tick selection is a pure function: range + height + font metrics → ticks; testable without a GPU | vendor price-scale behaviour, measured at runtime |
| label renderer | draws tick text | — | `canvas 2D` `fillText` via `web-sys` | one text path for the whole chart, Skia AA exact | 11 px, 0.4 px letter-spacing |
| mode buttons | auto/log/percent toggles | analysis idioms | `bt-ui::IconButton` in `bt-chart` overlay | 20x22 measured, 30 px slot | measured |
| price line | last price + background pill | always-on reference | `bt-chart::scale::PriceLine` | pill width depends on text measure | `#089981`/`#f23645` by direction |

**Pass test:** at 5 zoom levels, tick count and label set equal today's.

### 3.6 Time axis

```
833 x 28 at the pane bottom, right-aligned grid cap over the price axis column
```

| component | what | why | tool | why this tool | parity |
|---|---|---|---|---|---|
| bucket chooser | picks second/minute/hour/day labels by zoom | readable dates | `bt-chart::timescale` | uses the same bucket maths as `bt-core` folding, so label boundaries cannot drift from bar boundaries | `bt-core` buckets: intraday floor, 1D UTC, 1W Monday, 1M month |
| session gaps | weekend/holiday compression | candles must not lie about gaps | `bt-core::session` | session calendars are data, not renderer logic | vendor session handling |
| crosshair label | time under cursor | precision | `bt-chart::crosshair` | same text path | measured 28 px strip |

### 3.7 Bottom chart toolbar (`chart-toolbar`, 39 px)

Measured, inside 895 px:

```
"date-ranges-menu"   107 x 38 at x=64
date range presets: 8 buttons, 28-37 px wide, 38 high
  1D/1m, 5D/5m, 1M/30m, 3M/1h, 6M/2h, YTD/1D, 1Y/1D, 5Y/1W, All/1M
"Go to"               38 x 38 at x=336
"Timezone"           111 x 38 at x=947  (right-aligned)
```

| component | what | why | tool | why this tool | parity |
|---|---|---|---|---|---|
| range presets | one click = interval + depth | fastest way to a view | `bt-ui::SegmentedButton` + `bt-core::RangePreset` | preset means "resolution + bar count", which is exactly a `bt-core` query | measured widths |
| go-to dialog | jump to a date | backtesting workflow | Dioxus dialog + `bt-chart::scroll_to_time` | needs calendar input; vendor uses a date picker with the same constraints | `custom-date-range-dialog` |
| timezone menu | display timezone | traders work in exchange time | `bt-ui::Menu` + `time`/`chrono-tz` | timezone database must be complete and stable | measured 111 px |
| status line | connection/stream state | trust | `bt-ui::Status`, fed by socket state | must show reconnecting, delayed, streaming exactly as today | `series_completed` "streaming" |

**Pass test:** 9 presets produce identical bar counts and identical visible
range; timezone list matches; labels match.

### 3.8 `layout__area--right` — widgetbar

```
45 px wide, buttons 44 x 44, vertical pitch 46
measured in order:
  "Watchlist, details, and news"
  "Alerts"                       (badge count 5 measured)
  "Object tree and data window"
  "Screeners"
  "Pine Editor"
  "Products"
  "Help"
```

Each button opens a drawer or dialog. The drawer is a left-side slide-over of
the chart area, not a fixed panel — width is user-resizable.

| component | what | why | tool | why this tool | parity |
|---|---|---|---|---|---|
| widgetbar | 7 buttons | entry to every side feature | `bt-ui::Rail` | 44x44 pitch 46 measured | measured |
| drawer host | one open drawer at a time, resizable | screen budget | `apps/web` layout state | vendor keeps one drawer; two would change chart width | measured |
| badge | alert count | unseen events | `bt-ui::Badge` | count comes from `bt-store::alerts` | measured "5" |

**Pass test:** 7 buttons, correct order, correct labels, badge appears and
clears with the same trigger.

### 3.9 `layout__area--bottom` — bottom panel

```
tabbar 817 x 38
tab "Open Pine Tiles" 205 x 38  +  menu button 22 x 22
right buttons: "Open panel" 38x38, "Maximize panel" 38x38
handle 895 x 7 at the top edge (drag to resize)
```

| component | what | why | tool | why this tool | parity |
|---|---|---|---|---|---|
| tab bar | script/output tabs | run several scripts | `bt-ui::Tabs` | 38 px height, 205 px measured tab | measured |
| panel host | resizable region | editor space | `apps/web` split state | drag handle is 7 px, hit area larger | measured |
| pine editor | Monaco-class editor | Pine must be editable | see §3.14 | — | `monaco-*` 7.86 MB |

### 3.10 Floating toolbar (selection toolbar)

```
35 px high, drag handle 22 px, widgets 35 x 35, 12 widgets measured
positioned above the selected drawing
```

This is the toolbar that appears when a drawing or study row is selected. It is
per-selection, not global, and its contents change with the selected object.

| component | what | why | tool | why this tool | parity |
|---|---|---|---|---|---|
| floating toolbar | context actions for selection | fastest edit path | `bt-ui::FloatingToolbar` + `bt-chart::selection` | must follow selection and clamp to viewport | measured 35/35/22 |
| widget set | colour, width, style, lock, hide, delete, alert, clone, template | per-object actions | `bt-chart::drawings` property model | actions map 1:1 to the property keys extracted per tool (§4.3) | `floating-toolbars` |

### 3.11 Dialogs — 218 measured chunks

The vendor tree contains 218 dialog chunks. They are not all product; the ones
the rebuild must own are the chart-adjacent set:

```
chart properties        general-chart-properties-dialog
symbol settings         symbol-properties / instrument dialog
scales                  price scale, time scale dialogs
alerts                  alerts-widget-dialog, alerts-warning-dialog
intervals               change-interval-dialog, custom-intervals-add-dialog
date range              custom-date-range-dialog
studies                 study-template-dialog, study-inputs / settings
drawings                object-tree-dialog, line tool settings
compare                 add-compare-dialog
export                  chart-export-dialog, data-export-dialog
layouts                 create-layout-dialog, layout rename/delete
replay                  open-replay-properties-dialog, replay-ending-dialog
pine                    pine editor save/publish dialogs, script properties
account                 account-settings-dialog, change-password-dialog
help/shortcuts          hotkeys dialog
```

Plus the TradingView business dialogs (plans, brokers, paywall, contests,
contact-*) which are marked in `vendor/chunks-named.txt` and are not ported.

| component | what | why | tool | why this tool | parity |
|---|---|---|---|---|---|
| dialog primitive | modal, focus trap, escape, backdrop, stacking | every dialog needs identical behaviour | `bt-ui::Dialog` on a native `<dialog>` element | browser handles focus trap and top-layer correctly; a div-based modal reimplements it worse | `ui-kit` dialog chunks |
| form controls | text, number, checkbox, radio, select, colour, date, range | dialogs are forms | `bt-ui::{Input,Checkbox,Select,ColorPicker,DatePicker,Slider}` | each measured: checkbox 18x18 r3, inputs 32 px high, 4 px radius | tokens §3.15 |
| dialog footer | Cancel / OK, right aligned | muscle memory | `bt-ui::DialogFooter` | button order and widths differ per dialog in vendor; template must allow both | measured |
| validation | inline error text | avoid silent failure | `bt-ui::FieldError` | error strings come from the 19,549 label set | `ui-strings.txt` |

### 3.12 Menus, popups, tooltips

```
context-menu, context-menu-renderer, currency-label-menu, alerts-widget-header-dropdown-menu-*,
full-tooltips-popup, chart-floating-tooltip, legend tooltips, 27 popup chunks, 11 tooltip chunks
```

| component | what | why | tool | why this tool | parity |
|---|---|---|---|---|---|
| context menu | right-click on chart, drawing, legend, tab | primary shortcut surface | `bt-ui::ContextMenu` + native popover positioning | must flip when near viewport edge; native `popover` + manual clamp | `context-menu` |
| dropdown menu | header menus | settings | `bt-ui::Menu` | keyboard navigation contract: arrows, home/end, type-ahead | `dropdown` chunks |
| tooltip | delayed hover label | discovery | `bt-ui::Tooltip` | delay, offset and arrow must match; vendor applies `apply-common-tooltip` class globally | `full-tooltips-popup` |
| floating tooltip | chart hints | onboarding | `bt-chart` overlay | anchored to price/time coordinates | `chart-floating-tooltip` |

### 3.13 Panels

| panel | what | why | tool | why this tool | parity |
|---|---|---|---|---|---|
| watchlist | lists, sections, columns, colours, drag reorder, mini charts | symbol triage | `apps/web` panel + `bt-store::watchlists` | row height, column widths and drag preview are visible; encoded from tokens | `watchlist-widget` 157 KB |
| data window | live values for every visible plot | verification | `apps/web` table + `bt-chart::series_values` | values must equal what is drawn, from the same buffer | `data-window-widget` |
| object tree | all drawings/studies, visibility, lock, order | manage clutter | `apps/web` tree + `bt-chart::registry` | tree order equals z-order; vendor allows reorder | `object-tree-panel` |
| alerts panel | list, edit, trigger history | the alert product | `apps/web` + `bt-store::alerts` | reply shapes contractual | `alerts-widget-*` |
| screener | filter symbols by columns | discovery | `apps/web` table + server route F | large table: needs virtualised rows | `screener-dialog` |
| news / ideas | symbol news feed | context | `apps/web` list + route F | envelopes `{items,total,hasMore}` | `news-mediator` fixtures |
| pine editor | code editor, console, save, publish | write indicators | see §3.14 | — | `monaco-*` |
| trading panel | order ticket, positions, account | optional feature family | `crates/bt-trading` (P8) | only if kept | `trading-*` 18 MB |

### 3.14 Pine editor — the one component with no Rust-native replacement

```
measured: monaco-ide family, 10 chunks, 7.86 MB, plus pine-editor 14 chunks
```

Monaco is a mature code editor: syntax highlighting, completions, diagnostics,
multi-cursor, folding. A hand-written Rust editor would take months and still be
worse. Two honest options:

| option | what it costs | what it buys |
|---|---|---|
| embed Monaco | one JS dependency from Microsoft's `monaco-editor` npm package (MIT, ~2 MB), loaded only in the editor route. The 10 captured `monaco-ide` chunks (7.86 MB) are deleted with every other vendor file and never served | identical editing behaviour today, zero porting risk, no N7 violation |
| build a Rust editor | 3–6 months, `ropey` + `syntect` + custom UI | no JS anywhere, weaker editing |

Recommendation: **embed Monaco behind an interface** (`PineEditorHost`), so the
editor can be replaced later without touching the rest. This is the single
place where "all Rust" is traded for "actually shippable", and it is isolated to
one route.

### 3.15 Control library — the tokens that make it look the same

Measured control geometry:

```
top toolbar button          38 x 38
rail button                 52 x 38 (left), 44 x 44 (right)
interval chip               31 / 27 / 21 x 38
checkbox                    18 x 18, radius 3
input height                32
radius                      4 controls, 6 our widgets, 10 panels
gutter                      4
dialog header               48
font sizes                  11 axis, 12, 13 body (13/18), 14 (14/32), 16, 18, 24, 48
font-feature-settings       "tnum" on, "lnum" on — always
```

| control | built with | why |
|---|---|---|
| Button, IconButton, SegmentedButton | `bt-ui` + CSS from tokens | 38 px and 4 px radius are the identity |
| Input, NumberInput, SearchInput | `bt-ui::Input` | 32 px height, 4 px radius, 13/18 text |
| Checkbox, Radio, Switch | `bt-ui` | 18x18 r3; native input + styled pseudo-element keeps a11y |
| Select, Menu, Combobox | `bt-ui` | popover positioning + keyboard |
| Colour picker | `bt-ui::ColorPicker` | drawing colours: swatches, recent, alpha |
| Tabs, Tree, Table (virtual) | `bt-ui` | object tree and screener need virtual rows |
| Tooltip, Badge, Toast, Progress, Splitter | `bt-ui` | small, measured, reused everywhere |

**Why a hand-built control library and not a crate:** every existing Rust UI
component crate (`dioxus-primitives`, `dioxus-components`) ships its own
geometry and its own colour tokens. Both would have to be overridden to match
38/4/13px exactly, which is more work than declaring 20 components once against
our own token file. The tokens are already extracted; the controls are the
thinnest possible layer over them.

### 3.16 Internationalisation

```
19,549 English labels extracted   vendor/ui-strings.txt
plurals present                  "%d day" / "%d days"
placeholders present             {count}, {mdInternalRef1}, {backTick_3}
```

| component | tool | why |
|---|---|---|
| label store | `apps/web` generated from `ui-strings.txt` | one string table, typed keys, no missing-label class of bug |
| plural/number/date format | `icu_plurals` + `icu_datetime` (ICU4X). `fluent` is rejected: no measured property needs it, and ICU4X already carries the CLDR data | the app formats percentages, prices and dates in many places; hand-rolled formatting drifts |
| locale switch | `html[lang]` + store | matches today's behaviour |

### 3.17 Theming

```
shell tokens    936   vendor/tokens-shell.md
chart tokens    953   vendor/tokens-chart.md
override layer  html[data-theme=dark][data-tvtheme]
```

| component | tool | why |
|---|---|---|
| token compiler | `lightningcss` at build time | parses and minifies our token CSS; one artifact, no runtime work |
| theme switch | attribute on `<html>` | same trigger as today, so no flash-of-wrong-theme |
| chart theme | `bt-chart::Theme` struct, built from the same values | the canvas cannot read CSS; the struct is generated from the token file so they cannot drift |

### 3.18 Hotkeys

```
vendor: init-global-alerts-hotkeys, plus per-surface handlers
our keyboard map: undo/redo (Ctrl+Z/Y), delete, escape, arrows (bar step),
  Alt+1..9 (intervals), Ctrl+S (save layout), Shift+click (multi-select),
  Alt+H / Alt+V (horizontal/vertical line), Ctrl+Alt+Z (redo on mac)
```

| component | tool | why |
|---|---|---|
| keymap | `bt-ui::Keymap` + `web-sys KeyboardEvent` | one table drives menus, tooltips and handling; the same table renders the shortcuts dialog |

### 3.19 Pointer model

| gesture | behaviour that must match |
|---|---|
| drag on empty pane | pan (time + price) with inertia off |
| wheel | zoom time axis; shift+wheel pans |
| ctrl+wheel | zoom price axis |
| double click | reset or add pane, per region |
| right click | context menu for the hit object |
| drag handle | resize drawing/scale |
| touch | one finger pan, two finger pinch zoom |

Built with `web-sys` pointer events and a single `bt-chart::input` state machine.
**Browser target only**; no desktop event loop in scope.

### 3.20 Autosave and undo

```
drawings/studies changed  -> 300 ms debounce -> delta PATCH
layout changed            -> same
undo stack                -> 100 steps, memory bounded
```

| component | tool | why |
|---|---|---|
| autosave | `bt-store` delta merge (null deletes) | the current server already expects deltas; snapshots would lose concurrent edits |
| undo/redo | command stack in `bt-chart::history` | every tool mutation is a command; undo is `inverse()`, not a full redraw of stored states |

---

## 4. `bt-chart` — the renderer and drawing engine

This is the 8 MB of vendor code that draws everything, rebuilt as one crate with
no framework dependency. **Target: the browser (wasm).** The crate stays free of
any desktop assumption, so a desktop build is possible later, but it is not in
scope and no work is planned for it.

### 4.1 Render architecture

```
inputs        Bars buffer, Viewport, Theme, Drawings, StudyOutputs, Selection
              |
      ┌───────┴────────┐
      │  layout pass   │  panes -> rects; scales -> price/time mapping; ticks
      └───────┬────────┘
              │
   ┌──────────┴───────────┐
   │  geometry pass       │  candles -> quads; lines -> strips; areas -> triangles
   └──────────┬───────────┘
              │
   ┌──────────┴───────────┐
   │  geometry pass       │  candles -> rects; lines -> paths; areas -> polygons
   └──────────┬───────────┘
              │
   ┌──────────┴───────────┐
   │  raster pass 1       │  tiny-skia: background, grid, candles, volume,
   │                      │  studies, drawings, overlays -> frame bitmap
   │  raster pass 2       │  canvas 2D fillText/stroke: axes, legend, labels,
   │                      │  dashes, thin curves (Skia AA, exact)
   └──────────────────────┘
```

Why two raster passes and not one: rectangles are identical in any rasteriser,
so tiny-skia does them fastest with no JS bridge; text and 1 px curves are only
exact on the browser's own Skia, so they stay on canvas 2D. Both land on the
same canvas in the same frame.

| component | tool | why this tool |
|---|---|---|
| rect raster | `tiny-skia` | axis-aligned rects are identical in any rasteriser, so this does them with no JS bridge and one buffer per frame |
| frame blit | `put_image_data` via `web-sys` | one upload of the tiny-skia `Pixmap` per frame, then canvas 2D text goes straight onto the same canvas |
| optional GPU path | `wgpu 26` | only for a layer the parity rig proves too slow; not part of the default frame |
| shape tessellation | `lyon` | fills and strokes with joins/caps; drawings need arbitrary polylines, arcs, arrows. Hand-rolling is weeks of geometry bugs. |
| curves for drawings | `kurbo` | cubic/quadratic maths, flattening, hit distance — the exact operations drawing tools need |
| text raster | `canvas 2D` via `web-sys` | text stays on the browser's Skia so anti-aliasing and advances are identical by construction |
| text metrics | `canvas 2D` `measureText` | widths measured at runtime from the real font, exactly as today |
| spatial index | `rstar` | hit-testing 10k drawing anchors and 5k candles without a linear scan per mouse move |
| colour maths | `palette` | alpha compositing and the vendor's runtime `generateColor(base, opacity)` behaviour |
| parallel tessellation | `rayon` (native only) | tessellate off-thread on desktop; wasm uses a worker |

### 4.2 Coordinate systems (the thing that must be exact)

```
bar index i  <->  x   x = (i - left_index) * bar_spacing + pane.left + right_offset
price p      <->  y   y = pane.bottom - (p - min) / (max - min) * pane.height      (linear)
                      y = pane.bottom - (log p - log min)/(log max - log min) * h  (log)
```

Both mappings live in `bt-chart::scale` and are the *only* place they exist.
Drawings, crosshair, measurement, hit-testing and axis ticks all call the same
two functions. Any duplicate of this maths is a bug that shows up as "drawings
drift when I zoom".

**Pass test:** a drawing placed at (bar 1200, price 0.4210) lands on the same
pixel as today at 5 zoom levels and 2 scale modes.

### 4.3 Drawings — the 74-tool model

Each tool is a data model, not a drawing routine. Extracted property keys prove
it (`vendor/tools.md`). The shared model:

```
Drawing {
  id, tool, z,
  points: Vec<Anchor>,        // price + bar index, snapped or free
  props: ToolProps,           // typed per tool: colour, width, style, levels, text
  state: { locked, hidden, selected, group }
}
Anchor { time: BarIndex | Timestamp, price: f64, snap: None|OHLC|Grid }
```

| tool group | tools | extra model beyond anchors + style |
|---|---|---|
| cursors | cross, dot, arrow | none (modes, not drawings) |
| trend | trend-line, ray, extended, horizontal, vertical, cross-line, parallel-channel, disjoint-channel, regression-trend, flat-bottom, trend-angle, time-cycles, cyclic-lines, pitchfork | line maths, channel derived offsets |
| gann / fib | 4 gann, 7 fib (retracement, channel, timezone, fan, arcs, circles, spiral, wedge, trend-based ext/time) | coefficient sets, level visibility, per-level text and colour |
| patterns | XABCD, 5-points, bars, head-and-shoulders, triangle, three-drivers | named anchor counts, derived lines |
| prediction / measurement | long/short position, forecast, projection, risk-reward, date/time range, ghost-feed, execution, order | profit/loss boxes, ratios, price labels |
| geometric | brush, highlighter, arc, ellipse, circle, rectangle, rotated-rectangle, path, poly-line, triangle, curve (bezier cubic/quadro), sine-line | tessellation path, smooth flag |
| annotation | text, callout, note, comment, price-note, price-label, arrow markers, flag, signpost, idea, image, table, emoji, sticker, icon, tweet, post | text layout, image blobs, icon atlas lookup |
| volume | volume-profile (fixed + anchored), anchored VWAP | histogram bins, VWAP series |

| component | what | tool | why |
|---|---|---|---|
| tool registry | id, label, icon, group, anchor count, defaults, editor schema | `bt-chart::tools` generated from `vendor/tools.md` | one table drives rail, menus, hotkeys, property editor and render |
| anchor editing | add/move/remove with handles | `bt-chart::drawings::edit` | handle size 6 px, hit radius 8 px measured |
| snapping | to OHLC or grid | `bt-chart::snap` | magnet modes are three distinct behaviours, not one toggle |
| property editor | the dialog per tool | `bt-ui::Form` driven by the editor schema | property names are already known per tool |
| templates | save/apply per tool | `bt-store::drawing_templates` | server route D already exists |
| grouping | multi-select, group move | `bt-chart::selection` | z-order and grouping interact; one registry |
| clipboard | copy/paste across charts | `bt-store` + serde | JSON shape must stay compatible with saved layouts |
| text editor | in-place text on canvas | DOM input overlay positioned over the anchor | canvas cannot host a caret; DOM input is the correct tool |

### 4.4 Studies rendering

The engine emits typed outputs; the renderer must implement every plot family.

```
plot, plotshape, plotchar, plotcandle, plotbar, plotarrow
hline, fill, bgcolor, barcolor
label, line, box, polyline, table, linefill
```

| output | renderer representation | tool |
|---|---|---|
| plot / hline | polyline strip with width/style/colour per point | `lyon` stroke |
| fill / linefill | triangle strip between two plots with alpha | `lyon` fill |
| bgcolor / barcolor | per-bar quad behind candles | tiny-skia `fill_rect` |
| plotshape / plotchar / plotarrow | glyph or icon quad at anchor | vector path + `canvas 2D` text |
| label / line / box / polyline | same drawing model, different owner | `bt-chart::drawings` |
| table | cell grid, text per cell | tiny-skia rects + canvas 2D text |
| volume profile | horizontal bins | geometry pass |

**Pass test:** for the 166 saved indicators, the rendered plot set (type, colour,
point count, y values within 1e-9 relative) equals today's output.

### 4.5 Performance budget (measured targets, not hopes)

```
5,000 candles, 60 fps            < 8 ms per frame, one tiny-skia pass + text pass
100,000 candles scroll           no allocation per frame, ring buffer
5,000 drawings visible           hit-test < 0.5 ms via rstar
axis labels                      60 glyphs per frame, atlas reuse
first paint after symbol change  < 250 ms local store read + first draw
```

Today's JS engine numbers, measured earlier: 5,000-bar store read 0.81 ms,
5m→60m fold 4.13 ms, 286 KB JSON round-trip 0.78 ms. The Rust target is to be
no slower, and the gate is a `criterion` benchmark checked into the repo.

---

## 5. `bt-pine` — the engine and compiler

Pine stays the language. The engine is replaced. This is the largest single
piece of logic in the product: 10,625 lines of JS today, roughly 8,000–9,000
lines of Rust.

### 5.1 Pipeline

```
source
  │  lexer        logos                     tokens with spans, indent/dedent
  │  parser       hand-written recursive descent
  │  AST          bumpalo arena
  │  resolve      names, types, methods, libraries, imports
  │  IR           bytecode-ish ops, series slots, call sites
  │  VM           per-bar execution over the IR
  │  outputs      plots, drawings, strategy orders, alerts, errors, logs
```

| stage | tool | why this tool | why not the alternative |
|---|---|---|---|
| lexer | `logos` | compile-time DFA, zero-copy tokens, fastest generated lexer in Rust | `nom`/`pest` combine lexing and parsing badly for indentation-sensitive languages; `chumsky` is fine but slower and its error model fights Pine's |
| parser | hand-written | Pine's precedence, line continuation, indentation and error messages need exact control; the parser is not the bottleneck | `chumsky`/`lalrpop` generate parsers whose errors we cannot phrase the way Pine does |
| AST arena | `bumpalo` | one allocation per parse, freed at once; AST nodes are never mutated after parse | `Box`-per-node costs allocations and cache misses on every script load |
| small collections | `smallvec` | most parameter lists and call sites have ≤ 8 entries | `Vec` heap-allocates on every node |
| hash maps | `rustc-hash` | series and symbol lookup in hot loops | SipHash is DoS-safe and 2–4x slower; inputs are not adversarial |
| SIMD ta | `wide` | SMA/EMA/RSI/ATR over columns: 4–8x on rolling windows | `std::simd` is nightly-only; `packed_simd` is unmaintained |
| worker bridge | `wasm-bindgen` | the worker contract is `postMessage`; bindings must be thin | `gloo-worker` adds an abstraction we do not need and would change the message shapes |
| native compute | plain Rust + `rayon` | server-side batch runs (backtests) | — |

### 5.2 Language surface that must be implemented

Extracted from the running engine, one line each, with status to reach:

```
v5/v6 syntax            full
var / varip             full
tuples                  full
user types (type)       full
enums                   full
user methods            full
import / libraries      full (local library registry)
switch                  full
for / for..in / while   full
arrays                  full
matrices                full (incl. eigen, pinv)
maps                    full
request.security        full: lower tf, higher tf, cross-symbol, gaps
request.security_lower_tf full
drawings                label, line, box, polyline, table, linefill
plot family             all 8 forms
strategy.*              broker emulator: orders, fills, commissions, slippage, limits
alerts                  alertcondition, alert()
math/str/array/matrix   full stdlib
```

### 5.3 Execution model

```
ScriptRunner
  compiled program + bar array + inputs + config
  execBar(i)                run body once for bar i
  onTick(price)             intrabar update without committing new bar
  truncate(bar_count)       replay backstep: restore checkpoint, replay to n
  outputs()                 current plot/drawing/strategy state
  inputSpecs()              generated input schema for the settings dialog
```

| concern | design | why |
|---|---|---|
| series storage | typed slots, one `Vec<f64>` per series per call site | cache-friendly, no boxing, no hash lookup per access |
| call-site isolation | per-site state (`nSites` today) | two `ta.sma(close,14)` must not share state |
| checkpoints | every 32 bars, full snapshot of mutable state | else every replay step is O(n); the JS engine already does this |
| truncate | restore + replay ≤ 32 bars | O(K), not O(n) |
| intrabar | recompute last bar only | live tick performance |
| errors | Pine-style messages with line/column, non-fatal where Pine allows | users write broken scripts constantly |
| determinism | no float reordering, no parallel per-bar execution | differential test requires bit-identical output |

### 5.4 Worker protocol (must not change shape)

```
chart -> worker   {t:'open', id, source, inputs, config}
                  {t:'feed', id, bars, last_bar_only}
                  {t:'restart', id, bars}
                  {t:'close', id}
                  {t:'stats'}
worker -> chart   {t:'rows', id, bars: n, plots, drawings, alerts, strategy}
                  {t:'error', id, message, line, col}
                  {t:'restart', id, n}
                  {t:'stats', ...}
```

| component | tool | why |
|---|---|---|
| wasm module | `bt-pine-wasm` compiled with `wasm-bindgen`, packed with `wasm-opt -O3` | the browser worker loads one `.wasm`, not 12k lines of JS |
| worker host | dedicated `Worker` via `web-sys` | keeps the chart thread at 60 fps while a script computes |
| transfer | structured clone of typed arrays | zero-copy for bar buffers where the API allows |

**Pass test:** the differential harness runs all 165 registry indicators and every saved
user script, bar by bar, comparing plots, drawings, orders and errors to 1e-9
(and exact match on colours, shapes and counts). Zero diff before PineTS is
deleted.

---

## 6. The library layer — API parity without the vendor library

Today the page talks to a library object that owns the chart. In the rebuild the
same surface exists, implemented by us, because saved layouts, scripts and
integrations call it.

### 6.1 Public surface to implement

```
createWidget(options) -> widget
  widget.onChartReady(cb)
  widget.chart() -> IChartWidgetApi
  widget.activeChart()
  widget.remove()
  widget.save(cb) / load(state)
  widget.setSymbol / setResolution / setVisibleRange
  widget.changeTheme / applyOverrides / applyStudiesOverrides
  widget.takeScreenshot()
  widget.subscribe('drawing_event'|'study_event'|'click'|'crosshair_moved')
  widget.createButton() / createDropdown()
  widget.getIntervals() / getTimezones()

IChartWidgetApi
  getSeries() / getAllSeries() / getStudyById()
  createStudy / removeStudy / getIndicators()
  createShape / createMultipointShape / removeAllShapes
  getAllShapes / getShapeById / selectLineTool
  setVisibleRange / getVisibleRange / scrollToPosition
  setChartType / setTimezone / getTimezone
  executeActionById / getCheckableActionState
  onDataLoaded / onSymbolChanged / onIntervalChanged / onVisibleRangeChanged
  exportData / resetData / isReady
```

| component | tool | why |
|---|---|---|
| widget object | `bt-widget` crate over `bt-chart` + `bt-proto` | one owner of chart state; the shell is a client of it, not a co-owner |
| event bus | `tokio::sync::broadcast` server-side, signals client-side | multiple panels subscribe to one stream |
| overrides | typed property maps generated from the same token list | `overrides` must accept the same keys saved in existing layouts |
| serialise/restore | serde + the layout JSON shape already in use | saved charts must load unchanged |

### 6.2 Datafeed contract

```
onReady(cb)
resolveSymbol(symbol, onResolve, onError)
getBars(symbolInfo, resolution, periodParams, onHistory, onError)
subscribeBars(symbolInfo, resolution, onRealtime, listenerId, resetCache)
unsubscribeBars(listenerId)
getMarks / getTimescaleMarks / getServerTime / searchSymbols
subscribeQuotes / unsubscribeQuotes
```

Our server replaces this with the `~m~` socket protocol we already own
(`create_series`, `timescale_update`, `du`, `series_completed`, replay family).
Both exist: the datafeed adapter is the compatibility path for third-party
widgets, the socket is the product path.

**Pass test:** an existing saved layout, loaded into the new shell, produces the
same series, studies, drawings and viewport as today.

---

## 7. `apps/server` — the HTTP and socket server

Today: `serve.js` 3,232 lines, 83 pathname surfaces, hand-rolled multipart, HTML surgery,
SSE, upstream proxying. Rebuilt on axum with the same observable behaviour.

### 7.1 Middleware stack, in order

```
1  TraceLayer            request span, latency, status
2  TimeoutLayer          30 s default, 0 for SSE
3  RequestBodyLimit      64 MB for uploads, 1 MB default
4  CompressionLayer      DISABLED for mirrored vendor bytes (identity only)
5  CorsLayer             permissive on /api/local, locked on /api/cloud
6  CookieJar             session read/write
7  SessionLayer          owner resolution, 401 in real mode
8  GovernorLayer         login/signup only
9  router
```

| component | tool | why this tool | why not the alternative |
|---|---|---|---|
| HTTP server | `axum 0.8` | tower ecosystem, typed extractors, first-class WS/SSE, shares types with the rest of the workspace | `actix-web` is ~10% faster on synthetic rps and materially harder to compose; `poem`/`warp` have smaller ecosystems |
| runtime | `tokio` | required by axum, tungstenite, reqwest, rusqlite's `spawn_blocking` | — |
| middleware | `tower` + `tower-http` | composable, testable layers | hand-rolled middleware in handlers is untestable |
| compression | `tower-http::compression` but **off** for vendor | the mirror must send identity bytes; gzip changes `ETag`/`Content-Length` and breaks byte-diff parity | — |
| rate limit | `tower-governor` | token bucket per IP, small config | hand-rolled counters leak memory |
| tracing | `tracing` + `tracing-subscriber` | structured spans, one line per request | `log` has no spans |

### 7.2 Route families (all 60+, grouped as measured)

```
A  page + static
   GET  /                           302 -> /chart/<uid>/
   GET  /chart/<uid>/               HTML shell + injected boot data
   GET  /chart/<uid>/json/          layout or initData JSON
   GET  /<host>/...                 vendor/static tree, ext fallback .html,
                                    0x0 svg for missing images
   GET  /terminal/...               byte-for-byte, no rewrite
B  bar data (ours)
   GET  /api/local/bars             symbol + tf + from/to -> bars
   POST /api/local/tick             price -> alert engine
   GET  /api/local/engine           counters
   GET  /api/local/study-cache      cached study channel map
   POST /api/local/study-cache      store it
C  cloud API (ours)
   POST /api/cloud/v1/auth/signup|login|logout
   GET  /api/cloud/v1/auth/me
   GET  /api/cloud/v1/health|me|stats|routes
   GET/POST /api/cloud/v1/resources      list / create
   GET/PATCH/DELETE /api/cloud/v1/resources/:id
   POST /api/cloud/v1/resources/:id/restore
   GET/POST /api/cloud/v1/scripts
   GET/DELETE /api/cloud/v1/scripts/:id
   + drawings, versions, blobs
D  chart persistence (ours)
   POST /savesettings/              merge delta into settings
   POST /snapshot/                  multipart PNG -> data/snapshots
   GET  /x/<id>/ , /x/<id>/s/       share page / preview
   *    /charts-storage/*           layout + drawings delta merge (null deletes)
   *    /drawing-templates/*        per-tool templates
   *    /themes/ , /save-theme/     chart themes
   *    /api/v1/study-templates     template CRUD
   *    /api/v1/charts/save|count|delete|clone
   GET  /my-charts/
E  pine
   *    /pine-facade/*              list, save, translate, versions, delete
   GET  /app-local/pinets/registry.json
   GET  /app-local/pinets/src/<slug>.pine
F  emulated upstream (exact shapes)
   *    /pricealerts/*              raw {s,id,r} rows; numeric ids on delete
   *    /scanner/* , /screener-*    captured fixture -> upstream
   *    /news-mediator/*            {items,total,hasMore}
   GET  /notifications*/news/channel SSE, 20 s ping, 5 min cap
   *    /economic-calendar/* , /s3-symbol-logo/* , /telemetry/* ,
        /snowplow-pixel/* , /crud-storage/* , /textnotes/* , /pro-plans/* ,
        /quote_token/ , /tvcoins/*
   GET  /__ss/*                     symbol search, investing rows at index 10
G  uploads
   POST /charts/uploads/generate-link/
   GET  /chart-images/*             blob store, magic-byte sniff
```

### 7.3 Behaviour that is easy to get wrong

Nine rules, each one a bug in the current code that was already fixed once:

```
1  traversal guard      decodeURIComponent, then canonicalise, then compare with
                        a trailing separator; reject .. after decoding
2  body drain           stub handlers must consume the request body or the keep-alive
                        socket stalls and the next request hangs
3  SSE lifecycle        end the stream on response close, not request close;
                        otherwise clients reconnect in a storm
4  multipart            boundary parse, .gz field names, binary slice; a generic
                        multipart crate drops the gzip fields
5  upstream absence     502 JSON, or the captured fixture, or a placeholder —
                        never an open socket
6  alerts shape         raw {s,id,r}; wrapping it in {success,payload} breaks the client
7  storage writes       deltas with null = delete; a snapshot write loses concurrent edits
8  identity responses   no gzip, no range, no conditional GET on mirrored vendor bytes
9  one store window     store-served loads swallow the feed's duplicate 2+2 replies
                        for 15 s; one-bar du always passes
```

| component | tool | why |
|---|---|---|
| routing | `axum::Router` with nested route families | mirrors the measured families; easy to enumerate for the parity test |
| static vendor bytes | `tower-http::ServeDir` + `rust-embed` for production single binary | byte-identical, no rewrite, no compression |
| HTML injection | `lol_html` (streaming rewriter) | the current server does string surgery; a real rewriter cannot corrupt a 370 KB page |
| traversal guard | `path-clean` + explicit separator check | std `Path::starts_with` is component-wise and safe, but must run after decoding |
| SSE | `axum::response::sse` | built-in keep-alive, correct close semantics |
| WebSocket | `axum::extract::ws` (server), `tokio-tungstenite` (upstream) | one runtime, no second reactor |
| uploads | `multer` + `flate2` | `multer` handles boundaries; `flate2` decodes the `.gz` fields manually |
| share pages | `askama` templates | compiled templates, no injection, no runtime parse |
| cookies | `axum-extra::CookieJar` | correct `SameSite`/`Secure`/`Path` handling |
| passwords | `argon2` (fallback `scrypt` verify for existing hashes) | current hashes are scrypt PHC; must verify then re-hash on login |
| ids | `uuid` v4 | share ids, blob ids |
| dates | `time` or `chrono` + `chrono-tz` | bar buckets in UTC, display in user tz |
| JSON — number text | `serde_json` with a custom `Formatter` that delegates f64 to `ryu-js` (ECMAScript `Number::toString`) | the store re-export gate is 7,418,441 bytes; `2 not 2.0`, `1e+21 not 1e21`, `1e-7` below exponent -6, `0` for negative zero, and key order `symbol,tf,t,o,h,l,c,v,src` with compact separators (build-brief §9.4). Plain `serde_json` fails on every one of those |
| JSON — large layout blobs | `serde_json` with `preserve_order` | layout JSON must round-trip byte-identically through the delta merge; a reordering parser breaks saved layouts. `simd-json` is not used on any parity path — its object order is not the input order. If a bulk non-parity parse later needs speed, benchmark first (build-brief §9.4) |
| regex rewrites | `aho-corasick` + `regex` | only while the vendor tree is still served; deleted at P6 |
| file watching | `notify` (dev only) | hot reload of our JS/CSS in dev |

### 7.4 Auth model

```
session table: id, user_id, created_at, expires_at
cookie: httpOnly, SameSite=Lax, Path=/   (+ Secure in production)
hash: scrypt PHC today -> argon2id on next login
gaps to close at P7: Secure flag, CSRF token, login rate limit, session sweeper
```

### 7.5 Error shapes

```
/api/*             JSON {error, message} with correct status
static missing     0x0 svg for images, 404 text for others
upstream missing   502 JSON
unknown route      404 JSON via fallback
malformed body     400 with the parse error field name
```

### 7.6 Graceful shutdown and observability

```
SIGINT  stop accepting, drain in-flight, close sockets, flush WAL, exit 0
metrics /api/local/engine: bars, symbols, series, sockets, replay sessions
tracing one line per request: method, path, status, bytes, ms
```

---

## 8. `bt-core` / `bt-store` / `bt-feeds` / `bt-replay` — the back end

### 8.1 Data model (11 tables, ported 1:1 then normalised)

```
users            id, username, email, password_hash, created_at
sessions         id, user_id, created_at, expires_at
resources        id, owner_id, type, name, data JSON, external_id, deleted_at
scripts          id, owner_id, script_id_part, name, version, source, metainfo
script_versions  script_id, version, source, metainfo, created_at
drawings         id, owner_id, chart_id, payload JSON, updated_at
blobs            id, owner_id, sha256, bytes, mime, size, created_at
bars             symbol, tf, t, o, h, l, c, v      PRIMARY KEY (symbol, tf, t)
bar_meta         symbol, tf, first_t, last_t, count, updated_at
study_cache      key, payload JSON, updated_at
schema_meta      key, value
```

| component | tool | why |
|---|---|---|
| storage engine | `rusqlite` (bundled SQLite) | the data is already SQLite: 60,156 bars, 85.9 MB, `quick_check=ok`. Rewriting the store is a separate, later decision. |
| pooling | `r2d2` + `r2d2_sqlite` | readers in parallel, one writer behind a `Mutex` |
| blocking | `tokio::task::spawn_blocking` | SQLite calls must not block the reactor |
| transactions | `BEGIN IMMEDIATE` | one writer, no lock upgrade deadlock |
| WAL | `journal_mode=WAL`, `synchronous=NORMAL` | durability vs throughput; `quick_check` on boot |
| migrations | plain numbered SQL + `schema_meta` | the schema is small and already exists; refinery adds a dependency for no gain |
| Postgres later | `sqlx` | compile-time checked queries, async, pool |

### 8.2 Bars and folding — `bt-core`

```
key            (symbol, tf, t), t = bar open in Unix SECONDS
order          strictly ascending, unique
fold_time      bucket floor(t / (60*n)); 1D UTC day; 1W ISO Monday; 1M calendar
               month; emitted t = bucket floor.  store read paths
fold_index     group = floor(base index / n); emitted t = first base bar's t.
               live wire (tv-agg custom resolution and bar rewrite)
aggregate      O first, H max, L min, C last, V sum — identical in both folds
```

| component | tool | why |
|---|---|---|
| bar buffer | columnar `Vec<i64> t` + `Vec<f64> o,h,l,c,v` | cache-friendly; the JS version already stores this shape in JSON |
| folding | two pure functions in `bt-core`: `fold_time` (store reads) and `fold_index` (live wire) | the running app has both; unifying them shifts `t` on the wire. Measured: 20/20 intraday fixture pairs diverge (builder-answers §9) |
| range plan | resolution plan maps requested tf to base tf + fold | vendor requests 15m, server folds from 5m or 1m |
| changesets | bar add/update deltas with a generation counter | the socket sends `du` per bar; the store must record what changed |
| integrity | `assert_ascending`, `assert_unique`, `assert_no_future` in debug + on ingest | the 12 invariants from the protocol review |

### 8.3 Feeds — `bt-feeds`

```
trait Feed { async fn history(symbol, tf, count) -> Bars; async fn live(..) -> Stream }
tv          ws upstream, ~m~ framing, session auth, 5000-bar pages, 50-page depth cap
investing   https pages, deeper intraday history for INV* twins
open interest  specialist endpoint
```

| component | tool | why |
|---|---|---|
| HTTP client | `reqwest` with `rustls` | no OpenSSL dependency on Windows/Linux; connection pool |
| upstream socket | `tokio-tungstenite` | same runtime; TLS via rustls |
| retry/backoff | `backoff` or hand-rolled exponential with jitter | feeds fail routinely; must not spin |
| rate limit | per-feed token bucket (`governor` or hand-rolled) | upstream bans on burst |
| twin selection | `bt-core::symbol::twin_for(tf)` | intraday replay must use the deeper `INV*` symbol; this was a real bug |

### 8.4 Replay — `bt-replay`

Already specified as a message contract; the state machine is the part that must
be ported exactly.

```
session        {symbol, tf, point, playing, speed}
add_series     -> replay_ok(turn) -> replay_resolutions[res,"1S"]     (no bars)
reset          -> replay_ok -> replay_point -> reload paints the window
step           -> replay_ok -> (replay_point) -> one-bar du
at end         -> replay_ok -> replay_data_end
stop           -> replay_ok
delete_session -> no reply, live repaint completes "streaming"
```

| component | tool | why |
|---|---|---|
| state machine | `bt-replay` as a pure struct with `apply(event) -> Vec<Reply>` | pure functions can be tested without a socket; the JS version mixes both |
| clip | hard cap `t <= point` on every emitted bar | one place, not per handler |
| resume live | on delete, rebuild the live window and stamp `streaming` | exact behaviour already fixed once |
| one replay per connection | connection-scoped session map | vendor assumes it; two would corrupt |

### 8.5 Alerts engine

```
create -> store rule (symbol, condition, value, channel)
tick   -> evaluate on price update, fire once, record fired_at
reply  -> raw {s,id,r} on list; numeric id on delete
```

| component | tool | why |
|---|---|---|
| rule evaluation | pure functions over a rule set | testable; no clock inside |
| delivery | in-process event + optional webhook | today it is in-process; keep it |
| storage | `bt-store::alerts` | must survive restart |

---

## 9. Build, test, release

### 9.1 Workspace and profiles

```
Cargo.toml workspace, resolver = "3"
[profile.release] lto = "thin", codegen-units = 1, panic = "abort"
[profile.release.package."*"] opt-level = 3
wasm profile: opt-level = "s", lto = true
```

| artifact | tool | budget |
|---|---|---|
| `wasm` shell | `dx build --release` then `wasm-opt -O3` | ≤ 900 KB gzip (excluding Monaco) |
| `bt-pine-wasm` | `wasm-pack` / `wasm-bindgen-cli` | ≤ 450 KB gzip |
| `apps/server` | `cargo build --release` | single binary with `rust-embed` |
| CSS | `lightningcss` | one file, minified |

Why `dx`: it is Dioxus's own build tool, handles wasm-bindgen version pinning and
hot reload. Why `wasm-opt`: binaryen routinely removes 20–30% of a Rust wasm
binary. Why `lightningcss`: it is the only CSS toolchain with the same
minification quality as the JS ones, written in Rust.

### 9.2 Test pyramid

```
unit            every pure function: folding, ticks, scales, replay, parser
property        bars: ascending, unique, fold associativity; parser: round-trip
snapshot        parser AST, IR, tick sets, layout JSON (insta)
differential    vs current JS engine: 165 registry indicators, all saved scripts, 0 diff
replay trace    recorded socket frames vs replayed frames: sequence equal
visual          3 viewports, screenshot diff, 0 changed pixels outside AA
load            1,000 concurrent sockets, 60 s, no leak, p99 < 50 ms
fuzz            lexer/parser, HTTP route params, multipart boundary
```

| tool | why |
|---|---|
| `cargo-nextest` | parallel, per-test timeouts, better output |
| `insta` | snapshot assertions with review workflow |
| `proptest` | generates the bar sequences and Pine fragments that break hand-written tests |
| `criterion` | benchmarks that fail CI on regression |
| `cargo-fuzz` / `libfuzzer` | lexer and multipart are the two parsers that take untrusted input |

### 9.3 CI gates

```
fmt, clippy -D warnings, nextest, criterion (regression), wasm size budget,
differential suite, replay trace suite, visual diff at 3 viewports
```

Every gate prints a number. A gate that cannot print a number is not a gate.

---

## 10. Acceptance gates, per phase

| phase | gate, as a command and a number |
|---|---|
| P1 store + core | `fold_time` output on all 60,156 bars equals JS to 0 ulp; `fold_index` matches the live wire; replay window byte-identical to `probe-inv-replay.cjs` |
| P2 proto + server | current page loads through new server; 0 console errors; all 102 endpoint shapes (83 in serve.js + 14 cloud + 5 symbols) answered; 1,000 sockets, p99 < 50 ms |
| P3 replay | 5m → forward → 15m → 60m → back 5m → X returns to live, one take, no symbol change |
| P4 engine | differential: 165 registry indicators + all saved scripts, 0 diff; then PineTS deleted |
| P5 chart | visual diff 0 px outside AA at 1280, 1440, 390; 5,000 candles 60 fps; 74 tools present |
| P6 shell | every one of 19,549 labels has a home or is documented as not ported; 936 tokens matched |
| P7 features | per-family parity checklist: watchlist, alerts, screener, news |
| P8 trading | only if kept: order ticket, positions, journal |
| P9 multi-user | Postgres, S3, CSRF, Secure cookies, rate limits: behaviour change documented |

---

## 11. Risk register

| risk | why it bites | mitigation |
|---|---|---|
| pixel parity drifts | fonts and rounding differ per platform | measure with the rig, pin DPR and font stack, assert 0 px outside AA |
| draw-target interop | canvas + Dioxus share the same page; no exotic handoff | isolate behind `bt-chart` surface trait; spike in week 1 |
| replay equivalence | the hardest state machine in the codebase | port as pure functions; compare recorded traces |
| Pine differential | 165 registry indicators, matrices, strategies | differential harness before deleting anything |
| Monaco | only non-Rust component | isolated behind `PineEditorHost` |
| SQLite write contention | single writer, live ticks, alerts | one writer, batching, `BEGIN IMMEDIATE`, measured p99 |
| memory | 45 MB layout JSON, 85 MB DB, 100k bars in wasm | columnar buffers, streaming parse, `preserve_order` only on parity paths; `simd-json` never on parity paths |
| scope | 114k modules of vendor code exist | the rebuild targets the enumerated component list, not the module count |

---

## 12. Tool decision log — every choice, one line

```
tiny-skia          rect/fill raster; identical output to canvas rects, no JS bridge
wgpu 26            escape hatch only, for a layer the diff proves too slow
lyon               tessellation with joins/caps; drawings need it
kurbo              curve maths and flattening for drawing tools
canvas 2D          text raster and metrics (web-sys fillText/measureText)
rstar              hit-testing thousands of anchors per mouse move
palette            alpha compositing and runtime colour generation
bytemuck           zero-copy instance upload
rayon              native parallel tessellation
dioxus 0.7.10      shell components, hot reload, desktop path; chart untouched
web-sys/js-sys     DOM, events, storage, fetch, worker
wasm-bindgen       the only wasm ABI with a mature toolchain
axum 0.8           typed extractors, WS + SSE, tower ecosystem
tokio              runtime under axum, tungstenite, reqwest
tower-http         compression/static/limit layers
tokio-tungstenite  upstream feed socket
rusqlite           the data is already SQLite; bundled, no system dep
r2d2_sqlite        reader pool, bounded
reqwest + rustls   feed HTTP, no OpenSSL
serde/serde_json   wire + storage
ryu-js             ECMAScript float text (2 not 2.0, 1e+21) for the byte gate
preserve_order     layout JSON key order preserved on parity paths
flate2             .gz multipart fields
aho-corasick       serve-time rewrites while vendor tree exists
lol_html           streaming HTML injection without corruption
multer             multipart boundaries
argon2             password hashing (scrypt verify for old hashes)
axum-extra          cookie jar
uuid               ids
time/chrono-tz     buckets + display timezone
tracing            spans and one-line request logs
tower-governor     login rate limit
logos              fastest generated lexer
hand-written parser Pine errors and precedence need control
bumpalo            arena AST
smallvec           small vectors
rustc-hash         fast maps in hot loops
wide               SIMD ta
lightningcss       our CSS, minified
rust-embed         single-binary deploy
cargo-nextest      test runner
insta              snapshots
proptest           property tests
criterion          benchmarks
```

Rejected, with reason:

```
actix-web      faster synthetically, harder to compose and share types
leptos         SSR advantage unused; web only
yew            VDOM over a canvas app
sycamore       smallest ecosystem
chumsky        parser errors and precedence control matter more than generation
pest/nom       indentation-sensitive Pine fits neither well
ash/vulkano    native only
monaco (Rust)  no equivalent exists; embedded and isolated instead
```

---

## 13. What "done" means, in one paragraph

The new application serves the same pages, draws the same chart, runs the same
Pine scripts on a Rust engine, answers the same 83 pathname surfaces and the same socket
protocol, reproduces the measured geometry of every control, and ships no
TradingView file. A screenshot at three viewports differs by zero pixels outside
anti-aliased edges. A recorded interaction trace replays step for step. The
differential suite reports zero differences on 165 registry indicators. The word "same"
in this document always means those numbers, never an opinion.

---

## Appendix A — measured control inventory (every button)

Captured from the running page at 1000x700. Sizes in px. This is the checklist:
each row must exist in the rebuild with the same label, size and behaviour.

### A.1 Top toolbar — 24 controls, all 38 px tall

| control | label | size | behaviour |
|---|---|---:|---|
| symbol search | "Symbol search", text "XLM/USD" | 128x28 | opens symbol search dialog |
| data type | "Switch data type" | 32x28 | switches symbol class |
| compare | "Compare symbols" | 38x38 | add compare symbol |
| interval 1m | "1 minute", text "1m" | 31x38 | set resolution |
| interval 5m | "5 minutes", text "5m" | 31x38 | set resolution |
| interval 1h | "1 hour", text "1h" | 27x38 | set resolution |
| interval D | "1 day", text "D" | 21x38 | set resolution |
| interval menu | "Chart interval" | 24x38 | full interval list |
| chart style | "Candles" | 38x38 | style menu (4 styles) |
| indicators | "Indicators, metrics, and strategies" / "Indicators" | 109x38 or 38x38 | studies dialog |
| favourite indicators | "Favorite indicators and indicators templates" | 24x38 | saved studies |
| create alert | "Create alert" / "Alert" | 78x38 | alert dialog |
| bar replay | "Bar replay" / "Replay" | 88x38 | enters replay |
| undo | — | 38x38 | drawing undo |
| redo | — | 38x38 | drawing redo |
| layout setup | "Layout setup" | 38x38 | layout settings |
| save state | "All changes saved", text layout name | 72x38 | save indicator + menu |
| manage layouts | "Manage layouts" | 24x38 | layout list |
| layout tab | layout name, initial | 28x38 | switch layout |
| quick search | "Quick search" | 38x38 | command palette |
| settings | "Settings" | 38x38 | chart/symbol/scales |
| fullscreen | "Fullscreen mode" | 38x38 | browser fullscreen |
| snapshot | "Take a snapshot" | 38x38 | PNG capture |
| topleft account | "Logged in as local, Active layout: us30 copy" | 52x38 | account + layout menu |

### A.2 Left drawing rail — 8 groups

| group | default tool | size |
|---|---|---:|
| linetool-group-cursors | Cross | 52x38 |
| linetool-group-trend-line | Trendline | 52x38 |
| linetool-group-gann-and-fibonacci | Fib retracement | 52x38 |
| linetool-group-patterns | XABCD pattern | 52x38 |
| linetool-group-prediction-and-measurement | Long position | 52x38 |
| linetool-group-geometric-shapes | Brush | 52x38 |
| linetool-group-annotation | Text | 52x38 |
| linetool-group-font-icons | icon set | 52x38 |

Each group carries a second target: 11x34 arrow at x=41 opening the group menu.

### A.3 Right widgetbar — 7 buttons, 44x44, pitch 46

| button | label | opens |
|---|---|---|
| 1 | "Watchlist, details, and news" | watchlist drawer |
| 2 | "Alerts" (badge) | alerts panel |
| 3 | "Object tree and data window" | object tree |
| 4 | "Screeners" | screener dialog |
| 5 | "Pine Editor" | editor panel |
| 6 | "Products" | products menu |
| 7 | "Help" | help menu |

### A.4 Bottom panel — 6 controls

| control | label | size |
|---|---|---:|
| tab | "Open Pine Tiles" | 205x38 |
| tab menu | "Open context menu" | 22x22 |
| tab menu wrap | — | 39x38 |
| open panel | "Open panel" | 38x38 |
| maximize | "Maximize panel" | 38x38 |
| resize handle | — | 895x7 |

### A.5 Chart surface — overlays and chart toolbar

| control | label | size | position |
|---|---|---:|---|
| legend symbol | "Change symbol" | 68x20 | (62,48) |
| legend interval | "Change interval" | 20x20 | (129,48) |
| legend flag | "Flag symbol" | 28x24 | (265,46) |
| legend more | "More" | 28x24 | (293,46) |
| auto scale | "Toggle auto scale" | 20x22 | (898,607) |
| log scale | "Toggle log scale" | 20x22 | (922,607) |
| zoom out | "Zoom out" | 24x24 | (396,535) |
| zoom in | "Zoom in" | 24x24 | (428,535) |
| scroll left | "Scroll to the left" | 24x24 | (468,535) |
| scroll right | "Scroll to the right" | 24x24 | (500,535) |
| reset view | "Reset chart view" | 24x24 | (540,535) |
| latest bar | "Scroll to the most recent bar" | 24x24 | (845,535) |
| date ranges menu | "date-ranges-menu" | 107x38 | (64,620) |
| preset 1D | "1 day in 1 minute intervals" | 28x38 | (64,620) |
| preset 5D | "5 days in 5 minutes intervals" | 28x38 | (92,620) |
| preset 1M | "1 month in 30 minutes intervals" | 29x38 | (120,620) |
| preset 3M | "3 months in 1 hour intervals" | 29x38 | (149,620) |
| preset 6M | "6 months in 2 hours intervals" | 29x38 | (178,620) |
| preset YTD | "Year to day in 1 day intervals" | 37x38 | (208,620) |
| preset 1Y | "1 year in 1 day intervals" | 27x38 | (244,620) |
| preset 5Y | "5 years in 1 week intervals" | 27x38 | (272,620) |
| preset All | "All data in 1 month intervals" | 29x38 | (299,620) |
| go to | "Go to" | 38x38 | (336,620) |
| timezone | "Timezone" | 111x38 | (947,620) |

### A.6 Floating selection toolbar — 12 widgets

| widget | label | size |
|---|---|---:|
| drag handle | — | 22x35 |
| colour | — | 35x35 |
| line width | — | 35x35 |
| line style | — | 35x35 |
| text colour | — | 35x35 |
| lock | — | 35x35 |
| hide | — | 35x35 |
| alert | — | 35x35 |
| clone | — | 35x35 |
| template | — | 35x35 |
| bring forward | — | 35x35 |
| delete | — | 35x35 |

---

## Appendix B — repository layout (what gets created)

```
Cargo.toml                       workspace, resolver 3, shared profiles
rust-toolchain.toml              pinned stable

crates/bt-core/src/
  lib.rs                         re-exports
  bars.rs                        Bar, BarsBuffer (columnar)
  resolution.rs                  resolution parse + plan (base tf -> fold)
  fold.rs                        aggregate: intraday/1D/1W/1M
  session.rs                     session calendars and gaps
  changeset.rs                   add/update deltas, generations
  marks.rs                       barset marks, bar_close_time
  symbol.rs                      descriptor parse, twin selection

crates/bt-proto/src/
  frame.rs                       ~m~ framing, length prefix
  msg.rs                         client/server message enums
  replay.rs                      replay message family
  stamp.rs                       t / ns / lbs version stamps

crates/bt-store/src/
  pool.rs                        r2d2 + single writer
  schema.rs  migrate.rs          DDL + numbered migrations
  bars.rs  resources.rs  scripts.rs  drawings.rs  blobs.rs
  study_cache.rs  alerts.rs  watchlists.rs  users.rs  sessions.rs

crates/bt-feeds/src/
  lib.rs                         Feed trait
  tv.rs  investing.rs  open_interest.rs
  backfill.rs  rate.rs

crates/bt-replay/src/
  session.rs  step.rs  clip.rs  resume_live.rs

crates/bt-pine/src/
  lexer.rs  parser.rs  ast.rs  resolve.rs  ir.rs  vm.rs
  series.rs  ta.rs  matrix.rs  strategy.rs  security.rs
  drawings.rs  stdlib.rs  inputs.rs  checkpoint.rs  diag.rs

crates/bt-chart/src/
  theme.rs  scale.rs  ticks.rs  layout.rs  pane.rs
  bars.rs  candles.rs  series.rs  studies.rs
  drawings/{registry,model,edit,snap,text,shapes}.rs
  crosshair.rs  legend.rs  axis.rs  input.rs  history.rs  selection.rs
  atlas.rs  text.rs
  gpu/{pipelines,buffers,renderer}.rs

crates/bt-ui/src/
  button.rs  input.rs  menu.rs  dialog.rs  select.rs  color.rs
  date.rs  slider.rs  tabs.rs  tree.rs  table.rs  tooltip.rs
  badge.rs  toast.rs  splitter.rs  keymap.rs  icons.rs  tokens.rs

crates/bt-pine-wasm/src/{lib,worker}.rs

apps/server/src/
  main.rs  config.rs  shutdown.rs  metrics.rs  errors.rs
  router/{page,static_files,api_local,cloud,charts,pine,upstream,uploads}.rs
  ws/{upgrade,session,dispatch}.rs
  sse.rs  multipart.rs  guards.rs  auth.rs  session.rs  embed.rs

apps/web/src/
  main.rs  app.rs  layout.rs  topbar.rs  leftrail.rs  rightrail.rs
  bottompanel.rs  chart_host.rs  worker_host.rs  i18n.rs  state.rs
  dialogs/{chart_properties,symbol,scales,alerts,intervals,date_range,
           studies,study_settings,layout,replay,pine,hotkeys}.rs
  panels/{watchlist,data_window,object_tree,alerts,screener,news,pine_editor}.rs

assets/
  tokens.css                     generated from vendor/tokens-*.md
  icons/                         drawing icons, UI icons
  fonts/                         font stack fallbacks

tools/parity/
  run.mjs  probe.mjs  shot.mjs  diff.mjs  trace.mjs

tests/
  differential/                  vs the JS engine
  replay-trace/                  recorded socket sequences
  visual/                        three viewports
  load/                          1,000 sockets
```

Every file above has one responsibility and one owner crate. Nothing in
`crates/` imports `dioxus` or `axum`.
