# BUILD PACKAGE - rebuild the whole web application in Rust, identical to today

Single-file handoff, revision 3. Documents appear in read order. Every document is
also shipped as its own file under `docs/`, so nothing depends on reading this
merge. Vendor data dumps are in the companion folder `vendor/` - search them, do
not read them whole.

Revision 3 incorporates the P0/P1 parity report: the route count is corrected to
83 pathname surfaces in serve.js (102 endpoint shapes with the cloud API and
symbols routes), the fold contract is split into two path-pinned functions
(section 9 of 2026-12-03-builder-answers.md), and this archive finally carries the
normative answers document as a standalone file.

Generated 2026-12-01 12:47 UTC - 11 documents + 17 vendor dumps.


---

<!-- ===== DOCUMENT: BUILDER-HANDOFF.md ===== -->

# BUILDER HANDOFF — start here

This folder is the complete briefing for rebuilding the running web application
in Rust, with the requirement **"exactly as what we have today — to the edge,
to the 0.0000, to everything"**.

Read this file first. It tells you what to read next, in what order, and what
"done" is measured against. Total reading: about 150 KB, roughly 90 minutes.

---

## 1. Read order

```
1  specs/2026-11-30-build-brief.md            580 lines   AUTHORITATIVE
2  specs/2026-12-03-builder-answers.md                    rulings: tolerance, tokens, fonts, Monaco
3  specs/2026-12-02-source-to-rust-ledger.md              every file -> Rust module
4  specs/vendor/tokens-shell.md               936 rows   colours, type, sizes
5  specs/vendor/tokens-chart.md               953 rows   canvas colours
6  specs/2026-11-30-component-handoff.md    1,300 lines   per-component detail
7  specs/2026-11-30-ui-technology-map.md      429 lines   UI: today -> Rust
8  specs/2026-11-30-rewrite-blueprint.md      342 lines   stack, deps, phases
9  specs/2026-11-30-full-application-contract.md          coverage ledger
10 specs/2026-11-30-full-application-anatomy.md           file census
11 specs/vendor/tools.md                      74 tools   drawing property keys
12 specs/vendor/studies.md                    265 ids    indicator ids
13 specs/vendor/ui-strings.txt             19,549 labels every English string
```

Rule: if `build-brief.md` and any other document disagree, **build-brief wins**.

Rule: entries 1, 2, 3 and 6-10 are in `handoff/specs/`. Entries 4, 5, 11, 12, 13
are vendor dumps and exist **only inside `BUILD-PACKAGE.zip` / `PARITY-FIXTURES.zip`**
under `vendor/`. They are not in the repository, and no gate may be declared
unverifiable because of that: open the zip.

You do not need to read the six earlier exploratory documents
(`application-structure-language-map.md` and the anatomy/contract pair above
are optional reference; the blueprint is required only for dependency lists).

---

## 2. What is being built

The **whole web application**: chart, every panel, toolbar, rail, dialog, menu,
tooltip, toast, keyboard shortcut, saved layout, replay session, indicator,
and the server APIs behind all of it.

Out of scope: the Electron/desktop window shell. TradingView's monetisation
screens are not rebuilt, but the routes live pages call must still answer
(build-brief §8.1 family F).

Not in scope, and a build failure if present:

```
no file from static.tradingview.com served
no file from terminal/charting_library served
no TradingView CSS linked
no serve-time string patching of vendor code
```

---

## 3. The reference application

The thing being cloned is captured and runnable. Use it as the oracle, never as
a dependency:

```
_snapshots/tv-app-mirror-copy-2026-11-30/
    serve.js      3,232 lines, 83 pathname surfaces, HTML surgery, uploads, SSE
    patches.js      962 lines of vendor string rewriting  -> DELETED in Rust
    tv-agg.js     2,225 lines data engine + replay state machine
    wsproxy.js      624 lines socket, ~m~ framing, replay wire protocol
    app-local/     in-page engine, study map, PineTS worker, cloud db
```

Run it (two processes, separate ports from the live app):

```powershell
$env:PORT='8293'; $env:SERVE_PORT='8292'; node wsproxy.js
$env:PORT='8292'; $env:WS_PROXY='127.0.0.1:8293'; node serve.js
```

The live instance on `:8288` / `:8290` must never be restarted. Do not write any
file into the capture tree; it is the reference, byte for byte.

---

## 4. Non-negotiables

```
N1  geometry copied from the measurement table, never designed
N2  colours copied from the token dumps, never picked
N3  text identical: family, size, weight, letter-spacing, tnum/lnum
N4  behaviour identical: same state transitions, same order
N5  no new features, no redesign, no "while we are here"
N6  no missing features: every control in build-brief §3 exists
N7  no vendor bytes
N8  every claim carries a measured number
```

---

## 5. How "exact" is proven

Seven dimensions, all with a number, all zero (build-brief §2):

```
geometry    0 px difference on every visible box
pixels      0 differing pixels outside anti-aliased edges
text        0 label differences
colour      0 colour differences, exact hex
behaviour   identical state after every scripted step, identical socket frames
data        byte-identical bars, folds, replay frames, study outputs
timing      equal to the measured value
```

Anti-aliased edge is defined precisely so it cannot be argued: a pixel is edge
if it differs between two renders of the **same** implementation at 1x vs 2x
device pixel ratio.

Build the rig first, at `tools/parity/`:

```
shot.mjs     screenshot, fixed viewport, DPR, locale en-US, timezone UTC
probe.mjs    layout dump: tag, class, id, label, rect, computed style
trace.mjs    scripted clicks/keys/wheel, records socket frames
diff.mjs     pixel diff, returns changed rectangles
tokens.mjs   compares computed custom properties
```

Accepted evidence is only this format:

```
screen     chart page, 1280x720, GBPUSD 1h
geometry   boxes 412   mismatched 0
labels     labels 187  mismatched 0
tokens     props 936   mismatched 0
pixels     differing 0 boxes []
messages   frames 91   sequence equal
```

"It should look the same" is rejected.

---

## 6. Stack — locked, with reasons

```
server      axum 0.8 + tokio + tower-http
storage     rusqlite + r2d2   (same SQLite file, same schema; sqlx/Postgres later)
shell       Dioxus 0.7.10     (DOM controls, real CSS)
chart logic bt-chart          (pure Rust, no framework dependency)
rect raster tiny-skia         (axis-aligned rects: identical in any rasteriser)
text raster canvas 2D via web-sys  (only the original rasteriser is exact)
curves      kurbo + lyon
hit test    rstar
engine      bt-pine: logos + hand parser + bumpalo + wide  (native and wasm)
editor      Monaco behind PineEditorHost  (the single deliberate non-Rust island)
build       cargo + dx build + wasm-opt + lightningcss
```

`bt-core`, `bt-proto`, `bt-chart`, `bt-pine` carry **no framework dependency**.

Renderer rule, not a preference (build-brief §2.1): rectangles go to tiny-skia,
text and 1 px curves stay on canvas 2D, `wgpu` only for a layer the diff proves
too slow. One canvas per frame.

---

## 7. Measured constants — copy, never retype

Frame at 1000x700:

```
topleft    52 x  38 at (0,0)        center       895 x 616 at (56,42)
top       948 x  38 at (52,0)         chart       895 x 577
left       52 x 658 at (0,42)         toolbar     895 x  39 at (56,619)
right      45 x 658 at (955,42)     bottom       895 x  38 at (56,662)
gutter      4 px                    pane canvas  833 x 591
price axis 62 x 591                 time axis    833 x  28
legend row 821 x  24 at (60,46)
```

Colours: up `#089981`, down `#f23645`, wick `#737375`, grid
`rgba(242,242,242,.2)`, pane `#0f0f0f`, page `#281732`, text `#e0d5e5`,
brand `#7c5cff`. Full sets in the two token files.

Type: `-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu,
sans-serif`; 11 px axis with 0.4 px letter-spacing, 13/18 body, 14/32 buttons;
`font-feature-settings: "tnum" 1, "lnum" 1` everywhere.

---

## 8. Phases and gates

```
P1  bt-core + bt-store    fold parity 0 ulp on 60,156 bars; replay window byte-identical
P2  bt-proto + server     page through new server, live bars, 0 console errors,
                          every route family answers, 1,000 concurrent sockets
P3  bt-replay             5m -> 15m -> 60m -> back -> X -> live, in one take
P4  bt-pine               165 registry indicators + every saved script, 0 difference
P5  bt-chart + shell      pixel diff 0 at 3 viewports; 5,000 candles at 60 fps
P6  panels + dialogs      every control in §3 exists at the measured size
P7  features              watchlist, alerts, screener, news parity
P8  optional trading      only if the trading panel is kept
P9  multi-user            Postgres, S3, CSRF, Secure cookies, rate limits
```

P1–P8 are parity by definition. P9 is the only phase that may change behaviour.

No phase is reported complete without its numbers.

---

## 9. First five actions

```
1  read build-brief.md completely, then component-handoff §3 (measured controls)
2  stand up tools/parity and capture reference screenshots of every screen
3  build bt-core fold, prove 0 ulp against the JS fold
4  build the candle renderer, prove 0 px diff on a static scene
5  report the five numbers from §5 for each screen as it completes
```

---

## 10. What already exists in this folder

In the repository (`handoff/`), the ten documents:

```
BUILDER-HANDOFF.md                            this file
REPO-ACCESS.md                                clone and token mechanics
REPLY-TO-VERIFIER-r3.md                       answers to the P0/P1 parity report
BUILD-PACKAGE.md                              all ten documents merged, for grepping
specs/2026-11-30-build-brief.md              27 KB    authoritative brief
specs/2026-12-03-builder-answers.md          normative rulings, read second
specs/2026-12-02-source-to-rust-ledger.md    every file, every family, deletions
specs/2026-11-30-component-handoff.md        80.9 KB   per-component, 14 sections
specs/2026-11-30-ui-technology-map.md        28.0 KB   UI now -> Rust, canvas rules
specs/2026-11-30-rewrite-blueprint.md        18.0 KB   stack, deps, route families
specs/2026-11-30-full-application-contract.md 11.8 KB  coverage ledger
specs/2026-11-30-full-application-anatomy.md 16.4 KB   file census
specs/2026-11-30-application-structure-language-map.md 7.5 KB  language map
```

Vendor dumps are **not** in `handoff/specs/`. They ship inside `BUILD-PACKAGE.zip` and
`PARITY-FIXTURES.zip` under `vendor/`, and both zips are committed in the repo at
`handoff/artifacts/`:

```
handoff/artifacts/BUILD-PACKAGE.zip    1.41 MB   docs/ + vendor/ (17 dumps)
handoff/artifacts/PARITY-FIXTURES.zip  1.69 MB   code/, db/, meta/, stores/, pine/,
                                                 tests/, traces/ — the P1-P4 oracle
handoff/artifacts/PARITY-PINE.zip      3.60 MB   revision B: 165 registry scripts,
                                                 162 .pine, the whole pine-engine
                                                 package (15 src + 18 test files,
                                                 352/352), the facade, 2 harnesses
```

The P1 inputs are also committed **uncompressed**, so a reader that cannot open a
zip still gets them:

```
handoff/fixtures/db/bars.ndjson      60,156 rows, 7,245 KB, NDJSON, symbols sorted
handoff/fixtures/db/schema.sql       the exact schema, WAL and FK settings
handoff/fixtures/db/bar_meta.json    23 rows
handoff/fixtures/meta/fingerprint.json   revision B, generated 2026-11-30T16:50:17.194Z
handoff/fixtures/meta/series.json    35 (symbol, tf) series with first/last t
handoff/fixtures/meta/tables.json    11 tables with row counts and columns
handoff/fixtures/meta/registry.json  165 registry scripts with byte sizes
handoff/fixtures/README-FIXTURES.md  what each file is and how to read it
```

The vendor dumps inside the zips:

```
vendor/index.json          3,988 vendor files: file, kind, bytes
vendor/census.md/.json     115,573 webpack modules, 2,575 unique chunks
vendor/tokens-shell.md     936 tokens with light/dark pairs
vendor/tokens-chart.md     953 tokens
vendor/tokens.json         1,771 distinct CSS custom property names
vendor/tools.md/.json      74 drawing tools with property keys
vendor/studies.md/.json    265 study ids
vendor/ui-strings.txt      19,561 lines (19,549 labels, 8 split across lines)
vendor/classes.md/.json    18,635 class prefixes, 1,500 exported
vendor/api-surface.json    17,137 exports, 4,000 exported
vendor/chunks-named.txt    named chunk list
vendor/summary.md          dump provenance
```

Section 1 of the read order lists the two `vendor/tokens-*.md` files as required
reading. Read them from `handoff/artifacts/BUILD-PACKAGE.zip`, not from
`handoff/specs/`. Everything else in the read order is in `handoff/specs/`.

Measured scale of what is being replaced: 94 MB JS in 2,575 chunks, 5.45 MB CSS,
2,067 DOM nodes, 294 stylesheets, 1,908 CSS custom properties, 7 canvases all
2D, React 18.2.0, Monaco 7.86 MB, 10,625 lines of hand-written engine.

Target: at most 1.35 MB wasm gzip (900 KB shell + 450 KB Pine engine) plus one CSS file.


---

<!-- ===== DOCUMENT: 2026-11-30-build-brief.md ===== -->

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


---

<!-- ===== DOCUMENT: 2026-12-03-builder-answers.md ===== -->

# BUILDER ANSWERS — resolutions to the review of BUILD-PACKAGE

Document: `2026-12-03-builder-answers.md`
Status: **normative**. Where this document and any other document disagree, this
one wins for the specific point it answers; `build-brief.md` wins elsewhere.

The review was accurate. Every number it disputed was checked against the
capture and the dumps; the counts below are the measured values. Documents were
corrected rather than argued with.

---

## 1. Disputed numbers — authoritative values, measured

