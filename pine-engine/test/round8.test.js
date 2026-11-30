// Round-8 contract: the Pine v6 surface.
//
//   R1  `enum Name` with `member = "const string"` lines — every rule is a
//       compile-time check; at runtime a member is its string.
//   R2  `runtime.log(message)` / `runtime.warning(message)` — non-fatal,
//       output-neutral, collected by `runner.logs()` (oldest first, at most
//       1000) with the same rollback contract as every other output: a record
//       of an execution that is rolled back is gone, and K ticks on the
//       forming bar leave exactly the last execution's records.
//   R3  `chart.left_visible_bar_time` / `chart.right_visible_bar_time` read
//       the host's `config.chart` feed on every execution; na without one.
//
// Each rule of the work order is a test here, named by its rule number.

import { test } from 'node:test';
import assert from 'node:assert';
import { compile, CompileError, ScriptRunner, randomWalk, LOG_LIMIT } from '../index.js';

const N = 40;
const bars = randomWalk({ count: N, seed: 5, start: 100, vol: 1, t0: 1700006400, step: 3600 });
const cfg = { tickerid: 'TEST:SYM', resolution: '60', mintick: 0.01 };
const V6 = '//@version=6\nindicator("t")\n';
const E = `enum Direction
    long = "Long"
    short = "Short"
`;

function run(src, opts = {}) {
  const r = new ScriptRunner(compile(src, opts.compileOptions), {
    bars: (opts.bars || bars).slice(),
    config: { ...cfg, ...(opts.config || {}) },
    inputs: opts.inputs,
  });
  assert.ok(!r.error(), r.error() && r.error().message);
  return r;
}
function compileError(src, re, compileOptions) {
  assert.throws(() => compile(src, compileOptions),
    (e) => e instanceof CompileError && re.test(e.message),
    `expected a CompileError matching ${re}`);
}
const last = (r, i = 0) => Array.from(r.plotValues(i).toArray()).at(-1);
const values = (r, i = 0) => Array.from(r.plotValues(i).toArray()).map((v) => (Number.isNaN(v) ? 'na' : v)).join(',');
function tickStorm(r, k, bar = bars[N - 1]) {
  for (let j = 1; j <= k; j++) r.onTick({ ...bar, close: bar.close + j * 0.05 });
  r.onTick({ ...bar }); // the original close again: the data is what it was
}

// ============================================================ R1.1-4, R1.10
test('R1.1: a member without a value is a CompileError that names the member', () => {
  compileError(V6 + 'enum D\n    a\n    b = "B"\nplot(1)', /enum 'D': member 'a' has no value/);
  // `a =` with nothing after it: the lexer joins the next line, so the value
  // is whatever follows — still a CompileError about member 'a'
  compileError(V6 + 'enum D\n    a = \nplot(1)', /^enum 'D': member 'a' /);
});
test('R1: an enum without members is a CompileError', () => {
  compileError(V6 + 'enum D\nplot(1)', /enum 'D' has no members/);
});
test('R1.2: a duplicate member name is a CompileError', () => {
  compileError(V6 + 'enum D\n    a = "A"\n    a = "B"\nplot(1)', /enum 'D': duplicate member 'a'/);
});
test('R1.3: a duplicate member value is a CompileError naming both members', () => {
  compileError(V6 + 'enum D\n    a = "same"\n    b = "same"\nplot(1)', /enum 'D': duplicate value "same" \(members 'a' and 'b'\)/);
});
test('R1.4: a non-string member value (int, float, bool, na, non-const) is a CompileError', () => {
  compileError(V6 + 'enum D\n    a = 1\nplot(1)', /member 'a' must have a const string value; got a number \(1\)/);
  compileError(V6 + 'enum D\n    a = 1.5\nplot(1)', /must have a const string value; got a number \(1\.5\)/);
  compileError(V6 + 'enum D\n    a = true\nplot(1)', /must have a const string value; got a bool \(true\)/);
  compileError(V6 + 'enum D\n    a = na\nplot(1)', /must have a const string value; got a number \(NaN\)/);
  compileError(V6 + 's = close\nenum D\n    a = s\nplot(1)', /not a compile-time constant/);
  // a const string expression is fine
  const r = run(V6 + 'enum D\n    a = "x" + "y"\nplot(D.a == "xy" ? 1 : 0)');
  assert.strictEqual(last(r), 1);
});
test('R1: the enum name is unique and cannot be a built-in name', () => {
  compileError(V6 + E + E + 'plot(1)', /enum 'Direction' is already declared/);
  compileError(V6 + 'enum string\n    a = "A"\nplot(1)', /'string' is a built-in name/);
  compileError(V6 + 'enum ta\n    a = "A"\nplot(1)', /'ta' is a built-in name/);
  compileError(V6 + 'type X\n    float v\nenum X\n    a = "A"\nplot(1)', /'X' is already declared as an? (type|enum)/);
});
test('R1.10: an enum declared inside a function, an if block or a loop is a CompileError', () => {
  compileError(V6 + 'f() =>\n    enum D\n        a = "A"\n    1\nplot(f())', /Enum declarations are only allowed at global scope/);
  compileError(V6 + 'if true\n    enum D\n        a = "A"\nplot(1)', /Enum declarations are only allowed at global scope/);
  compileError(V6 + 'for i = 0 to 1\n    enum D\n        a = "A"\nplot(1)', /Enum declarations are only allowed at global scope/);
  compileError(V6 + 'while false\n    enum D\n        a = "A"\nplot(1)', /Enum declarations are only allowed at global scope/);
});

