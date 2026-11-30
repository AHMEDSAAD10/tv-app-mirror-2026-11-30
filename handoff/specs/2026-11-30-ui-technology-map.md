# UI technology map — every component in the chart screen

What each visible component is written in **today**, and what will write it in
**Rust**. Keyed to the screenshot: three panes, watchlist dashboard at the bottom.

**Scope, fixed:** the product is the **whole web application** — the chart, every
panel, toolbar, rail, dialog, menu, tooltip, toast, keyboard shortcut, saved
layout, replay session and indicator, plus the server APIs it calls. Not a chart
widget, not a demo page. The entire application exactly as it behaves today,
rebuilt in Rust. The window shell around it (Electron) is not part of this work.

## 0. Proof this was inspected, not assumed

Measured on the running application (`/chart/j3mUKCaZ/`, 1000x700), same code
the screenshot runs:

```
DOM nodes            2,067
stylesheets            294
CSS custom props     1,908   on documentElement
canvases                 7   every one: getContext('2d') = true
                             webgl = false, webgpu = false
bundle runtime     webpack 5 chunk registry (self.webpackChunktradingview)
UI framework       React 18.2.0, minified inside the chart library
                   evidence: n.version="18.2.0", useTransition, scheduler heap;
                   727 chunks reference the hooks API (useState)
chart drawing      Canvas 2D immediately-mode, 5 calls to getContext("2d")
                   in library.js alone, 51 bundles overall
editor             Monaco (7.86 MB in 10 chunks)
worker             Web Worker for indicator execution
CSS                hashed CSS-module class names, e.g. toolbar-xBDh6osz
desktop shell      Electron/webview around the same web bundle
```

So today's front end is four substrates stacked:

```
1  DOM + React 18.2        the chrome: toolbars, rails, dialogs, panels
2  Canvas 2D               the chart: candles, grid, axes, crosshair, drawings
3  Web Worker + JS engine  Pine execution
4  Monaco + iframes        code editor and embedded widgets
```

Every component below says which of those four it lives on, and which Rust
substrate replaces it.

## 1. The four Rust substrates

```
DOM + React        ->  Dioxus 0.7.10 components       (same DOM, same CSS)
Canvas 2D          ->  Rust drawing logic, two raster paths (see §1A):
                        tiny-skia for rects/fills, canvas 2D for text and 1 px curves
                        wgpu 26 only where a scene is measured too slow
Web Worker + JS    ->  bt-pine compiled to wasm       (wasm-bindgen worker)
Monaco             ->  embedded Monaco behind a host  (the one exception, isolated)
```

Why not Dioxus for the chart: the chart is not a widget tree. It is one surface
where 5,000–100,000 primitives are redrawn per frame. A virtual DOM diffing pass
over that would be slower than drawing it, and Dioxus cannot own the pixels.

Why not wgpu for the toolbars: 25 buttons at 38 px are not a GPU problem, and
text in DOM is crisp, accessible, selectable and free. Drawing buttons into a
canvas would throw away accessibility and cost more code.

The line between them is exactly: **things that scroll, resize, focus and take
text input stay in DOM; things that are painted per-frame go to the canvas.**

---

## 1A. Canvas 2D — what it is, who owns it, how Rust reaches it

The question deserves a straight answer, because the entire visual identity sits
on this one API.

### What it is

```
Canvas 2D  =  <canvas>.getContext("2d")
              a drawing API defined by the HTML Living Standard (WHATWG)
              implemented inside the browser engine
              not a library, not a framework, not licensable, no royalties
```

It is part of the platform, like `fetch` or `document`. There is nothing to
license and nobody to ask. It is available in Chrome, Edge, Firefox and Safari,
and it is the API the current chart draws with.

### Who implements the pixels

```
Chrome / Edge   Skia           Google's 2D rasteriser (open source, BSD-3)
Firefox         Skia (canvas path)
Safari          Core Graphics / WebKit
```