| claim | was | authoritative | how measured |
|---|---|---|---|
| distinct drawing tools | 72 (blueprint), 74 (brief) | **74** | `tools.json`: 144 chunk entries, 74 distinct tool names. 74 is correct; the 72 came from counting `line-tool-*` chunks only, and two tools ship under non-`line-tool` names |
| CSS custom properties | 1,908 / 1,771 / 1,889 / 996 / ~1,250 | **1,771 distinct names in CSS; 1,889 declared rows in the two token files; 996 distinct names across both; 1,908 alive on `documentElement`** | `tokens.json` length = 1,771; `tokens-shell.md` rows 936 + `tokens-chart.md` rows 953 = 1,889 (893 names appear in both, union 996); 1,908 was the runtime count. Gate: see §4 |
| Pine acceptance corpus | 166 / 165 / 162 / 679 | **165 registry scripts (.js) + 162 .pine sources** | `app-local/pine/*.js` = 165; `app-local/**/*.pine` = 162 |
| `cloud.db` size | 87.9 / 85.9 MB | **85.85 MB**, plus `cloud.db-wal` 43.61 MB | `Get-ChildItem data/*.db` |
| test suite lines | 3,060 / 2,349 / ~2,700 | **19 files, 3,060 lines** | sum of `test-*.js` |
| class prefixes | 18,635 | **18,635 found, 1,500 exported** (dump is capped) | `classes.json` length = 1,500 |
| export names | 17,137 | **17,137 found, 4,000 exported** (dump is capped) | `api-surface.json` length = 4,000 |
| English labels | 19,549 | **19,549 authoritative (`locale.json` → `englishLabels`)**. `ui-strings.txt` holds 19,561 non-empty lines: 8 labels that contain newlines are split across lines there, so 20 line-fragments have no standalone locale entry and 8 locale entries have none. Neither file is a superset; `locale.json` is the label authority | set comparison of `englishLabels` against the txt lines: 20 only-in-txt, 8 only-in-locale, both explained by line breaks |
| routes | "60+" / 63 / 72 | **74 literal matcher sites in `serve.js` (70 distinct literal paths) + 13 regex path matchers = 83 pathname surfaces**, plus 14 cloud API route+method conditions and 5 symbols-list segments = **102 endpoint shapes** | counted by regex over `serve.js`: `pathname === '<lit>'` 41 sites/41 distinct; `pathname.startsWith('<lit>')` 32 sites/29 distinct; `pathname.endsWith(<lit>)` 1; `.exec(pathname)` 9; `.test(pathname)` 4; `app-local/api/index.js` `route === '..' && method === '..'` 14 pairs/11 paths; `symbols-api.js` `seg[0] === '..'` = active, all, colored, custom, shared. The 63 came from adding a line count to a match count and is withdrawn; 72 does not reproduce under any rule stated here |
| wasm bundle | 0.9 MB / 1.35 MB | **budget ≤ 900 KB gzip shell + ≤ 450 KB gzip engine = ≤ 1.35 MB**; 0.9 MB was the shell alone | blueprint §9.1 |
| component-handoff decision rows | 310 (quoted in the r3 message) | **309** under the stated rule: 283 table data rows + 25 enumeration lines from the three code blocks (§2.2 crates, §6.2 datafeed, §7.2 route families) + 1 split row (§7.3 JSON becomes JSON-number-text and JSON-layout-blobs). The 310 came from summing the appendix headings, and the `§3.2` / `A.1` headings said "25 controls" while the tables list 24. Both headings are now 24. See §11 |

Corrections applied to the package for each of the above. `index.json` carries
only `file`, `kind`, `bytes` — the handoff's field list was wrong and is fixed;
family assignment lives in `census.md`, not in `index.json`.

---

## 2. Decisions the package deferred — decided

```
trading panel (P8)      DROPPED. Not built. Routes that the chart calls still
                        answer with fixtures; no order ticket, no positions.
paywall / regwall       ROUTES ONLY. No paywall UI, no plan pages. Every route
                        answers with the captured shape so no JS throws.
emoji picker            DROPPED. no emoji asset set.
pane background          NOT A DECISION. Two different surfaces, both measured:
                        chart pane canvas #0f0f0f, application body #1a1020.
                        There is no seam test; there is a screenshot check that
                        the pane is #0f0f0f and the chrome around it is #1a1020.
```

---

## 3. Remaining decisions — answered on the builder's terms

### 3.1 Monaco

**Source: Microsoft's `monaco-editor` from npm, MIT licence. Never the captured
`monaco-ide` chunks.** The 10 captured chunks (7.86 MB) are deleted like every
other vendor file. Version pinned at install time and recorded in the lockfile.
This resolves the N7 contradiction: the ledger row that said "kept" meant *Monaco
as a component is kept*, not those files.

### 3.2 Fonts

```
acceptance             reference machine, reference browser (Chrome, 100 px scale,
                       en-US, UTC, DPR 1). Exactness is only defined there.
shipped fonts          Roboto and Ubuntu, self-hosted via @font-face (Apache 2.0
                       and OFL: redistributable).
not shipped            -apple-system, BlinkMacSystemFont (Apple, not
                       redistributable), Trebuchet MS (commercial),
                       EuclidCircularSemibold (commercial).
off-reference machines glyph advances may differ. That is out of the parity
                       claim, not a defect. The rig reports which machine it ran on.
```

The declared stack stays in CSS exactly as measured, so the reference machine
resolves the same fonts it resolves today.

### 3.3 P4 tolerance — one rule

```
counts, colours, shapes, timings     0 difference, exact
numeric plot values                  |a - b| <= 1e-9 * max(1, |a|, |b|)
anything outside that               a defect, not a tolerance question
```

The 1e-6 and "zero differences on values" statements are withdrawn. 1e-9 is
strict enough to catch a fold or a seeding error and loose enough not to fail on
harmonic series accumulated in a different order.

### 3.4 Label authority

`locale.json` — 19,549 strings. `ui-strings.txt` is a superset used for search
only.

### 3.5 Acceptance scene — pinned

```
chart       /chart/j3mUKCaZ/
symbol      INV1122657:XLM/USD
interval    5 minutes
layout      j3mUKCaZ (stored layout, as served)
theme       dark
viewport    1280x720 primary; 1440x900 and 390x844 secondary
locale      en-US
timezone    UTC
DPR         1 and 2 (both captured; the AA edge rule needs both)
```

The 1000x700 tables in the package were measured on the mirror at
`127.0.0.1:8289`. That mirror is the oracle for structure; the *numbers* for
1280x720, 1440x900 and 390x844 must be captured before any diff runs, because
none are published.

---

## 4. Token gate — the reconciliation that ends five numbers

```
declared rows        1,889   (936 shell + 953 chart, the two token files)
distinct names         996   (893 names appear in both files)
runtime on documentElement  1,908   informational, not a gate
tokens.json            1,771   distinct names found by the CSS parser
```

Gate: the rig compares **1,889 declared rows by name and resolved value**, and
reports `tokens rows 1889 mismatched 0`. The 1,908 runtime figure includes 19
properties set by script that no CSS file declares; they belong to state
verification, not to the token gate.

---

## 5. What was wrong in the package and is now fixed

```
blueprint "72 tools"                       -> 74 (2 places)
blueprint / contract "679 .pine"           -> 162 sources, 165 registry scripts
anatomy "166 files"                        -> 165 + 162
"166 indicators" (8 places, 5 documents)   -> 165 registry indicators
ledger "87.9 MB"                           -> 85.85 MB (+43.61 MB WAL noted)
language-map "2,349" test lines            -> 3,060
anatomy "~2,700" test lines                -> 3,060
handoff index.json field promise           -> file/kind/bytes only; families in census.md
BUILDER-HANDOFF "0.9 MB wasm"              -> <= 1.35 MB gzip total
"60+ routes" / "63 route matchers"         -> 83 pathname surfaces in serve.js
                                               (70 distinct literals + 13 regex),
                                               + 14 cloud routes, + 5 symbols segments
                                               = 102 endpoint shapes (§1)
```

Two arithmetic defects the review found are real and are now stated as such:

```
toolbar    the 25 control widths sum to 1,002 px (collapsed indicators) or
           1,073 px (expanded) against a 948 px toolbar, so at 1000 px not every
           control is visible. The 25-control list is the union across viewports.
           The rig records the visibility mask per viewport; the width list is not
           a layout oracle by itself.
left rail  8 groups x 38 px = 304 px inside a 658 px rail, so all eight are
           visible and none scrolls. The earlier "eighth scrolls" line was wrong.
           Vertical pitch between rail buttons must be read from the rig.
```

---

## 6. Additions the review asked for, now required

```
P0 must measure, before any diff is trusted:
  geometry for 1280x720, 1440x900, 390x844
  today's frame time at 5,000 candles (the 60 fps target has no baseline today)
  tooltip delay, menu open/close, toast dwell, chart load time, reconnect backoff
  toolbar visibility mask per viewport
  left rail vertical pitch
  anchors per drawing tool (tools.md has property keys, not anchor counts)
  the exact 102-endpoint response shape table (83 serve.js + 14 cloud + 5 symbols)

report format gains a sixth line:
  timing   animations 4  tooltip 1  debounce 2  mismatched 0
```

---

## 7. Oracle and environment

```
oracle              the captured tree _snapshots/tv-app-mirror-copy-2026-11-30/
                    ships with the work, not inside BUILD-PACKAGE.zip:
                    data/cloud.db (+wal), data/*.json stores, app-local/pine/,
                    replay-capture.log, probe-inv-replay.cjs, and the rig output
                    captured in P0. Without it no gate number exists, only code.
toolchain           Rust stable + wasm32-unknown-unknown + dioxus-cli +
                    wasm-bindgen + wasm-opt + lightningcss, plus a CDP-capable
                    Chrome. Provisioned on the build machine before P0.
feeds               bt-feeds runs against captured fixtures by default; live
                    upstream access is optional and off unless configured.
```

---

## 8. Order of work, unchanged

`P0 rig` → `P1 core+store` → `P2 proto+server` → `P3 replay` → `P4 pine` →
`P5 chart+shell` → `P6 panels+dialogs` → `P7 features` → `P9 multi-user`.
P8 is dropped (see §2). Deletion order as in the ledger §8.

Start with P0 and P1: neither needs the reference screenshots, and both produce
numbers the package can already predict (60,156 bars, 0 ulp fold, replay window
byte-identical).

---

## 9. Fold contract — two folds, pinned to their path (normative)

The P0/P1 report is right: the package names one fold where the running app has
two. They are not interchangeable, and the Rust port must carry both. The
canonical rule is now **path-pinned, not single**:

```
bt-core::fold_time(rows, tf)     time-bucketed.  bucket = floor(t / (60n)) * 60n
                                 (intraday, UTC), 1D = UTC day, 1W = ISO Monday,
                                 1M = UTC calendar month. Group key is the bucket;
                                 the emitted bar carries the bucket floor as `t`.
                                 Used by: every store read path — bars-store,
                                 aggregate.foldRows, chart history, P1 gates.

bt-core::fold_index(rows, n)     index-bucketed.  group = floor(i / n) over the
                                 base array; the emitted bar carries the FIRST
                                 base bar's `t`, not a grid stamp.
                                 Used by: the live wire — tv-agg SeriesState
                                 custom-resolution streaming and bar rewrites.
```

Both merge OHLCV the same way (o first, h max, l min, c last, v sum). The only
difference is grouping and the emitted `t`.

**Why both, and why neither may replace the other.** A chart today gets the same
5-minute series from two different producers depending on routing: a store-backed
series is time-bucketed, an aggregated stream is index-bucketed. Forcing one
producer onto the other's rule changes the `t` values a client already receives,
which is a parity break, not a cleanup.

**Measured divergence, reproduced against the fixtures.** Both folds were run over
`db/bars.ndjson.gz` (60,156 rows, 19 symbols):

```
bars rows                      60,156
symbols                        19
intraday fold pairs (mine)     20         (base tf < target tf, target % base == 0)
divergent pairs                20 / 20
series with off-grid t steps   13         (FX session gaps, crypto holes)
COINBASE:BTCUSD 1 -> 5         t0 mod 300 = 180   every bar differs
CRYPTO:NEARUSD  1 -> 15        t0 mod 900 = 240   every bar differs
```

**The store fold itself is re-verified, not assumed.** The archived
`code/app-local/data/aggregate.js` was executed over the same bars and compared
against the `fold_time` definition above:

```
fold pairs attempted           250      (intraday + 1D/1W/1M)
intraday pairs compared        157
mismatched pairs               0
```

So `fold_time` is pinned by executable reference, not by description. The report's
263 pairs / 228 divergent uses a wider pair set (it adds 1D and 1W targets built
from 31 intraday bases). The direction and the cause are the same and are confirmed
independently: divergence is not noise, it is offset `t0` plus market gaps. On
synthetic gap-free grid-aligned bars, which is all `test-data-engine.js` ever
compares, the two folds agree — that is why the suite never caught it.

**Gate consequences, stated per phase:**

```
P1  store reads       fold_time is the contract. Gate stays: 263/263 pairs, 0
                      mismatch, plus the 7 pinned examples in test-data-engine.js.
                      Already re-verified here: 157 intraday pairs, 0 mismatch,
                      against the archived aggregate.js.
P2  wire protocol     fold_index is the contract. Gate: replay/stream transcripts
                      byte-identical, `t` = first base bar's t, on all captured
                      intraday series including gap-bearing ones.
P1/P2 cross-check     run both folds on the same series and REQUIRE divergence
                      where the fixtures diverge (20/20 in my pair set). A build
                      where they agree everywhere has silently dropped one fold.
```

No document may now say "the fold" without naming which one.

---

## 10. Fixture archive, revision B

The report is right that `PARITY-FIXTURES.zip` rev A was incomplete. It shipped
20 runtime units and left out the two modules `tv-agg.js` needs at load time, so
the fold reference could only be executed behind shims.

Revision B adds, unmodified:

```
code/aggregate.js        app-local/data/aggregate.js    the store fold itself
code/bars-store.js       app-local/data/bars-store.js
code/replay-store.js     app-local/data/replay-store.js  (P3 reference)
code/study-cache.js      app-local/data/study-cache.js
code/feed-index.js       app-local/feeds/index.js
code/feed-inv.js         app-local/feeds/inv.js
code/feed-oi.js          app-local/feeds/oi.js
code/feed-tv.js          app-local/feeds/tv.js
code/tv-agg.js           unchanged, now loads without shims
```

`BUILD-PACKAGE.zip` rev 3 also ships every document individually under `docs/`,
including this file, which rev 2 omitted. The merged `BUILD-PACKAGE.md` now
carries ten documents, not nine.