// ============================================================ R1.5, R1.9
test('R1.5: a member resolves at compile time to its string value', () => {
  // (a string handed to plot() plots na in this engine — so a member is
  // observed through comparisons and concatenation)
  const r = run(V6 + E + 'plot(Direction.long == "Long" ? 1 : 0)\nplot(Direction.short == "Short" ? 1 : 0)\nplot("x" + Direction.short == "xShort" ? 1 : 0)\nplot("Short" == Direction.short and "Long" != Direction.short ? 1 : 0)');
  for (let i = 0; i < 4; i++) {
    assert.strictEqual(last(r, i), 1, 'plot ' + i);
    assert.strictEqual(r.plotValues(i).get(0), 1, 'plot ' + i + ' from bar 0');
  }
});
test('R1.5: members resolve wherever they are used — also before the enum is declared', () => {
  const r = run(V6 + 'd = Direction.short\n' + E + 'plot(d == "Short" ? 1 : 0)');
  assert.strictEqual(last(r), 1);
});
test('R1.5: an unknown member is a CompileError that names the member', () => {
  compileError(V6 + E + 'plot(Direction.up)', /enum 'Direction' has no member 'up' \(members: long, short\)/);
  compileError(V6 + E + 'plot(str.tostring(Direction.up))', /enum 'Direction' has no member 'up'/);
  compileError(V6 + E + 'Direction d = Direction.up\nplot(1)', /has no member 'up'/);
});
test('R1.5: the enum name alone, a constructor call and a member call are CompileErrors', () => {
  compileError(V6 + E + 'plot(Direction)', /'Direction' is an enum type; use one of its members: Direction\.long/);
  compileError(V6 + E + 'plot(Direction.new("x") == "x" ? 1 : 0)', /'Direction' is an enum type, not a user-defined type/);
  compileError(V6 + E + 'plot(Direction.long("x") == "x" ? 1 : 0)', /'Direction\.long' is an enum member \(a const string\), not a function/);
  compileError(V6 + E + 'Direction.long := "x"\nplot(1)', /enum members are constants/);
});
test('R1.9: str.tostring(member) returns the member value', () => {
  const r = run(V6 + E + 'plot(str.tostring(Direction.short) == "Short" ? 1 : 0)\nplot(str.tostring(Direction.long, "#") == "Long" ? 1 : 0)');
  assert.strictEqual(last(r, 0), 1);
  assert.strictEqual(last(r, 1), 1);
});

// ============================================================ R1.6
test('R1.6: an enum is a type annotation for variables (var, assignment, na)', () => {
  const r = run(V6 + E + `
Direction d = Direction.short
var Direction v = Direction.long
if bar_index > 3
    v := Direction.short
var Direction n = na
if bar_index > 10
    n := Direction.long
plot(d == "Short" ? 1 : 0)
plot(v == Direction.short ? 1 : 0)
plot(n == Direction.long ? 1 : 0)`);
  assert.strictEqual(last(r, 0), 1);
  assert.strictEqual(last(r, 1), 1);
  assert.strictEqual(r.plotValues(2).get(5), 0); // na == Direction.long is false
  assert.strictEqual(last(r, 2), 1);
  // a local declaration and a function parameter type the same way
  const q = run(V6 + E + 'f() =>\n    Direction l = Direction.short\n    l\nplot(f() == "Short" ? 1 : 0)');
  assert.strictEqual(last(q), 1);
});
test('R1.6: an enum is a type annotation for UDT fields (positional, named, default)', () => {
  const r = run(V6 + E + `
type Pos
    Direction side
    float qty = 1.0
p = Pos.new(Direction.short, 2.0)
q = Pos.new(side = Direction.long)
plot(p.side == "Short" and p.qty == 2.0 ? 1 : 0)
plot(q.side == "Long" and q.qty == 1.0 ? 1 : 0)`);
  assert.strictEqual(last(r, 0), 1);
  assert.strictEqual(last(r, 1), 1);
});
test('R1.6: an enum is a type annotation for array<Enum>', () => {
  const r = run(V6 + E + `
array<Direction> a = array.new<Direction>()
a.push(Direction.long)
a.push(Direction.short)
b = array.from<Direction>(Direction.short, Direction.long)
c = array.new<Direction>(3, Direction.long)
plot(a.size() == 2 and a.get(0) == "Long" and a.get(1) == "Short" ? 1 : 0)
plot(b.get(1) == "Long" ? 1 : 0)
plot(c.size() == 3 and c.get(2) == "Long" ? 1 : 0)
d = a.slice(1)
plot(d.get(0) == "Short" ? 1 : 0)`);
  for (let i = 0; i < 4; i++) assert.strictEqual(last(r, i), 1, 'plot ' + i);
});
test('R1.6: an enum is a type annotation for map<string, Enum> and map<Enum, float>', () => {
  const r = run(V6 + E + `
map<string, Direction> m = map.new<string, Direction>()
m.put("a", Direction.short)
map<Direction, float> w = map.new<Direction, float>()
w.put(Direction.long, 1.5)
plot(m.get("a") == "Short" ? 1 : 0)
plot(w.get(Direction.long))
plot(w.contains(Direction.short) ? 1 : 0)
plot(map.get(m, "a") == "Short" ? 1 : 0)`);
  assert.strictEqual(last(r, 0), 1);
  assert.strictEqual(last(r, 1), 1.5);
  assert.strictEqual(last(r, 2), 0);
  assert.strictEqual(last(r, 3), 1);
});
test('R1.6: an enum is a type annotation for function parameters and return types', () => {
  const r = run(V6 + E + `
f(Direction x) => x == Direction.long ? 10 : 20
g(int n) => Direction
    n > 2 ? Direction.long : Direction.short
Direction d = g(3)
plot(f(Direction.short))
plot(f(x = Direction.long))
plot(d == "Long" ? 1 : 0)
plot(g(1) == "Short" ? 1 : 0)
plot(g(5) == "Long" ? 1 : 0)
plot(g(5) != Direction.short and g(5) == Direction.long ? 1 : 0)`);
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5].map((i) => last(r, i)), [20, 10, 1, 1, 1, 1]);
});
test('R1.6: a UDT method takes an enum parameter', () => {
  const r = run(V6 + E + 'type P\n    float v\nmethod side(P p, Direction d) => d == Direction.long ? p.v : -p.v\nplot(P.new(2.0).side(Direction.short))');
  assert.strictEqual(last(r), -2);
});

