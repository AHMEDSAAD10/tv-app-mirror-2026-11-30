// Pine parser: token stream -> AST.
//
// Statement forms:
//   [var|varip] [type] name = expr | name := expr | name += expr
//   [a, b] = tupleCall(...)                       (tuple destructuring)
//   name(params) => expr | indented block         (function declaration)
//   method name(recvType this, params) => ...     (method declaration)
//   export name(params) => ...                    (library export)
//   import path/with/version [as alias]           (library import)
//   type Name / field decls                       (user-defined type block)
//   if cond / else if / else                      (blocks or expressions)
//   for i = a to b [by c] | for x in coll | for [i, x] in coll
//   while cond
//   switch [subject] with `=>` arms
//   break / continue
//   obj.field := expr | obj.field += expr         (field assignment, D2.6)
// Expression precedence (low -> high): ?: , or, and, comparisons, + -, * / %,
// unary (- / not), postfix ([], .member, call), primary.

import { LexError } from './lexer.js';

export class ParseError extends Error {
  constructor(msg, tok) {
    super(`${msg} (line ${tok ? tok.line : '?'}, col ${tok ? tok.col : '?'})`);
    this.line = tok ? tok.line : undefined;
  }
}

const TYPE_KEYWORDS = new Set(['int', 'float', 'bool', 'string', 'color', 'line', 'label',
  'box', 'table', 'plot', 'hline', 'linefill', 'polyline', 'chart.point', 'array', 'matrix', 'map']);

export function parse(tokens, meta) {
  const p = new Parser(tokens, meta || {});
  return p.parseProgram();
}

class Parser {
  constructor(tokens, meta) {
    this.toks = tokens;
    this.i = 0;
    this.meta = meta;
  }
  peek(k = 0) { return this.toks[Math.min(this.i + k, this.toks.length - 1)]; }
  next() { const t = this.toks[this.i]; if (t.t !== 'eof') this.i++; return t; }
  at(t, v) { const x = this.peek(); return x.t === t && (v === undefined || x.v === v); }
  atOp(v) { return this.at('op', v); }
  atKw(v) { return this.at('id', v); }
  eat(t, v) { if (this.at(t, v)) return this.next(); return null; }
  expect(t, v) {
    const x = this.eat(t, v);
    if (!x) throw new ParseError(`Expected ${v || t} but found '${this.peek().v}'`, this.peek());
    return x;
  }
  expectKw(v) {
    const x = this.eat('id', v);
    if (!x) throw new ParseError(`Expected '${v}' but found '${this.peek().v}'`, this.peek());
    return x;
  }
  skipNl() { while (this.at('nl')) this.next(); }

  parseProgram() {
    const body = [];
    let decl = null;
    this.skipNl();
    // @version / annotation comments are gone; the first statements may be
    // indicator()/strategy()/study() — keep them as expression statements.
    while (!this.at('eof')) {
      const stmt = this.parseStatement();
      if (stmt) body.push(stmt);
      // Pine also allows several statements on one line, separated by commas:
      //   a = input.int(7), b = input.int(14)
      if (this.atOp(',')) { this.next(); continue; }
      this.skipNl();
    }
    // pull out the declaration call (indicator/strategy/study/library)
    for (const s of body) {
      if (s.type === 'ExprStmt' && s.expr.type === 'Call') {
        const n = dottedName(s.expr.callee);
        if (n === 'indicator' || n === 'strategy' || n === 'study' || n === 'library') decl = s.expr;
      }
    }
    return { type: 'Program', version: this.meta.version || null, decl, body, line: 1 };
  }