---

## 11. Serializer contract — normative (added after the builder's first report)

The builder's verdict table row `7.3 JSON` rejected plain `serde_json` with a
substitute (`ryu-js`), and the gate he was asked to print — 7,418,441
re-exported bytes — was not written anywhere in the package. Both are now fixed.
This section is the normative statement; build-brief §9.4 carries the same rule
in the data-parity gate.

**The bar-store re-export is a byte gate, not an equality gate.**

```
record      one JSON object per line, keys in this order:
            symbol, tf, t, o, h, l, c, v, src
separators  compact: "," and ":", no space after either
line ends   LF (\n) between records; NO trailing newline at end of file
t           JSON integer, no decimal point (t is i64 seconds)
floats      ECMAScript Number::toString — exactly what JSON.stringify prints:
              shortest round-trip representation
              integral doubles print 2, not 2.0
              exponent form prints 1e+21, 1e-7  (sign always present;
                exponent used when exp < -6 or exp >= 21)
              negative zero prints 0
encoding    UTF-8, no BOM
bytes       7,418,441 over the 60,156-row oracle
```

Why the substitute is forced, measured:

```
plain serde_json   2.0f64 prints "2.0"        -> gate fails
                   1e21 prints "1e21"        -> gate fails (no sign)
                   -0.0 prints "-0.0"        -> gate fails
ryu-js             ECMAScript float text     -> gate passes
```

`ryu-js` is the crate that implements ECMAScript `Number::toString`; it is a
formatter, so it plugs into a `serde_json` `Formatter` impl. It applies to every
wire and store path that emits numbers. A serializer that is "numerically equal"
is a failed gate.

**Key order is contractual on both sides.** Wire frames and store rows emit
`symbol,tf,t,o,h,l,c,v,src`; layout JSON is parsed with `preserve_order` so a
delta merge round-trips byte-identically. `simd-json` is rejected from every
parity path because its object order is not the input order; if a bulk
non-parity parse later needs the speed, it is a benchmarked, isolated decision.

Rows affected in the verdict table: `7.3 JSON` splits into two components —
number text (above) and large layout blobs (`preserve_order`). Both verdicts are
accepted.

---

## 12. Pine oracle, revision B (added after the builder's first report)

`PARITY-PINE.zip` revision A shipped 4 engine artifacts, 165 registry scripts and
162 `.pine` sources. That runs a script. It does not prove parity, because the
engine **source** and its **352-test suite** were not in the archive: the P4 gate
("165 indicators, 0 difference") had no executable oracle behind it. The verdict
table approved `bt-pine` against a reference the builder could not run.

Revision B ships the whole `pine-engine/` package unmodified from the live tree:

```
pine-engine/index.js, package.json, LICENSE, README.md, examples/
pine-engine/src/     15 files, 10,747 lines   lexer, parser, compile, runtime,
                                              ta, stdlib, strategy, matrix, ...
pine-engine/test/    17 .test.js + bench.perf.js, 6,349 lines, 14 strategy fixtures
engine/pine-engine-facade.js   chart-side facade
harness/heavy-swap-node.cjs    streaming == one-shot, 161/161
harness/test-pine-engine-swap.js   app-side swap checks, 33/0
```

Run it exactly as the package defines:

```
cd pine-engine
node --test test/*.test.js
```

Measured here on 2026-12-01, Node v24, from an extraction of the shipped zip:
**tests 352, pass 352, fail 0, 2.7 s.** That number is the P4 oracle. It is
reproducible without the app tree.

The engine is ours (v0.8.0), not vendor code, so shipping it breaks no rule. It is
a reference to port, not a file to copy: `bt-pine` must match its outputs within
`1e-9` relative on the same bars, and the 352 tests define the language surface
that must survive.

One correction to an earlier statement: the data-engine handoff of 2026-11-29
says "the compute engine is finished, do not rewrite it". That is true of the
**JavaScript** mirror, where the engine is done and 352/352. It is not a ruling
about `bt-pine`, which is a Rust port of that finished engine. Two different
projects, one shared oracle.

---

## 13. The P4 gate, defined (added after the round-7 report)

P4 has now been quoted three ways: "165 indicators, 0 difference" (package),
"368 scripts" (round-7 status), "341/368 exact plot tails" (same). One definition,
binding from here:

```
corpus unit     (registry id, tf)
registry ids    app-local/pinets/registry.json = 165
timeframes      the captured set only: 1, 5, 15, 60, 1D
pairs           165 x 5 = 825, minus pairs with no bars
no-data ids     open-interest, 24-hour-volume,
                volume-weighted-average-price, ultimate-oscillator
                -> reported as skipped-by-declaration, never counted as passes
```

Per pair, the comparison is:

```
bars            ONE symbol's series. Never a merged multi-symbol series: dedup by
                t across symbols silently interleaves instruments
points          the WHOLE series, every point. A tail is not a comparison
tolerance       max relative difference <= 1e-9 over all finite points,
                |a-b| <= 1e-9 * max(1,|a|,|b|)
shape           identical series lengths and identical NaN/NA positions
report          per pair: max abs diff, max rel diff, first divergent index
```

Scripts outside `registry.json` — recovered sources, experiments, user scripts —
are reported separately and never enter the denominator. There is no "368": the
gate denominator is the 165 registry ids, and it shrinks only by the declared
no-data list.

Reproducibility is part of the gate. A run that cannot be repeated on another
machine is not evidence:

```
no absolute paths in any binary
no silent continue: every skipped pair prints its reason
the corpus list, the reference JSON and the diff tool ship with the result
```

### 13.1 Unit and coverage — measured from the builder's own files

`p4_diff.py` compares `(id, tf, plot title)`. Given his `p4-ref.json`,
`p4-rust.jsonl` and that script, the run reproduces exactly:

```
EXACT 341   MISMATCH 13   PARSE-ERRORS 14
```

The arithmetic of the headline follows, and so does its fault:

```
341 + 13 = 354        plot-title comparisons
368 = 354 + 14        fourteen scripts added to a count of plot series
```

A rate may not mix those units. The honest lines are:

```
plot comparisons     341/354 = 96.3%
scripts, all plots   83 of the 92 compared
registry coverage    83 of 165 ids (59 of the other 82 emit no plot at all)
parse errors         14 of 162 file-backed scripts
```

Two further limits, both structural:

```
series length   both sides keep five values: the reference writes arr.slice(-5),
                and p4_gate.rs:62 does .rev().take(5).rev(). No whole-series
                comparison exists in these files.
bars            p4_ref_run.js barsOf() filters by tf only, so all 19 symbols are
                deduped by t into one series; tf=1 has 7,070 unique times against
                5,028 for the largest single symbol. Both engines ran on the same
                interleaved prices, so matches are real but not per-instrument.
```

Titles are a silent filter. An unnamed Rust plot is written as `""`, the JS
reference falls back to `plotN`, and `p4_diff.py` drops the pair. Twenty-eight
plot series left the gate this way, including aroon-oscillator, ulcer-index,
up-down-volume and trend-strength-index. Eight `(id, tf)` records with no ref key
were dropped too: bollinger-bars, cumulative-volume-delta, volume-delta,
williams-fractal. A gate compares by plot index when titles differ; it does not
drop the pair.

Drawing-only ids: 59 registry ids contain no `plot()` call at all. A plot gate
cannot cover them. They are compared on drawing objects or declared out, by
name, in the gate line. The denominator is not 165 × 5.


---

<!-- ===== DOCUMENT: 2026-12-02-source-to-rust-ledger.md ===== -->

# SOURCE-TO-RUST LEDGER — every file in the project, and what replaces it

Document: `2026-12-02-source-to-rust-ledger.md`
Purpose: the answer to "everything". Every byte that makes up the application
today is enumerated here and mapped to the Rust module that replaces it. Nothing
is left at the level of "the shell" or "the renderer".

Read with: `2026-11-30-build-brief.md` (rules and gates), then
`2026-11-30-component-handoff.md` (per-component detail).

---

## 0. The project decomposes into seven inventories

Measured, not estimated:

```
A  captured vendor payload      3,988 files   99.43 MB   30 families
B  our own runtime code            23 units   26,315 lines
C  the Pine engine + scripts       165 scripts  162 .pine files
D  server, socket, aggregation     4 files     7,043 lines
E  front-end components           310 rows     (handoff §3)
F  data stores                    cloud.db 85.85 MB + 4 JSON stores
G  the test suite                  19 files     3,060 lines
```

Every one of the seven is led below with its destination. A builder who works
this document top to bottom touches every byte of the application.

---

## 1. Inventory A — the captured vendor payload

```
files 3,988   JS 2,760 (93.98 MB)   CSS 1,228 (5.45 MB)   total 99.43 MB
unique webpack chunks 2,575        named feature chunks 1,074
webpack modules enumerated 115,573
```

Rule for all of A: **zero files are ported, zero bytes are shipped.** Each family
is *replaced* by an owned Rust module, driven by the token/tool/string dumps in
`specs/vendor/`. "Replaced" means that family's behaviour and appearance are
rebuilt; its code is not used.

| # | family | files | MB | becomes |
|---|---|---:|---:|---|
| 1 | ui-kit | 225 | 14.49 | `bt-ui` — component library, CSS generated from `tokens-shell.md` (936) |
| 2 | trading-ui | 141 | 13.07 | `bt-ui` sections from handoff §3.1–§3.13 (toolbar, dialogs, panels) |
| 3 | ui-lib | 314 | 9.58 | `bt-ui::widgets` — button, input, dropdown, table, tree, tabs, popover |
| 4 | monaco-ide | 10 | 7.86 | **kept**: Monaco embedded behind `PineEditorHost` (handoff §3.14) |
| 5 | app-chunk | 375 | 6.88 | route pages in `apps/web` (chart, my charts, pine, account) |
| 6 | third-party-lib | 180 | 5.72 | crates: `kurbo`, `lyon`, `rstar`, `palette`, `serde`, `wasm-bindgen` |
| 7 | drawing-engine | 95 | 5.13 | `bt-chart::drawings` (handoff §4.3) |
| 8 | css-only | 1,130 | 5.07 | one CSS file emitted from the 1,889 declared token rows (996 distinct names) |
| 9 | locale-pack | 825 | 5.00 | `bt-i18n`, en-US from `ui-strings.txt` (19,549 labels) |
| 10 | trading | 40 | 4.58 | out of scope except the trading panel decision (phase P8) |
| 11 | chart-render-engine | 36 | 4.00 | `bt-chart` raster passes (tiny-skia + canvas 2D) |
| 12 | chart-widget | 67 | 3.38 | `bt-chart` + the chart route in `apps/web` |
| 13 | chart-library-core | 1 | 2.36 | `bt-chart` public API surface (handoff §6.1) |
| 14 | drawing-tools | 144 | 2.09 | `bt-chart::tools` — 74 tools from `vendor/tools.md` |
| 15 | editor-text | 34 | 1.85 | `bt-ui::Editor` — alert editor, text tool, expression input |
| 16 | news-social | 47 | 1.22 | `bt-panels::News` |
| 17 | account-plans | 27 | 1.12 | `apps/server` account routes + account settings dialog only |
| 18 | datafeed-core | 10 | 1.02 | `bt-feeds` + `bt-proto` datafeed contract (handoff §6.2) |
| 19 | charts-graphics | 26 | 0.87 | `bt-chart::icons` — SVG/atlas assets we author |
| 20 | analytics | 19 | 0.80 | out of scope (telemetry); routes answer, nothing rendered |
| 21 | auth-account | 34 | 0.76 | `apps/server` auth + `bt-ui` account dialog |
| 22 | study-definitions | 20 | 0.73 | `bt-pine` builtin registry — 265 ids from `vendor/studies.md` |
| 23 | payments-plans | 115 | 0.42 | out of scope; `/pro-plans/*` answers only |
| 24 | emoji-assets | 4 | 0.41 | asset set only if the emoji picker survives |
| 25 | pine-editor | 14 | 0.35 | `bt-pine` editor host + Monaco bindings |
| 26 | watchlist | 4 | 0.31 | `bt-panels::Watchlist` |
| 27 | screener | 36 | 0.18 | `bt-panels::Screener` |
| 28 | analytics-metrics | 8 | 0.12 | out of scope (telemetry) |
| 29 | datafeed-transport | 7 | 0.06 | `bt-proto` transport |
| 30 | (residual) | — | — | nothing: all 3,988 files are assigned a family in `vendor/census.md`, which is the authority; `index.json` holds `file`/`kind`/`bytes` only |

Check for the builder: every entry in `vendor/index.json` carries a `kind`
(`js` 2,760 / `css` 1,228). The 30 families above partition all 3,988 files.
A file that cannot be assigned to a family is a census defect, not a port task.

---

## 2. Inventory B — our own runtime code

23 units, **26,315 lines**. This is code we wrote and must be either rewritten in
Rust or deleted. Line counts are measured from the snapshot.