// ============================================================ R1.7
test('R1.7: assigning a plain string to an Enum-typed variable is a CompileError', () => {
  compileError(V6 + E + 'Direction d = "Long"\nplot(1)', /cannot assign a string to 'd' of enum type 'Direction' — use a member such as Direction\.long/);
  compileError(V6 + E + 'var Direction d = Direction.long\nd := "Short"\nplot(1)', /cannot assign a string to 'd' of enum type 'Direction'/);
  compileError(V6 + E + 's = "Long"\nDirection d = s\nplot(1)', /cannot assign a string to 'd'/);
  compileError(V6 + E + 'string s = "Long"\nDirection d = s\nplot(1)', /cannot assign a string to 'd'/);
  compileError(V6 + E + 'Direction d = "Lo" + "ng"\nplot(1)', /cannot assign a string to 'd'/);
  compileError(V6 + E + 'Direction d = str.tostring(close)\nplot(1)', /cannot assign a string to 'd'/);
  compileError(V6 + E + 'Direction d = bar_index > 2 ? "Long" : "Short"\nplot(1)', /cannot assign a string to 'd'/);
});
test('R1.7: assigning a plain string to an enum-typed UDT field is a CompileError', () => {
  const t = 'type P\n    Direction side\n';
  compileError(V6 + E + t + 'p = P.new("Long")\nplot(1)', /cannot assign a string to field 'side' of 'P'/);
  compileError(V6 + E + t + 'p = P.new(side = "Long")\nplot(1)', /cannot assign a string to field 'side' of 'P'/);
  compileError(V6 + E + t + 'var p = P.new(Direction.long)\np.side := "Short"\nplot(1)', /cannot assign a string to field 'side' of 'P'/);
  compileError(V6 + E + t + 'p = P.new("x")\nplot(1)', /cannot assign a string to field 'side' of 'P'/);
  compileError(V6 + E + 'type P\n    Direction side = "Long"\nplot(1)', /cannot assign a string to field 'side' of 'P'/);
});
test('R1.7: assigning a plain string to an enum-typed parameter, return value or collection slot is a CompileError', () => {
  compileError(V6 + E + 'f(Direction x) => x == Direction.long ? 10 : 20\nplot(f("Long"))', /cannot assign a string to argument 'x' of 'f\(\)'/);
  compileError(V6 + E + 'f() => Direction\n    "Long"\nplot(1)', /cannot assign a string to the return value of 'f\(\)'/);
  compileError(V6 + E + 'a = array.new<Direction>()\na.push("Long")\nplot(1)', /cannot assign a string to an element of array<Direction>/);
  compileError(V6 + E + 'a = array.new<Direction>()\narray.push(a, "Long")\nplot(1)', /cannot assign a string to an element of array<Direction>/);
  compileError(V6 + E + 'a = array.new<Direction>()\na.unshift("Long")\nplot(1)', /cannot assign a string to an element of array<Direction>/);
  compileError(V6 + E + 'a = array.new<Direction>(1, Direction.long)\na.set(0, "Short")\nplot(1)', /cannot assign a string to an element of array<Direction>/);
  compileError(V6 + E + 'a = array.new<Direction>(3, "Long")\nplot(1)', /cannot assign a string to an element of array<Direction>/);
  compileError(V6 + E + 'a = array.new<Direction>(3, initial_value = "Long")\nplot(1)', /cannot assign a string to an element of array<Direction>/);
  compileError(V6 + E + 'array<Direction> a = array.new<Direction>()\na.push("Long")\nplot(1)', /cannot assign a string to an element of array<Direction>/);
  compileError(V6 + E + 'b = array.from<Direction>(Direction.short, "Long")\nplot(1)', /cannot assign a string to an element of array<Direction>/);
  compileError(V6 + E + 'b = array.from<Direction>("Long", Direction.short)\nplot(1)', /cannot assign a string to an element of array<Direction>/);
  compileError(V6 + E + 'm = map.new<string, Direction>()\nm.put("a", "Long")\nplot(1)', /cannot assign a string to a value of map<…, Direction>/);
  compileError(V6 + E + 'm = map.new<Direction, float>()\nm.put("Long", 1.0)\nplot(1)', /cannot assign a string to a key of map<Direction, …>/);
  compileError(V6 + E + 'm = map.new<string, Direction>()\nmap.put(m, "a", "Long")\nplot(1)', /cannot assign a string to a value of map<…, Direction>/);
});
test('R1.7: a member of another enum is a CompileError too; na and same-enum members are fine', () => {
  const two = E + 'enum Other\n    x = "X"\n';
  compileError(V6 + two + 'Direction d = Other.x\nplot(1)', /cannot use a member of enum 'Other' as 'd' of enum type 'Direction'/);
  compileError(V6 + two + 'a = array.new<Direction>()\na.push(Other.x)\nplot(1)', /cannot use a member of enum 'Other' as an element of array<Direction>/);
  compileError(V6 + two + 'g() => Other\n    Other.x\nDirection d = g()\nplot(1)', /cannot use a member of enum 'Other' as 'd' of enum type 'Direction'/);
  compileError(V6 + two + 'f(Direction x) => 1\nplot(f(Other.x))', /cannot use a member of enum 'Other' as argument 'x'/);
  const r = run(V6 + two + 'var Direction d = na\nd := Direction.short\nOther o = Other.x\nplot(d == "Short" and o == "X" ? 1 : 0)');
  assert.strictEqual(last(r), 1);
});
test('R1.7: an expression whose type is not known at compile time is not flagged', () => {
  // like every other annotation in this engine, an unannotated call result passes
  const r = run(V6 + E + 'Direction d = input.string("Long", "Side")\nplot(d == "Long" ? 1 : 0)');
  assert.strictEqual(last(r), 1);
});
test('R1.7: assigning a member to a string variable is fine', () => {
  const r = run(V6 + E + 'string s = Direction.long\ns := Direction.short\nt = Direction.long\nplot(s == "Short" and t == "Long" ? 1 : 0)\nplot(str.length(Direction.long))');
  assert.strictEqual(last(r, 0), 1);
  assert.strictEqual(last(r, 1), 4);
});

