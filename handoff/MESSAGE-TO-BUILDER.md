# Message to give the builder

Paste the block below to the builder model. It is written to be read cold, with no
memory of earlier messages.

---

You have read access to the source oracle and the full specification package.

```
repository   https://github.com/AHMEDSAAD10/tv-app-mirror-2026-11-30   (private)
branch       main
head         c55f2641
contents     5,827 files — the whole application tree plus handoff/
clone        git clone --depth 1 https://<TOKEN>@github.com/AHMEDSAAD10/tv-app-mirror-2026-11-30.git
```

If your token fails, ask for a fine-grained PAT scoped to that one repository with
Contents read-only and Metadata read-only, 30-day expiry.

## Read in this order

```
1  handoff/BUILDER-HANDOFF.md                    entry document, read order, gates
2  handoff/specs/2026-12-03-builder-answers.md   NORMATIVE rulings — read before coding
3  handoff/specs/2026-11-30-build-brief.md       the build spec, ~580 lines
4  handoff/specs/2026-12-02-source-to-rust-ledger.md   every source file -> Rust module
5  handoff/specs/2026-11-30-component-handoff.md       per-component today -> Rust
6  handoff/specs/2026-11-30-ui-technology-map.md
7  handoff/specs/2026-11-30-rewrite-blueprint.md
8  handoff/specs/2026-11-30-full-application-contract.md
9  handoff/specs/2026-11-30-full-application-anatomy.md
10 handoff/specs/2026-11-30-application-structure-language-map.md
```

`handoff/BUILD-PACKAGE.md` is all ten documents merged into one file, for grepping.
The vendor dumps ship inside `handoff/artifacts/BUILD-PACKAGE.zip` under `vendor/`.
The P1 oracle ships twice: `handoff/artifacts/PARITY-FIXTURES.zip` (revision B) and,
uncompressed, in `handoff/fixtures/` — `db/bars.ndjson` holds all 60,156 rows as
text, so no unzip is needed to start P1.

## What changed since the last package you or your predecessor saw

Revision 3 fixes five things. Do not build against the older numbers.

```
1  fold contract: it is TWO functions, not one.
   fold_time  bucket floor(t/60n), emitted t = bucket floor  -> store read paths
   fold_index group floor(i/n), emitted t = first base bar's t -> live wire
   Both are required. Measured: 20/20 intraday fixture pairs diverge.
   Gate P1 on fold_time (157 intraday pairs, 0 mismatched, already verified),
   gate P2 on fold_index (byte-identical replay and stream transcripts).

2  routes: 83 pathname surfaces in serve.js (70 distinct literal paths + 13 regex),
   plus 14 cloud API route+method conditions and 5 symbols-list segments
   = 102 endpoint shapes. The old "63" and "72" are both withdrawn.
   Gate P2 on 102 shapes answering.

3  fixtures: the missing store and feed modules are shipped, in their real paths:
   app-local/data/{aggregate,bars-store,replay-store,study-cache}.js,
   app-local/feeds/{index,inv,oi,tv}.js, app-local/alerts-engine.js.

4  labels: locale.json englishLabels = 19,549 is the authority. ui-strings.txt is
   19,561 lines because 8 multi-line labels split. Neither is a superset.

5  repository access: handoff/REPO-ACCESS.md documents clone and token mechanics.
```

## Rules that are not negotiable

```
oracle       read-only. Do not edit, reformat or regenerate anything under the tree.
             The only writable place is your own crates/ and apps/ directories.
parity       counts, colours, shapes, timings: exact, zero difference.
             numeric plot values: |a-b| <= 1e-9 * max(1,|a|,|b|).
             Anything else is a defect, not a tolerance question.
vendor       no TradingView bytes ship in the product. The captured bundles are
             evidence of behaviour, not code to link. Monaco comes from the MIT npm
             package, never from the captured chunks.
language     Pine stays the indicator language. 165 registry scripts + 162 .pine
             sources are the acceptance corpus.
evidence     every gate result is a command plus its output. "Should work" is rejected.
```

## What to build first, in this order

```
P0  parity rig        needs reference screenshots that DO NOT EXIST YET.
                      Do not block on them. Build the rig against the pinned scene
                      (/chart/j3mUKCaZ/, INV1122657:XLM/USD, 5m, dark, 1280x720,
                      1440x900, 390x844, en-US, UTC, DPR 1 and 2) and record which
                      measurements are waiting.
P1  bt-core + bt-store   bars, fold_time + fold_index, replay cursor.
                      Gate: load 60,156 bars, re-export byte-identical;
                      fold_time 0 mismatch; fold_index identical on the wire.
                      This phase needs no screenshots and no captured bundles.
P2  bt-proto + server    socket, 102 endpoint shapes, auth, static.
```

Start with P1 if P0 is blocked, and say so in your first report. P1 is the phase
that produces numbers the package can already predict, so it proves the rig and the
build at the same time.

## What to send back

One report per phase, in this shape:

```
screen      <name>
<gate>      <measured value>   <declared value>   mismatched 0
timing      animations 4  tooltip 1  debounce 2  mismatched 0
notes       fingerprint 2026-11-30T16:50:17.194Z, machine, rustc version
```

Quote the fixture fingerprint in every report so numbers stay comparable. If a gate
cannot run, report the blocking input, not a lower number.

## Two things you should challenge rather than absorb

```
1  the 615 MB capture tree is not in this repo's history as evidence dumps —
   the .json stores under data/ ARE in the repo, 43 MB of chart data included.
   Treat those as fixtures, never as something to write back.
2  any number in handoff/ that you cannot reproduce is a defect in the package.
   Report it with your command and output; the package gets corrected, not defended.
```