Skia is the piece that actually turns path commands into pixels: anti-aliasing,
stroking, dashing, text. The chart's look — the exact edge softness on a candle
wick, the exact dash phase of a price line — is Skia's output.

What is *not* available: TradingView's JavaScript on top of that API. The API is
public; the code that calls it is theirs and is minified. That code is what we
rewrite. The rasteriser underneath we are free to use, and we should.

### Three ways Rust can use those pixels

| route | pixel identity | speed | Rust purity | how it works |
|---|---|---|---|---|
| **A. call Canvas 2D from Rust** | guaranteed — same Skia, same calls | medium: each call crosses wasm→JS | logic in Rust, raster in browser | `web-sys::CanvasRenderingContext2d`: `fill_rect`, `begin_path`, `stroke`, `fill_text`, `set_line_dash` |
| **B. raster in Rust with `tiny-skia`, blit the bitmap** | near-identical — Rust port of the same Skia raster algorithm; sub-pixel rounding must be diffed | high: pure Rust CPU, no per-call bridge, one texture upload per frame | fully Rust | render into a `Pixmap`, `put_image_data`/`draw_image` once, then overlay text |
| **C. render on GPU with `wgpu`** | differs on curves and text unless AA is matched | highest, scales to 100k bars | fully Rust | instanced quads + MSAA + glyph atlas |

Honest statement of the trade: **A is exact but keeps a JS boundary; B removes
the boundary and stays within a sub-pixel of Skia; C is fastest and is the only
one that cannot promise exact edges.**

### The recommended combination

```
candles, wicks, grid, volume, fills   ->  B (tiny-skia)      axis-aligned: no AA involved
text, dashes, thin curves             ->  A (canvas 2D)      Skia does the anti-aliasing
if a 100k-bar scene misses 60 fps     ->  C for that layer    only where measured, not by default
```

Why this is not a compromise but the correct reading of the requirement: the
requirement is *"same size, same look, exactly"*. Candle bodies are rectangles on
device pixels — every rasteriser produces identical pixels there, so the fastest
one wins. Text and 1 px curves are where anti-aliasing is visible, so those keep
the original rasteriser. Composite the two in one canvas per frame.

### "Same size exactly" — where sizes come from

Sizes are layout, not rasterisation. Changing the rasteriser cannot change them.

```
box sizes        CSS px, from the token file (38 px toolbar, 52 px rail, 62 px axis,
                 28 px time axis, 4 px gutters)
canvas size      css_size x devicePixelRatio, backing store set explicitly
text size        11 px axis labels, 0.4 px letter-spacing, 13/18 body, 14/32 buttons
font stack       -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu
text metrics     measured with the same font at the same size — the layout pass uses
                 the measured advance, never a guess
```

Two rules make sizes identical rather than approximate:

1. Every constant is a value copied from the measurement table, not a "close
   enough" number.
2. Text width is measured at runtime with the real font, exactly as canvas
   `measureText` does today, then used for layout. Never estimated.

DPR is part of this: drawing at DPR 1 on a DPR 2 screen changes every apparent
size. The canvas backing store is set to `css × DPR` and the transform scales by
DPR, which is what the current chart does.

### Gate

The renderer route is not chosen by preference; it is chosen by the diff:

```
render the same scene both ways (today's page, new renderer)
candle layer    diff must be 0 pixels
text layer      diff must be 0 pixels outside anti-aliased pixels
if B fails      switch that layer to A
if A is too slow switch that layer to C, re-diff, accept only AA-equal output
```

That is the entire answer to "can we use this canvas, or must we rebuild it":
the API is free and we use it; the code on top is theirs and we rewrite it.

---

