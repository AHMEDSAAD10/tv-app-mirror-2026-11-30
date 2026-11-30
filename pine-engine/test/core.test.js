import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lex } from '../src/lexer.js';
import { NumBuf, ValBuf, isNa, NA } from '../src/numbuf.js';
import { BarSeries, randomWalk, sourceValueOf } from '../src/bars.js';
import { parseHex, toCss, colorNew, packColor, unpackColor, colorFromGradient } from '../src/colors.js';

function toks(src) { return lex(src).tokens.filter(t => t.t !== 'nl' && t.t !== 'indent' && t.t !== 'dedent'); }

test('lexer: basic tokens and structure', () => {
  const src = `//@version=5
indicator("RSI", overlay=false)
len = input.int(14, "Length")
x = ta.rsi(close, len)
plot(x)
`;
  const { tokens, meta } = lex(src);
  assert.equal(meta.version, 5);
  const t = tokens.map(x => x.t === 'op' || x.t === 'id' ? x.v : x.t);
  assert.deepEqual(t, [
    'indicator', '(', 'str', ',', 'overlay', '=', 'false', ')', 'nl',
    'len', '=', 'input', '.', 'int', '(', 'num', ',', 'str', ')', 'nl',
    'x', '=', 'ta', '.', 'rsi', '(', 'close', ',', 'len', ')', 'nl',
    'plot', '(', 'x', ')', 'nl', 'eof',
  ]);
  // strings and numbers parsed
  assert.equal(tokens.find(x => x.t === 'str').v, 'RSI');
  const num = tokens.find(x => x.t === 'num');
  assert.equal(num.val, 14); assert.equal(num.isFloat, false);
});

test('lexer: indentation blocks and dedents', () => {
  const src = `if a
    b := 1
    if c
        d := 2
    e := 3
f := 4
`;
  const kinds = lex(src).tokens.map(t => t.t);
  assert.ok(kinds.includes('indent'));
  assert.equal(kinds.filter(k => k === 'indent').length, 2);
  assert.equal(kinds.filter(k => k === 'dedent').length, 2);
});

test('lexer: line continuation with trailing operator and open brackets', () => {
  const src = `x = 1 +
    2 +
    3
y = f(1,
    2)
`;
  const t = lex(src).tokens;
  // no indent token should appear (continuations, not blocks)
  assert.equal(t.filter(k => k.t === 'indent').length, 0);
  assert.equal(t.filter(k => k.t === 'num').length, 5);
});

test('lexer: color literals, floats, negative exponent', () => {
  const src = `c = #FF0000
d = #00FF0080
f = 1.5e-3
g = 2.5
`;
  const t = lex(src).tokens;
  const c = t.find(x => x.t === 'color' && x.v === '#FF0000');
  assert.equal(c.val, 0xFFFF0000);
  const d = t.find(x => x.t === 'color' && x.v === '#00FF0080');
  assert.equal(d.val, 0x8000FF00);
  const nums = t.filter(x => x.t === 'num');
  assert.equal(nums[0].val, 0.0015);
  assert.equal(nums[1].isFloat, true);
});

test('lexer: comments and blank lines ignored', () => {
  const src = `a = 1 // trailing comment
// full line
b = 2
`;
  const t = lex(src).tokens.filter(x => x.t === 'num');
  assert.equal(t.length, 2);
});

test('lexer: multi-char ops', () => {
  const src = `a := 1
b := a == 2 and c != 3 ? 4 : 5
d += 1
`;
  const ops = lex(src).tokens.filter(x => x.t === 'op').map(x => x.v);
  assert.deepEqual(ops, [':=', ':=', '==', '!=', '?', ':', '+=']);
});

test('NumBuf basics', () => {
  const b = new NumBuf(4);
  b.push(1); b.push(2); b.push(3);
  assert.equal(b.length, 3);
  assert.equal(b.get(2), 3);
  assert.ok(Number.isNaN(b.get(3)));
  b.set(5, 9);
  assert.equal(b.get(5), 9);
  b.truncate(2);
  assert.equal(b.length, 2);
  assert.ok(Number.isNaN(b.get(2)));
  assert.deepEqual(b.toArray(), [1, 2]);
});

test('ValBuf with na sentinel', () => {
  const v = new ValBuf();
  v.push(1); v.push('x'); v.push(NA); v.push(true);
  assert.equal(v.length, 4);
  assert.ok(isNa(v.get(2)));
  assert.equal(v.get(1), 'x');
  v.truncate(2);
  assert.equal(v.length, 2);
});

test('BarSeries: load, applyBar append/update, order check', () => {
  const bars = randomWalk({ count: 10, t0: 100, step: 60 });
  const s = new BarSeries(bars);
  assert.equal(s.length, 10);
  const last = s.lastBar();
  const r = s.applyBar({ ...last, close: last.close + 1 });
  assert.equal(r, 'update');
  assert.equal(s.barAt(9).close, last.close + 1);
  const r2 = s.applyBar({ time: last.time + 60, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 });
  assert.equal(r2, 'append');
  assert.equal(s.length, 11);
  assert.equal(s.applyBar({ time: 50, open: 1, high: 1, low: 1, close: 1, volume: 1 }), 'stale');
  assert.throws(() => s.appendBar({ time: s.time[9], open: 1, high: 1, low: 1, close: 1, volume: 1 }));
  s.truncate(5);
  assert.equal(s.length, 5);
});

test('BarSeries: sources', () => {
  const b = { time: 10, open: 4, high: 8, low: 2, close: 6, volume: 100 };
  const s = new BarSeries([b]);
  assert.equal(s.src('hl2', 0), 5);
  assert.equal(s.src('hlc3', 0), (8 + 2 + 6) / 3);
  assert.equal(s.src('ohlc4', 0), 5);
  assert.equal(s.src('hlcc4', 0), (8 + 2 + 12) / 4);
  assert.equal(s.src('volume', 0), 100);
  assert.ok(Number.isNaN(s.src('close', 0, 1)));
  assert.equal(sourceValueOf('hl2', b), 5);
});

test('colors: hex, css, new, gradient', () => {
  assert.equal(parseHex('#123456'), 0xFF123456);
  assert.equal(parseHex('#12345600'), 0x00123456);
  assert.equal(toCss(0xFF112233), 'rgb(17, 34, 51)');
  assert.equal(toCss(0x00112233), 'rgba(17, 34, 51, 0.000)');
  assert.equal(colorNew(0xFFFF0000, 100), 0x00FF0000);
  assert.equal(colorNew(0xFFFF0000, 50), (Math.round(255 * 0.5) * 0x1000000 + 0xFF0000) >>> 0);
  const g = colorFromGradient(0.5, 0, 0xFF000000, 1, 0xFFFFFFFF);
  const u = unpackColor(g);
  assert.equal(u.r, 128); // ~midpoint
});