| # | file | lines | what it does today | becomes | delete after |
|---|---|---:|---|---|---|
| 1 | `serve.js` | 3,232 | 83 pathname surfaces, HTML surgery, uploads, SSE, stub upstreams | `apps/server` (axum) | P2 gate |
| 2 | `tv-agg.js` | 2,225 | bar aggregation, feed merge, replay state machine, `resumeLive` | `bt-core` + `bt-replay` | P1 gate |
| 3 | `patches.js` | 962 | 962 lines of string rewriting inside vendor JS | **nothing — deleted on day 1** | immediately |
| 4 | `wsproxy.js` | 624 | WebSocket `~m~` framing, replay wire protocol | `bt-proto` | P2 gate |
| 5 | `app-local/app-local-engine.js` | 1,835 | in-page study engine bridge, study map, worker calls | `bt-pine` host | P4 gate |
| 6 | `app-local/pinets/pine-engine.browser.js` | 12,272 | the Pine interpreter bundled for the browser | `bt-pine` compiled to wasm | P4 gate |
| 7 | `app-local/pinets/pinets.min.browser.js` | 433 | PineTS runtime (777 KB minified) | `bt-pine` runtime | P4 gate |
| 8 | `app-local/pinets/pinets.worker.js` | 857 | worker protocol: `open/feed/restart/close/stats` | `bt-pine-wasm` worker, same messages | P4 gate |
| 9 | `store.js` | 118 | SQLite handle and helpers | `bt-store` | P1 gate |
| 10 | `symbols-api.js` | 465 | symbol resolve and search | `bt-feeds` + server route | P2 gate |
| 11 | `pine-local.js` | 428 | local Pine facade (save, list, versions) | `bt-pine` facade + server | P4 gate |
| 12 | `pine-pub.js` | 96 | public script listing | server route | P4 gate |
| 13 | `pine-v4.js` | 344 | Pine v4 → v5 source rewriting | deleted with the language switch | P4 gate |
| 14 | `inv-feed.js` | 422 | upstream quote/bar feed adapter | `bt-feeds::upstream` | P2 gate |
| 15 | `inv-provider.js` | 176 | provider handshake and symbol mapping | `bt-feeds::provider` | P2 gate |
| 16 | `tv-ws.js` | 159 | socket client to the upstream | `bt-proto::client` | P2 gate |
| 17 | `pine-engine-bridge.mjs` | 75 | build-time bridge that bundles the engine | build script, replaced | P4 gate |
| 18 | `heavy-swap-node.cjs` | 343 | engine swap harness for tests | folded into `test-pine-engine-swap` | P4 gate |
| 19 | `app-local/db/index.js` | 482 | SQLite access layer, 11 tables | `bt-store::repo` | P1 gate |
| 20 | `app-local/db/schema.sql` | 164 | schema, WAL, FK, indexes | `bt-store::migrate` | P1 gate |
| 21 | `app-local/db/schema.postgres.sql` | 93 | Postgres variant | `bt-store::migrate` (P9) | P9 gate |
| 22 | `app-local/api/index.js` | 385 | `/api/cloud/v1` handlers | `apps/server::cloud` | P2 gate |
| 23 | `app-local/auth.js` | 125 | sessions, password hashing | `apps/server::auth` | P2 gate |

Not code, but ours, and must be re-created or dropped deliberately:

```
layout-store.json            16 lines   103.8 KB   saved layouts        -> bt-store tables
settings-store.json          32 lines    25.5 KB   chart settings       -> bt-store
watchlists.json             271 lines     6.0 KB   watchlists           -> bt-store
chart-storage-store.json      9 lines     0.2 KB   chart storage        -> bt-store
app-local/study-map.json     78 lines     4.3 KB   study id -> module   -> bt-pine registry
app-local/pine/registry.json 21,320 lines 400.6 KB 165 script manifests -> bt-pine registry
app-local/pinets/registry.json 18,893 ln  459.0 KB engine registry      -> deleted with engine
```

---

## 3. Inventory C — the Pine engine and the saved scripts

```
interpreter    12,272 lines  (pine-engine.browser.js, 450.1 KB)
runtime            433 lines  (pinets.min.browser.js, 777.6 KB)
worker             857 lines  (pinets.worker.js, 39.8 KB)
registry scripts   165 .js files + 162 .pine sources
registry index  21,320 lines  (400.6 KB)
study ids          265 (vendor/studies.md)
```

Destination: one crate, `bt-pine`, compiled twice.

```
bt-pine            lexer (logos) + parser + AST + IR + VM + ta (wide)
bt-pine-wasm       same core, wasm-bindgen worker, message shapes unchanged
bt-pine::builtins  265 study ids, output shapes identical
```

The 165 registry scripts are the acceptance corpus: every one must produce the
same plot set (type, colour, point count, values to 1e-6) before the JS engine is
deleted. The 162 `.pine` sources migrate as data, not as code.

---

## 4. Inventory D — server, socket, aggregation (subset of B, called out because it is the product edge)

```
serve.js      3,232   routes A–G (build-brief §8.1), HTML surgery removed
wsproxy.js      624   ~m~ framing, replay wire order, one replay per connection
tv-agg.js     2,225   fold rules, replay machine, resumeLive, 15 s duplicate swallow
patches.js      962   deleted; nothing replaces it
            -------
            7,043 lines -> apps/server (axum) + bt-proto + bt-core + bt-replay
```

Route families to re-implement, measured from the running server:

```
A page + static          /  ·  /chart/<uid>/  ·  /chart/<uid>/json/  ·  /<host>/...  ·  /terminal/...
B bar data               /api/local/bars · tick · engine · study-cache
C cloud API              /api/cloud/v1/*  (auth, resources, scripts, drawings, blobs)
D persistence            /savesettings/ · /snapshot/ · /x/<id>/ · /charts-storage/* ·
                         /drawing-templates/* · /themes/ · /api/v1/study-templates ·
                         /api/v1/charts/save|count|delete|clone · /my-charts/
E pine                   /pine-facade/* · registry.json · src/<slug>.pine
F emulated upstream      /pricealerts/* · /scanner/* · /screener-* · /news-mediator/* ·
                         /notifications*/news/channel (SSE) · /economic-calendar/* ·
                         /s3-symbol-logo/* · /telemetry/* · /snowplow-pixel/* ·
                         /crud-storage/* · /textnotes/* · /pro-plans/* · /quote_token/ ·
                         /tvcoins/* · /__ss/*
G uploads                /charts/uploads/generate-link/ · /chart-images/* · /x/<id>/
```

Database: 11 tables in `schema.sql` (164 lines), `cloud.db` 85.85 MB,
60,156 bars, 19 symbols, `quick_check = ok`.

---

## 5. Inventory E — front-end components

Already enumerated in `2026-11-30-component-handoff.md`:

```
§3.0–§3.20   shell regions, measured      310 table rows
Appendix A   every control with its box:  25 toolbar · 8 rail groups (74 tools)
                                          7 rail buttons · 6 bottom controls
                                          overlays · 12 floating widgets
```

Destination per row is in that document's `Rust tool` column. This ledger does
not repeat it; it only states that the component inventory is complete at the
control level and that each control's appearance comes from `tokens-shell.md`
(936) and `tokens-chart.md` (953).

---

## 6. Inventory F — data stores

```
data/cloud.db                 85.85 MB   11 tables   60,156 bars   19 symbols
layout-store.json            103.8 KB   saved layouts
settings-store.json           25.5 KB   chart/symbol settings
watchlists.json                6.0 KB   watchlists
chart-storage-store.json       0.2 KB   chart storage stub
```

Destination: `bt-store` with the same file and schema for parity; `sqlx`/Postgres
only in P9. Migration rule: port 1:1 first, prove parity, then normalise.

---

## 7. Inventory G — the test suite that must survive

19 files, **3,060 lines**. These are the existing gates; each must have a Rust
equivalent before its target code is deleted.

| test | lines | proves | Rust owner |
|---|---:|---|---|
| `test-data-engine.js` | 1,310 | fold correctness, feed merge, replay windows | `bt-core`, `bt-replay` |
| `test-inv-feed.js` | 319 | upstream adapter behaviour | `bt-feeds` |
| `test-pine-engine-swap.js` | 214 | engine swap without output change | `bt-pine` |
| `test-replay-res.js` | 184 | replay resolution handling | `bt-replay` |
| `test-alerts-engine.js` | 150 | alert evaluation and trigger shapes | `bt-core::alerts` |
| `test-auth.js` | 148 | sessions, login, password | `apps/server::auth` |
| `test-study-templates.js` | 123 | study template storage | `bt-store` |
| `test-inv-provider.js` | 117 | provider handshake | `bt-feeds` |
| `test-pine-save.js` | 104 | script save and versions | `bt-pine` facade |
| `test-drawing-templates.js` | 96 | drawing template storage | `bt-store` |
| `test-metainfo-inputs.js` | 95 | study input metadata | `bt-pine::builtins` |
| `test-regwall-all.js` | 41 | non-entitled access | out of scope (monetisation) |
| `test-leaks.js` | 32 | no secret leakage | keep as server test |
| `test-patches.js` | 31 | vendor patch integrity | **deleted with `patches.js`** |
| `test-find-identity.js` | 23 | identity response behaviour | `apps/server` |
| `test-mkt-wiring.js` | 22 | market wiring | `bt-feeds` |
| `test-v-diff.js` | 18 | version diff | `bt-pine` |
| `test-v-diff2.js` | 17 | version diff, second case | `bt-pine` |
| `test-19553-upgrade.js` | 16 | upgrade path | `bt-store::migrate` |

---

## 8. Deletion order — nothing is deleted before its replacement passes

```
day 1     patches.js                          (962)   nothing depends on it once
                                                     the shell is ours
P1 gate   store.js, db/index.js, schema.sql   (764)
P1 gate   tv-agg.js fold + replay parts      (2,225)
P2 gate   serve.js, wsproxy.js               (3,856)
P2 gate   symbols-api.js, inv-feed.js, inv-provider.js, tv-ws.js
                                             (1,222)
P4 gate   pine-engine.browser.js, pinets.*, app-local-engine.js,
          pine-v4.js, pine-local.js, pine-pub.js
                                            (15,370)
P5 gate   the captured bundle tree            (3,988 files, 99.43 MB)
```

After the last line the served application is: our wasm, our one CSS file, our
assets, our server. No vendor byte, no patch layer, no JS engine.

---

## 9. Completeness check the builder can run

```
1  every file in _snapshots/.../*.js, app-local/**, db/**, api/** appears in §2 or
   is a probe/tmp script listed below
2  every file in vendor/index.json falls into one of the 30 families in §1
3  every route in §4 is served by apps/server and answers with the same shape
4  every control in handoff Appendix A exists at the measured size
5  every test in §7 has a Rust equivalent passing
6  every registry script in §3 renders identically
```

Excluded from the port, deliberately, as disposable tooling: **35 code files,
1,281 lines total, largest 269 lines** (names starting `tmp-`, `_probe`,
`probe-`, `fetch-`, `find-chunks`, `resolve-chunks`, `ctx-chunks`,
`dump-runtime`, `build-pine-engine-bundle`, `inv-ws-smoke`, `_stdlist`), plus
**34 non-code leftovers** (logs, captured JSON, `.network-response` dumps, one
`.mp4`). They were used to extract and inspect the capture. They are not part of
the application and are not ported. `P0.md`–`P3.md`, `CLOUD.md`, `DEPLOY.md`,
`README-run.md`, `PINE-EDITOR-FIX.md` are notes and are superseded by this
package.

---

## 10. Counts, so "everything" has a number

```
captured files            3,988        99.43 MB      replaced, never shipped
webpack chunks            2,575        named 1,074
own runtime code             23 units   26,315 lines  rewritten in Rust
tests                        19 files    3,060 lines  ported as Rust gates
pine registry scripts       165          .pine 162
study ids                   265
route families                7         routes 60+
DB tables                    11         bars 60,156
front-end controls          310 rows    (25 toolbar, 74 tools, 7 rail, 6 bottom)
shell tokens                936         chart tokens 953
labels                   19,549         class prefixes 18,635
deletions                  3,988 vendor files + 29,375 own lines (26,315 runtime
                           + 3,060 tests), in gate order
```

That is every byte of the application that exists today, and where each one goes.


---

<!-- ===== DOCUMENT: 2026-11-30-component-handoff.md ===== -->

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


---

<!-- ===== DOCUMENT: 2026-11-30-ui-technology-map.md ===== -->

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


---

<!-- ===== DOCUMENT: 2026-11-30-rewrite-blueprint.md ===== -->

# Rewrite blueprint — full Rust, identical look

Date: 2026-11-30
Inputs: complete file census of `_snapshots/tv-app-mirror-copy-2026-11-30`
(6,596 files, 615.8 MB) plus five subsystem reviews of every own-code file.

Census of what must be replaced or ported:

```
3,090  .js    121.74 MB   vendor bundles + our server + overlays
1,228  .css     5.45 MB   vendor styling (not reusable, licence + hashed modules)
  679  .pine    1.83 MB   indicator sources — KEPT as-is (inputs, not engine)
  443  .ts      2.08 MB   pinets-src (old TS engine, replaced)
   66  .html    8.61 MB   captured pages + fixtures
    8  .db    277.45 MB   cloud.db, wal, test dbs
   45  .json   45.24 MB   chartStorage, layouts, scripts, watchlists
```

---

# 1. Target workspace

```
Cargo.toml                    workspace
crates/
  bt-core/        bars, folding, resolution plan, changesets, barset marks
  bt-proto/       TradingView message types, ~m~ framing, version stamps t/ns/lbs
  bt-replay/      replay state machine: cursor, step, tf change, clip, resume-live
  bt-store/       SQLite archive + repositories (bars, resources, scripts, drawings, blobs)
  bt-feeds/       feed trait + tv / investing / open-interest adapters, backfill
  bt-pine/        lexer, parser, IR, VM, ta, matrix, strategy, bars, checkpoints
  bt-chart/       renderer: panes, scales, crosshair, candles, drawings, studies  (NO UI framework types)
  bt-pine-wasm/   bt-pine + bt-core compiled to wasm for the browser worker
apps/
  server/         axum binary: HTTP, WS proxy, routes, auth, static, SSE
  web/            Dioxus 0.7 shell: watchlist, dialogs, toolbars, replay controls
```

Hard rule: `bt-chart`, `bt-core`, `bt-pine`, `bt-proto` carry **no** dependency on
Dioxus, axum or any framework. They are library crates with tests. The UI shell is
replaceable without touching them.

# 2. Dependencies, per crate, with reason

## apps/server (native)

```
axum 0.8                 routing, extractors, WS upgrade, SSE
tokio 1                  runtime, spawn_blocking for SQLite
tower-http               tracing, cors, request limits, timeout, compression OFF (mirror sends identity)
tokio-tungstenite        upstream feed socket
axum::extract::ws        chart socket
rusqlite (bundled)       cloud.db, bars, study cache
r2d2 + r2d2_sqlite       read pool; single writer via Mutex<Connection>
reqwest (rustls)         upstream proxies + investing feed
serde / serde_json       wire protocol, JSON stores
simd-json                never on parity paths; benchmarked bulk parse only
flate2                   .gz multipart fields (pine save)
aho-corasick + regex     serve-time rewrites (only while the vendor tree exists)
rust-embed               vendor tree + our JS inside one binary
mime_guess               content types
scrypt or argon2         password hash (keep scrypt PHC format for migration)
axum-extra CookieJar     session cookie
uuid v4                  ids
chrono / time            bucket maths (bars 1D UTC, 1W ISO Monday, 1M month)
tracing + tracing-subscriber
tower-governor           login/signup rate limit (missing today)
parking_lot / dashmap    in-memory maps (inv cache, alert cache, swallow)
```