## 2. Region map of the screenshot

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ 1  window chrome: GBPUSD 1.30298 -0.52%  +   –  □  ✕        (desktop shell)   │
├──────────────────────────────────────────────────────────────────────────────┤
│ 2  main toolbar: symbol ▾ | 00 | 1m 5m 1h D ▾ | ▾ | Indicators ▾ | Alert ▾ |  │
│    Replay ▾ | ↶ ↷ |      layout  us30 copy ⤓ | ⤢ | ⚙ | ⛶ | Trade | 👤        │
├────┬─────────────────────────────────────┬───────────────────────────────────┤
│ 3  │ 4  pane 1 (left, 1h)                │ 5  pane 2 (right top, 1D)         │
│ dr │ 4a legend  GBPUSD·1h·FOREX ● O H L C│ 5a legend  GBPUSD·1D·FOREX ● ...  │
│ aw │ 4b candles + MA polylines           │ 5b candles + MA polylines         │
│ in │ 4c dashed price line, purple drawing│ 5c volume histogram (Vol)         │
│ g  │ 4d price axis + coloured pills      │ 5d price axis + pills             │
│ ra │ 4e time axis 18..9 Dec              │ 5e time axis Aug..Feb 2027        │
│ il ├─────────────────────────────────────┤ 5f watermark eye (hidden study)   │
│    │ 6  horizontal splitter              ├───────────────────────────────────┤
│    │ 7  pane 3 (right bottom, 5m)        │ 7a legend · 7b candles · 7c axis   │
│    │                                     │ 7d time axis 11:00..21:00         │
├────┴─────────────────────────────────────┴───────────────────────────────────┤
│ 8  bottom panel: tab "Watchlist Dashboard" ▾ | quick tools | 17:55:17 UTC+3 ⌃ │
├──────────────────────────────────────────────────────────────────────────────┤
│ 9  right rail (vertical icons, right edge)                                    │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Component-by-component: today → Rust

### 3.1 Window chrome — out of scope

The window frame, its title text and its minimise/maximise/close buttons in the
screenshot belong to the Electron shell, not to our application. They are not
built, not ported, and not tested here. The web app is delivered as a page; what
hosts the page is outside this plan.

### 3.2 Main toolbar

Today: React 18.2 components, CSS modules, one shared `Toolbar` widget class.
Measured: 24 controls, all 38 px tall, exact widths recorded in the handoff
Appendix A.

| # | control | today | Rust | why |
|---|---|---|---|---|
| 1 | symbol button `GBPUSD` | React button + symbol search dialog | `bt-ui::Button` + `SearchDialog` | 128x28 measured; text width must match font metrics |
| 2 | compare `00` | React button | `bt-ui::IconButton` | opens compare dialog |
| 3 | interval chips `1m 5m 1h D` | shared segmented widget | `bt-ui::SegmentedButton` | 31/27/21 px widths come from text measure, not padding |
| 4 | interval overflow `▾` | menu | `bt-ui::Menu` | full interval list + custom intervals |
| 5 | chart style `▾` | menu with icons | `bt-ui::IconMenu` | 4 styles bound to the renderer enum |
| 6 | Indicators | dialog with 265 studies | `StudyDialog` + `bt-pine` registry | registry generated from `vendor/studies.md` |
| 7 | Alert | dialog, raw `{s,id,r}` API | `AlertDialog` + `bt-store::alerts` | reply shape contractual |
| 8 | Replay | dialog + state machine | `ReplayBar` + `bt-replay` | the protocol we already own |
| 9 | undo / redo `↶ ↷` | command stack | `bt-chart::history` | one stack shared by 74 tools |
| 10 | layout name + save `⤓` | layout service | `LayoutMenu` + server delta merge | null-deletes semantics |
| 11 | snapshot `📷` | canvas readback | `bt-chart::screenshot` → PNG | must capture exactly what is drawn |
| 12 | settings `⚙` | 3 dialogs | `ChartProperties`, `SymbolSettings`, `Scales` | token-driven form |
| 13 | fullscreen `⛶` | Fullscreen API | `web-sys::Fullscreen` | one call |
| 14 | Trade | trading panel | `bt-trading` (P8, optional) | 18 MB of vendor trading code |
| 15 | avatar | account menu | `AccountMenu` | identity + layout |

Why Dioxus for all 15: they are DOM controls with focus, hover, keyboard and
accessible names. The measured geometry is CSS, and CSS is exactly what Dioxus
renders. No GPU involvement.

