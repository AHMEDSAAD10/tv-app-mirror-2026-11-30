// Compiler: Pine AST -> closures executed by ScriptRuntime.
//
// Scope model:
//   * global bindings (top-level declarations) live in the runtime's
//     gvals/ghist arrays (with TV rollback semantics);
//   * function/block locals live in a flat per-invocation frame object `L`
//     with compiler-mangled keys (shadowing by mangling);
//   * `var`/`varip` declared anywhere except the top level use the
//     runtime's persistent varStore (with rollback snapshots).
//
// Every ta.*/plot.*/input.* call gets a syntactic site id so the runtime
// can checkpoint/rollback per-site state.

import { lex } from './lexer.js';
import { parse, dottedName } from './parser.js';
import { IMPLS, CONSTS, METHODS } from './stdlib.js';
import { PARAMS, IGNORED_PARAMS, parseRes } from './runtime.js';
import { MATRIX_NUMERIC, MATRIX_SHAPE_KEEPERS } from './matrix.js';
import { STRATEGY_VARS, STRATEGY_ORDER_FNS } from './strategy.js';
import { LIBS } from './libraries.js';

export class CompileError extends Error {
  constructor(msg, line) { super(msg + (line ? ` (line ${line})` : '')); this.line = line; }
}

const BUILTIN_SERIES = new Set(['open', 'high', 'low', 'close', 'volume', 'hl2', 'hlc3', 'ohlc4', 'hlcc4', 'open_interest']);
const NAMESPACES = new Set(['ta', 'math', 'str', 'array', 'matrix', 'map', 'color', 'input', 'request',
  'plot', 'hline', 'fill', 'bgcolor', 'barcolor', 'alertcondition', 'alert', 'strategy', 'barstate', 'syminfo', 'timeframe', 'session', 'barmerge', 'format', 'display',
  'shape', 'location', 'size', 'text', 'alert', 'indicator', 'study', 'na', 'nz', 'fixnan', 'dayofweek',
  'line', 'label', 'box', 'table', 'polyline', 'linefill', 'chart', 'financial', 'economy', 'dividends',
  'earnings', 'split', 'splits', 'currency', 'adjust', 'backadjust', 'order', 'sort', 'scales', 'freq', 'runtime', 'timeframe',
  'ticker', 'xloc', 'yloc', 'position', 'extend', 'settlement_as_close']);

// chart.point — the built-in point type (fields per Pine: time, price, index).
// Represented at runtime like a user type: { __t: 'chart.point', time, price, index }.
const CHART_POINT = {
  qname: 'chart.point', name: 'chart.point',
  fields: [
    { name: 'time', vtype: 'int', defC: null },
    { name: 'price', vtype: 'float', defC: null },
    { name: 'index', vtype: 'int', defC: null },
  ],
};

const UNSUPPORTED = {};

// round 9 (R4.2): the fundamentals field namespaces — the unqualified form
// of a field token (`earnings.actual`, `dividends.gross`,
// `splits.denominator`, `financial.<id>`), the same value the
// `request.<group>.<field>` form compiles to
const FUND_TOKEN_NS = new Set(['earnings', 'dividends', 'splits', 'financial']);

// R1 (round 8): type keywords an enum name cannot take (the namespace names
// are rejected through NAMESPACES)
const ENUM_RESERVED_NAMES = new Set(['int', 'float', 'bool', 'string', 'color', 'line', 'label',
  'box', 'table', 'plot', 'hline', 'linefill', 'polyline', 'chart.point', 'array', 'matrix', 'map', 'na']);

// S7/D3.1: every drawing-namespace lookup that does not resolve to an
// implemented function/constant yields ONE uniform message naming the exact
// member, so script authors can tell "not in this build" from "broken".
// label/line/box/table/linefill/polyline object forms are implemented; only
// unimplemented *members* fall through here.
const DRAWING_NS = new Set(['label', 'line', 'box', 'table', 'polyline', 'linefill']);
const DRAWING_MSG = (dotted) => `drawing member '${dotted}' is not supported in this build (label/line/box/table/linefill/polyline objects are — this member is not)`;

// int-ness inference for `/` truncation semantics (int/int -> int in Pine)
function inferInt(node, ctx) {
  switch (node.type) {
    case 'Num': return !node.isFloat;
    case 'Unary': return node.op === '-' ? inferInt(node.e, ctx) : false;
    case 'Index': return inferInt(node.base, ctx);
    case 'Ternary': return inferInt(node.a, ctx) && inferInt(node.b, ctx);
    case 'Binary':
      if (['+', '-', '*', '%'].includes(node.op)) return inferInt(node.l, ctx) && inferInt(node.r, ctx);
      if (node.op === '/') return inferInt(node.l, ctx) && inferInt(node.r, ctx);
      return false;
    case 'Ident': {
      const b = ctx.lookup(node.name);
      if (b && b.kind === 'global' && b.vtype === 'int') return true;
      if (b && b.kind === 'local' && b.vtype === 'int') return true;
      return INT_BUILTIN_VARS.has(node.name);
    }
    case 'Call': {
      const d = dottedName(node.callee);
      if (d && INT_RETURNING.has(d)) return true;
      if (d === null && node.callee.type === 'Ident') {
        const b = ctx.lookup(node.callee.name);
        if (b && b.kind === 'fn' && b.intReturn) return true;
      }
      return false;
    }
    default: return false;
  }
}
const INT_BUILTIN_VARS = new Set(['bar_index', 'last_bar_index', 'time', 'time_close', 'time_tradingday']);

// Scalar builtins that Pine allows to be history-referenced with []: the
// read is computed from the bar at (i - offset), same as the no-offset form.
const HISTABLE_BUILTINS = {
  time: (rt, j) => (j >= 0 && j < rt.bars.length ? rt.bars.time[j] : NaN),
  time_close: (rt, j) => (j >= 0 && j < rt.bars.length ? rt.bars.time[j] + parseRes(rt.config.resolution).periodSec : NaN),
  time_tradingday: (rt, j) => (j >= 0 && j < rt.bars.length ? Math.floor(rt.bars.time[j] / 86400) * 86400 : NaN),
  bar_index: (rt, j) => (j >= 0 ? j : NaN),
  last_bar_index: (rt, j) => rt.bars.length - 1,
};
// round 9: the calendar variables are history-referenced like the others
// (year[1] is the previous bar's year); timeParts keys differ for two of them
const CAL_PART_KEYS = { year: 'year', month: 'month', dayofmonth: 'day', dayofweek: 'dow', hour: 'hour', minute: 'minute', second: 'second' };
for (const cal of Object.keys(CAL_PART_KEYS)) {
  const key = CAL_PART_KEYS[cal];
  HISTABLE_BUILTINS[cal] = (rt, j) => (j >= 0 && j < rt.bars.length ? rt.timeParts(rt.bars.time[j], rt.config.timezone)[key] : NaN);
}
const INT_RETURNING = new Set(['math.round', 'math.floor', 'math.ceil', 'array.size', 'str.length', 'str.pos',
  'input.int', 'int', 'year', 'month', 'dayofmonth', 'dayofweek', 'hour', 'minute', 'second', 'timestamp',
  'ta.barssince', 'ta.highestbars', 'ta.lowestbars', 'ta.valuewhen']);
// Builtins that Pine exposes as variables (no call parens) even though they
// carry per-site state here: compiled as zero-argument site calls.
// R5/R6: bare ta.tr uses handle_na=true (previous close on bar 0).
const VAR_STYLE_FNS = new Set([
  'ta.obv', 'ta.pvt',
  'ta.accdist', 'ta.nvi', 'ta.pvi', 'ta.wad', 'ta.pvol',
  'ta.tr',
]);

// options.libraries: { 'user/lib/1': 'pine source' } — extra library sources
// layered over the built-in registry (D3.3). Library sources are compile-time
// data: no file reads, no network — the engine stays I/O-free.
export function compile(source, options) {
  const { tokens, meta } = lex(source);
  const ast = parse(tokens, meta);
  const c = new Compiler(source, options);
  return c.compileProgram(ast);
}

// Pre-pass (D2.1): collect every identifier that is history-referenced with
// [] anywhere in the script. Locals/params with those names get per-site
// value buffers; the over-approximation by name is harmless (extra buffers).
function collectHistoryNames(node, set) {
  if (node === null || node === undefined || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const n of node) collectHistoryNames(n, set); return; }
  switch (node.type) {
    case 'Index':
      if (node.base && node.base.type === 'Ident') set.add(node.base.name);
      collectHistoryNames(node.base, set);
      collectHistoryNames(node.offset, set);
      return;
    case 'Program':
      collectHistoryNames(node.decl, set);
      collectHistoryNames(node.body, set);
      return;
    case 'VarDecl':
      collectHistoryNames(node.value, set);
      return;
    case 'Assign':
      collectHistoryNames(node.value, set);
      return;
    case 'FieldAssign':
      collectHistoryNames(node.obj, set);
      collectHistoryNames(node.value, set);
      return;
    case 'ExprStmt':
      collectHistoryNames(node.expr, set);
      return;
    case 'FuncDecl':
      collectHistoryNames(node.body, set);
      for (const p of node.params) collectHistoryNames(p.def, set);
      return;
    case 'If':
      for (const b of node.branches) { collectHistoryNames(b.cond, set); collectHistoryNames(b.body, set); }
      collectHistoryNames(node.elseBody, set);
      return;
    case 'ForRange':
      collectHistoryNames(node.from, set); collectHistoryNames(node.to, set);
      collectHistoryNames(node.by, set); collectHistoryNames(node.body, set);
      return;
    case 'ForIn':
      collectHistoryNames(node.coll, set); collectHistoryNames(node.body, set);
      return;
    case 'While':
      collectHistoryNames(node.cond, set); collectHistoryNames(node.body, set);
      return;
    case 'Switch':
      collectHistoryNames(node.subject, set);
      for (const c of node.cases) { collectHistoryNames(c.match, set); collectHistoryNames(c.value, set); }
      return;
    case 'Call':
      collectHistoryNames(node.callee, set);
      for (const a of node.args) collectHistoryNames(a.value, set);
      return;
    case 'Member':
      collectHistoryNames(node.obj, set);
      return;
    case 'Tuple':
      for (const it of node.items) collectHistoryNames(it, set);
      return;
    case 'Unary':
      collectHistoryNames(node.e, set);
      return;
    case 'Binary':
      collectHistoryNames(node.l, set); collectHistoryNames(node.r, set);
      return;
    case 'Ternary':
      collectHistoryNames(node.cond, set); collectHistoryNames(node.a, set); collectHistoryNames(node.b, set);
      return;
    case 'Block':
      collectHistoryNames(node.body, set);
      return;
    default:
      return; // Num/Str/Color/Bool/Na/Ident/Break/Continue/…
  }
}

class Compiler {
  constructor(source, options) {
    this.source = source;
    this.libraries = Object.assign(Object.create(null), LIBS);
    if (options && options.libraries) {
      for (const k of Object.keys(options.libraries)) this.libraries[k] = options.libraries[k];
    }
    this.globals = [];               // [{name, varKind, varip, vtype}]
    this.gByName = new Map();
    this.fns = [];                   // [{name, invoke}]
    this.fByName = new Map();
    this.nSites = 0;
    // one id per user-function CALL SITE: a ta.* call inside a function body
    // is compiled once, so the runtime needs the invocation site to give each
    // call its own series state (two calls to one function must not share).
    this.nCallSites = 0;
    this.mangle = 0;
    this.loopDepth = 0;
    this.blockDepth = 0;             // nested-block depth (R15 hist flag)
    this.histNames = new Set();      // names history-referenced with [] (D2.1)
    this.fnNodes = [];               // AST per fnIdx (S5 security variants)
    this.secFnVariants = new Map();  // fnIdx -> security-compiled variant (S5)
    this.errors = [];
    // D2.6/D3.3: user types and methods
    this.types = new Map();          // qname -> {qname, name, fields:[{name,vtype,defC}]}
    this.methods = new Map();        // 'Type.name' | 'kind.name' | 'array.X.name' -> {fnIdx, params}
    this.arrayMethods = new Map();   // name -> [{elem, fnIdx, params}]
    this.modulesByName = new Map();  // alias -> {path, exports:{fns:Map, types:Map}}
    this.parsedModules = new Map();  // path -> {ast, alias}
    this.moduleDepth = 0;
    // round 8 (R1): enums — qname -> {qname, name, members: Map(name ->
    // {name, value, line}), byValue: Map(value -> memberName)}. Members are
    // compile-time constants: `Enum.member` compiles to its string value.
    this.enums = new Map();
  }

