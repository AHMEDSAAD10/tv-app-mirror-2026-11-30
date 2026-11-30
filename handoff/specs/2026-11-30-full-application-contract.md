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