## crates/bt-pine (native + wasm)

```
logos                    lexer, zero-copy tokens
(hand-written parser)    precedence, error messages, Pine quirks
smallvec / bumpalo       arena for AST
wide / std::simd         vectorised ta (SMA/EMA/RSI/ATR over columns)
```

## apps/web (wasm)

```
dioxus 0.7.10            components, signals, routing, dx serve hot reload
wasm-bindgen / web-sys   DOM, events, fetch, WebSocket, storage
tiny-skia                rect/fill raster for the chart canvas
wgpu 26                  escape hatch only, if a layer measures too slow
js-sys / gloo-net        socket client, timers
serde-wasm-bindgen       boundary types
```

---

# 3. Server: what must exist

## 3.1 Route families (all currently in serve.js, 3,232 lines)

```
A  static + page
   /                             302 -> /chart/<uid>/
   /chart/<uid>/                 base page + injected boot data
   /chart/<uid>/json/            saved layout or initData
   /<host>/...                   vendor tree, ext fallback .html, 0x0 svg for missing
   /terminal/...                 byte-for-byte, no rewrite
B  bar data (ours)
   /api/local/bars               aggregateFromStore by symbol/tf/from/to
   /api/local/tick               price -> alert engine
   /api/local/engine             engine counters
   /api/local/study-cache        GET/POST indicator cache
C  cloud API (ours)
   /api/cloud/v1/*               auth, resources, scripts, drawings, versions
D  chart persistence (ours)
   /savesettings/                merge delta
   /snapshot/                    multipart PNG -> data/snapshots
   /charts-storage/*             layout/drawings delta merge (null deletes)
   /drawing-templates/*          per-tool templates
   /themes/, /save-theme/, ...   chart themes
   /api/v1/study-templates       template CRUD
   /api/v1/charts/save|count|delete|clone
   /my-charts/
E  pine
   /pine-facade/*                list, save, translate, versions, delete, auth-to-write
   /app-local/pinets/registry.json, /app-local/pinets/src/<slug>.pine
F  emulated TradingView stubs (must keep exact response SHAPES)
   /pricealerts/*                {s,id,r} raw rows, not {success,payload}
   /scanner/*, /screener-*       captured fixture -> upstream
   /news-mediator/*              empty envelopes {items,total,hasMore}
   /notifications/*/news/channel SSE with 20 s ping, 5 min cap
   /economic-calendar/*, /s3-symbol-logo/*, /telemetry/*, /snowplow-pixel/*
   /crud-storage/*, /textnotes/*, /pro-plans/*, /quote_token/, /tvcoins/*
   /__ss/*                       symbol search + investing rows spliced at index 10
G  uploads
   /charts/uploads/generate-link/
   /chart-images/*               blob store, magic-byte sniff
   /x/<id>/                      share links
```

Non-obvious requirements, each one a bug if missed:

```
traversal guard      canonicalise, compare with separator, reject after decode
body drain           stub handlers must consume the request body or the socket stalls
SSE close            end on response close, not request close (else reconnect storm)
multipart            hand-rolled today: boundary parse + gzip fields + binary slice
upstream absence     502 JSON / captured file / placeholder — never hang
alerts reply shape   raw {s,id,r}; ids numeric on delete
storage writes       deltas (null deletes), never whole snapshots
```

## 3.2 WebSocket transport + data engine

Message set to implement (bt-proto): `resolve_symbol`, `create_series`,
`modify_series`, `remove_series`, `request_more_data`, `request_more_tickmarks`,
`create_study`, `remove_study`, `get_first_bar_time`, pointsets, and the replay
family `replay_create_session`, `replay_get_depth`, `replay_add_series`,
`replay_remove_series`, `replay_reset`, `replay_step`, `replay_play`(start),
`replay_stop`, `replay_delete_session`.

Server→client: `symbol_resolved`, `series_loading`, `timescale_update`, `du`,
`series_completed`, `timescale_completed`, `series_error`, `critical_error`,
`replay_ok`, `replay_point`, `replay_error`, `replay_resolutions`, `replay_data_end`.

Reply orders that are contractual:

```
add_series    replay_ok(turn) -> replay_resolutions[res,"1S"]   (no bars)
reset         replay_ok -> replay_point -> series reload paints the window
step          replay_ok -> (replay_point if moved) -> one-bar du
at end        replay_ok -> replay_data_end
stop          replay_ok ; delete_session -> no reply, then live repaint
```

Data invariants (from the review, all testable):

```
bars keyed (symbol,tf,t), t = bar-open Unix SECONDS, unique, ascending
fold: path-pinned, two functions (builder-answers §9)
  fold_time  intraday floor(t/60n), 1D UTC, 1W ISO Monday, 1M month; t = bucket floor
             store read paths
  fold_index group floor(i/n) over the base array; t = first base bar's t
             live wire (tv-agg custom resolution + bar rewrite)
  both merge O first H max L min C last V sum
wire fold and store fold disagree on offset t0 and on gaps: 20/20 intraday fixture
  pairs diverge. Do not unify them; the earlier "wire group == store group" claim
  was wrong and held only for synthetic grid-aligned bars.
store load served only if last bar within periodSec+60 of now
every series node carries t (turnaround) + ns; message carries t/t_ms
lbs.bar_close_time = last.t + periodSec
store-served load swallows feed's series_loading + timescale_update + series_completed
  (2 each, 15 s); one-bar du always passes
replay-owned series: loads never forwarded, live du deleted, no bar with t > point
one replay per connection; a new add supersedes
intraday replay uses the deeper normalised INV twin; daily+ stays on the vendor feed
```

## 3.3 Persistence

```
SQLite now: cloud.db (85.9 MB, 60,156 bars, 19 symbols)
  users, sessions, resources, scripts, script_versions, drawings, blobs,
  bars, bar_meta, study_cache, schema_meta
  WAL on, FK on, BEGIN IMMEDIATE single writer
Postgres later (multi-user publishing):
  TEXT json -> JSONB, blobs -> S3/object_store, RLS or app.owner_id,
  migrations via refinery/sqlx migrate, SERIALIZABLE for multi-statement ops
JSON stores (ours): layouts, chartStorage, settings, drawingTemplates,
  chartThemes, pineScripts, watchlists — move to DB tables in the rewrite
```

Auth gaps to fix in the rewrite (they are real today): cookie has no `Secure`,
no CSRF token, no login rate limit, session sweeper absent.

# 4. Frontend: what must exist

## 4.1 Chart renderer (`bt-chart`, framework-free)

```
surfaces            main pane, N study panes, volume, price scale, time scale
scales              linear/log, percent, auto-fit, visible range, right offset
candles             4 styles now visible: candles, bars, line, area + volume
crosshair           magnet modes, labels on both axes, measurement tool
legend              symbol, interval, OHLC values, study legend rows
drawings            74 tools: trend line, ray, channel, fib (7), gann (4),
                    elliott (2), shapes, text, callout, arrows, stickers, emoji,
                    brush/highlighter, position/order/risk-reward, measure,
                    forecast, volume profile, anchored VWAP, patterns
drawing engine      anchor hit-testing, handles, snapping, z-order, grouping,
                    lock/hide, templates, undo/redo, clipboard, sync across panes
studies pane        plot family: plot, plotshape, plotchar, plotcandle, plotbar,
                    plotarrow, hline, fill, bgcolor, barcolor; labels, lines,
                    boxes, polylines, tables, linefills
replay UI           point picker, step, play/pause, speed, exit, countdown,
                    "replay ending" dialog
panels              watchlist (lists, sections, columns, colours, drag reorder),
                    data window, object tree, chart properties dialogs,
                    symbol search, compare, intervals, templates, go-to-date
```

Rendering plan: `tiny-skia` rasters candles/grid/volume/studies/drawings/fills
into one frame bitmap (axis-aligned rects: identical in any rasteriser, no JS
bridge); the same canvas then takes text and 1 px curves through canvas 2D
`fillText`/`stroke`, which is the only exact path for Skia anti-aliasing.
`wgpu` is the escape hatch for a layer the diff proves too slow, not the
default. Target: 5,000 candles at 60 fps, 100k bars scroll without allocation.

## 4.2 Shell (`apps/web`, Dioxus)

```
layout      top toolbar 38 px, left drawing rail, right widgetbar, bottom bar,
            4 px gutters, chart fills the rest
screens     chart, my-charts, pine editor, scripts list, account/plans (local)
state       signals + a store mirroring layout/chartStorage JSON shapes,
            so saved layouts keep working
transport   one WebSocket per chart, reconnect, version-stamped messages
workers     bt-pine-wasm in a web worker, postMessage contract kept
```

# 5. Look parity — the exact numbers

Two-layer token model: raw ramps -> semantic tokens, switched by
`html[data-theme=dark][data-tvtheme]`.

```
BACKGROUND
  --color-body-bg                 #1a1020   (vendor #000)
  --color-chart-page-bg           #281732   (vendor #222)
  --color-bg-primary              #211428   (vendor #131313)
  --color-bg-secondary            #1a1020
  glass                           #160f1ed9 / #160f1ebf

BORDER
  --color-border                  #321d3e   (vendor #303030)
  --color-divider                 #3f254d   (vendor #464646)
  --color-border-table            #281732

TEXT
  --color-text-primary            #e0d5e5   (page bundle #c0adc8)
  secondary                       #8a6f97   (vendor #8c8c8c)
  tertiary                        #9c83a7   (vendor #9c9c9c)

ACCENT
  --color-brand                   #7c5cff   (vendor #2962ff)
  hover                           #6a49f0
  active                          #583ad6
  --color-selection-bg            #3a2b7a   (vendor #143a87)

PURPLE COLD-GRAY RAMP
  50 #faf7fb  100 #f4eef6  150 #ece4ef  200 #e0d5e5  300 #c0adc8
  400 #9c83a7 450 #8a6f97  550 #735a82  700 #3f254d  750 #321d3e
  800 #281732 850 #211428  900 #1a1020

CHART CANVAS (JS theme object, not CSS — keep exactly)
  up #089981   down #f23645   border #378658   wick #737375
  grid rgba(242,242,242,.2)   crosshair #9c9c9c   pane #0f0f0f
  volume up rgba(8,153,129,.5)  down rgba(242,54,69,.5)

TYPOGRAPHY
  ui: -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif
  display: EuclidCircularSemibold 48/56 600
  mono: monospace
  scale: 11 (axis labels, .4px letter-spacing) / 12 / 13 (body, 13/18) /
         14 (buttons 14/32) / 16 / 18 / 24 / 48
  always font-feature-settings: "tnum" on, "lnum" on

GEOMETRY
  top toolbar button 38x38          gutters 4 px
  radius: 4 px controls, 6 px our widgets, 10 px our panels
  checkbox 18x18 r3                 dialog/section header 48 px
  body min-width 320 px             html,body overflow hidden, 100% height
```

One item to verify at runtime before locking the port: whether the chart pane keeps
the vendor `#0f0f0f` or adopts our purple pane `#1a1020`. Seam test, one screenshot.

What cannot be reused: the 1,228 vendor CSS files (licence plus hashed
CSS-module class names). Components must be rebuilt against the tokens above.
What does not change: every colour, size and font listed here.

# 6. The engine (Pine stays the language)

```
interface to implement       lex -> parse -> compile -> Program IR -> VM
public API                   ScriptRunner: applyBar/onTick/onBar/truncate/
                             setInputs/setConfig/outputs/inputSpecs/plotValues
language surface             Pine v5/v6: var/varip, tuples, UDT type, enum, methods,
                             import/libraries, switch, loops, arrays, matrices, maps,
                             request.security, drawings, full plot family,
                             strategy.* broker emulator, alerts
worker protocol              {t:'open'|'feed'|'restart'|'close'|'stats'} in,
                             {t:'rows'|'error'|'restart'|'stats'} out, wire drawings
checkpoints                  every 32 bars, truncate O(K) not O(n)
```

Port risk, ranked: (1) checkpoint/rollback equivalence, (2) per-site series state for
arrays/maps/UDTs/drawings, (3) strategy intrabar path. Mitigation: differential
testing against the current JS engine on the 165 registry indicators plus saved user scripts,
bar-by-bar output diff (values, colours, drawings) must be zero before PineTS is deleted.

# 7. Framework decision

```
server           axum 0.8       actix is ~10% faster on synthetic rps and worse to maintain
transport        tokio-tungstenite
store            rusqlite        Postgres via sqlx when multi-user
chart renderer   tiny-skia       framework-free; this is the long-lived asset
UI shell         Dioxus 0.7.10   chosen for structure, not speed:
                                 - components shared with a future desktop build
                                 - signals + hot reload for a 6,000-line shell
                                 - no SSR: neither needs it nor pays for it
engine           Rust -> native + wasm, one source
```

Rejected, with reason:

```
Leptos 0.8.23    its advantage (SSR, smallest bundle) is unused; web-only
Yew              VDOM over a canvas app, largest bundle, worst update cost
Sycamore         good ideas, smallest ecosystem
Loco             server-side convention layer on axum — nothing for the browser
Topcoat          server-first, no wasm — wrong shape
MoonZoon         too few production users
Tauri            a desktop wrapper, not a UI language; add later around apps/web
Iced             native desktop GUI; possible future desktop shell, not the web one
MoonBit          fastest new claims, but no SQLite/WS/WebGL maturity
C#/Blazor        fastest measured server, 1-2 MB payload, GC in a canvas app
```

Bundle-size argument is void here: the thing being replaced is 92 MB of vendor JS.
Choosing for 180 kB vs 260 kB is choosing for a rounding error.

# 8. Phases and acceptance criteria