  parseStatement() {
    const t = this.peek();
    if (t.t === 'id') {
      switch (t.v) {
        case 'if': return this.parseIf();
        case 'for': return this.parseFor();
        case 'while': return this.parseWhile();
        case 'switch': return this.parseSwitch();
        case 'break': this.next(); return { type: 'Break', line: t.line };
        case 'continue': this.next(); return { type: 'Continue', line: t.line };
        case 'var': case 'varip': return this.parseVarDecl(t.v);
        case 'else': throw new ParseError("'else' without matching 'if'", t);
        case 'import': if (this.isImportDecl()) return this.parseImport();
          break; // not an import declaration — fall through to expression paths
        case 'type': if (this.isTypeDecl()) return this.parseTypeDecl();
          break;
        case 'enum': if (this.isTypeDecl()) return this.parseEnumDecl();
          break;
        case 'method': if (this.isFuncDecl(1)) return this.parseFuncDecl(null, true);
          break;
        case 'export':
          if (this.peek(1).t === 'id' && this.peek(1).v === 'method' && this.isFuncDecl(2)) return this.parseFuncDecl(null, true, true);
          if (this.peek(1).t === 'id' && this.peek(1).v === 'enum' && this.isTypeDecl(1)) return this.parseEnumDecl(true);
          if (this.isFuncDecl(1)) return this.parseFuncDecl(null, false, true);
          break;
      }
      // function declaration?  name( ... ) =>
      if (this.isFuncDecl()) return this.parseFuncDecl();
      // type annotation?  `int x = 5` / `array<float> a = ...`
      if (this.isTypeAnnotation()) return this.parseVarDecl(null, this.parseTypeName());
      // plain decl / assignment / expression statement
      return this.parseSimpleStatement();
    }
    if (t.t === 'op' && (t.v === '+' || t.v === '-' || t.v === 'not')) {
      return { type: 'ExprStmt', expr: this.parseExpression(), line: t.line };
    }
    if (t.t === 'num' || t.t === 'str' || t.t === 'color' || t.v === '(' || t.v === '[') {
      return this.parseSimpleStatement();
    }
    throw new ParseError(`Unexpected token '${t.v}'`, t);
  }

  isFuncDecl(skip) {
    // IDENT ( ... ) =>    — lookahead across the argument parens.
    // `skip` advances past that many leading keyword tokens (method/export).
    let j = skip || 0;
    if (this.peek(j).t !== 'id') return false;
    if (this.peek(j + 1).t !== 'op' || this.peek(j + 1).v !== '(') return false;
    let d = 0;
    j = j + 1;
    for (;;) {
      const x = this.peek(j);
      if (x.t === 'eof') return false;
      if (x.t === 'op' && (x.v === '(' || x.v === '[')) d++;
      else if (x.t === 'op' && (x.v === ')' || x.v === ']')) {
        d--;
        if (d === 0) {
          const nx = this.peek(j + 1);
          return nx.t === 'op' && nx.v === '=>';
        }
      } else if (d === 0 && x.t === 'nl') return false;
      j++;
    }
  }

  // import path/with/version [as alias]   — the path is id (/ (id|num))+
  isImportDecl() {
    if (this.peek(1).t !== 'id') return false;
    if (!(this.peek(2).t === 'op' && this.peek(2).v === '/')) return false;
    // the segment after the slash must be id or num — `a / b` division is an
    // expression statement, not an import
    const seg = this.peek(3);
    return seg.t === 'id' || seg.t === 'num';
  }

  parseImport() {
    const t = this.expect('id'); // 'import'
    const parts = [this.expect('id').v];
    while (this.atOp('/')) {
      this.next();
      const seg = this.next();
      if (seg.t !== 'id' && seg.t !== 'num') throw new ParseError(`Expected a library path segment but found '${seg.v}'`, seg);
      parts.push(String(seg.v));
    }
    let alias = null;
    if (this.at('id', 'as')) { this.next(); alias = this.expect('id').v; }
    return { type: 'Import', path: parts.join('/'), alias, line: t.line };
  }

  // type Name  NEWLINE INDENT field decls DEDENT      (also: enum Name …)
  // skip = leading keyword tokens to step over (`export`)
  isTypeDecl(skip = 0) {
    if (this.peek(1 + skip).t !== 'id') return false;
    const after = this.peek(2 + skip);
    return after.t === 'nl' || after.t === 'indent';
  }

  parseTypeDecl() {
    const t = this.expect('id'); // 'type'
    const name = this.expect('id').v;
    const fields = [];
    this.skipNl();
    this.expect('indent');
    this.skipNl();
    while (!this.at('dedent') && !this.at('eof')) {
      const vtype = this.isTypeAnnotation() ? this.parseTypeName() : null;
      const fname = this.expect('id').v;
      let def = null;
      if (this.atOp('=')) { this.next(); def = this.parseExpression(); }
      fields.push({ name: fname, vtype, def });
      this.skipNl();
    }
    this.expect('dedent');
    if (!fields.length) throw new ParseError(`type '${name}' has no fields`, t);
    return { type: 'TypeDecl', name, fields, line: t.line };
  }

