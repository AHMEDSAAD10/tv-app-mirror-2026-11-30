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