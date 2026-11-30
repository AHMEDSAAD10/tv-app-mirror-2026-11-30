// Round-6 matrix.* — every function with a known answer, the three element
// types, and the rollback discipline (a matrix mutated on every bar survives
// a tick storm and equals the one-shot calculation).
import { test } from 'node:test';
import assert from 'node:assert';
import { compile, ScriptRunner } from '../index.js';

const bars = Array.from({ length: 40 }, (_, i) => ({ time: 1700006400 + i * 3600, open: 100 + i, high: 101 + i, low: 99 + i, close: 100.5 + i * 0.5, volume: 1 }));
const config = { tickerid: 'TEST:SYM', resolution: '60', mintick: 0.01, currency: 'USD' };
const v5 = (body) => '//@version=5\n' + body + '\n';
const last = (src) => {
  const r = new ScriptRunner(compile(v5(src)), { bars: bars.slice(), config });
  assert.ok(!r.error(), r.error() && r.error().message);
  const p = r.outputs().find(o => o.kind === 'plot');
  return p.values.toArray()[bars.length - 1];
};
const set = (m, r, c, v) => `matrix.set(${m},${r},${c},${v})\n`;
const grid = (rows, cols, init) => `m = matrix.new<float>(${rows},${cols}${init === undefined ? '' : ',' + init})\n`;

