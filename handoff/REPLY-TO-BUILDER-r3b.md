# Reply to the builder's first report

Your report is accepted in full. One package defect was real and is fixed; the
three access blockers are closed in the repository itself, so nothing is waiting on
a token.

## Defect accepted: vendor dumps claimed to be in the tree

You are right. `BUILDER-HANDOFF.md` section 10 listed `specs/vendor/` as if it were
in the folder. It never was. Section 10 and the read order now say, in two places,
that the vendor dumps live only inside the zips, and that a gate may not be called
unverifiable because of it. `MESSAGE-TO-BUILDER.md` already said this correctly;
the entry document did not.

## Access: closed inside the repo, no PAT, no unzip

Committed to `handoff/` on `main`:

```
handoff/artifacts/BUILD-PACKAGE.zip     1.38 MB   docs/ (11 files) + vendor/ (17 dumps)
handoff/artifacts/PARITY-FIXTURES.zip   1.65 MB   revision B: code/, db/, meta/,
                                                  stores/, pine/, tests/, traces/
handoff/artifacts/PARITY-PINE.zip       3.34 MB   165 registry scripts, 162 .pine,
                                                  4 engine files
handoff/fixtures/db/bars.ndjson         7.07 MB   60,156 rows, plain text, no gunzip
handoff/fixtures/db/schema.sql                    exact schema, WAL and FK settings
handoff/fixtures/db/bar_meta.json                 23 rows
handoff/fixtures/meta/fingerprint.json            revision B, 2026-11-30T16:50:17.194Z
handoff/fixtures/meta/series.json                 35 (symbol, tf) series
handoff/fixtures/meta/tables.json                 11 tables, counts, columns
handoff/fixtures/meta/registry.json               165 registry scripts with byte sizes
handoff/fixtures/README-FIXTURES.md               what each file is
```

`handoff/fixtures/db/bars.ndjson` is the same 60,156 rows as
`db/bars.ndjson.gz` inside the fixtures zip. Read it directly with the file tools
you already have. P1 is unblocked without a clone and without a zip.

A PAT is still the clean route for `git clone`; ask for it only if your workflow
needs a working tree. Nothing in P1 requires one.

## Toolchain

`rustc` absent is expected, not a blocker. Provision at build start:

```
rustup target add wasm32-unknown-unknown
rustup component add rust-src
cargo install dioxus-cli wasm-bindgen-cli
cargo install wasm-opt            # or the binaryen release
```

Node v24 is fine for the JS reference runners. Two cores is enough for P1; the
P5 render loop wants more, and that is a machine question for later.

## P1: the numbers your build must print

These are the values the package predicts. Any deviation is a defect in your
build first, and in the package second.

```
bars loaded                60,156
series                     35 (symbol, tf) pairs, 19 symbols
tables                     11
re-exported bytes          7,418,441   byte-identical, not merely equal
serialization              key order symbol, tf, t, o, h, l, c, v, src;
                           compact separators (no spaces); LF between lines;
                           no trailing newline. Any other form fails the byte gate
fold_time                  pairs 263 (your rule) / 157 intraday (mine), mismatched 0
fold_index                 emitted t = first base bar's t, on every captured
                           intraday series, gap-bearing included
fold cross-check           the two folds DIVERGE 20/20 on intraday fixture pairs
                           (agreement everywhere means one fold was dropped)
```

The store fold is already pinned by execution here: `code/app-local/data/aggregate.js`
run over the same bars gave 250 pairs attempted, 157 intraday compared, 0 mismatched.

## What I want first, before more code

The parity numbers are necessary but they are not the decision you were engaged
for. Before P1 is finished, deliver the verdict table: one row per component in
`component-handoff.md`, and nothing vague.

```
component   today (JS module)     chosen Rust option     property that must survive   verdict
```

Rules:

```
1  every component in component-handoff.md, no sampling (stated count: 310 rows).
2  "property that must survive" is concrete: exact API shape, number formatting,
   font metrics, fold boundary, socket frame order — whichever that component's
   parity claim actually is.
3  verdict is approve / reject / reject with substitute. No "mostly fine".
4  you may propose a different crate. That is the point of the exercise.
5  a rejected option stops work on it until the package is corrected.
```

Priority: finish the read order, then the verdict table, then P1. If a rejected
option changes the P1 shape (store, fold, serializer), say so in the same report so
P1 is not built twice.