### 3.3 Left drawing rail

Today: React components over a tool registry; 8 groups, 74 tools; each group is
a 52x38 button plus an 11x34 arrow target that opens the group menu.

| part | today | Rust | why |
|---|---|---|---|
| rail | React `Dropdown` widgets | `bt-ui::Rail` | 52x38, 8 groups, scroll |
| tool registry | 74 `line-tool-*` webpack chunks | `bt-chart::tools` table | one table drives rail, menus, hotkeys, renderer |
| icons | `line-tools-icons` atlas (75 KB) | regenerated atlas, same geometry | sprite lookup identical |
| group menu | portal popup | `bt-ui::Menu` | positioning + keyboard |
| active tool state | React state | `bt-chart::input` state machine | shared with desktop target |

### 3.4 A chart pane (screenshot has three)

This is the core. Today each pane is one `<canvas>` drawn with the 2D context,
plus DOM for the legend row. Measured: canvas 833x591, price axis 62, time axis
28, legend row 24 at 4 px inset.

| sub-component | today | Rust | why |
|---|---|---|---|
| pane surface | `<canvas>` + `ctx2d` | one `<canvas>`: tiny-skia bitmap, then canvas 2D on the same surface | same pixels, one composite per frame |
| candle bodies | `fillRect` per candle | tiny-skia `fill_rect` | axis-aligned rects are identical in any rasteriser; fastest wins, no JS bridge |
| wicks | `moveTo/lineTo` + stroke | tiny-skia 1 px path | pixel-snapped, exact on device pixels |
| grid lines | 1 px strokes | tiny-skia 1 px path snapped to device pixels | identical to canvas 1 px |
| MA polylines | `stroke` with joins | `lyon` geometry + `canvas 2D stroke` | joins, caps and AA must match, so curves stay on Skia |
| volume histogram | `fillRect`, alpha 0.5 | tiny-skia `fill_rect`, alpha blend | same 50% alpha |
| dashed price line | `setLineDash` | `canvas 2D setLineDash` | dash phase belongs to Skia; only the same API reproduces it |
| drawings | canvas paths + hit test | `bt-chart::drawings` + `kurbo` + `lyon` | 74 tools, one model |
| crosshair | canvas lines + labels | overlay pass, redraw only | mouse-move must not redraw candles |
| price axis | canvas + DOM mode buttons | `bt-chart::axis` + `bt-ui` buttons | 62 px column |
| time axis | canvas | `bt-chart::timescale` | same buckets as `bt-core` |
| legend | React DOM row | Dioxus DOM row | text, wraps, study rows — DOM is correct here |
| watermark | canvas text/image | glyph/image quad | low alpha |
| selection handles | canvas | overlay pass | 6 px handles, 8 px hit radius |

Why not canvas 2D in the rebuild: it is exactly what exists today, and it is why
the app struggles past a few thousand bars on a laptop. The measured budget
(5,000 candles at 60 fps) is a GPU budget.

Honest caveat, stated once and resolved in §6: canvas 2D anti-aliases through
Skia. wgpu anti-aliases differently on curves and text. For axis-aligned candle
edges there is no visible difference; for text and thin curves there can be. The
gate decides which path each element takes.

### 3.5 Price axis and the coloured pills

Screenshot shows, right edge of each pane:

```
1.30299 (dark, last price, with time 04:42)
1.30595 (red)
1.30733 (orange)
1.30692 (blue)
```

Those are alert levels plus last price. Today they are canvas-drawn rectangles
with text, positioned by the price scale.

| element | today | Rust | why |
|---|---|---|---|
| ticks + labels | canvas, 11 px, 0.4 letter-spacing | `canvas 2D` `fillText`, same font | identical metrics and AA |
| last-price pill | rounded rect + text, colour by direction | `bt-chart::scale::PriceLine` | #089981 up / #f23645 down |
| alert pills | rect + text per alert, stacked with collision offset | `bt-chart::axis::Pills` with the same stacking rule | overlapping alerts shift, they do not overlap |
| mode buttons | DOM 20x22 | `bt-ui::IconButton` | focusable |