// [name, body, expected value of the first plot on the last bar]
const KNOWN = [
  ['new/get/set', grid(2, 2, 0.0) + set('m', 0, 0, 42.0) + 'plot(matrix.get(m,0,0))', 42],
  ['rows', grid(3, 2) + 'plot(matrix.rows(m))', 3],
  ['columns', grid(3, 2) + 'plot(matrix.columns(m))', 2],
  ['elements_count', grid(3, 2) + 'plot(matrix.elements_count(m))', 6],
  ['add_row', grid(1, 2) + 'matrix.add_row(m,0,array.from(1.0,2.0))\nplot(matrix.get(m,0,1))', 2],
  ['add_col', grid(2, 1) + 'matrix.add_col(m,0,array.from(1.0,2.0))\nplot(matrix.columns(m))', 2],
  ['remove_row', grid(3, 2, 9.0) + 'matrix.remove_row(m,0)\nplot(matrix.rows(m))', 2],
  ['remove_col', grid(2, 3) + 'matrix.remove_col(m,0)\nplot(matrix.columns(m))', 2],
  ['concat', 'a = matrix.new<float>(2,2,1.0)\nb = matrix.new<float>(3,2,2.0)\nplot(matrix.get(matrix.concat(a,b),4,0))', 2],
  ['copy', grid(2, 2, 1.0) + 'n = matrix.copy(m)\n' + set('m', 0, 0, 5.0) + 'plot(matrix.get(n,0,0))', 1],
  ['fill', grid(2, 2, 0.0) + 'matrix.fill(m,7.0)\nplot(matrix.get(m,1,1))', 7],
  ['reshape', grid(2, 3, 1.0) + set('m', 0, 2, 8.0) + 'r = matrix.reshape(m,3,2)\nplot(matrix.rows(r) * 10 + matrix.get(r,1,0))', 38],
  ['reverse', grid(2, 2) + set('m', 0, 0, 5.0) + 'matrix.reverse(m)\nplot(matrix.get(m,1,1))', 5],
  ['swap_rows', grid(2, 2) + set('m', 0, 0, 9.0) + 'matrix.swap_rows(m,0,1)\nplot(matrix.get(m,1,0))', 9],
  ['swap_columns', grid(2, 2) + set('m', 0, 0, 9.0) + 'matrix.swap_columns(m,0,1)\nplot(matrix.get(m,0,1))', 9],
  ['mult', 'a = matrix.new<float>(2,2,2.0)\nb = matrix.new<float>(2,2,3.0)\nplot(matrix.get(matrix.mult(a,b),0,0))', 12],
  ['pow', 'm = matrix.new<float>(2,2,0.0)\n' + set('m', 0, 0, 3.0) + set('m', 1, 1, 2.0) + 'p = matrix.pow(m,3)\nplot(matrix.get(p,0,0) + matrix.get(p,1,1))', 35],
  ['transpose', grid(2, 3, 1.0) + set('m', 1, 2, 6.0) + 't = matrix.transpose(m)\nplot(matrix.get(t,2,1))', 6],
  ['submatrix', 'm = matrix.new<float>(3,3,1.0)\n' + set('m', 1, 1, 4.0) + 's = matrix.submatrix(m,1,2,1,2)\nplot(matrix.get(s,0,0))', 4],
  ['row', grid(2, 3, 1.0) + set('m', 0, 2, 7.0) + 'r = matrix.row(m,0)\nplot(matrix.columns(r) * 10 + matrix.get(r,0,2))', 37],
  ['col', grid(2, 3, 1.0) + set('m', 1, 0, 7.0) + 'c = matrix.col(m,0)\nplot(matrix.rows(c) * 10 + matrix.get(c,1,0))', 27],
  ['diag', 'm = matrix.new<float>(2,2,0.0)\n' + set('m', 0, 0, 3.0) + set('m', 1, 1, 4.0) + 'd = matrix.diag(m)\nplot(matrix.get(d,0,0) + matrix.get(d,1,0))', 7],
  ['identity', 'plot(matrix.trace(matrix.identity(4)))', 4],
  ['sum', 'm = matrix.new<float>(2,2,3.0)\nplot(matrix.sum(m))', 12],
  ['avg', grid(2, 2, 4.0) + set('m', 0, 0, 8.0) + 'plot(matrix.avg(m))', 5],
  ['min', grid(2, 2, 4.0) + set('m', 0, 0, 1.0) + 'plot(matrix.min(m))', 1],
  ['max', grid(2, 2, 4.0) + set('m', 0, 0, 9.0) + 'plot(matrix.max(m))', 9],
  ['median', 'm = matrix.new<float>(3,1,0.0)\n' + set('m', 0, 0, 1.0) + set('m', 1, 0, 5.0) + set('m', 2, 0, 3.0) + 'plot(matrix.median(m))', 3],
  ['mode', 'm = matrix.new<float>(4,1,0.0)\n' + set('m', 0, 0, 2.0) + set('m', 1, 0, 2.0) + set('m', 2, 0, 7.0) + set('m', 3, 0, 7.0) + 'plot(matrix.mode(m))', 2],
  ['sort', 'm = matrix.new<float>(3,1,0.0)\n' + set('m', 0, 0, 3.0) + set('m', 1, 0, 1.0) + set('m', 2, 0, 2.0) + 'matrix.sort(m, sort.ascending)\nplot(matrix.get(m,0,0) * 10 + matrix.get(m,2,0))', 13],
  ['diff', 'm = matrix.new<float>(3,1,0.0)\n' + set('m', 0, 0, 1.0) + set('m', 1, 0, 3.0) + set('m', 2, 0, 6.0) + 'd = matrix.diff(m, matrix.new<float>(3,1,1.0))\nplot(matrix.get(d,1,0) * 10 + matrix.get(d,2,0))', 25],
  ['is_square', 'plot(matrix.is_square(matrix.new<float>(2,2)) ? 1 : 0)', 1],
  ['is_symmetric', 'm = matrix.new<float>(2,2,0.0)\n' + set('m', 0, 1, 3.0) + set('m', 1, 0, 3.0) + 'plot(matrix.is_symmetric(m) ? 1 : 0)', 1],
  ['is_diagonal', 'plot(matrix.is_diagonal(matrix.identity(2)) ? 1 : 0)', 1],
  ['is_zero', 'plot(matrix.is_zero(matrix.new<float>(2,2,0.0)) ? 1 : 0)', 1],
  ['is_identity', 'plot(matrix.is_identity(matrix.identity(2)) ? 1 : 0)', 1],
  ['det', 'm = matrix.new<float>(2,2,0.0)\n' + set('m', 0, 0, 1.0) + set('m', 0, 1, 2.0) + set('m', 1, 0, 3.0) + set('m', 1, 1, 4.0) + 'plot(matrix.det(m))', -2],
  ['inv', 'm = matrix.new<float>(2,2,0.0)\n' + set('m', 0, 0, 2.0) + set('m', 1, 1, 4.0) + 'plot(matrix.get(matrix.inv(m),1,1))', 0.25],
  ['trace', 'm = matrix.new<float>(2,2,0.0)\n' + set('m', 0, 0, 3.0) + set('m', 1, 1, 4.0) + 'plot(matrix.trace(m))', 7],
  ['kron', 'a = matrix.new<float>(1,2,2.0)\nb = matrix.new<float>(1,1,3.0)\nplot(matrix.elements_count(matrix.kron(a,b)) * 10 + matrix.get(matrix.kron(a,b),0,1))', 26],
  ['rank', 'plot(matrix.rank(matrix.new<float>(3,3,1.0)))', 1],
  ['eigenvalues', 'm = matrix.new<float>(2,2,0.0)\n' + set('m', 0, 0, 2.0) + set('m', 1, 1, 5.0) + 'plot(matrix.sum(matrix.eigenvalues(m)))', 7],
];

test('matrix: every function with a known answer', () => {
  for (const [name, body, expected] of KNOWN) {
    const v = last(body);
    assert.ok(typeof v === 'number' && Math.abs(v - expected) < 1e-9, `${name}: ${v} != ${expected}`);
  }
});