```
P1  bt-store + bt-core            bars, fold_time + fold_index, replay cursor
    done when: existing test suite ported; fold_time output equals current JS on
    the real store (bitwise on 60,156 bars); fold_index matches the live wire;
    replay window byte-identical to probe-inv-replay output

P2  bt-proto + apps/server        socket, routes, static, auth
    done when: the current chart page loads through the new server and paints
    live bars, zero console errors; all 60+ route shapes answered

P3  bt-replay + resume-live       replay end to end
    done when: 5m -> forward -> 15m -> 60m -> back -> X returns to live with no
    symbol change, in one take, on the real store

P4  bt-pine + wasm worker         engine port
    done when: differential test vs current engine passes on all 165 registry indicators
    and every saved script; then PineTS files are deleted

P5  bt-chart + Dioxus shell       look parity
    done when: side-by-side screenshot diff against today's page at 3 breakpoints:
    tokens, typography, geometry identical; 5,000 candles at 60 fps; 74 drawing
    tools present

P6  drawings + studies UI + panels
P7  multi-user: Postgres, S3 blobs, rate limits, CSRF, Secure cookies
```

Only P7 is a departure from today's behaviour. P1-P6 are parity by definition.

# 9. Dead weight confirmed for removal (after their phase lands)

```
pine-build/node_modules        2.6 MB   build-only
pine-build/_emit-*, _probe*, raw/      old PineTS pipeline
pinets-build/node_modules     29.4 MB   build-only
pinets-build/pinets-local      7.7 MB   replaces with bt-pine-wasm
app-local/pinets/*           14,207 lines
pine-engine/                 10,625 lines   after bt-pine passes differential test
pine-engine-package/            174 files   npm packaging, unused
_probe*.js, tmp-*.js, tmp-*.md, *.network-*   throwaway
_p0-check.db, serve-*.log      test/log noise
```

Kept: `app-local/pine/*.pine` (679 .pine files total, incl. sources) — those are
indicator sources and the differential-test corpus.


---

<!-- ===== DOCUMENT: 2026-11-30-full-application-contract.md ===== -->

# The full application, read — measured contract

Date: 2026-11-30
Snapshot: `_snapshots/tv-app-mirror-copy-2026-11-30`
Artifacts: `docs/superpowers/specs/vendor/`

---

## 0. Coverage ledger

This is the answer to "you only read mine". Both halves, counted.

| half | files | size | how it was read |
|---|---:|---:|---|
| our own code | ~225 | 16.2 MB source | line by line, 5 reviewers, ~25,000 lines |
| vendor JS | 2,760 | 93.98 MB | parsed file by file: every webpack module boundary, every export name, every tool chunk, every locale label |
| vendor CSS | 1,228 | 5.45 MB | parsed file by file: every custom property, every class family, every token-layer selector |
| vendor assets | 51 | 5.65 MB | inventoried (atlases, icon fonts, emoji, mp3) |
| captured HTML | 66 | 8.61 MB | endpoint fixtures + the chart page itself |
| Pine sources | 679 | 1.83 MB | inventoried, kept as the differential-test corpus |
| databases | 8 | 277.45 MB | schema + row counts + integrity (`quick_check=ok`) |
| JSON stores | 45 | 45.24 MB | top-level keys, ownership, write path |

Totals: **3,988 vendor files / 99.43 MB read by parser**, 115,573 webpack module
entries enumerated, 2,575 unique chunk names, 1,074 named feature chunks.

Nothing in `static.tradingview.com`, `terminal/` or our own tree is unaccounted
for. The extractor is `tools/vendor-extract.mjs`; the classifier is
`tools/vendor-census.mjs`; token dumps are `tools/token-dump.mjs`.

---

## 1. What the application consists of, by family

Measured, `vendor/census.md`.

| family | files | MB | what it is |
|---|---:|---:|---|
| ui-kit | 225 | 14.49 | TradingView's own component library (dialogs, menus, tooltips, tables) |
| trading-ui | 141 | 13.07 | order ticket, broker panel, positions, account manager |
| ui-lib | 314 | 9.58 | second-generation component layer (`--ui-lib-*` tokens) |
| monaco-ide | 10 | 7.86 | Pine Editor / code editing engine |
| app-chunk | 375 | 6.88 | anonymous feature chunks resolved by content |
| third-party-lib | 180 | 5.72 | Monaco parts, polyfills, vendor deps |
| drawing-engine | 95 | 5.13 | line-tool framework, anchors, magnet, hit-testing |
| css-only | 1,130 | 5.07 | all styling, hashed CSS modules |
| locale-pack | 825 | 5.00 | translated strings, 19,549 English labels |
| trading | 40 | 4.58 | trading journal, risk, equity |
| chart-render-engine | 36 | 4.00 | panes, scales, series views, crosshair |
| chart-widget | 67 | 3.38 | widget shell, toolbar, bottom bar, replay dialog |
| chart-library-core | 1 | 2.36 | the public library bundle |
| drawing-tools | 144 | 2.09 | 74 distinct tools, 2 build copies |
| editor-text | 34 | 1.85 | text editors, alert editor, rich text |
| news-social | 47 | 1.22 | news, ideas, comments, chatbot |
| account-plans | 27 | 1.12 | account, subscription surfaces |
| datafeed-core | 10 | 1.02 | series subscription, quotes, history |
| charts-graphics | 26 | 0.87 | icon/sticker atlases, colour, fonts |
| analytics | 19 | 0.80 | telemetry, experiments |
| auth-account | 34 | 0.76 | login, signup, session UI |
| study-definitions | 20 | 0.73 | indicator registry |
| payments-plans | 115 | 0.42 | 168 paywall/regwall chunks in total |
| emoji, pine-editor, watchlist, screener, metrics, transport | 69 | 1.32 | remaining feature chunks |

Feature-chunk counts by name (basename match, not path):

```
trading/broker/order/paper/position    51 files   4.90 MB
chart/replay/series/symbol/study        94 files   4.39 MB
line-tool/lt-                          156 files   3.54 MB
pine/monaco/script/backtesting          39 files   1.07 MB
alerts                                  26 files   0.66 MB
news/social/chatbot/copilot             19 files   1.16 MB
user/account/auth                       16 files   0.61 MB
screener/scanner                         4 files   0.14 MB
paywall/regwall/paid/subscription      168 files   0.43 MB
```

The paywall family is TradingView monetisation, not product. It exists in the
copy only because the copy is complete. In our application there is nothing to
sell to ourselves: those chunks are ported as dead code or not at all, and that
decision is the user's, not an assumption.

---

## 2. The surface that must exist, counted

| surface | count | artifact |
|---|---:|---|
| drawing tools | 74 | `vendor/tools.md` — per-tool property keys and labels |
| study/indicator ids | 265 (STD;*, @tv-basicstudies) | `vendor/studies.md` |
| English UI labels | 19,549 | `vendor/ui-strings.txt` |
| shell design tokens | 936 | `vendor/tokens-shell.md` |
| chart design tokens | 953 | `vendor/tokens-chart.md` |
| CSS class families | 18,635 | `vendor/classes.md` (top 400) |
| exported symbols | 17,137 | `vendor/api-surface.json` |
| unique chunks | 2,575 | `vendor/index.json` |
| webpack modules | 115,573 | `vendor/index.json` |
| initial page scripts | 46 JS + 18 CSS | load order, measured |
| routes (our server) | 60+ | blueprint §3.1 |
| DB tables | 11 | `app-local/db/schema.sql` |
| drawing-tool icons | 75 KB icon set + 421 KB sticker atlas | `line-tools-icons`, `lt-stickers-atlas` |

The 19,549 labels are the real UI inventory: every menu item, dialog title,
button, tooltip and error message in the application, already extracted as text.
That set is the acceptance list for the shell — if a label exists today and has
no home in the rebuild, a feature is missing.

---

## 3. Look parity — now a complete contract, not a sample

Two token layers, fully dumped:

```
vendor/tokens-shell.md    936 tokens from 92522 (shell :root) + 5 feature layers
                          light/dark pairs preserved verbatim, e.g.
                          --color-body-bg          var(--color-white) | var(--color-black)
                          --color-bg-primary       var(--color-white) | var(--color-cold-gray-850)
                          --color-brand            var(--color-tv-blue-500)
                          --color-chart-page-bg    var(--color-cold-gray-150) | var(--color-cold-gray-800)
                          --color-background-glass-primary  #ffffffe6 | #131313d9

vendor/tokens-chart.md    953 tokens from 28140 (chart :root) + 8395
                          --color-pane-bg, --color-pane-secondary-bg,
                          --trading-panel-border-color, axis and crosshair tokens
```

Our purple theme then remaps the ramp and brand at
`html[data-theme=dark][data-tvtheme]`:

```
--color-body-bg        #1a1020      --color-brand          #7c5cff
--color-chart-page-bg  #281732      --color-brand-hover    #6a49f0
--color-bg-primary     #211428      --color-brand-active   #583ad6
--color-border         #321d3e      --color-selection-bg   #3a2b7a
--color-divider        #3f254d      --color-text-primary   #e0d5e5
--color-border-table   #281732      secondary #8a6f97  tertiary #9c83a7
```

Because every token name and its light/dark pair is now extracted, the rebuild
can reproduce the theme by *declaring the same token names with the same values*
instead of reverse-engineering them from screenshots.

Chart canvas is not CSS — it is a JS theme object: up `#089981`, down `#f23645`,
border `#378658`, wick `#737375`, grid `rgba(242,242,242,.2)`, crosshair
`#9c9c9c`, pane `#0f0f0f`.

---

## 4. What the tool extraction changed

Each of the 74 tools now has its observable property keys. This is concrete, not
speculative — e.g.:

```
fib-retracement   level, coeff, visible, text, color, linetoolfibretracement,
                  trendline.color, trendline.linewidth, levelsStyle.linewidth,
                  erase level line, "Fib retracement"
anchored-vwap     frozen, interval, symbol, color, colorup, colordown, palette,
                  target, "VWAP", "UpperBandLine", "LowerBandLine"
brush             smooth, widths, linetoolhighlighter, "Presentation highlighter"
callout           RoundRadius, TextMargins, MinWidth, "Callout"
```

So the drawing layer is a data model with named properties — exactly what a Rust
`bt-chart` drawing module needs — not a canvas trick to be imitated visually.

---

## 5. Mapping to the Rust workspace

| measured family | destination | note |
|---|---|---|
| chart-library-core, chart-render-engine | `crates/bt-chart` | panes, scales, series views, crosshair, legend |
| drawing-engine, drawing-tools, atlases | `crates/bt-chart::drawings` | 74 tools, property model above |
| datafeed-core, chart-widget transport | `crates/bt-proto` + `bt-replay` | message contract already extracted |
| study-definitions, pine sources | `crates/bt-pine` | 265 study ids, 679 .pine corpus |
| pine-editor / monaco | `apps/web` code editor | Monaco has no Rust equivalent; embed or rebuild |
| ui-lib, ui-kit | `crates/bt-ui` | 1,250 tokens, 936 shell + 953 chart |
| watchlist, screener, alerts, news | `apps/web` + `apps/server` | feature modules, one per family |
| trading-ui, trading, account-plans | `crates/bt-trading` (later phase) | 18 MB; only if trading panel is kept |
| locale-pack | `apps/web/i18n` | 19,549 labels, English complete |
| analytics, paywall, regwall | not ported | TradingView business code |
| our server, engine, stores | `apps/server`, `bt-store`, `bt-core` | already read line by line |

---

## 6. Framework: the full read does not change the answer, and here is why

The census says the shell is ~9.6 MB of component code and 19,549 labels, while
the chart — the actual product — is ~8 MB of renderer and 74 tool models. The
framework only governs the shell. It touches zero pixels of the chart.

```
axum 0.8        server
tiny-skia       rect/fill rasterer (framework-free, permanent asset)
canvas 2D       text raster via web-sys (exact Skia AA)
Dioxus 0.7.10   shell components (replaceable; 936 tokens drive it)
Rust Pine       engine, native + wasm (Pine stays the language)
```

Leptos would be equally correct for the shell and loses the desktop/mobile path.
Nothing in the 115,573-module census favours or penalises either. The framework
decision stands on structure, not on this measurement.

The one thing the full read changes: the work is not "port 92 MB of JS". It is
"implement 74 tool models, 265 studies, ~1,250 design tokens, 19,549 labels, 60+
routes and one message protocol". That is a finite, enumerated list — every item
of it now written down.

---

## 7. Sequencing (all of it, ordered by dependency)

```
P1  bt-store + bt-core      bars, folding (fold_time + fold_index)   gate: fold parity on 60,156 bars
P2  bt-proto + server       socket, 83 pathname surfaces + 14 cloud + 5 symbols, auth,
                            static                              gate: page loads, live bars, 0 errors
P3  bt-replay               cursor, step, tf change, resume-live   gate: one-take replay returns to live
P4  bt-pine + wasm          engine                                 gate: differential vs 165 registry indicators = 0 diff
P5  bt-chart                renderer, 74 tools, 265 studies        gate: screenshot diff at 3 breakpoints
P6  shell                   Dioxus, 19,549 labels, panels          gate: every label has a home
P7  feature families        watchlist, alerts, screener, news      gate: per-family parity checklist
P8  trading panel           order ticket, positions, journal       gate: only if kept
P9  multi-user              Postgres, S3, CSRF, rate limits        gate: behaviour change, documented
```

P1–P6 are parity by definition. P7–P8 are feature parity per family. P9 is the
only phase that intentionally differs from today.

---

## 8. Honest limits of this pass

- Vendor code was read structurally, not semantically: module boundaries, export
  names, property keys, labels, tokens. Behaviour was verified at runtime and
  through the patches we already maintain, not by reading 94 MB of minified code
  in a chat window — that is physically impossible and would add no information
  that the extraction does not already hold.
- Anchors per drawing tool are not yet in `tools.md`; they come from runtime
  inspection of the drawing model when `bt-chart` starts.
- The 375 anonymous `app-chunk` files are classified by content signature, not by
  reading each one; each is listed in `index.json` with its byte size and module
  count.


---

<!-- ===== DOCUMENT: 2026-11-30-full-application-anatomy.md ===== -->

# Full application anatomy

Date: 2026-11-30
Source: `_snapshots/tv-app-mirror-copy-2026-11-30` — every number below measured
from the file tree, not estimated.

Total: 6,596 files, 615.8 MB.

## 0. The one-sentence shape

It is the **real TradingView web application** — the market site, the chart
library, the Pine editor, the publishing backend, the isolated fleet — served
offline by a small local proxy, with a local data engine bolted in where
TradingView's servers used to be.

## 1. Size map