### 3.6 Time axis, splitters, status

| element | today | Rust | why |
|---|---|---|---|
| time axis | canvas, bucket labels | `bt-chart::timescale` | buckets from `bt-core` |
| pane splitters | DOM drag handles | Dioxus + pointer events | must hit within 4–7 px |
| status clock `17:55:17 UTC+3` | React, ticking | Dioxus signal + `time` | display timezone from chart settings |
| connection state | React badge | `bt-ui::Status` | streaming / reconnecting / delayed |

### 3.7 Right rail (vertical icon strip)

Today React, 7 buttons at 44x44, pitch 46, plus alert badge.

| button | today | Rust |
|---|---|---|
| watchlist/details/news | drawer host | `Widgetbar` + `WatchlistPanel` |
| alerts (badge) | panel | `AlertsPanel` + `bt-store::alerts` |
| object tree + data window | tree/table | `ObjectTreePanel`, `DataWindowPanel` |
| screeners | dialog | `ScreenerDialog` + server route |
| Pine editor | panel hosting Monaco | `PineEditorHost` (Monaco embedded) |
| products / help | menus | `Menu` |

Why Dioxus: 44 px buttons and a badge are DOM. Nothing here paints per frame.

### 3.8 Bottom panel — "Watchlist Dashboard"

Today: React tab bar, resizable panel, a React watchlist table with virtual
rows; the quick-tool strip is a React toolbar that drives the chart.

| part | today | Rust | why |
|---|---|---|---|
| tab bar | React tabs | `bt-ui::Tabs` | 38 px, 205 px measured tab |
| watchlist table | React virtual list | `bt-ui::Table` + `WatchlistPanel` | thousands of rows; virtualisation is required |
| symbol rows | React row + mini chart canvas | DOM row + optional tiny `bt-chart` surface | mini sparkline is canvas today |
| quick tools strip | React icons | `bt-ui::IconBar` | same actions as rail |
| resize handle | DOM | Dioxus pointer | 7 px |
| maximize/open | React buttons | `bt-ui::IconButton` | 38x38 |

### 3.9 Dialogs, menus, tooltips

218 dialog chunks measured. Today: React modals rendered into a portal layer,
`apply-common-tooltip` class for global tooltips, `context-menu-renderer` for
right-click menus.

| part | today | Rust | why |
|---|---|---|---|
| dialog shell | React portal + focus trap | `bt-ui::Dialog` on native `<dialog>` | browser gives top-layer + focus trap |
| form controls | React inputs | `bt-ui::{Input,Select,Checkbox,...}` | 32 px height, 18x18 checkbox r3 |
| menus | React popup + positioning | `bt-ui::Menu` | flip/clamp at viewport edges |
| tooltips | global delegated class | `bt-ui::Tooltip` | delay/offset must match |
| colour picker | React picker | `bt-ui::ColorPicker` | drawing colours, alpha, recents |
| date picker | React calendar | `bt-ui::DatePicker` | go-to-date, replay point |

### 3.10 Pine editor

Today: Monaco in an iframe, postMessage to the host, save/publish dialogs.

| part | today | Rust |
|---|---|---|
| editor | Monaco 7.86 MB | Monaco embedded behind `PineEditorHost` |
| diagnostics | engine `logs`/`error` | `bt-pine` diagnostics → markers |
| completions | static list | generated from `bt-pine` stdlib + registry |
| run/console | worker postMessage | `bt-pine-wasm` worker, same message shapes |

This is the single component where "all Rust" is traded for shipping. It is
isolated to one route; the rest of the app does not know it exists.

### 3.11 Replay UI

Today: dialog, point picker, play/speed controls, "replay ending" dialog.

| part | today | Rust |
|---|---|---|
| enter/exit | React dialog | `ReplayBar` |
| point picker | canvas overlay + drag | `bt-chart::replay_overlay` |
| step/play/speed | React controls | `bt-ui::SegmentedButton` + `bt-replay` |
| countdown/ending | React dialog | `Dialog` |

