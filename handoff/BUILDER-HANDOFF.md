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