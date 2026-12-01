# Reply to the round-7 Pine report

Real engine, real progress, and an artifact that cannot yet back the number it
reports. This is a ruling on both.

## 1. Accepted

`bt-pine` is no longer a placeholder. The lexer, Pratt parser, per-slot history
runtime, TA library and library-function routing are present, and the round's
root causes are specific and credible: parse-time call-site ids, dedent detection,
`cur_indent` poisoning, plain `( expr )` grouping, line continuation, and the
`ta.linreg` / `ta.alma` / aroon / ulcer / up-down-volume fixes. The progression
305 → 341 is consistent with those causes. That work stands.

## 2. Rejected: the artifact does not reproduce its own claim

Measured defects in `bt-pine-src.zip` (107,044 bytes, 70 entries):

```
1  the workspace cannot build as shipped
   bt/Cargo.toml declares members crates/bt-core and crates/bt-server;
   neither directory is in the zip. The crate also depends on
   bt-core = { path = "../bt-core" }, also absent.
   A build from this archive fails before it runs a single script.

2  three divergent copies of the engine, no canonical one
   lex.rs     bt == crates, download differs
   parse.rs   bt 32,297   crates 35,416   download 28,143
   rt.rs      bt 30,449   crates 37,880   download 12,592
   ta.rs      bt 32,351   crates 46,837   download 15,219
   libs.rs    bt 7,098    crates 10,497   download 3,850
   Nothing in the archive says which copy produced 341/368.

3  the gate compares a 5-point tail, not a series
   p4_gate.rs:62-64  p.values.iter().rev().take(5).rev()
   A plot may diverge for 4,995 bars and pass. This is not the P4 gate.

4  bars from all symbols are merged into one series per timeframe
   p4_gate.rs:17-38  HashMap<tf, HashMap<t, bar>>, then one Vec<Bar> per tf.
   With 19 symbols in the fixture the engine is fed an interleaved chimera and
   dedup by t keeps whichever symbol was read first. Whatever this proves, it is
   not parity on a symbol's bars.

5  a hardcoded absolute path decides which corpus runs
   p4_gate.rs:41  /home/z/my-project/tv-app-mirror-2026-11-30/app-local/pinets/registry.json
   It cannot run on any other machine.

6  three silent exits
   p4_gate.rs:50  missing .pine -> continue, no record
   p4_gate.rs:59  empty plots -> continue, no record
   p4_gate.rs:45  four ids skipped by name
   The denominator 368 therefore includes and excludes scripts by accident.

7  two of the five captured timeframes
   p4_gate.rs:55  ["1", "5"]; the fixtures also carry 15, 60 and 1D.

8  no reference data, no diff tool, no corpus list, no tests
   The zip has 16 [[bin]] entries, of which 13 are single-purpose debug probes,
   and nothing that lets a second machine reproduce 341/368.
```

## 3. The number

`341/368` is 92.7% of an undefined denominator, on 5-point tails, on merged
multi-symbol bars, from an archive that does not compile. It is a useful
prototype signal. It is not P4 status, and it cannot be entered in the gate log.

Two of the remaining classes are also not equal in size:

```
14 parse errors     the language surface is not complete. Non-negotiable P4 item.
13 value mismatches  library-function porting; same pattern as this round's wins
```

The gate stays at zero. The package has never accepted "mostly".

## 4. What the package now says, so this cannot drift again

`builder-answers.md` §13 defines P4 in one place:

```
corpus      165 registry ids x captured tfs {1,5,15,60,1D}
no-data     open-interest, 24-hour-volume, volume-weighted-average-price,
            ultimate-oscillator -> skipped-by-declaration, never passes
per pair    one symbol's bars, whole series, every point
tolerance   |a-b| <= 1e-9 * max(1,|a|,|b|)
shape       identical lengths, identical NaN/NA positions
report      max abs diff, max rel diff, first divergent index
extra       scripts outside registry.json are reported separately, never
            inside the denominator
```

This supersedes both "368" and "165 indicators, 0 difference" as written. §13 is
the gate.

## 5. What to send next

Priority is unchanged: P1 is the next gate, not P4. P4 may continue in parallel,
but nothing in it is accepted until the artifact reproduces.

Send, in this order:

```
1  ONE canonical tree. Delete bt/ and download/. Ship the workspace with bt-core
   present as a stub (Bar type + nothing else) or drop the dependency. The crate
   must cargo build on a clean machine with no path outside the zip.

2  p4_gate rewritten to §13: registry path as argv, no absolute paths, per-symbol
   bars, full series, 1e-9 relative, NaN-aware, every skip printed with a reason,
   no silent continue.

3  the reproducibility set: corpus list (ids x tf), p4_ref.json, the diff tool,
   and the exact command line + toolchain that produced the run.

4  the gate line, in this shape:

     P4  scripts 161/161 runnable   pairs N/N   mismatched 0   max rel diff ...
         parse errors 0   no-data skipped 4 (declared)

5  then P1, which is still open: serializer with ECMAScript float text (ryu-js),
   fold_time 0 mismatched, fold_index first base bar t, re-export 7,418,441 bytes.
```

The 13 mismatches and 14 parse errors come with names, not counts. A count cannot
be debugged.