  // enum Name  NEWLINE INDENT  member = "title" … DEDENT      (Pine v6)
  // A member is parsed as `name [= expression]`; the compiler validates the
  // value (const string, unique name, unique value), so every rule violation
  // is a CompileError rather than a parse failure (round 8, R1). A name with
  // no indented block is an enum without members — also the compiler's call.
  parseEnumDecl(isExport = false) {
    if (isExport) this.next(); // 'export' (library)
    const t = this.expect('id'); // 'enum'
    const name = this.expect('id').v;
    const members = [];
    this.skipNl();
    if (this.at('indent')) {
      this.next();
      this.skipNl();
      while (!this.at('dedent') && !this.at('eof')) {
        const mt = this.expect('id');
        let value = null;
        if (this.atOp('=')) { this.next(); value = this.parseExpression(); }
        members.push({ name: mt.v, value, line: mt.line });
        this.skipNl();
      }
      this.expect('dedent');
    }
    return { type: 'EnumDecl', name, members, isExport: !!isExport, line: t.line };
  }

  atQualifier() {
    const t = this.peek();
    return t.t === 'id' && (t.v === 'simple' || t.v === 'series' || t.v === 'const' || t.v === 'input');
  }

  isTypeAnnotation() {
    let j = 0;
    // optional leading qualifiers: `series float x`, `simple string s`, …
    while (this.peek(j).t === 'id' && (this.peek(j).v === 'simple' || this.peek(j).v === 'series' || this.peek(j).v === 'const' || this.peek(j).v === 'input')) j++;
    const t = this.peek(j);
    if (t.t !== 'id') return false;
    if (TYPE_KEYWORDS.has(t.v)) {
      let k = j + 1;
      if (this.peek(k).t === 'op' && this.peek(k).v === '<') { // array<...> etc
        let d = 0;
        for (;;) {
          const x = this.peek(k);
          if (x.t === 'eof') return false;
          if (x.t === 'op' && x.v === '<') d++;
          else if (x.t === 'op' && x.v === '>') { d--; if (d === 0) { k++; break; } }
          k++;
        }
      }
      const after = this.peek(k);
      return after.t === 'id'; // `int x …`
    }
    // `Foo[] x` — v5 bracket array form of array<Foo>
    if (this.peek(j + 1).t === 'op' && this.peek(j + 1).v === '[' && this.peek(j + 2).t === 'op' && this.peek(j + 2).v === ']') {
      return this.peek(j + 3).t === 'id';
    }
    // user-defined type: `Foo x` (two identifiers in a row — a type
    // annotation, never a valid expression sequence), or a qualified
    // `lib.Type name` / `lib.Type[] name` / `chart.point name`
    if (this.peek(j + 1).t === 'op' && this.peek(j + 1).v === '.' && this.peek(j + 2).t === 'id') {
      if (this.peek(j + 3).t === 'op' && this.peek(j + 3).v === '[' && this.peek(j + 4).t === 'op' && this.peek(j + 4).v === ']') {
        return this.peek(j + 5).t === 'id'; // `lib.Type[] name …`
      }
      return this.peek(j + 3).t === 'id'; // `lib.Type name …`
    }
    if (this.peek(j + 1).t === 'id') return true; // `Foo x …`
    return false;
  }

  parseTypeName() {
    while (this.atQualifier()) this.next(); // discarded — advisory only
    const t = this.expect('id');
    let name = t.v;
    // qualified type name (library import alias)
    if (this.atOp('.') && this.peek(1).t === 'id') {
      this.next();
      name += '.' + this.expect('id').v;
    }
    // v5 bracket array form: Foo[] == array<Foo>
    if (this.atOp('[') && this.peek(1).t === 'op' && this.peek(1).v === ']') {
      this.next();
      this.next();
      name = 'array<' + name + '>';
    }
    if (this.atOp('<')) {
      this.next();
      name += '<';
      for (;;) {
        name += this.parseTypeName(); // nested generics: matrix<array<float>>
        if (this.atOp(',')) { this.next(); name += ','; continue; }
        if (this.atOp('>')) { this.next(); name += '>'; break; }
        throw new ParseError("Expected '>' in type", this.peek());
      }
    }
    return name;
  }

