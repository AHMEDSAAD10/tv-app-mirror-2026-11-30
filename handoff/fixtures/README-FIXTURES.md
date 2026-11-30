# PARITY FIXTURES — the oracle in 1.7 MB

Generated from `_snapshots/tv-app-mirror-copy-2026-11-30` on 2026-11-30T16:50Z.
The full capture tree is 615.8 MB and cannot be uploaded here, so this is the
subset that lets you prove data and behaviour parity without it. Every number a
gate needs for P1, P2, P3 and P4 is in this folder. P0 and P5 pixel gates need the
screenshots listed at the end, not this archive.

## What is inside

```
meta/fingerprint.json   generated time, 60,156 bars, 35 series, table counts
meta/tables.json        11 tables with exact row counts and column names
meta/series.json        35 (symbol, tf) series: count, first t, last t
meta/registry.json      165 registry scripts: file name and byte size
db/bars.ndjson.gz       60,156 bars, NDJSON, table order symbol, tf, t
db/bar_meta.json        23 rows
db/schema.sql           the exact schema, WAL and FK settings included
pine/*.pine             162 Pine sources — the language corpus
stores/                 the JSON stores exactly as the app reads them:
                        layouts.json, pineScripts.json, settings.json,
                        chartThemes.json, drawingTemplates.json,
                        layout-store.json, settings-store.json,
                        watchlists.json, chart-storage-store.json
traces/replay-capture.log   1.0 MB of recorded replay socket frames (P3 oracle)
code/                   the 28 runtime units, verbatim and in their real relative
                        paths, so every require resolves inside the archive:
                          serve.js, wsproxy.js, tv-agg.js, patches.js, store.js,
                          symbols-api.js, pine-local.js, pine-pub.js, pine-v4.js,
                          inv-feed.js, inv-provider.js, tv-ws.js
                          app-local/app-local-engine.js, app-local/alerts-engine.js,
                          app-local/auth.js, app-local/study-map.json
                          app-local/data/{aggregate,bars-store,replay-store,
                                          study-cache}.js
                          app-local/feeds/{index,inv,oi,tv}.js
                          app-local/db/{index.js,schema.sql,schema.postgres.sql}
                          app-local/api/index.js
                          app-local/pinets/pinets.worker.js
tests/                  the 19 existing test files, 3,060 lines
```

Revision B adds `app-local/data/*` (all four), `app-local/feeds/*` (all four),
`app-local/alerts-engine.js`, and restores the true directory layout. Revision A
shipped 20 runtime units flat, which left `tv-agg.js` unable to load without
shims and left the store fold reference out of the archive. Verified: 26 JS
files, 36 relative requires, 0 unresolved.

## The exact numbers this file proves

```
bars            60,156
series          35 (symbol, tf) pairs, 19 symbols
tables          11, row counts in meta/tables.json
pine sources    162
registry        165 scripts
replay trace    1.0 MB recorded frames
```

Use them as literal assertions. If your reader produces 60,155 or 60,157, the
loader is wrong before any fold question starts.

## How to read the bars

`db/bars.ndjson.gz` is one JSON object per line, columns exactly as the table:
`symbol, tf, t, o, h, l, c, v` (plus whatever `meta/tables.json` lists for `bars`).
`t` is the bar open time in Unix seconds. Rows are ordered by `symbol, tf, t`, so
a streaming reader never needs to sort.

Decompress with any gzip; in Node: `zlib.gunzipSync(fs.readFileSync(p))`.

## What you can prove with this archive alone

```
P1  load 60,156 bars into bt-store, re-export, compare byte-identical
    fold any (symbol, tf) per build-brief 8.4 and compare against both references:
    code/app-local/data/aggregate.js (fold_time, store) and code/tv-agg.js
    (fold_index, wire). They are two different folds and both must match
P2  route shapes: code/serve.js is the whole route table — 74 literal matcher sites
    (70 distinct literal paths) + 13 regex matchers = 83 pathname surfaces — plus
    code/app-local/api/index.js (14 cloud route+method conditions) and
    code/symbols-api.js (5 segments) = 102 endpoint shapes
P3  replay: traces/replay-capture.log is the recorded frame sequence; reply order
    is contractual per build-brief section 8.3
P4  pine: pine/*.pine plus the registry manifest; the engine bundle itself is in
    PARITY-PINE.zip
```

## What is NOT here, and what it costs

```
screenshots + measured DOM       needed for P0 geometry and P5 pixel gates.
                                 Must be captured from a running instance.
cloud.db (85.85 MB)              not here; bars are exported instead. If you need
                                 the real file for latency tests, ask for it.
static.tradingview.com, terminal captured bundles (105 MB) — never shipped, never
                                 needed; they are what is being replaced.
```

## Rules

```
read-only evidence     do not edit, reformat or "fix" anything in this archive
provenance             meta/fingerprint.json is the generation record; quote its
                       timestamp in any result so numbers are comparable
```