  err(msg, line) { throw new CompileError(msg, line); }

  compileProgram(ast) {
    collectHistoryNames(ast, this.histNames);
    // Quirks mode: a source without //@version=5/6 cannot use matrix.* on
    // TradingView at all (v5 feature); the round-6 acceptance fixtures in
    // that shape follow the work order's reading of matrix.reverse() and
    // the one-argument matrix.diff() instead of the reference's.
    this.quirks = !(ast.version >= 5);
    // declaration call (indicator/study/strategy)
    let decl = null;
    this.isStrategy = false;
    if (ast.decl) {
      const d = dottedName(ast.decl.callee);
      const args = this.constEvalCallArgs(ast.decl, d);
      // D3.1: max_*_count declaration args are ignored by the const-eval
      // (IGNORED_PARAMS) but define the drawing FIFO caps — read them raw
      const capOf = (name) => {
        for (const a of ast.decl.args) {
          if (a.name === name) {
            const v = this.constEval(a.value);
            if (v.ok && typeof v.value === 'number' && Number.isFinite(v.value)) {
              return Math.max(0, Math.trunc(v.value));
            }
          }
        }
        return undefined;
      };
      // a strategy() declaration makes this a strategy script: the runtime
      // builds its broker emulator from the raw declaration arguments
      this.isStrategy = d === 'strategy';
      decl = {
        kind: d,
        title: args.title !== undefined ? String(args.title) : 'Script',
        shorttitle: args.shorttitle !== undefined ? String(args.shorttitle) : undefined,
        overlay: args.overlay !== undefined ? args.overlay === true : d === 'strategy',
        format: args.format, precision: args.precision,
        linewidth: args.linewidth, maxBarsBack: args.max_bars_back,
        drawingCaps: {
          label: capOf('max_labels_count'),
          line: capOf('max_lines_count'),
          box: capOf('max_boxes_count'),
          polyline: capOf('max_polylines_count'),
          table: capOf('max_tables_count'),
        },
      };
      if (d === 'strategy') decl.strategy = args;
    } else {
      decl = { title: 'Script', overlay: false };
    }

    const globalScope = { parent: null, isGlobal: true, isFunction: false, names: new Map(), types: new Map() };
    this.scope = globalScope;
    // D3.3 pre-pass: parse every importable library source BEFORE the history
    // pre-pass, so module code contributes its []-referenced names too.
    this.planImports(ast, null);
    const histSet = new Set();
    collectHistoryNames(ast, histSet);
    for (const m of this.parsedModules.values()) collectHistoryNames(m.ast, histSet);
    this.histNames = histSet;

    // R1 (round 8): top-level enum declarations are collected before any
    // other statement compiles, so members resolve wherever they are used
    for (const stmt of ast.body) {
      if (stmt.type === 'EnumDecl') this.compileEnumDecl(stmt, globalScope, null, null);
    }

    const body = [];
    for (const stmt of ast.body) {
      if (stmt === ast.declHolder) continue;
      // skip the declaration ExprStmt itself (already const-evaluated)
      if (stmt.type === 'ExprStmt' && stmt.expr === ast.decl) continue;
      if (stmt.type === 'Import') {
        if (this.moduleDepth > 0) this.err('Library imports must be at the top level of the script', stmt.line);
        const modStmts = this.compileImport(stmt, globalScope);
        for (const s of modStmts) body.push(s);
        continue;
      }
      const fn = this.compileStmt(stmt, globalScope);
      if (fn) body.push(fn);
    }
    // R15: finalize which globals need a history ValBuf at all. A global
    // needs one when (a) something reads it with [], (b) it is a `var`
    // (rollback restores the last committed value), or (c) it is declared
    // or assigned inside a nested block (the re-execution after rollback
    // may not reach the assignment). Everything else re-initializes every
    // bar, so the runtime skips its per-bar commit write.
    for (const g of this.globals) {
      g.hist = this.histNames.has(g.name) || g.varKind === 'var' || !!g.condAssign;
    }
    return {
      decl, body, globals: this.globals, nGlobals: this.globals.length,
      fns: this.fns, nSites: this.nSites, source: this.source,
      quirks: this.quirks,
      // D2.6/D3.3 surfaces for the runtime's method dispatch
      types: this.types, methods: this.methods, arrayMethods: this.arrayMethods,
    };
  }

  // ---------------- D3.3: library imports ----------------
  // Resolve and parse every `import path/…/version [as alias]` reachable from
  // this program (modules may import further modules). Parsed ASTs are kept
  // for the compile pass; sources come from the registry (built-in LIBS +
  // compile(source, {libraries}) overlays) — never from disk.
  planImports(ast, parentPath) {
    for (const stmt of ast.body) {
      if (stmt.type !== 'Import') continue;
      if (this.parsedModules.has(stmt.path)) continue;
      const src = this.libraries[stmt.path];
      if (src === undefined) {
        this.err(`import: library '${stmt.path}' is not available in this build (no source registered; pass one via compile(source, {libraries}))`, stmt.line);
      }
      const { tokens, meta } = lex(src);
      const modAst = parse(tokens, meta);
      this.parsedModules.set(stmt.path, { ast: modAst, alias: null });
      this.planImports(modAst, stmt.path); // nested imports
    }
  }

  defaultAlias(path) {
    // `import TradingView/ta/12` (no alias) binds the last non-version segment
    const parts = path.split('/');
    return parts.length >= 2 ? parts[parts.length - 2] : parts[0];
  }

  compileImport(node, scope) {
    const alias = node.alias || this.defaultAlias(node.path);
    if (!/^[A-Za-z_]\w*$/.test(alias)) {
      this.err(`import: '${alias}' is not a valid library alias`, node.line);
    }
    const existing = this.modulesByName.get(alias);
    if (existing) {
      if (existing.path !== node.path) {
        this.err(`import: alias '${alias}' is already bound to '${existing.path}'`, node.line);
      }
      return []; // already compiled — just the alias binding below
    }
    const mod = this.parsedModules.get(node.path);
    // module scope: sees its own names and the built-ins (resolved through
    // compileIdent's fallbacks), never the importer's globals (noGlobals)
    const modScope = { parent: null, isGlobal: true, isModule: true, modulePath: node.path, noGlobals: true, names: new Map(), types: new Map(), enums: new Map() };
    const exports = { fns: new Map(), types: new Map(), enums: new Map() };
    const modBody = [];
    this.modulesByName.set(alias, { path: node.path, exports });
    this.moduleDepth++;
    const savedScope = this.scope;
    this.scope = modScope;
    for (const st of mod.ast.body) {
      if (st.type === 'ExprStmt' && st.expr === mod.ast.decl) continue; // library() declaration
      if (st.type === 'Import') {
        if (this.moduleDepth > 10) this.err('Library imports nested too deep', st.line);
        const nested = this.compileImport(st, modScope);
        for (const s of nested) modBody.push(s);
        continue;
      }
      if (st.type === 'TypeDecl') { this.compileTypeDecl(st, modScope, exports, alias); continue; }
      if (st.type === 'EnumDecl') { this.compileEnumDecl(st, modScope, exports, alias); continue; }
      if (st.type === 'FuncDecl') { this.compileFunction(st, modScope, st.isExport ? exports : null, alias); continue; }
      const fn = this.compileStmt(st, modScope);
      if (fn) modBody.push(fn);
    }
    this.scope = savedScope;
    this.moduleDepth--;
    scope.names.set(alias, { kind: 'module', path: node.path, exports });
    return modBody;
  }

  // ---------------- D2.6: user-defined types ----------------
  compileTypeDecl(node, scope, exports, moduleAlias) {
    const qname = moduleAlias ? moduleAlias + '.' + node.name : node.name;
    if (this.types.has(qname)) this.err(`type '${qname}' is already declared`, node.line);
    if (this.enums.has(qname)) this.err(`'${qname}' is already declared as an enum`, node.line);
    const fields = node.fields.map((f) => {
      // default expressions compile in the declaring scope (module or global)
      const defC = f.def ? this.compileExpr(f.def, scope) : null;
      // R1: an enum-typed field default must be a member of that enum
      const en = this.enumOfType(f.vtype, scope);
      if (en && f.def) this.checkEnumAssign(en, f.def, `field '${f.name}' of '${qname}'`, scope, node.line);
      return { name: f.name, vtype: f.vtype, defC };
    });
    const entry = { qname, name: node.name, fields };
    this.types.set(qname, entry);
    scope.types.set(node.name, entry);
    if (exports) exports.types.set(node.name, entry);
    return null;
  }

  lookupType(name, scope) {
    if (name === 'chart.point') return CHART_POINT;
    if (name === null || name === undefined) return null;
    let s = scope;
    while (s) {
      if (s.types && s.types.has(name)) return s.types.get(name);
      s = s.parent;
    }
    return this.types.get(name) || null;
  }

  // ---------------- round 8 (R1): enum (Pine v6) ----------------
  // `enum Name` + indented `member = "const string"` lines. Every rule is a
  // compile-time check; at runtime a member IS its string (rule 11).
  compileEnumDecl(node, scope, exports, moduleAlias) {
    const name = node.name;
    const qname = moduleAlias ? moduleAlias + '.' + name : name;
    if (!node.members.length) this.err(`enum '${name}' has no members — declare one 'name = \"title\"' line per member, indented under the enum`, node.line);
    if (this.enums.has(qname)) this.err(`enum '${qname}' is already declared`, node.line);
    if (this.types.has(qname)) this.err(`'${qname}' is already declared as a type`, node.line);
    // Pine: enum names must be unique and cannot shadow built-in types or
    // namespaces
    if (!moduleAlias && (NAMESPACES.has(name) || BUILTIN_SERIES.has(name) || ENUM_RESERVED_NAMES.has(name))) {
      this.err(`'${name}' is a built-in name; an enum cannot shadow built-in types or namespaces`, node.line);
    }
    const members = new Map();
    const byValue = new Map();
    for (const m of node.members) {
      if (members.has(m.name)) this.err(`enum '${name}': duplicate member '${m.name}'`, m.line);
      if (m.value === null) {
        this.err(`enum '${name}': member '${m.name}' has no value — declare it as ${m.name} = "title" (a const string)`, m.line);
      }
      const ev = this.constEval(m.value);
      if (!ev.ok || typeof ev.value !== 'string') {
        const got = !ev.ok ? 'an expression that is not a compile-time constant'
          : typeof ev.value === 'boolean' ? `a bool (${ev.value})` : `a number (${ev.value})`;
        this.err(`enum '${name}': member '${m.name}' must have a const string value; got ${got}`, m.line);
      }
      const other = byValue.get(ev.value);
      if (other !== undefined) this.err(`enum '${name}': duplicate value "${ev.value}" (members '${other}' and '${m.name}')`, m.line);
      members.set(m.name, { name: m.name, value: ev.value, line: m.line });
      byValue.set(ev.value, m.name);
    }
    const entry = { qname, name, members, byValue };
    this.enums.set(qname, entry);
    if (exports) exports.enums.set(name, entry);
    // a library refers to its own enums by their short name (like its types)
    if (scope && scope.isModule) scope.enums.set(name, entry);
    return entry;
  }

  // the enum a name resolves to from `scope`: a module sees its own enums by
  // their short name; everything else lives in the qualified table
  lookupEnum(name, scope) {
    if (!name) return null;
    let s = scope;
    while (s) {
      if (s.enums && s.enums.has(name)) return s.enums.get(name);
      s = s.parent;
    }
    return this.enums.get(name) || null;
  }

  // the enum a dotted expression's OBJECT names: `Enum.member` or, for an
  // enum exported by a library, `alias.Enum.member`. null when it is not one.
  enumOf(objNode, scope) {
    if (!objNode) return null;
    if (objNode.type === 'Ident') {
      // a binding with the same name shadows the enum (it cannot in Pine;
      // the member lookup below then fails on its own)
      if (scope && this.lookup(objNode.name, scope)) return null;
      return this.lookupEnum(objNode.name, scope);
    }
    if (objNode.type === 'Member' && objNode.obj && objNode.obj.type === 'Ident') {
      const mod = this.modulesByName.get(objNode.obj.name);
      if (mod && mod.exports.enums) return mod.exports.enums.get(objNode.name) || null;
    }
    return null;
  }

  // the enum a declared type annotation names (`Direction d`, `array<Direction>`), if any
  enumOfType(vtype, scope) {
    if (!vtype) return null;
    return this.lookupEnum(vtype, scope);
  }

  // the declared initializer behind a name (bindings carry `initNode`): what
  // tells an unannotated binding's type apart in the enum checks
  initOf(identNode, scope) {
    if (!identNode || identNode.type !== 'Ident') return null;
    const b = this.lookup(identNode.name, scope);
    return b ? b.initNode || null : null;
  }