```
366.4 MB    43 files   data/                        live databases and JSON stores
 92.0 MB  3,569 files  static.tradingview.com/      the application shell bundles
 66.0 MB     1 file    _probe.mp4                   probe recording
 47.9 MB  5,515 files  .git/                        history
 41.8 MB  1,030 files  pinets-build/                Pine engine build output
 17.0 MB    350 files  app-local/                   OUR code: engine, db, api, feeds, pine
 13.0 MB    464 files  terminal/                    the chart library itself
  4.6 MB      5 files  scanner.tradingview.com/     captured screener responses
  4.3 MB    554 files  pine-build/                  older Pine build output
  2.7 MB     22 files  www.tradingview.com/         the captured page + our overlays
  1.0 MB      1 file    replay-capture.log          captured replay conversation
  0.8 MB     59 files  pine-engine/                 Pine engine SOURCE (ours)
  0.6 MB    174 files  pine-engine-package/         Pine engine npm package
  ...        ...        s3, telemetry, news, pricealerts, crud-storage, economic-calendar,
                        charts-storage, screener-*, symbol logos: captured route fixtures
```

Three code groups:
1. **Vendor** (closed): `static.tradingview.com` 92 MB, `terminal/charting_library` 12.9 MB.
2. **Ours** (open, ~27,000 lines): `serve.js`, `wsproxy.js`, `tv-agg.js`,
   `patches.js`, `app-local/*`, `pine-engine/*`, `www.tradingview.com/*.js`, tests.
3. **Data**: `data/`, `scanner.tradingview.com/`, symbol logos, route fixtures.

## 2. Boot path — what happens when a chart page opens

```
browser -> http://127.0.0.1:8289/chart/j3mUKCaZ/
             serve.js
               reads www.tradingview.com/chart/j3mUKCaZ/index.html   (370 KB)
               runs patches.js rewrite() over the HTML and every JS it serves
               injects our scripts before </body>
             browser parses the page
               loads 111 bundle scripts from static.tradingview.com/static/bundles
               loads chart library modules from terminal/charting_library/bundles
               runs our injected overlays
             chart opens a WebSocket -> native-builtin-bridge / tv-ws.js
               -> wsproxy.js :8290 -> upstream data feed (or local store)
```

`serve.js` also emulates the 60+ HTTP routes the page calls. Nothing reaches
the internet.

## 3. Application shell (`static.tradingview.com`) — 92 MB, 3,566 files

This is the **whole TradingView product**, not just a chart:

| Part | Where | What it is |
|------|-------|-----------|
| Page/routing/tariffs | `77766.*.js` (6.6 MB) | The main app bundle: routes, account, plans, feature flags |
| Screener tables | large chunks, `scanner.tradingview.com` fixtures | Market screeners, breadth metrics |
| Watchlists | `watchlist` bundles + `data/watchlists.json` | Watchlist UI |
| News and streams | `news-mediator.tradingview.com` fixtures | News feed, discussion |
| Broker/trading | `cqg.*.js` (1.6 MB), `trading-journal-dialog` (1.0 MB) | Broker integrations, order tickets |
| Pine editor, publishing | `pine-facade.tradingview.com` fixtures (11 files) | Script editor, publish flow, script pages |
| Alerts, notifications | `pricealerts.tradingview.com` fixtures (3 files), `telemetry` (6) | Alerts, push channels |
| Account, GSI, admin | `crud-storage`, `charts-storage`, `economic-calendar`, `s3-symbol-logo` (54 logos) | Storage endpoints, calendar, logo CDN |
| Locale/i18n | `en.*` chunks in both bundle sets | 37 locale chunks in the chart library alone |

The page loads 111 of these bundles; the rest are lazy chunks reached by normal
use (opening a screener, the editor, a dialog).

## 4. Chart library (`terminal/charting_library`) — 12.9 MB, 461 bundles

This is what most people mean by "the chart". Entry points:

```
terminal/charting_library/charting_library.standalone.js   1-line loader
terminal/charting_library/bundles/runtime.20c07beb9e6101b89d3c.js
terminal/charting_library/bundles/library.44380942f99004ae1449.js   817 lines, the core
terminal/index.html + terminal/datafeed.js                 16-line local datafeed shim
```

Bundle census inside `bundles/`:

```
 72  line-tool-*             drawing tools, one module each
 37  en.*                     locale chunks
 13  chart-*                  chart chrome, toolbars, tooltips, GUI controller
 10  trading-*                orders, positions, account manager, DOM
  4  study-*                  studies pane, property pages, search dialog
  4  symbol-*                 symbol search, info, details, list service
  1  watchlist-widget         watchlist
  1  replay-ending-dialog     bar replay UI
  1  library-studies          built-in indicator registry
 72+ remaining                dialogs, panels, object tree, templates, news, export
```

Full subsystem list inside the library:

```
panes and views      series-pane-views, study-pane-views, lt-pane-views
scales and axes      price-scale-mode-buttons-renderer, series-icons-map
crosshair/tooltip    chart-floating-tooltip, lollipop-tooltip-renderer, chart-event-hint
drawing tools        line-tool-* (72), drawing-toolbar, line-tools-synchronizer,
                     favorite-drawings-api, lt-icons-atlas, lt-stickers-atlas,
                     line-tools-icons, chart-paste-line-tool-hint
indicators/studies   studies.9090c46be2e63e82bfd1.js, study-property-pages-with-definitions,
                     library-studies, restricted-toolset, study-technicals-search-dialog
replay               replay-ending-dialog + replay API on the datafeed
watchlist/widgetbar  watchlist-widget, widgetbar, footer-widget, footer-widget-tab-model
trading              trading-order-ticket, trading-account-manager, trading-dom,
                     trading-groups, order-widget, position-widget, close-position-dialog
dialogs/panels       go-to-date, compare, symbol-info, object-tree, templates, alerts,
                     table-view, data-window, load-chart, change-interval, custom-intervals
persistence          chart-storage-external-adapter, chart-storage-library-http,
                     ichart-storage, chart-widget-gui
export/snapshots     export-data, take-chart-image-impl, take-chart-snapshot, data-export-dialog
news                 news-description-dialog, news API
```

## 5. Our overlays on top of the vendor app (`www.tradingview.com`, 2.7 MB)

Injected by `patches.js` at serve time, not stored in the captured HTML:

```
app-local/app-local-engine.js        1,835 lines  boots local mode, owns layout/state,
                                                  hooks the chart datafeed
www.tradingview.com/style-overlay.js   947 lines  CSS/DOM corrections
www.tradingview.com/theme-selector.js  550 lines  theme switching, theme-purple.css (23 KB)
www.tradingview.com/native-builtin-bridge.js 117  routes built-in indicators to local Pine
www.tradingview.com/hide-publish.js     49 lines  hides publishing UI
www.tradingview.com/local-gsi.js        16 lines  replaces Google sign-in
www.tradingview.com/chart/j3mUKCaZ/index.html  370 KB  the captured page
www.tradingview.com/financial/fundamentals_config_v2/index.html 1.7 MB  captured fixture
```

## 6. Serve-time rewriting (`patches.js`, 962 lines) — how the app is made offline

It does string surgery on vendor bundles as they are served. Every replacement is
a numbered patch:

```
entitlements   l={isFeatureEnabled:e=>!0, featureLimit:e=>999999}
isMaxPlan      return true
paywall w/v/T/E  return undefined / access error text
regwall        return {shown:false}
signup popup   no-op
alert flags    deny "alerts-maintenance", "alerts-disable-reconnection-tracker"
analytics      marketing/adwords/cm360 features -> false, tracking img -> null
scanner host   https://scanner.tradingview.com -> http://127.0.0.1:<port>/scanner.tradingview.com
news/earnings  NEWS_STREAMING_URL, EARNINGS_CALENDAR_URL -> local
GSI            accounts.google.com/gsi/client -> /local-gsi.js
watchlist cap  const a=999999
multi lists    ("multiple_watchlists")||!0
identity       injects a local identity, strips prefetch/preconnect to real hosts
scripts        injects the 5 overlay scripts above
```

That is the entire commercial layer neutralised: paywall, plans, registration
wall, analytics, real hostnames.

## 7. Data socket and data engine

```
wsproxy.js            624 lines  accepts the chart socket, routes by symbol,
                                  owns replay_* messages, stamps t/ns/lbs on nodes,
                                  swallows the feed's duplicate replies
tv-ws.js              159 lines  upstream socket client helper
tv-agg.js           2,225 lines  the data engine: bar store write-through, timeframe
                                  folding, replay state machine, resumeLive, prefetch
app-local/data/
  bars-store.js       249        SQLite archive keyed (symbol, tf, t)
  aggregate.js        130        fold base rows into 15m/30m/60m/...
  replay-store.js     146        replay cursor, step, timeframe change, source pick
  study-cache.js       83        indicator result cache
inv-feed.js           422        investing.com candles, 5000-bar pages, live poll
inv-provider.js       176        instrument resolution for investing
app-local/feeds/        4 files  tv / inv / open-interest adapters
store.js              118        JSON blob stores (layouts, settings, watchlists)
symbols-api.js        465        symbol search, splices investing rows in
```

## 8. HTTP application server (`serve.js`, 3,232 lines)

Route families it answers, all locally:

```
/api/cloud/*                     -> cloud API (see section 9)
/api/local/tick                  -> live tick injection
/api/local/engine                -> engine state
/api/local/bars                  -> bar reads from the store
/api/local/study-cache           -> indicator cache read/write
/savesettings/  /snapshot/       -> settings and chart snapshot upload
/x/  /www.tradingview.com/x/     -> short link resolution
/textnotes/*                     -> saved notes
/charts/uploads/generate-link/   -> pasted-image upload
/save-drawing-template/  /remove-drawing-template/
/themes/ /theme/ /save-theme/ /remove-theme/
/api/v1/study-templates[/…]      -> indicator templates
/api/v1/charts/save|count|delete
/api/v1/brokers/trading_panel
/my-charts/  /pro-plans/profile|offers|features|features   -> plan pages
/quote_token/
/pine-facade.tradingview.com/*   -> Pine script save/load/publish
/scanner.tradingview.com/*       -> screener data from captured fixtures
/news-mediator.tradingview.com/*
/pricealerts.tradingview.com/*
/crud-storage  /charts-storage  /screener-storage  /screener-facade
/economic-calendar  /s3-symbol-logo  /telemetry  /snowplow-pixel
/notifications.tradingview.com/news/channel
/__ss/  /terminal/  /  /chart/*
```

Plus symbol search (`proxySymbolSearch`, `invSearchFor`) that merges investing
rows into TradingView results, image upload, snapshot upload, MIME serving,
gzip, and upstream HTTP passthrough for routes not captured.

## 9. Cloud data, auth, persistence

```
app-local/api/index.js   385 lines  /api/cloud/v1 — signup, login, logout, me,
                                    health, stats, routes, resources CRUD + restore,
                                    scripts, script versions, source fetch
app-local/auth.js        125        session cookies, password hashing
app-local/db/index.js    482        sqlite wrapper, migrations, WAL
app-local/db/schema.sql            11 tables:
   users, sessions, resources, scripts, script_versions, drawings,
   blobs, bars, bar_meta, study_cache, schema_meta
   indexes: sessions_user, resources_owner_type, drawings_owner_layout,
            bars_by_time, bars_cover
data/
   cloud.db        85.9 MB   live archive: 60,156 bars, 19 symbols
   cloud.db-wal    43.6 MB
   chartStorage.json 42.3 MB  the chart library's own storage blob
   pineScripts.json  0.5 MB   saved Pine scripts
   layouts.json, layouts.json.bak-*     chart layouts
   watchlists.json                       watchlists
   chartThemes.json, drawingTemplates.json, settings.json
   chart-storage-store.json, layout-store.json, p0-check.db
   snapshots/                            saved chart images
```

## 10. Pine platform (the indicator engine)

```
pine-engine/src/          10,625 lines   SOURCE
  lexer.js        168
  parser.js       717
  compile.js    2,040
  runtime.js    2,661
  ta.js         1,233       TA function library
  strategy.js   1,097       strategy/backtest engine
  matrix.js     1,040       matrix and series types
  stdlib.js       775
  libraries.js    339
  bars.js         246
  engine.js       172
  numbuf.js        81
  colors.js        56
pine-engine/index.js, examples/example.js
pine-engine-package/   174 files   npm-distributable build
pine-build/            554 files   first build output
pinets-build/         1,030 files, 41.8 MB   current browser build
app-local/pinets/
  pine-engine.browser.js  12,272 lines   bundled engine for the browser
  pine-engine-facade.js      645         chart-side facade (studies, inputs)
  pinets.worker.js           857         worker: runs indicators off the main thread
  pinets.min.browser.js      433
app-local/pine/            165 .js registry scripts + 162 .pine sources (RSI, MACD, SuperTrend,
                                        Ichimoku, 10 candlestick patterns, Fibonacci,
                                        Gann, Elliott, ZigZag, ...)
pine-local.js  428 lines   local pine-facade: save/load/publish
pine-pub.js     96          published scripts
pine-v4.js     344          Pine v4 compatibility
```

## 11. Tests and tooling

```
test-data-engine.js   1,310   data engine, store, folding, replay (40 checks)
test-pine-engine-swap.js 214  engine swap behaviour (33 checks)
test-inv-feed.js        319   investing feed
test-replay-res.js      184   replay resolutions
test-alerts-engine.js   150
test-auth.js            148
test-inv-provider.js    117
test-study-templates.js 123
test-pine-save.js       104     test-drawing-templates.js 96
test-metainfo-inputs.js  95     test-regwall-all.js 41
test-leaks.js            32     test-patches.js 31   + smaller ones
tools/      31 files   fetch-live-chunks.mjs, resolve-chunks.js, build-pine-engine-bundle.cjs, probes
deploy/      5 files
.github/     1 file
```

## 12. What a rebuild must reproduce, part by part

| Vendor or ours | Part | Rebuild target | Language |
|---|---|---|---|
| vendor | app shell (routes, screens, watchdog) | own web app | TypeScript |
| vendor | chart library (panes, scales, crosshair, 74 drawing tools, studies, replay UI) | own chart renderer | TypeScript + WebGL (or Rust core + TS shell) |
| ours | data socket + wire protocol | own transport | Rust |
| ours | data engine (store, folding, replay) | own engine | Rust, native + WASM |
| ours | HTTP app server + emulated endpoints | own API | Rust (axum) |
| ours | cloud API, auth, schema | own backend | Rust + SQLite/Postgres |
| ours | Pine engine (10.6k lines) | own engine | Rust, native + WASM |
| ours | overlays and patches | gone — no vendor bundle to patch | — |
| ours | tests | ported | same as target |