  parseVarDecl(kind, vtype) {
    if (kind) this.next(); // var / varip
    if (!vtype && this.isTypeAnnotation()) vtype = this.parseTypeName();
    const name = this.expect('id').v;
    let value = null;
    if (this.atOp('=') || this.atOp(':=')) { this.next(); value = this.parseExpression(); }
    else if (this.atOp('+=') || this.atOp('-=') || this.atOp('*=') || this.atOp('/=') || this.atOp('%=')) {
      const op = this.next().v;
      value = { type: 'Binary', op: op[0], l: { type: 'Ident', name, line: name.line }, r: this.parseExpression() };
    }
    return { type: 'VarDecl', kind: kind || null, vtype: vtype || null, name, value, line: this.peek().line };
  }

  parseSimpleStatement() {
    const start = this.peek();
    // tuple destructuring:  [a, b] = expr
    if (this.atOp('[')) {
      const save = this.i;
      const names = this.tryParseTupleNames();
      if (names && this.atOp('=')) {
        this.next();
        const value = this.parseExpression();
        return { type: 'VarDecl', kind: null, vtype: null, tupleNames: names, name: null, value, line: start.line };
      }
      this.i = save;
      return { type: 'ExprStmt', expr: this.parseExpression(), line: start.line };
    }
    const expr = this.parseExpression();
    // assignment?
    if (expr.type === 'Ident' && (this.atOp(':=') || this.atOp('=') || this.atOp('+=') || this.atOp('-=') || this.atOp('*=') || this.atOp('/=') || this.atOp('%='))) {
      const opTok = this.next();
      const rhs = this.parseExpression();
      if (opTok.v === '=' ) {
        return { type: 'VarDecl', kind: null, vtype: null, name: expr.name, value: rhs, line: start.line };
      }
      const realOp = opTok.v === ':=' ? null : opTok.v[0];
      return { type: 'Assign', name: expr.name, op: realOp, value: rhs, line: start.line };
    }
    // field assignment: obj.field := v | obj.field += v (D2.6) — only when
    // the base is not a known namespace root (ta., math., …)
    if (expr.type === 'Member' && !this.looksLikeNamespace(expr)
        && (this.atOp(':=') || this.atOp('+=') || this.atOp('-=') || this.atOp('*=') || this.atOp('/=') || this.atOp('%='))) {
      const opTok = this.next();
      const rhs = this.parseExpression();
      const realOp = opTok.v === ':=' ? null : opTok.v[0];
      return { type: 'FieldAssign', obj: expr.obj, name: expr.name, op: realOp, value: rhs, line: start.line };
    }
    return { type: 'ExprStmt', expr, line: start.line };
  }

  // `a.b := ...` is a field assignment unless `a` is a known namespace root
  // (ta., math., …) — those never have assignable members. Decided by the
  // compiler, not the parser; here only the token shape matters: an Ident
  // base with a single member level and an assignment operator behind it.
  looksLikeNamespace(expr) {
    const root = dottedName(expr);
    if (!root) return false;
    const first = root.split('.')[0];
    return ['ta', 'math', 'str', 'array', 'matrix', 'map', 'color', 'input', 'request',
      'plot', 'hline', 'fill', 'bgcolor', 'barcolor', 'alertcondition', 'alert', 'strategy',
      'barstate', 'syminfo', 'timeframe', 'session', 'barmerge', 'format', 'display',
      'shape', 'location', 'size', 'text', 'indicator', 'study', 'na', 'nz', 'fixnan',
      'dayofweek', 'line', 'label', 'box', 'table', 'polyline', 'linefill', 'chart',
      'financial', 'economy', 'dividends', 'earnings', 'split', 'currency', 'adjust',
      'backadjust', 'order', 'scales', 'freq', 'runtime', 'ticker', 'xloc', 'yloc',
      'position', 'extend'].includes(first);
  }

  tryParseTupleNames() {
    // at '[' — returns [name,...] if this is `[a, b, c]` of plain idents
    if (!this.atOp('[')) return null;
    const before = this.i;
    this.next();
    const names = [];
    for (;;) {
      if (this.at('id')) names.push(this.next().v);
      else { this.i = before; return null; }
      if (this.atOp(',')) { this.next(); continue; }
      if (this.atOp(']')) { this.next(); return names; }
      this.i = before; return null;
    }
  }