  // the enum an expression provably evaluates to: a member, a binding with an
  // enum annotation (or an enum member as its initializer), a call of a
  // function annotated with an enum return type, a conditional over those.
  // null = not known at compile time.
  enumTypeOf(node, scope, depth = 0) {
    if (!node || depth > 8) return null;
    switch (node.type) {
      case 'Member': return this.enumOf(node.obj, scope);
      case 'Ident': {
        const b = this.lookup(node.name, scope);
        if (!b) return null;
        let vt = b.vtype;
        if (!vt && b.kind === 'global' && this.globals[b.gidx]) vt = this.globals[b.gidx].vtype;
        const fromType = this.enumOfType(vt, scope);
        if (fromType || vt) return fromType;
        return this.enumTypeOf(this.initOf(node, scope), scope, depth + 1);
      }
      case 'Call': {
        if (!node.callee || node.callee.type !== 'Ident') return null;
        const b = this.lookup(node.callee.name, scope);
        const fn = b && b.kind === 'fn' ? this.fnNodes[b.fnIdx] : null;
        return fn ? this.enumOfType(fn.retVtype, scope) : null;
      }
      case 'Ternary': {
        const a = this.enumTypeOf(node.a, scope, depth), b = this.enumTypeOf(node.b, scope, depth);
        return a && b && a !== b ? null : (a || b);
      }
      default: return null;
    }
  }

  // true when the expression is provably a plain string (rule 7: that is
  // what may not go into an enum-typed target)
  isPlainString(node, scope, depth = 0) {
    if (!node || depth > 8) return false;
    switch (node.type) {
      case 'Str': return true;
      case 'Ident': {
        const b = this.lookup(node.name, scope);
        if (!b) return false;
        let vt = b.vtype;
        if (!vt && b.kind === 'global' && this.globals[b.gidx]) vt = this.globals[b.gidx].vtype;
        if (vt) return vt === 'string';
        // `s = "text"` makes s a plain string too
        return this.isPlainString(this.initOf(node, scope), scope, depth + 1);
      }
      case 'Binary': return node.op === '+' && (this.isPlainString(node.l, scope, depth) || this.isPlainString(node.r, scope, depth));
      case 'Ternary': return this.isPlainString(node.a, scope, depth) && this.isPlainString(node.b, scope, depth);
      case 'Call': {
        const d = node.callee ? dottedName(node.callee) : null;
        return !!d && d.startsWith('str.') && d !== 'str.tonumber' && d !== 'str.pos' && d !== 'str.length';
      }
      default: return false;
    }
  }

  // R1 rule 7: the value going into an enum-typed target (a variable, a
  // parameter, a UDT field, a collection slot) must be a member of that enum,
  // na, or a value of the same enum type. A plain string is a compile error.
  // An expression whose type is not known at compile time (a call without an
  // annotation, a collection element, …) passes, like every other annotation
  // in this engine.
  checkEnumAssign(en, valueNode, what, scope, line) {
    if (!valueNode || valueNode.type === 'Na') return;
    const from = this.enumTypeOf(valueNode, scope);
    if (from) {
      if (from !== en) this.err(`cannot use a member of enum '${from.name}' as ${what} of enum type '${en.name}'`, line);
      return;
    }
    if (this.isPlainString(valueNode, scope)) {
      const first = en.members.values().next().value.name;
      this.err(`cannot assign a string to ${what} of enum type '${en.name}' — use a member such as ${en.name}.${first}`, line);
    }
  }

  // element type annotations of a collection expression when they are known
  // statically: `array<Direction> a` / `array.new<Direction>()` → ['Direction'];
  // `map<string, Direction> m` → ['string', 'Direction']; null otherwise. A
  // binding without an annotation takes them from its initializer
  // (`a = array.new<Direction>()`).
  collectionElemTypes(node, scope, depth = 0) {
    if (!node || depth > 8) return null;
    let targs = null;
    if (node.type === 'Ident') {
      const b = this.lookup(node.name, scope);
      if (!b) return null;
      if (!b.vtype) return this.collectionElemTypes(b.initNode, scope, depth + 1);
      targs = b.vtype;
    } else if (node.type === 'Call' && node.callee && node.callee.type === 'Member'
        && node.callee.targs && (node.callee.name === 'new' || node.callee.name === 'from')) {
      // array.new<Direction>() / map.new<string, Direction>() / matrix.new<…>()
      const ns = node.callee.obj ? dottedName(node.callee.obj) : null;
      if (ns === 'array' || ns === 'matrix' || ns === 'map') targs = ns + '<' + node.callee.targs + '>';
    }
    if (!targs) return null;
    const m = /^(array|matrix)<(.+)>$/.exec(targs);
    if (m) return [m[2]];
    const mm = /^map<([^,>]+),\s*(.+)>$/.exec(targs);
    return mm ? [mm[1], mm[2]] : null;
  }

  // `arr.push(member)`, `array.push(arr, member)`, `m.put(key, value)`, … on
  // a collection whose element type annotations name enums: the slots are
  // checked like any other enum-typed target. argNodes excludes the
  // collection itself.
  checkCollectionEnumCall(collNode, name, argNodes, scope, line) {
    const ets = this.collectionElemTypes(collNode, scope);
    if (!ets) return;
    const positional = argNodes.filter((a) => !a.name);
    const last = positional[positional.length - 1];
    if (ets.length === 1) {
      // array: the value is the last argument of push/unshift/insert/set
      const en = this.enumOfType(ets[0], scope);
      if (en && last && ['push', 'unshift', 'insert', 'set'].includes(name)) {
        this.checkEnumAssign(en, last.value, `an element of array<${en.name}>`, scope, line);
      }
      return;
    }
    // map: put(key, value)
    if (name !== 'put' || positional.length < 2) return;
    const ke = this.enumOfType(ets[0], scope), ve = this.enumOfType(ets[1], scope);
    if (ke) this.checkEnumAssign(ke, positional[0].value, `a key of map<${ke.name}, …>`, scope, line);
    if (ve) this.checkEnumAssign(ve, positional[1].value, `a value of map<…, ${ve.name}>`, scope, line);
  }

  // compile a `Name.new(...)` / `alias.Name.new(...)` constructor call
  compileCtorCall(t, node, scope) {
    const fields = t.fields;
    const argCs = new Array(fields.length).fill(null);
    // R1 rule 7: an enum-typed field takes a member of that enum only
    const valueC = (idx, a) => {
      const en = this.enumOfType(fields[idx].vtype, scope);
      if (en) this.checkEnumAssign(en, a.value, `field '${fields[idx].name}' of '${t.qname}'`, scope, node.line);
      return this.compileExpr(a.value, scope);
    };
    let pos = 0;
    for (const a of node.args) {
      if (a.name) {
        const idx = fields.findIndex((f) => f.name === a.name);
        if (idx < 0) this.err(`type '${t.qname}' has no field '${a.name}'`, node.line);
        if (argCs[idx]) this.err(`field '${a.name}' of '${t.qname}' set twice`, node.line);
        argCs[idx] = valueC(idx, a);
      } else {
        if (pos >= fields.length) this.err(`too many arguments for '${t.qname}.new()' (${fields.length} fields)`, node.line);
        argCs[pos] = valueC(pos, a);
        pos++;
      }
    }
    const defs = fields.map((f, k) => (argCs[k] === null && f.defC ? f.defC : null));
    const qname = t.qname;
    const fnames = fields.map((f) => f.name);
    return (rt, L) => {
      const o = { __t: qname };
      for (let k = 0; k < fnames.length; k++) {
        const v = argCs[k] !== null ? argCs[k](rt, L) : (defs[k] ? defs[k](rt, L) : NaN);
        o[fnames[k]] = v === undefined ? NaN : v;
      }
      return o;
    };
  }

  // static type of an expression, when the annotations make it known —
  // used only for strict field validation; unknown means dynamic dispatch
  // ---------------- round 6: matrix element types ----------------
  // Static element type of a matrix expression when it can be known: an
  // annotated binding (matrix<float> m), a typed constructor
  // (matrix.new<int>(…)), or a shape-preserving function of one of those.
  // Used only to reject algebra on non-numeric matrices at compile time;
  // null means "decide at runtime".
  matrixElemTypeOf(node, scope) {
    if (!node) return null;
    if (node.type === 'Ident') {
      const b = this.lookup(node.name, scope);
      const vt = b ? b.vtype : null;
      if (vt && vt.startsWith('matrix<') && vt.endsWith('>')) return vt.slice(7, -1);
      return null;
    }
    if (node.type !== 'Call' || !node.callee || node.callee.type !== 'Member') return null;
    const d = dottedName(node.callee);
    const fn = d && d.startsWith('matrix.') ? d.slice(7) : null;
    if (fn === 'new') return node.callee.targs || null;
    if (fn === null) {
      // method syntax: m.transpose(), m.submatrix(…), m.mult(…)
      const et = this.matrixElemTypeOf(node.callee.obj, scope);
      if (!et) return null;
      const name = node.callee.name;
      if (MATRIX_SHAPE_KEEPERS.has(name)) return et;
      if (name === 'mult' || name === 'diff' || name === 'kron' || name === 'pow') return 'float';
      return null;
    }
    if (fn === 'identity' || fn === 'inv' || fn === 'pinv' || fn === 'eigenvalues' || fn === 'eigenvectors') return 'float';
    if (fn === 'mult' || fn === 'diff' || fn === 'kron' || fn === 'pow') return 'float';
    if (MATRIX_SHAPE_KEEPERS.has(fn)) return this.matrixElemTypeOf(firstMatrixArg(node), scope);
    return null;
  }
  // a binding without an annotation still carries its matrix element type
  // when the initializer pins it down (matrix.new<T>(…), or a shape-preserving
  // function of such a binding) — so algebra on a matrix<string> is a compile
  // error instead of a runtime one
  inferredVType(value, scope) {
    const et = this.matrixElemTypeOf(value, scope);
    return et ? 'matrix<' + et + '>' : null;
  }

  // compile-time guarantees for matrix.*: numeric-only algebra, and the
  // two-argument matrix.diff of Pine (version-less sources keep the
  // one-argument "successive differences" form — quirks mode)
  checkMatrixCall(dotted, node, scope) {
    const fn = dotted.slice(7);
    if (fn === 'diff' && !this.quirks && node.args.length < 2) {
      this.err('matrix.diff() expects 2 arguments — matrix.diff(id1, id2) subtracts a matrix or a scalar from a matrix', node.line);
    }
    if (!MATRIX_NUMERIC.has(fn)) return;
    const first = firstMatrixArg(node);
    const et = first ? this.matrixElemTypeOf(first, scope) : null;
    if (et !== null && et !== 'int' && et !== 'float') {
      this.err(`matrix.${fn}() requires a numeric matrix (matrix<int> or matrix<float>); this is matrix<${et}>`, node.line);
    }
  }

  // the user type a `Name.new(...)` / `alias.Name.new(...)` call constructs —
  // the type of an unannotated binding initialized by it (`var p = P.new(…)`)
  ctorTypeOf(node, scope) {
    if (!node || node.type !== 'Call' || !node.callee || node.callee.type !== 'Member' || node.callee.name !== 'new') return null;
    const obj = node.callee.obj;
    if (obj && obj.type === 'Ident') return this.lookupType(obj.name, scope);
    if (obj && obj.type === 'Member' && obj.obj && obj.obj.type === 'Ident') {
      const mod = this.modulesByName.get(obj.obj.name);
      if (mod && mod.exports.types.has(obj.name)) return mod.exports.types.get(obj.name);
      return this.types.get(dottedName(obj)) || null;
    }
    return null;
  }

  staticTypeOf(node, scope) {
    if (!node || node.type !== 'Ident') return null;
    const b = this.lookup(node.name, scope);
    if (!b) return null;
    let vt = b.vtype;
    if (!vt && b.kind === 'global' && this.globals[b.gidx]) vt = this.globals[b.gidx].vtype;
    if (!vt) return null;
    return this.lookupType(vt, scope);
  }

  // staticTypeOf, plus the type an unannotated binding gets from a
  // constructor initializer (`var p = P.new(…)`) — for the enum checks only
  ownerTypeOf(node, scope) {
    return this.staticTypeOf(node, scope) || this.ctorTypeOf(this.initOf(node, scope), scope);
  }