// ============================================================ R1.8
test('R1.8: a member is const — usable as an input default', () => {
  const a = run(V6 + E + 'Direction d = input.string(Direction.long, "Side")\nplot(d == "Long" ? 1 : 0)');
  assert.strictEqual(last(a), 1);
  assert.deepStrictEqual(a.inputSpecs().map((s) => ({ kind: s.kind, defval: s.defval, title: s.title })),
    [{ kind: 'string', defval: 'Long', title: 'Side' }]);
  const b = run(V6 + E + 'Direction d = input.string(Direction.long, "Side")\nplot(d == "Short" ? 1 : 0)', { inputs: { Side: 'Short' } });
  assert.strictEqual(last(b), 1);
  // the generic form and input.enum
  const c = run(V6 + E + 'd = input(Direction.short, "Side")\nplot(d == "Short" ? 1 : 0)');
  assert.strictEqual(last(c), 1);
  assert.strictEqual(c.inputSpecs()[0].kind, 'enum');
  const d = run(V6 + E + 'Direction d = input.enum(Direction.short, "Side")\nplot(d == "Long" ? 1 : 0)', { inputs: { Side: 'Long' } });
  assert.strictEqual(last(d), 1);
  assert.deepStrictEqual(d.inputSpecs().map((s) => ({ kind: s.kind, defval: s.defval })),
    [{ kind: 'enum', defval: 'Short' }]);
});
// (a block-form switch written inside a call's parentheses is not parsed by
// this engine — for any case value, with or without enums — so the switch
// results are read through variables)
test('R1.8: a member is const — usable as a switch case value', () => {
  const r = run(V6 + E + `
Direction d = bar_index % 2 == 0 ? Direction.long : Direction.short
r = switch d
    Direction.long => 1
    Direction.short => 2
s = switch "Short"
    Direction.long => 10
    Direction.short => 20
    => 0
t = switch d
    Direction.short => 7
    => 8
plot(r)
plot(s)
plot(t)`);
  assert.strictEqual(r.plotValues(0).get(4), 1);
  assert.strictEqual(last(r, 0), 2);
  assert.strictEqual(last(r, 1), 20);
  assert.strictEqual(r.plotValues(2).get(4), 8);
  assert.strictEqual(last(r, 2), 7);
});

// ============================================================ R1.11
test('R1.11: a member behaves as a plain string — equality, concatenation, storage, ticks, truncate', () => {
  const src = V6 + E + `
var Direction d = Direction.long
var arr = array.new<Direction>()
m = map.new<string, Direction>()
if bar_index % 3 == 0
    d := d == Direction.long ? Direction.short : Direction.long
arr.push(d)
m.put(str.tostring(bar_index % 2), d)
plot(arr.size() * (d == Direction.long ? 1 : -1))
plot(str.length(">" + arr.get(arr.size() - 1)))
plot(arr.get(arr.size() - 1) == "Short" ? 1 : 0)
plot(m.get(str.tostring(bar_index % 2)) == d ? 1 : 0)`;
  const one = run(src);
  const storm = run(src);
  tickStorm(storm, 12);
  assert.strictEqual(values(storm, 0), values(one, 0), 'tick storm == one-shot');
  assert.strictEqual(values(storm, 3), values(one, 3));
  // truncate(n) equals a from-scratch run over bars 0..n, across checkpoints
  const walk = run(src);
  for (const n of [N - 2, 33, 31, 17, 0, 20, N - 1, 5, N - 1]) {
    walk.truncate(n);
    const fresh = new ScriptRunner(compile(src), { bars: bars.slice(0, n + 1), config: cfg });
    for (let p = 0; p < 4; p++) assert.strictEqual(values(walk, p), values(fresh, p), `truncate(${n}), plot ${p}`);
  }
});