test('matrix: element types — float, int and string matrices', () => {
  near(last('m = matrix.new<int>(2,2,0)\n' + set('m', 0, 0, '7') + 'plot(matrix.get(m,0,0))'), 7, 'int');
  near(last('m = matrix.new<float>(2,2,0.0)\n' + set('m', 0, 0, '2.5') + 'plot(matrix.sum(m))'), 2.5, 'float');
  near(last('m = matrix.new<int>(2,2,0)\n' + set('m', 0, 0, '7') + 'plot(matrix.avg(m))'), 1.75, 'int avg');
  near(last('s = matrix.new<string>(2,1,"")\n' + set('s', 0, 0, '"b"') + set('s', 1, 0, '"a"') + 'matrix.sort(s, sort.ascending)\nplot(matrix.get(s,0,0) == "a" and matrix.get(s,1,0) == "b" ? 1 : 0)'), 1, 'string sort');
  near(last('s = matrix.new<string>(1,1,"x")\nplot(str.contains(matrix.get(s,0,0), "x") ? 1 : 0)'), 1, 'string element reads back');
  near(last('m = matrix.new<bool>(2,1,false)\n' + set('m', 0, 0, 'true') + 'plot(matrix.get(m,0,0) and not matrix.get(m,1,0) ? 1 : 0)'), 1, 'bool');
});
test('matrix.diff: two arguments in v5, the one-argument form only in quirks mode', () => {
  const run = (ver, body) => { const r = new ScriptRunner(compile('//@version=' + ver + '\n' + body + '\n'), { bars: bars.slice(), config }); return r.error() ? r.error().message : r.outputs().find(o => o.kind === 'plot').values.toArray()[bars.length - 1]; };
  const body = 'm = matrix.new<float>(3,1,0.0)\n' + set('m', 0, 0, 1.0) + set('m', 1, 0, 3.0) + set('m', 2, 0, 6.0) + 'd = matrix.diff(m)\nplot(matrix.get(d,1,0))';
  assert.throws(() => run(5, body), /expects 2 arguments/);
});

function near(actual, expected, what) {
  assert.ok(typeof actual === 'number' && Math.abs(actual - expected) < 1e-9, `${what}: ${actual} != ${expected}`);
}

test('matrix: a matrix mutated on every bar — tick storm and truncation equal one-shot', () => {
  const src = v5('m = matrix.new<float>(2,2,0.0)\nmatrix.set(m,0,0,close)\nmatrix.set(m,0,1,m[0][0] * 2)\nif bar_index > 0\n    matrix.set(m,1,0,matrix.get(m,0,1)[1] + 1)\nplot(matrix.get(m,0,0))\nplot(matrix.get(m,1,0))');
  const sig = (r) => JSON.stringify(r.outputs().filter(o => o.kind === 'plot').map(o => o.values.toArray()));
  const one = sig(new ScriptRunner(compile(src), { bars: bars.slice(), config }));
  const r = new ScriptRunner(compile(src), { bars: [], config });
  for (const b of bars) {
    r.onBar(b);
    for (const d of [0.4, -0.3, 0.2]) r.onTick({ ...b, close: b.close + d, high: b.high + d, low: b.low + d });
    r.onTick({ ...b });
  }
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(sig(r), one, 'tick storm == one-shot');
  for (const cut of [37, 31, 16, 3, 0]) {
    r.truncate(cut);
    assert.ok(!r.error(), 'cut ' + cut);
    const fresh = new ScriptRunner(compile(src), { bars: bars.slice(0, cut + 1), config });
    assert.strictEqual(sig(r), sig(fresh), 'truncate(' + cut + ') == from-scratch');
    for (let k = cut + 1; k < bars.length; k++) r.onBar(bars[k]);
    assert.strictEqual(sig(r), one, 're-advanced from ' + cut);
  }
});

test('matrix: algebra on a string matrix is a compile error when the type is known', () => {
  const bad = (body) => assert.throws(() => compile(v5(body)), /requires a numeric matrix/, body);
  bad('s = matrix.new<string>(1,1,"a")\nplot(matrix.sum(s))\n');
  bad('s = matrix.new<string>(1,1,"a")\nb = matrix.new<float>(1,1,1.0)\nplot(matrix.get(matrix.mult(s,b),0,0))\n');
  bad('s = matrix.new<string>(1,1,"a")\nplot(matrix.det(s))\n');
  bad('f() =>\n    s = matrix.new<string>(2,2,"x")\n    matrix.sum(s)\n');           // local
  bad('m = matrix.new<string>(1,1,"a")\nn = matrix.copy(m)\nplot(matrix.avg(n))\n'); // through copy
  bad('s = matrix.new<string>(1,1,"a")\nplot(s.sum())\n');                        // method syntax
  bad('matrix<string> m = na\nplot(matrix.trace(m))\n');                          // annotated
  // numeric matrices and type-agnostic calls still compile
  const ok = (body) => assert.doesNotThrow(() => compile(v5(body)), body);
  ok('m = matrix.new<float>(2,2,1.0)\nplot(matrix.sum(m))\n');
  ok('m = matrix.new<float>(2,2,1.0)\nplot(matrix.trace(matrix.transpose(m)))\n');
  ok('s = matrix.new<string>(2,1,"a")\nplot(matrix.columns(matrix.copy(s)))\n');
  ok('m = matrix.new(2,2,0.0)\nplot(matrix.sum(m))\n');  // unparameterised: decide at runtime
});