  // ---------------- statements ----------------
  // Returns (rt, L) => void|value
  compileStmt(node, scope) {
    switch (node.type) {
      case 'VarDecl': return this.compileVarDecl(node, scope);
      case 'Assign': return this.compileAssign(node, scope);
      case 'ExprStmt': {
        const e = this.compileExpr(node.expr, scope);
        return (rt, L) => e(rt, L);
      }
    case 'FuncDecl': {
      if (!scope.isGlobal) this.err('Function declarations are only allowed at global scope', node.declLine);
      this.compileFunction(node, scope, null, null);
      return null; // declarations do not execute per bar
    }
    case 'TypeDecl': {
      if (!scope.isGlobal) this.err('Type declarations are only allowed at global scope', node.line);
      this.compileTypeDecl(node, scope, null, null);
      return null;
    }
    case 'EnumDecl': {
      // R1 rule 10: an enum nested in a function or a local block is a
      // compile error (top-level ones were registered by compileProgram)
      if (!scope.isGlobal) this.err('Enum declarations are only allowed at global scope', node.line);
      if (!this.enums.has(node.name)) this.compileEnumDecl(node, scope, null, null);
      return null;
    }
    case 'Import':
      this.err('Library imports must be at the top level of the script', node.line);
      break;
    case 'FieldAssign': return this.compileFieldAssign(node, scope);
      case 'If': return this.compileIf(node, scope, false);
      case 'ForRange': return this.compileForRange(node, scope);
      case 'ForIn': return this.compileForIn(node, scope);
      case 'While': return this.compileWhile(node, scope);
      case 'Switch': {
        const e = this.compileSwitch(node, scope, false);
        return (rt, L) => e(rt, L);
      }
      case 'Break': {
        if (this.loopDepth === 0) this.err("'break' outside of a loop", node.line);
        return (rt) => { rt.ctrl = 'break'; };
      }
      case 'Continue': {
        if (this.loopDepth === 0) this.err("'continue' outside of a loop", node.line);
        return (rt) => { rt.ctrl = 'continue'; };
      }
      default: this.err('Unsupported statement: ' + node.type, node.line);
    }
  }

  compileVarDecl(node, scope) {
    if (node.tupleNames) return this.compileTupleDecl(node, scope);
    const name = node.name;
    // R1 rule 7: an enum-typed variable (annotated here, or by an earlier
    // declaration of the same global) takes members of that enum only — a
    // plain string is a compile error
    const known = scope.isGlobal && !scope.isModule ? this.gByName.get(name) : null;
    const enDecl = this.enumOfType(node.vtype, scope) || this.enumOfType(known ? known.vtype : null, scope);
    if (enDecl) this.checkEnumAssign(enDecl, node.value, `'${name}'`, scope, node.line);
    if (scope.isGlobal) {
      if (scope.isModule) {
        // D3.3 module-level variable: same gvals machinery, but the name
        // binds only inside the module scope (no importer-visible binding)
        if (scope.names.has(name)) this.err(`'${name}' is already declared in library '${scope.modulePath}'`, node.line);
        const gidx = this.globals.length;
        const ivt = node.vtype || this.inferredVType(node.value, scope);
        const b = { kind: 'global', gidx, varKind: node.kind, varip: node.kind === 'varip', vtype: ivt, name, initNode: node.value || null };
        this.globals.push({ name: scope.modulePath + '::' + name, varKind: node.kind || null, varip: node.kind === 'varip', vtype: ivt || null, condAssign: this.blockDepth > 0 });
        scope.names.set(name, b);
        const vC = node.value ? this.compileExpr(node.value, scope) : null;
        const kind = node.kind;
        if (kind) {
          return (rt, L) => {
            if (!rt.gisInit(gidx)) { const v = vC ? vC(rt, L) : NaN; rt.gset(gidx, v); return v; }
            return rt.gv(gidx);
          };
        }
        return (rt, L) => { const v = vC ? vC(rt, L) : NaN; rt.gset(gidx, v); return v; };
      }
      let b = this.gByName.get(name);
      const gidx = b ? b.gidx : this.globals.length;
      if (!b) {
        const ivt = node.vtype || this.inferredVType(node.value, scope);
        b = { kind: 'global', gidx, varKind: node.kind, varip: node.kind === 'varip', vtype: ivt, name, initNode: node.value || null };
        this.globals.push({ name, varKind: node.kind || null, varip: node.kind === 'varip', vtype: ivt || null, condAssign: this.blockDepth > 0 });
        this.gByName.set(name, b);
        scope.names.set(name, b);
      } else {
        // re-declaration of the same global (rare; Pine errors) — overwrite
        b.varKind = node.kind;
        b.initNode = node.value || b.initNode;
        if (!b.vtype) { b.vtype = node.vtype || this.inferredVType(node.value, scope); if (b.vtype) this.globals[gidx].vtype = b.vtype; }
        if (this.blockDepth > 0) this.globals[gidx].condAssign = true;
      }
      const vC = node.value ? this.compileExpr(node.value, scope) : null;
      const kind = node.kind;
      if (kind) {
        return (rt, L) => {
          if (!rt.gisInit(gidx)) { const v = vC ? vC(rt, L) : NaN; rt.gset(gidx, v); return v; }
          return rt.gv(gidx);
        };
      }
      return (rt, L) => { const v = vC ? vC(rt, L) : NaN; rt.gset(gidx, v); return v; };
    }
    // local declaration
    const key = this.mangleName(name);
    const histId = this.histNames.has(name) ? ++this.nSites : 0; // 0 = no history buffer
    const b = { kind: 'local', key, histId, varKind: node.kind, varip: node.kind === 'varip', vtype: node.vtype || this.inferredVType(node.value, scope), initNode: node.value || null };
    scope.names.set(name, b);
    const vC = node.value ? this.compileExpr(node.value, scope) : null;
    if (node.kind) { // var / varip local — persistent store
      const varip = node.kind === 'varip';
      if (histId) {
        return (rt, L) => {
          if (!rt.vvHas(key)) { const v = vC ? vC(rt, L) : NaN; rt.vvSet(key, v, varip); }
          L[key] = rt.vvGet(key);
          rt.histWrite(histId, L[key]);
          return L[key];
        };
      }
      return (rt, L) => {
        if (!rt.vvHas(key)) { const v = vC ? vC(rt, L) : NaN; rt.vvSet(key, v, varip); }
        L[key] = rt.vvGet(key);
        return L[key];
      };
    }
    if (histId) {
      return (rt, L) => { const v = vC ? vC(rt, L) : NaN; L[key] = v; rt.histWrite(histId, v); return v; };
    }
    return (rt, L) => { const v = vC ? vC(rt, L) : NaN; L[key] = v; return v; };
  }

  compileTupleDecl(node, scope) {
    const vC = this.compileExpr(node.value, scope);
    const nested = this.blockDepth > 0;
    const targets = node.tupleNames.map((name) => {
      if (scope.isGlobal) {
        let b = this.gByName.get(name);
        const gidx = b ? b.gidx : this.globals.length;
        if (!b) {
          b = { kind: 'global', gidx, varKind: null, varip: false, vtype: null, name };
          this.globals.push({ name, varKind: null, varip: false, vtype: null, condAssign: nested });
          this.gByName.set(name, b);
          scope.names.set(name, b);
        } else if (nested) {
          this.globals[gidx].condAssign = true;
        }
        return { kind: 'global', gidx: b.gidx };
      }
      const key = this.mangleName(name);
      scope.names.set(name, { kind: 'local', key, varKind: null, varip: false, vtype: null });
      return { kind: 'local', key };
    });
    return (rt, L) => {
      const t = vC(rt, L);
      if (!Array.isArray(t)) {
        // D3.2: a security expression returning a tuple evaluates to na on
        // bars before the first closed HTF bar — every element becomes na
        const fill = t === undefined ? NaN : t;
        for (let k = 0; k < targets.length; k++) {
          if (targets[k].kind === 'global') rt.gset(targets[k].gidx, fill);
          else L[targets[k].key] = fill;
        }
        return fill;
      }
      for (let k = 0; k < targets.length; k++) {
        const v = k < t.length ? t[k] : NaN;
        if (targets[k].kind === 'global') rt.gset(targets[k].gidx, v);
        else L[targets[k].key] = v;
      }
      return t; // statement value: the whole tuple
    };
  }

  compileAssign(node, scope) {
    const b = this.lookup(node.name, scope);
    if (!b) this.err(`Unknown variable '${node.name}'`, node.line);
    // R1 rule 7: `d := "text"` on an enum-typed variable is a compile error
    if (!node.op) {
      let vt = b.vtype;
      if (!vt && b.kind === 'global' && this.globals[b.gidx]) vt = this.globals[b.gidx].vtype;
      const en = this.enumOfType(vt, scope);
      if (en) this.checkEnumAssign(en, node.value, `'${node.name}'`, scope, node.line);
    }
    const vC = this.compileExpr(node.value, scope);
    const histId = b.kind === 'local' ? b.histId : 0;
    if (node.op) {
      // compound: x op= value
      const op = node.op;
      const apply = { '+': (x, y) => x + y, '-': (x, y) => x - y, '*': (x, y) => x * y, '/': (x, y) => x / y, '%': (x, y) => x % y }[op];
      if (b.kind === 'global') {
        const g = b.gidx;
        if (scope.securityCtx) this.err(`Cannot assign global '${node.name}' inside request.security (it would be re-derived on the HTF timeline)`, node.line);
        if (this.blockDepth > 0) this.globals[g].condAssign = true;
        return (rt, L) => { const v = apply(rt.gv(g), vC(rt, L)); rt.gset(g, v); return v; };
      }
      const key = b.key, varip = b.varip, isVar = !!b.varKind;
      if (histId) {
        return (rt, L) => {
          const v = apply(L[key], vC(rt, L));
          if (isVar) rt.vvSet(key, v, varip);
          L[key] = v;
          rt.histWrite(histId, v);
          return v;
        };
      }
      return (rt, L) => {
        const v = apply(L[key], vC(rt, L));
        if (isVar) rt.vvSet(key, v, varip);
        L[key] = v;
        return v;
      };
    }
      if (b.kind === 'global') {
        const g = b.gidx;
        if (scope.securityCtx) this.err(`Cannot assign global '${node.name}' inside request.security (it would be re-derived on the HTF timeline)`, node.line);
        if (this.blockDepth > 0) this.globals[g].condAssign = true;
        return (rt, L) => { const v = vC(rt, L); rt.gset(g, v); return v; };
      }
    const key = b.key, varip = b.varip, isVar = !!b.varKind;
    if (histId) {
      return (rt, L) => {
        const v = vC(rt, L);
        if (isVar) rt.vvSet(key, v, varip);
        L[key] = v;
        rt.histWrite(histId, v);
        return v;
      };
    }
    return (rt, L) => {
      const v = vC(rt, L);
      if (isVar) rt.vvSet(key, v, varip);
      L[key] = v;
      return v;
    };
  }

  // D2.6: obj.field := v | obj.field += v — mutates a user-type instance in
  // place. The runtime journals the pre-mutation field value (like array
  // contents), so a tick rollback restores it exactly.
  compileFieldAssign(node, scope) {
    if (this.enumOf(node.obj, scope)) this.err(`enum members are constants: '${dottedName(node)}' cannot be assigned to`, node.line);
    const objC = this.compileExpr(node.obj, scope);
    const vC = this.compileExpr(node.value, scope);
    const t = this.staticTypeOf(node.obj, scope);
    if (t && !t.fields.some((f) => f.name === node.name)) {
      this.err(`type '${t.qname}' has no field '${node.name}'`, node.line);
    }
    // R1 rule 7: an enum-typed field takes members of that enum only
    const ot = t || this.ownerTypeOf(node.obj, scope);
    const field = ot ? ot.fields.find((f) => f.name === node.name) : null;
    const en = field ? this.enumOfType(field.vtype, scope) : null;
    if (en && !node.op) this.checkEnumAssign(en, node.value, `field '${node.name}' of '${ot.qname}'`, scope, node.line);
    const name = node.name;
    let apply = null;
    if (node.op) {
      apply = { '+': (x, y) => x + y, '-': (x, y) => x - y, '*': (x, y) => x * y, '/': (x, y) => x / y, '%': (x, y) => x % y }[node.op];
    }
    return (rt, L) => {
      const o = objC(rt, L);
      if (o === null || o === undefined || typeof o !== 'object' || o.__t === undefined) {
        throw new Error(`Cannot assign field '${name}' on a value of type ${o === null || o === undefined ? 'na' : typeof o} (user object required)`);
      }
      let v = vC(rt, L);
      if (apply) v = apply(o[name], v);
      rt.objSet(o, name, v);
      return v;
    };
  }