  // name(params) => body    |    method name(recvType this, params) => body
  // export name(params) => body
  parseFuncDecl(_kw, isMethod, isExport) {
    if (isMethod && isExport) { this.next(); this.next(); } // 'export' 'method'
    else if (isMethod || isExport) this.next(); // consume 'method' / 'export'
    const name = this.expect('id').v;
    this.expect('op', '(');
    const params = [];
    this.skipNl();
    while (!this.atOp(')')) {
      let vtype = null;
      // advisory qualifiers (simple/series/const/input) before a parameter
      // type are accepted and discarded (D1.4)
      while (this.atQualifier()) this.next();
      if (this.isTypeAnnotation()) vtype = this.parseTypeName();
      const pname = this.expect('id').v;
      let def = null;
      if (this.atOp('=')) { this.next(); def = this.parseExpression(); }
      params.push({ name: pname, vtype, def });
      if (this.atOp(',')) { this.next(); this.skipNl(); continue; }
      break;
    }
    this.expect('op', ')');
    this.expect('op', '=>');
    const body = this.parseArrowBody();
    return {
      type: 'FuncDecl', name, params, body, isMethod: !!isMethod, isExport: !!isExport,
      recvVtype: isMethod && params.length ? params[0].vtype : null,
      retVtype: body.type === 'Block' ? body.retType || null : null,
      line: 0, declLine: this.toks[this.i - 1].line,
    };
  }

  // after `=>`: same-line expression or indented block
  parseArrowBody() {
    if (this.at('nl') || this.at('indent')) return this.parseBlock();
    // return annotation: `f(x) => Type` alone on its line, the body indented
    // below. A one-line body that is a bare name is never followed by an
    // indented block (the next statement starts at the same or a lower
    // indentation), so the shape cannot be anything else.
    if (this.peek().t === 'id') {
      const save = this.i;
      let retType = null;
      try { retType = this.parseTypeName(); } catch (e) { retType = null; }
      if (retType !== null && this.at('nl') && this.peek(1).t === 'indent') {
        const block = this.parseBlock();
        return { type: 'Block', body: block.body, inline: block.inline, retType };
      }
      this.i = save;
    }
    return this.parseExpression();
  }

  parseBlock() {
    // expect NEWLINE INDENT stmts DEDENT, or an inline single statement
    if (!this.at('nl')) {
      // inline body (lenient): statement on the same line
      return { type: 'Block', body: [this.parseStatement()], inline: true };
    }
    this.skipNl();
    this.expect('indent');
    const body = [];
    this.skipNl();
    while (!this.at('dedent') && !this.at('eof')) {
      body.push(this.parseStatement());
      // comma-separated statements on one line inside a block
      if (this.atOp(',')) { this.next(); continue; }
      this.skipNl();
    }
    this.expect('dedent');
    return { type: 'Block', body, inline: false };
  }

  parseIf() {
    const ifTok = this.expectKw('if');
    const branches = [];
    const cond = this.parseExpression();
    const body = this.parseBlock();
    branches.push({ cond, body });
    let elseBody = null;
    for (;;) {
      const save = this.i;
      this.skipNl();
      if (this.atKw('else')) {
        this.next();
        if (this.atKw('if')) {
          this.next();
          const c2 = this.parseExpression();
          const b2 = this.parseBlock();
          branches.push({ cond: c2, body: b2 });
          continue;
        }
        elseBody = this.parseBlock();
        break;
      }
      this.i = save;
      break;
    }
    return { type: 'If', branches, elseBody, line: ifTok.line };
  }

  parseFor() {
    const forTok = this.expectKw('for');
    if (this.atOp('[')) { // for [i, x] in coll
      this.next();
      const keyVar = this.expect('id').v;
      this.expect('op', ',');
      const valVar = this.expect('id').v;
      this.expect('op', ']');
      this.expectKw('in');
      const coll = this.parseExpression();
      const body = this.parseBlock();
      return { type: 'ForIn', keyVar, valVar, coll, body, line: forTok.line };
    }
    const varName = this.expect('id').v;
    if (this.atKw('in')) { // for x in coll
      this.next();
      const coll = this.parseExpression();
      const body = this.parseBlock();
      return { type: 'ForIn', keyVar: null, valVar: varName, coll, body, line: forTok.line };
    }
    this.expect('op', '=');
    const from = this.parseExpression();
    this.expectKw('to');
    const to = this.parseExpression();
    let by = null;
    if (this.atKw('by')) { this.next(); by = this.parseExpression(); }
    const body = this.parseBlock();
    return { type: 'ForRange', var: varName, from, to, by, body, line: forTok.line };
  }

