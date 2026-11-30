// Compare a published-bundle bulk run against a rebuilt-bundle bulk run.
//
//   node raw-bulk.mjs                      # -> pinets-now-result.json   (PINETS_ENTRY=pinets)
//   PINETS_ENTRY=./pinets-local/pinets.min.es.js PINETS_OUT=pinets-rebuild-result.json node raw-bulk.mjs
//   node compare-bulk.cjs
//
// Every row must be identical EXCEPT the ones listed in EXPECT, so a rebuild
// that silently changes another script's behaviour fails the comparison.
const fs = require('node:fs');

// slug -> 'ok' (published fails, rebuilt passes) | 'advanced' (fails deeper)
// All four are PineTS gaps the rebuild fixes. Any other differing row is a
// regression and fails the comparison.
const EXPECT = {
  'multi-time-period-charts.pine': { state: 'ok' },
  'performance.pine': { state: 'ok' },
  'seasonality.pine': { state: 'ok' },
  'technical-ratings.pine': { state: 'ok' },
};

const a = JSON.parse(fs.readFileSync('pinets-now-result.json', 'utf8'));
const b = JSON.parse(fs.readFileSync('pinets-rebuild-result.json', 'utf8'));
console.log(`published ${a.ok}/${a.total}  rebuilt ${b.ok}/${b.total}  (expected deltas: ${Object.keys(EXPECT).length})`);

const A = new Map(a.rows.map((r) => [r.file, r]));
const B = new Map(b.rows.map((r) => [r.file, r]));
let bad = 0;
let expected = 0;

for (const f of new Set([...A.keys(), ...B.keys()])) {
  const x = A.get(f);
  const y = B.get(f);
  const exp = EXPECT[f];

  if (!x || !y) {
    console.log(`ONLY-IN-ONE  ${f}`);
    bad++;
    continue;
  }

  const same = x.ok === y.ok && (x.ok || String(x.err || '').slice(0, 90) === String(y.err || '').slice(0, 90)) && (x.series | 0) === (y.series | 0);
  if (same) {
    if (exp) { console.log(`UNEXPECTED-SAME  ${f} is in EXPECT but still identical`); bad++; }
    continue;
  }

  if (!exp) {
    console.log(`UNEXPECTED-DIFF  ${f}`);
    console.log(`  published: ok=${x.ok} series=${x.series} ${String(x.err || '').slice(0, 90)}`);
    console.log(`  rebuilt  : ok=${y.ok} series=${y.series} ${String(y.err || '').slice(0, 90)}`);
    bad++;
    continue;
  }

  expected++;
  if (exp.state === 'ok') {
    if (x.ok || !y.ok) { console.log(`WRONG  ${f} expected published=FAIL rebuilt=OK`); bad++; }
    else console.log(`EXPECTED-OK      ${f} published=FAIL rebuilt=OK`);
  } else if (exp.state === 'advanced') {
    if (x.ok || y.ok) { console.log(`WRONG  ${f} expected both to fail`); bad++; }
    else console.log(`EXPECTED-DEEPER  ${f} rebuilt fails later: ${String(y.err || '').slice(0, 70)}`);
  }
}

console.log(bad === 0 ? `COMPARE PASS (${expected} expected deltas)` : `COMPARE FAIL (${bad} unexpected)`);
process.exit(bad === 0 ? 0 : 1);