  compileIf(node, scope, wantValue) {
    this.blockDepth++;
    const branches = node.branches.map((br) => {
      const condC = this.compileExpr(br.cond, scope);
      const inner = { parent: scope, isGlobal: false, isFunction: scope.isFunction, securityCtx: scope.securityCtx, names: new Map(scope.names) };
      const { stmts, valueC } = this.compileBlockForValue(br.body, inner);
      return { condC, stmts, valueC };
    });
    let elseOut = null;
    if (node.elseBody) {
      const inner = { parent: scope, isGlobal: false, isFunction: scope.isFunction, securityCtx: scope.securityCtx, names: new Map(scope.names) };
      elseOut = this.compileBlockForValue(node.elseBody, inner);
    }
    this.blockDepth--;
    return (rt, L) => {
      for (const br of branches) {
        if (rt.truthy(br.condC(rt, L))) return br.valueC(rt, L);
      }
      if (elseOut) return elseOut.valueC(rt, L);
      return NaN;
    };
  }

  compileForRange(node, scope) {
    const fromC = this.compileExpr(node.from, scope);
    const toC = this.compileExpr(node.to, scope);
    const byC = node.by ? this.compileExpr(node.by, scope) : null;
    const varKey = this.mangleName(node.var);
    const inner = { parent: scope, isGlobal: false, isFunction: scope.isFunction, securityCtx: scope.securityCtx, names: new Map(scope.names) };
    inner.names.set(node.var, { kind: 'local', key: varKey, varKind: null, varip: false, vtype: null });
    this.blockDepth++;
    this.loopDepth++; // must precede the body: break/continue live inside it
    const { stmts } = this.compileBlockForValue(node.body, inner);
    this.blockDepth--;
    const out = (rt, L) => {
      const from = Math.trunc(fromC(rt, L));
      const to = Math.trunc(toC(rt, L));
      let by = byC ? Math.trunc(byC(rt, L)) : 1;
      if (!(by > 0 || by < 0)) by = 1;
      const savedCtrl = rt.ctrl; rt.ctrl = null;
      for (let v = from; by > 0 ? v <= to : v >= to; v += by) {
        L[varKey] = v;
        for (const st of stmts) { st(rt, L); if (rt.ctrl) break; }
        if (rt.ctrl === 'break') break;
        if (rt.ctrl === 'continue') { rt.ctrl = null; continue; }
        if (rt.ctrl) break;
      }
      rt.ctrl = savedCtrl;
    };
    this.loopDepth--;
    return out;
  }

  compileForIn(node, scope) {
    const collC = this.compileExpr(node.coll, scope);
    const valKey = this.mangleName(node.valVar);
    const keyKey = node.keyVar ? this.mangleName(node.keyVar) : null;
    const inner = { parent: scope, isGlobal: false, isFunction: scope.isFunction, securityCtx: scope.securityCtx, names: new Map(scope.names) };
    inner.names.set(node.valVar, { kind: 'local', key: valKey, varKind: null, varip: false, vtype: null });
    if (node.keyVar) inner.names.set(node.keyVar, { kind: 'local', key: keyKey, varKind: null, varip: false, vtype: null });
    this.blockDepth++;
    this.loopDepth++; // must precede the body: break/continue live inside it
    const { stmts } = this.compileBlockForValue(node.body, inner);
    this.blockDepth--;
    const out = (rt, L) => {
      const coll = collC(rt, L);
      let arr;
      if (Array.isArray(coll)) arr = coll.slice();
      else if (typeof coll === 'string') arr = coll.split('');
      else if (coll === undefined || coll === null || (typeof coll === 'number' && Number.isNaN(coll))) arr = []; // na: no elements
      else throw new Error('for-in expects an array or string');
      const savedCtrl = rt.ctrl; rt.ctrl = null;
      for (let k = 0; k < arr.length; k++) {
        if (keyKey) L[keyKey] = k;
        L[valKey] = arr[k];
        for (const st of stmts) { st(rt, L); if (rt.ctrl) break; }
        if (rt.ctrl === 'break') break;
        if (rt.ctrl === 'continue') { rt.ctrl = null; continue; }
        if (rt.ctrl) break;
      }
      rt.ctrl = savedCtrl;
    };
    this.loopDepth--;
    return out;
  }

  compileWhile(node, scope) {
    const condC = this.compileExpr(node.cond, scope);
    const inner = { parent: scope, isGlobal: false, isFunction: scope.isFunction, securityCtx: scope.securityCtx, names: new Map(scope.names) };
    this.blockDepth++;
    this.loopDepth++; // must precede the body: break/continue live inside it
    const { stmts } = this.compileBlockForValue(node.body, inner);
    this.blockDepth--;
    const out = (rt, L) => {
      const savedCtrl = rt.ctrl; rt.ctrl = null;
      let guard = 0;
      while (rt.truthy(condC(rt, L))) {
        if (++guard > 1e6) throw new Error('while loop exceeded 1,000,000 iterations');
        for (const st of stmts) { st(rt, L); if (rt.ctrl) break; }
        if (rt.ctrl === 'break') break;
        if (rt.ctrl === 'continue') { rt.ctrl = null; continue; }
        if (rt.ctrl) break;
      }
      rt.ctrl = savedCtrl;
    };
    this.loopDepth--;
    return out;
  }

  compileSwitch(node, scope, wantValue) {
    const subjC = node.subject ? this.compileExpr(node.subject, scope) : null;
    this.blockDepth++;
    const cases = node.cases.map((c) => {
      const matchC = c.isDefault ? null : this.compileExpr(c.match, scope);
      const inner = { parent: scope, isGlobal: false, isFunction: scope.isFunction, securityCtx: scope.securityCtx, names: new Map(scope.names) };
      let valueC;
      if (c.value && c.value.type === 'Block') {
        const b = this.compileBlockForValue(c.value, inner);
        valueC = b.valueC;
      } else {
        valueC = this.compileExpr(c.value, inner);
      }
      return { matchC, valueC, isDefault: c.isDefault };
    });
    this.blockDepth--;
    return (rt, L) => {
      const subj = subjC ? subjC(rt, L) : undefined;
      for (const c of cases) {
        if (c.isDefault) return c.valueC ? c.valueC(rt, L) : NaN;
        if (subjC ? c.matchC(rt, L) === subj : rt.truthy(c.matchC(rt, L))) {
          return c.valueC ? c.valueC(rt, L) : NaN;
        }
      }
      return NaN;
    };
  }

  // compileFunction(node, scope, exports, moduleAlias):
  //  * scope      — declaring scope (global or module)
  //  * exports    — non-null for `export` declarations in libraries: the
  //                 module namespace the function is published under
  //  * moduleAlias— the importing alias, used to qualify exported type and
  //                 method names ('zigzag.Pivot', 'zigzag.ZigZag.update')
  compileFunction(node, scope, exports, moduleAlias) {
    const name = node.name;
    const fnIdx = this.fns.length;
    const fnObj = { name, invoke: null };
    this.fns.push(fnObj);
    this.fnNodes[fnIdx] = node; // S5: security variants re-compile from the AST
    this.fnNodes[fnIdx].modScope = scope.isModule ? scope : null;
    if (scope.isModule) {
      // module function: visible only through the module scope / namespace
      if (scope.names.has(name)) this.err(`'${name}' is already declared in library '${scope.modulePath}'`, node.declLine);
      scope.names.set(name, { kind: 'fn', fnIdx, intReturn: false });
    } else {
      this.fByName.set(name, { kind: 'fn', fnIdx, intReturn: false });
      scope.names.set(name, { kind: 'fn', fnIdx, intReturn: false });
    }
    if (exports) exports.fns.set(name, fnIdx);

    // type names resolve through the declaring scope chain (fScope carries no
    // types map of its own; lookupType walks parents)
    const fScope = { parent: scope, isGlobal: false, isFunction: true, names: new Map() };
    this.blockDepth++;
    const params = node.params.map((p) => {
      const key = this.mangleName(p.name);
      const histId = this.histNames.has(p.name) ? ++this.nSites : 0;
      const defC = p.def ? this.compileExpr(p.def, fScope) : null;
      fScope.names.set(p.name, { kind: 'local', key, histId, varKind: null, varip: false, vtype: p.vtype });
      return { key, defC, histId };
    });
    const savedLoopDepth = this.loopDepth;
    this.loopDepth = 0;
    const { stmts, valueC } = this.compileBlockForValue(node.body, fScope);
    this.loopDepth = savedLoopDepth;
    this.blockDepth--;

    fnObj.invoke = (rt, args) => {
      if (rt._fnDepth > 200) throw new Error('Function recursion too deep');
      const L = Object.create(null);
      for (let p = 0; p < params.length; p++) {
        const spec = params[p];
        const v = p < args.length && args[p] !== undefined ? args[p] : (spec.defC ? spec.defC(rt, L) : NaN);
        L[spec.key] = v;
        if (spec.histId) rt.histWrite(spec.histId, v);
      }
      rt._fnDepth = (rt._fnDepth || 0) + 1;
      try {
        return valueC(rt, L);
      } finally {
        rt._fnDepth--;
      }
    };
    // crude int-return inference for `/` semantics
    if (node.body && node.body.type === 'Block' && node.body.body.length) {
      const last = node.body.body[node.body.body.length - 1];
      if (last.type === 'ExprStmt') fnObj.intReturn = inferInt(last.expr, this.makeCtx(fScope));
      // R1 rule 6/7: a function annotated `=> Enum` returns its value in the
      // last statement — a plain string there is the same error as anywhere
      const en = this.enumOfType(node.retVtype, fScope);
      if (en && last.type === 'ExprStmt') this.checkEnumAssign(en, last.expr, `the return value of '${name}()'`, fScope, last.line || node.declLine);
    }
    if (scope.isModule) {
      scope.names.set(name, { kind: 'fn', fnIdx, intReturn: !!fnObj.intReturn });
    } else {
      this.fByName.set(name, { kind: 'fn', fnIdx, intReturn: !!fnObj.intReturn });
      scope.names.set(name, { kind: 'fn', fnIdx, intReturn: !!fnObj.intReturn });
    }

    // D2.6 method registration — dispatch key is the RECEIVER's type tag:
    //  * user type      -> qualified name ('Gap', 'zigzag.Pivot')
    //  * builtin object -> the drawing kind ('table', 'label', …)
    //  * array<T>       -> 'array.float' / 'array.bool' / 'array.Type' (+ wildcard)
    if (node.isMethod && node.params.length) {
      const recv = node.params[0];
      const rest = node.params.slice(1).map((p) => p.name);
      let key = null;
      if (recv.vtype && /^array</.test(recv.vtype)) {
        const inner = recv.vtype.slice(6, -1);
        const elems = inner === 'int' || inner === 'float' ? ['array.float'] : inner === 'bool' ? ['array.bool']
          : inner === 'string' ? ['array.string'] : ['array.' + this.qualifyTypeName(inner, scope), 'array.*'];
        for (const e of elems) this.methods.set(e + '.' + name, { fnIdx, params: rest });
        let list = this.arrayMethods.get(name);
        if (!list) this.arrayMethods.set(name, (list = []));
        for (const e of elems) list.push({ elem: e === 'array.*' ? '*' : e.slice(6), fnIdx, params: rest });
      } else if (recv.vtype) {
        const t = this.lookupType(recv.vtype, scope);
        key = (t ? t.qname : recv.vtype) + '.' + name;
        this.methods.set(key, { fnIdx, params: rest });
      }
    }
  }

  // qualify a type name written inside `scope` (module or importer) to its
  // dispatch tag: module types carry the importing alias prefix
  qualifyTypeName(name, scope) {
    const t = this.lookupType(name, scope);
    return t ? t.qname : name;
  }

  // argument closures for a user/library function call, mapping named
  // arguments onto the declared parameter names (D1.4-style strictness)
  userCallArgCs(fnIdx, node, scope) {
    const fnNode = this.fnNodes[fnIdx];
    const pnames = fnNode.params.map((p) => p.name);
    // a library function's parameter types are its own module's names
    const declScope = fnNode.modScope || scope;
    const argC = (idx, a) => {
      // R1 rule 7: an enum-typed parameter takes members of that enum only
      const p = fnNode.params[idx];
      const en = p ? this.enumOfType(p.vtype, declScope) : null;
      if (en) this.checkEnumAssign(en, a.value, `argument '${p.name}' of '${this.fns[fnIdx].name}()'`, scope, node.line);
      return this.compileExpr(a.value, scope);
    };
    if (!node.args.some((a) => a.name)) return node.args.map((a, k) => argC(k, a));
    const argCs = new Array(pnames.length).fill(null);
    let pos = 0;
    for (const a of node.args) {
      if (a.name) {
        const idx = pnames.indexOf(a.name);
        if (idx < 0) this.err(`Unknown argument '${a.name}' for function '${this.fns[fnIdx].name}'`, node.line);
        if (argCs[idx]) this.err(`argument '${a.name}' passed twice for function '${this.fns[fnIdx].name}'`, node.line);
        argCs[idx] = argC(idx, a);
      } else {
        if (pos >= pnames.length) this.err(`Too many arguments for function '${this.fns[fnIdx].name}'`, node.line);
        if (pos < pnames.length) argCs[pos] = argC(pos, a);
        pos++;
      }
    }
    return argCs;
  }

