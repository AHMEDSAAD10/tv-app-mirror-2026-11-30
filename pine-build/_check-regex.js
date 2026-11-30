// Verify the exact bytes + behavior of every regex I touched.
'use strict';
const fs = require('fs');
const s = fs.readFileSync('fetch-source.js', 'utf8');
const c = fs.readFileSync('compile.js', 'utf8');

function show(name, src, needle) {
  const i = src.indexOf(needle);
  console.log('--- ' + name);
  if (i < 0) { console.log('   NOT FOUND: ' + needle); return; }
  console.log('   ' + JSON.stringify(src.slice(i, i + 150)));
}
show('pruneAll wordRe', s, 'function pruneAll');
show('pruneLib wordRe', s, 'const wordRe = function (name)');
show('pruneAll method seed', s, 'method-style call site');
show('method-presence gate', s, 'missingMethods');
show('compile libDefGaps', c, 'const r of refs');

// behavior: extract pruneAll's wordRe parts exactly as the file builds them
const mA = /function pruneAll[\s\S]*?const wordRe = function \(n\) \{ return new RegExp\('([^']*)' \+ n \+ '([^']*)'\); \};/.exec(s);
if (mA) {
  console.log('--- pruneAll wordRe raw parts:', JSON.stringify(mA[1]), JSON.stringify(mA[2]));
  const re = new RegExp(mA[1] + 'chandelier' + mA[2]);
  console.log('   regex source:', re.source);
  console.log('   matches "__ta_chandelier":', re.test('__ta_chandelier'));
} else {
  console.log('--- pruneAll wordRe pattern NOT matched by probe regex');
}
// behavior: method seed regex as built
const mM = /new RegExp\('([^']*)' \+ ref\.local \+ '([^']*)'\)\.test\(mainSrc\)/.exec(s);
if (mM) {
  console.log('--- method seed parts:', JSON.stringify(mM[1]), JSON.stringify(mM[2]));
  const re = new RegExp(mM[1] + 'update' + mM[2]);
  console.log('   regex source:', re.source);
  console.log('   matches "zigZag.update()":', re.test('if zigZag.update()'));
}
// behavior: compile gate def regex as built
const mG = /new RegExp\('\^\(\?:method\[ ([^)]*)\)\?\)/.exec(c);
console.log('--- compile gate probe:', mG ? 'found' : 'check manually');
const iG = c.indexOf("const r of refs");
console.log('   ' + JSON.stringify(c.slice(iG, iG + 180)));