### 3.12 Watchlist, data window, object tree, alerts panel

All four are React tables/trees today with virtual rows and drag reorder.

| panel | today | Rust | why |
|---|---|---|---|
| watchlist | React + `watchlist-widget` chunk (157 KB) | `bt-ui::Table` + `bt-store::watchlists` | drag reorder, column config, colours |
| data window | React table | `bt-ui::Table`, values from `bt-chart` buffers | values must equal drawn values |
| object tree | React tree | `bt-ui::Tree` + `bt-chart::registry` | order = z-order |
| alerts | React list | `bt-ui::Table` + alerts store | edit/trigger history |

### 3.13 Internationalisation, theming, hotkeys

| concern | today | Rust | why |
|---|---|---|---|
| labels | 19,549 strings in locale chunks | typed string table generated from `vendor/ui-strings.txt` | no missing-label class of bug |
| plurals/dates/numbers | i18n runtime | `icu_plurals` + `icu_datetime` | correct CLDR rules |
| theme | CSS custom properties on `html[data-theme][data-tvtheme]` | same attribute, CSS generated from 936 tokens | identical switching, no flash |
| chart colours | JS theme object | `bt-chart::Theme` generated from the same token file | CSS and canvas cannot drift |
| hotkeys | per-widget handlers | `bt-ui::Keymap` | one table drives menu labels + dialog |

---

## 4. Engine and compiler — today vs Rust

The user's question, answered directly: **there is no framework in the current
engine.** It is hand-written JavaScript.

| piece | today, exactly | Rust, exactly | why |
|---|---|---|---|
| lexer | hand-written char loop, `pine-engine/src/lexer.js` | `logos` | generated DFA, 3–10x faster, zero-copy tokens |
| parser | hand-written recursive descent, `parser.js` | hand-written recursive descent | Pine errors/precedence need control |
| AST | JS objects | arena `bumpalo` | one alloc per parse |
| compiler | `compile.js` → closure program with `nSites` | `bt-pine::ir` → bytecode | no tree-walk per bar |
| runtime | JS closures + arrays per bar | `bt-pine::vm`, typed series slots | cache-friendly, no boxing |
| ta functions | JS loops | `wide` SIMD over columns | 4–8x on rolling windows |
| matrices | JS arrays | `bt-pine::matrix` | same operations, native |
| strategy | JS broker emulator | `bt-pine::strategy` | intrabar path is the risky part |
| `request.security` | JS per-site state | `bt-pine::security` | rollback + gap rebuild |
| execution host | Web Worker + `postMessage` | `bt-pine-wasm` in a Worker, same messages | contract preserved |
| transpiler | `pine-v4.js`, string rewriting | folded into the parser (v4 → v5 normalisation in AST) | string rewriting is why v4 bugs exist |
| prebuilt bundle | `pine-engine.browser.js` 12,272 lines | not needed: wasm artifact | one binary, no bundle |

Why `logos` and not `chumsky`: a lexer is a state machine, and `logos` compiles
it at build time. A parser is grammar plus error design, and Pine's error text is
a product feature. Generating the parser would make the errors generic.

---

## 5. The candle path, today vs new

Same inputs, same output; the route changes.

```
TODAY
store/feed -> tv-agg.js fold -> WebSocket ~m~ -> library JS
  -> pane widget -> rAF loop -> ctx2d.beginPath/fillRect per candle
  -> ctx2d.fillText per axis label -> browser compositor -> screen

NEW
store/feed -> bt-core fold -> bt-proto socket -> bt-chart
  -> layout pass -> Rust geometry -> tiny-skia raster (rects, fills, lines)
  -> canvas 2D fillText per axis label (same Skia path as today)
  -> one composited canvas -> browser compositor -> screen
```

Why the look stays: the *values* that reach the screen are computed by the same
rules — same fold boundaries, same tick selection, same scale mapping, same
colours, same font metrics. The renderer changes; the geometry does not.