  // first-declared parameter list for a user method name — used for
  // named-argument mapping at call sites (overloads share param names in
  // practice; the runtime still dispatches by receiver type)
  userMethodParams(name) {
    for (const info of this.methods.values()) {
      if (info.params && this.fns[info.fnIdx] && this.fns[info.fnIdx].name === name) return info.params;
    }
    for (const list of this.arrayMethods.values()) {
      for (const info of list) {
        if (info.params && this.fns[info.fnIdx] && this.fns[info.fnIdx].name === name) return info.params;
      }
    }
    return null;
  }

  // S5: a user function called inside a request.security expression is
  // re-compiled as a *variant*: same AST, its own scope chain rooted at a
  // restricted scope, and its own call-site ids. The variant's closures run
  // with the security sub-runtime as `rt`, so every ta.* site inside gets
  // state keyed in the sub-runtime and follows its rollback discipline —
  // the sub-runtime's execBar() rollbacks restore those sites on every
  // tick, exactly like main-context sites.
  // Purity rules while compiling (compile-time errors):
  //   * reading a plain global — allowed, captured via secGV (main context)
  //   * reading a `var`/`varip` global — rejected: its value is a function
  //     of the bar timeline and would be silently re-derived per HTF bar
  //   * assigning any global — rejected: the write would land on the
  //     sub-runtime's empty globals array and disappear
  compileSecurityFnCall(fnIdx, callNode, scope) {
    let variant = this.secFnVariants.get(fnIdx);
    if (variant === undefined) {
      variant = this.compileSecurityFnVariant(fnIdx);
      this.secFnVariants.set(fnIdx, variant);
    }
    const argCs = this.userCallArgCs(fnIdx, callNode, scope);
    return (rt, L) => {
      const vals = new Array(argCs.length);
      for (let k = 0; k < argCs.length; k++) vals[k] = argCs[k] ? argCs[k](rt, L) : undefined;
      return variant.invoke(rt, vals);
    };
  }

  compileSecurityFnVariant(fnIdx) {
    const node = this.fnNodes[fnIdx];
    // module functions re-compile with their module scope attached, so
    // sibling functions, module globals and types stay resolvable
    const fScope = { parent: node.modScope || null, isGlobal: false, isFunction: true, securityCtx: true, names: new Map() };
    this.blockDepth++;
    const params = node.params.map((p) => {
      const key = this.mangleName(p.name);
      const histId = this.histNames.has(p.name) ? ++this.nSites : 0;
      const defC = p.def ? this.compileExpr(p.def, fScope) : null;
      fScope.names.set(p.name, { kind: 'local', key, histId, varKind: null, varip: false, vtype: p.vtype });
      return { key, defC, histId };
    });
    const savedLoopDepth = this.loopDepth;
    this.loopDepth = 0;
    const { valueC } = this.compileBlockForValue(node.body, fScope);
    this.loopDepth = savedLoopDepth;
    this.blockDepth--;
    return {
      name: node.name,
      invoke(rt, args) {
        if (rt._fnDepth > 200) throw new Error('Function recursion too deep');
        const L = Object.create(null);
        for (let p = 0; p < params.length; p++) {
          const spec = params[p];
          const v = p < args.length && args[p] !== undefined ? args[p] : (spec.defC ? spec.defC(rt, L) : NaN);
          L[spec.key] = v;
          if (spec.histId) rt.histWrite(spec.histId, v);
        }
        rt._fnDepth = (rt._fnDepth || 0) + 1;
        try {
          return valueC(rt, L);
        } finally {
          rt._fnDepth--;
        }
      },
    };
  }

  // compile a Block into {stmts, valueC}. ALL statements run through `stmts`;
  // `valueC` runs them and returns the last statement's value (na if the
  // last statement produces none). Statement closures return their value.
  compileBlockForValue(block, scope) {
    if (block === null || block === undefined) return { stmts: [], valueC: (rt, L) => NaN };
    if (block.type !== 'Block') { // inline expression body
      const e = this.compileExpr(block, scope);
      return { stmts: [], valueC: e };
    }
    const stmts = [];
    for (const st of block.body) {
      const fn = this.compileStmt(st, scope);
      if (fn) stmts.push(fn);
    }
    const valueC = (rt, L) => {
      let v = NaN;
      for (const st of stmts) v = st(rt, L);
      return v === undefined ? NaN : v;
    };
    return { stmts, valueC };
  }

  // ---------------- expressions ----------------
  compileExpr(node, scope) {
    switch (node.type) {
      case 'Num': { const v = node.v; return () => v; }
      case 'Str': { const v = node.v; return () => v; }
      case 'Color': { const v = node.v; return () => v; }
      case 'Bool': { const v = node.v; return () => v; }
      case 'Na': return () => NaN;
      case 'Ident': return this.compileIdent(node, scope, 0);
      case 'Index': return this.compileIndex(node, scope);
      case 'Member': return this.compileMember(node, scope);
      case 'Call': return this.compileCall(node, scope);
      case 'Tuple': {
        const items = node.items.map(i => this.compileExpr(i, scope));
        return (rt, L) => items.map(i => i(rt, L));
      }
      case 'Unary': {
        if (node.op === '-') { const e = this.compileExpr(node.e, scope); return (rt, L) => -(e(rt, L)); }
        if (node.op === 'not') { const e = this.compileExpr(node.e, scope); return (rt, L) => !rt.truthy(e(rt, L)); }
        this.err('Unknown unary operator ' + node.op, node.line);
        break;
      }
      case 'Binary': {
        const l = this.compileExpr(node.l, scope);
        const r = this.compileExpr(node.r, scope);
        const ctx = this.makeCtx(scope);
        switch (node.op) {
          case '+': return (rt, L) => l(rt, L) + r(rt, L);
          case '-': return (rt, L) => l(rt, L) - r(rt, L);
          case '*': return (rt, L) => l(rt, L) * r(rt, L);
          case '/': {
            if (inferInt(node.l, ctx) && inferInt(node.r, ctx)) {
              return (rt, L) => { const b = r(rt, L); const a = l(rt, L); return rt.idiv(a, b); };
            }
            return (rt, L) => l(rt, L) / r(rt, L);
          }
          case '%': return (rt, L) => l(rt, L) % r(rt, L);
          case '==': return (rt, L) => l(rt, L) === r(rt, L);
          case '!=': return (rt, L) => l(rt, L) !== r(rt, L);
          case '<': return (rt, L) => l(rt, L) < r(rt, L);
          case '<=': return (rt, L) => l(rt, L) <= r(rt, L);
          case '>': return (rt, L) => l(rt, L) > r(rt, L);
          case '>=': return (rt, L) => l(rt, L) >= r(rt, L);
          // and/or short-circuit (Pine v5 semantics): the second operand is
          // evaluated only when it can change the result — guarded field and
          // method chains (rows() > 0 and m.row(...).last().f) stay safe
          case 'and': return (rt, L) => { const x = l(rt, L); return rt.truthy(x) ? rt.truthy(r(rt, L)) : false; };
          case 'or': return (rt, L) => { const x = l(rt, L); return rt.truthy(x) ? true : rt.truthy(r(rt, L)); };
          default: this.err('Unknown operator ' + node.op, node.line);
        }
        break;
      }
      case 'Ternary': {
        const c = this.compileExpr(node.cond, scope);
        const a = this.compileExpr(node.a, scope);
        const b = this.compileExpr(node.b, scope);
        return (rt, L) => (rt.truthy(c(rt, L)) ? a(rt, L) : b(rt, L));
      }
      case 'If': return this.compileIf(node, scope, true);
      case 'Switch': return this.compileSwitch(node, scope, true);
      default: this.err('Unsupported expression: ' + node.type, node.line);
    }
  }

  compileIdent(node, scope) {
    const b = this.lookup(node.name, scope);
    if (b) {
      if (b.kind === 'fn') this.err(`'${node.name}' is a function; call it with ()`, node.line);
      if (b.kind === 'global') {
        // S5 v2 (round 4): globals referenced inside request.security read
        // the MAIN context at call time (secGV), `var` globals included —
        // their value is whatever the main timeline holds at that moment,
        // which matches Pine. Writing them from a security context stays
        // rejected (compileAssign keeps that check).
        if (scope.securityCtx) { const g = b.gidx; return (rt, L) => rt.secGV(g); }
        const g = b.gidx; return (rt, L) => rt.gv(g);
      }
      const key = b.key; return (rt, L) => L[key];
    }
    if (BUILTIN_SERIES.has(node.name)) {
      const n = node.name; return (rt) => rt.src(n, 0);
    }
    switch (node.name) {
      case 'bar_index': return (rt) => rt.i;
      case 'last_bar_index': return (rt) => rt.bars.length - 1;
      case 'last_bar_time': return (rt) => rt.bars.time[rt.bars.length - 1];
      case 'time': return (rt) => rt.barTime();
      case 'time_close': return (rt) => rt.barTimeClose();
      case 'time_tradingday': return (rt) => rt.barTradingDay();
      // round 9: Pine's calendar builtins are both functions (year(time)) and
      // per-bar variables (year) — the variable form reads the current bar's
      // time (the corpus's VWAP script reaches `year % 10` once its
      // fundamentals calls compile)
      case 'year': case 'month': case 'dayofmonth': case 'dayofweek':
      case 'hour': case 'minute': case 'second': {
        const part = node.name;
        return (rt) => rt.timePart(part, []);
      }
    }
    if (NAMESPACES.has(node.name)) this.err(`'${node.name}' is a namespace; use it as ${node.name}.something`, node.line);
    const en = this.lookupEnum(node.name, scope);
    if (en) this.err(`'${node.name}' is an enum type; use one of its members: ${node.name}.${en.members.keys().next().value}`, node.line);
    this.err(`Unknown identifier '${node.name}'`, node.line);
  }

  compileIndex(node, scope) {
    // history reference: series[expr]
    const offC = this.compileExpr(node.offset, scope);
    if (node.base.type === 'Ident') {
      const name = node.base.name;
      const b = this.lookup(name, scope);
      if (b) {
        if (b.kind === 'global') {
          // S5 v2 (round 4): history reads on globals inside request.security
          // resolve against the MAIN context's committed history (parentRt);
          // the sub-runtime has no timeline of its own for script globals.
          const g = b.gidx;
          if (scope.securityCtx) {
            return (rt, L) => {
              const prt = rt.parentRt || rt;
              return prt.gget(g, Math.trunc(offC(rt, L)));
            };
          }
          return (rt, L) => rt.gget(g, Math.trunc(offC(rt, L)));
        }
        if (b.kind === 'local') {
          // local history (D2.1): buffers exist only when the pre-pass
          // flagged the name, so reads are always backed by writes.
          // Inside request.security the buffers live on the MAIN runtime
          // (locals of the enclosing function are main-context values).
          if (b.histId) {
            const hid = b.histId;
            if (scope.securityCtx) {
              return (rt, L) => {
                const prt = rt.parentRt || rt;
                return prt.histRead(hid, Math.trunc(offC(rt, L)));
              };
            }
            return (rt, L) => rt.histRead(hid, Math.trunc(offC(rt, L)));
          }
          this.err(`History referencing with [] is not supported on local variable '${name}'`, node.line);
        }
        if (b.kind === 'fn') this.err('Cannot index a function call result', node.line);
      }
      if (BUILTIN_SERIES.has(name)) {
        const n = name;
        return (rt, L) => rt.src(n, Math.trunc(offC(rt, L)));
      }
      // history on scalar builtins: time_close[1], time[2], bar_index[n]...
      const histRead = HISTABLE_BUILTINS[name];
      if (histRead) {
        return (rt, L) => histRead(rt, rt.i - Math.trunc(offC(rt, L)));
      }
      this.err(`Unknown identifier '${name}'`, node.line);
    }
    // series history on any expression result (D1.10): in Pine every
    // expression is a series, so `f(x)[1]`, `(a + b)[2]`, `arr.get(0)[1]`
    // read the per-site value ring recorded at each bar.
    const baseC = this.compileExpr(node.base, scope);
    const histId = ++this.nSites;
    return (rt, L) => {
      const v = baseC(rt, L);
      const off = Math.trunc(offC(rt, L));
      return rt.histRecord(histId, v, off);
    };
  }

