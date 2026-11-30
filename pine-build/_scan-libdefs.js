// Scan all .pine SOURCES after fetch:
//   1. every canonical __Lib_name( call/annotation reference must have a
//      column-0 definition (`name(` or `method name(` at line start);
//   2. same-name multiple top-level defs = overloads — the transpiler emits
//      same-name JS functions whose dispatch is LAST-WINS, so report them
//      (they compute wrong values unless only the last overload is ever called).
'use strict';
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, 'scripts');
const files = fs.readdirSync(dir).filter(function (f) { return /\.pine$/.test(f); });
const broken = [];
const overloads = [];
let clean = 0, noRefs = 0;
// A DEF header is a single line: normalizePine joins multi-line signatures, so
// every def ends its header line with `=>`. Column-0 CALLS (plot(...), or
// user fns invoked as statements) don't — counting them caused 57 false
// "overload" reports.
const defLineRe = /^(?:export[ \t]+)?(?:method[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*\(/;
for (const f of files) {
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  const refs = new Set();
  const re = /__([A-Za-z][A-Za-z0-9]*_[A-Za-z][A-Za-z0-9_]*)\s*\(/g;
  let m;
  while ((m = re.exec(src))) refs.add(m[0].replace(/\s*\($/, ''));
  // def-name census (single-line `=>`-terminated headers only)
  const defCount = new Map();
  for (const line of src.split('\n')) {
    const d = defLineRe.exec(line);
    if (!d || !/=>\s*$/.test(line)) continue;
    defCount.set(d[1], (defCount.get(d[1]) || 0) + 1);
  }
  const dup = Array.from(defCount).filter(function (e) { return e[1] > 1; }).map(function (e) { return e[0] + ' x' + e[1]; });
  if (dup.length) overloads.push({ file: f, dups: dup });
  if (!refs.size) { noRefs++; if (dup.length) continue; clean++; continue; }
  const missing = [];
  for (const r of refs) {
    if (!new RegExp('^(?:method[ \t]+)?' + r + '\\s*\\(', 'm').test(src)) missing.push(r);
  }
  if (missing.length) broken.push({ file: f, missing: missing });
  else if (!dup.length) clean++;
}
console.log('clean:', clean, '| no lib refs:', noRefs, '| BROKEN (missing defs):', broken.length, '| same-name overload defs:', overloads.length);
broken.forEach(function (b) { console.log('  BROKEN', b.file, '->', b.missing.join(', ')); });
overloads.forEach(function (o) { console.log('  OVERLOAD', o.file, '->', o.dups.join(', ')); });