// ============================================================ library enums
const LIB = `//@version=6
library("L")
export enum Dir
    up = "Up"
    down = "Down"
type P
    Dir side
    float qty
export which(Dir d) => d == Dir.up ? 1 : 2
export pick(int n) => Dir
    n > 2 ? Dir.up : Dir.down
export make() => P.new(side = Dir.down, qty = 1.0)
`;
const libOpts = { libraries: { 'Mine/Lib/1': LIB } };
test('R1: a library exports its enums under the alias (member, type, function, UDT field)', () => {
  const r = run(`//@version=6
indicator("t")
import Mine/Lib/1 as L
plot(L.Dir.up == "Up" ? 1 : 0)
L.Dir d = L.Dir.down
plot(d == "Down" ? 1 : 0)
plot(L.which(L.Dir.up) + L.which(L.Dir.down))
L.Dir e = L.pick(3)
plot(e == "Up" ? 1 : 0)
plot(L.make().side == "Down" ? 1 : 0)`, { compileOptions: libOpts });
  assert.deepStrictEqual([0, 1, 2, 3, 4].map((i) => last(r, i)), [1, 1, 3, 1, 1]);
});
test('R1: the enum rules hold across a library import', () => {
  const head = '//@version=6\nindicator("t")\nimport Mine/Lib/1 as L\n';
  compileError(head + 'plot(L.Dir.sideways == "x" ? 1 : 0)', /enum 'Dir' has no member 'sideways' \(members: up, down\)/, libOpts);
  compileError(head + 'plot(L.which("Up"))', /cannot assign a string to argument 'd' of 'which\(\)' of enum type 'Dir'/, libOpts);
  compileError(head + 'L.Dir d = "Down"\nplot(1)', /cannot assign a string to 'd' of enum type 'Dir'/, libOpts);
  // a local enum and a library enum are separate types, whatever their names
  compileError(head + 'Direction d = Direction.up\n' + E + 'plot(1)', /enum 'Direction' has no member 'up'/, libOpts);
  compileError(head + 'plot(L.Dir.long == "x" ? 1 : 0)', /enum 'Dir' has no member 'long' \(members: up, down\)/, libOpts);
  compileError(head + 'Direction d = L.Dir.up\n' + E + 'plot(1)', /cannot use a member of enum 'Dir' as 'd' of enum type 'Direction'/, libOpts);
  compileError(head + 'L.Dir d = Direction.long\n' + E + 'plot(1)', /cannot use a member of enum 'Direction' as 'd' of enum type 'Dir'/, libOpts);
  const ok = run(head + E + 'plot(Direction.long == "Long" and L.Dir.up == "Up" ? 1 : 0)', { compileOptions: libOpts });
  assert.strictEqual(last(ok), 1);
  // a library enum is exported without `export` too, as its types are
  const plain = run(head + 'plot(L.Dir.a == "A" ? 1 : 0)', {
    compileOptions: { libraries: { 'Mine/Lib/1': '//@version=6\nlibrary("L")\nenum Dir\n    a = "A"\n' } } });
  assert.strictEqual(last(plain), 1);
  compileError('//@version=6\nindicator("t")\nimport Bad/Lib/1 as B\nplot(1)', /enum 'Inner': member 'b' has no value/,
    { libraries: { 'Bad/Lib/1': '//@version=6\nlibrary("B")\nexport enum Inner\n    a = "A"\n    b\n' } });
  compileError('//@version=6\nindicator("t")\nimport Bad/Lib/1 as B\nplot(1)', /enum 'Inner': duplicate value "V"/,
    { libraries: { 'Bad/Lib/1': '//@version=6\nlibrary("B")\nexport enum Inner\n    a = "V"\n    b = "V"\n' } });
});

// ============================================================ R2.1, R2.8
test('R2.1: runtime.log / runtime.warning take exactly one argument; none is a CompileError', () => {
  compileError(V6 + 'runtime.log()\nplot(1)', /'runtime\.log' expects at least 1 arguments/);
  compileError(V6 + 'runtime.warning()\nplot(1)', /'runtime\.warning' expects at least 1 arguments/);
  compileError(V6 + 'runtime.log(1, 2)\nplot(1)', /Too many arguments for 'runtime\.log'/);
  compileError(V6 + 'runtime.warning("a", "b")\nplot(1)', /Too many arguments for 'runtime\.warning'/);
});
test('R2.1: the argument is coerced to a string the way str.tostring does', () => {
  const exprs = ['1.5', '2', 'true', 'false', 'na', 'close', '"s"', 'bar_index', '1e21', '0.1 + 0.2', 'color.red'];
  // pinned formats of this engine's str.tostring (null = taken from the reference run below)
  const pinned = ['1.5', '2', 'true', 'false', 'NaN', null, 's', String(N - 1), '1e+21', '0.30000000000000004', '4294901760'];
  const logged = run(V6 + exprs.map((x, i) => (i % 2 ? 'runtime.warning' : 'runtime.log') + '(' + x + ')').join('\n') + '\nplot(1)');
  const viaTostring = run(V6 + exprs.map((x) => 'runtime.log(str.tostring(' + x + '))').join('\n') + '\nplot(1)');
  const L = logged.logs();
  const T = viaTostring.logs();
  assert.strictEqual(L.length, exprs.length * N, 'one record per call, per bar');
  const mine = L.slice(-exprs.length); // the last bar's records
  const ref = T.slice(-exprs.length);
  exprs.forEach((x, i) => {
    assert.strictEqual(mine[i].message, ref[i].message, `runtime.log(${x}) === runtime.log(str.tostring(${x}))`);
    assert.strictEqual(mine[i].level, i % 2 ? 'warning' : 'log');
    assert.strictEqual(mine[i].bar, N - 1);
    if (pinned[i] !== null) assert.strictEqual(mine[i].message, pinned[i], `runtime.log(${x})`);
  });
  assert.strictEqual(mine[5].message, String(bars[N - 1].close), 'runtime.log(close)');
  // a named `message =` argument is the same call
  const named = run(V6 + 'runtime.log(message = 1.5)\nruntime.warning(message = "w")\nplot(1)');
  assert.deepStrictEqual(named.logs().slice(-2), [
    { level: 'log', message: '1.5', bar: N - 1, time: bars[N - 1].time },
    { level: 'warning', message: 'w', bar: N - 1, time: bars[N - 1].time }]);
});
test('R2.8: runtime.error still aborts the study and sets runner.error()', () => {
  const r = new ScriptRunner(compile(V6 + 'runtime.log("before")\nif bar_index == 10\n    runtime.error("boom")\nplot(1)'), { bars: bars.slice(), config: cfg });
  const err = r.error();
  assert.ok(err && /boom/.test(err.message), 'runner.error() is set');
  assert.strictEqual(err.barIndex, 10);
  const before = JSON.stringify(r.logs());
  tickStorm(r, 3);
  assert.strictEqual(JSON.stringify(r.logs()), before, 'a stopped study does not run again');
  // the records of the executions before the failing one stay readable
  assert.deepStrictEqual(r.logs().map((l) => [l.bar, l.message]), [[0, 'before'], [1, 'before'], [2, 'before'], [3, 'before'], [4, 'before'], [5, 'before'], [6, 'before'], [7, 'before'], [8, 'before'], [9, 'before'], [10, 'before']]);
});