  compileMember(node, scope) {
    const dotted = dottedName(node);
    // R1 (round 8): enum member — a compile-time constant equal to its
    // string value; an unknown member is a compile error naming the member
    const en = this.enumOf(node.obj, scope);
    if (en) {
      const m = en.members.get(node.name);
      if (!m) this.err(`enum '${en.name}' has no member '${node.name}' (members: ${[...en.members.keys()].join(', ')})`, node.line);
      const v = m.value;
      return () => v;
    }
    if (dotted) {
      const root = dotted.split('.')[0];
      // namespace members resolve as namespaces even when a user variable
      // shares the root name (TV semantics: a script with a `timeframe`
      // string variable still reads timeframe.period as the builtin).
      // Method CALLS on such variables (display.addCell) are dispatched in
      // compileCall via the root-binding check.
      const isNs = NAMESPACES.has(root) || BUILTIN_SERIES.has(root);
      if (isNs) {
        // round 9 (R4.2): the unqualified fundamentals field constants are
        // field tokens — the number where a number is expected, the
        // group/key where the request.* call forms want it
        if (FUND_TOKEN_NS.has(root)) {
          const group = root, field = node.name;
          return (rt) => rt.fundField(group, field);
        }
        if (dotted in CONSTS) { const v = CONSTS[dotted]; return () => v; }
        // strategy.* variables (strategy.position_size, strategy.equity, ...)
        // read the broker emulator's state
        if (root === 'strategy' && STRATEGY_VARS.has(node.name)) {
          if (scope.securityCtx) this.err(`'${dotted}' is not available inside request.security (strategy state belongs to the chart's symbol)`, node.line);
          const vn = node.name;
          return (rt) => rt.stratVar(vn);
        }
        if (root === 'barstate') { const k = node.name; return (rt) => rt.barstate(k); }
        if (root === 'syminfo') { const k = node.name; return (rt) => rt.configValue(k); }
        if (root === 'timeframe') { const k = node.name; return (rt) => rt.timeframeValue(k); }
        // format.mintick is dynamic (config.mintick); the rest of format.*
        // is const and already resolved above
        if (root === 'format' && node.name === 'mintick') return (rt) => (rt.config.mintick === undefined ? NaN : rt.config.mintick);
        // S4: chart.* viewport constants — config.visibleRange (unix seconds)
        // and config.backgroundColor/foregroundColor; na when the host did
        // not inject them (never a guess, never 0)
        if (root === 'chart') { const k = node.name; return (rt) => rt.chartValue(k); }
        // R11 + round 9 (R4.2): request.earnings.* and any other fundamentals
        // member is a field token — the field's number where a number is
        // expected (config.fundamentals, na when unset), its group/key where
        // the request.* call forms want it
        if (root === 'request' && node.obj && node.obj.type === 'Member'
            && node.obj.obj && node.obj.obj.name === 'request') {
          const group = node.obj.name; // 'earnings', 'financial', 'dividends', ...
          if (group !== 'security' && group !== 'security_lower_tf') {
            const field = node.name;
            return (rt) => rt.fundField(group, field);
          }
        }
        if (dotted === 'na') return () => NaN;
        // variable-style builtins: `ta.obv`, `ta.pvt` are used without () in
        // Pine; they still need per-site state, so compile as zero-arg calls
        if (VAR_STYLE_FNS.has(dotted)) {
          const siteId = ++this.nSites;
          const name = dotted;
          return (rt, L) => rt.call(name, siteId, []);
        }
        // D3.1: label.all / line.all / box.all — the live handle list (a
        // slice, so `for x in label.all` + `x.delete()` is safe)
        if (DRAWING_NS.has(root) && node.name === 'all') {
          const kind = root;
          return (rt) => rt.drawingAll(kind);
        }
        // e.g. ta.sma used as a value (not called)
        if (IMPLS[dotted] !== undefined) this.err(`'${dotted}' must be called as a function`, node.line);
        // S7: unimplemented drawing members (label.all, line.set_xy, ...)
        // fall through to the uniform drawing message, not a generic error
        if (DRAWING_NS.has(root)) this.err(DRAWING_MSG(dotted), node.line);
        this.err(`Unknown constant '${dotted}'`, node.line);
      }
    }
    // module namespace member used as a value: alias.fn (must be called),
    // or an unexported member of a library
    if (dotted && node.obj && node.obj.type === 'Ident') {
      const mod = this.modulesByName.get(node.obj.name);
      if (mod) {
        if (mod.exports.fns.has(node.name)) this.err(`'${dotted}' must be called as a function`, node.line);
        if (mod.exports.types.has(node.name)) this.err(`'${dotted}' is a type; construct values with ${dotted}.new(...)`, node.line);
        this.err(`'${node.name}' is not exported by library '${mod.path}' (imported as '${node.obj.name}')`, node.line);
      }
    }
    // D2.6: field read on a user-type value (p.y, this.boxes, lastP.start.price)
    // — also covers chart.point fields and drawing handles reached through
    // fields. Validation is static when the declared type is known.
    const litType = { Num: 'number', Str: 'string', Bool: 'bool', Color: 'color' }[node.obj.type];
    if (litType) this.err(`Cannot access field '${node.name}' on a ${litType} value (user object required)`, node.line);
    const t = this.staticTypeOf(node.obj, scope);
    if (t && !t.fields.some((f) => f.name === node.name)) {
      this.err(`type '${t.qname}' has no field '${node.name}'`, node.line);
    }
    const objC = this.compileExpr(node.obj, scope);
    const fname = node.name;
    return (rt, L) => {
      const o = objC(rt, L);
      if (o === null || o === undefined || typeof o !== 'object' || o.__t === undefined) {
        const got = o === null || o === undefined ? 'na' : (Number.isNaN(o) ? 'na' : typeof o);
        throw new Error(`Cannot read field '${fname}' of a value of type ${got} (a user object is required)`);
      }
      const v = o[fname];
      return v === undefined ? NaN : v;
    };
  }

