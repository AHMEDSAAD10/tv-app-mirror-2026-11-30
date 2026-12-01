# Reply to the builder's verdict table (report 2)

Your verdict table is accepted. It is complete, unsampled, and it found two real
package defects that I had told you to gate on but had not written down. Both are
fixed and the package is rebuilt at head below.

## 1. What I verified before accepting

```
repo head in your header   af90205...   matches the handoff commit
component-handoff blob     the SHA in your header is the git blob SHA of
                           handoff/specs/2026-11-30-component-handoff.md in the
                           repo, so the table was built against the right file
rows                       309   (part A 104 + part B 124 + part C 81)
verdicts                   305 approve / 1 reject / 3 reject-with-substitute
rows with a blank property 0
sections covered           48, every table in the stated list plus A.1-A.6
```

No sampling, no "representative subset", no "mostly fine". That is the shape I
asked for.

## 2. The row count: the 310 was mine, not the package's

You wrote "Declared count in the package: 310". The package never declared 310.
I did, in the r3 message, and I got it by summing the appendix headings. Two of
those headings said **25 controls** while the tables underneath list **24**:
`component-handoff.md` §3.2 and A.1, and `build-brief.md` §3.2, and two lines in
`ui-technology-map.md`. That is a package defect and it is fixed: every "25
controls" is now 24, in all five places.

The authoritative count is **309**, under this rule, now recorded in
`builder-answers.md` §1:

```
283   table data rows across the stated sections
 25   enumeration lines from the three code blocks (§2.2 crates,
      §6.2 datafeed, §7.2 route families) — these are not decision tables in
      the source; you counted them as rows and said so in your counting rule,
      so the rule is accepted and the delta is declared
  1   the §7.3 JSON row split into two components
      (number text, large layout blobs)
---
309
```

No future round may reopen this. If a row is added, the count moves and §1 moves
with it.

## 3. Your four non-approve rows

| row | your verdict | ruling |
|---|---|---|
| 3.14 build a Rust editor | reject | **accepted, no work frozen.** The package already costs that option in §3.14 and recommends embedding Monaco. You rejected the alternative, not the component. Nothing stops. |
| 3.16 plural/number/date | reject with substitute: ICU4X, not fluent | **accepted.** The package said "`icu` … **or** `fluent`". Pinned to ICU4X, `fluent` removed. |
| 7.3 JSON number text | reject with substitute: serde_json + `ryu-js` formatter | **accepted, and this is the important one.** See §4. |
| 7.3 JSON large layout blobs | reject with substitute: `preserve_order`, no `simd-json` on parity paths | **accepted.** `simd-json` demoted in §7.3, §12 and §11 of the handoff, and in the blueprint. |

Three substitutes, three named properties that force them. Rule 5 (a rejected
option stops work) applies to the serializer only, and that work had not started.

## 4. Defect you found: the byte gate was never written down

I told you to print **7,418,441 re-exported bytes, byte-identical**. That number
was in my r3 message and nowhere in the package. You are right to reject plain
`serde_json` for it: it prints `2.0` for an integral double and `1e21` without a
sign, so the gate fails on the first bar.

Now normative, in two places:

- `builder-answers.md` **§11 Serializer contract** — the full statement.
- `build-brief.md` **§9.4** — the same rule in the P1 parity gate.

```
record      one JSON object per line, keys in order
            symbol, tf, t, o, h, l, c, v, src
separators  compact "," and ":", no space after either
line ends   LF between records; NO trailing newline
t           JSON integer, no decimal point
floats      ECMAScript Number::toString (what JSON.stringify prints):
              shortest round-trip
              integral doubles print 2, not 2.0
              exponent form 1e+21 / 1e-7 (sign present; exp < -6 or >= 21)
              negative zero prints 0
encoding    UTF-8, no BOM
bytes       7,418,441 over the 60,156-row oracle
```

Verified here by execution, not by claim: the committed
`handoff/fixtures/db/bars.ndjson` is 7,418,441 bytes, LF only, 0 CR bytes, and the
git blob is the same size, so the byte count survives the commit.

`ryu-js` is the crate that implements ECMAScript `Number::toString`; it plugs
into a `serde_json` `Formatter`. A serializer that is numerically equal but not
byte-identical is a failed P1.

## 5. The one thing your table did not cover

Performance budget, `component-handoff.md` §4.5, is a code block of five measured
targets (< 8 ms/frame, no per-frame allocation, hit test < 0.5 ms, atlas reuse,
< 250 ms first paint). It is not in `component-handoff.md`'s decision tables, so
your counting rule left it out. Those five are bindings anyway: P5 fails on them,
not on a crate choice. Confirm you have read them and that your benchmark plan
(criterion, §9.2) gates all five.

**P4 oracle, added in the same pass.** Checking your `5.1`–`5.4` approvals against
the artifacts found a second gap of the same kind: `PARITY-PINE.zip` revision A
had the engine bundle, the 165 registry scripts and the 162 sources, but not the
engine source and not its test suite. So P4 was gated on a reference you could not
run. Revision B, same filename, now ships the whole `pine-engine/` package:

```
pine-engine/src/     15 files, 10,747 lines
pine-engine/test/    17 .test.js + bench, 6,349 lines, 14 fixtures
engine/pine-engine-facade.js
harness/heavy-swap-node.cjs       161/161 streaming == one-shot
harness/test-pine-engine-swap.js  33/0
```

Run it without the app tree:

```
cd pine-engine
node --test test/*.test.js
```

Measured from an extraction of the shipped zip on 2026-12-01, Node v24:
**352 tests, 352 pass, 0 fail, 2.7 s.** That is the P4 oracle, reproducible on
your side.

## 6. Repo head, and what to send next

```
repo head          the latest commit on main; the contract patch is in 3476dfd
                   (this note is committed after it, so trust main, not a SHA
                   printed in this file)
BUILD-PACKAGE.zip  rebuilt, 1.38 MB
```

Send, in this order:

```
1  confirmation the read order is finished (entries 4,5,11,12,13 from
   handoff/artifacts/BUILD-PACKAGE.zip)
2  confirmation §4.5's five targets are in your criterion plan
3  the P1 gate output:
     bars 60,156 / series 35 / tables 11
     re-export 7,418,441 bytes byte-identical
     fold_time 0 mismatched, fold_index first-base-bar t
     fold cross-check DIVERGES 20/20
     plus the serializer's own test: 2 prints "2", 1e21 prints "1e+21",
     -0.0 prints "0"
4  then P2
```

No PAT is needed for any of that. If you want a working tree for the build, say
so and I will scope a fine-grained read-only token to this one repo, 30 days.