  parseWhile() {
    const w = this.expectKw('while');
    const cond = this.parseExpression();
    const body = this.parseBlock();
    return { type: 'While', cond, body, line: w.line };
  }

  parseSwitch() {
    const sw = this.expectKw('switch');
    let subject = null;
    if (!this.at('nl') && !this.at('indent')) subject = this.parseExpression();
    this.skipNl();
    this.expect('indent');
    const cases = [];
    this.skipNl();
    while (!this.at('dedent') && !this.at('eof')) {
      let match = null, isDefault = false;
      if (this.atOp('=>')) isDefault = true;
      else match = this.parseExpression();
      this.expect('op', '=>');
      const value = this.at('indent') || this.at('nl') ? this.parseBlock() : this.parseExpression();
      cases.push({ match, isDefault, value });
      this.skipNl();
    }
    this.expect('dedent');
    return { type: 'Switch', subject, cases, line: sw.line };
  }

  // ---------------- expressions ----------------
  parseExpression() {
    // `if` and `switch` can appear as expressions (x = if c \n 1 \n else \n 2)
    if (this.atKw('if') && this.peek(1).t !== 'op' && this.peek(1).t !== 'nl') return this.parseIf();
    if (this.atKw('if') && this.peek(1).t === 'nl') return this.parseIf();
    if (this.atKw('switch')) return this.parseSwitch();
    return this.parseTernary();
  }