  compileCall(node, scope) {
    const callee = node.callee;
    let dotted = dottedName(callee);

    // R1 (round 8): enum members are constants, not functions; an enum has
    // no constructor
    if (callee.type === 'Member') {
      const cen = this.enumOf(callee.obj, scope);
      if (cen) {
        const first = cen.members.keys().next().value;
        if (callee.name === 'new') this.err(`'${cen.name}' is an enum type, not a user-defined type — use a member such as ${cen.name}.${first}`, node.line);
        if (!cen.members.has(callee.name)) this.err(`enum '${cen.name}' has no member '${callee.name}' (members: ${[...cen.members.keys()].join(', ')})`, node.line);
        this.err(`'${dotted}' is an enum member (a const string), not a function`, node.line);
      }
    }

    // generic input(defval, ...) — v4-style: rewrite to the typed form by
    // inferring the defval literal's type (D1.3)
    if (dotted === 'input') {
      // The default is the `defval = ...` argument when the call names it;
      // otherwise it is the first argument, but only if that argument is
      // positional. Calls may mix the two, e.g.
      // input(close, "Source", tooltip = TT_SOURCE), so "has any named
      // argument" is not a valid test for "defval is named".
      const defArg = node.args.find((a) => a.name === 'defval')
        || (node.args.length && !node.args[0].name ? node.args[0] : null);
      const defNode = defArg ? defArg.value : null;
      let target = 'input.float';
      if (defNode) {
        if (defNode.type === 'Ident' && BUILTIN_SERIES.has(defNode.name)) {
          // input(close, "Source") is a source input, not a scalar: a scalar
          // would freeze the series at the value it had on the first bar.
          // Carry the series name so the runtime can resolve it per bar.
          target = 'input.source';
          defArg.value = { type: 'Str', v: defNode.name, line: defNode.line };
        }
        else if (defNode.type === 'Num') target = (defNode.isFloat || !Number.isInteger(defNode.v)) ? 'input.float' : 'input.int';
        else if (defNode.type === 'Bool') target = 'input.bool';
        else if (defNode.type === 'Str') target = 'input.string';
        else if (defNode.type === 'Color') target = 'input.color';
        // round 8: an enum member default makes it input.enum
        else if (defNode.type === 'Member' && this.enumOf(defNode.obj, scope)) target = 'input.enum';
      }
      dotted = target;
    }

    // input.source(hl2, ...) — the runtime resolves a source input by name, so
    // a bare series default must become its name rather than a bar-0 value.
    // Same positional-vs-named caveat as the generic input() rewrite above.
    if (dotted === 'input.source') {
      const srcArg = node.args.find((a) => a.name === 'defval')
        || (node.args.length && !node.args[0].name ? node.args[0] : null);
      const d0 = srcArg && srcArg.value;
      if (d0 && d0.type === 'Ident' && BUILTIN_SERIES.has(d0.name)) {
        srcArg.value = { type: 'Str', v: d0.name, line: d0.line };
      }
    }

    // D2.6: user-type constructor — Name.new(...) / alias.Name.new(...)
    // (chart.point.new is a namespace-rooted builtin and resolves below)
    if (callee.type === 'Member' && callee.name === 'new') {
      if (callee.obj && callee.obj.type === 'Ident') {
        const t = this.lookupType(callee.obj.name, scope);
        if (t) return this.compileCtorCall(t, node, scope);
      } else if (callee.obj && callee.obj.type === 'Member' && callee.obj.obj && callee.obj.obj.type === 'Ident') {
        const mod = this.modulesByName.get(callee.obj.obj.name);
        if (mod) {
          const t = mod.exports.types.get(callee.obj.name);
          if (t) return this.compileCtorCall(t, node, scope);
          this.err(`'${callee.obj.name}' is not an exported type of library '${mod.path}'`, node.line);
        }
        const qname = dottedName(callee.obj);
        const t2 = qname ? this.types.get(qname) : null;
        if (t2) return this.compileCtorCall(t2, node, scope);
      }
    }

    // D3.3: library namespace call — alias.fn(...) — resolved before the
    // builtin namespaces so an unaliased `import TradingView/ta/12` binds
    // `ta.requestVolumeDelta` to the library while `ta.sma` (not exported)
    // still falls through to the builtin.
    if (callee.type === 'Member' && callee.obj && callee.obj.type === 'Ident') {
      const rootName = callee.obj.name;
      const shadowed = this.lookup(rootName, scope);
      if (!shadowed || shadowed.kind === 'module') {
        const mod = this.modulesByName.get(rootName);
        if (mod) {
          if (mod.exports.fns.has(callee.name)) {
            const fnIdx = mod.exports.fns.get(callee.name);
            // S5: inside request.security, library functions run as variants
            // on the sub-runtime, exactly like script functions
            if (scope.securityCtx) return this.compileSecurityFnCall(fnIdx, node, scope);
            const argCs = this.userCallArgCs(fnIdx, node, scope);
            const callSite = ++this.nCallSites;
            return (rt, L) => {
              const vals = new Array(argCs.length);
              for (let k = 0; k < argCs.length; k++) vals[k] = argCs[k] ? argCs[k](rt, L) : undefined;
              return rt.callUser(fnIdx, vals, callSite);
            };
          }
          // not exported: fall through to builtins when the alias collides
          // with a builtin namespace ('ta'), otherwise a strict error
          if (!NAMESPACES.has(rootName)) {
            if (mod.exports.types.has(callee.name)) {
              this.err(`'${rootName}.${callee.name}' is a type; construct values with ${rootName}.${callee.name}.new(...)`, node.line);
            }
            this.err(`'${callee.name}' is not exported by library '${mod.path}' (imported as '${rootName}')`, node.line);
          }
        }
      }
    }

    // user function call?
    if (callee.type === 'Ident') {
      const b = this.lookup(callee.name, scope);
      if (b && b.kind === 'fn') {
        // S5: inside request.security, user functions run on the sub-runtime
        // via a security-compiled variant (per-call-site state keyed there)
        if (scope.securityCtx) return this.compileSecurityFnCall(b.fnIdx, node, scope);
        const fnIdx = b.fnIdx;
        const argCs = this.userCallArgCs(fnIdx, node, scope);
        const callSite = ++this.nCallSites;
        return (rt, L) => {
          const vals = new Array(argCs.length);
          for (let k = 0; k < argCs.length; k++) vals[k] = argCs[k] ? argCs[k](rt, L) : undefined;
          return rt.callUser(fnIdx, vals, callSite);
        };
      }
      if (!b && !IMPLS[callee.name] && !IMPLS[dotted] && !BUILTIN_SERIES.has(callee.name)) {
        if (scope.securityCtx && this.fByName.has(callee.name)) {
          // restricted security scopes carry no fn bindings — resolve by name
          return this.compileSecurityFnCall(this.fByName.get(callee.name).fnIdx, node, scope);
        }
        this.err(`Unknown function '${callee.name}'`, node.line);
      }
    }

    if (dotted && UNSUPPORTED[dotted]) this.err(UNSUPPORTED[dotted], node.line);
    // S7: unimplemented drawing members get the uniform message before the
    // resolution falls through to generic errors (implemented members are
    // in IMPLS/CONSTS and pass this check untouched)
    if (dotted && DRAWING_NS.has(dotted.split('.')[0])
        && IMPLS[dotted] === undefined && !(dotted in CONSTS)) {
      this.err(DRAWING_MSG(dotted), node.line);
    }

    // method call on a value: obj.name(args) where obj is not a namespace.
    // A scope binding with the root name shadows the builtin namespace
    // (technical-ratings has a table variable named `display`).
    if (callee.type === 'Member') {
      const root = dotted ? dotted.split('.')[0] : null;
      // a user variable may share a namespace root name (`display` table,
      // `line` local, `timeframe` string): a dotted name that resolves to a
      // KNOWN builtin function still calls the builtin (TV semantics);
      // anything else dispatches as a method on the variable
      const rootBound = root ? this.lookup(root, scope) : null;
      const builtinCall = dotted && (IMPLS[dotted] !== undefined || UNSUPPORTED[dotted] || (dotted in CONSTS));
      const isNamespace = root && (!rootBound || builtinCall) && (NAMESPACES.has(root) || BUILTIN_SERIES.has(root));
      if (!isNamespace) {
        const objC = this.compileExpr(callee.obj, scope);
        const m = callee.name;
        // R1 rule 7: enum-typed collection slots (arr.push("text") is an error)
        this.checkCollectionEnumCall(callee.obj, m, node.args, scope, node.line);
        // compile-time numeric check for method syntax on a matrix whose
        // element type is known (m.sum() on a matrix<string>) — the same
        // rule checkMatrixCall enforces for the namespace form
        if (MATRIX_NUMERIC.has(m)) {
          const et = this.matrixElemTypeOf(callee.obj, scope);
          if (et && et !== 'int' && et !== 'float') {
            this.err(`matrix.${m}() requires a numeric matrix (matrix<int> or matrix<float>); this is matrix<${et}>`, node.line);
          }
        }
        // named method arguments (e.g. t.cell(0, 0, "x", text_color=...)):
        // METHODS entries may carry a `params` array for positional mapping;
        // user methods (D2.6) carry their declared parameter names
        const mparams = (METHODS[m] && METHODS[m].params) || this.userMethodParams(m);
        const hasNamed = node.args.some(a => a.name);
        let argCs;
        if (hasNamed && mparams) {
          const len = mparams.length;
          argCs = new Array(len).fill(null);
          let pos = 0;
          for (const a of node.args) {
            if (a.name) {
              const idx = mparams.indexOf(a.name);
              if (idx >= 0) argCs[idx] = this.compileExpr(a.value, scope);
            } else if (pos < len) {
              argCs[pos] = this.compileExpr(a.value, scope);
              pos++;
            }
          }
        } else {
          argCs = node.args.map(a => this.compileExpr(a.value, scope));
        }
        return (rt, L) => {
          const vals = new Array(argCs.length);
          for (let k = 0; k < argCs.length; k++) vals[k] = argCs[k] ? argCs[k](rt, L) : undefined;
          return rt.callMethod(objC(rt, L), m, vals);
        };
      }
    }

    // stdlib call
    if (dotted && IMPLS[dotted] !== undefined) {
      const impl = IMPLS[dotted];
      // R1 rule 7 through the namespace form: array.push(a, v) / map.put(m, k, v)
      if ((dotted.startsWith('array.') || dotted.startsWith('map.')) && node.args.length && !node.args[0].name) {
        this.checkCollectionEnumCall(node.args[0].value, dotted.split('.')[1], node.args.slice(1), scope, node.line);
      }
      // R1 rule 7: the initial value of array.new<Enum>(size, initial_value) …
      if (dotted === 'array.new' && callee.targs) {
        const en = this.enumOfType(callee.targs, scope);
        // the value is the named `initial_value`, else the second positional argument
        const init = node.args.find((a) => a.name === 'initial_value')
          || (node.args.length > 1 && !node.args[1].name && !node.args[0].name ? node.args[1] : null);
        if (en && init) this.checkEnumAssign(en, init.value, `an element of array<${en.name}>`, scope, node.line);
      }
      // … and every element of array.from<Enum>(a, b, …)
      if (dotted === 'array.from' && callee.targs) {
        const en = this.enumOfType(callee.targs, scope);
        if (en) for (const a of node.args) this.checkEnumAssign(en, a.value, `an element of array<${en.name}>`, scope, node.line);
      }
      if (dotted.startsWith('strategy.')) {
        if (!this.isStrategy) this.err(`'${dotted}' requires a strategy() declaration (this script is an indicator)`, node.line);
        if (scope.securityCtx) {
          if (STRATEGY_ORDER_FNS.has(dotted)) this.err(`'${dotted}' cannot place orders inside request.security: orders are filled on the chart symbol's own bars`, node.line);
          this.err(`'${dotted}' is not available inside request.security (strategy state belongs to the chart's symbol)`, node.line);
        }
      }
      let params = PARAMS[dotted];
      const ignored = IGNORED_PARAMS[dotted];
      if (node.args.some(a => a.name) && !params && !ignored) {
        this.err(`Named arguments are not supported for '${dotted}'`, node.line);
      }
      // request.security and request.security_lower_tf (round 9) pass their
      // expression as a CLOSURE — it must execute inside the sub-runtime,
      // with the enclosing frame (so simple locals/params keep their values)
      const isSecurity = dotted === 'request.security' || dotted === 'request.security_lower_tf';
      let argCs;
      if (params || ignored) {
        const len = params ? params.length : 0;
        argCs = new Array(len).fill(null);
        let pos = 0;
        for (const a of node.args) {
          if (a.name) {
            const idx = params ? params.indexOf(a.name) : -1;
            if (idx < 0) {
              // known-but-ignored argument (D1.2/D1.6): accepted, not passed
              if (ignored && ignored.includes(a.name)) continue;
              this.err(`Unknown argument '${a.name}' for ${dotted}`, node.line);
            }
            argCs[idx] = this.compileExpr(a.value, isSecurity && idx === 2 ? this.restrictedScope(scope) : scope);
          } else {
            if (pos >= len && !(len === 0)) this.err(`Too many arguments for '${dotted}'`, node.line);
            if (pos < len) {
              argCs[pos] = this.compileExpr(a.value, isSecurity && pos === 2 ? this.restrictedScope(scope) : scope);
            }
            pos++;
          }
        }
        // input.source default: a built-in series name as a string
        if (dotted === 'input.source' && argCs[0] === null) argCs[0] = () => 'close';
      } else {
        argCs = node.args.map(a => this.compileExpr(a.value, scope));
      }
      const name = dotted;
      const siteId = impl.site === false ? -1 : ++this.nSites;
      if (impl.argc !== undefined && node.args.length < impl.argc) {
        this.err(`'${dotted}' expects at least ${impl.argc} arguments`, node.line);
      }
      if (dotted.startsWith('matrix.')) {
        this.checkMatrixCall(dotted, node, scope);
        // matrix.new<T>(…) carries its element type as a hidden 4th argument
        if (dotted === 'matrix.new' && callee.targs) {
          const et = callee.targs;
          argCs.push(() => et);
        }
      }
      // request.security's expression argument is passed as a CLOSURE — it
      // must execute inside the sub-runtime, with the enclosing frame (so
      // simple locals/params keep their values).
      if (isSecurity) {
        return (rt, L) => {
          const vals = new Array(argCs.length);
          for (let k = 0; k < argCs.length; k++) {
            vals[k] = argCs[k] ? (k === 2 ? ((subRt) => argCs[2](subRt, L)) : argCs[k](rt, L)) : undefined;
          }
          return rt.call(name, siteId, vals);
        };
      }
      if (siteId === -1) {
        return (rt, L) => {
          const vals = new Array(argCs.length);
          for (let k = 0; k < argCs.length; k++) vals[k] = argCs[k] ? argCs[k](rt, L) : undefined;
          return rt.call(name, -1, vals);
        };
      }
      return (rt, L) => {
        const vals = new Array(argCs.length);
        for (let k = 0; k < argCs.length; k++) vals[k] = argCs[k] ? argCs[k](rt, L) : undefined;
        return rt.call(name, siteId, vals);
      };
    }

    if (dotted) {
      // method call on namespace member value? e.g. array var .get — handled above
      this.err(`Unknown function '${dotted}'`, node.line);
    }
    this.err(`Unknown function call`, node.line);
  }

  // ---------------- const evaluation (declaration + static args) ----------------
  constEvalCallArgs(callNode, name) {
    const params = PARAMS[name] || [];
    const ignored = IGNORED_PARAMS[name];
    const out = {};
    let pos = 0;
    for (const a of callNode.args) {
      let idx = pos;
      if (a.name) {
        idx = params.indexOf(a.name);
        if (idx < 0) {
          // known-but-ignored declaration argument (D1.2): accept, don't use
          if (ignored && ignored.includes(a.name)) continue;
          this.err(`Unknown argument '${a.name}' for ${name}`, callNode.line);
        }
      }
      else if (idx < params.length) pos++;
      const v = this.constEval(a.value);
      if (v.ok) out[params[idx] ?? idx] = v.value;
    }
    return out;
  }

  constEval(node) {
    switch (node.type) {
      case 'Num': case 'Str': case 'Color': case 'Bool': return { ok: true, value: node.v };
      case 'Na': return { ok: true, value: NaN };
      case 'Unary': {
        if (node.op === '-') { const v = this.constEval(node.e); return v.ok ? { ok: true, value: -v.value } : { ok: false }; }
        return { ok: false };
      }
      case 'Binary': {
        const a = this.constEval(node.l), b = this.constEval(node.r);
        if (!a.ok || !b.ok) return { ok: false };
        switch (node.op) {
          case '+': return { ok: true, value: a.value + b.value };
          case '-': return { ok: true, value: a.value - b.value };
          case '*': return { ok: true, value: a.value * b.value };
          case '/': return { ok: true, value: a.value / b.value };
          default: return { ok: false };
        }
      }
      case 'Member': {
        const d = dottedName(node);
        if (d && d in CONSTS) return { ok: true, value: CONSTS[d] };
        // R1 rule 8: an enum member is a const — its value is its string
        const en = this.enumOf(node.obj, null);
        if (en) {
          const m = en.members.get(node.name);
          if (m) return { ok: true, value: m.value };
        }
        return { ok: false };
      }
      default: return { ok: false };
    }
  }

  // ---------------- scope utils ----------------
  lookup(name, scope) {
    let s = scope;
    while (s) {
      const b = s.names.get(name);
      if (b) return b;
      if (s.noGlobals) return null; // restricted scope (request.security expressions)
      s = s.parent;
    }
    return this.gByName.get(name) || null;
  }
  mangleName(name) { return name + '$' + (++this.mangle); }
  // Scope for request.security expressions: built-in series, inputs, ta.*,
  // simple script globals (read from the main context at call time), and —
  // since R13/R14 — the parameters/locals of the enclosing function(s).
  // Locals compile to plain `L[key]` reads and the expression closure is
  // invoked with the ENCLOSING frame, so the argument value is captured at
  // the call site, not re-derived. User functions and history references
  // are still rejected with clear errors.
  restrictedScope(scope) {
    const names = new Map();
    let s = scope;
    while (s && s.parent !== null) {
      for (const [n, b] of s.names) if (b.kind === 'local') names.set(n, b);
      s = s.parent;
    }
    return { parent: null, isGlobal: false, isFunction: false, securityCtx: true, names };
  }
  makeCtx(scope) {
    const self = this;
    return {
      lookup: (n) => {
        const b = self.lookup(n, scope);
        if (b) return b;
        return null;
      },
    };
  }
}

function blockValueClosure() { return null; } // unused (kept for reference)

// the matrix argument of a matrix.* call: first positional, or id=/id1=
function firstMatrixArg(node) {
  for (const a of node.args) if (!a.name) return a.value;
  for (const a of node.args) if (a.name === 'id' || a.name === 'id1') return a.value;
  return null;
}
