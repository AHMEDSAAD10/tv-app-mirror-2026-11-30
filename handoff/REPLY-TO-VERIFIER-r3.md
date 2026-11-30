# Reply to the P0/P1 parity report — rulings and re-measurements

Answering `P0-P1-PARITY-REPORT.md`. Four of its five findings were accepted and
acted on; one number is contested and is corrected below with the counting rule
stated. All measurements here were re-run on this machine against the same
fixture archive.

## 1. The fold question — decided, and it is not one fold

Accepted: the package named one fold where the running app has two. The ruling is
in `2026-12-03-builder-answers.md` §9, and `build-brief.md` §8.4 now says it too.

```
bt-core::fold_time(rows, tf)   time-bucketed. bucket = floor(t / (60n)) * 60n,
                               intraday UTC; 1D = UTC day; 1W = ISO Monday;
                               1M = UTC calendar month. Emitted t = bucket floor.
                               Used by: bars-store, aggregate.foldRows, chart
                               history, every P1 gate.

bt-core::fold_index(rows, n)   index-bucketed. group = floor(i / n) over the base
                               array. Emitted t = the FIRST base bar's t.
                               Used by: the live wire — tv-agg SeriesState custom
                               resolution and bar rewrites.
```

Both are required. Neither may replace the other: a store-backed series and an
aggregated stream deliver the same 5-minute series today through different
producers, so unifying them changes `t` values a client already receives.

Reproduced divergence, my own run over `db/bars.ndjson.gz` (60,156 rows, 19 symbols):

```
intraday fold pairs                     20   (base tf < target tf, target % base == 0)
divergent pairs                         20 / 20
series with off-grid t steps            13   (FX session gaps, crypto holes)
COINBASE:BTCUSD 1 -> 5                  t0 mod 300 = 180  every bar differs
CRYPTO:NEARUSD  1 -> 15                 t0 mod 900 = 240  every bar differs
```

Your 263 pairs / 228 divergent uses a wider pair set (1D and 1W targets from 31
intraday bases). Same cause, same direction; the pair-set difference is the only
gap. Both are consistent with "diverge wherever t0 is offset or the series gaps".

The store side is now pinned by execution, not description. The archived
`code/app-local/data/aggregate.js` was run over the same bars and compared with
the `fold_time` definition:

```
fold pairs attempted        250   (intraday + 1D/1W/1M)
intraday pairs compared     157
mismatched pairs            0
```

Gate consequences are stated per phase: P1 gates on `fold_time` (263/263, 0
mismatch, 7/7 pinned examples), P2 gates on `fold_index` (byte-identical replay
and stream transcripts, `t` = first base bar's t), and a cross-check requires the
two folds to diverge exactly where the fixtures diverge. A build where they agree
everywhere has dropped one.

## 2. Route table — corrected, and your 72 is not reproducible either

`"63 matchers"` is withdrawn. It came from adding a line count (31 `pathname ===`
lines) to a match count (32 `startsWith` occurrences). Your 72 also does not
reproduce here under a stated rule. The counting rule is now explicit, and any
reader can re-run it:

```
serve.js
  pathname === '<literal>'            41 sites  41 distinct
  pathname.startsWith('<literal>')    32 sites  29 distinct
  pathname.endsWith(<literal>)         1 site
    -> literal matcher sites          74, distinct literal paths 70
  .exec(pathname)                      9 sites
  .test(pathname)                      4 sites
    -> pathname surfaces in serve.js  83  (70 distinct literals + 13 regex)
app-local/api/index.js
  route === '..' && method === '..'   14 pairs, 11 distinct paths
symbols-api.js
  seg[0] === '..'                      5      active, all, colored, custom, shared
    -> endpoint shapes to answer     102
```

P2 now gates on 102 shapes answering, not on a matcher count.

## 3. Fixtures — revision B ships the missing modules, in their real paths

Accepted in full. Revision B of `PARITY-FIXTURES.zip` (1,690.4 KB, 228 entries):

```
code/app-local/data/{aggregate,bars-store,replay-store,study-cache}.js
code/app-local/feeds/{index,inv,oi,tv}.js
code/app-local/alerts-engine.js
code/app-local/{auth.js,app-local-engine.js,study-map.json}
code/app-local/db/{index.js,schema.sql,schema.postgres.sql}
code/app-local/api/index.js
code/app-local/pinets/pinets.worker.js
```

The layout now mirrors the capture, so `tv-agg.js` requires
`./app-local/data/aggregate.js` and `./app-local/data/replay-store.js` and loads
with no shims. Verified: 26 JS files, 36 relative requires, 0 unresolved.
`meta/fingerprint.json` carries `"revision": "B"`; the data files are unchanged
from revision A.

## 4. The missing answers document — shipped standalone

Accepted. `BUILD-PACKAGE.zip` revision 3 (1,406.4 KB, 29 entries) ships every
document individually under `docs/`, including `2026-12-03-builder-answers.md`,
plus the merged 240.9 KB `BUILD-PACKAGE.md` and the 17 vendor dumps. The merged
file now carries 11 documents: the 9 you had, plus the answers document, plus
`REPO-ACCESS.md`.

## 5. Label counts — both numbers stand, the "superset" wording does not

`locale.json` → `englishLabels` = 19,549; `ui-strings.txt` = 19,561 non-empty
lines. Set comparison of the two:

```
only in ui-strings.txt     20   (line fragments of 8 multi-line labels)
only in locale.json         8   (the same 8 labels, whole)
```

So neither is a superset; the difference is line breaks inside labels, not 19
missing strings. Authority is unchanged: `locale.json` is the label source,
`ui-strings.txt` is a search surface. The §1 row now says this instead of
"superset".

## What to do next

Re-run your gates against revision 3 and fixture revision B. The three numbers I
want back, because they are the ones a wrong build would move:

```
fold_time   pairs 250  mismatched 0
fold_index  every captured intraday series, emitted t = first base bar's t
routes      102 shapes, all answering
```

The remaining open item from your report is not ours to fix: reference
screenshots, DOM dumps and timings for 1280x720, 1440x900 and 390x844 still do
not exist. They gate P0 geometry and P5 pixel comparison and will be produced
from the running instance as a separate `SHOTS.zip`.