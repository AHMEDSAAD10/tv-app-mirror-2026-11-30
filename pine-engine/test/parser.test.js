import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lex } from '../src/lexer.js';
import { parse, dottedName } from '../src/parser.js';

function P(src) { return parse(lex(src).tokens, lex(src).meta); }

test('parser: simple indicator with declaration call', () => {
  const ast = P(`//@version=5
indicator("RSI", overlay=false)
len = input.int(14, "Length")
x = ta.rsi(close, len)
plot(x, color=color.red)
`);
  assert.equal(ast.type, 'Program');
  assert.equal(ast.version, 5);
  assert.equal(dottedName(ast.decl.callee), 'indicator');
  const args = ast.decl.args;
  assert.equal(args[0].value.v, 'RSI');
  assert.equal(args[1].name, 'overlay');
  assert.equal(args[1].value.v, false);
  assert.equal(ast.body.length, 4);
  const d = ast.body[1];
  assert.equal(d.type, 'VarDecl');
  assert.equal(d.name, 'len');
  assert.equal(d.value.type, 'Call');
  assert.equal(dottedName(d.value.callee), 'input.int');
  const plot = ast.body[3].expr;
  assert.equal(dottedName(plot.callee), 'plot');
  assert.equal(plot.args[1].name, 'color');
  assert.equal(plot.args[1].value.type, 'Member');
  assert.equal(dottedName(plot.args[1].value), 'color.red');
});

test('parser: var/varip, compound assign, reassign', () => {
  const ast = P(`
var int count = 0
varip float ip = 0.0
count += 1
ip := ip + close
`);
  assert.equal(ast.body[0].kind, 'var');
  assert.equal(ast.body[0].vtype, 'int');
  assert.equal(ast.body[1].kind, 'varip');
  assert.equal(ast.body[1].vtype, 'float');
  assert.equal(ast.body[2].type, 'Assign');
  assert.equal(ast.body[2].op, '+');
  assert.equal(ast.body[3].type, 'Assign');
  assert.equal(ast.body[3].op, null);
});

test('parser: if / else if / else', () => {
  const ast = P(`
if close > 100
    x := 1
else if close > 50
    x := 2
else
    x := 3
`);
  const s = ast.body[0];
  assert.equal(s.type, 'If');
  assert.equal(s.branches.length, 2);
  assert.ok(s.elseBody);
  assert.equal(s.branches[1].cond.type, 'Binary');
  assert.equal(s.branches[0].body.body[0].type, 'Assign');
});

test('parser: nested blocks and dedents', () => {
  const ast = P(`
if a
    b = 1
    if c
        d = 2
    e = 3
f = 4
`);
  const outer = ast.body[0];
  assert.equal(outer.branches[0].body.body.length, 3);
  const inner = outer.branches[0].body.body[1];
  assert.equal(inner.type, 'If');
  assert.equal(inner.branches[0].body.body.length, 1);
  assert.equal(ast.body[1].type, 'VarDecl');
  assert.equal(ast.body[1].name, 'f');
});

test('parser: for range / for in / while', () => {
  const ast = P(`
for i = 0 to 10 by 2
    s := s + i
for x in myList
    y := x
for [i, x] in myList
    z := i
while a < 10
    a := a + 1
    if a == 5
        break
`);
  assert.equal(ast.body[0].type, 'ForRange');
  assert.equal(ast.body[0].by.type, 'Num');
  assert.equal(ast.body[1].type, 'ForIn');
  assert.equal(ast.body[1].keyVar, null);
  assert.equal(ast.body[2].keyVar, 'i');
  assert.equal(ast.body[3].type, 'While');
  assert.equal(ast.body[3].body.body[1].type, 'If');
  assert.equal(ast.body[3].body.body[1].branches[0].body.body[0].type, 'Break');
});

test('parser: function decls with types, defaults, block bodies', () => {
  const ast = P(`
myF(int x, float y = 1.5) =>
    z = x * y
    z

add(int a, int b) => a + b
`);
  assert.equal(ast.body[0].type, 'FuncDecl');
  assert.deepEqual(ast.body[0].params.map(p => p.name), ['x', 'y']);
  assert.equal(ast.body[0].params[0].vtype, 'int');
  assert.equal(ast.body[0].params[1].def.v, 1.5);
  assert.equal(ast.body[0].body.type, 'Block');
  assert.equal(ast.body[1].body.type, 'Binary'); // inline body
});

test('parser: switch with and without subject', () => {
  const ast = P(`
v = switch trend
    1 => "up"
    -1 => "down"
    => "flat"

w = switch
    close > 100 => 1
    close > 50 => 2
    => 0
`);
  const s1 = ast.body[0].value;
  assert.equal(s1.type, 'Switch');
  assert.equal(s1.subject.name, 'trend');
  assert.equal(s1.cases.length, 3);
  assert.ok(s1.cases[2].isDefault);
  const s2 = ast.body[1].value;
  assert.equal(s2.subject, null);
  assert.equal(s2.cases[0].match.type, 'Binary');
});

test('parser: tuple destructuring from ta.macd', () => {
  const ast = P(`
[macdLine, signalLine, histLine] = ta.macd(close, 12, 26, 9)
`);
  const d = ast.body[0];
  assert.deepEqual(d.tupleNames, ['macdLine', 'signalLine', 'histLine']);
  assert.equal(dottedName(d.value.callee), 'ta.macd');
});

test('parser: history index, ternary, unary, precedence', () => {
  const ast = P(`
a = close[1]
b = close > 100 ? 1 : 0
c = -close + high * 2
d = not (a and b) or c
e = x[1] > y[2] and z
`);
  assert.equal(ast.body[0].value.type, 'Index');
  assert.equal(ast.body[0].value.offset.v, 1);
  assert.equal(ast.body[1].value.type, 'Ternary');
  const c = ast.body[2].value;
  assert.equal(c.op, '+');
  assert.equal(c.l.type, 'Unary');
  assert.equal(c.r.op, '*');
  const d = ast.body[3].value;
  assert.equal(d.op, 'or');
  assert.equal(d.l.type, 'Unary');
  const e = ast.body[4].value;
  assert.equal(e.op, 'and');
  assert.equal(e.l.type, 'Binary');
});

test('parser: array<type> declaration and method calls', () => {
  const ast = P(`
array<float> a = array.new_float(0)
a.push(1.5)
a := a.get(0) + a.size()
`);
  assert.equal(ast.body[0].vtype, 'array<float>');
  const push = ast.body[1].expr;
  assert.equal(push.type, 'Call');
  assert.equal(push.callee.type, 'Member');
  assert.equal(push.callee.obj.name, 'a');
  assert.equal(push.callee.name, 'push');
});

test('parser: multiline call with continuation', () => {
  const ast = P(`
plot(ta.sma(close, 20),
     color = color.blue,
     linewidth = 2)
`);
  const call = ast.body[0].expr;
  assert.equal(dottedName(call.callee), 'plot');
  assert.equal(call.args.length, 3);
  assert.equal(call.args[1].name, 'color');
});

test('parser: if as expression value', () => {
  const ast = P(`
x = if close > 100
    1
else
    0
`);
  const d = ast.body[0];
  assert.equal(d.value.type, 'If');
  assert.equal(d.value.branches[0].body.body[0].expr.type, 'Num');
});

test('parser: parse errors are reported with location', () => {
  assert.throws(() => P('x = = 1\n'), /xpected/);
  assert.throws(() => P('if a\nb = 1\n'), /xpected/);
  assert.throws(() => P('for i in\n'), /Unexpected token/);
});