// ============================================================ R2.2, R2.5
test('R2.2, R2.5: both calls are non-fatal and change no output; they add no output', () => {
  const body = 'plot(close)\nplot(ta.sma(close, 5), "s")\nplotshape(close > open, style = shape.triangleup)\nhline(100)\n';
  const quiet = run(V6 + body);
  const noisy = run(V6 + 'runtime.log("x " + str.tostring(close))\nruntime.warning(bar_index)\n' + body);
  assert.strictEqual(noisy.logs().length, 2 * N);
  assert.strictEqual(noisy.outputs().length, quiet.outputs().length);
  assert.deepStrictEqual(noisy.outputs().map((o) => o.kind), quiet.outputs().map((o) => o.kind));
  assert.strictEqual(JSON.stringify(noisy.outputsSnapshot()), JSON.stringify(quiet.outputsSnapshot()));
  // every output is unchanged on every bar, through a tick storm as well
  tickStorm(quiet, 6);
  tickStorm(noisy, 6);
  assert.strictEqual(JSON.stringify(noisy.outputsSnapshot()), JSON.stringify(quiet.outputsSnapshot()));
});

// ============================================================ R2.3, R2.4, R2.7
test('R2.3: logs() returns { level, message, bar, time } records, oldest first, in bar order', () => {
  const r = run(V6 + 'if bar_index % 2 == 0\n    runtime.log("L" + str.tostring(bar_index))\nelse\n    runtime.warning("W" + str.tostring(bar_index))\nplot(1)');
  const L = r.logs();
  assert.ok(Array.isArray(L));
  assert.strictEqual(L.length, N);
  assert.deepStrictEqual(Object.keys(L[0]).sort(), ['bar', 'level', 'message', 'time']);
  L.forEach((l, i) => {
    assert.strictEqual(l.bar, i, 'bar is the index the call ran on');
    assert.strictEqual(l.time, bars[i].time, 'time is that bar\'s time');
    assert.strictEqual(l.level, i % 2 === 0 ? 'log' : 'warning');
    assert.strictEqual(l.message, (i % 2 === 0 ? 'L' : 'W') + i);
  });
  // several records of one bar keep their call order: condition, then loop
  const q = run(V6 + 'if bar_index > 37\n    runtime.log("first")\n    for i = 0 to 2\n        runtime.warning("i" + str.tostring(i))\nplot(1)');
  assert.deepStrictEqual(q.logs().map((l) => l.bar + ':' + l.level + ':' + l.message), [
    '38:log:first', '38:warning:i0', '38:warning:i1', '38:warning:i2',
    '39:log:first', '39:warning:i0', '39:warning:i1', '39:warning:i2']);
  // nothing was logged: an empty array, still a fresh copy each time
  const e = run(V6 + 'plot(1)');
  assert.deepStrictEqual(e.logs(), []);
  assert.notStrictEqual(e.logs(), e.logs());
});
test('R2.4: at most 1000 records are kept per runner — the most recent ones', () => {
  assert.strictEqual(LOG_LIMIT, 1000);
  const big = randomWalk({ count: 1500, seed: 3, start: 100, vol: 1, t0: 1700006400, step: 3600 });
  const src = V6 + 'runtime.log(str.tostring(bar_index))\nplot(1)';
  const r = new ScriptRunner(compile(src), { bars: big, config: cfg });
  const L = r.logs();
  assert.strictEqual(L.length, 1000);
  assert.strictEqual(L[0].bar, 500);
  assert.strictEqual(L[0].message, '500');
  assert.strictEqual(L[999].bar, 1499);
  assert.strictEqual(L[999].time, big[1499].time);
  // a tick storm on the capped log leaves exactly the same 1000 records
  const before = JSON.stringify(L);
  tickStorm(r, 6, big[1499]);
  assert.strictEqual(JSON.stringify(r.logs()), before);
  // several calls per bar: the cap counts records, not bars. 4500 records,
  // the last 1000 kept: from the third record of bar 1166 on
  const s = new ScriptRunner(compile(V6 + 'runtime.log("a")\nruntime.log("b")\nruntime.log("c")\nplot(1)'), { bars: big, config: cfg });
  assert.strictEqual(s.logs().length, 1000);
  assert.strictEqual(s.logs()[0].bar, 1166);
  assert.deepStrictEqual(s.logs().slice(0, 3).map((l) => l.message), ['c', 'a', 'b']);
});
test('R2.7: logs() returns copies — changing the array or its records does not reach the engine', () => {
  const r = run(V6 + 'runtime.log("a")\nruntime.warning("b")\nplot(1)');
  const a = r.logs();
  a.push({ level: 'log', message: 'zzz', bar: -1, time: -1 });
  a[0].message = 'changed';
  a[1].level = 'log';
  a.length = 0;
  const b = r.logs();
  assert.strictEqual(b.length, 2 * N);
  assert.deepStrictEqual(b.slice(0, 2).map((l) => [l.level, l.message, l.bar]), [['log', 'a', 0], ['warning', 'b', 0]]);
  assert.notStrictEqual(b[0], a[0]);
  // the host's own objects never enter the engine: records are built from values
  b.forEach((l) => { l.bar = 99; });
  assert.strictEqual(r.logs()[0].bar, 0);
});

