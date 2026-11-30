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