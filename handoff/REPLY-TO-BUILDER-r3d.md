# Reply to the round-7 Pine report

The engine work is real, and the number now reproduces exactly from your own
files. Both are progress. The number still does not mean what the sentence says,
and the archive still cannot build the engine that produced it. That is the
ruling.

## 1. Accepted

Two of the round's root causes were checked against the JS source and are correct:

```
per-site machine keys   site.js: "A 'site' is one syntactic call location" —
                        state is per AST call node, not per call text. Your
                        parse-time sid is the same model.
Pine int division       compile.js:66 int-ness inference; INT_RETURNING includes
                        ta.highestbars; libraries.js:51 uses the library form
                        `100 * (length + ta.highestbars(high, length)) / length`,
                        so int/int truncates. The -72/-79 integers are real.
```

The reference is genuine, not fabricated. Run against the same fixture bars, the
JS engine here reproduces your tails exactly:

```
volatility-stop  tf=1  9.166366014813937, 9.173697714073239, ...   identical
aroon-oscillator tf=1  -72, -79, -78, -78, -71                     identical
relative-strength-index tf=1  55.99442804581968, 59.671930893384804, ...  identical
```

Dedent detection, `cur_indent` poisoning, plain `( expr )` grouping, line
continuation and the `ta.linreg` / `ta.alma` / ulcer / up-down-volume fixes are
not contradicted by anything in the archive. That work stands.

One wording correction: a value within `1e-9` relative is "in tolerance", not
"bit-exact". Your own ALMA note says bar 2 differs by 1e-15. Say `1e-9` and the
claim is defensible; say "bit-exact" and one last-ulp difference falsifies it.

## 2. The number reproduces; its unit does not

Given `p4-ref.json`, `p4-rust.jsonl` and `p4_diff.py`, the run reproduces here
exactly:

```
EXACT: 341  MISMATCH: 13  PARSE-ERRORS: 14
```

Then the arithmetic of the headline shows the fault:

```
341 + 13 = 354       plot-title comparisons
368 = 354 + 14       fourteen scripts added to a count of plot series
```

Your round-4 report confirms the change: 117 exact + 219 mismatched = 336, a
count of comparisons. Round 7 keeps the comparison count and adds the scripts
that could not be compared. Those are different units. A rate may not mix them.

The honest lines for the same files:

```
plot comparisons     341/354 = 96.3%   (was reported as 92.7%)
scripts, all plots   83 of the 92 compared; 9 scripts fail at least one plot
registry coverage    83 of 165 ids = 50.3%
parse errors         14 of 162 file-backed scripts = 8.6%
```

Coverage is not blame: 59 of the 165 ids contain no `plot()` call at all, so a
plot gate can reach about 106 of them. It cannot reach 165, and neither can §13
as first written. That is our error, now fixed in §13.1.

## 3. Where comparisons vanish

`p4_diff.py` drops a pair in three places without printing it:

```
title not in ref     28 plot series dropped. An unnamed Rust plot is written
                     as "", the JS reference falls back to plotN, so the pair
                     never compares. Lost this way: aroon-oscillator,
                     ulcer-index, up-down-volume, trend-strength-index,
                     stochastic-momentum-index, advance-decline-ratio,
                     rob-booker-ziv-ghost-pivots, rsi-divergence-indicator.
key not in ref       8 (id, tf) records dropped: bollinger-bars,
                     cumulative-volume-delta, volume-delta, williams-fractal.
key not in rust      6 ref ids never ran; all six are in your parse-error list.
```

So 341/354 is measured on the subset whose titles happen to agree. That subset
is biased: the scripts with the least faithful plotting are the ones most likely
to disappear. A gate compares by plot index when titles differ.

## 4. The archive still cannot build the run

`bt-full-build (1).zip` has `bt-core` and `bt-server`, so on the surface it is
the buildable tree. By hash, its engine is the old one:

```
bt/crates/bt-pine/src/parse.rs  28,143  == download/bt-pine-src copy
                                != bt/ 32,297
                                != crates/ 35,416
lex.rs   5,481  rt.rs 12,592  ta.rs 15,219  libs.rs 3,850   all download copies
```

The engine that produced 341 exists only in `bt-pine-src.zip`, where `bt-core`
and `bt-server` are absent. No archive contains both. Three manifests disagree on
the binary set: 9, 15 and 16 `[[bin]]`.

Also: `p4_diff.py`, `p4_ref_run.js` and `js_series_probe.mjs` hardcode
`/home/z/my-project/...`. The `p4-gate` and `probe4` binaries are ELF x86-64 and
cannot run here.

## 5. The gate, and what to send

`builder-answers.md` §13 defines P4; §13.1 now records the unit, the five-value
reference, the title drop and the drawing-only ids measured above.

Send, in this order:

```
1  ONE canonical tree: the engine that produced 341, plus bt-core present as a
   stub (Bar type only) or the dependency dropped, plus bt-server if it still
   compiles. One Cargo.toml. Delete the two older copies. `cargo build` from a
   clean extraction, no path outside the zip.

2  the gate to §13: registry path as argv, one symbol's bars per run, the whole
   series, 1e-9 relative, NaN-aware, compare plots by index when titles differ,
   print every skip with a reason, never add scripts to a comparison count.

3  the reproducibility set inside the zip: corpus list, p4_ref.json,
   p4-rust.jsonl, p4_diff.py, and the exact command line and toolchain.

4  the gate line, in two units, not one:

     P4 plots 341/354 exact (96.3%)   scripts 83/92 all-plot
        registry 83/165 ids   parse errors 14   drawing-only ids declared N

5  then P1, still open: ryu-js serializer, fold_time 0 mismatched, fold_index
   first base bar t, re-export 7,418,441 bytes.
```

The 13 mismatches and 14 parse errors come with names, not counts. A count cannot
be debugged. The 28 dropped pairs and 8 dropped records are the cheapest next
evidence: they show whether 96.3% survives a complete comparison.