  parseTernary() {
    const cond = this.parseOr();
    if (this.atOp('?')) {
      this.next();
      const a = this.parseTernary();
      this.expect('op', ':');
      const b = this.parseTernary();
      return { type: 'Ternary', cond, a, b };
    }
    return cond;
  }
  parseOr() {
    let l = this.parseAnd();
    while (this.atKw('or')) { this.next(); const r = this.parseAnd(); l = { type: 'Binary', op: 'or', l, r }; }
    return l;
  }
  parseAnd() {
    let l = this.parseComparison();
    while (this.atKw('and')) { this.next(); const r = this.parseComparison(); l = { type: 'Binary', op: 'and', l, r }; }
    return l;
  }
  parseComparison() {
    let l = this.parseAdditive();
    for (;;) {
      const t = this.peek();
      if (t.t === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(t.v)) {
        this.next();
        const r = this.parseAdditive();
        l = { type: 'Binary', op: t.v, l, r };
      } else return l;
    }
  }
  parseAdditive() {
    let l = this.parseMultiplicative();
    for (;;) {
      const t = this.peek();
      if (t.t === 'op' && (t.v === '+' || t.v === '-')) {
        this.next();
        const r = this.parseMultiplicative();
        l = { type: 'Binary', op: t.v, l, r };
      } else return l;
    }
  }
  parseMultiplicative() {
    let l = this.parseUnary();
    for (;;) {
      const t = this.peek();
      if (t.t === 'op' && (t.v === '*' || t.v === '/' || t.v === '%')) {
        this.next();
        const r = this.parseUnary();
        l = { type: 'Binary', op: t.v, l, r };
      } else return l;
    }
  }
  parseUnary() {
    const t = this.peek();
    if (t.t === 'op' && t.v === '-') { this.next(); return { type: 'Unary', op: '-', e: this.parseUnary() }; }
    if (t.t === 'op' && t.v === '+') { this.next(); return this.parseUnary(); } // unary plus is a no-op
    if (t.t === 'id' && t.v === 'not') { this.next(); return { type: 'Unary', op: 'not', e: this.parseUnary() }; }
    return this.parsePostfix();
  }
  parsePostfix() {
    let e = this.parsePrimary();
    for (;;) {
      if (this.atOp('[')) { // history reference: x[n]
        this.next();
        const off = this.parseExpression();
        this.expect('op', ']');
        e = { type: 'Index', base: e, offset: off };
        continue;
      }
      if (this.atOp('.')) {
        this.next();
        const name = this.expect('id').v;
        e = { type: 'Member', obj: e, name };
        continue;
      }
      // generic type arguments on namespace constructors: array.new<float>(…),
      // matrix.new<array<float>>(…). The text is kept on the callee (`targs`)
      // so matrix.new<T> can carry its element type into the runtime.
      if (this.atOp('<')) {
        const dotted = dottedName(e);
        if (dotted && /^(array|map|matrix|chart)\./.test(dotted)) {
          const save = this.i;
          const targs = this.trySkipTypeArgs();
          if (targs !== false && this.atOp('(')) { e.targs = targs; continue; }
          this.i = save;
        }
      }
      if (this.atOp('(')) {
        // method call (obj.name(...)) or plain call on member chains
        e = { type: 'Call', callee: e, args: this.parseCallArgs() };
        continue;
      }
      return e;
    }
  }
  // at '<': skip a balanced <...> type-argument group; returns the group's
  // text (e.g. "float", "array<float>") when the matching '>' was found on
  // the same logical line, else false (and leaves the cursor alone)
  trySkipTypeArgs() {
    if (!this.atOp('<')) return false;
    let depth = 0;
    let j = this.i;
    for (;;) {
      const t = this.toks[j];
      if (t.t === 'eof' || t.t === 'nl') return false;
      if (t.t === 'op' && t.v === '<') depth++;
      else if (t.t === 'op' && t.v === '>') {
        depth--;
        if (depth === 0) {
          let text = '';
          for (let k = this.i + 1; k < j; k++) text += this.toks[k].v;
          this.i = j + 1;
          return text;
        }
      }
      j++;
    }
  }
  parseCallArgs() {
    this.expect('op', '(');
    const args = [];
    this.skipNl();
    while (!this.atOp(')') && !this.at('eof')) {
      let name = null;
      // named arg: IDENT = (but not ==)
      if (this.at('id') && this.peek(1).t === 'op' && this.peek(1).v === '=') {
        name = this.next().v;
        this.next();
      }
      const value = this.parseExpression();
      args.push({ name, value });
      if (this.atOp(',')) { this.next(); this.skipNl(); continue; }
      break;
    }
    this.expect('op', ')');
    return args;
  }
  parsePrimary() {
    const t = this.peek();
    if (t.t === 'num') { this.next(); return { type: 'Num', v: t.val, raw: t.v, isFloat: !!t.isFloat, line: t.line }; }
    if (t.t === 'str') { this.next(); return { type: 'Str', v: t.v, line: t.line }; }
    if (t.t === 'color') { this.next(); return { type: 'Color', v: t.val, line: t.line }; }
    if (t.t === 'id') {
      if (t.v === 'true' || t.v === 'false') { this.next(); return { type: 'Bool', v: t.v === 'true', line: t.line }; }
      if (t.v === 'na') {
        // `na` is a literal only when it is not called; `na(x)` is the
        // built-in na-test function (D1.5)
        if (!(this.peek(1).t === 'op' && this.peek(1).v === '(')) { this.next(); return { type: 'Na', line: t.line }; }
      }
      this.next();
      return { type: 'Ident', name: t.v, line: t.line };
    }
    if (t.t === 'op' && t.v === '(') {
      this.next();
      this.skipNl();
      if (this.atOp(')')) { this.next(); return { type: 'Tuple', items: [] }; }
      const first = this.parseExpression();
      if (this.atOp(',')) { // tuple
        const items = [first];
        while (this.atOp(',')) {
          this.next(); this.skipNl();
          if (this.atOp(')')) break;
          items.push(this.parseExpression());
        }
        this.expect('op', ')');
        return { type: 'Tuple', items };
      }
      this.skipNl();
      this.expect('op', ')');
      return first;
    }
    if (t.t === 'op' && t.v === '[') {
      // tuple literal used as a value (rare) — parse as Tuple
      this.next();
      const items = [];
      this.skipNl();
      while (!this.atOp(']')) {
        items.push(this.parseExpression());
        if (this.atOp(',')) { this.next(); this.skipNl(); continue; }
        break;
      }
      this.expect('op', ']');
      return { type: 'Tuple', items };
    }
    throw new ParseError(`Unexpected token '${t.v}' in expression`, t);
  }
}

export function dottedName(e) {
  if (e.type === 'Ident') return e.name;
  if (e.type === 'Member') {
    const base = dottedName(e.obj);
    return base ? base + '.' + e.name : null;
  }
  return null;
}