// ============================================================ R2.6
test('R2.6: K ticks on the forming bar leave the last execution\'s records — no duplicates, no growth', () => {
  const r = run(V6 + 'runtime.log("v" + str.tostring(close))\nruntime.warning("w" + str.tostring(close))\nplot(close)');
  const bar = bars[N - 1];
  for (let k = 1; k <= 12; k++) {
    r.onTick({ ...bar, close: bar.close + k * 0.1 });
    const L = r.logs();
    const mine = L.filter((l) => l.bar === N - 1);
    assert.strictEqual(L.length, 2 * N, 'total after tick ' + k);
    assert.strictEqual(mine.length, 2, 'records of the forming bar after tick ' + k);
    assert.deepStrictEqual(mine.map((l) => l.message), ['v' + String(bar.close + k * 0.1), 'w' + String(bar.close + k * 0.1)]);
    assert.ok(L.every((l, i) => i === 0 || l.bar >= L[i - 1].bar), 'bar order');
  }
  // the record of a rolled-back execution is gone for good: the original data back
  r.onTick({ ...bar });
  const L = r.logs();
  assert.strictEqual(L.length, 2 * N);
  assert.deepStrictEqual(L.slice(-2).map((l) => l.message), ['v' + String(bar.close), 'w' + String(bar.close)]);
});
test('R2.6: the tick contract holds when the log is conditional and the calls sit in a loop', () => {
  const r = run(V6 + 'if close > open\n    runtime.log("up " + str.tostring(bar_index))\nfor i = 0 to bar_index % 4\n    runtime.warning("i" + str.tostring(i))\nplot(1)');
  const bar = bars[N - 1];
  for (let k = 1; k <= 10; k++) {
    r.onTick({ ...bar, close: bar.open + k * 0.05 }); // up bars: 1 log + 4 warnings (`to 3` runs i = 0..3)
    const mine = r.logs().filter((l) => l.bar === N - 1);
    assert.strictEqual(mine.length, 5, 'tick ' + k);
    assert.deepStrictEqual(mine.map((l) => l.message), ['up 39', 'i0', 'i1', 'i2', 'i3']);
  }
});
test('R2.6: a record of an execution rolled back by calc_on_order_fills is discarded', () => {
  const r = new ScriptRunner(compile(`//@version=6
strategy("s", calc_on_order_fills = true)
runtime.log("run " + str.tostring(bar_index))
if bar_index == 5
    strategy.entry("e", strategy.long)
plot(close)`), { bars: bars.slice(), config: cfg });
  assert.ok(!r.error(), r.error() && r.error().message);
  assert.strictEqual(r.logs().length, N, 'one record per bar, whatever executions a bar took');
  assert.deepStrictEqual(r.logs().map((l) => l.bar), bars.map((b, i) => i));
});
test('R2.6: records survive ticks and follow truncate(n) like every other state', () => {
  const src = V6 + 'runtime.log("b" + str.tostring(bar_index))\nruntime.warning("w" + str.tostring(bar_index))\nplot(close)';
  const r = run(src);
  tickStorm(r, 5);
  const fresh = (n) => new ScriptRunner(compile(src), { bars: bars.slice(0, n + 1), config: cfg }).logs();
  // backward and forward, across the checkpoint cadence (every 32 bars) and without checkpoints
  for (const ck of [undefined, 1e9]) {
    const w = new ScriptRunner(compile(src), { bars: bars.slice(), config: { ...cfg, checkpointEvery: ck } });
    for (const n of [N - 2, 33, 32, 31, 17, 0, 20, N - 1, 8, N - 1]) {
      w.truncate(n);
      assert.deepStrictEqual(w.logs(), fresh(n), `truncate(${n}), checkpoints ${ck === undefined ? 'on' : 'off'}`);
    }
  }
  r.truncate(-1);
  assert.deepStrictEqual(r.logs(), []);
  r.truncate(N - 1);
  assert.deepStrictEqual(r.logs(), fresh(N - 1));
  // a full recalculation rebuilds the log from scratch
  r.setInputs({});
  assert.deepStrictEqual(r.logs(), fresh(N - 1));
});
test('R2.6: a capped log follows truncate too — the cut and the re-advance equal from-scratch runs', () => {
  const big = randomWalk({ count: 1500, seed: 3, start: 100, vol: 1, t0: 1700006400, step: 3600 });
  const src = V6 + 'runtime.log(str.tostring(bar_index) + ":" + str.tostring(close))\nplot(1)';
  const fresh = (n) => new ScriptRunner(compile(src), { bars: big.slice(0, n + 1), config: cfg }).logs();
  const r = new ScriptRunner(compile(src), { bars: big, config: cfg });
  for (const n of [1497, 1200, 1001, 1000, 999, 998, 900, 1499]) {
    r.truncate(n);
    assert.deepStrictEqual(r.logs(), fresh(n), 'truncate(' + n + ') on a capped log');
  }
});
test('R2.6: a call inside request.security belongs to the chart bar', () => {
  const r = new ScriptRunner(compile(`//@version=6
indicator("t")
x = request.security(syminfo.tickerid, "60", [close, runtime.log("sec " + str.tostring(close))][0])
plot(x)`), { bars: bars.slice(), config: cfg });
  assert.ok(!r.error(), r.error() && r.error().message);
  const L = r.logs();
  assert.strictEqual(L.length, N);
  L.forEach((l, i) => {
    assert.strictEqual(l.bar, i);
    assert.strictEqual(l.time, bars[i].time);
    assert.strictEqual(l.message, 'sec ' + String(bars[i].close));
  });
  tickStorm(r, 4);
  assert.strictEqual(r.logs().length, N);
});
test('R2: runtime.log inside a library function records through the runner', () => {
  const r = run('//@version=6\nindicator("t")\nimport Mine/Lib/1 as L\nplot(L.noisy(2))', {
    compileOptions: { libraries: { 'Mine/Lib/1': '//@version=6\nlibrary("L")\nexport noisy(int x) =>\n    runtime.log("lib " + str.tostring(x))\n    x\n' } } });
  assert.strictEqual(last(r), 2);
  assert.strictEqual(r.logs().length, N);
  assert.deepStrictEqual(r.logs().slice(-1).map((l) => [l.bar, l.message]), [[N - 1, 'lib 2']]);
});

