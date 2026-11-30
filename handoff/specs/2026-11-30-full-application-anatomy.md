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