---

## 6. The pixel-identity problem, and the rule that resolves it

Canvas 2D rasterises through Skia: curves and text get Skia's anti-aliasing.
Any other rasteriser differs in sub-pixel ways. For candle bodies and grid lines
(axis-aligned rectangles on device pixels) the difference is zero. For text and
thin curves it is visible under a diff.

Decision rule, per element:

```
axis-aligned rects, 1 px lines     tiny-skia, pixel-snapped     diff must be 0
polylines, fills                   tiny-skia                    diff must be 0 outside AA
text                               canvas 2D fillText           diff must be 0 outside AA
dashes, thin curves                canvas 2D stroke             diff must be 0 outside AA
a layer measured too slow          move that layer to wgpu      diff must be 0 outside AA
```

`tiny-skia` is a Rust port of the Skia raster pipeline, so rects and fills come
out identical without crossing into JavaScript. Text stays on the browser's own
Skia through canvas 2D, which is exact by construction.

This is the only honest way to promise "identical": measure, and let the pixels
decide which path each element takes.

---

## 7. What stays DOM and what becomes canvas

```
STAYS DOM (Dioxus)                      BECOMES CANVAS (Rust drawing, §1A)
toolbars, rails, buttons                candles, bars, line, area
dialogs, menus, tooltips                grid, axes, ticks, labels
watchlist, data window, object tree      crosshair, measurement
pine editor, console                     drawings, handles, selection
legend row, study rows                   volume, volume profile
status bar, clock, badges                watermark, price/alert pills
settings forms                           minimap, scrollbar thumb
```

Rule: if a human focuses it, types into it, or reads it as text with selection —
DOM. If it is repainted every frame — canvas.

---

## 8. Build and bundles, today vs new

| layer | today | new | note |
|---|---|---|---|
| bundler | webpack 5, 2,575 chunks, 94 MB | cargo + `dx build` | one wasm (<=1.35 MB gz: 900 KB shell + 450 KB engine) + one CSS |
| module system | webpack runtime registry | Rust crates, static linking | no runtime registry, no chunk loading |
| CSS | 1,228 files, hashed modules | one generated stylesheet from 936 tokens | `lightningcss` |
| serve-time patches | `patches.js`, 962 lines of string surgery | not needed: no vendor code | biggest simplification |
| assets | atlases, icons, 5.6 MB audio | same atlases regenerated | drawings need the icons |

The patch layer disappearing is worth naming: today the server rewrites vendor
strings to remove paywalls and fix symbol handling. When the code is ours, that
entire class of work is gone.

---

## 9. Order of work, by visible risk

```
1  candle renderer + scale + ticks      highest visual risk, most value
2  axes, legend, crosshair              establishes text metrics
3  toolbar + rails (DOM)                lowest risk, unblocks navigation
4  drawings (74 tools)                  largest surface area
5  studies rendering                    depends on engine outputs
6  dialogs + panels                     many, individually small
7  pine editor host                     isolated
8  replay UI                            depends on replay state machine
```

Each step is accepted by screenshot diff at three viewports plus a recorded
interaction trace, never by description.

---

## 10. Gate, per region

| region | gate |
|---|---|
| window chrome | title text matches live quote; window controls behave |
| toolbar | 24 controls, measured sizes ±0 px, every popup opens |
| left rail | 74 tools reachable, 8 groups in measured order |
| pane | candles/grid/axes/legend match at 5 zoom levels, 2 scale modes |
| price axis | ticks + pills identical, alert stacking identical |
| time axis | bucket labels identical at 5 zooms |
| crosshair | label positions identical to ±0 px |
| drawings | each of 74 tools draws and edits identically |
| right rail | 7 buttons, correct order, drawer widths |
| bottom panel | tab sizes, watchlist rows, resize behaviour |
| dialogs | every ported dialog matches field for field |
| editor | open, edit, run, diagnostics, save |
| replay | full one-take scenario returns to live |

The word "identical" in every row means the parity rig printed `0` differences.