// ============================================================ R3
const CH = { chart: { leftVisibleBarTime: 1700006400000, rightVisibleBarTime: 1700020800000 } };
const chartSrc = '//@version=5\nindicator("t")\nplot(chart.left_visible_bar_time)\nplot(chart.right_visible_bar_time)';
test('R3.1, R3.2: config.chart feeds chart.left/right_visible_bar_time (epoch milliseconds)', () => {
  const r = run(chartSrc, { config: CH });
  assert.strictEqual(last(r, 0), 1700006400000);
  assert.strictEqual(last(r, 1), 1700020800000);
  assert.strictEqual(r.plotValues(0).get(0), 1700006400000);
  // the values pass through every host entry point
  const s = new ScriptRunner(compile(chartSrc), { bars: bars.slice(), config: cfg });
  s.setConfig({ chart: { leftVisibleBarTime: 5, rightVisibleBarTime: 9 } });
  assert.strictEqual(last(s, 0), 5);
  assert.strictEqual(last(s, 1), 9);
  const t = new ScriptRunner(compile(chartSrc), { bars: bars.slice(), config: cfg });
  t.runtime().config.chart = { leftVisibleBarTime: 7, rightVisibleBarTime: 11 };
  t.recalcAll();
  assert.strictEqual(last(t, 0), 7);
  assert.strictEqual(last(t, 1), 11);
});
test('R3.3: without a feed both are na — never an invented value', () => {
  const r = run(chartSrc);
  assert.ok(Number.isNaN(last(r, 0)) && Number.isNaN(last(r, 1)));
  assert.ok(Array.from(r.plotValues(0).toArray()).every(Number.isNaN));
  for (const config of [{ chart: {} }, { chart: { leftVisibleBarTime: 'x', rightVisibleBarTime: null } },
    { chart: { leftVisibleBarTime: NaN } }, { chart: null }, { leftVisibleBarTime: 1 }]) {
    const q = run(chartSrc, { config });
    assert.ok(Number.isNaN(last(q, 1)), 'right is na for ' + JSON.stringify(config));
  }
  const half = run(chartSrc, { config: { chart: { leftVisibleBarTime: 5 } } });
  assert.strictEqual(last(half, 0), 5);
  assert.ok(Number.isNaN(last(half, 1)), 'one side only: the other stays na');
});
test('R3.4: the values are read at bar execution — a tick after a range change re-executes on them', () => {
  const r = new ScriptRunner(compile(chartSrc + '\nplot(barstate.isnew ? 1 : 0)'), { bars: bars.slice(), config: { ...cfg, ...CH } });
  const hist = values(r, 0);
  r.runtime().config.chart = { leftVisibleBarTime: 7, rightVisibleBarTime: 9 }; // no recalculation
  assert.strictEqual(last(r, 0), 1700006400000, 'nothing ran yet');
  tickStorm(r, 1);
  assert.strictEqual(last(r, 0), 7);
  assert.strictEqual(last(r, 1), 9);
  assert.strictEqual(r.plotValues(0).get(N - 2), 1700006400000, 'history is untouched');
  assert.strictEqual(values(r, 0).split(',').slice(0, -1).join(), hist.split(',').slice(0, -1).join());
  // setConfig() recalculates everything against the new range
  r.setConfig({ chart: { leftVisibleBarTime: 11, rightVisibleBarTime: 13 } });
  assert.deepStrictEqual([r.plotValues(0).get(0), last(r, 0), last(r, 1)], [11, 11, 13]);
});
test('R3: the chart feed keeps the streaming invariant (ticks, truncate)', () => {
  const src = '//@version=5\nindicator("t")\nplot(chart.left_visible_bar_time + chart.right_visible_bar_time + bar_index)';
  const one = run(src, { config: CH });
  const r = run(src, { config: CH });
  tickStorm(r, 7);
  assert.strictEqual(values(r), values(one), 'tick storm == one-shot');
  for (const n of [33, 31, 12, N - 1]) {
    r.truncate(n);
    const fresh = run(src, { bars: bars.slice(0, n + 1), config: CH });
    assert.strictEqual(values(r), values(fresh), 'truncate(' + n + ') == from-scratch');
  }
});
test('R3: the older config.visibleRange feed keeps working; config.chart wins', () => {
  const legacy = run(chartSrc, { config: { visibleRange: { from: 100, to: 200 } } });
  assert.strictEqual(last(legacy, 0), 100);
  assert.strictEqual(last(legacy, 1), 200);
  const both = run(chartSrc, { config: { ...CH, visibleRange: { from: 100, to: 200 } } });
  assert.strictEqual(last(both, 0), 1700006400000);
  assert.strictEqual(last(both, 1), 1700020800000);
});

// ============================================================ found on the way
test('map.* in method-call form dispatches to map.* (m.get reached array.get and threw)', () => {
  const r = run(V6 + `
var m = map.new<string, float>()
m.put("a", 1.5)
m.put("b", 2.5)
k = m.keys()
v = m.values()
plot(m.get("a") + m.size() + (m.contains("a") ? 10 : 0) + k.size() + v.size())
m.remove("a")
plot(m.size())
plot(m.get("zz"))
c = m.copy()
m.clear()
plot(c.size() + m.size())`);
  assert.strictEqual(last(r, 0), 1.5 + 2 + 10 + 2 + 2);
  assert.strictEqual(last(r, 1), 1);
  assert.ok(Number.isNaN(r.plotValues(2).get(N - 1)));
  assert.strictEqual(last(r, 3), 1);
  const src = V6 + 'var m = map.new<string, float>()\nm.put(str.tostring(bar_index % 3), close)\nplot(m.size() * 1000 + m.get("0"))';
  const one = run(src);
  const storm = run(src);
  tickStorm(storm, 6);
  assert.strictEqual(values(storm), values(one), 'tick storm == one-shot');
});
