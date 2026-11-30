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