## 13. What is ours and what is not

```
NOT ours, cannot be kept in a product published as your own:
  static.tradingview.com/static/bundles      92.0 MB   3,566 files
  terminal/charting_library                   12.9 MB     461 files
  scanner.tradingview.com captures             4.6 MB       5 files
  s3-symbol-logo / telemetry / news / pricealerts fixtures   (captured responses)
  data/chartStorage.json                      42.3 MB   (chart library state, not bar data)
  data/cloud.db bar tables                    ours in content, licence unclear for vendor bars

OURS:
  serve.js, wsproxy.js, tv-agg.js, patches.js, store.js, symbols-api.js,
  inv-feed.js, inv-provider.js, pine-*.js, tv-ws.js
  app-local/**        17 MB, 350 files
  pine-engine/**      10,625 lines
  www.tradingview.com/*.js  overlays
  test-*.js           3,060 lines
  data/cloud.db (bars we collected), layouts, watchlists, settings, themes, templates
```

Rebuild replaces everything in the first block. The second block is the part
worth porting rather than rewriting, module by module, into whatever language
the new stack chooses.


---

<!-- ===== DOCUMENT: 2026-11-30-application-structure-language-map.md ===== -->

# Application structure and language mapping

Date: 2026-11-30
Source: `_snapshots/tv-app-mirror-copy-2026-11-30` (measured, not estimated)

## 1. What the application is made of

Measured inventory. Line counts are our own source only; the TradingView vendor
bundles are counted separately because they are not ours and have no readable
source.

| # | Layer | Files | Lines | What it does |
|---|-------|-------|-------|--------------|
| 1 | WebSocket transport + TradingView wire protocol | `wsproxy.js` | 624 | Accepts the chart socket, relays to `data.tradingview.com`, owns `replay_*` messages |
| 2 | Data engine | `tv-agg.js`, `app-local/data/*`, `store.js` | 2,951 | Bar store write-through, timeframe folding, replay cursor/step/tf, swallow logic |
| 3 | Feeds | `inv-feed.js`, `inv-provider.js`, `app-local/feeds/*` | 981 | investing.com candles + live poll, open interest, TV feed adapter |
| 4 | HTTP application server | `serve.js`, `patches.js`, `symbols-api.js` | 4,659 | Static files, TradingView endpoint emulation, symbol search, uploads, snapshots, chart storage |
| 5 | Cloud data + auth | `app-local/api/index.js`, `app-local/auth.js`, `app-local/db/*` | 992 | signup/login/sessions, resources, scripts, drawings, blobs, bars, study cache |
| 6 | Browser app shell | `app-local/app-local-engine.js`, `www.tradingview.com/*.js` | 3,466 | Layout boot, theme, native bridge, publish hiding, overlays |
| 7 | Pine engine | `pine-engine/src/*` | 10,625 | Lexer, parser, compiler, runtime, TA library, strategy, matrix, stdlib |
| 8 | Pine engine browser builds | `app-local/pinets/*` | 14,207 | Bundled engine + worker glue for the browser |
| 9 | Chart UI | `terminal/charting_library/*`, `static.tradingview.com/*` | 92 MB | Panes, scales, crosshair, 300+ drawing tools, indicators, replay toolbar |
| 10 | Tests | `test-*.js` | 3,060 | Data engine, pine swap, inv feed, auth, alerts, leaks, patches |

Total our own source: about 27,000 lines. Vendor chart: 92 MB, closed and
minified.

## 2. The bones: interfaces between layers

These are the contracts a rewrite must reproduce. Everything else is
implementation detail.

```
browser chart  --WebSocket-->  [1 transport]  --WebSocket-->  upstream feed
     |                              |
     |                              +--replay_* -->  [2 data engine] <--> SQLite
     |
     +--HTTP GET/POST--> [4 app server] --> static, emulated TV endpoints,
                                           symbol search, uploads
     |
     +--HTTP /api/cloud/v1/*--> [5 cloud API] --> SQLite (users, sessions,
                                                   resources, scripts, drawings)
browser worker --postMessage--> [8 pine build] --> [7 pine engine]
```

Wire protocol the chart actually speaks (from the captured feed):
`resolve_symbol`, `create_series`, `modify_series`, `remove_series`,
`request_more_data`, `timescale_update`, `du`, `series_loading`,
`series_completed`, `study_*`, and the replay family `replay_create_session`,
`replay_get_depth`, `replay_add_series`, `replay_reset`, `replay_step`,
`replay_stop`, `replay_delete_session`.

Database tables: `users`, `sessions`, `resources`, `scripts`, `script_versions`,
`drawings`, `blobs`, `bars`, `bar_meta`, `study_cache`, `schema_meta`.

## 3. Language verdict per layer

Evidence rows are dated 2026 sources: HttpArena/TechEmpower composites,
Rust-vs-JS WebAssembly writeups, MoonBit 1.0 release notes, ReScript/Gleam/Elm
comparisons, canvas/WASM rendering benchmarks.

| # | Layer | Requirement | Best fit | Why |
|---|-------|-------------|----------|-----|
| 1 | Transport | Thousands of concurrent sockets, lowest tail latency | **Rust** (tokio-tungstenite), Go equal in practice, C# close | Rust leads on memory stability under saturation; Go degrades first under heavy load; all three beat Node by 4x on raw throughput |
| 2 | Data engine | Tight loops over 5,000-bar arrays, binary search cursor, folding | **Rust** (native + WASM, one source) | Measured today: 0.81 ms read, 4.13 ms fold in JS. Rust removes the GC pause and makes the same code run in the browser |
| 3 | Feeds | HTTP polling, JSON mapping, backfill | Rust or Go; Go simplest | No compute. Either is fine; keep it in the same language as layer 2 |
| 4 | App server | Static files, rewrites, endpoint emulation, uploads | Rust axum, Go net/http, C# ASP.NET | ASP.NET measured fastest at ~610k rps; Rust Actix ~320k, Go Fiber ~338k, all far above need |
| 5 | Cloud data + auth | SQLite now, Postgres later, sessions, cookies, hashing | Rust (rusqlite/sqlx + argon2), C# strong | Needs mature crypto and SQL crates. Rust and C# both excellent; Go acceptable |
| 6 | Browser shell | DOM, events, fetch, storage, theming | **TypeScript** or Leptos (Rust→WASM) or Rabbita (MoonBit) | Whatever the chart renderer is written in; DOM work is not CPU-bound |
| 7 | Pine engine | Parse + execute a language, per-bar compute, must run server and browser | **Rust** → native + WASM | Already 10.6k lines of JS. Rust gives one engine for both targets; MoonBit is promising but has no Pine/TA ecosystem |
| 8 | Chart UI | 60 fps canvas, 5,000+ candles, crosshair, 300 drawing tools | **TypeScript + WebGL** (or Rust+WASM core with a TS shell) | Draw calls are cheap from either language; WASM wins on per-frame math. WASM also skips JS parse cost (100 KB wasm loads faster than 100 KB JS) |
| 9 | Tests | Same as the layer under test | same language | No choice |

## 4. Candidate stacks, ranked

**S1. Rust core + TypeScript shell (recommended)**
`crates/core` (bars, folding, replay, pine runtime), `server` (axum + rusqlite +
tokio-tungstenite), `web` (TypeScript + WebGL chart, imports `core` as WASM).
One engine, two targets. Only the UI is not Rust, and the UI is where the
ecosystem matters most.

**S2. Rust everywhere (axum + Leptos)**
Strictly one language. Costs: Leptos ergonomics for canvas-heavy interaction,
`web-sys` bindings for every browser API, slower iteration. Real projects ship
this (Airbus uses Dioxus in production), so it is not a fantasy, just slower to
build.

**S3. MoonBit everywhere (Rabbita + moon-egui)**
Newest, fastest claims, 1.0 compiler stable, wasm-first with JS and native
backends. Real risk: no SQLite/WebSocket/WebGL maturity, small ecosystem,
fewer answers when blocked. A bet, not a schedule.

**S4. C# everywhere (ASP.NET + Blazor WASM)**
Fastest measured server tier and the largest library set. Costs: 1-2 MB WASM
payload, GC in the browser, awkward canvas interop for a chart.

**S5. TypeScript everywhere**
Fastest to build, best libraries, weakest on the compute core and the one thing
the user explicitly dislikes: it keeps the captured vendor bundle in place.

## 5. Honest effort

| Deliverable | Rough size |
|---|---|
| Data engine + replay in Rust, native + WASM | 2,500-3,500 lines |
| Transport + server + feeds | 2,000-3,000 lines |
| Cloud API, auth, schema | 1,500-2,000 lines |
| Pine-compatible engine in Rust | 10,000+ lines (largest single item) |
| Chart renderer (panes, scales, crosshair, drawings) | 15,000+ lines and the long pole |
| Indicators + drawing tools parity | library work, months |

Parity with today's feature set is a multi-month program in any language.
Order that reduces risk: data engine → transport → server → Pine engine →
chart renderer.

## 6. Licensing fact

`terminal/charting_library` and `static.tradingview.com` bundles are TradingView
licensed code, licensed per company for public web apps. Shipping them inside a
product published as one's own is a license breach. Code we write in Rust or
TypeScript carries no such constraint. This is an independent reason to own the
chart core rather than keep the bundle.


---

<!-- ===== DOCUMENT: REPO-ACCESS.md ===== -->

# Repository access for external builders

This document explains how an external model or agent reads the source oracle and the
specification package that live in the private GitHub repository
`AHMEDSAAD10/tv-app-mirror-2026-11-30`.

## The two repositories

| Repository | Contents | Use it for |
|---|---|---|
| `AHMEDSAAD10/tv-app-mirror-2026-11-30` | The 2026-11-30 snapshot as a single commit | The oracle a builder clones |
| `AHMEDSAAD10/tv-cloud` | Same tree, with the earlier commit as parent | History and diffs against the first import |

Both are private. Both hold the same file set. The snapshot repository is the one to give
a builder, because its single commit is the exact tree under test.

## Decision: keep both repositories private

They must stay private.

Two reasons:

1. They contain roughly 92 MB of minified TradingView bundles and about 13 MB of their
   terminal code, none of which is ours to redistribute. A public repository is a
   takedown and account risk.
2. They contain chart and layout data under `data/`. The SQLite databases, the WAL files
   and the backups are excluded by `.gitignore` and must never be added.

A private repository does not block any capable model or agent. It only requires that
the consumer authenticate. Almost every tool that can clone a public repository can
also clone a private one when given a token.

## Ways to grant read access

Choose one mechanism per consumer.

| Mechanism | When to use it | Scope |
|---|---|---|
| Fine-grained personal access token | A model, agent or service that clones over HTTPS | One repository, read-only, dated expiry |
| Collaborator invite | A person with a GitHub account | Read access to the repository |
| Deploy key (SSH) | A build machine that should never hold an account token | One repository, read-only |

### Fine-grained token, step by step

1. Open `https://github.com/settings/personal-access-tokens/new`.
2. Repository access: **Only select repositories**, then
   `AHMEDSAAD10/tv-app-mirror-2026-11-30`. Add `AHMEDSAAD10/tv-cloud` only if that
   consumer also needs the history.
3. Permissions: **Contents = Read-only** and **Metadata = Read-only**. Grant nothing else.
4. Expiration: **30 days**. Do not choose "No expiration".
5. Generate the token and copy it once. Store it in the consumer's secret store. Never
   paste it into a prompt, a chat message or a committed file.

The clone forms the consumer can use:

```bash
# HTTPS with the token inline (preferred for one-shot CI or agent clones)
git clone https://<TOKEN>@github.com/AHMEDSAAD10/tv-app-mirror-2026-11-30.git

# Shallow clone when only the current tree is needed
git clone --depth 1 https://<TOKEN>@github.com/AHMEDSAAD10/tv-app-mirror-2026-11-30.git

# GitHub CLI, when the token is already exported as GH_TOKEN
gh repo clone AHMEDSAAD10/tv-app-mirror-2026-11-30 -- --depth 1
```

A consumer that accepts a repository URL plus a username and token uses the same form:

```
URL:      https://github.com/AHMEDSAAD10/tv-app-mirror-2026-11-30.git
Username: AHMEDSAAD10
Password: <TOKEN>
```

### Deploy key, for a build machine

1. On the target machine run `ssh-keygen -t ed25519 -C tv-mirror-read`.
2. In the repository open **Settings → Deploy keys → Add deploy key**.
3. Paste the public key. Leave **Allow write access** unchecked.
4. Clone with `git clone git@github.com:AHMEDSAAD10/tv-app-mirror-2026-11-30.git`.

## What the repositories contain and what they exclude

Included: the mirror server and its rewrite layer, the in-page engine, the Pine engine
and its corpus, the data stores, the tests, the tools, the specification package and
the fixtures.

Excluded by `.gitignore` and by `.git/info/exclude`:

- `data/*.db`, `data/*.db-wal`, `data/*.db-shm`: the SQLite database with the user row
  and its password hash.
- `backups/`, `data/backup-import-*/`: imported database copies.
- `*.log`, `_probe.mp4`, `*.mp4`, `node_modules/`, `tmp-*`, `*.tarball.tgz`.
- `*.bak`, `*.bak-*`, `data/*.bak-test`: scratch copies.

## What a consumer should read first

1. `docs/superpowers/BUILDER-HANDOFF.md` — the entry document and the read order.
2. `docs/superpowers/specs/2026-12-03-builder-answers.md` — normative rulings.
3. `docs/superpowers/specs/2026-11-30-build-brief.md` — the authoritative build spec.
4. `docs/superpowers/package/BUILD-PACKAGE.md` — the whole package as one file.
5. `REPO-ACCESS.md` — this file, for clone and token mechanics.

## Rotation and revocation

Revoke a token in `https://github.com/settings/personal-access-tokens`. Revoke a deploy
key under **Settings → Deploy keys** in the repository. Because tokens are scoped to one
repository and carry an expiry date, revoking one consumer does not disturb the others.
