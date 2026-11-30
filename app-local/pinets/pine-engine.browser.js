var PineEngineLib = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // pine-engine/index.js
  var index_exports = {};
  __export(index_exports, {
    BarSeries: () => BarSeries,
    CONSTS: () => CONSTS,
    CompileError: () => CompileError,
    IMPLS: () => IMPLS,
    LOG_LIMIT: () => LOG_LIMIT,
    METHODS: () => METHODS,
    PARAMS: () => PARAMS,
    ScriptRunner: () => ScriptRunner,
    ScriptRuntime: () => ScriptRuntime,
    TA_IMPLS: () => TA_IMPLS,
    colorFromGradient: () => colorFromGradient,
    colorToCssString: () => toCss,
    compile: () => compile,
    fromCssSafe: () => fromCssSafe,
    lex: () => lex,
    namedColor: () => namedColor,
    parse: () => parse,
    parseRes: () => parseRes,
    randomWalk: () => randomWalk,
    sourceValueOf: () => sourceValueOf
  });

  // pine-engine/src/lexer.js
  var OPS3 = ["===", "!==", "=>>", "..."];
  var OPS2 = [":=", "=>", "==", "!=", "<=", ">=", "+=", "-=", "*=", "/=", "%=", "::"];
  var OPS1 = "+-*/%<>=(),:[]?.&|!~^";
  var CONT_TRAIL = /* @__PURE__ */ new Set([
    "+",
    "-",
    "*",
    "/",
    "%",
    "<",
    ">",
    "=",
    ":",
    "?",
    ",",
    "==",
    "!=",
    "<=",
    ">=",
    ":=",
    "+=",
    "-=",
    "*=",
    "/=",
    "%=",
    "and",
    "or"
  ]);
  var CONT_LEAD = /* @__PURE__ */ new Set(["+", "-", "*", "/", "%", "<", ">", ":", "?", ",", "==", "!=", "<=", ">=", "and", "or"]);
  function isDigit(c) {
    return c >= "0" && c <= "9";
  }
  function isHex(c) {
    return isDigit(c) || c >= "a" && c <= "f" || c >= "A" && c <= "F";
  }
  function isIdStart(c) {
    return c >= "a" && c <= "z" || c >= "A" && c <= "Z" || c === "_";
  }
  function isIdChar(c) {
    return isIdStart(c) || isDigit(c);
  }
  var LexError = class extends Error {
    constructor(msg, line, col) {
      super(`${msg} (line ${line}, col ${col})`);
      this.line = line;
      this.col = col;
    }
  };
  function lex(src) {
    const lines = String(src).replace(/\r\n?/g, "\n").split("\n");
    const toks = [];
    const indents = [0];
    let bracket = 0;
    let lastSig = null;
    let pendingCont = false;
    const meta = { version: null };
    const verMatch = /^\s*\/\/\s*@version=(\d+)/.exec(src);
    if (verMatch) meta.version = +verMatch[1];
    for (let li = 0; li < lines.length; li++) {
      const raw = lines[li];
      const trimmedEnd = raw.replace(/\s+$/, "");
      if (!trimmedEnd.trim() || trimmedEnd.trim().startsWith("//")) continue;
      let col = 0, width = 0;
      while (col < raw.length && (raw[col] === " " || raw[col] === "	")) {
        width += raw[col] === "	" ? 4 : 1;
        col++;
      }
      const firstNonWs = raw.slice(col);
      const leadIsCont = (() => {
        const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(firstNonWs);
        const w = m ? m[0] : null;
        if (w && CONT_LEAD.has(w)) return true;
        if (!w && firstNonWs[0] && CONT_LEAD.has(firstNonWs[0])) return true;
        return false;
      })();
      const cont = bracket > 0 || pendingCont || toks.length > 0 && leadIsCont && lastSig && lastSig.t !== "nl";
      pendingCont = false;
      if (!cont) {
        if (toks.length && toks[toks.length - 1].t !== "nl" && toks[toks.length - 1].t !== "indent" && toks[toks.length - 1].t !== "dedent") {
          toks.push({ t: "nl", v: "\\n", line: li + 1, col: 0 });
        }
        const cur = indents[indents.length - 1];
        if (width > cur) {
          indents.push(width);
          toks.push({ t: "indent", v: "->", line: li + 1, col: col + 1 });
        } else if (width < cur) {
          while (indents.length > 1 && indents[indents.length - 1] > width) {
            indents.pop();
            toks.push({ t: "dedent", v: "<-", line: li + 1, col: col + 1 });
          }
          if (indents[indents.length - 1] !== width) {
            throw new LexError(`Unindent does not match any outer indentation level (got ${width}, expected ${indents[indents.length - 1]})`, li + 1, col + 1);
          }
        }
      }
      let i = col;
      const line = raw;
      while (i < line.length) {
        const c = line[i];
        if (c === " " || c === "	") {
          i++;
          continue;
        }
        if (c === "/" && line[i + 1] === "/") break;
        const tk = { line: li + 1, col: i + 1 };
        if (c === '"' || c === "'") {
          let j = i + 1, out = "";
          while (j < line.length && line[j] !== c) {
            if (line[j] === "\\") {
              const e = line[j + 1];
              out += e === "n" ? "\n" : e === "t" ? "	" : e === "r" ? "\r" : e === "0" ? "\0" : e;
              j += 2;
            } else {
              out += line[j];
              j++;
            }
          }
          if (j >= line.length) throw new LexError("Unterminated string", li + 1, i + 1);
          tk.t = "str";
          tk.v = out;
          i = j + 1;
          push(tk);
          continue;
        }
        if (c === "#" && isHex(line[i + 1]) && isHex(line[i + 2])) {
          let j = i + 1;
          while (j < line.length && isHex(line[j])) j++;
          const hex = line.slice(i + 1, j);
          if (hex.length === 6 || hex.length === 8) {
            tk.t = "color";
            tk.v = "#" + hex;
            if (hex.length === 6) tk.val = 4278190080 + parseInt(hex, 16) >>> 0;
            else tk.val = parseInt(hex.slice(6, 8), 16) * 16777216 + parseInt(hex.slice(0, 6), 16) >>> 0;
            i = j;
            push(tk);
            continue;
          }
        }
        if (isDigit(c) || c === "." && isDigit(line[i + 1])) {
          let j = i, sawDot = false, sawExp = false;
          while (j < line.length) {
            const d = line[j];
            if (isDigit(d)) {
              j++;
              continue;
            }
            if (d === "." && !sawDot && !sawExp) {
              sawDot = true;
              j++;
              continue;
            }
            if ((d === "e" || d === "E") && !sawExp && j > i) {
              const n1 = line[j + 1];
              if (isDigit(n1) || (n1 === "+" || n1 === "-") && isDigit(line[j + 2])) {
                sawExp = true;
                j += 2;
                continue;
              }
            }
            break;
          }
          if (sawDot && !isDigit(line[j - 1]) && isIdStart(line[j])) {
            j--;
            sawDot = false;
          }
          tk.t = "num";
          tk.v = line.slice(i, j);
          tk.val = +tk.v;
          tk.isFloat = sawDot || sawExp;
          i = j;
          push(tk);
          continue;
        }
        if (isIdStart(c)) {
          let j = i;
          while (j < line.length && isIdChar(line[j])) j++;
          tk.t = "id";
          tk.v = line.slice(i, j);
          i = j;
          push(tk);
          continue;
        }
        let op = null, len = 0;
        for (const o of OPS3) if (line.startsWith(o, i)) {
          op = o;
          len = 3;
          break;
        }
        if (!op) {
          for (const o of OPS2) if (line.startsWith(o, i)) {
            op = o;
            len = 2;
            break;
          }
        }
        if (!op && OPS1.includes(c)) {
          op = c;
          len = 1;
        }
        if (!op) throw new LexError(`Unexpected character '${c}'`, li + 1, i + 1);
        tk.t = "op";
        tk.v = op;
        i += len;
        if (op === "(" || op === "[") bracket++;
        if (op === ")" || op === "]") bracket = Math.max(0, bracket - 1);
        push(tk);
        continue;
      }
      if (bracket > 0) pendingCont = true;
      else if (lastSig && lastSig.t === "op" && CONT_TRAIL.has(lastSig.v)) pendingCont = true;
      else if (lastSig && lastSig.t === "id" && (lastSig.v === "and" || lastSig.v === "or")) pendingCont = true;
      else pendingCont = false;
    }
    if (toks.length && toks[toks.length - 1].t !== "nl" && toks[toks.length - 1].t !== "dedent") {
      toks.push({ t: "nl", v: "\\n", line: lines.length, col: 1 });
    }
    while (indents.length > 1) {
      indents.pop();
      toks.push({ t: "dedent", v: "<-", line: lines.length, col: 1 });
    }
    toks.push({ t: "eof", v: "<eof>", line: lines.length, col: 1 });
    return { tokens: toks, meta };
    function push(tk) {
      toks.push(tk);
      lastSig = tk;
      if (tk.t === "id" && (tk.v === "and" || tk.v === "or")) {
      }
    }
  }

  // pine-engine/src/parser.js
  var ParseError = class extends Error {
    constructor(msg, tok) {
      super(`${msg} (line ${tok ? tok.line : "?"}, col ${tok ? tok.col : "?"})`);
      this.line = tok ? tok.line : void 0;
    }
  };
  var TYPE_KEYWORDS = /* @__PURE__ */ new Set([
    "int",
    "float",
    "bool",
    "string",
    "color",
    "line",
    "label",
    "box",
    "table",
    "plot",
    "hline",
    "linefill",
    "polyline",
    "chart.point",
    "array",
    "matrix",
    "map"
  ]);
  function parse(tokens, meta) {
    const p = new Parser(tokens, meta || {});
    return p.parseProgram();
  }
  var Parser = class {
    constructor(tokens, meta) {
      this.toks = tokens;
      this.i = 0;
      this.meta = meta;
    }
    peek(k = 0) {
      return this.toks[Math.min(this.i + k, this.toks.length - 1)];
    }
    next() {
      const t = this.toks[this.i];
      if (t.t !== "eof") this.i++;
      return t;
    }
    at(t, v) {
      const x = this.peek();
      return x.t === t && (v === void 0 || x.v === v);
    }
    atOp(v) {
      return this.at("op", v);
    }
    atKw(v) {
      return this.at("id", v);
    }
    eat(t, v) {
      if (this.at(t, v)) return this.next();
      return null;
    }
    expect(t, v) {
      const x = this.eat(t, v);
      if (!x) throw new ParseError(`Expected ${v || t} but found '${this.peek().v}'`, this.peek());
      return x;
    }
    expectKw(v) {
      const x = this.eat("id", v);
      if (!x) throw new ParseError(`Expected '${v}' but found '${this.peek().v}'`, this.peek());
      return x;
    }
    skipNl() {
      while (this.at("nl")) this.next();
    }
    parseProgram() {
      const body = [];
      let decl = null;
      this.skipNl();
      while (!this.at("eof")) {
        const stmt = this.parseStatement();
        if (stmt) body.push(stmt);
        if (this.atOp(",")) {
          this.next();
          continue;
        }
        this.skipNl();
      }
      for (const s of body) {
        if (s.type === "ExprStmt" && s.expr.type === "Call") {
          const n = dottedName(s.expr.callee);
          if (n === "indicator" || n === "strategy" || n === "study" || n === "library") decl = s.expr;
        }
      }
      return { type: "Program", version: this.meta.version || null, decl, body, line: 1 };
    }
    parseStatement() {
      const t = this.peek();
      if (t.t === "id") {
        switch (t.v) {
          case "if":
            return this.parseIf();
          case "for":
            return this.parseFor();
          case "while":
            return this.parseWhile();
          case "switch":
            return this.parseSwitch();
          case "break":
            this.next();
            return { type: "Break", line: t.line };
          case "continue":
            this.next();
            return { type: "Continue", line: t.line };
          case "var":
          case "varip":
            return this.parseVarDecl(t.v);
          case "else":
            throw new ParseError("'else' without matching 'if'", t);
          case "import":
            if (this.isImportDecl()) return this.parseImport();
            break;
          // not an import declaration — fall through to expression paths
          case "type":
            if (this.isTypeDecl()) return this.parseTypeDecl();
            break;
          case "enum":
            if (this.isTypeDecl()) return this.parseEnumDecl();
            break;
          case "method":
            if (this.isFuncDecl(1)) return this.parseFuncDecl(null, true);
            break;
          case "export":
            if (this.peek(1).t === "id" && this.peek(1).v === "method" && this.isFuncDecl(2)) return this.parseFuncDecl(null, true, true);
            if (this.peek(1).t === "id" && this.peek(1).v === "enum" && this.isTypeDecl(1)) return this.parseEnumDecl(true);
            if (this.isFuncDecl(1)) return this.parseFuncDecl(null, false, true);
            break;
        }
        if (this.isFuncDecl()) return this.parseFuncDecl();
        if (this.isTypeAnnotation()) return this.parseVarDecl(null, this.parseTypeName());
        return this.parseSimpleStatement();
      }
      if (t.t === "op" && (t.v === "+" || t.v === "-" || t.v === "not")) {
        return { type: "ExprStmt", expr: this.parseExpression(), line: t.line };
      }
      if (t.t === "num" || t.t === "str" || t.t === "color" || t.v === "(" || t.v === "[") {
        return this.parseSimpleStatement();
      }
      throw new ParseError(`Unexpected token '${t.v}'`, t);
    }
    isFuncDecl(skip) {
      let j = skip || 0;
      if (this.peek(j).t !== "id") return false;
      if (this.peek(j + 1).t !== "op" || this.peek(j + 1).v !== "(") return false;
      let d = 0;
      j = j + 1;
      for (; ; ) {
        const x = this.peek(j);
        if (x.t === "eof") return false;
        if (x.t === "op" && (x.v === "(" || x.v === "[")) d++;
        else if (x.t === "op" && (x.v === ")" || x.v === "]")) {
          d--;
          if (d === 0) {
            const nx = this.peek(j + 1);
            return nx.t === "op" && nx.v === "=>";
          }
        } else if (d === 0 && x.t === "nl") return false;
        j++;
      }
    }
    // import path/with/version [as alias]   — the path is id (/ (id|num))+
    isImportDecl() {
      if (this.peek(1).t !== "id") return false;
      if (!(this.peek(2).t === "op" && this.peek(2).v === "/")) return false;
      const seg = this.peek(3);
      return seg.t === "id" || seg.t === "num";
    }
    parseImport() {
      const t = this.expect("id");
      const parts = [this.expect("id").v];
      while (this.atOp("/")) {
        this.next();
        const seg = this.next();
        if (seg.t !== "id" && seg.t !== "num") throw new ParseError(`Expected a library path segment but found '${seg.v}'`, seg);
        parts.push(String(seg.v));
      }
      let alias = null;
      if (this.at("id", "as")) {
        this.next();
        alias = this.expect("id").v;
      }
      return { type: "Import", path: parts.join("/"), alias, line: t.line };
    }
    // type Name  NEWLINE INDENT field decls DEDENT      (also: enum Name …)
    // skip = leading keyword tokens to step over (`export`)
    isTypeDecl(skip = 0) {
      if (this.peek(1 + skip).t !== "id") return false;
      const after = this.peek(2 + skip);
      return after.t === "nl" || after.t === "indent";
    }
    parseTypeDecl() {
      const t = this.expect("id");
      const name = this.expect("id").v;
      const fields = [];
      this.skipNl();
      this.expect("indent");
      this.skipNl();
      while (!this.at("dedent") && !this.at("eof")) {
        const vtype = this.isTypeAnnotation() ? this.parseTypeName() : null;
        const fname = this.expect("id").v;
        let def = null;
        if (this.atOp("=")) {
          this.next();
          def = this.parseExpression();
        }
        fields.push({ name: fname, vtype, def });
        this.skipNl();
      }
      this.expect("dedent");
      if (!fields.length) throw new ParseError(`type '${name}' has no fields`, t);
      return { type: "TypeDecl", name, fields, line: t.line };
    }
    // enum Name  NEWLINE INDENT  member = "title" … DEDENT      (Pine v6)
    // A member is parsed as `name [= expression]`; the compiler validates the
    // value (const string, unique name, unique value), so every rule violation
    // is a CompileError rather than a parse failure (round 8, R1). A name with
    // no indented block is an enum without members — also the compiler's call.
    parseEnumDecl(isExport = false) {
      if (isExport) this.next();
      const t = this.expect("id");
      const name = this.expect("id").v;
      const members = [];
      this.skipNl();
      if (this.at("indent")) {
        this.next();
        this.skipNl();
        while (!this.at("dedent") && !this.at("eof")) {
          const mt = this.expect("id");
          let value = null;
          if (this.atOp("=")) {
            this.next();
            value = this.parseExpression();
          }
          members.push({ name: mt.v, value, line: mt.line });
          this.skipNl();
        }
        this.expect("dedent");
      }
      return { type: "EnumDecl", name, members, isExport: !!isExport, line: t.line };
    }
    atQualifier() {
      const t = this.peek();
      return t.t === "id" && (t.v === "simple" || t.v === "series" || t.v === "const" || t.v === "input");
    }
    isTypeAnnotation() {
      let j = 0;
      while (this.peek(j).t === "id" && (this.peek(j).v === "simple" || this.peek(j).v === "series" || this.peek(j).v === "const" || this.peek(j).v === "input")) j++;
      const t = this.peek(j);
      if (t.t !== "id") return false;
      if (TYPE_KEYWORDS.has(t.v)) {
        let k = j + 1;
        if (this.peek(k).t === "op" && this.peek(k).v === "<") {
          let d = 0;
          for (; ; ) {
            const x = this.peek(k);
            if (x.t === "eof") return false;
            if (x.t === "op" && x.v === "<") d++;
            else if (x.t === "op" && x.v === ">") {
              d--;
              if (d === 0) {
                k++;
                break;
              }
            }
            k++;
          }
        }
        const after = this.peek(k);
        return after.t === "id";
      }
      if (this.peek(j + 1).t === "op" && this.peek(j + 1).v === "[" && this.peek(j + 2).t === "op" && this.peek(j + 2).v === "]") {
        return this.peek(j + 3).t === "id";
      }
      if (this.peek(j + 1).t === "op" && this.peek(j + 1).v === "." && this.peek(j + 2).t === "id") {
        if (this.peek(j + 3).t === "op" && this.peek(j + 3).v === "[" && this.peek(j + 4).t === "op" && this.peek(j + 4).v === "]") {
          return this.peek(j + 5).t === "id";
        }
        return this.peek(j + 3).t === "id";
      }
      if (this.peek(j + 1).t === "id") return true;
      return false;
    }
    parseTypeName() {
      while (this.atQualifier()) this.next();
      const t = this.expect("id");
      let name = t.v;
      if (this.atOp(".") && this.peek(1).t === "id") {
        this.next();
        name += "." + this.expect("id").v;
      }
      if (this.atOp("[") && this.peek(1).t === "op" && this.peek(1).v === "]") {
        this.next();
        this.next();
        name = "array<" + name + ">";
      }
      if (this.atOp("<")) {
        this.next();
        name += "<";
        for (; ; ) {
          name += this.parseTypeName();
          if (this.atOp(",")) {
            this.next();
            name += ",";
            continue;
          }
          if (this.atOp(">")) {
            this.next();
            name += ">";
            break;
          }
          throw new ParseError("Expected '>' in type", this.peek());
        }
      }
      return name;
    }
    parseVarDecl(kind, vtype) {
      if (kind) this.next();
      if (!vtype && this.isTypeAnnotation()) vtype = this.parseTypeName();
      const name = this.expect("id").v;
      let value = null;
      if (this.atOp("=") || this.atOp(":=")) {
        this.next();
        value = this.parseExpression();
      } else if (this.atOp("+=") || this.atOp("-=") || this.atOp("*=") || this.atOp("/=") || this.atOp("%=")) {
        const op = this.next().v;
        value = { type: "Binary", op: op[0], l: { type: "Ident", name, line: name.line }, r: this.parseExpression() };
      }
      return { type: "VarDecl", kind: kind || null, vtype: vtype || null, name, value, line: this.peek().line };
    }
    parseSimpleStatement() {
      const start = this.peek();
      if (this.atOp("[")) {
        const save = this.i;
        const names = this.tryParseTupleNames();
        if (names && this.atOp("=")) {
          this.next();
          const value = this.parseExpression();
          return { type: "VarDecl", kind: null, vtype: null, tupleNames: names, name: null, value, line: start.line };
        }
        this.i = save;
        return { type: "ExprStmt", expr: this.parseExpression(), line: start.line };
      }
      const expr = this.parseExpression();
      if (expr.type === "Ident" && (this.atOp(":=") || this.atOp("=") || this.atOp("+=") || this.atOp("-=") || this.atOp("*=") || this.atOp("/=") || this.atOp("%="))) {
        const opTok = this.next();
        const rhs = this.parseExpression();
        if (opTok.v === "=") {
          return { type: "VarDecl", kind: null, vtype: null, name: expr.name, value: rhs, line: start.line };
        }
        const realOp = opTok.v === ":=" ? null : opTok.v[0];
        return { type: "Assign", name: expr.name, op: realOp, value: rhs, line: start.line };
      }
      if (expr.type === "Member" && !this.looksLikeNamespace(expr) && (this.atOp(":=") || this.atOp("+=") || this.atOp("-=") || this.atOp("*=") || this.atOp("/=") || this.atOp("%="))) {
        const opTok = this.next();
        const rhs = this.parseExpression();
        const realOp = opTok.v === ":=" ? null : opTok.v[0];
        return { type: "FieldAssign", obj: expr.obj, name: expr.name, op: realOp, value: rhs, line: start.line };
      }
      return { type: "ExprStmt", expr, line: start.line };
    }
    // `a.b := ...` is a field assignment unless `a` is a known namespace root
    // (ta., math., …) — those never have assignable members. Decided by the
    // compiler, not the parser; here only the token shape matters: an Ident
    // base with a single member level and an assignment operator behind it.
    looksLikeNamespace(expr) {
      const root = dottedName(expr);
      if (!root) return false;
      const first = root.split(".")[0];
      return [
        "ta",
        "math",
        "str",
        "array",
        "matrix",
        "map",
        "color",
        "input",
        "request",
        "plot",
        "hline",
        "fill",
        "bgcolor",
        "barcolor",
        "alertcondition",
        "alert",
        "strategy",
        "barstate",
        "syminfo",
        "timeframe",
        "session",
        "barmerge",
        "format",
        "display",
        "shape",
        "location",
        "size",
        "text",
        "indicator",
        "study",
        "na",
        "nz",
        "fixnan",
        "dayofweek",
        "line",
        "label",
        "box",
        "table",
        "polyline",
        "linefill",
        "chart",
        "financial",
        "economy",
        "dividends",
        "earnings",
        "split",
        "currency",
        "adjust",
        "backadjust",
        "order",
        "scales",
        "freq",
        "runtime",
        "ticker",
        "xloc",
        "yloc",
        "position",
        "extend"
      ].includes(first);
    }
    tryParseTupleNames() {
      if (!this.atOp("[")) return null;
      const before = this.i;
      this.next();
      const names = [];
      for (; ; ) {
        if (this.at("id")) names.push(this.next().v);
        else {
          this.i = before;
          return null;
        }
        if (this.atOp(",")) {
          this.next();
          continue;
        }
        if (this.atOp("]")) {
          this.next();
          return names;
        }
        this.i = before;
        return null;
      }
    }
    // name(params) => body    |    method name(recvType this, params) => body
    // export name(params) => body
    parseFuncDecl(_kw, isMethod, isExport) {
      if (isMethod && isExport) {
        this.next();
        this.next();
      } else if (isMethod || isExport) this.next();
      const name = this.expect("id").v;
      this.expect("op", "(");
      const params = [];
      this.skipNl();
      while (!this.atOp(")")) {
        let vtype = null;
        while (this.atQualifier()) this.next();
        if (this.isTypeAnnotation()) vtype = this.parseTypeName();
        const pname = this.expect("id").v;
        let def = null;
        if (this.atOp("=")) {
          this.next();
          def = this.parseExpression();
        }
        params.push({ name: pname, vtype, def });
        if (this.atOp(",")) {
          this.next();
          this.skipNl();
          continue;
        }
        break;
      }
      this.expect("op", ")");
      this.expect("op", "=>");
      const body = this.parseArrowBody();
      return {
        type: "FuncDecl",
        name,
        params,
        body,
        isMethod: !!isMethod,
        isExport: !!isExport,
        recvVtype: isMethod && params.length ? params[0].vtype : null,
        retVtype: body.type === "Block" ? body.retType || null : null,
        line: 0,
        declLine: this.toks[this.i - 1].line
      };
    }
    // after `=>`: same-line expression or indented block
    parseArrowBody() {
      if (this.at("nl") || this.at("indent")) return this.parseBlock();
      if (this.peek().t === "id") {
        const save = this.i;
        let retType = null;
        try {
          retType = this.parseTypeName();
        } catch (e) {
          retType = null;
        }
        if (retType !== null && this.at("nl") && this.peek(1).t === "indent") {
          const block = this.parseBlock();
          return { type: "Block", body: block.body, inline: block.inline, retType };
        }
        this.i = save;
      }
      return this.parseExpression();
    }
    parseBlock() {
      if (!this.at("nl")) {
        return { type: "Block", body: [this.parseStatement()], inline: true };
      }
      this.skipNl();
      this.expect("indent");
      const body = [];
      this.skipNl();
      while (!this.at("dedent") && !this.at("eof")) {
        body.push(this.parseStatement());
        if (this.atOp(",")) {
          this.next();
          continue;
        }
        this.skipNl();
      }
      this.expect("dedent");
      return { type: "Block", body, inline: false };
    }
    parseIf() {
      const ifTok = this.expectKw("if");
      const branches = [];
      const cond = this.parseExpression();
      const body = this.parseBlock();
      branches.push({ cond, body });
      let elseBody = null;
      for (; ; ) {
        const save = this.i;
        this.skipNl();
        if (this.atKw("else")) {
          this.next();
          if (this.atKw("if")) {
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
      return { type: "If", branches, elseBody, line: ifTok.line };
    }
    parseFor() {
      const forTok = this.expectKw("for");
      if (this.atOp("[")) {
        this.next();
        const keyVar = this.expect("id").v;
        this.expect("op", ",");
        const valVar = this.expect("id").v;
        this.expect("op", "]");
        this.expectKw("in");
        const coll = this.parseExpression();
        const body2 = this.parseBlock();
        return { type: "ForIn", keyVar, valVar, coll, body: body2, line: forTok.line };
      }
      const varName = this.expect("id").v;
      if (this.atKw("in")) {
        this.next();
        const coll = this.parseExpression();
        const body2 = this.parseBlock();
        return { type: "ForIn", keyVar: null, valVar: varName, coll, body: body2, line: forTok.line };
      }
      this.expect("op", "=");
      const from = this.parseExpression();
      this.expectKw("to");
      const to = this.parseExpression();
      let by = null;
      if (this.atKw("by")) {
        this.next();
        by = this.parseExpression();
      }
      const body = this.parseBlock();
      return { type: "ForRange", var: varName, from, to, by, body, line: forTok.line };
    }
    parseWhile() {
      const w = this.expectKw("while");
      const cond = this.parseExpression();
      const body = this.parseBlock();
      return { type: "While", cond, body, line: w.line };
    }
    parseSwitch() {
      const sw = this.expectKw("switch");
      let subject = null;
      if (!this.at("nl") && !this.at("indent")) subject = this.parseExpression();
      this.skipNl();
      this.expect("indent");
      const cases = [];
      this.skipNl();
      while (!this.at("dedent") && !this.at("eof")) {
        let match = null, isDefault = false;
        if (this.atOp("=>")) isDefault = true;
        else match = this.parseExpression();
        this.expect("op", "=>");
        const value = this.at("indent") || this.at("nl") ? this.parseBlock() : this.parseExpression();
        cases.push({ match, isDefault, value });
        this.skipNl();
      }
      this.expect("dedent");
      return { type: "Switch", subject, cases, line: sw.line };
    }
    // ---------------- expressions ----------------
    parseExpression() {
      if (this.atKw("if") && this.peek(1).t !== "op" && this.peek(1).t !== "nl") return this.parseIf();
      if (this.atKw("if") && this.peek(1).t === "nl") return this.parseIf();
      if (this.atKw("switch")) return this.parseSwitch();
      return this.parseTernary();
    }
    parseTernary() {
      const cond = this.parseOr();
      if (this.atOp("?")) {
        this.next();
        const a = this.parseTernary();
        this.expect("op", ":");
        const b = this.parseTernary();
        return { type: "Ternary", cond, a, b };
      }
      return cond;
    }
    parseOr() {
      let l = this.parseAnd();
      while (this.atKw("or")) {
        this.next();
        const r = this.parseAnd();
        l = { type: "Binary", op: "or", l, r };
      }
      return l;
    }
    parseAnd() {
      let l = this.parseComparison();
      while (this.atKw("and")) {
        this.next();
        const r = this.parseComparison();
        l = { type: "Binary", op: "and", l, r };
      }
      return l;
    }
    parseComparison() {
      let l = this.parseAdditive();
      for (; ; ) {
        const t = this.peek();
        if (t.t === "op" && ["==", "!=", "<", "<=", ">", ">="].includes(t.v)) {
          this.next();
          const r = this.parseAdditive();
          l = { type: "Binary", op: t.v, l, r };
        } else return l;
      }
    }
    parseAdditive() {
      let l = this.parseMultiplicative();
      for (; ; ) {
        const t = this.peek();
        if (t.t === "op" && (t.v === "+" || t.v === "-")) {
          this.next();
          const r = this.parseMultiplicative();
          l = { type: "Binary", op: t.v, l, r };
        } else return l;
      }
    }
    parseMultiplicative() {
      let l = this.parseUnary();
      for (; ; ) {
        const t = this.peek();
        if (t.t === "op" && (t.v === "*" || t.v === "/" || t.v === "%")) {
          this.next();
          const r = this.parseUnary();
          l = { type: "Binary", op: t.v, l, r };
        } else return l;
      }
    }
    parseUnary() {
      const t = this.peek();
      if (t.t === "op" && t.v === "-") {
        this.next();
        return { type: "Unary", op: "-", e: this.parseUnary() };
      }
      if (t.t === "op" && t.v === "+") {
        this.next();
        return this.parseUnary();
      }
      if (t.t === "id" && t.v === "not") {
        this.next();
        return { type: "Unary", op: "not", e: this.parseUnary() };
      }
      return this.parsePostfix();
    }
    parsePostfix() {
      let e = this.parsePrimary();
      for (; ; ) {
        if (this.atOp("[")) {
          this.next();
          const off = this.parseExpression();
          this.expect("op", "]");
          e = { type: "Index", base: e, offset: off };
          continue;
        }
        if (this.atOp(".")) {
          this.next();
          const name = this.expect("id").v;
          e = { type: "Member", obj: e, name };
          continue;
        }
        if (this.atOp("<")) {
          const dotted = dottedName(e);
          if (dotted && /^(array|map|matrix|chart)\./.test(dotted)) {
            const save = this.i;
            const targs = this.trySkipTypeArgs();
            if (targs !== false && this.atOp("(")) {
              e.targs = targs;
              continue;
            }
            this.i = save;
          }
        }
        if (this.atOp("(")) {
          e = { type: "Call", callee: e, args: this.parseCallArgs() };
          continue;
        }
        return e;
      }
    }
    // at '<': skip a balanced <...> type-argument group; returns the group's
    // text (e.g. "float", "array<float>") when the matching '>' was found on
    // the same logical line, else false (and leaves the cursor alone)
    trySkipTypeArgs() {
      if (!this.atOp("<")) return false;
      let depth = 0;
      let j = this.i;
      for (; ; ) {
        const t = this.toks[j];
        if (t.t === "eof" || t.t === "nl") return false;
        if (t.t === "op" && t.v === "<") depth++;
        else if (t.t === "op" && t.v === ">") {
          depth--;
          if (depth === 0) {
            let text = "";
            for (let k = this.i + 1; k < j; k++) text += this.toks[k].v;
            this.i = j + 1;
            return text;
          }
        }
        j++;
      }
    }
    parseCallArgs() {
      this.expect("op", "(");
      const args = [];
      this.skipNl();
      while (!this.atOp(")") && !this.at("eof")) {
        let name = null;
        if (this.at("id") && this.peek(1).t === "op" && this.peek(1).v === "=") {
          name = this.next().v;
          this.next();
        }
        const value = this.parseExpression();
        args.push({ name, value });
        if (this.atOp(",")) {
          this.next();
          this.skipNl();
          continue;
        }
        break;
      }
      this.expect("op", ")");
      return args;
    }
    parsePrimary() {
      const t = this.peek();
      if (t.t === "num") {
        this.next();
        return { type: "Num", v: t.val, raw: t.v, isFloat: !!t.isFloat, line: t.line };
      }
      if (t.t === "str") {
        this.next();
        return { type: "Str", v: t.v, line: t.line };
      }
      if (t.t === "color") {
        this.next();
        return { type: "Color", v: t.val, line: t.line };
      }
      if (t.t === "id") {
        if (t.v === "true" || t.v === "false") {
          this.next();
          return { type: "Bool", v: t.v === "true", line: t.line };
        }
        if (t.v === "na") {
          if (!(this.peek(1).t === "op" && this.peek(1).v === "(")) {
            this.next();
            return { type: "Na", line: t.line };
          }
        }
        this.next();
        return { type: "Ident", name: t.v, line: t.line };
      }
      if (t.t === "op" && t.v === "(") {
        this.next();
        this.skipNl();
        if (this.atOp(")")) {
          this.next();
          return { type: "Tuple", items: [] };
        }
        const first = this.parseExpression();
        if (this.atOp(",")) {
          const items = [first];
          while (this.atOp(",")) {
            this.next();
            this.skipNl();
            if (this.atOp(")")) break;
            items.push(this.parseExpression());
          }
          this.expect("op", ")");
          return { type: "Tuple", items };
        }
        this.skipNl();
        this.expect("op", ")");
        return first;
      }
      if (t.t === "op" && t.v === "[") {
        this.next();
        const items = [];
        this.skipNl();
        while (!this.atOp("]")) {
          items.push(this.parseExpression());
          if (this.atOp(",")) {
            this.next();
            this.skipNl();
            continue;
          }
          break;
        }
        this.expect("op", "]");
        return { type: "Tuple", items };
      }
      throw new ParseError(`Unexpected token '${t.v}' in expression`, t);
    }
  };
  function dottedName(e) {
    if (e.type === "Ident") return e.name;
    if (e.type === "Member") {
      const base = dottedName(e.obj);
      return base ? base + "." + e.name : null;
    }
    return null;
  }

  // pine-engine/src/numbuf.js
  var NumBuf = class {
    constructor(cap = 256) {
      this.a = new Float64Array(Math.max(8, cap));
      this.n = 0;
    }
    get length() {
      return this.n;
    }
    _ensure(m) {
      if (m <= this.a.length) return;
      let c = Math.max(8, this.a.length * 2);
      while (c < m) c *= 2;
      const b = new Float64Array(c);
      b.set(this.a);
      this.a = b;
    }
    push(v) {
      this._ensure(this.n + 1);
      this.a[this.n++] = v;
      return v;
    }
    // Write at an exact index; extends the length past `i` (holes become 0,
    // so always write sequentially).
    set(i, v) {
      if (i < 0) throw new Error("NumBuf.set: negative index");
      this._ensure(i + 1);
      this.a[i] = v !== null && typeof v === "object" ? tokNum(v) : v;
      if (i >= this.n) this.n = i + 1;
    }
    get(i) {
      return i >= 0 && i < this.n ? this.a[i] : NaN;
    }
    last() {
      return this.n ? this.a[this.n - 1] : NaN;
    }
    truncate(n) {
      if (n < this.n) this.n = n;
    }
    // Write at index i, padding any skipped indices with NaN ("this bar was
    // never written"). Used by the expression/local history buffers and the
    // plot-family slots. The common sequential case (i <= n) is inlined —
    // this runs once per plot per bar (R15).
    setPad(i, v) {
      if (i < 0) throw new Error("NumBuf.setPad: negative index");
      if (i > this.n) {
        this._ensure(i + 1);
        for (let k = this.n; k < i; k++) this.a[k] = NaN;
        this.n = i;
      } else if (i >= this.a.length) {
        this._ensure(i + 1);
      }
      this.a[i] = v !== null && typeof v === "object" ? tokNum(v) : v;
      if (i >= this.n) this.n = i + 1;
    }
    toArray() {
      return Array.from(this.a.subarray(0, this.n));
    }
    subarray(from, to) {
      return this.a.subarray(from, Math.min(to === void 0 ? this.n : to, this.n));
    }
  };
  var ValBuf = class {
    constructor() {
      this.a = [];
      this.n = 0;
    }
    get length() {
      return this.n;
    }
    push(v) {
      this.a[this.n++] = v;
      return v;
    }
    set(i, v) {
      if (i < 0) throw new Error("ValBuf.set: negative index");
      this.a[i] = v;
      if (i >= this.n) this.n = i + 1;
    }
    get(i) {
      return i >= 0 && i < this.n ? this.a[i] : NA;
    }
    truncate(n) {
      if (n < this.n) this.n = n;
    }
    toArray() {
      return this.a.slice(0, this.n);
    }
  };
  var NA = /* @__PURE__ */ Symbol("na");
  function isNa(v) {
    return v === NA || typeof v === "number" && Number.isNaN(v);
  }
  function tokNum(v) {
    return v !== null && typeof v === "object" && typeof v[Symbol.toPrimitive] === "function" ? Number(v) : v;
  }

  // pine-engine/src/matrix.js
  var nan = (v) => typeof v === "number" && Number.isNaN(v);
  var num = (v) => typeof v === "number" && !Number.isNaN(v) ? v : NaN;
  var int = (v) => Math.trunc(num(v));
  var arg = (a, i, d) => i < a.length && a[i] !== void 0 && a[i] !== null ? a[i] : d;
  var EPS = 1e-9;
  function tag(obj, key, value) {
    Object.defineProperty(obj, key, { value, enumerable: false, writable: true, configurable: true });
    return obj;
  }
  function tagMatrix(m, et, cols) {
    return tag(m, "__mx", { et: et || null, cols });
  }
  function tagVector(a, rows, cols, et) {
    return tag(a, "__vec", { rows, cols, et: et || null });
  }
  function copyTags(src, dst) {
    if (!Array.isArray(src) || !Array.isArray(dst)) return dst;
    if (src.__vec !== void 0) tag(dst, "__vec", { ...src.__vec });
    else if (src.__mx !== void 0) tag(dst, "__mx", { ...src.__mx });
    return dst;
  }
  var isTagged = (v) => Array.isArray(v) && (v.__mx !== void 0 || v.__vec !== void 0);
  function shapeOf(m) {
    if (!Array.isArray(m)) return null;
    if (m.__vec !== void 0) return m.__vec;
    const rows = m.length;
    if (rows !== 0) return { rows, cols: Array.isArray(m[0]) ? m[0].length : 0 };
    return { rows: 0, cols: m.__mx !== void 0 && m.__mx.cols !== void 0 ? m.__mx.cols : 0 };
  }
  function isMatrixLike(v) {
    return Array.isArray(v) && (isTagged(v) || v.length === 0 || Array.isArray(v[0]));
  }
  function cellAt(m, r, c) {
    if (m.__vec !== void 0) {
      const k = m.__vec.rows === 1 ? c : r;
      if (!(k >= 0) || k >= m.length) return NaN;
      const v2 = m[k];
      return v2 === void 0 || v2 === NA ? NaN : v2;
    }
    if (!(r >= 0) || r >= m.length) return NaN;
    const row = m[r];
    if (!Array.isArray(row) || !(c >= 0) || c >= row.length) return NaN;
    const v = row[c];
    return v === void 0 || v === NA ? NaN : v;
  }
  function etOf(m) {
    return m && m.__mx !== void 0 ? m.__mx.et : m && m.__vec !== void 0 ? m.__vec.et : null;
  }
  function cells(m) {
    const out = [];
    if (!Array.isArray(m)) return out;
    if (m.__vec !== void 0) {
      for (let k = 0; k < m.length; k++) out.push(m[k]);
      return out;
    }
    for (const row of m) if (Array.isArray(row)) for (const v of row) out.push(v);
    return out;
  }
  function rowsView(m) {
    if (m.__vec === void 0) return m;
    return m.__vec.rows === 1 ? [m.slice()] : m.map((v) => [v]);
  }
  function typeName(v) {
    if (v === null || v === void 0 || v === NA || nan(v)) return "na";
    return typeof v === "object" ? Array.isArray(v) ? "array" : "object" : typeof v;
  }
  function needNumeric(name, m) {
    needMatrix(name, m);
    const et = etOf(m);
    if (et === "int" || et === "float") return;
    for (const v of cells(m)) {
      if (typeof v !== "number") {
        throw new Error(`matrix.${name}(): requires a numeric matrix (matrix<int> or matrix<float>) \u2014 this matrix holds ${typeName(v)} values`);
      }
    }
  }
  function needMatrix(name, m) {
    if (!Array.isArray(m)) throw new Error(`matrix.${name}(): expects a matrix, got ${typeName(m)}`);
  }
  function sameShape(name, a, b) {
    const sa = shapeOf(a), sb = shapeOf(b);
    if (sa.rows !== sb.rows || sa.cols !== sb.cols) {
      throw new Error(`matrix.${name}(): matrices must have the same shape (${sa.rows}x${sa.cols} vs ${sb.rows}x${sb.cols})`);
    }
  }
  function newMatrix(rows, cols, init, et) {
    const r = Math.max(0, int(rows) || 0), c = Math.max(0, int(cols) || 0);
    const m = [];
    for (let i = 0; i < r; i++) m.push(new Array(c).fill(init));
    return tagMatrix(m, et, c);
  }
  function etAfter(...ets) {
    return ets.every((e) => e === "int") ? "int" : "float";
  }
  function fromGrid(g, et) {
    const m = g.map((row) => row.slice());
    return tagMatrix(m, et === "int" ? "int" : "float", m.length ? m[0].length : 0);
  }
  function copyMatrix(m) {
    if (m.__vec !== void 0) return tagVector(m.slice(), m.__vec.rows, m.__vec.cols, m.__vec.et);
    const c = m.map((row) => Array.isArray(row) ? row.slice() : row);
    return tagMatrix(c, etOf(m), c.length ? c[0].length : shapeOf(m).cols);
  }
  function toGrid(m, name) {
    needNumeric(name, m);
    return toGridAny(m);
  }
  function toGridAny(m) {
    if (m.__vec !== void 0) return m.__vec.rows === 1 ? [m.slice()] : m.map((v) => [v]);
    const sh = shapeOf(m);
    const g = [];
    for (let r = 0; r < sh.rows; r++) {
      const row = new Array(sh.cols).fill(NaN);
      const src = m[r];
      if (Array.isArray(src)) for (let c = 0; c < Math.min(sh.cols, src.length); c++) row[c] = src[c];
      g.push(row);
    }
    return g;
  }
  function mutOuter(rt, m) {
    rt.markArrayMut(m);
  }
  function mutRow(rt, row) {
    if (Array.isArray(row)) rt.markArrayMut(row);
  }
  var M = /* @__PURE__ */ Object.create(null);
  M["matrix.new"] = (rt, a) => {
    const m = newMatrix(arg(a, 0, 0), arg(a, 1, 0), a.length > 2 && a[2] !== void 0 ? a[2] : NaN, a[3]);
    for (const row of m) rt.markArray(row);
    return m;
  };
  M["matrix.get"] = (rt, a) => Array.isArray(a[0]) ? cellAt(a[0], int(a[1]), int(a[2])) : NaN;
  M["matrix.set"] = (rt, a) => {
    const m = a[0];
    if (!Array.isArray(m)) return NaN;
    const r = int(a[1]), c = int(a[2]), v = a[3];
    if (m.__vec !== void 0) {
      const k = m.__vec.rows === 1 ? c : r;
      if (!(k >= 0)) return NaN;
      rt.markArrayMut(m);
      while (m.length <= k) m.push(NaN);
      m[k] = v;
      return v;
    }
    if (!(r >= 0) || r >= m.length) return NaN;
    const row = m[r];
    if (!Array.isArray(row)) return NaN;
    mutRow(rt, row);
    if (!(c >= 0)) return NaN;
    while (row.length <= c) row.push(NaN);
    row[c] = v;
    return v;
  };
  M["matrix.rows"] = (rt, a) => {
    const sh = shapeOf(a[0]);
    return sh ? sh.rows : 0;
  };
  M["matrix.columns"] = (rt, a) => {
    const sh = shapeOf(a[0]);
    return sh ? sh.cols : 0;
  };
  M["matrix.elements_count"] = (rt, a) => {
    const sh = shapeOf(a[0]);
    return sh ? sh.rows * sh.cols : 0;
  };
  M["matrix.add_row"] = (rt, a) => {
    const m = a[0];
    if (!Array.isArray(m) || m.__vec !== void 0) return m;
    mutOuter(rt, m);
    const i = a[1] === void 0 || a[1] === null || nan(a[1]) ? m.length : int(a[1]);
    const r = Array.isArray(a[2]) ? a[2].slice() : [];
    rt.markArray(r);
    m.splice(Math.min(Math.max(i, 0), m.length), 0, r);
    return m;
  };
  M["matrix.add_col"] = (rt, a) => {
    const m = a[0];
    if (!Array.isArray(m) || m.__vec !== void 0) return m;
    mutOuter(rt, m);
    const i = a[1] === void 0 || a[1] === null || nan(a[1]) ? m.length ? m[0].length : 0 : int(a[1]);
    const c = Array.isArray(a[2]) ? a[2] : new Array(m.length).fill(NaN);
    for (let r = 0; r < m.length; r++) {
      const row = m[r];
      if (!Array.isArray(row)) continue;
      mutRow(rt, row);
      row.splice(Math.min(Math.max(i, 0), row.length), 0, r < c.length ? c[r] : NaN);
    }
    return m;
  };
  M["matrix.remove_row"] = (rt, a) => {
    const m = a[0];
    if (!Array.isArray(m)) return [];
    const idx = int(a[1]);
    if (m.__vec !== void 0) {
      if (m.__vec.rows !== 1 || !(idx >= 0) || idx >= m.length) return [];
      rt.markArrayMut(m);
      return [m.splice(idx, 1)[0]];
    }
    if (!(idx >= 0) || idx >= m.length) return [];
    mutOuter(rt, m);
    const row = m.splice(idx, 1)[0];
    if (Array.isArray(row)) rt.markArray(row);
    return row;
  };
  M["matrix.remove_col"] = (rt, a) => {
    const m = a[0];
    if (!Array.isArray(m)) return [];
    const idx = int(a[1]);
    const out = [];
    if (m.__vec !== void 0) {
      if (m.__vec.rows !== 1 || !(idx >= 0) || idx >= m.length) return [];
      rt.markArrayMut(m);
      out.push(m.splice(idx, 1)[0]);
    } else {
      mutOuter(rt, m);
      for (const row of m) {
        if (!Array.isArray(row)) continue;
        mutRow(rt, row);
        if (idx >= 0 && idx < row.length) out.push(row.splice(idx, 1)[0]);
      }
    }
    rt.markArray(out);
    return out;
  };
  M["matrix.concat"] = (rt, a) => {
    const m1 = a[0], m2 = a[1];
    needMatrix("concat", m1);
    needMatrix("concat", m2);
    const ca = shapeOf(m1).cols, cb = shapeOf(m2).cols;
    if (ca !== cb) throw new Error(`matrix.concat(): matrices must have the same number of columns (${ca} vs ${cb})`);
    const c = copyMatrix(m1);
    for (const row of rowsView(m2)) c.push(row.slice());
    return tagMatrix(c, etOf(m1) || etOf(m2), c.length ? c[0].length : ca);
  };
  M["matrix.copy"] = (rt, a) => {
    needMatrix("copy", a[0]);
    return copyMatrix(a[0]);
  };
  M["matrix.fill"] = (rt, a) => {
    const m = a[0], v = a[1];
    needMatrix("fill", m);
    const sh = shapeOf(m);
    const fr = int(arg(a, 2, 0)), tr = nan(a[3]) ? sh.rows : int(arg(a, 3, sh.rows));
    const fc = int(arg(a, 4, 0)), tc = nan(a[5]) ? sh.cols : int(arg(a, 5, sh.cols));
    if (m.__vec !== void 0) {
      rt.markArrayMut(m);
      for (let k = Math.max(0, fr); k < Math.min(tr, m.length); k++) m[k] = v;
      return m;
    }
    for (let r = Math.max(0, fr); r < Math.min(tr, m.length); r++) {
      const row = m[r];
      if (!Array.isArray(row)) continue;
      mutRow(rt, row);
      for (let c = Math.max(0, fc); c < Math.min(tc, row.length); c++) row[c] = v;
    }
    return m;
  };
  M["matrix.reshape"] = (rt, a) => {
    const m = a[0];
    needMatrix("reshape", m);
    const sh = shapeOf(m);
    let rows = int(a[1]), cols = int(a[2]);
    const total = sh.rows * sh.cols;
    if (rows === -1) rows = cols > 0 ? Math.ceil(total / cols) : 0;
    if (cols === -1) cols = rows > 0 ? Math.ceil(total / rows) : 0;
    if (!(rows >= 0) || !(cols >= 0) || rows * cols !== total) {
      throw new Error(`matrix.reshape(): cannot reshape a ${sh.rows}x${sh.cols} matrix (${total} elements) into ${a[1]}x${a[2]}`);
    }
    const flat = cells(m);
    mutOuter(rt, m);
    m.length = 0;
    for (let r = 0; r < rows; r++) {
      const row = flat.slice(r * cols, (r + 1) * cols);
      rt.markArray(row);
      m.push(row);
    }
    return m;
  };
  M["matrix.reverse"] = (rt, a) => {
    const m = a[0];
    needMatrix("reverse", m);
    const quirks = !!(rt.prog && rt.prog.quirks);
    if (m.__vec !== void 0) {
      rt.markArrayMut(m);
      m.reverse();
      return m;
    }
    if (!quirks) mutOuter(rt, m);
    for (const row of m) if (Array.isArray(row)) {
      mutRow(rt, row);
      row.reverse();
    }
    if (!quirks) m.reverse();
    return m;
  };
  M["matrix.swap_rows"] = (rt, a) => {
    const m = a[0];
    needMatrix("swap_rows", m);
    const i = int(a[1]), j = int(a[2]);
    const sh = shapeOf(m);
    if (!(i >= 0) || !(j >= 0) || i >= sh.rows || j >= sh.rows) throw new Error(`matrix.swap_rows(): row index out of range (${a[1]}, ${a[2]}) for a matrix with ${sh.rows} rows`);
    rt.markArrayMut(m);
    if (m.__vec !== void 0 && m.__vec.rows === 1) return m;
    const t = m[i];
    m[i] = m[j];
    m[j] = t;
    return m;
  };
  M["matrix.swap_columns"] = (rt, a) => {
    const m = a[0];
    needMatrix("swap_columns", m);
    const i = int(a[1]), j = int(a[2]);
    const sh = shapeOf(m);
    if (!(i >= 0) || !(j >= 0) || i >= sh.cols || j >= sh.cols) throw new Error(`matrix.swap_columns(): column index out of range (${a[1]}, ${a[2]}) for a matrix with ${sh.cols} columns`);
    if (m.__vec !== void 0) {
      if (m.__vec.rows !== 1) return m;
      rt.markArrayMut(m);
      const t = m[i];
      m[i] = m[j];
      m[j] = t;
      return m;
    }
    for (const row of m) {
      if (Array.isArray(row) && i < row.length && j < row.length) {
        mutRow(rt, row);
        const t = row[i];
        row[i] = row[j];
        row[j] = t;
      }
    }
    return m;
  };
  M["matrix.swap_columns_rows"] = (rt, a) => {
    const m = a[0];
    needMatrix("swap_columns_rows", m);
    const sh = shapeOf(m);
    if (m.__vec !== void 0) {
      m.__vec = { rows: sh.cols, cols: sh.rows, et: m.__vec.et };
      return m;
    }
    const g = toGridAny(m);
    mutOuter(rt, m);
    m.length = 0;
    for (let c = 0; c < sh.cols; c++) {
      const row = g.map((r) => r[c]);
      rt.markArray(row);
      m.push(row);
    }
    return m;
  };
  function scaleGrid(A, k, op) {
    const g = toGrid(A, op);
    for (const row of g) for (let c = 0; c < row.length; c++) row[c] = op === "mult" ? row[c] * k : row[c] - k;
    return g;
  }
  function vecOrMatrix(A, g, et) {
    if (A.__vec !== void 0) return tagVector(g.flat(), A.__vec.rows, A.__vec.cols, "float");
    return fromGrid(g, et);
  }
  M["matrix.mult"] = (rt, a) => {
    const A = a[0], B = a[1];
    const sa = shapeOf(A);
    const elementwise = a[2] === true;
    if (typeof B === "number") return vecOrMatrix(A, scaleGrid(A, B, "mult"), etAfter(etOf(A)));
    needNumeric("mult", A);
    needMatrix("mult", B);
    needNumeric("mult", B);
    const sb = shapeOf(B);
    if (elementwise) {
      sameShape("mult", A, B);
      const g2 = toGrid(A, "mult").map((row, r) => row.map((v, c) => v * cellAt(B, r, c)));
      return vecOrMatrix(A, g2, etAfter(etOf(A), etOf(B)));
    }
    if (sa.cols !== sb.rows) throw new Error(`matrix.mult(): the column count of the first matrix (${sa.cols}) must equal the row count of the second (${sb.rows})`);
    const g = [];
    for (let r = 0; r < sa.rows; r++) {
      const row = new Array(sb.cols).fill(0);
      for (let c = 0; c < sb.cols; c++) {
        let s = 0;
        for (let k = 0; k < sa.cols; k++) s += cellAt(A, r, k) * cellAt(B, k, c);
        row[c] = s;
      }
      g.push(row);
    }
    return fromGrid(g, etAfter(etOf(A), etOf(B)));
  };
  function matMul(A, B) {
    const n = A.length, p = B.length, q = B[0].length;
    return Array.from({ length: n }, (_, r) => Array.from({ length: q }, (_2, c) => {
      let s = 0;
      for (let k = 0; k < p; k++) s += A[r][k] * B[k][c];
      return s;
    }));
  }
  M["matrix.pow"] = (rt, a) => {
    const A = a[0];
    const n = int(a[1]);
    const sh = shapeOf(A);
    if (!sh || sh.rows !== sh.cols) throw new Error(`matrix.pow(): expects a square matrix, got ${sh ? sh.rows + "x" + sh.cols : "na"}`);
    if (!(n >= 0)) return NaN;
    const g = toGrid(A, "pow");
    const N = sh.rows;
    let result = Array.from({ length: N }, (_, r) => Array.from({ length: N }, (_2, c) => r === c ? 1 : 0));
    let base = g;
    let e = n;
    while (e > 0) {
      if (e & 1) result = matMul(result, base);
      base = matMul(base, base);
      e >>= 1;
    }
    return fromGrid(result, etOf(A));
  };
  M["matrix.transpose"] = (rt, a) => {
    const m = a[0];
    needMatrix("transpose", m);
    const sh = shapeOf(m);
    if (m.__vec !== void 0) return tagVector(m.slice(), sh.cols, sh.rows, m.__vec.et);
    const g = toGridAny(m);
    const out = [];
    for (let c = 0; c < sh.cols; c++) {
      const row = g.map((r) => r[c]);
      rt.markArray(row);
      out.push(row);
    }
    return tagMatrix(out, etOf(m), sh.rows);
  };
  M["matrix.submatrix"] = (rt, a) => {
    const m = a[0];
    needMatrix("submatrix", m);
    const sh = shapeOf(m);
    const fr = int(a[1]), tr = int(a[2]), fc = int(a[3]), tc = int(a[4]);
    if (!(0 <= fr && fr <= tr && tr < sh.rows && 0 <= fc && fc <= tc && tc < sh.cols)) {
      throw new Error(`matrix.submatrix(): invalid range rows ${a[1]}..${a[2]}, columns ${a[3]}..${a[4]} for a ${sh.rows}x${sh.cols} matrix`);
    }
    const out = [];
    for (let r = fr; r <= tr; r++) {
      const row = [];
      for (let c = fc; c <= tc; c++) row.push(cellAt(m, r, c));
      rt.markArray(row);
      out.push(row);
    }
    return tagMatrix(out, etOf(m), tc - fc + 1);
  };
  M["matrix.row"] = (rt, a) => {
    const m = a[0], i = int(a[1]);
    if (!Array.isArray(m)) return [];
    const sh = shapeOf(m);
    if (!(i >= 0) || i >= sh.rows) return [];
    const vals = [];
    for (let c = 0; c < sh.cols; c++) vals.push(cellAt(m, i, c));
    rt.markArray(vals);
    return tagVector(vals, 1, sh.cols, etOf(m));
  };
  M["matrix.col"] = (rt, a) => {
    const m = a[0], j = int(a[1]);
    if (!Array.isArray(m)) return [];
    const sh = shapeOf(m);
    if (!(j >= 0) || j >= sh.cols) return [];
    const vals = [];
    for (let r = 0; r < sh.rows; r++) vals.push(cellAt(m, r, j));
    rt.markArray(vals);
    return tagVector(vals, sh.rows, 1, etOf(m));
  };
  M["matrix.diag"] = (rt, a) => {
    const m = a[0], k = int(arg(a, 1, 0));
    needMatrix("diag", m);
    const sh = shapeOf(m);
    const vals = [];
    if (k >= 0) {
      for (let r = 0; r < sh.rows && r + k < sh.cols; r++) vals.push(cellAt(m, r, r + k));
    } else {
      for (let c = 0; c < sh.cols && c - k < sh.rows; c++) vals.push(cellAt(m, c - k, c));
    }
    rt.markArray(vals);
    return tagVector(vals, vals.length, 1, etOf(m));
  };
  M["matrix.identity"] = (rt, a) => {
    const n = Math.max(0, int(arg(a, 0, 0)) || 0);
    const g = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_2, c) => r === c ? 1 : 0));
    return fromGrid(g);
  };
  M["matrix.kron"] = (rt, a) => {
    const A = a[0], B = a[1];
    needNumeric("kron", A);
    needNumeric("kron", B);
    const sa = shapeOf(A), sb = shapeOf(B);
    const out = [];
    for (let r = 0; r < sa.rows * sb.rows; r++) {
      const row = new Array(sa.cols * sb.cols).fill(0);
      for (let c = 0; c < row.length; c++) {
        row[c] = cellAt(A, Math.floor(r / sb.rows), Math.floor(c / sb.cols)) * cellAt(B, r % sb.rows, c % sb.cols);
      }
      out.push(row);
    }
    return fromGrid(out, etAfter(etOf(A), etOf(B)));
  };
  function numericValues(name, m) {
    needNumeric(name, m);
    return cells(m).filter((v) => typeof v === "number" && !Number.isNaN(v));
  }
  var isNaValue = (v) => v === void 0 || v === null || v === NA || nan(v);
  function orderedValues(m) {
    return cells(m).filter((v) => !isNaValue(v)).sort(compareValues);
  }
  function compareValues(x, y) {
    if (typeof x === "number" && typeof y === "number") return x - y;
    if (typeof x === "boolean" && typeof y === "boolean") return (x ? 1 : 0) - (y ? 1 : 0);
    const sx = String(x), sy = String(y);
    return sx < sy ? -1 : sx > sy ? 1 : 0;
  }
  M["matrix.sum"] = (rt, a) => {
    let s = 0;
    for (const v of numericValues("sum", a[0])) s += v;
    return s;
  };
  M["matrix.avg"] = (rt, a) => {
    const xs = numericValues("avg", a[0]);
    return xs.length ? xs.reduce((p, q) => p + q, 0) / xs.length : NaN;
  };
  M["matrix.min"] = (rt, a) => {
    const xs = orderedValues(a[0]);
    return xs.length ? xs[0] : NaN;
  };
  M["matrix.max"] = (rt, a) => {
    const xs = orderedValues(a[0]);
    return xs.length ? xs[xs.length - 1] : NaN;
  };
  M["matrix.median"] = (rt, a) => {
    const xs = numericValues("median", a[0]).sort((x, y) => x - y);
    const n = xs.length;
    if (!n) return NaN;
    return n % 2 ? xs[(n - 1) / 2] : (xs[n / 2 - 1] + xs[n / 2]) / 2;
  };
  M["matrix.mode"] = (rt, a) => {
    const xs = orderedValues(a[0]);
    if (!xs.length) return NaN;
    let best = xs[0], bestN = 0, cur = xs[0], curN = 0;
    for (const v of xs) {
      if (compareValues(v, cur) === 0) curN++;
      else {
        cur = v;
        curN = 1;
      }
      if (curN > bestN) {
        best = cur;
        bestN = curN;
      }
    }
    return best;
  };
  M["matrix.stdev"] = (rt, a) => {
    const xs = numericValues("stdev", a[0]);
    const n = xs.length;
    if (n < 1) return NaN;
    const mean = xs.reduce((p, q) => p + q, 0) / n;
    let s = 0;
    for (const v of xs) s += (v - mean) * (v - mean);
    return Math.sqrt(s / (a[1] === false ? n : Math.max(1, n - 1)));
  };
  M["matrix.sort"] = (rt, a) => {
    const m = a[0];
    needMatrix("sort", m);
    const col = int(arg(a, 1, 0));
    const desc = arg(a, 2, 0) === 1;
    const key = (rowOrVec) => m.__vec !== void 0 ? rowOrVec : Array.isArray(rowOrVec) && col >= 0 && col < rowOrVec.length ? rowOrVec[col] : NaN;
    const rows = m.slice();
    rows.sort((x, y) => {
      const kx = key(x), ky = key(y);
      const nx = isNaValue(kx), ny = isNaValue(ky);
      if (nx && ny) return 0;
      if (nx) return 1;
      if (ny) return -1;
      const c = compareValues(kx, ky);
      return desc ? -c : c;
    });
    if (m.__vec !== void 0) {
      rt.markArrayMut(m);
      rows.forEach((v, k) => {
        m[k] = v;
      });
      return m;
    }
    mutOuter(rt, m);
    m.length = 0;
    for (const row of rows) m.push(row);
    return m;
  };
  M["matrix.diff"] = (rt, a) => {
    const A = a[0];
    const sa = shapeOf(A);
    if (a[1] === void 0 || a[1] === null) {
      needNumeric("diff", A);
      const out = [];
      for (let r = 1; r < sa.rows; r++) {
        const row = [];
        for (let c = 0; c < sa.cols; c++) row.push(cellAt(A, r, c) - cellAt(A, r - 1, c));
        rt.markArray(row);
        out.push(row);
      }
      return tagMatrix(out, etOf(A), sa.cols);
    }
    const B = a[1];
    if (typeof B === "number") return vecOrMatrix(A, scaleGrid(A, B, "diff"), etAfter(etOf(A)));
    needMatrix("diff", B);
    sameShape("diff", A, B);
    const g = toGrid(A, "diff").map((row, r) => row.map((v, c) => v - cellAt(B, r, c)));
    return vecOrMatrix(A, g, etAfter(etOf(A), etOf(B)));
  };
  function squareShape(m) {
    const sh = shapeOf(m);
    return sh && sh.rows === sh.cols ? sh : null;
  }
  var isZeroCell = (v) => v === 0 || v === false;
  M["matrix.is_square"] = (rt, a) => {
    const sh = shapeOf(a[0]);
    return !!sh && sh.rows === sh.cols;
  };
  M["matrix.is_symmetric"] = (rt, a) => {
    const m = a[0];
    const sh = squareShape(m);
    if (!sh) return false;
    for (let r = 0; r < sh.rows; r++) for (let c = r + 1; c < sh.cols; c++) if (cellAt(m, r, c) !== cellAt(m, c, r)) return false;
    return true;
  };
  M["matrix.is_antisymmetric"] = (rt, a) => {
    const m = a[0];
    const sh = squareShape(m);
    if (!sh) return false;
    for (let r = 0; r < sh.rows; r++) for (let c = r; c < sh.cols; c++) if (cellAt(m, r, c) !== -cellAt(m, c, r)) return false;
    return true;
  };
  M["matrix.is_identity"] = (rt, a) => {
    const m = a[0];
    const sh = squareShape(m);
    if (!sh || sh.rows === 0) return false;
    for (let r = 0; r < sh.rows; r++) for (let c = 0; c < sh.cols; c++) if (cellAt(m, r, c) !== (r === c ? 1 : 0)) return false;
    return true;
  };
  M["matrix.is_antidiagonal"] = (rt, a) => {
    const m = a[0];
    const sh = squareShape(m);
    if (!sh) return false;
    for (let r = 0; r < sh.rows; r++) for (let c = 0; c < sh.cols; c++) if (r + c !== sh.rows - 1 && !isZeroCell(cellAt(m, r, c))) return false;
    return true;
  };
  M["matrix.is_diagonal"] = (rt, a) => {
    const m = a[0];
    const sh = squareShape(m);
    if (!sh) return false;
    for (let r = 0; r < sh.rows; r++) for (let c = 0; c < sh.cols; c++) if (r !== c && !isZeroCell(cellAt(m, r, c))) return false;
    return true;
  };
  M["matrix.is_triangular"] = (rt, a) => {
    const m = a[0];
    const sh = shapeOf(m);
    if (!sh) return false;
    let upper = true, lower = true;
    for (let r = 0; r < sh.rows; r++) {
      for (let c = 0; c < r && c < sh.cols; c++) if (!isZeroCell(cellAt(m, r, c))) upper = false;
      for (let c = r + 1; c < sh.cols; c++) if (!isZeroCell(cellAt(m, r, c))) lower = false;
    }
    return upper || lower;
  };
  M["matrix.is_stochastic"] = (rt, a) => {
    const m = a[0];
    const sh = shapeOf(m);
    if (!sh || sh.rows === 0 || sh.cols === 0) return false;
    const rowSums = new Array(sh.rows).fill(0), colSums = new Array(sh.cols).fill(0);
    for (let r = 0; r < sh.rows; r++) {
      for (let c = 0; c < sh.cols; c++) {
        const v = cellAt(m, r, c);
        if (typeof v !== "number" || Number.isNaN(v) || v < 0) return false;
        rowSums[r] += v;
        colSums[c] += v;
      }
    }
    const one = (xs) => xs.every((s) => Math.abs(s - 1) < EPS);
    return one(rowSums) || one(colSums);
  };
  M["matrix.is_zero"] = (rt, a) => {
    if (!Array.isArray(a[0])) return false;
    for (const v of cells(a[0])) if (!isZeroCell(v)) return false;
    return true;
  };
  M["matrix.is_binary"] = (rt, a) => {
    if (!Array.isArray(a[0])) return false;
    for (const v of cells(a[0])) if (!(v === 0 || v === 1)) return false;
    return true;
  };
  function needSquare(name, m) {
    needMatrix(name, m);
    const sh = shapeOf(m);
    if (sh.rows !== sh.cols) throw new Error(`matrix.${name}(): expects a square matrix, got ${sh.rows}x${sh.cols}`);
    return sh;
  }
  M["matrix.det"] = (rt, a) => {
    const sh = needSquare("det", a[0]);
    const g = toGrid(a[0], "det");
    const n = sh.rows;
    let det = 1;
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(g[r][c]) > Math.abs(g[p][c])) p = r;
      if (Math.abs(g[p][c]) < 1e-300) return 0;
      if (p !== c) {
        const t = g[p];
        g[p] = g[c];
        g[c] = t;
        det = -det;
      }
      det *= g[c][c];
      for (let r = c + 1; r < n; r++) {
        const f = g[r][c] / g[c][c];
        for (let k = c; k < n; k++) g[r][k] -= f * g[c][k];
      }
    }
    return det;
  };
  function invertGrid(g) {
    const n = g.length;
    if (n === 0) return [];
    const A = g.map((row) => row.slice());
    const I = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_2, c) => r === c ? 1 : 0));
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      if (Math.abs(A[p][c]) < 1e-12) return null;
      const ta = A[p];
      A[p] = A[c];
      A[c] = ta;
      const ti = I[p];
      I[p] = I[c];
      I[c] = ti;
      const d = A[c][c];
      for (let k = 0; k < n; k++) {
        A[c][k] /= d;
        I[c][k] /= d;
      }
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = A[r][c];
        if (f === 0) continue;
        for (let k = 0; k < n; k++) {
          A[r][k] -= f * A[c][k];
          I[r][k] -= f * I[c][k];
        }
      }
    }
    return I;
  }
  M["matrix.inv"] = (rt, a) => {
    needSquare("inv", a[0]);
    const inv = invertGrid(toGrid(a[0], "inv"));
    return inv === null ? NaN : fromGrid(inv);
  };
  M["matrix.trace"] = (rt, a) => {
    const sh = shapeOf(a[0]);
    if (!sh) return NaN;
    const g = toGrid(a[0], "trace");
    let s = 0;
    for (let k = 0; k < Math.min(sh.rows, sh.cols); k++) s += g[k][k];
    return s;
  };
  M["matrix.rank"] = (rt, a) => {
    const sh = shapeOf(a[0]);
    if (!sh) return 0;
    const g = toGrid(a[0], "rank");
    const rows = sh.rows, cols = sh.cols;
    let rank = 0;
    for (let c = 0; c < cols && rank < rows; c++) {
      let p = rank;
      for (let r = rank + 1; r < rows; r++) if (Math.abs(g[r][c]) > Math.abs(g[p][c])) p = r;
      if (Math.abs(g[p][c]) < 1e-10) continue;
      const t = g[p];
      g[p] = g[rank];
      g[rank] = t;
      for (let r = rank + 1; r < rows; r++) {
        const f = g[r][c] / g[rank][c];
        for (let k = c; k < cols; k++) g[r][k] -= f * g[rank][k];
      }
      rank++;
    }
    return rank;
  };
  function jacobiEigen(g) {
    const n = g.length;
    const A = g.map((row) => row.slice());
    const V = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_2, c) => r === c ? 1 : 0));
    for (let sweep = 0; sweep < 100; sweep++) {
      let off = 0;
      for (let r = 0; r < n; r++) for (let c = r + 1; c < n; c++) off += A[r][c] * A[r][c];
      if (off < 1e-24) break;
      for (let p = 0; p < n - 1; p++) {
        for (let q = p + 1; q < n; q++) {
          if (Math.abs(A[p][q]) < 1e-300) continue;
          const theta = (A[q][q] - A[p][p]) / (2 * A[p][q]);
          const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
          const c = 1 / Math.sqrt(t * t + 1), s = t * c;
          for (let k = 0; k < n; k++) {
            const akp = A[k][p], akq = A[k][q];
            A[k][p] = c * akp - s * akq;
            A[k][q] = s * akp + c * akq;
          }
          for (let k = 0; k < n; k++) {
            const apk = A[p][k], aqk = A[q][k];
            A[p][k] = c * apk - s * aqk;
            A[q][k] = s * apk + c * aqk;
          }
          for (let k = 0; k < n; k++) {
            const vkp = V[k][p], vkq = V[k][q];
            V[k][p] = c * vkp - s * vkq;
            V[k][q] = s * vkp + c * vkq;
          }
        }
      }
    }
    const order = Array.from({ length: n }, (_, k) => k).sort((x, y) => A[y][y] - A[x][x]);
    return { values: order.map((k) => A[k][k]), vectors: order.map((k) => V.map((row) => row[k])) };
  }
  function isSymmetricGrid(g) {
    const n = g.length;
    let mag = 0;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) mag = Math.max(mag, Math.abs(g[r][c]));
    for (let r = 0; r < n; r++) for (let c = r + 1; c < n; c++) if (Math.abs(g[r][c] - g[c][r]) > 1e-12 * (mag || 1)) return false;
    return true;
  }
  function hessenberg(g) {
    const n = g.length;
    const A = g.map((row) => row.slice());
    for (let k = 0; k < n - 2; k++) {
      let norm = 0;
      for (let i = k + 1; i < n; i++) norm += A[i][k] * A[i][k];
      norm = Math.sqrt(norm);
      if (norm < 1e-300) continue;
      const alpha = A[k + 1][k] > 0 ? -norm : norm;
      const v = new Array(n).fill(0);
      v[k + 1] = A[k + 1][k] - alpha;
      for (let i = k + 2; i < n; i++) v[i] = A[i][k];
      let vn = 0;
      for (let i = k + 1; i < n; i++) vn += v[i] * v[i];
      if (vn < 1e-300) continue;
      for (let j = 0; j < n; j++) {
        let dot = 0;
        for (let i = k + 1; i < n; i++) dot += v[i] * A[i][j];
        const f = 2 * dot / vn;
        for (let i = k + 1; i < n; i++) A[i][j] -= f * v[i];
      }
      for (let i = 0; i < n; i++) {
        let dot = 0;
        for (let j = k + 1; j < n; j++) dot += A[i][j] * v[j];
        const f = 2 * dot / vn;
        for (let j = k + 1; j < n; j++) A[i][j] -= f * v[j];
      }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < i - 1; j++) A[i][j] = 0;
    return A;
  }
  var cadd = (x, y) => [x[0] + y[0], x[1] + y[1]];
  var csub = (x, y) => [x[0] - y[0], x[1] - y[1]];
  var cmul = (x, y) => [x[0] * y[0] - x[1] * y[1], x[0] * y[1] + x[1] * y[0]];
  var cabs = (x) => Math.hypot(x[0], x[1]);
  var cscale = (x, k) => [x[0] * k, x[1] * k];
  var cconj = (x) => [x[0], -x[1]];
  function cdiv(x, y) {
    const d = y[0] * y[0] + y[1] * y[1] || 1e-300;
    return [(x[0] * y[0] + x[1] * y[1]) / d, (x[1] * y[0] - x[0] * y[1]) / d];
  }
  function csqrt(x) {
    const r = Math.hypot(x[0], x[1]);
    if (r === 0) return [0, 0];
    const t = Math.sqrt((r + Math.abs(x[0])) / 2);
    const u = x[1] / (2 * t);
    return x[0] >= 0 ? [t, u] : [u, t];
  }
  function qrEigenvalues(g) {
    const n = g.length;
    if (n === 0) return [];
    if (n === 1) return [[g[0][0], 0]];
    const H = hessenberg(g).map((row) => row.map((v) => [v, 0]));
    const out = [];
    let hi = n - 1, iter = 0;
    while (hi >= 0) {
      let lo = hi;
      while (lo > 0) {
        const s = cabs(H[lo - 1][lo - 1]) + cabs(H[lo][lo]);
        if (cabs(H[lo][lo - 1]) <= 1e-14 * (s || 1)) {
          H[lo][lo - 1] = [0, 0];
          break;
        }
        lo--;
      }
      if (lo === hi) {
        out.push(H[hi][hi]);
        hi--;
        iter = 0;
        continue;
      }
      if (iter++ > 300) {
        out.push(H[hi][hi]);
        hi--;
        iter = 0;
        continue;
      }
      const a = H[hi - 1][hi - 1], b = H[hi - 1][hi], c = H[hi][hi - 1], d = H[hi][hi];
      const tr = cscale(cadd(a, d), 0.5);
      const hd = cscale(csub(a, d), 0.5);
      const disc = csqrt(cadd(cmul(hd, hd), cmul(b, c)));
      const l1 = cadd(tr, disc), l2 = csub(tr, disc);
      const mu = cabs(csub(l1, d)) <= cabs(csub(l2, d)) ? l1 : l2;
      for (let k = lo; k <= hi; k++) H[k][k] = csub(H[k][k], mu);
      const rots = [];
      for (let k = lo; k < hi; k++) {
        const f = H[k][k], gv = H[k + 1][k];
        const r = Math.hypot(cabs(f), cabs(gv)) || 1;
        const cc = cscale(cconj(f), 1 / r), ss = cscale(cconj(gv), 1 / r);
        rots.push([cc, ss]);
        for (let j = k; j <= hi; j++) {
          const x = H[k][j], y = H[k + 1][j];
          H[k][j] = cadd(cmul(cc, x), cmul(ss, y));
          H[k + 1][j] = csub(cmul(cconj(cc), y), cmul(cconj(ss), x));
        }
        H[k + 1][k] = [0, 0];
      }
      for (let k = lo; k < hi; k++) {
        const [cc, ss] = rots[k - lo];
        for (let i = lo; i <= Math.min(k + 1, hi); i++) {
          const x = H[i][k], y = H[i][k + 1];
          H[i][k] = cadd(cmul(x, cconj(cc)), cmul(y, cconj(ss)));
          H[i][k + 1] = csub(cmul(y, cc), cmul(x, ss));
        }
      }
      for (let k = lo; k <= hi; k++) H[k][k] = cadd(H[k][k], mu);
    }
    return out;
  }
  function eigenPairs(g) {
    const n = g.length;
    if (n === 0) return { values: [], vectors: [] };
    if (isSymmetricGrid(g)) {
      const je = jacobiEigen(g);
      return { values: je.values.map((v) => [v, 0]), vectors: je.vectors };
    }
    const ev = qrEigenvalues(g);
    ev.sort((x, y) => y[0] - x[0] || y[1] - x[1]);
    const vectors = ev.map((pair) => inverseIteration(g, pair[0], pair[1]));
    return { values: ev, vectors };
  }
  function inverseIteration(g, re, im) {
    const n = g.length;
    let M2 = null;
    for (let attempt = 0; attempt < 6 && M2 === null; attempt++) {
      const shift = re + attempt * 1e-9 * Math.max(1, Math.abs(re));
      M2 = luFactory(g.map((row, r) => row.map((v, c) => r === c ? v - shift : v)));
    }
    let x = Array.from({ length: n }, (_, i) => 1 + i * 7919 % 13 / 13);
    if (Math.abs(im) > 1e-10) {
      const Mc = luComplexFactory(g, [re, im]);
      if (Mc) {
        let z = x.map((v) => [v, 0]);
        for (let it = 0; it < 30; it++) {
          const y = Mc(z);
          const norm2 = Math.sqrt(y.reduce((s, v) => s + v[0] * v[0] + v[1] * v[1], 0));
          if (!Number.isFinite(norm2) || norm2 === 0) break;
          z = y.map((v) => [v[0] / norm2, v[1] / norm2]);
        }
        const nr = Math.sqrt(z.reduce((s, v) => s + v[0] * v[0], 0));
        const ni = Math.sqrt(z.reduce((s, v) => s + v[1] * v[1], 0));
        x = nr >= ni ? z.map((v) => v[0]) : z.map((v) => v[1]);
      }
    } else if (M2) {
      for (let it = 0; it < 30; it++) {
        const y = M2(x);
        const norm2 = Math.hypot(...y);
        if (!Number.isFinite(norm2) || norm2 === 0) break;
        x = y.map((v) => v / norm2);
      }
    }
    const norm = Math.hypot(...x) || 1;
    return x.map((v) => v / norm);
  }
  function luFactory(A) {
    const n = A.length;
    const LU = A.map((r) => r.slice());
    const piv = Array.from({ length: n }, (_, i) => i);
    for (let k = 0; k < n; k++) {
      let p = k;
      for (let i = k + 1; i < n; i++) if (Math.abs(LU[i][k]) > Math.abs(LU[p][k])) p = i;
      if (Math.abs(LU[p][k]) < 1e-13) return null;
      if (p !== k) {
        const t = LU[p];
        LU[p] = LU[k];
        LU[k] = t;
        const tp = piv[p];
        piv[p] = piv[k];
        piv[k] = tp;
      }
      for (let i = k + 1; i < n; i++) {
        const f = LU[i][k] / LU[k][k];
        LU[i][k] = f;
        for (let j = k + 1; j < n; j++) LU[i][j] -= f * LU[k][j];
      }
    }
    return (b) => {
      const x = piv.map((i) => b[i]);
      for (let i = 1; i < n; i++) for (let j = 0; j < i; j++) x[i] -= LU[i][j] * x[j];
      for (let i = n - 1; i >= 0; i--) {
        let s = x[i];
        for (let j = i + 1; j < n; j++) s -= LU[i][j] * x[j];
        x[i] = s / LU[i][i];
      }
      return x;
    };
  }
  function luComplexFactory(A, shift) {
    const n = A.length;
    const LU = A.map((row, r) => row.map((v, c) => r === c ? [v - shift[0], -shift[1] - 1e-12] : [v, 0]));
    const piv = Array.from({ length: n }, (_, i) => i);
    for (let k = 0; k < n; k++) {
      let p = k;
      for (let i = k + 1; i < n; i++) if (cabs(LU[i][k]) > cabs(LU[p][k])) p = i;
      if (cabs(LU[p][k]) < 1e-300) return null;
      if (p !== k) {
        const t = LU[p];
        LU[p] = LU[k];
        LU[k] = t;
        const tp = piv[p];
        piv[p] = piv[k];
        piv[k] = tp;
      }
      for (let i = k + 1; i < n; i++) {
        const f = cdiv(LU[i][k], LU[k][k]);
        LU[i][k] = f;
        for (let j = k + 1; j < n; j++) LU[i][j] = csub(LU[i][j], cmul(f, LU[k][j]));
      }
    }
    return (b) => {
      const x = piv.map((i) => b[i]);
      for (let i = 1; i < n; i++) for (let j = 0; j < i; j++) x[i] = csub(x[i], cmul(LU[i][j], x[j]));
      for (let i = n - 1; i >= 0; i--) {
        let s = x[i];
        for (let j = i + 1; j < n; j++) s = csub(s, cmul(LU[i][j], x[j]));
        x[i] = cdiv(s, LU[i][i]);
      }
      return x;
    };
  }
  M["matrix.eigenvalues"] = (rt, a) => {
    needSquare("eigenvalues", a[0]);
    const g = toGrid(a[0], "eigenvalues");
    const vals = eigenPairs(g).values.map((p) => p[0]);
    rt.markArray(vals);
    return tagVector(vals, vals.length, 1, "float");
  };
  M["matrix.eigenvectors"] = (rt, a) => {
    needSquare("eigenvectors", a[0]);
    const g = toGrid(a[0], "eigenvectors");
    const { vectors } = eigenPairs(g);
    const n = g.length;
    const out = Array.from({ length: n }, () => new Array(n).fill(0));
    vectors.forEach((v, k) => v.forEach((x, r) => {
      out[r][k] = x;
    }));
    return fromGrid(out);
  };
  M["matrix.pinv"] = (rt, a) => {
    needMatrix("pinv", a[0]);
    const A = toGrid(a[0], "pinv");
    const m = A.length, n = m ? A[0].length : 0;
    if (m === 0 || n === 0) return fromGrid(Array.from({ length: n }, () => new Array(m).fill(0)));
    const ata = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_2, j) => {
      let s = 0;
      for (let k = 0; k < m; k++) s += A[k][i] * A[k][j];
      return s;
    }));
    const { values, vectors } = jacobiEigen(ata);
    const tol = Math.max(0, values[0] || 0) * Math.max(m, n) * 1e-12;
    const W = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_2, c) => vectors[c][r] * (values[c] > tol ? 1 / values[c] : 0)));
    const VT = Array.from({ length: n }, (_, k) => vectors[k]);
    const WV = matMul(W, VT);
    const AT = Array.from({ length: n }, (_, c) => A.map((row) => row[c]));
    return fromGrid(matMul(WV, AT));
  };
  var MATRIX_IMPLS = M;
  var MATRIX_NUMERIC = /* @__PURE__ */ new Set([
    "sum",
    "avg",
    "median",
    "stdev",
    "diff",
    "det",
    "inv",
    "trace",
    "rank",
    "eigenvalues",
    "eigenvectors",
    "pinv",
    "kron",
    "mult",
    "pow",
    "is_triangular",
    "is_stochastic"
  ]);
  var MATRIX_SHAPE_KEEPERS = /* @__PURE__ */ new Set([
    "copy",
    "transpose",
    "submatrix",
    "reverse",
    "reshape",
    "sort",
    "fill",
    "concat",
    "swap_rows",
    "swap_columns",
    "swap_columns_rows",
    "add_row",
    "add_col",
    "remove_row",
    "remove_col"
  ]);
  var SHARED_ARRAY_NAMES = /* @__PURE__ */ new Set([
    "get",
    "set",
    "sum",
    "avg",
    "average",
    "min",
    "max",
    "reverse",
    "sort",
    "copy",
    "concat",
    "fill",
    "median",
    "stdev",
    "size",
    "slice",
    "join",
    "includes",
    "indexof",
    "lastindexof",
    "first",
    "last"
  ]);
  var METHOD_NAMES = [
    "rows",
    "columns",
    "elements_count",
    "row",
    "col",
    "add_row",
    "add_col",
    "remove_row",
    "remove_col",
    "concat",
    "copy",
    "fill",
    "reshape",
    "reverse",
    "swap_rows",
    "swap_columns",
    "swap_columns_rows",
    "mult",
    "pow",
    "transpose",
    "submatrix",
    "diag",
    "kron",
    "sum",
    "avg",
    "min",
    "max",
    "median",
    "mode",
    "stdev",
    "sort",
    "diff",
    "is_square",
    "is_symmetric",
    "is_antisymmetric",
    "is_identity",
    "is_antidiagonal",
    "is_diagonal",
    "is_triangular",
    "is_stochastic",
    "is_zero",
    "is_binary",
    "det",
    "inv",
    "trace",
    "rank",
    "eigenvalues",
    "eigenvectors",
    "pinv"
  ];
  var MATRIX_METHODS = /* @__PURE__ */ Object.create(null);
  for (const name of METHOD_NAMES) {
    MATRIX_METHODS[name] = (rt, o, a) => M["matrix." + name](rt, [o, ...a]);
  }
  function matrixMethod(obj, name, args) {
    if (obj.__mx === void 0 && SHARED_ARRAY_NAMES.has(name)) return null;
    const fn = MATRIX_METHODS[name];
    return fn ? [fn, args] : null;
  }

  // pine-engine/src/site.js
  var Buf = class {
    constructor(cap = 64) {
      this.a = new Float64Array(Math.max(8, cap));
      this.n = 0;
      this.savedLen = 0;
    }
    _ensure(m) {
      if (m <= this.a.length) return;
      let c = Math.max(8, this.a.length * 2);
      while (c < m) c *= 2;
      const b = new Float64Array(c);
      b.set(this.a);
      this.a = b;
    }
    push(v) {
      this._ensure(this.n + 1);
      this.a[this.n++] = v;
      return v;
    }
    get(i) {
      return i >= 0 && i < this.n ? this.a[i] : NaN;
    }
    last(k = 0) {
      const j = this.n - 1 - k;
      return j >= 0 ? this.a[j] : NaN;
    }
    get length() {
      return this.n;
    }
    truncate(n) {
      if (n < this.n) this.n = n;
    }
  };
  function copyState(v) {
    if (v === null || typeof v !== "object" || v instanceof Buf) return v;
    if (Array.isArray(v)) return copyTags(v, v.slice());
    const o = Object.create(Object.getPrototypeOf(v));
    for (const k in v) o[k] = copyState(v[k]);
    return o;
  }
  var Site = class {
    constructor(impl, args) {
      this.impl = impl;
      this.st = impl.init ? impl.init(args) : {};
      this.bufs = [];
      this.bar = -1;
      this.saved = null;
      this.calls = 0;
    }
    buf(i) {
      while (this.bufs.length <= i) this.bufs.push(new Buf());
      return this.bufs[i];
    }
    // advance the site to bar `i`; returns true if this is the first call
    // on this bar (state is the committed state), false if it is a re-entry
    // (state restored from checkpoint).
    enter(i) {
      if (this.bar !== i) {
        this.bar = i;
        this.saved = copyState(this.st);
        for (const b of this.bufs) b.savedLen = b.n;
        return true;
      }
      this.st = copyState(this.saved);
      for (const b of this.bufs) b.truncate(b.savedLen);
      return false;
    }
    rollback() {
      if (this.saved !== null) this.st = copyState(this.saved);
      for (const b of this.bufs) b.truncate(b.savedLen);
    }
    // softRollback() is the runtime's tick-path variant (R15): it shares the
    // checkpoint object instead of deep-copying it. Safe ONLY under the
    // runtime's discipline — every step() runs after call() -> enter(), and
    // enter()'s re-entry path reassigns `saved` to a fresh copy of this.st
    // before step() can mutate anything, so the sharing is broken before it
    // is observable. rollback() keeps the copying semantics for direct users
    // of the Site API (step() without a preceding enter()).
    softRollback() {
      if (this.saved !== null) this.st = this.saved;
      for (const b of this.bufs) b.truncate(b.savedLen);
    }
  };
  var RunWin = class {
    constructor(buf) {
      this.buf = buf || new Buf();
      this.sum = 0;
      this.nan = 0;
    }
    push(v) {
      this.buf.push(v);
      if (Number.isNaN(v)) this.nan++;
      else this.sum += v;
    }
    add(v) {
      if (Number.isNaN(v)) this.nan++;
      else this.sum += v;
    }
    advance(len) {
      const n = this.buf.n;
      if (n > len) {
        const w = this.buf.get(n - len - 1);
        if (Number.isNaN(w)) this.nan--;
        else this.sum -= w;
      }
    }
    // mean of the last `len` values; NaN if the window is incomplete or
    // contains na.
    value(len) {
      const n = this.buf.n;
      if (n < len || this.nan > 0) return NaN;
      return this.sum / len;
    }
    hasFull(len) {
      return this.buf.n >= len && this.nan === 0;
    }
  };

  // pine-engine/src/ta.js
  function intArg(v) {
    const n = typeof v === "number" ? v : NaN;
    if (!Number.isFinite(n)) return NaN;
    return Math.trunc(n);
  }
  function newAvg() {
    return { len: NaN, fcnt: 0, sum: 0, prev: NaN };
  }
  function recCalc(m, v, len, alpha) {
    if (len !== m.len) {
      m.len = len;
      m.fcnt = 0;
      m.sum = 0;
      m.prev = NaN;
    }
    if (Number.isNaN(v)) return NaN;
    m.fcnt++;
    m.sum += v;
    if (m.fcnt < len) return NaN;
    if (m.fcnt === len) {
      m.prev = m.sum / len;
      return m.prev;
    }
    m.prev = alpha * v + (1 - alpha) * m.prev;
    return m.prev;
  }
  var emaCalc = (m, v, len) => recCalc(m, v, len, 2 / (len + 1));
  var rmaCalc = (m, v, len) => recCalc(m, v, len, 1 / len);
  function winOf(site, i) {
    const key = "w" + i;
    if (site.st[key] === void 0) site.st[key] = new RunWin(site.buf(i));
    return site.st[key];
  }
  function winPushAt(site, i, v, len) {
    return winStep(site, i, i, v, len);
  }
  function winStep(site, bi, wi, v, len) {
    const key = "w" + wi;
    if (site.st[key] === void 0) site.st[key] = new RunWin(site.buf(bi));
    const w = site.st[key];
    const lenKey = "len" + wi;
    if (site.st[lenKey] !== len) {
      site.st[lenKey] = len;
      w.sum = 0;
      w.nan = 0;
      const n = w.buf.n;
      for (let j = Math.max(0, n - len); j < n; j++) {
        const x = w.buf.get(j);
        if (Number.isNaN(x)) w.nan++;
        else w.sum += x;
      }
      if (v !== void 0) w.push(v);
    } else if (v !== void 0) {
      w.push(v);
    } else {
      w.add(w.buf.get(w.buf.n - 1));
    }
    w.advance(len);
    return w;
  }
  function welford(s, v, len) {
    const b = s.buf(0);
    if (Number.isNaN(v)) s.st.nan = (s.st.nan || 0) + 1;
    else {
      s.st.n = (s.st.n || 0) + 1;
      const d = v - (s.st.mean || 0);
      s.st.mean = (s.st.mean || 0) + d / s.st.n;
      s.st.m2 = (s.st.m2 || 0) + d * (v - s.st.mean);
    }
    if (b.n > len) {
      const w = b.get(b.n - len - 1);
      if (Number.isNaN(w)) s.st.nan = Math.max(0, (s.st.nan || 0) - 1);
      else {
        const d = w - (s.st.mean || 0);
        s.st.n = Math.max(0, s.st.n - 1);
        s.st.mean = (s.st.mean || 0) - d / (s.st.n || 1);
        s.st.m2 = Math.max(0, (s.st.m2 || 0) - d * (w - (s.st.mean || 0)));
      }
    }
  }
  function welfordValue(s, len) {
    if ((s.st.nan || 0) > 0 || s.buf(0).n < len) return NaN;
    const variance = (s.st.m2 || 0) / len;
    return variance < 0 ? NaN : Math.sqrt(variance);
  }
  function aroonOf(buf, len, wantMax) {
    const n = buf.n;
    const count = len + 1;
    if (n < count) return NaN;
    let best = NaN, bestOffset = 0, seen = false;
    for (let j = 0; j < count; j++) {
      const v = buf.get(n - 1 - j);
      if (Number.isNaN(v)) return NaN;
      if (!seen || (wantMax ? v > best : v < best)) {
        best = v;
        bestOffset = j;
        seen = true;
      }
    }
    return 100 * (len - bestOffset) / len;
  }
  function anchorBucket(anchor, t) {
    const a = String(anchor).toUpperCase();
    if (a === "D" || a === "1D") return Math.floor(t / 86400);
    if (a === "W" || a === "1W") return Math.floor((t + 345600) / 604800);
    const d = new Date(t * 1e3);
    return d.getUTCFullYear() * 12 + d.getUTCMonth();
  }
  function trOf(rt, handleNa) {
    const b = rt.bars, i = rt.i;
    if (i === 0) return handleNa ? b.high[0] - b.low[0] : NaN;
    const pc = b.close[i - 1];
    return Math.max(b.high[i] - b.low[i], Math.abs(b.high[i] - pc), Math.abs(b.low[i] - pc));
  }
  function wmaOf(buf, len) {
    const n = buf.n;
    if (n < len) return NaN;
    let num4 = 0;
    for (let j = 0; j < len; j++) {
      const v = buf.get(n - 1 - j);
      if (Number.isNaN(v)) return NaN;
      num4 += (len - j) * v;
    }
    return num4 / (len * (len + 1) / 2);
  }
  function extremeOf(buf, len, wantMax) {
    const n = buf.n;
    if (n < len) return NaN;
    let best = NaN, seen = false;
    for (let j = 0; j < len; j++) {
      const v = buf.get(n - 1 - j);
      if (Number.isNaN(v)) return NaN;
      if (!seen || (wantMax ? v > best : v < best)) {
        best = v;
        seen = true;
      }
    }
    return best;
  }
  var TA_IMPLS = {
    "ta.sma": {
      argc: 2,
      init: () => ({}),
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        return winPushAt(s, 0, a[0], len).value(len);
      }
    },
    "ta.ema": {
      argc: 2,
      init: () => newAvg(),
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        return emaCalc(s.st, a[0], len);
      }
    },
    "ta.rma": {
      argc: 2,
      init: () => newAvg(),
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        return rmaCalc(s.st, a[0], len);
      }
    },
    "ta.wma": {
      argc: 2,
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        s.buf(0).push(a[0]);
        return wmaOf(s.buf(0), len);
      }
    },
    "ta.hma": {
      argc: 2,
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        s.buf(0).push(a[0]);
        const half = Math.max(1, Math.round(len / 2));
        const sqrtLen = Math.max(1, Math.round(Math.sqrt(len)));
        const wHalf = wmaOf(s.buf(0), half);
        const wFull = wmaOf(s.buf(0), len);
        const diff = Number.isNaN(wHalf) || Number.isNaN(wFull) ? NaN : 2 * wHalf - wFull;
        s.buf(1).push(diff);
        return wmaOf(s.buf(1), sqrtLen);
      }
    },
    "ta.vwma": {
      argc: 2,
      init: () => ({}),
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        const v = a[0], vol = rt.bars.volume[rt.i];
        winPushAt(s, 0, Number.isNaN(v) ? NaN : v * vol, len);
        winPushAt(s, 1, vol, len);
        const sv = winOf(s, 1).value(len);
        return Number.isNaN(sv) || sv === 0 ? NaN : winOf(s, 0).value(len) / sv;
      }
    },
    // Symmetrically weighted MA over 4 bars. "Symmetric" is literal: the
    // weights are 1,2,2,1 over /6, not a ramp of 1,2,3,4.
    "ta.swma": {
      argc: 1,
      step(rt, s, a) {
        s.buf(0).push(a[0]);
        const b = s.buf(0);
        if (b.n < 4) return NaN;
        const v3 = b.get(b.n - 4), v2 = b.get(b.n - 3), v1 = b.get(b.n - 2), v0 = b.get(b.n - 1);
        if (Number.isNaN(v3 + v2 + v1 + v0)) return NaN;
        return (v3 + 2 * v2 + 2 * v1 + v0) / 6;
      }
    },
    "ta.alma": {
      argc: 2,
      init: () => ({ key: "", w: null, denom: 1 }),
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        const offset = a.length > 2 && a[2] !== void 0 ? a[2] : 0.85;
        const sigma = a.length > 3 && a[3] !== void 0 ? a[3] : 6;
        const key = len + "|" + offset + "|" + sigma;
        if (s.st.key !== key) {
          const w = new Float64Array(len);
          const m = offset * (len - 1), sd = len / sigma;
          let denom = 0;
          for (let i = 0; i < len; i++) {
            w[i] = Math.exp(-((i - m) * (i - m)) / (2 * sd * sd));
            denom += w[i];
          }
          s.st.key = key;
          s.st.w = w;
          s.st.denom = denom || 1;
        }
        s.buf(0).push(a[0]);
        const b = s.buf(0);
        if (b.n < len) return NaN;
        let num4 = 0;
        for (let j = 0; j < len; j++) {
          const v = b.get(b.n - 1 - j);
          if (Number.isNaN(v)) return NaN;
          num4 += s.st.w[len - 1 - j] * v;
        }
        return num4 / s.st.denom;
      }
    },
    "ta.linreg": {
      argc: 2,
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        const off = a.length > 2 && a[2] !== void 0 ? intArg(a[2]) : 0;
        s.buf(0).push(a[0]);
        const b = s.buf(0);
        if (b.n < len) return NaN;
        let sy = 0, sxy = 0, sx = 0, sxx = 0;
        for (let k = 0; k < len; k++) {
          const v = b.get(b.n - len + k);
          if (Number.isNaN(v)) return NaN;
          sy += v;
          sx += k;
          sxx += k * k;
          sxy += k * v;
        }
        const d = len * sxx - sx * sx;
        if (d === 0) return NaN;
        const slope = (len * sxy - sx * sy) / d;
        const intercept = (sy - slope * sx) / len;
        return intercept + slope * (len - 1 - off);
      }
    },
    "ta.rsi": {
      argc: 2,
      init: () => ({ sumG: 0, sumL: 0, cnt: 0, avgG: NaN, avgL: NaN }),
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        const b = s.buf(0);
        b.push(a[0]);
        const n = b.n;
        if (n < 2) return NaN;
        const prev = b.get(n - 2), v = b.get(n - 1);
        if (Number.isNaN(prev) || Number.isNaN(v)) return NaN;
        const ch = v - prev;
        const gain = Math.max(ch, 0), loss = Math.max(-ch, 0);
        if (s.st.cnt < len - 1) {
          s.st.sumG += gain;
          s.st.sumL += loss;
          s.st.cnt++;
          return NaN;
        }
        if (s.st.cnt === len - 1) {
          s.st.sumG += gain;
          s.st.sumL += loss;
          s.st.cnt++;
          s.st.avgG = s.st.sumG / len;
          s.st.avgL = s.st.sumL / len;
        } else {
          s.st.avgG = (s.st.avgG * (len - 1) + gain) / len;
          s.st.avgL = (s.st.avgL * (len - 1) + loss) / len;
        }
        if (s.st.avgL === 0) return 100;
        if (s.st.avgG === 0) return 0;
        return 100 - 100 / (1 + s.st.avgG / s.st.avgL);
      }
    },
    "ta.stoch": {
      argc: 4,
      step(rt, s, a) {
        const len = intArg(a[3]);
        if (!(len >= 1)) return NaN;
        s.buf(0).push(a[0]);
        s.buf(1).push(a[1]);
        s.buf(2).push(a[2]);
        const hh = extremeOf(s.buf(1), len, true);
        const ll = extremeOf(s.buf(2), len, false);
        if (Number.isNaN(hh) || Number.isNaN(ll) || Number.isNaN(a[0])) return NaN;
        return 100 * (a[0] - ll) / (hh - ll);
      }
    },
    // Classic definition: signal = EMA of the MACD line. (TradingView's
    // built-in MACD indicator defaults its signal smoothing to SMA — see
    // examples/macd.pine which exposes both.)
    "ta.macd": {
      argc: 4,
      init: () => ({ fast: newAvg(), slow: newAvg(), sig: newAvg() }),
      step(rt, s, a) {
        const fast = intArg(a[1]), slow = intArg(a[2]), sigLen = intArg(a[3]);
        if (!(fast >= 1 && slow >= 1 && sigLen >= 1)) return [NaN, NaN, NaN];
        const f = emaCalc(s.st.fast, a[0], fast);
        const m = emaCalc(s.st.slow, a[0], slow);
        const macd = Number.isNaN(m) || Number.isNaN(f) ? NaN : f - m;
        const signal = emaCalc(s.st.sig, macd, sigLen);
        return [macd, signal, Number.isNaN(macd) || Number.isNaN(signal) ? NaN : macd - signal];
      }
    },
    "ta.cci": {
      argc: 2,
      init: () => ({}),
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        const run = winPushAt(s, 0, a[0], len);
        const mean = run.value(len);
        if (Number.isNaN(mean)) return NaN;
        const b = run.buf;
        let dev = 0;
        for (let j = 0; j < len; j++) dev += Math.abs(b.get(b.n - 1 - j) - mean);
        dev /= len;
        return dev === 0 ? NaN : (a[0] - mean) / (0.015 * dev);
      }
    },
    "ta.mfi": {
      argc: 1,
      init: () => ({}),
      step(rt, s, a) {
        const len = intArg(a[0]);
        if (!(len >= 1)) return NaN;
        const bars = rt.bars, i = rt.i;
        const tp = (bars.high[i] + bars.low[i] + bars.close[i]) / 3;
        const b0 = s.buf(0);
        b0.push(tp);
        const n = b0.n;
        const vol = Number.isNaN(bars.volume[i]) ? 0 : bars.volume[i];
        const mf = tp * vol;
        let posF = 0, negF = 0;
        if (n >= 2) {
          const prev = b0.get(n - 2);
          if (!Number.isNaN(prev) && !Number.isNaN(tp)) {
            if (tp > prev) posF = mf;
            else if (tp < prev) negF = mf;
          }
        }
        const pos = winPushAt(s, 1, posF, len);
        const neg = winPushAt(s, 2, negF, len);
        if (pos.buf.n < len) return NaN;
        const p = pos.sum, q = neg.sum;
        if (q === 0) return p === 0 ? NaN : 100;
        return 100 - 100 / (1 + p / q);
      }
    },
    "ta.atr": {
      argc: 1,
      init: () => newAvg(),
      step(rt, s, a) {
        const len = intArg(a[0]);
        if (!(len >= 1)) return NaN;
        return rmaCalc(s.st, trOf(rt, true), len);
      }
    },
    // handle_na optional: the bare/zero-arg form (ta.tr used as a variable,
    // R6) uses the previous close on bar 0 — high - low — like TradingView's
    // `ta.tr` variable. Registered in VAR_STYLE_FNS so `ta.tr` without
    // parentheses works; `ta.tr(true/false)` keeps the explicit form.
    "ta.tr": {
      argc: 0,
      step(rt, s, a) {
        const handleNa = a.length > 0 && a[0] !== void 0 ? a[0] !== false : true;
        return trOf(rt, handleNa);
      }
    },
    "ta.stdev": stdevImpl(false),
    "ta.variance": stdevImpl(true),
    "ta.dev": {
      argc: 2,
      init: () => ({}),
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        const run = winPushAt(s, 0, a[0], len);
        const mean = run.value(len);
        if (Number.isNaN(mean)) return NaN;
        const b = run.buf;
        let dev = 0;
        for (let j = 0; j < len; j++) dev += Math.abs(b.get(b.n - 1 - j) - mean);
        return dev / len;
      }
    },
    "ta.correlation": {
      argc: 3,
      init: () => ({ sx: 0, sy: 0, sxy: 0, sxx: 0, syy: 0, nanX: 0, nanY: 0 }),
      step(rt, s, a) {
        const len = intArg(a[2]);
        if (!(len >= 1)) return NaN;
        const x = a[0], y = a[1];
        s.buf(0).push(x);
        s.buf(1).push(y);
        const nx = s.buf(0).n;
        if (Number.isNaN(x)) s.st.nanX++;
        else {
          s.st.sx += x;
          s.st.sxx += x * x;
          if (!Number.isNaN(y)) {
            s.st.sy += y;
            s.st.syy += y * y;
            s.st.sxy += x * y;
          }
        }
        if (Number.isNaN(y)) s.st.nanY++;
        if (nx > len) {
          const wx = s.buf(0).get(nx - len - 1), wy = s.buf(1).get(nx - len - 1);
          if (Number.isNaN(wx)) s.st.nanX--;
          else {
            s.st.sx -= wx;
            s.st.sxx -= wx * wx;
          }
          if (Number.isNaN(wy)) s.st.nanY--;
          else {
            s.st.sy -= wy;
            s.st.syy -= wy * wy;
          }
          if (!Number.isNaN(wx) && !Number.isNaN(wy)) s.st.sxy -= wx * wy;
        }
        if (nx < len || s.st.nanX > 0 || s.st.nanY > 0) return NaN;
        const d = len * s.st.sxx - s.st.sx * s.st.sx;
        const e = len * s.st.syy - s.st.sy * s.st.sy;
        if (d <= 0 || e <= 0) return NaN;
        const c = len * s.st.sxy - s.st.sx * s.st.sy;
        return c / Math.sqrt(d * e);
      }
    },
    "ta.sar": {
      argc: 0,
      init: () => ({ trend: 0, sar: NaN, ep: NaN, af: NaN }),
      step(rt, s, a) {
        const start = +a[0] || 0.02, inc = +a[1] || 0.02, max = +a[2] || 0.2;
        const bars = rt.bars, i = rt.i;
        const h = bars.high[i], l = bars.low[i], c = bars.close[i];
        const st = s.st;
        if (st.trend === 0) {
          st.trend = c >= bars.open[i] ? 1 : -1;
          st.sar = st.trend === 1 ? l : h;
          st.ep = st.trend === 1 ? h : l;
          st.af = start;
          return st.sar;
        }
        let sar = st.sar + st.af * (st.ep - st.sar);
        if (st.trend === 1) {
          if (i >= 2) sar = Math.max(sar, Math.min(bars.low[i - 1], bars.low[i - 2]));
          else if (i === 1) sar = Math.max(sar, bars.low[0]);
          if (l < sar) {
            st.trend = -1;
            st.sar = Math.max(st.ep, h);
            st.ep = l;
            st.af = start;
            return st.sar;
          }
          st.sar = sar;
          if (h > st.ep) {
            st.ep = h;
            st.af = Math.min(st.af + inc, max);
          }
        } else {
          if (i >= 2) sar = Math.min(sar, Math.max(bars.high[i - 1], bars.high[i - 2]));
          else if (i === 1) sar = Math.min(sar, bars.high[0]);
          if (h > sar) {
            st.trend = 1;
            st.sar = Math.min(st.ep, l);
            st.ep = h;
            st.af = start;
            return st.sar;
          }
          st.sar = sar;
          if (l < st.ep) {
            st.ep = l;
            st.af = Math.min(st.af + inc, max);
          }
        }
        return st.sar;
      }
    },
    // TradingView built-in formula (public source): bands ratchet while the
    // trend holds; trend flips when close crosses the opposite previous band.
    "ta.supertrend": {
      argc: 0,
      init: () => ({ atr: newAvg(), up: [], dn: [], trend: 1 }),
      step(rt, s, a) {
        const factor = +a[0] || 3, atrLen = intArg(a[1]) || 10;
        const bars = rt.bars, i = rt.i;
        const atr = rmaCalc(s.st.atr, trOf(rt, true), atrLen);
        const src = (bars.high[i] + bars.low[i]) / 2;
        if (Number.isNaN(atr)) {
          s.st.up.push(NaN);
          s.st.dn.push(NaN);
          return [NaN, s.st.trend];
        }
        const up = src - factor * atr, dn = src + factor * atr;
        const n = s.st.up.length + 1;
        const upPrev = n >= 2 ? s.st.up[n - 2] : NaN;
        const dnPrev = n >= 2 ? s.st.dn[n - 2] : NaN;
        const up1 = Number.isNaN(upPrev) ? up : upPrev;
        const dn1 = Number.isNaN(dnPrev) ? dn : dnPrev;
        const prevClose = i >= 1 ? bars.close[i - 1] : NaN;
        const upNew = !Number.isNaN(prevClose) && prevClose > up1 ? Math.max(up, up1) : up;
        const dnNew = !Number.isNaN(prevClose) && prevClose < dn1 ? Math.min(dn, dn1) : dn;
        let trend = s.st.trend;
        if (trend === -1 && bars.close[i] > dn1) trend = 1;
        else if (trend === 1 && bars.close[i] < up1) trend = -1;
        s.st.trend = trend;
        s.st.up.push(upNew);
        s.st.dn.push(dnNew);
        return [trend === 1 ? upNew : dnNew, trend];
      }
    },
    // Wilder DMI: DI+/DI- smoothed with RMA; ADX = RMA of DX.
    "ta.dmi": {
      argc: 2,
      init: () => ({ tr: newAvg(), pdm: newAvg(), ndm: newAvg(), adx: newAvg() }),
      step(rt, s, a) {
        const diLen = intArg(a[0]), adxLen = intArg(a[1]);
        if (!(diLen >= 1 && adxLen >= 1)) return [NaN, NaN, NaN];
        const bars = rt.bars, i = rt.i;
        let tr, pdm, ndm;
        if (i === 0) {
          tr = bars.high[0] - bars.low[0];
          pdm = 0;
          ndm = 0;
        } else {
          const th = bars.high[i] - bars.high[i - 1];
          const tl = bars.low[i - 1] - bars.low[i];
          pdm = th > tl && th > 0 ? th : 0;
          ndm = tl > th && tl > 0 ? tl : 0;
          tr = trOf(rt, true);
        }
        const trS = rmaCalc(s.st.tr, tr, diLen);
        const pS = rmaCalc(s.st.pdm, pdm, diLen);
        const nS = rmaCalc(s.st.ndm, ndm, diLen);
        if (Number.isNaN(trS) || Number.isNaN(pS) || Number.isNaN(nS) || trS === 0) return [NaN, NaN, NaN];
        const dip = 100 * pS / trS, dim = 100 * nS / trS;
        const sum = dip + dim;
        const dx = sum === 0 ? 0 : 100 * Math.abs(dip - dim) / sum;
        const adx = rmaCalc(s.st.adx, dx, adxLen);
        return [dip, dim, adx];
      }
    },
    "ta.crossover": crossImpl(true),
    "ta.crossunder": crossImpl(false),
    "ta.cross": {
      argc: 2,
      step(rt, s, a) {
        s.buf(0).push(a[0]);
        s.buf(1).push(a[1]);
        const n = s.buf(0).n;
        if (n < 2) return false;
        return crossUp(s.buf(0), s.buf(1)) || crossDown(s.buf(0), s.buf(1));
      }
    },
    "ta.change": {
      // length is optional (defaults 1) — the 1-arg form is the common one (R2)
      argc: 1,
      step(rt, s, a) {
        const len = a.length > 1 && a[1] !== void 0 ? intArg(a[1]) : 1;
        if (!(len >= 1)) return NaN;
        s.buf(0).push(a[0]);
        const n = s.buf(0).n;
        const prev = s.buf(0).get(n - 1 - len);
        return Number.isNaN(a[0]) || Number.isNaN(prev) ? NaN : a[0] - prev;
      }
    },
    "ta.mom": {
      argc: 1,
      step(rt, s, a) {
        return TA_IMPLS["ta.change"].step(rt, s, a);
      }
    },
    "ta.roc": {
      argc: 2,
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        s.buf(0).push(a[0]);
        const n = s.buf(0).n;
        const prev = s.buf(0).get(n - 1 - len);
        if (Number.isNaN(a[0]) || Number.isNaN(prev) || prev === 0) return NaN;
        return 100 * (a[0] - prev) / prev;
      }
    },
    "ta.highest": extremeImpl(true, false),
    "ta.lowest": extremeImpl(false, false),
    "ta.highestbars": extremeImpl(true, true),
    "ta.lowestbars": extremeImpl(false, true),
    "ta.range": {
      argc: 2,
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        s.buf(0).push(a[0]);
        const hi = extremeOf(s.buf(0), len, true);
        const lo = extremeOf(s.buf(0), len, false);
        return Number.isNaN(hi) || Number.isNaN(lo) ? NaN : hi - lo;
      }
    },
    "ta.median": {
      argc: 2,
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 2)) return NaN;
        s.buf(0).push(a[0]);
        const b = s.buf(0);
        if (b.n < len) return NaN;
        const w = [];
        for (let j = 0; j < len; j++) {
          const v = b.get(b.n - 1 - j);
          if (Number.isNaN(v)) return NaN;
          w.push(v);
        }
        w.sort((x, y) => x - y);
        return len % 2 ? w[(len - 1) / 2] : (w[len / 2 - 1] + w[len / 2]) / 2;
      }
    },
    "ta.barssince": {
      argc: 1,
      init: () => ({ last: -1 }),
      step(rt, s, a) {
        if (rt.truthy(a[0])) {
          s.st.last = rt.i;
          return 0;
        }
        return s.st.last < 0 ? NaN : rt.i - s.st.last;
      }
    },
    "ta.valuewhen": {
      argc: 2,
      init: () => ({ count: 0 }),
      step(rt, s, a) {
        const occ = a.length > 2 && a[2] !== void 0 ? intArg(a[2]) : 0;
        if (rt.truthy(a[0])) {
          s.buf(0).push(a[1]);
          s.st.count++;
        }
        if (occ < 0) return NaN;
        const idx = s.st.count - 1 - occ;
        return idx >= 0 && idx < s.buf(0).n ? s.buf(0).get(idx) : NaN;
      }
    },
    "ta.cum": {
      argc: 1,
      init: () => ({ total: 0 }),
      step(rt, s, a) {
        if (typeof a[0] === "number" && !Number.isNaN(a[0])) s.st.total += a[0];
        return s.st.total;
      }
    },
    "ta.vwap": {
      argc: 1,
      init: () => ({ pv: 0, vol: 0 }),
      step(rt, s, a) {
        const vol = rt.bars.volume[rt.i];
        if (typeof a[0] === "number" && !Number.isNaN(a[0]) && !Number.isNaN(vol)) {
          s.st.pv += a[0] * vol;
          s.st.vol += vol;
        }
        return s.st.vol > 0 ? s.st.pv / s.st.vol : NaN;
      }
    },
    "ta.rising": risingFallingImpl(true),
    "ta.falling": risingFallingImpl(false),
    "ta.pivothigh": pivotImpl(true),
    "ta.pivotlow": pivotImpl(false),
    "ta.percentrank": {
      argc: 2,
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        s.buf(0).push(a[0]);
        const b = s.buf(0);
        if (b.n <= len || Number.isNaN(a[0])) return NaN;
        let cnt = 0;
        for (let j = 1; j <= len; j++) {
          const v = b.get(b.n - 1 - j);
          if (Number.isNaN(v)) return NaN;
          if (v <= a[0]) cnt++;
        }
        return 100 * cnt / len;
      }
    },
    "ta.fixnan": {
      argc: 1,
      init: () => ({ has: false, last: NaN }),
      step(rt, s, a) {
        if (typeof a[0] === "number" && !Number.isNaN(a[0])) {
          s.st.has = true;
          s.st.last = a[0];
          return a[0];
        }
        return s.st.has ? s.st.last : NaN;
      }
    },
    // ---- D2.2 additions ----
    // Bollinger Bands: [middle, upper, lower] = sma ± mult * stdev (population)
    "ta.bb": {
      argc: 2,
      init: () => ({ m2: 0, mean: 0, nan: 0, n: 0 }),
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return [NaN, NaN, NaN];
        const mult = a.length > 2 && a[2] !== void 0 ? +a[2] : 2;
        const w = winPushAt(s, 0, a[0], len);
        welford(s, a[0], len);
        const mid = w.value(len);
        const dev = welfordValue(s, len);
        if (Number.isNaN(mid) || Number.isNaN(dev)) return [NaN, NaN, NaN];
        return [mid, mid + mult * dev, mid - mult * dev];
      }
    },
    "ta.bbw": {
      argc: 2,
      init: () => ({ m2: 0, mean: 0, nan: 0, n: 0 }),
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        const mult = a.length > 2 && a[2] !== void 0 ? +a[2] : 2;
        const w = winPushAt(s, 0, a[0], len);
        welford(s, a[0], len);
        const mid = w.value(len);
        const dev = welfordValue(s, len);
        if (Number.isNaN(mid) || Number.isNaN(dev) || mid === 0) return NaN;
        return 2 * mult * dev / mid;
      }
    },
    // Keltner Channels (TradingView built-in structure):
    // [basis, upper, lower] = ema(hlc3) ± mult * ema(tr)
    "ta.kc": {
      argc: 1,
      init: () => ({ basis: newAvg(), range: newAvg() }),
      step(rt, s, a) {
        const len = intArg(a[0]);
        if (!(len >= 1)) return [NaN, NaN, NaN];
        const mult = a.length > 1 && a[1] !== void 0 ? +a[1] : 2;
        const b = rt.bars, i = rt.i;
        const hlc3 = (b.high[i] + b.low[i] + b.close[i]) / 3;
        const basis = emaCalc(s.st.basis, hlc3, len);
        const range = emaCalc(s.st.range, trOf(rt, true), len);
        if (Number.isNaN(basis) || Number.isNaN(range)) return [NaN, NaN, NaN];
        return [basis, basis + mult * range, basis - mult * range];
      }
    },
    "ta.kcw": {
      argc: 1,
      init: () => ({ basis: newAvg(), range: newAvg() }),
      step(rt, s, a) {
        const len = intArg(a[0]);
        if (!(len >= 1)) return NaN;
        const mult = a.length > 1 && a[1] !== void 0 ? +a[1] : 2;
        const b = rt.bars, i = rt.i;
        const hlc3 = (b.high[i] + b.low[i] + b.close[i]) / 3;
        const basis = emaCalc(s.st.basis, hlc3, len);
        const range = emaCalc(s.st.range, trOf(rt, true), len);
        if (Number.isNaN(basis) || Number.isNaN(range) || basis === 0) return NaN;
        return 2 * mult * range / basis;
      }
    },
    // Donchian Channels: [upper, lower, middle] over high/low windows
    "ta.dc": {
      argc: 1,
      step(rt, s, a) {
        const len = intArg(a[0]);
        if (!(len >= 1)) return [NaN, NaN, NaN];
        const b = rt.bars, i = rt.i;
        s.buf(0).push(b.high[i]);
        s.buf(1).push(b.low[i]);
        const up = extremeOf(s.buf(0), len, true);
        const lo = extremeOf(s.buf(1), len, false);
        if (Number.isNaN(up) || Number.isNaN(lo)) return [NaN, NaN, NaN];
        return [up, lo, (up + lo) / 2];
      }
    },
    // On-Balance Volume: cumulative signed volume
    "ta.obv": {
      argc: 1,
      init: () => ({ total: 0, prevClose: NaN }),
      step(rt, s, a) {
        const b = rt.bars, i = rt.i;
        const vol = Number.isNaN(b.volume[i]) ? 0 : b.volume[i];
        if (i === 0 || Number.isNaN(s.st.prevClose)) {
          s.st.total += 0;
        } else if (b.close[i] > s.st.prevClose) s.st.total += vol;
        else if (b.close[i] < s.st.prevClose) s.st.total -= vol;
        s.st.prevClose = b.close[i];
        return s.st.total;
      }
    },
    // Price Volume Trend: cumulative (close/close[1] - 1) * volume
    "ta.pvt": {
      argc: 1,
      init: () => ({ total: 0, prevClose: NaN }),
      step(rt, s, a) {
        const b = rt.bars, i = rt.i;
        const vol = Number.isNaN(b.volume[i]) ? 0 : b.volume[i];
        if (i > 0 && !Number.isNaN(s.st.prevClose) && s.st.prevClose !== 0) {
          s.st.total += (b.close[i] - s.st.prevClose) / s.st.prevClose * vol;
        }
        s.st.prevClose = b.close[i];
        return s.st.total;
      }
    },
    // Williams %R: -100 * (hh - close) / (hh - ll)
    "ta.wpr": {
      argc: 1,
      step(rt, s, a) {
        const len = intArg(a[0]);
        if (!(len >= 1)) return NaN;
        const b = rt.bars, i = rt.i;
        s.buf(0).push(b.high[i]);
        s.buf(1).push(b.low[i]);
        const hh = extremeOf(s.buf(0), len, true);
        const ll = extremeOf(s.buf(1), len, false);
        if (Number.isNaN(hh) || Number.isNaN(ll) || hh === ll) return NaN;
        return -100 * (hh - b.close[i]) / (hh - ll);
      }
    },
    // Awesome Oscillator: sma(hl2, fast) - sma(hl2, slow)
    "ta.ao": {
      argc: 0,
      step(rt, s, a) {
        const fast = a.length > 0 && a[0] !== void 0 ? intArg(a[0]) : 5;
        const slow = a.length > 1 && a[1] !== void 0 ? intArg(a[1]) : 34;
        if (!(fast >= 1 && slow >= 1)) return NaN;
        const b = rt.bars, i = rt.i;
        const hl2 = (b.high[i] + b.low[i]) / 2;
        s.buf(0).push(hl2);
        const wf = winStep(s, 0, 1, void 0, fast);
        const ws = winStep(s, 0, 2, void 0, slow);
        const f = wf.value(fast), sl = ws.value(slow);
        return Number.isNaN(f) || Number.isNaN(sl) ? NaN : f - sl;
      }
    },
    // Chande Momentum Oscillator: 100 * (upSum - downSum) / (upSum + downSum)
    "ta.cmo": {
      argc: 1,
      init: () => ({ prev: NaN }),
      step(rt, s, a) {
        const len = intArg(a[0]);
        if (!(len >= 1)) return NaN;
        const c = rt.bars.close[rt.i];
        let up = NaN, dn = NaN;
        if (!Number.isNaN(s.st.prev)) {
          const ch = c - s.st.prev;
          up = Math.max(ch, 0);
          dn = Math.max(-ch, 0);
        }
        s.st.prev = c;
        const wu = winStep(s, 0, 1, Number.isNaN(up) ? 0 : up, len);
        const wd = winStep(s, 1, 2, Number.isNaN(dn) ? 0 : dn, len);
        if (wu.buf.n < len) return NaN;
        const u = wu.sum, d = wd.sum;
        return u + d === 0 ? 0 : 100 * (u - d) / (u + d);
      }
    },
    // True Strength Index. Pine's signature is ta.tsi(source, shortlen, longlen)
    // and the formula smooths with the LONG EMA first, then the short one:
    //   100 * ema(ema(mom, long), short) / ema(ema(|mom|, long), short)
    // The engine's older positional form ta.tsi(long, short) — no source — keeps
    // its short-then-long nesting so existing scripts and tests are unchanged.
    "ta.tsi": {
      argc: 0,
      init: () => ({ prev: NaN, m1: newAvg(), m2: newAvg(), a1: newAvg(), a2: newAvg() }),
      step(rt, s, a) {
        const pine = a.length >= 3;
        const src = pine ? a[0] : rt.bars.close[rt.i];
        const short = pine ? intArg(a[1]) : a.length >= 2 ? intArg(a[1]) : 13;
        const long = pine ? intArg(a[2]) : a.length >= 1 ? intArg(a[0]) : 25;
        if (!(long >= 1 && short >= 1)) return NaN;
        let mom = NaN;
        if (!Number.isNaN(s.st.prev) && !Number.isNaN(src)) mom = src - s.st.prev;
        s.st.prev = src;
        const mAbs = Number.isNaN(mom) ? NaN : Math.abs(mom);
        let n, d;
        if (pine) {
          const e1 = emaCalc(s.st.m1, mom, long);
          const e2 = emaCalc(s.st.a1, mAbs, long);
          n = emaCalc(s.st.m2, e1, short);
          d = emaCalc(s.st.a2, e2, short);
        } else {
          const e1 = emaCalc(s.st.m1, mom, short);
          const e2 = emaCalc(s.st.a1, mAbs, short);
          n = emaCalc(s.st.m2, e1, long);
          d = emaCalc(s.st.a2, e2, long);
        }
        return Number.isNaN(n) || Number.isNaN(d) || d === 0 ? NaN : 100 * n / d;
      }
    },
    // Ultimate Oscillator: 100 * (4*avg7 + 2*avg14 + avg28) / 7 over buy-pressure
    "ta.uo": {
      argc: 0,
      step(rt, s, a) {
        const l1 = a.length > 0 && a[0] !== void 0 ? intArg(a[0]) : 7;
        const l2 = a.length > 1 && a[1] !== void 0 ? intArg(a[1]) : 14;
        const l3 = a.length > 2 && a[2] !== void 0 ? intArg(a[2]) : 28;
        if (!(l1 >= 1 && l2 >= 1 && l3 >= 1)) return NaN;
        const b = rt.bars, i = rt.i;
        const pc = i > 0 ? b.close[i - 1] : b.close[i];
        const bp = b.close[i] - Math.min(b.low[i], pc);
        const tr = Math.max(b.high[i] - b.low[i], Math.abs(b.high[i] - pc), Math.abs(b.low[i] - pc));
        s.buf(0).push(bp);
        s.buf(1).push(tr);
        const w1 = winStep(s, 0, 1, void 0, l1);
        const w2 = winStep(s, 0, 2, void 0, l2);
        const w3 = winStep(s, 0, 3, void 0, l3);
        const t1 = winStep(s, 1, 4, void 0, l1);
        const t2 = winStep(s, 1, 5, void 0, l2);
        const t3 = winStep(s, 1, 6, void 0, l3);
        if (t3.buf.n < l3) return NaN;
        const d1 = t1.sum, d2 = t2.sum, d3 = t3.sum;
        if (d1 === 0 || d2 === 0 || d3 === 0) return 50;
        return 100 * (4 * (w1.sum / d1) + 2 * (w2.sum / d2) + w3.sum / d3) / 7;
      }
    },
    // Center of Gravity: -sum(src * (i+1)) / sum(src), i counted oldest→newest
    "ta.cog": {
      argc: 2,
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        s.buf(0).push(a[0]);
        const b = s.buf(0);
        if (b.n < len) return NaN;
        let num4 = 0, den = 0;
        for (let j = 0; j < len; j++) {
          const v = b.get(b.n - len + j);
          if (Number.isNaN(v)) return NaN;
          num4 += v * (j + 1);
          den += v;
        }
        return den === 0 ? NaN : -num4 / den;
      }
    },
    // Most frequent value in the window (exact counting; TV bins values —
    // a documented deviation, deterministic here)
    "ta.mode": {
      argc: 2,
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 2)) return NaN;
        s.buf(0).push(a[0]);
        const b = s.buf(0);
        if (b.n < len) return NaN;
        const w = [];
        for (let j = 0; j < len; j++) {
          const v = b.get(b.n - 1 - j);
          if (Number.isNaN(v)) return NaN;
          w.push(v);
        }
        w.sort((x, y) => x - y);
        let best = NaN, bestCount = 0, cur = w[0], curCount = 0;
        for (const v of w) {
          if (v === cur) curCount++;
          else {
            cur = v;
            curCount = 1;
          }
          if (curCount > bestCount) {
            bestCount = curCount;
            best = cur;
          }
        }
        return best;
      }
    },
    "ta.percentile_linear_interpolation": {
      argc: 3,
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        const pct = +a[2];
        if (!(pct >= 0 && pct <= 100)) return NaN;
        s.buf(0).push(a[0]);
        const b = s.buf(0);
        if (b.n < len) return NaN;
        const w = [];
        for (let j = 0; j < len; j++) {
          const v = b.get(b.n - 1 - j);
          if (Number.isNaN(v)) return NaN;
          w.push(v);
        }
        w.sort((x, y) => x - y);
        const rank = pct / 100 * (len - 1);
        const lo = Math.floor(rank), hi = Math.ceil(rank);
        return w[lo] + (w[hi] - w[lo]) * (rank - lo);
      }
    },
    "ta.percentile_nearest_rank": {
      argc: 3,
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        const pct = +a[2];
        if (!(pct >= 0 && pct <= 100)) return NaN;
        s.buf(0).push(a[0]);
        const b = s.buf(0);
        if (b.n < len) return NaN;
        const w = [];
        for (let j = 0; j < len; j++) {
          const v = b.get(b.n - 1 - j);
          if (Number.isNaN(v)) return NaN;
          w.push(v);
        }
        w.sort((x, y) => x - y);
        const idx = Math.min(len - 1, Math.max(0, Math.ceil(pct / 100 * len) - 1));
        return w[idx];
      }
    },
    "ta.min": extremeImpl(false, false),
    "ta.max": extremeImpl(true, false),
    "ta.sum": {
      argc: 2,
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        const w = winPushAt(s, 0, a[0], len);
        return w.nan > 0 || w.buf.n < len ? NaN : w.sum;
      }
    },
    // Aroon: [up, down] = 100 * (len - barsSinceExtreme) / len
    "ta.aroon": {
      argc: 1,
      step(rt, s, a) {
        const len = intArg(a[0]);
        if (!(len >= 1)) return [NaN, NaN];
        const b = rt.bars, i = rt.i;
        s.buf(0).push(b.high[i]);
        s.buf(1).push(b.low[i]);
        const up = aroonOf(s.buf(0), len, true);
        const dn = aroonOf(s.buf(1), len, false);
        return [up, dn];
      }
    },
    // Pivot point levels from the PREVIOUS anchor period's H/L/C:
    // [pp, r1, s1, r2, s2, r3, s3]. Anchor: "D"/"W"/"M" (UTC buckets).
    "ta.pivot_point_levels": {
      argc: 0,
      init: () => ({ bucket: null, h: NaN, l: NaN, c: NaN, pH: NaN, pL: NaN, pC: NaN, prev: null }),
      step(rt, s, a) {
        const type = a.length > 0 && a[0] !== void 0 ? String(a[0]) : "traditional";
        let anchor = a.length > 1 && a[1] !== void 0 ? a[1] : "D";
        const developing = a.length > 2 && (a[2] === true || a[2] === "true");
        if (typeof anchor === "boolean" || anchor === "true" || anchor === "false") {
          anchor = rt.config.resolution;
        }
        const b = rt.bars, i = rt.i;
        const bucket = anchorBucket(anchor, b.time[i]);
        if (s.st.bucket === null) {
          s.st.bucket = bucket;
          s.st.h = b.high[i];
          s.st.l = b.low[i];
          s.st.c = b.close[i];
          return [NaN, NaN, NaN, NaN, NaN, NaN, NaN];
        }
        if (bucket !== s.st.bucket) {
          s.st.pH = s.st.h;
          s.st.pL = s.st.l;
          s.st.pC = s.st.c;
          s.st.bucket = bucket;
          s.st.h = b.high[i];
          s.st.l = b.low[i];
          s.st.c = b.close[i];
        } else {
          s.st.h = Math.max(s.st.h, b.high[i]);
          s.st.l = Math.min(s.st.l, b.low[i]);
          s.st.c = b.close[i];
        }
        const useDev = developing && !Number.isNaN(s.st.h);
        if (!useDev && (Number.isNaN(s.st.pH) || Number.isNaN(s.st.pL) || Number.isNaN(s.st.pC))) {
          return [NaN, NaN, NaN, NaN, NaN, NaN, NaN];
        }
        const h = useDev ? s.st.h : s.st.pH, l = useDev ? s.st.l : s.st.pL, c = useDev ? s.st.c : s.st.pC;
        if (type === "fibonacci") {
          const pp2 = (h + l + c) / 3;
          return [pp2, pp2 + 0.382 * (h - l), pp2 - 0.382 * (h - l), pp2 + 0.618 * (h - l), pp2 - 0.618 * (h - l), pp2 + (h - l), pp2 - (h - l)];
        }
        if (type === "camarilla") {
          const r = h - l;
          return [(h + l + c) / 3, c + r * 1.1 / 12, c - r * 1.1 / 12, c + r * 1.1 / 6, c - r * 1.1 / 6, c + r * 1.1 / 4, c - r * 1.1 / 4];
        }
        if (type === "woodie") {
          const pp2 = (h + l + 2 * c) / 4;
          return [pp2, 2 * pp2 - l, 2 * pp2 - h, pp2 + (h - l), pp2 - (h - l), h + 2 * (pp2 - l), l - 2 * (h - pp2)];
        }
        if (type === "demark") {
          const x = c > (h + l) / 2 ? h + 2 * l + 2 * c : c < (h + l) / 2 ? 2 * h + l + 2 * c : 2 * h + 2 * l + c;
          const pp2 = x / 4;
          return [pp2, x / 2 - l, x / 2 - h, h, l, NaN, NaN];
        }
        const pp = (h + l + c) / 3;
        return [pp, 2 * pp - l, 2 * pp - h, pp + (h - l), pp - (h - l), h + 2 * (pp - l), l - 2 * (h - pp)];
      }
    },
    // ---- R7: ta.rci — Rank Correlation Index ----
    // TradingView's definition (support/solutions/43000765570): rank prices in
    // the window ascending (lowest = 0, ties get the average of their ordered
    // positions), take the Pearson correlation of price ranks vs bar index,
    // multiply by 100. Strictly rising window -> +100, strictly falling -> -100.
    // All-equal prices make the rank variance zero: the coefficient is
    // undefined and the function returns na.
    "ta.rci": {
      argc: 2,
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 2)) return NaN;
        s.buf(0).push(a[0]);
        const b = s.buf(0);
        const n = b.n;
        if (n < len) return NaN;
        const w = new Array(len);
        for (let j = 0; j < len; j++) {
          const v = b.get(n - len + j);
          if (Number.isNaN(v)) return NaN;
          w[j] = v;
        }
        const idx = w.map((_, k) => k).sort((p, q) => w[p] - w[q]);
        const rank = new Array(len);
        for (let i = 0; i < len; ) {
          let j = i;
          while (j + 1 < len && w[idx[j + 1]] === w[idx[i]]) j++;
          const avg = (i + j) / 2;
          for (let k = i; k <= j; k++) rank[idx[k]] = avg;
          i = j + 1;
        }
        let sx = 0, sxx = 0, sxy = 0;
        for (let k = 0; k < len; k++) {
          sx += rank[k];
          sxx += rank[k] * rank[k];
          sxy += rank[k] * k;
        }
        const sy = len * (len - 1) / 2;
        const syy = len * (len - 1) * (2 * len - 1) / 6;
        const d = len * sxx - sx * sx;
        const e = len * syy - sy * sy;
        if (d <= 0 || e <= 0) return NaN;
        return 100 * (len * sxy - sx * sy) / Math.sqrt(d * e);
      }
    }
  };
  function stdevImpl(wantVariance) {
    return {
      argc: 2,
      init: () => ({ mean: 0, m2: 0, nan: 0, n: 0 }),
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        const biasedArg = a.length > 2 && a[2] !== void 0 ? a[2] !== false : true;
        const v = a[0];
        const b = s.buf(0);
        b.push(v);
        if (Number.isNaN(v)) s.st.nan++;
        else {
          s.st.n++;
          const d = v - s.st.mean;
          s.st.mean += d / s.st.n;
          s.st.m2 += d * (v - s.st.mean);
        }
        if (b.n > len) {
          const w = b.get(b.n - len - 1);
          if (Number.isNaN(w)) s.st.nan--;
          else {
            const d = w - s.st.mean;
            s.st.n--;
            s.st.mean -= d / (s.st.n || 1);
            s.st.m2 -= d * (w - s.st.mean);
          }
        }
        if (s.st.nan > 0 || b.n < len) return NaN;
        const denom = biasedArg ? len : len - 1;
        if (denom < 1) return NaN;
        const variance = s.st.m2 / denom;
        if (variance < 0) return NaN;
        return wantVariance ? variance : Math.sqrt(variance);
      }
    };
  }
  function crossImpl(isUp) {
    return {
      argc: 2,
      step(rt, s, a) {
        s.buf(0).push(a[0]);
        s.buf(1).push(a[1]);
        return isUp ? crossUp(s.buf(0), s.buf(1)) : crossDown(s.buf(0), s.buf(1));
      }
    };
  }
  function crossUp(ba, bb) {
    const n = ba.n;
    if (n < 2) return false;
    const a0 = ba.get(n - 1), a1 = ba.get(n - 2), b0 = bb.get(n - 1), b1 = bb.get(n - 2);
    if (Number.isNaN(a0) || Number.isNaN(b0) || Number.isNaN(a1) || Number.isNaN(b1)) return false;
    return a0 > b0 && a1 <= b1;
  }
  function crossDown(ba, bb) {
    const n = ba.n;
    if (n < 2) return false;
    const a0 = ba.get(n - 1), a1 = ba.get(n - 2), b0 = bb.get(n - 1), b1 = bb.get(n - 2);
    if (Number.isNaN(a0) || Number.isNaN(b0) || Number.isNaN(a1) || Number.isNaN(b1)) return false;
    return a0 < b0 && a1 >= b1;
  }
  function extremeImpl(wantMax, wantOffset) {
    return {
      argc: 1,
      step(rt, s, a) {
        const v = a[1] !== void 0 ? a[0] : wantMax ? rt.bars.high[rt.i] : rt.bars.low[rt.i];
        const len = a[1] !== void 0 ? intArg(a[1]) : intArg(a[0]);
        if (!(len >= 1)) return NaN;
        s.buf(0).push(v);
        const b = s.buf(0);
        if (b.n < len) return NaN;
        let best = NaN, bestJ = 0, seen = false;
        for (let j = 0; j < len; j++) {
          const w = b.get(b.n - 1 - j);
          if (Number.isNaN(w)) return NaN;
          if (!seen || (wantMax ? w > best : w < best)) {
            best = w;
            bestJ = j;
            seen = true;
          }
        }
        return wantOffset ? bestJ === 0 ? 0 : -bestJ : best;
      }
    };
  }
  function risingFallingImpl(rising) {
    return {
      argc: 2,
      step(rt, s, a) {
        const len = intArg(a[1]);
        if (!(len >= 1)) return NaN;
        s.buf(0).push(a[0]);
        const b = s.buf(0);
        if (b.n < len + 1) return false;
        for (let j = 0; j < len; j++) {
          const v = b.get(b.n - 1 - j), p = b.get(b.n - 2 - j);
          if (Number.isNaN(v) || Number.isNaN(p)) return false;
          if (rising ? v <= p : v >= p) return false;
        }
        return true;
      }
    };
  }
  function pivotImpl(isHigh) {
    return {
      // 3-arg form: (source, leftbars, rightbars). 2-arg form (R3):
      // (leftbars, rightbars) with the source defaulting to high for
      // pivothigh / low for pivotlow, like TradingView's overload.
      argc: 2,
      step(rt, s, a) {
        let src, left, right;
        if (a.length >= 3 && a[2] !== void 0) {
          src = a[0];
          left = intArg(a[1]);
          right = intArg(a[2]);
        } else {
          src = isHigh ? rt.bars.high[rt.i] : rt.bars.low[rt.i];
          left = intArg(a[0]);
          right = intArg(a[1]);
        }
        if (!(left >= 1 && right >= 1)) return NaN;
        s.buf(0).push(src);
        const b = s.buf(0);
        const n = b.n;
        if (n < left + right + 1) return NaN;
        const cand = b.get(n - 1 - right);
        if (Number.isNaN(cand)) return NaN;
        for (let j = 0; j < left + right + 1; j++) {
          if (j === right) continue;
          const v = b.get(n - 1 - j);
          if (Number.isNaN(v)) return NaN;
          if (isHigh ? v >= cand : v <= cand) return NaN;
        }
        return cand;
      }
    };
  }
  function volOf(b, i) {
    return Number.isNaN(b.volume[i]) ? 0 : b.volume[i];
  }
  function prevCloseStep(st, b, i) {
    const pc = st.prevClose;
    st.prevClose = b.close[i];
    return pc;
  }
  function indexStep(scaleWhen) {
    return {
      argc: 0,
      init: () => ({ v: 1, prevClose: NaN, prevVol: NaN }),
      step(rt, s) {
        const b = rt.bars, i = rt.i, st = s.st;
        const pc = prevCloseStep(st, b, i);
        const pv = st.prevVol;
        st.prevVol = b.volume[i];
        if (i > 0 && !Number.isNaN(pv) && !Number.isNaN(pc) && pc !== 0 && scaleWhen(b.volume[i], pv)) {
          st.v *= 1 + (b.close[i] - pc) / pc;
        }
        return st.v;
      }
    };
  }
  var VAR_STYLE_IMPLS = {
    // Accumulation/Distribution Line: sum of CLV * volume
    "ta.accdist": {
      argc: 0,
      init: () => ({ total: 0 }),
      step(rt, s) {
        const b = rt.bars, i = rt.i;
        const h = b.high[i], l = b.low[i], c = b.close[i];
        if (!Number.isNaN(h) && !Number.isNaN(l) && h !== l) {
          s.st.total += (c - l - (h - c)) / (h - l) * volOf(b, i);
        }
        return s.st.total;
      }
    },
    "ta.nvi": indexStep((v, pv) => v < pv),
    "ta.pvi": indexStep((v, pv) => v > pv),
    // Williams Accumulation/Distribution: sum of true-range-anchored moves
    "ta.wad": {
      argc: 0,
      init: () => ({ total: 0, prevClose: NaN }),
      step(rt, s) {
        const b = rt.bars, i = rt.i, st = s.st;
        const pc = prevCloseStep(st, b, i);
        const c = b.close[i];
        if (i > 0 && !Number.isNaN(pc)) {
          if (c > pc) st.total += c - Math.min(b.low[i], pc);
          else if (c < pc) st.total += c - Math.max(b.high[i], pc);
        }
        return st.total;
      }
    },
    // Price Volume: volume * (close - close[1]) / close[1]; na on bar 0
    "ta.pvol": {
      argc: 0,
      init: () => ({ prevClose: NaN }),
      step(rt, s) {
        const b = rt.bars, i = rt.i, st = s.st;
        const pc = prevCloseStep(st, b, i);
        if (i === 0 || Number.isNaN(pc) || pc === 0) return NaN;
        return (b.close[i] - pc) / pc * volOf(b, i);
      }
    }
  };
  Object.assign(TA_IMPLS, VAR_STYLE_IMPLS);

  // pine-engine/src/colors.js
  function packColor(r, g, b, a = 255) {
    return (a & 255) * 16777216 + (r & 255) * 65536 + (g & 255) * 256 + (b & 255) >>> 0;
  }
  function unpackColor(c) {
    return { a: c >>> 24 & 255, r: c >>> 16 & 255, g: c >>> 8 & 255, b: c & 255 };
  }
  function parseHex(s) {
    const m = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(String(s).trim());
    if (!m) throw new Error("Invalid color literal: " + s);
    const h = m[1];
    if (h.length === 6) return 4278190080 + parseInt(h.slice(0, 2), 16) * 65536 + parseInt(h.slice(2, 4), 16) * 256 + parseInt(h.slice(4, 6), 16) >>> 0;
    const a = parseInt(h.slice(6, 8), 16);
    return a * 16777216 + parseInt(h.slice(0, 2), 16) * 65536 + parseInt(h.slice(2, 4), 16) * 256 + parseInt(h.slice(4, 6), 16);
  }
  function toCss(c) {
    if (typeof c !== "number" || Number.isNaN(c)) return null;
    const u = unpackColor(c);
    return u.a >= 255 ? `rgb(${u.r}, ${u.g}, ${u.b})` : `rgba(${u.r}, ${u.g}, ${u.b}, ${(u.a / 255).toFixed(3)})`;
  }
  function colorNew(c, transp) {
    const t = Math.max(0, Math.min(100, transp | 0));
    const a = Math.round(255 * (100 - t) / 100);
    return a * 16777216 + (c & 16777215) >>> 0;
  }
  function colorRgb(r, g, b, transp = 0) {
    const a = 255 - Math.round(255 * Math.max(0, Math.min(100, transp | 0)) / 100);
    return packColor(r, g, b, a);
  }
  function lerp(a, b, t) {
    return a + (b - a) * t;
  }
  function colorFromGradient(value, bottomValue, bottomColor, topValue, topColor) {
    const t = (value - bottomValue) / (topValue - bottomValue);
    if (!Number.isFinite(t)) return bottomColor;
    const cl = Math.max(0, Math.min(1, t));
    const c1 = unpackColor(bottomColor), c2 = unpackColor(topColor);
    return packColor(
      Math.round(lerp(c1.r, c2.r, cl)),
      Math.round(lerp(c1.g, c2.g, cl)),
      Math.round(lerp(c1.b, c2.b, cl)),
      Math.round(lerp(c1.a, c2.a, cl))
    );
  }
  var NAMED = {
    aqua: 4278255615,
    black: 4278190080,
    blue: 4278190335,
    fuchsia: 4294902015,
    gray: 4286611584,
    green: 4278222848,
    lime: 4278255360,
    maroon: 4286578688,
    navy: 4278190208,
    olive: 4286611456,
    orange: 4294944e3,
    purple: 4286578816,
    red: 4294901760,
    silver: 4290822336,
    teal: 4278222976,
    white: 4294967295,
    yellow: 4294967040
  };
  function namedColor(name) {
    const v = NAMED[name];
    if (v === void 0) throw new Error("Unknown color name: " + name);
    return v;
  }
  var NAMED_COLORS = NAMED;

  // pine-engine/src/stdlib.js
  var nan2 = (v) => typeof v === "number" && Number.isNaN(v);
  var num2 = (v) => typeof v === "number" && !Number.isNaN(v) ? v : NaN;
  function arg2(args, i, dflt) {
    return i < args.length && args[i] !== void 0 ? args[i] : dflt;
  }
  var IMPLS = Object.assign(/* @__PURE__ */ Object.create(null), TA_IMPLS, {
    // ---- math ----
    "math.abs": { site: false, step: (rt, a) => Math.abs(num2(a[0])) },
    "math.max": { site: false, step: (rt, a) => {
      let r = -Infinity;
      for (const v of a) {
        if (nan2(v)) return NaN;
        r = Math.max(r, v);
      }
      return r;
    } },
    "math.min": { site: false, step: (rt, a) => {
      let r = Infinity;
      for (const v of a) {
        if (nan2(v)) return NaN;
        r = Math.min(r, v);
      }
      return r;
    } },
    "math.round": {
      site: false,
      step: (rt, a) => {
        const v = num2(a[0]);
        if (nan2(v)) return NaN;
        const p = arg2(a, 1, 0);
        if (p === void 0 || p === 0) return Math.round(v);
        const m = Math.pow(10, p);
        return Math.round(v * m) / m;
      }
    },
    "math.round_to_mintick": { site: false, step: (rt, a) => {
      const v = num2(a[0]);
      const t = rt.config.mintick || 0.01;
      return nan2(v) ? NaN : Math.round(v / t) * t;
    } },
    "math.floor": { site: false, step: (rt, a) => nan2(a[0]) ? NaN : Math.floor(a[0]) },
    "math.ceil": { site: false, step: (rt, a) => nan2(a[0]) ? NaN : Math.ceil(a[0]) },
    "math.sqrt": { site: false, step: (rt, a) => num2(a[0]) < 0 ? NaN : Math.sqrt(num2(a[0])) },
    "math.pow": { site: false, step: (rt, a) => Math.pow(num2(a[0]), num2(a[1])) },
    "math.exp": { site: false, step: (rt, a) => Math.exp(num2(a[0])) },
    "math.log": { site: false, step: (rt, a) => num2(a[0]) <= 0 ? NaN : Math.log(num2(a[0])) },
    "math.log10": { site: false, step: (rt, a) => num2(a[0]) <= 0 ? NaN : Math.log10(num2(a[0])) },
    "math.sign": { site: false, step: (rt, a) => {
      const v = num2(a[0]);
      return v === 0 || nan2(v) ? v : v < 0 ? -1 : 1;
    } },
    "math.avg": { site: false, step: (rt, a) => {
      let s = 0, n = 0;
      for (const v of a) {
        if (nan2(v)) return NaN;
        s += v;
        n++;
      }
      return n ? s / n : NaN;
    } },
    "math.todegrees": { site: false, step: (rt, a) => num2(a[0]) * 180 / Math.PI },
    "math.toradians": { site: false, step: (rt, a) => num2(a[0]) * Math.PI / 180 },
    "math.sin": { site: false, step: (rt, a) => Math.sin(num2(a[0])) },
    "math.cos": { site: false, step: (rt, a) => Math.cos(num2(a[0])) },
    "math.tan": { site: false, step: (rt, a) => Math.tan(num2(a[0])) },
    "math.asin": { site: false, step: (rt, a) => Math.asin(num2(a[0])) },
    "math.acos": { site: false, step: (rt, a) => Math.acos(num2(a[0])) },
    "math.atan": { site: false, step: (rt, a) => Math.atan(num2(a[0])) },
    // math.sum(source, length) is the rolling window sum, identical to ta.sum:
    // it needs the per-site window state, so it cannot be a stateless stub.
    "math.sum": TA_IMPLS["ta.sum"],
    // ---- input.* (routed to the runtime's input machinery in call()) ----
    "input.int": { site: true, step: (rt, a, id) => rt.inputValue("input.int", id, a) },
    "input.float": { site: true, step: (rt, a, id) => rt.inputValue("input.float", id, a) },
    "input.bool": { site: true, step: (rt, a, id) => rt.inputValue("input.bool", id, a) },
    "input.string": { site: true, step: (rt, a, id) => rt.inputValue("input.string", id, a) },
    "input.color": { site: true, step: (rt, a, id) => rt.inputValue("input.color", id, a) },
    "input.source": { site: true, step: (rt, a, id) => rt.inputValue("input.source", id, a) },
    "input.timeframe": { site: true, step: (rt, a, id) => rt.inputValue("input.timeframe", id, a) },
    "input.symbol": { site: true, step: (rt, a, id) => rt.inputValue("input.string", id, a) },
    "input.session": { site: true, step: (rt, a, id) => rt.inputValue("input.string", id, a) },
    "input.price": { site: true, step: (rt, a, id) => rt.inputValue("input.float", id, a) },
    "input.time": { site: true, step: (rt, a, id) => rt.inputValue("input.int", id, a) },
    // R10: alias of input.string that records multiline: true in the spec
    "input.text_area": { site: true, step: (rt, a, id) => rt.inputValue("input.text_area", id, a) },
    // round 8 (R1): input.enum(defval, title) — a string input whose default is
    // an enum member; the host overrides it with a member's title
    "input.enum": { site: true, step: (rt, a, id) => rt.inputValue("input.enum", id, a) },
    // ---- ticker.* (R8): pure string transforms on ticker ids ----
    // TradingView's internal qualifier format is not public, so this build
    // uses a documented deterministic one: non-standard chart types carry a
    // "H_A:"/"R_A:" prefix that ticker.standard() strips. Session/adjustment
    // arguments are accepted but not encoded (no alternative-session data
    // model in this engine).
    "ticker.new": { site: false, step: (rt, a) => tickerJoin(a[0], a[1]) },
    "ticker.modify": { site: false, step: (rt, a) => tickerStandard(a[0]) },
    "ticker.standard": { site: false, step: (rt, a) => tickerStandard(a[0]) },
    "ticker.heikinashi": { site: false, step: (rt, a) => "H_A:" + tickerStandard(a[0]) },
    "ticker.renko": { site: false, step: (rt, a) => "R_A:" + tickerStandard(a[0]) },
    "ticker.inherit": { site: false, step: (rt, a) => tickerStandard(a[0]) },
    "ticker.tostring": { site: false, step: (rt, a) => tickerStandard(a[0]) },
    // ---- D3.1: drawings (data only; state in the runtime's journals) ----
    "label.new": {
      site: false,
      step: (rt, a) => rt.drawingCreate("label", {
        x: a[0],
        y: a[1],
        text: a[2] === void 0 ? "" : String(a[2]),
        xloc: a[3] !== void 0 ? a[3] : CONSTS["xloc.bar_index"],
        yloc: a[4] !== void 0 ? a[4] : CONSTS["yloc.price"],
        color: a[5] !== void 0 ? a[5] : CONSTS["color.blue"],
        style: a[6] !== void 0 ? a[6] : CONSTS["label.style_label_down"],
        textcolor: a[7] !== void 0 ? a[7] : CONSTS["color.white"],
        size: a[8] !== void 0 ? a[8] : CONSTS["label.size_normal"],
        tooltip: a[9] === void 0 ? "" : String(a[9]),
        textalign: a[10]
      })
    },
    "label.set_xy": { site: false, step: (rt, a) => {
      rt.drawingSet("label", a[0], { x: a[1], y: a[2] });
    } },
    "label.set_x": { site: false, step: (rt, a) => {
      rt.drawingSet("label", a[0], { x: a[1] });
    } },
    "label.set_y": { site: false, step: (rt, a) => {
      rt.drawingSet("label", a[0], { y: a[1] });
    } },
    "label.set_text": { site: false, step: (rt, a) => {
      rt.drawingSet("label", a[0], { text: a[1] === void 0 ? "" : String(a[1]) });
    } },
    "label.set_color": { site: false, step: (rt, a) => {
      rt.drawingSet("label", a[0], { color: a[1] });
    } },
    "label.set_textcolor": { site: false, step: (rt, a) => {
      rt.drawingSet("label", a[0], { textcolor: a[1] });
    } },
    "label.set_style": { site: false, step: (rt, a) => {
      rt.drawingSet("label", a[0], { style: a[1] });
    } },
    "label.set_size": { site: false, step: (rt, a) => {
      rt.drawingSet("label", a[0], { size: a[1] });
    } },
    "label.set_tooltip": { site: false, step: (rt, a) => {
      rt.drawingSet("label", a[0], { tooltip: a[1] === void 0 ? "" : String(a[1]) });
    } },
    "label.set_xloc": { site: false, step: (rt, a) => {
      rt.drawingSet("label", a[0], { xloc: a[1] });
    } },
    "label.set_yloc": { site: false, step: (rt, a) => {
      rt.drawingSet("label", a[0], { yloc: a[1] });
    } },
    "label.delete": { site: false, step: (rt, a) => {
      rt.drawingDelete("label", a[0]);
    } },
    "label.get_text": { site: false, step: (rt, a) => {
      const o = rt.drawingGet("label", a[0]);
      return o ? o.text : void 0;
    } },
    "label.get_x": { site: false, step: (rt, a) => {
      const o = rt.drawingGet("label", a[0]);
      return o ? o.x : void 0;
    } },
    "label.get_y": { site: false, step: (rt, a) => {
      const o = rt.drawingGet("label", a[0]);
      return o ? o.y : void 0;
    } },
    "line.new": {
      site: false,
      step: (rt, a) => rt.drawingCreate("line", {
        // chart.point arguments: (p1, p2) -> (p1.time, p1.price, p2.time, p2.price)
        x1: a[0] && a[0].__t === "chart.point" ? a[0].time : a[0],
        y1: a[0] && a[0].__t === "chart.point" ? a[0].price : a[1],
        x2: a[1] && a[1].__t === "chart.point" ? a[1].time : a[2],
        y2: a[1] && a[1].__t === "chart.point" ? a[1].price : a[3],
        xloc: a[4] !== void 0 ? a[4] : CONSTS["xloc.bar_index"],
        extend: a[5] !== void 0 ? a[5] : CONSTS["extend.none"],
        color: a[6] !== void 0 ? a[6] : CONSTS["color.blue"],
        style: a[7] !== void 0 ? a[7] : CONSTS["line.style_solid"],
        width: a[8] !== void 0 ? a[8] : 1
      })
    },
    "line.set_xy": { site: false, step: (rt, a) => {
      rt.drawingSet("line", a[0], { x1: a[1], y1: a[2], x2: a[3], y2: a[4] });
    } },
    // chart.point-aware: set_first_point(id, point) or (id, x, y) (D2.6)
    "line.set_first_point": {
      site: false,
      step: (rt, a) => {
        const p = a[1] !== null && typeof a[1] === "object" && a[1].__t === "chart.point" ? { x1: a[1].time, y1: a[1].price } : { x1: a[1], y1: a[2] };
        rt.drawingSet("line", a[0], p);
      }
    },
    "line.set_second_point": {
      site: false,
      step: (rt, a) => {
        const p = a[1] !== null && typeof a[1] === "object" && a[1].__t === "chart.point" ? { x2: a[1].time, y2: a[1].price } : { x2: a[1], y2: a[2] };
        rt.drawingSet("line", a[0], p);
      }
    },
    // v4-style aliases still used by real scripts
    "line.set_xy1": { site: false, step: (rt, a) => {
      rt.drawingSet("line", a[0], { x1: a[1], y1: a[2] });
    } },
    "line.set_xy2": { site: false, step: (rt, a) => {
      rt.drawingSet("line", a[0], { x2: a[1], y2: a[2] });
    } },
    "line.set_color": { site: false, step: (rt, a) => {
      rt.drawingSet("line", a[0], { color: a[1] });
    } },
    "line.set_style": { site: false, step: (rt, a) => {
      rt.drawingSet("line", a[0], { style: a[1] });
    } },
    "line.set_width": { site: false, step: (rt, a) => {
      rt.drawingSet("line", a[0], { width: a[1] });
    } },
    "line.set_extend": { site: false, step: (rt, a) => {
      rt.drawingSet("line", a[0], { extend: a[1] });
    } },
    "line.delete": { site: false, step: (rt, a) => {
      rt.drawingDelete("line", a[0]);
    } },
    "line.get_x": {
      site: false,
      step: (rt, a) => {
        const o = rt.drawingGet("line", a[0]);
        if (!o) return void 0;
        return a[1] === 1 ? o.x2 : o.x1;
      }
    },
    "line.get_y": {
      site: false,
      step: (rt, a) => {
        const o = rt.drawingGet("line", a[0]);
        if (!o) return void 0;
        return a[1] === 1 ? o.y2 : o.y1;
      }
    },
    // price on the line at x, by linear interpolation between the anchors
    "line.get_price": {
      site: false,
      step: (rt, a) => {
        const o = rt.drawingGet("line", a[0]);
        if (!o) return void 0;
        const x = a[1];
        if (o.x1 === o.x2) return o.y1;
        return o.y1 + (o.y2 - o.y1) * (x - o.x1) / (o.x2 - o.x1);
      }
    },
    "box.new": {
      site: false,
      step: (rt, a) => rt.drawingCreate("box", {
        left: a[0],
        top: a[1],
        right: a[2],
        bottom: a[3],
        border_color: a[4] !== void 0 ? a[4] : CONSTS["color.blue"],
        border_width: a[5] !== void 0 ? a[5] : 1,
        border_style: a[6] !== void 0 ? a[6] : CONSTS["line.style_solid"],
        extend: a[7] !== void 0 ? a[7] : CONSTS["extend.none"],
        xloc: a[8] !== void 0 ? a[8] : CONSTS["xloc.bar_index"],
        bgcolor: a[9],
        text: a[10] === void 0 ? void 0 : String(a[10]),
        text_color: a[11],
        text_size: a[12]
      })
    },
    "box.set_lefttop": { site: false, step: (rt, a) => {
      rt.drawingSet("box", a[0], { left: a[1], top: a[2] });
    } },
    "box.set_rightbottom": { site: false, step: (rt, a) => {
      rt.drawingSet("box", a[0], { right: a[1], bottom: a[2] });
    } },
    "box.set_left": { site: false, step: (rt, a) => {
      rt.drawingSet("box", a[0], { left: a[1] });
    } },
    "box.set_top": { site: false, step: (rt, a) => {
      rt.drawingSet("box", a[0], { top: a[1] });
    } },
    "box.set_right": { site: false, step: (rt, a) => {
      rt.drawingSet("box", a[0], { right: a[1] });
    } },
    "box.set_bottom": { site: false, step: (rt, a) => {
      rt.drawingSet("box", a[0], { bottom: a[1] });
    } },
    "box.set_border_color": { site: false, step: (rt, a) => {
      rt.drawingSet("box", a[0], { border_color: a[1] });
    } },
    "box.set_bgcolor": { site: false, step: (rt, a) => {
      rt.drawingSet("box", a[0], { bgcolor: a[1] });
    } },
    "box.delete": { site: false, step: (rt, a) => {
      rt.drawingDelete("box", a[0]);
    } },
    "linefill.new": {
      site: false,
      step: (rt, a) => {
        const l1 = a[0], l2 = a[1];
        if (!l1 || l1.__kind !== "line" || !l2 || l2.__kind !== "line") return NaN;
        return rt.drawingCreate("linefill", { line1: l1.id, line2: l2.id, color: a[2] });
      }
    },
    "linefill.set_color": { site: false, step: (rt, a) => {
      rt.drawingSet("linefill", a[0], { color: a[1] });
    } },
    "linefill.delete": { site: false, step: (rt, a) => {
      rt.drawingDelete("linefill", a[0]);
    } },
    "table.new": {
      site: false,
      step: (rt, a) => rt.drawingCreate("table", {
        position: a[0],
        columns: a[1],
        rows: a[2],
        bgcolor: a[3],
        frame_color: a[4],
        frame_width: a[5],
        border_color: a[6],
        border_width: a[7],
        cells: []
      })
    },
    "table.cell": {
      site: false,
      step: (rt, a) => {
        const t = a[0];
        if (!t || t.__kind !== "table") return NaN;
        const col = Math.trunc(num2(a[1])), row = Math.trunc(num2(a[2]));
        const cell = {
          col,
          row,
          text: a[3] === void 0 ? "" : String(a[3]),
          width: a[4],
          height: a[5],
          text_color: a[6],
          text_halign: a[7],
          text_valign: a[8],
          text_size: a[9] !== void 0 ? a[9] : CONSTS["label.size_normal"],
          bgcolor: a[10],
          tooltip: a[11] === void 0 ? "" : String(a[11])
        };
        const live = rt.drawingGet("table", t);
        if (!live) return NaN;
        rt.drawingSet("table", t, { cells: live.cells.filter((c) => !(c.col === col && c.row === row)).concat([cell]) });
      }
    },
    "table.delete": { site: false, step: (rt, a) => {
      rt.drawingDelete("table", a[0]);
    } },
    // ---- D3.1 round 4: polyline — the last drawing kind, same journal ----
    "polyline.new": {
      site: false,
      step: (rt, a) => {
        const points = a[0];
        if (!Array.isArray(points)) return NaN;
        return rt.drawingCreate("polyline", {
          points: points.slice(),
          curved: a[1] !== void 0 ? a[1] : false,
          closed: a[2] !== void 0 ? a[2] : false,
          xloc: a[3] !== void 0 ? a[3] : CONSTS["xloc.bar_index"],
          color: a[4] !== void 0 ? a[4] : CONSTS["color.blue"],
          style: a[5] !== void 0 ? a[5] : CONSTS["line.style_solid"],
          linewidth: a[6] !== void 0 ? a[6] : 1
        });
      }
    },
    "polyline.delete": { site: false, step: (rt, a) => {
      rt.drawingDelete("polyline", a[0]);
    } },
    "polyline.set_color": { site: false, step: (rt, a) => {
      rt.drawingSet("polyline", a[0], { color: a[1] });
    } },
    "polyline.set_style": { site: false, step: (rt, a) => {
      rt.drawingSet("polyline", a[0], { style: a[1] });
    } },
    "polyline.set_linewidth": { site: false, step: (rt, a) => {
      rt.drawingSet("polyline", a[0], { linewidth: a[1] });
    } },
    "polyline.set_xloc": { site: false, step: (rt, a) => {
      rt.drawingSet("polyline", a[0], { xloc: a[1] });
    } },
    // ---- D2.6: chart.point — the built-in point type ----
    "chart.point.new": {
      site: false,
      step: (rt, a) => ({ __t: "chart.point", time: num2(a[0]), price: num2(a[1]), index: num2(a[2]) })
    },
    "chart.point.from_index": {
      site: false,
      step: (rt, a) => ({ __t: "chart.point", time: NaN, price: num2(a[1]), index: num2(a[0]) })
    },
    "chart.point.from_time": {
      site: false,
      step: (rt, a) => ({ __t: "chart.point", time: num2(a[0]), price: num2(a[1]), index: NaN })
    },
    // ---- box getters (gaps.pine reads the forming box's bounds) ----
    "box.get_left": { site: false, step: (rt, a) => {
      const o = rt.drawingGet("box", a[0]);
      return o ? o.left : void 0;
    } },
    "box.get_right": { site: false, step: (rt, a) => {
      const o = rt.drawingGet("box", a[0]);
      return o ? o.right : void 0;
    } },
    "box.get_top": { site: false, step: (rt, a) => {
      const o = rt.drawingGet("box", a[0]);
      return o ? o.top : void 0;
    } },
    "box.get_bottom": { site: false, step: (rt, a) => {
      const o = rt.drawingGet("box", a[0]);
      return o ? o.bottom : void 0;
    } },
    "line.get_x2": { site: false, step: (rt, a) => {
      const o = rt.drawingGet("line", a[0]);
      return o ? o.x2 : void 0;
    } },
    "line.get_y2": { site: false, step: (rt, a) => {
      const o = rt.drawingGet("line", a[0]);
      return o ? o.y2 : void 0;
    } },
    "line.get_x1": { site: false, step: (rt, a) => {
      const o = rt.drawingGet("line", a[0]);
      return o ? o.x1 : void 0;
    } },
    "line.get_y1": { site: false, step: (rt, a) => {
      const o = rt.drawingGet("line", a[0]);
      return o ? o.y1 : void 0;
    } },
    // ---- D2.4 / round 6: matrix.* lives in matrix.js (registered below) ----
    // max_bars_back(variable, num) — a hint for TV's history buffer sizing;
    // this engine keeps full history, so it is accepted and has no effect
    "max_bars_back": { site: false, step: () => NaN },
    // ---- na helpers ----
    // (tokNum, round 9 R4.2: a fundamentals field token coerces to its number,
    // so na/nz/fixnan see the configured value — na when the field is unset)
    "na": { site: false, step: (rt, a) => isNa(tokNum(a[0])) },
    "nz": { site: false, step: (rt, a) => {
      const x = tokNum(a[0]);
      return isNa(x) ? arg2(a, 1, 0) : x;
    } },
    "fixnan": { site: false, step: (rt, a) => {
      const x = tokNum(a[0]);
      return isNa(x) ? arg2(a, 1, NaN) : x;
    } },
    // type-cast builtins: color(na), int(x), float(x) — identity on values,
    // na passes through as na (never a coercion error)
    "color": { site: false, step: (rt, a) => isNa(a[0]) ? NaN : a[0] },
    "float": { site: false, step: (rt, a) => isNa(a[0]) ? NaN : num2(a[0]) },
    "int": { site: false, step: (rt, a) => isNa(a[0]) ? NaN : Math.trunc(num2(a[0])) },
    "string": { site: false, step: (rt, a) => a[0] === void 0 || isNa(a[0]) ? isNa(a[0]) ? "NaN" : "" : String(a[0]) },
    "bool": { site: false, step: (rt, a) => rt.truthy(a[0]) },
    // drawing casts: line(na) / label(na) / box(na) initialize a handle-typed
    // variable to na (the value is na; the real handle comes later)
    "line": { site: false, step: (rt, a) => a[0] === void 0 || a[0] === null || isNa(a[0]) ? NaN : a[0] },
    "label": { site: false, step: (rt, a) => a[0] === void 0 || a[0] === null || isNa(a[0]) ? NaN : a[0] },
    "box": { site: false, step: (rt, a) => a[0] === void 0 || a[0] === null || isNa(a[0]) ? NaN : a[0] },
    // request.currency_rate(from, to): 1.0 for equal currencies; na when the
    // pair has no feed (missing data is na, never a guess)
    "request.currency_rate": {
      site: false,
      step: (rt, a) => String(a[0]) === String(a[1]) ? 1 : NaN
    },
    // D2.6: chart.point.copy(from [, x, y]) — a copy with optional overrides
    "chart.point.copy": {
      site: false,
      step: (rt, a) => {
        const p = a[0];
        if (p === null || p === void 0 || typeof p !== "object" || p.__t !== "chart.point") return NaN;
        return {
          __t: "chart.point",
          time: a[1] !== void 0 && !isNa(a[1]) ? num2(a[1]) : p.time,
          price: a[2] !== void 0 && !isNa(a[2]) ? num2(a[2]) : p.price,
          index: p.index
        };
      }
    },
    // ---- color ----
    "color.new": { site: false, step: (rt, a) => colorNew(a[0], num2(a[1])) },
    "color.rgb": { site: false, step: (rt, a) => colorRgb(num2(a[0]), num2(a[1]), num2(a[2]), arg2(a, 3, 0)) },
    "color.from_gradient": { site: false, step: (rt, a) => colorFromGradient(num2(a[0]), num2(a[1]), a[2], num2(a[3]), a[4]) },
    "color.r": { site: false, step: (rt, a) => unpackColor(a[0]).r },
    "color.g": { site: false, step: (rt, a) => unpackColor(a[0]).g },
    "color.b": { site: false, step: (rt, a) => unpackColor(a[0]).b },
    "color.t": { site: false, step: (rt, a) => 100 - Math.round(unpackColor(a[0]).a * 100 / 255) },
    // ---- str ----
    "str.tostring": {
      site: false,
      step: (rt, a) => {
        const v = a[0];
        const f = arg2(a, 1, null);
        if (typeof v === "boolean") return v ? "true" : "false";
        if (typeof v === "number") {
          if (Number.isNaN(v)) return "NaN";
          if (f && typeof f === "string" && f.includes(".")) {
            const p = f.length - f.indexOf(".") - 1;
            return v.toFixed(p);
          }
          return String(v);
        }
        return isNa(v) ? "NaN" : String(v);
      }
    },
    "str.tonumber": {
      site: false,
      step: (rt, a) => {
        const v = parseFloat(a[0]);
        return Number.isFinite(v) ? v : NaN;
      }
    },
    "str.length": { site: false, step: (rt, a) => (a[0] || "").length },
    "str.contains": { site: false, step: (rt, a) => String(a[0]).includes(String(a[1])) },
    "str.pos": { site: false, step: (rt, a) => String(a[0]).indexOf(String(a[1])) },
    "str.substring": { site: false, step: (rt, a) => {
      const s = String(a[0]);
      const st = Math.max(0, Math.trunc(num2(a[1])));
      const e = arg2(a, 2, s.length);
      return s.substring(st, Math.trunc(num2(e)));
    } },
    // S2: Pine replaces literal text — first occurrence only for str.replace,
    // every occurrence for str.replace_all. The needle is never treated as a
    // regex and the replacement never expands $ patterns (function replacer
    // / split-join). An empty needle returns the input unchanged.
    "str.replace": {
      site: false,
      step: (rt, a) => {
        const s = String(a[0]), needle = String(a[1]), rep = String(arg2(a, 2, ""));
        if (needle === "") return s;
        return s.replace(needle, () => rep);
      }
    },
    "str.replace_all": {
      site: false,
      step: (rt, a) => {
        const s = String(a[0]), needle = String(a[1]), rep = String(arg2(a, 2, ""));
        if (needle === "") return s;
        return s.split(needle).join(rep);
      }
    },
    "str.upper": { site: false, step: (rt, a) => String(a[0]).toUpperCase() },
    "str.lower": { site: false, step: (rt, a) => String(a[0]).toLowerCase() },
    "str.split": { site: false, step: (rt, a) => String(a[0]).split(String(a[1])) },
    "str.startswith": { site: false, step: (rt, a) => isNa(a[0]) || isNa(a[1]) ? false : String(a[0]).startsWith(String(a[1])) },
    "str.endswith": { site: false, step: (rt, a) => isNa(a[0]) || isNa(a[1]) ? false : String(a[0]).endsWith(String(a[1])) },
    "str.repeat": { site: false, step: (rt, a) => String(a[0]).repeat(Math.max(0, Math.trunc(num2(a[1])))) },
    "str.repeat": { site: false, step: (rt, a) => String(a[0]).repeat(Math.max(0, Math.trunc(num2(a[1])))) },
    "str.format": {
      site: false,
      step: (rt, a) => {
        const f = String(a[0]);
        return f.replace(/\{(\d+)(?::(\d+))?\}/g, (m, i, prec) => {
          const v = a[+i + 1];
          if (typeof v === "number" && prec !== void 0) return v.toFixed(+prec);
          return strOf(v);
        });
      }
    },
    "str.compare": { site: false, step: (rt, a) => String(a[0]) < String(a[1]) ? -1 : String(a[0]) > String(a[1]) ? 1 : 0 },
    // ---- type casts ----
    "int": { site: false, step: (rt, a) => {
      const v = num2(a[0]);
      return nan2(v) ? NaN : Math.trunc(v);
    } },
    "float": { site: false, step: (rt, a) => num2(a[0]) },
    "bool": { site: false, step: (rt, a) => {
      const v = a[0];
      return typeof v === "boolean" ? v : nan2(v) ? false : !!v;
    } }
  });
  function strOf(v) {
    if (typeof v === "number") return Number.isNaN(v) ? "NaN" : String(v);
    if (typeof v === "boolean") return v ? "true" : "false";
    return String(v);
  }
  function tickerJoin(prefix, ticker) {
    const p = String(prefix == null ? "" : prefix).trim();
    const t = String(ticker == null ? "" : ticker).trim();
    return p ? p + ":" + t : t;
  }
  function tickerStandard(id) {
    return String(id == null ? "" : id).replace(/^(?:H_A|R_A):/, "");
  }
  var ARRAY_IMPLS = {
    "array.new_float": (rt, a) => newArr(rt, a[0], arg2(a, 1, NaN)),
    "array.new_int": (rt, a) => newArr(rt, a[0], arg2(a, 1, NaN)),
    "array.new_bool": (rt, a) => newArr(rt, a[0], arg2(a, 1, NA)),
    "array.new_string": (rt, a) => newArr(rt, a[0], arg2(a, 1, NA)),
    "array.new_color": (rt, a) => newArr(rt, a[0], arg2(a, 1, NaN)),
    "array.new": (rt, a) => newArr(rt, a[0], arg2(a, 1, NaN)),
    // generic array.new<T>() — T is discarded
    "array.from": (rt, a) => {
      const arr = a.slice();
      track(arr, rt);
      return arr;
    },
    "array.size": (rt, a) => Array.isArray(a[0]) ? a[0].length : NaN,
    "array.get": (rt, a) => {
      if (!Array.isArray(a[0])) throw new Error("array.get() expects an array");
      const i = Math.trunc(num2(a[1]));
      if (i >= 0 && i < a[0].length) {
        const v = a[0][i];
        return v === void 0 || v === NA ? NaN : v;
      }
      return NaN;
    },
    "array.set": (rt, a) => {
      mut(rt, a[0]);
      a[0][Math.trunc(num2(a[1]))] = a[2];
      return NA;
    },
    "array.push": (rt, a) => {
      mut(rt, a[0]);
      a[0].push(a[1]);
      return NA;
    },
    "array.pop": (rt, a) => {
      mut(rt, a[0]);
      const v = a[0].pop();
      return v === void 0 || v === NA ? NaN : v;
    },
    "array.unshift": (rt, a) => {
      mut(rt, a[0]);
      return a[0].unshift(a[1]);
    },
    "array.shift": (rt, a) => {
      mut(rt, a[0]);
      const v = a[0].shift();
      return v === void 0 || v === NA ? NaN : v;
    },
    "array.insert": (rt, a) => {
      mut(rt, a[0]);
      a[0].splice(Math.trunc(num2(a[1])), 0, a[2]);
      return NA;
    },
    "array.remove": (rt, a) => {
      mut(rt, a[0]);
      const v = a[0].splice(Math.trunc(num2(a[1])), 1)[0];
      return v === void 0 || v === NA ? NaN : v;
    },
    "array.clear": (rt, a) => {
      mut(rt, a[0]);
      a[0].length = 0;
      return NA;
    },
    "array.includes": (rt, a) => a[0].includes(a[1]),
    "array.indexof": (rt, a) => a[0].indexOf(a[1]),
    "array.lastindexof": (rt, a) => a[0].lastIndexOf(a[1]),
    "array.last": (rt, a) => {
      const v = a[0].length ? a[0][a[0].length - 1] : NA;
      return v === void 0 || v === NA ? NaN : v;
    },
    "array.first": (rt, a) => {
      const v = a[0].length ? a[0][0] : NA;
      return v === void 0 || v === NA ? NaN : v;
    },
    "array.sum": (rt, a) => {
      let s = 0;
      for (const v of a[0]) {
        if (nan2(v)) return NaN;
        s += v;
      }
      return s;
    },
    "array.avg": (rt, a) => {
      const w = a[0];
      let s = 0;
      for (const v of w) {
        if (nan2(v)) return NaN;
        s += v;
      }
      return w.length ? s / w.length : NaN;
    },
    "array.average": (rt, a) => {
      let s = 0, n = 0;
      for (const v of a[0]) {
        if (nan2(v)) return NaN;
        s += v;
        n++;
      }
      return n ? s / n : NaN;
    },
    "array.min": (rt, a) => Math.min(...a[0]),
    "array.max": (rt, a) => Math.max(...a[0]),
    "array.reverse": (rt, a) => {
      mut(rt, a[0]);
      a[0].reverse();
      return NA;
    },
    "array.sort": (rt, a) => {
      mut(rt, a[0]);
      const desc = a[1] === 1;
      a[0].sort((x, y) => typeof x === "number" && typeof y === "number" ? desc ? y - x : x - y : desc ? String(y) > String(x) : String(x) > String(y));
      return NA;
    },
    "array.join": (rt, a) => a[0].map((v) => typeof v === "number" && Number.isNaN(v) ? "NaN" : String(v)).join(a[1] === void 0 ? " " : String(a[1])),
    "array.sort_indices": (rt, a) => a[0].map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]).map((p) => p[1]),
    "array.slice": (rt, a) => a[0].slice(Math.trunc(num2(a[1])), a.length > 2 ? Math.trunc(num2(a[2])) : void 0),
    "array.copy": (rt, a) => {
      const c = a[0].slice();
      track(c, rt);
      return c;
    },
    "array.concat": (rt, a) => {
      const c = a[0].concat(a[1]);
      track(c, rt);
      return c;
    },
    "array.fill": (rt, a) => {
      mut(rt, a[0]);
      const arr = a[0];
      const v = a[1];
      for (let i = arg2(a, 2, 0); i < arg2(a, 3, arr.length); i++) arr[i] = v;
      return NA;
    },
    "array.range": (rt, a) => a[0].length ? Math.max(...a[0]) - Math.min(...a[0]) : NaN,
    "array.median": (rt, a) => {
      const w = a[0].slice().sort((x, y) => x - y);
      const n = w.length;
      return n === 0 ? NaN : n % 2 ? w[(n - 1) / 2] : (w[n / 2 - 1] + w[n / 2]) / 2;
    },
    "array.stdev": (rt, a) => {
      const w = a[0];
      const n = w.length;
      if (n < 1) return NaN;
      let m = 0;
      for (const v of w) m += v;
      m /= n;
      let s = 0;
      for (const v of w) s += (v - m) * (v - m);
      return Math.sqrt(s / (a[1] === false ? n : Math.max(1, n - 1)));
    }
  };
  function newArr(rt, size, init) {
    const n = Math.max(0, Math.trunc(num2(size)) || 0);
    const arr = new Array(n).fill(init);
    track(arr, rt);
    return arr;
  }
  function track(arr, rt) {
    if (Array.isArray(arr)) rt.markArray(arr);
    return arr;
  }
  function mut(rt, arr) {
    if (!Array.isArray(arr)) throw new Error("array.* function called on a non-array value");
    rt.markArrayMut(arr);
  }
  for (const [k, fn] of Object.entries(ARRAY_IMPLS)) {
    IMPLS[k] = { site: false, step: (rt, a) => fn(rt, a) };
  }
  for (const [k, fn] of Object.entries(MATRIX_IMPLS)) {
    IMPLS[k] = { site: false, step: fn };
  }
  var mx = (name) => (rt, o, a) => MATRIX_IMPLS["matrix." + name](rt, [o, ...a]);
  var METHODS = {
    "push": (rt, o, a) => ARRAY_IMPLS["array.push"](rt, [o, ...a]),
    "pop": (rt, o, a) => ARRAY_IMPLS["array.pop"](rt, [o, ...a]),
    "unshift": (rt, o, a) => ARRAY_IMPLS["array.unshift"](rt, [o, ...a]),
    "shift": (rt, o, a) => ARRAY_IMPLS["array.shift"](rt, [o, ...a]),
    // matrix-aware get/set: two indices (r, c) on a matrix; one index on an
    // array (array.get/set never receives a second numeric argument). A
    // tagged matrix/vector (matrix.new / matrix.row result) is routed to the
    // matrix functions by the runtime's callMethod before reaching here.
    "set": (rt, o, a) => isMatrixLike(o) && a.length >= 2 && typeof a[1] === "number" ? MATRIX_IMPLS["matrix.set"](rt, [o, a[0], a[1], a[2]]) : ARRAY_IMPLS["array.set"](rt, [o, ...a]),
    "get": (rt, o, a) => isMatrixLike(o) && a.length >= 2 && typeof a[1] === "number" ? MATRIX_IMPLS["matrix.get"](rt, [o, a[0], a[1]]) : ARRAY_IMPLS["array.get"](rt, [o, ...a]),
    // D2.4 / round 6: matrix methods on untagged arrays-of-arrays
    "rows": (rt, o) => isMatrixLike(o) ? MATRIX_IMPLS["matrix.rows"](rt, [o]) : NaN,
    "cols": (rt, o) => isMatrixLike(o) ? MATRIX_IMPLS["matrix.columns"](rt, [o]) : 0,
    "row": mx("row"),
    "col": mx("col"),
    "add_row": mx("add_row"),
    "add_col": mx("add_col"),
    "remove_row": mx("remove_row"),
    "remove_col": mx("remove_col"),
    "elements_count": (rt, o) => isMatrixLike(o) ? MATRIX_IMPLS["matrix.elements_count"](rt, [o]) : 0,
    "insert": (rt, o, a) => ARRAY_IMPLS["array.insert"](rt, [o, ...a]),
    "remove": (rt, o, a) => ARRAY_IMPLS["array.remove"](rt, [o, ...a]),
    "clear": (rt, o, a) => ARRAY_IMPLS["array.clear"](rt, [o, ...a]),
    "size": (rt, o, a) => ARRAY_IMPLS["array.size"](rt, [o]),
    "includes": (rt, o, a) => ARRAY_IMPLS["array.includes"](rt, [o, ...a]),
    "indexof": (rt, o, a) => ARRAY_IMPLS["array.indexof"](rt, [o, ...a]),
    "lastindexof": (rt, o, a) => ARRAY_IMPLS["array.lastindexof"](rt, [o, ...a]),
    "last": (rt, o, a) => ARRAY_IMPLS["array.last"](rt, [o]),
    "first": (rt, o, a) => ARRAY_IMPLS["array.first"](rt, [o]),
    "sum": (rt, o, a) => ARRAY_IMPLS["array.sum"](rt, [o]),
    "average": (rt, o, a) => ARRAY_IMPLS["array.average"](rt, [o]),
    "avg": (rt, o, a) => ARRAY_IMPLS["array.avg"](rt, [o]),
    "min": (rt, o, a) => ARRAY_IMPLS["array.min"](rt, [o]),
    "max": (rt, o, a) => ARRAY_IMPLS["array.max"](rt, [o]),
    "reverse": (rt, o, a) => ARRAY_IMPLS["array.reverse"](rt, [o]),
    "sort": (rt, o, a) => ARRAY_IMPLS["array.sort"](rt, [o]),
    "join": (rt, o, a) => ARRAY_IMPLS["array.join"](rt, [o, ...a]),
    "slice": (rt, o, a) => ARRAY_IMPLS["array.slice"](rt, [o, ...a]),
    "copy": (rt, o, a) => ARRAY_IMPLS["array.copy"](rt, [o]),
    "concat": (rt, o, a) => ARRAY_IMPLS["array.concat"](rt, [o, ...a]),
    "fill": (rt, o, a) => ARRAY_IMPLS["array.fill"](rt, [o, ...a]),
    "range": (rt, o, a) => ARRAY_IMPLS["array.range"](rt, [o]),
    "median": (rt, o, a) => ARRAY_IMPLS["array.median"](rt, [o]),
    "stdev": (rt, o, a) => ARRAY_IMPLS["array.stdev"](rt, [o]),
    // str methods
    "contains": (rt, o, a) => String(o).includes(String(a[0])),
    "split": (rt, o, a) => String(o).split(String(a[0])),
    "replace": (rt, o, a) => String(o).split(String(a[0])).join(String(a[1])),
    "pos": (rt, o, a) => String(o).indexOf(String(a[0])),
    "length": (rt, o) => String(o).length,
    "upper": (rt, o) => String(o).toUpperCase(),
    "lower": (rt, o) => String(o).toLowerCase(),
    "tostring": (rt, o, a) => strOf(o),
    "tonumber": (rt, o) => {
      const v = parseFloat(o);
      return Number.isFinite(v) ? v : NaN;
    },
    // map methods
    "put": (rt, o, a) => MAP_IMPLS["map.put"](rt, [o, ...a]),
    // D3.1 drawing methods — dispatch by the handle's __kind; all go through
    // the runtime's mutation journal so ticks roll them back
    "delete": (rt, o) => {
      if (o && o.__kind) rt.drawingDelete(o.__kind, o);
    },
    "set_xy": (rt, o, a) => {
      if (o && o.__kind === "line") rt.drawingSet("line", o, { x1: a[0], y1: a[1], x2: a[2], y2: a[3] });
      else if (o && o.__kind) rt.drawingSet(o.__kind, o, { x: a[0], y: a[1] });
    },
    "set_x": (rt, o, a) => {
      if (o && o.__kind === "label") rt.drawingSet("label", o, { x: a[0] });
    },
    "set_y": (rt, o, a) => {
      if (o && o.__kind === "label") rt.drawingSet("label", o, { y: a[0] });
    },
    "set_first_point": (rt, o, a) => {
      if (o && o.__kind === "line") rt.drawingSet("line", o, { x1: a[0], y1: a[1] });
    },
    "set_second_point": (rt, o, a) => {
      if (o && o.__kind === "line") rt.drawingSet("line", o, { x2: a[0], y2: a[1] });
    },
    "set_xy1": (rt, o, a) => {
      if (o && o.__kind === "line") rt.drawingSet("line", o, { x1: a[0], y1: a[1] });
    },
    "set_xy2": (rt, o, a) => {
      if (o && o.__kind === "line") rt.drawingSet("line", o, { x2: a[0], y2: a[1] });
    },
    "set_left": (rt, o, a) => {
      if (o && o.__kind === "box") rt.drawingSet("box", o, { left: a[0] });
    },
    "set_right": (rt, o, a) => {
      if (o && o.__kind === "box") rt.drawingSet("box", o, { right: a[0] });
    },
    "set_top": (rt, o, a) => {
      if (o && o.__kind === "box") rt.drawingSet("box", o, { top: a[0] });
    },
    "set_bottom": (rt, o, a) => {
      if (o && o.__kind === "box") rt.drawingSet("box", o, { bottom: a[0] });
    },
    "set_text": (rt, o, a) => {
      if (o && (o.__kind === "label" || o.__kind === "table")) rt.drawingSet(o.__kind, o, { text: a[0] === void 0 ? "" : String(a[0]) });
    },
    "set_color": (rt, o, a) => {
      if (o && o.__kind) rt.drawingSet(o.__kind, o, { color: a[0] });
    },
    "set_textcolor": (rt, o, a) => {
      if (o && o.__kind === "label") rt.drawingSet("label", o, { textcolor: a[0] });
    },
    "set_style": (rt, o, a) => {
      if (o && o.__kind) rt.drawingSet(o.__kind, o, { style: a[0] });
    },
    "set_size": (rt, o, a) => {
      if (o && o.__kind === "label") rt.drawingSet("label", o, { size: a[0] });
    },
    "set_tooltip": (rt, o, a) => {
      if (o && o.__kind) rt.drawingSet(o.__kind, o, { tooltip: a[0] === void 0 ? "" : String(a[0]) });
    },
    "set_width": (rt, o, a) => {
      if (o && o.__kind === "line") rt.drawingSet("line", o, { width: a[0] });
    },
    "set_extend": (rt, o, a) => {
      if (o && o.__kind) rt.drawingSet(o.__kind, o, { extend: a[0] });
    },
    "set_bgcolor": (rt, o, a) => {
      if (o && (o.__kind === "box" || o.__kind === "table")) rt.drawingSet(o.__kind, o, { bgcolor: a[0] });
    },
    "set_border_color": (rt, o, a) => {
      if (o && o.__kind === "box") rt.drawingSet("box", o, { border_color: a[0] });
    },
    "get_x": (rt, o, a) => o && o.__kind === "line" ? a[0] === 1 ? o.x2 : o.x1 : o && o.__kind === "label" ? o.x : void 0,
    "get_y": (rt, o, a) => o && o.__kind === "line" ? a[0] === 1 ? o.y2 : o.y1 : o && o.__kind === "label" ? o.y : void 0,
    "get_price": (rt, o, a) => {
      if (!o || o.__kind !== "line") return void 0;
      if (o.x1 === o.x2) return o.y1;
      return o.y1 + (o.y2 - o.y1) * (a[0] - o.x1) / (o.x2 - o.x1);
    },
    "get_text": (rt, o) => o && o.__kind === "label" ? o.text : void 0,
    // method form of table.cell(tbl, col, row, ...) — params enable the
    // named-argument form t.cell(0, 0, "x", text_color=...)
    "cell": (rt, o, a) => IMPLS["table.cell"].step(rt, [o, ...a])
  };
  METHODS["cell"].params = ["column", "row", "text", "width", "height", "text_color", "text_halign", "text_valign", "text_size", "bgcolor", "tooltip"];
  METHODS["add_row"].params = ["index", "array_id"];
  METHODS["add_col"].params = ["index", "array_id"];
  METHODS["remove_row"].params = ["index"];
  METHODS["remove_col"].params = ["index"];
  METHODS["row"].params = ["row"];
  METHODS["col"].params = ["column"];
  METHODS["columns"] = (rt, o) => isMatrixLike(o) ? MATRIX_IMPLS["matrix.columns"](rt, [o]) : 0;
  METHODS["sort"].params = ["order"];
  METHODS["set_x2"] = (rt, o, a) => {
    if (o && o.__kind === "line") rt.drawingSet("line", o, { x2: a[0] });
  };
  METHODS["set_y2"] = (rt, o, a) => {
    if (o && o.__kind === "line") rt.drawingSet("line", o, { y2: a[0] });
  };
  METHODS["set_x1"] = (rt, o, a) => {
    if (o && o.__kind === "line") rt.drawingSet("line", o, { x1: a[0] });
  };
  METHODS["set_y1"] = (rt, o, a) => {
    if (o && o.__kind === "line") rt.drawingSet("line", o, { y1: a[0] });
  };
  METHODS["merge_cells"] = (rt, o, a) => {
    if (o && o.__kind === "table") {
      const t = rt.drawingGet("table", o);
      if (!t) return NA;
      const range = {
        startCol: Math.trunc(num2(a[0])),
        startRow: Math.trunc(num2(a[1])),
        endCol: Math.trunc(num2(a[2])),
        endRow: Math.trunc(num2(a[3]))
      };
      rt.drawingSet("table", o, { merges: (t.merges || []).concat([range]) });
    }
    return NA;
  };
  METHODS["add_col"].params = ["index", "array_id"];
  METHODS["get_top"] = (rt, o) => o && o.__kind === "box" ? rt.drawingGet("box", o).top : void 0;
  METHODS["get_bottom"] = (rt, o) => o && o.__kind === "box" ? rt.drawingGet("box", o).bottom : void 0;
  METHODS["get_left"] = (rt, o) => o && o.__kind === "box" ? rt.drawingGet("box", o).left : void 0;
  METHODS["get_right"] = (rt, o) => o && o.__kind === "box" ? rt.drawingGet("box", o).right : void 0;
  METHODS["get_x2"] = (rt, o) => o && o.__kind === "line" ? rt.drawingGet("line", o).x2 : void 0;
  METHODS["get_y2"] = (rt, o) => o && o.__kind === "line" ? rt.drawingGet("line", o).y2 : void 0;
  METHODS["get_x"] = (rt, o) => {
    if (o && o.__kind === "line") {
      const l = rt.drawingGet("line", o);
      return l ? l.x1 : void 0;
    }
    if (o && o.__kind === "label") {
      const b = rt.drawingGet("label", o);
      return b ? b.x : void 0;
    }
    return void 0;
  };
  METHODS["get_y"] = (rt, o) => {
    if (o && o.__kind === "line") {
      const l = rt.drawingGet("line", o);
      return l ? l.y1 : void 0;
    }
    if (o && o.__kind === "label") {
      const b = rt.drawingGet("label", o);
      return b ? b.y : void 0;
    }
    return void 0;
  };
  var pointXY = (v, xKey, yKey) => {
    if (v !== null && typeof v === "object" && v.__t === "chart.point") return { [xKey]: v.time, [yKey]: v.price };
    return null;
  };
  METHODS["set_first_point"] = (rt, o, a) => {
    if (o && o.__kind === "line") {
      const p = pointXY(a[0], "x1", "y1");
      rt.drawingSet("line", o, p || { x1: a[0], y1: a[1] });
    }
  };
  METHODS["set_second_point"] = (rt, o, a) => {
    if (o && o.__kind === "line") {
      const p = pointXY(a[0], "x2", "y2");
      rt.drawingSet("line", o, p || { x2: a[0], y2: a[1] });
    }
  };
  var MAP_IMPLS = {
    "map.new": (rt, a) => {
      const m = /* @__PURE__ */ new Map();
      rt.markMap(m);
      return m;
    },
    "map.put": (rt, a) => {
      mapMut(rt, a[0]);
      a[0].set(a[1], a[2]);
      return NA;
    },
    // R1: missing key -> NaN (not the NA sentinel) so arithmetic never sees it
    "map.get": (rt, a) => {
      if (a[0].has(a[1])) {
        const v = a[0].get(a[1]);
        return v === void 0 || v === NA ? NaN : v;
      }
      return NaN;
    },
    "map.remove": (rt, a) => {
      mapMut(rt, a[0]);
      return a[0].delete(a[1]) ? a[1] : NaN;
    },
    "map.contains": (rt, a) => a[0].has(a[1]),
    "map.keys": (rt, a) => {
      const arr = Array.from(a[0].keys());
      track(arr, rt);
      return arr;
    },
    "map.values": (rt, a) => {
      const arr = Array.from(a[0].values());
      track(arr, rt);
      return arr;
    },
    "map.size": (rt, a) => a[0].size,
    "map.clear": (rt, a) => {
      mapMut(rt, a[0]);
      a[0].clear();
      return NA;
    },
    "map.copy": (rt, a) => {
      const m = new Map(a[0]);
      rt.markMap(m);
      return m;
    }
  };
  function mapMut(rt, m) {
    if (!(m instanceof Map)) throw new Error("map.* function called on a non-map value");
    rt.markMapMut(m);
  }
  for (const [k, fn] of Object.entries(MAP_IMPLS)) {
    IMPLS[k] = { site: false, step: (rt, a) => fn(rt, a) };
  }
  var CONSTS = Object.assign(/* @__PURE__ */ Object.create(null), {
    // math
    "math.pi": Math.PI,
    "math.e": Math.E,
    "math.phi": (1 + Math.sqrt(5)) / 2,
    "math.rphi": 1 / ((1 + Math.sqrt(5)) / 2),
    // colors
    ...Object.fromEntries(Object.entries(NAMED_COLORS).map(([k, v]) => ["color." + k, v])),
    // plot styles
    "plot.style_line": 0,
    "plot.style_linebr": 1,
    "plot.style_stepline": 2,
    "plot.style_stepline_diamond": 3,
    "plot.style_histogram": 4,
    "plot.style_cross": 5,
    "plot.style_area": 6,
    "plot.style_columns": 7,
    "plot.style_circles": 8,
    "plot.style_line_with_markers": 9,
    "plot.style_area_with_markers": 10,
    // shape/location/size/text
    "shape.xcross": 0,
    "shape.cross": 1,
    "shape.triangleup": 2,
    "shape.triangledown": 3,
    "shape.flag": 4,
    "shape.circle": 5,
    "shape.arrowup": 6,
    "shape.arrowdown": 7,
    "shape.labelup": 8,
    "shape.labeldown": 9,
    "shape.diamond": 10,
    "shape.square": 11,
    "shape.triangleleft": 12,
    "shape.triangleright": 13,
    "shape.arrowupleft": 14,
    "shape.arrowupright": 15,
    "shape.arrowleft": 16,
    "shape.arrowright": 17,
    "shape.arrowdownleft": 18,
    "shape.arrowdownright": 19,
    "location.abovebar": 0,
    "location.belowbar": 1,
    "location.top": 2,
    "location.bottom": 3,
    "location.absolute": 4,
    "location.overlay": 5,
    "size.auto": 0,
    "size.tiny": 1,
    "size.small": 2,
    "size.normal": 3,
    "size.large": 4,
    "size.huge": 5,
    "text.align_left": 0,
    "text.align_center": 1,
    "text.align_right": 2,
    // hline styles
    "hline.style_solid": 0,
    "hline.style_dotted": 1,
    "hline.style_dashed": 2,
    // format/display
    "format.price": 0,
    "format.volume": 1,
    "format.percent": 2,
    "format.inherit": 3,
    "display.none": 0,
    "display.pane": 1,
    "display.data_window": 2,
    "display.price_scale": 3,
    "display.status_line": 4,
    "display.all": 5,
    // barmerge / lookahead
    "barmerge.gaps_on": 0,
    "barmerge.gaps_off": 1,
    "barmerge.lookahead_on": 2,
    "barmerge.lookahead_off": 3,
    "settlement_as_close.off": 0,
    "settlement_as_close.on": 1,
    // sort order (array.sort / matrix.sort). The TradingView matrix guide
    // writes `order.ascending`; both spellings resolve.
    "sort.ascending": 0,
    "sort.descending": 1,
    "order.ascending": 0,
    "order.descending": 1,
    // alert frequencies
    "alert.freq_once_per_bar": 0,
    "alert.freq_once_per_bar_close": 1,
    "alert.freq_all": 2,
    // session
    "session.ismarket": 1,
    "session.ispremarket": 2,
    "session.ispostmarket": 3,
    "dayofweek.sunday": 1,
    "dayofweek.monday": 2,
    "dayofweek.tuesday": 3,
    "dayofweek.wednesday": 4,
    "dayofweek.thursday": 5,
    "dayofweek.friday": 6,
    "dayofweek.saturday": 7,
    // D3.1 drawing enums (opaque ids; the host bridge maps them)
    "label.style_label_up": 0,
    "label.style_label_down": 1,
    "label.style_label_left": 2,
    "label.style_label_right": 3,
    "label.style_label_center": 4,
    "label.style_label_upper_left": 5,
    "label.style_label_upper_right": 6,
    "label.style_label_lower_left": 7,
    "label.style_label_lower_right": 8,
    "label.style_none": 9,
    "label.style_text_outline": 10,
    "label.size_auto": 0,
    "label.size_tiny": 1,
    "label.size_small": 2,
    "label.size_normal": 3,
    "label.size_large": 4,
    "label.size_huge": 5,
    "line.style_solid": 0,
    "line.style_dotted": 1,
    "line.style_dashed": 2,
    "extend.none": 0,
    "extend.left": 1,
    "extend.right": 2,
    "extend.both": 3,
    "xloc.bar_index": 0,
    "xloc.bar_time": 1,
    "yloc.price": 0,
    "yloc.abovebar": 1,
    "yloc.belowbar": 2,
    "position.top_left": 0,
    "position.top_center": 1,
    "position.top_right": 2,
    "position.middle_left": 3,
    "position.middle_center": 4,
    "position.middle_right": 5,
    "position.bottom_left": 6,
    "position.bottom_center": 7,
    "position.bottom_right": 8,
    "linefill.gradient_none": 0,
    "linefill.gradient_accurate": 1,
    "linefill.gradient_early": 2,
    // strategy.* enums (values mirror strategy.js; direction: 1 = long, -1 = short)
    "strategy.long": 1,
    "strategy.short": -1,
    "strategy.both": 0,
    "strategy.direction.long": 1,
    "strategy.direction.short": -1,
    "strategy.direction.all": 0,
    "strategy.fixed": 0,
    "strategy.cash": 1,
    "strategy.percent_of_equity": 2,
    "strategy.percent_of_equity_leverage": 3,
    "strategy.commission.percent": 0,
    "strategy.commission.cash_per_contract": 1,
    "strategy.commission.cash_per_order": 2,
    "strategy.oca.none": 0,
    "strategy.oca.cancel": 1,
    "strategy.oca.reduce": 2,
    "strategy.alert.freq_all": 2,
    "strategy.alert.freq_once_per_bar": 0,
    "strategy.alert.freq_once_per_bar_close": 1,
    // currency.* (ISO 4217 codes used by currency= and request.currency_rate)
    "currency.NONE": "",
    "currency.USD": "USD",
    "currency.EUR": "EUR",
    "currency.GBP": "GBP",
    "currency.JPY": "JPY",
    "currency.CHF": "CHF",
    "currency.CAD": "CAD",
    "currency.AUD": "AUD",
    "currency.NZD": "NZD",
    "currency.CNY": "CNY",
    "currency.HKD": "HKD",
    "currency.SGD": "SGD",
    "currency.INR": "INR",
    "currency.KRW": "KRW",
    "currency.RUB": "RUB",
    "currency.BRL": "BRL",
    "currency.TRY": "TRY",
    "currency.ZAR": "ZAR",
    "currency.SEK": "SEK",
    "currency.NOK": "NOK",
    "currency.DKK": "DKK",
    "currency.PLN": "PLN",
    "currency.MXN": "MXN",
    "currency.TWD": "TWD",
    "currency.IDR": "IDR",
    "currency.THB": "THB",
    "currency.VND": "VND",
    "currency.MYR": "MYR",
    "currency.PHP": "PHP",
    "currency.ILS": "ILS",
    "currency.AED": "AED",
    "currency.SAR": "SAR",
    "currency.ARS": "ARS",
    "currency.CLP": "CLP",
    "currency.COP": "COP",
    "currency.CZK": "CZK",
    "currency.HUF": "HUF",
    "currency.ISK": "ISK",
    "currency.RON": "RON",
    "currency.BGN": "BGN",
    "currency.HRK": "HRK",
    "currency.RSD": "RSD",
    "currency.UAH": "UAH",
    "currency.EGP": "EGP",
    "currency.NGN": "NGN",
    "currency.KES": "KES",
    "currency.PKR": "PKR",
    "currency.BDT": "BDT",
    "currency.LKR": "LKR",
    "currency.NPR": "NPR",
    "currency.KWD": "KWD",
    "currency.QAR": "QAR",
    "currency.BHD": "BHD",
    "currency.OMR": "OMR",
    "currency.JOD": "JOD",
    "currency.LBP": "LBP",
    "currency.IQD": "IQD",
    "currency.MAD": "MAD",
    "currency.TND": "TND",
    "currency.DZD": "DZD",
    "currency.XAU": "XAU",
    "currency.XAG": "XAG",
    "currency.BTC": "BTC",
    "currency.ETH": "ETH"
  });

  // pine-engine/src/bars.js
  var SOURCE_FIELDS = {
    open: "open",
    high: "high",
    low: "low",
    close: "close",
    hl2: "hl2",
    hlc3: "hlc3",
    ohlc4: "ohlc4",
    hlcc4: "hlcc4",
    volume: "volume"
  };
  function sourceValueOf(name, bar) {
    switch (name) {
      case "open":
        return bar.open;
      case "high":
        return bar.high;
      case "low":
        return bar.low;
      case "close":
        return bar.close;
      case "hl2":
        return (bar.high + bar.low) / 2;
      case "hlc3":
        return (bar.high + bar.low + bar.close) / 3;
      case "ohlc4":
        return (bar.open + bar.high + bar.low + bar.close) / 4;
      case "hlcc4":
        return (bar.high + bar.low + 2 * bar.close) / 4;
      case "volume":
        return bar.volume;
      default:
        throw new Error("Unknown source: " + name);
    }
  }
  var SOURCE_NAMES = Object.keys(SOURCE_FIELDS);
  var BarSeries = class {
    constructor(bars) {
      this.time = new Float64Array(0);
      this.open = new Float64Array(0);
      this.high = new Float64Array(0);
      this.low = new Float64Array(0);
      this.close = new Float64Array(0);
      this.volume = new Float64Array(0);
      this.n = 0;
      this._retained = 0;
      this._base = null;
      this._revFrom = -1;
      if (bars) this.load(bars);
    }
    get length() {
      return this.n;
    }
    // number of bars the series still holds behind the visible ones
    get retained() {
      return this._retained;
    }
    load(bars) {
      const m = bars.length;
      this._alloc(m);
      for (let i = 0; i < m; i++) {
        const b = bars[i];
        this.time[i] = b.time;
        this.open[i] = b.open;
        this.high[i] = b.high;
        this.low[i] = b.low;
        this.close[i] = b.close;
        this.volume[i] = b.volume === void 0 ? NaN : b.volume;
      }
      this.n = m;
      this._retained = m;
      this._base = null;
      this._noteRevision(0);
      this._checkOrder(true);
    }
    _alloc(m) {
      if (this.time.length < m) {
        const cap = Math.max(64, Math.ceil(m * 1.5));
        const grow = (old) => {
          const b = new Float64Array(cap);
          if (old.length) b.set(old);
          return b;
        };
        this.time = grow(this.time);
        this.open = grow(this.open);
        this.high = grow(this.high);
        this.low = grow(this.low);
        this.close = grow(this.close);
        this.volume = grow(this.volume);
      }
    }
    _checkOrder(load) {
      if (this.n < 2) return;
      const a = this.time;
      for (let i = 1; i < this.n; i++) {
        if (!(a[i] > a[i - 1])) {
          throw new Error(`Bar times must strictly increase: bar ${i} (t=${a[i]}) <= bar ${i - 1} (t=${a[i - 1]})`);
        }
      }
    }
    // Append a new bar (time must be > last time).
    appendBar(b) {
      if (this.n > 0 && !(b.time > this.time[this.n - 1])) {
        throw new Error(`appendBar: time ${b.time} must be > last time ${this.time[this.n - 1]}`);
      }
      const i = this.n;
      if (this._base && !sameStored(this, i - 1, this._base)) {
        if (i < this._retained) this._retained = i;
        this._noteRevision(i - 1);
      }
      if (i < this._retained && !sameStored(this, i, b)) {
        this._retained = i;
        this._noteRevision(i);
      }
      this._alloc(this.n + 1);
      this._write(i, b);
      this.n++;
      if (this.n > this._retained) this._retained = this.n;
      this._setBase();
    }
    // Update the last bar in place (time must match). Returns the previous
    // values so callers can compute deltas. The tail behind the bar is left
    // alone while the bar is still forming: see forwardLimit().
    updateBar(b) {
      if (this.n === 0) throw new Error("updateBar: series is empty");
      const i = this.n - 1;
      if (b.time !== this.time[i]) {
        throw new Error(`updateBar: time ${b.time} does not match last bar time ${this.time[i]}`);
      }
      const prev = this.barAt(i);
      this._write(i, b);
      return prev;
    }
    // Append or update depending on the incoming bar's time. Safe default
    // for a live feed handler.
    applyBar(b) {
      if (this.n === 0) {
        this.appendBar(b);
        return "append";
      }
      const t = b.time, last = this.time[this.n - 1];
      if (t > last) {
        this.appendBar(b);
        return "append";
      }
      if (t === last) {
        this.updateBar(b);
        return "update";
      }
      return "stale";
    }
    _write(i, b) {
      this.time[i] = b.time;
      this.open[i] = b.open;
      this.high[i] = b.high;
      this.low[i] = b.low;
      this.close[i] = b.close;
      this.volume[i] = b.volume === void 0 ? NaN : b.volume;
    }
    barAt(i) {
      if (i < 0 || i >= this.n) return null;
      return {
        time: this.time[i],
        open: this.open[i],
        high: this.high[i],
        low: this.low[i],
        close: this.close[i],
        volume: this.volume[i]
      };
    }
    lastBar() {
      return this.barAt(this.n - 1);
    }
    // Source accessor: `src('close', i, k)` = close of bar (i-k), NaN-safe.
    src(name, i, offset = 0) {
      const j = i - offset;
      if (j < 0 || j >= this.n) return NaN;
      const b = j;
      switch (name) {
        case "open":
          return this.open[b];
        case "high":
          return this.high[b];
        case "low":
          return this.low[b];
        case "close":
          return this.close[b];
        case "volume":
          return this.volume[b];
        case "hl2":
          return (this.high[b] + this.low[b]) / 2;
        case "hlc3":
          return (this.high[b] + this.low[b] + this.close[b]) / 3;
        case "ohlc4":
          return (this.open[b] + this.high[b] + this.low[b] + this.close[b]) / 4;
        case "hlcc4":
          return (this.high[b] + this.low[b] + 2 * this.close[b]) / 4;
        default:
          throw new Error("Unknown source: " + name);
      }
    }
    truncate(n) {
      if (n >= this.n) return;
      const i = this.n - 1;
      if (this._base && !sameStored(this, i, this._base)) {
        if (i < this._retained) this._retained = i + 1;
        this._noteRevision(i);
      }
      this.n = Math.max(0, n);
      this._setBase();
    }
    // Last bar index a forward step (ScriptRunner.truncate with n >= length)
    // can reach: the end of the retained tail, or the current bar while the
    // forming bar differs from the copy the tail was kept for.
    forwardLimit() {
      return this.tailBlocked() ? this.n - 1 : this._retained - 1;
    }
    tailBlocked() {
      return this._base !== null && !sameStored(this, this.n - 1, this._base);
    }
    // Make the first n bars visible again (n > length). The data was never
    // dropped by truncate(); nothing is recomputed here.
    reveal(n) {
      if (n <= this.n) return;
      if (n > this._retained) {
        throw new RangeError(`BarSeries.reveal: ${n} exceeds the ${this._retained} retained bar(s)`);
      }
      if (this.tailBlocked()) {
        throw new RangeError(`BarSeries.reveal: the forming bar changed since the cut; the bars cut away after it are no longer its continuation`);
      }
      this.n = n;
      this._setBase();
    }
    _setBase() {
      this._base = this.n > 0 && this.n < this._retained ? this.barAt(this.n - 1) : null;
    }
    _noteRevision(i) {
      if (this._revFrom < 0 || i < this._revFrom) this._revFrom = i;
    }
    // Lowest bar index revised since the previous call (-1 if none). The
    // runtime asks for this before executing a bar and drops every checkpoint
    // at or after that index: they were taken over data that no longer exists.
    takeRevision() {
      const r = this._revFrom;
      this._revFrom = -1;
      return r;
    }
  };
  function sameStored(bs, i, b) {
    return bs.time[i] === b.time && eq(bs.open[i], b.open) && eq(bs.high[i], b.high) && eq(bs.low[i], b.low) && eq(bs.close[i], b.close) && eq(bs.volume[i], b.volume);
  }
  function eq(x, y) {
    if (y === void 0) y = NaN;
    return x === y || Number.isNaN(x) && Number.isNaN(y);
  }
  function randomWalk({ count = 500, seed = 42, start = 100, drift = 0, vol = 1, t0 = 17e8, step = 3600 } = {}) {
    let s = seed >>> 0;
    const rand = () => {
      s ^= s << 13;
      s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5;
      s >>>= 0;
      return s / 4294967296;
    };
    const bars = [];
    let price = start;
    for (let i = 0; i < count; i++) {
      const o = price;
      const h = o + vol * (0.3 + rand());
      const l = o - vol * (0.3 + rand());
      const c = l + (h - l) * rand();
      price = c + drift;
      bars.push({ time: t0 + i * step, open: o, high: Math.max(h, o, c), low: Math.min(l, o, c), close: c, volume: Math.round(1e3 + 9e3 * rand()) });
    }
    return bars;
  }

  // pine-engine/src/strategy.js
  var NAN = NaN;
  var EPS2 = 1e-9;
  var fin = (v, d) => typeof v === "number" && Number.isFinite(v) ? v : d;
  var num3 = (v) => typeof v === "number" && !Number.isNaN(v) ? v : NaN;
  var bool = (v, d = false) => typeof v === "boolean" ? v : d;
  var str = (v, d = "") => {
    if (typeof v === "string") return v;
    if (v === void 0 || v === null || v === false) return d;
    if (typeof v === "number") return Number.isNaN(v) ? d : String(v);
    return d;
  };
  function clone(v) {
    if (Array.isArray(v)) {
      const c = new Array(v.length);
      for (let k = 0; k < v.length; k++) c[k] = clone(v[k]);
      return c;
    }
    if (v !== null && typeof v === "object") {
      const c = {};
      for (const k in v) c[k] = clone(v[k]);
      return c;
    }
    return v;
  }
  function periodSeconds(tf) {
    const s = String(tf == null ? "60" : tf).trim();
    let m = /^(\d+)S$/i.exec(s);
    if (m) return +m[1];
    m = /^(\d+)[Hh]/.exec(s);
    if (m) return +m[1] * 3600;
    m = /^(\d*)[Dd]/.exec(s);
    if (m) return (m[1] ? +m[1] : 1) * 86400;
    m = /^(\d*)[Ww]/.exec(s);
    if (m) return (m[1] ? +m[1] : 1) * 604800;
    m = /^(\d*)M$/.exec(s);
    if (m) return (m[1] ? +m[1] : 1) * 2592e3;
    m = /^(\d+)([mM]|$)/.exec(s);
    return m ? +m[1] * 60 : 3600;
  }
  var QTY_TYPE = { fixed: 0, cash: 1, percent_of_equity: 2, percent_of_equity_leverage: 3 };
  var COMM_TYPE = { percent: 0, cash_per_contract: 1, cash_per_order: 2 };
  var OCA_TYPE = { none: 0, cancel: 1, reduce: 2 };
  var DIR = { both: 0, long: 1, short: -1 };
  var STRATEGY_VARS = /* @__PURE__ */ new Set([
    "position_size",
    "position_avg_price",
    "position_entry_name",
    "opentrades",
    "closedtrades",
    "equity",
    "netprofit",
    "grossprofit",
    "grossloss",
    "openprofit",
    "initial_capital",
    "max_drawdown",
    "max_runup",
    "max_drawdown_percent",
    "max_runup_percent",
    "wintrades",
    "losstrades",
    "eventrades",
    "winrate",
    "avg_trade",
    "avg_winning_trade",
    "avg_losing_trade",
    "profit_factor",
    "sharpe_ratio",
    "sortino_ratio",
    "account_currency"
  ]);
  var STRATEGY_ORDER_FNS = /* @__PURE__ */ new Set([
    "strategy.entry",
    "strategy.order",
    "strategy.exit",
    "strategy.close",
    "strategy.close_all",
    "strategy.cancel",
    "strategy.cancel_all"
  ]);
  var TRADE_FIELDS = [
    "entry_id",
    "entry_price",
    "entry_bar_index",
    "entry_time",
    "entry_comment",
    "exit_id",
    "exit_price",
    "exit_bar_index",
    "exit_time",
    "exit_comment",
    "size",
    "profit",
    "profit_percent",
    "max_drawdown",
    "max_runup",
    "commission",
    "max_adverse_excursion",
    "max_favorable_excursion"
  ];
  function strategyConfig(args, rtConfig) {
    const a = args || {};
    const rc = rtConfig || {};
    const currency = str(a.currency, "");
    return {
      title: str(a.title, "Strategy"),
      // Pine default: "if no specific value is provided in the settings or code,
      // the field is set to 1,000,000" (TradingView, Initial capital)
      initialCapital: Math.max(0, fin(a.initial_capital, 1e6)),
      // currency.NONE ('') selects the symbol's currency
      currency: currency !== "" ? currency : rc.currency !== void 0 && rc.currency !== "" ? String(rc.currency) : "USD",
      qtyType: fin(a.default_qty_type, QTY_TYPE.fixed),
      qtyValue: fin(a.default_qty_value, 1),
      commissionType: fin(a.commission_type, COMM_TYPE.percent),
      commissionValue: Math.max(0, fin(a.commission_value, 0)),
      slippage: Math.max(0, fin(a.slippage, 0)),
      pyramiding: Math.max(0, Math.trunc(fin(a.pyramiding, 0))),
      processOrdersOnClose: bool(a.process_orders_on_close),
      calcOnOrderFills: bool(a.calc_on_order_fills),
      calcOnEveryTick: bool(a.calc_on_every_tick),
      closeEntriesRule: str(a.close_entries_rule, "FIFO").toUpperCase() === "ANY" ? "ANY" : "FIFO",
      marginLong: fin(a.margin_long, NaN),
      marginShort: fin(a.margin_short, NaN),
      riskFreeRate: fin(a.risk_free_rate, 2),
      useBarMagnifier: bool(a.use_bar_magnifier),
      fillOrdersOnStandardOhlc: bool(a.fill_orders_on_standard_ohlc)
    };
  }
  function parseSession(s) {
    const m = /^\s*(\d{1,2}):?(\d{2})\s*-\s*(\d{1,2}):?(\d{2})/.exec(String(s == null ? "" : s));
    if (!m) return null;
    return { start: +m[1] * 60 + +m[2], end: +m[3] * 60 + +m[4] };
  }
  function hitLimit(pts, dir, level) {
    if (typeof level !== "number" || Number.isNaN(level)) return null;
    if (dir > 0) {
      if (pts[0] <= level) return { k: 0, price: pts[0] };
      for (let k = 1; k < pts.length; k++) if (pts[k] <= level) return { k, price: level };
    } else {
      if (pts[0] >= level) return { k: 0, price: pts[0] };
      for (let k = 1; k < pts.length; k++) if (pts[k] >= level) return { k, price: level };
    }
    return null;
  }
  function hitStop(pts, dir, level) {
    if (typeof level !== "number" || Number.isNaN(level)) return null;
    if (dir > 0) {
      if (pts[0] >= level) return { k: 0, price: pts[0] };
      for (let k = 1; k < pts.length; k++) if (pts[k] >= level) return { k, price: level };
    } else {
      if (pts[0] <= level) return { k: 0, price: pts[0] };
      for (let k = 1; k < pts.length; k++) if (pts[k] <= level) return { k, price: level };
    }
    return null;
  }
  function hitTrail(pts, dir, activation, offset, state) {
    let extreme = state.extreme;
    const p0 = pts[0];
    if (dir > 0 ? p0 >= extreme : p0 <= extreme) {
      extreme = p0;
      if (dir > 0 ? extreme >= activation : extreme <= activation) state.active = true;
    } else if (state.active) {
      const level = dir > 0 ? extreme - offset : extreme + offset;
      if (dir > 0 ? p0 <= level : p0 >= level) return { k: 0, price: p0 };
    }
    for (let k = 1; k < pts.length; k++) {
      const p = pts[k];
      if (dir > 0) {
        if (p >= extreme) {
          extreme = p;
          if (extreme >= activation) state.active = true;
          continue;
        }
        if (state.active && p <= extreme - offset) {
          state.extreme = extreme;
          return { k, price: Math.min(extreme - offset, pts[k - 1]) };
        }
      } else {
        if (p <= extreme) {
          extreme = p;
          if (extreme <= activation) state.active = true;
          continue;
        }
        if (state.active && p >= extreme + offset) {
          state.extreme = extreme;
          return { k, price: Math.max(extreme + offset, pts[k - 1]) };
        }
      }
    }
    state.extreme = extreme;
    return null;
  }
  var StrategyState = class {
    constructor(rt, cfg) {
      this.rt = rt;
      this.cfg = strategyConfig(cfg, rt.config);
      this.orders = [];
      this.trades = [];
      this.work = this.freshWork();
      this.saved = clone(this.work);
      this.preview = [];
      this.inRecalc = false;
      const self = this;
      this.slot = {
        kind: "strategy",
        id: "strategy",
        title: this.cfg.title,
        equity: new NumBuf(),
        drawdown: new NumBuf(),
        truncate(i) {
          this.equity.truncate(i);
          this.drawdown.truncate(i);
        },
        get orders() {
          return self.viewOrders();
        },
        get trades() {
          return self.viewTrades();
        },
        get openTrades() {
          return self.viewOpenTrades();
        },
        get summary() {
          return self.summary();
        },
        get intrabar() {
          return self.preview.slice();
        }
      };
    }
    reset() {
      this.orders = [];
      this.trades = [];
      this.work = this.freshWork();
      this.saved = clone(this.work);
      this.preview = [];
      this.inRecalc = false;
      this.slot.equity.truncate(0);
      this.slot.drawdown.truncate(0);
    }
    freshWork() {
      return {
        position: 0,
        avgPrice: NAN,
        entryName: "",
        open: [],
        pending: [],
        exits: [],
        placed: [],
        intraday: [],
        touched: [],
        closed: [],
        fills: [],
        seq: 0,
        tid: 0,
        stats: {
          netprofit: 0,
          grossprofit: 0,
          grossloss: 0,
          closedtrades: 0,
          wintrades: 0,
          losstrades: 0,
          eventrades: 0,
          maxDrawdown: 0,
          maxDrawdownPct: 0,
          maxRunup: 0,
          maxRunupPct: 0,
          peak: NAN,
          trough: NAN,
          prevEquity: NAN,
          retN: 0,
          retMean: NAN,
          retM2: 0,
          dnN: 0,
          dnSum: 0
        },
        equity: NAN,
        openProfit: 0,
        day: NAN,
        dayStartEquity: NAN,
        filledToday: 0,
        halted: false,
        risk: { allowLong: true, allowShort: true, maxLoss: null, maxFilled: null, session: null, maxPos: null }
      };
    }
    // ---------------- lifecycle ----------------
    begin(rt) {
      const w = this.work;
      const i = rt.i;
      const day = rt.barTradingDay();
      if (day !== w.day) {
        w.day = day;
        w.dayStartEquity = Number.isNaN(w.stats.prevEquity) ? this.cfg.initialCapital : w.stats.prevEquity;
        w.filledToday = 0;
        w.halted = false;
      }
      w.fills = [];
      for (const spec of w.exits) this.ensureExitRecords(rt, spec);
      const pts = this.path(i);
      this.runPath(rt, pts, i, rt.bars.time[i], w.pending, w.exits, null);
      this.inRecalc = this.cfg.calcOnOrderFills && w.fills.length > 0;
    }
    // calc_on_order_fills: TradingView recalculates the strategy right after
    // an order fills. The first body execution after the fills IS that
    // recalculation (runProgram then rolls the Pine state back and runs the
    // regular close calculation); its orders are live from the bar's open.
    recalcAfterFills() {
      return this.inRecalc;
    }
    takeIntradayOrders() {
      this.inRecalc = false;
      this.work.intraday = this.work.placed;
      this.work.placed = [];
    }
    end(rt) {
      const w = this.work;
      const i = rt.i;
      const b = rt.bars;
      const T = b.time[i];
      const c = b.close[i];
      const liveExits = w.exits.filter((s) => s.intraday);
      if (w.intraday.length || liveExits.length) {
        this.runPath(rt, this.path(i), i, T, w.intraday, liveExits, null);
        for (const s of liveExits) s.intraday = false;
        for (const rec of w.intraday) if (rec.status === "pending") w.pending.push(rec);
        w.intraday = [];
      }
      if (this.cfg.processOrdersOnClose) {
        this.runPath(rt, [c], i, T, w.placed, w.exits.filter((s) => s.placedBar === i), null);
      }
      if (this.cfg.calcOnEveryTick && !rt.confirmed) {
        this.preview = [];
        const slip = this.slippage();
        for (const rec of w.placed) {
          if (rec.status !== "pending" || rec.type !== "market") continue;
          this.preview.push({
            orderId: rec.id,
            entryId: rec.entryId,
            direction: rec.direction,
            qty: rec.qty,
            fillBar: i,
            fillTime: T,
            fillPrice: rec.direction > 0 ? c + slip : c - slip
          });
        }
      }
      for (const rec of w.placed) if (rec.status === "pending") w.pending.push(rec);
      w.placed = [];
      this.pruneExits();
      const equity = this.equityNow(rt, c);
      w.equity = equity;
      w.openProfit = this.openProfitNow(c);
      for (const t of w.open) if (t.entryBar !== i) this.trackExtremes(t, b.high[i], b.low[i]);
      this.updateStats(equity);
      this.slot.equity.setPad(i, equity);
      this.slot.drawdown.setPad(i, w.stats.peak - equity);
      this.checkRisk(rt, equity);
    }
    commit() {
      const w = this.work;
      for (const rec of w.touched) {
        if (rec.logIdx < 0) {
          rec.logIdx = this.orders.length;
          this.orders.push(rec);
        } else this.orders[logIdxOf(rec)] = rec;
      }
      for (const t of w.closed) this.trades.push(t);
      w.touched = [];
      w.closed = [];
      w.fills = [];
      this.saved = clone(w);
    }
    rollback() {
      this.work = clone(this.saved);
      this.preview = [];
      this.inRecalc = false;
    }
    // checkpoint: logs are shared by reference (append-only between commits,
    // changed records are replaced), the committed working set is never
    // mutated in place — so a snapshot is three references
    snap() {
      return { orders: this.orders.slice(), trades: this.trades.slice(), saved: this.saved };
    }
    restore(s) {
      this.orders = s.orders.slice();
      this.trades = s.trades.slice();
      this.saved = s.saved;
      this.work = clone(this.saved);
      this.preview = [];
      this.inRecalc = false;
    }
    // ---------------- market helpers ----------------
    path(i) {
      const b = this.rt.bars;
      const o = b.open[i], h = b.high[i], l = b.low[i], c = b.close[i];
      return h - o <= o - l ? [o, h, l, c] : [o, l, h, c];
    }
    slippage() {
      const mt = this.rt.config.mintick;
      return this.cfg.slippage * (mt > 0 ? mt : 0.01);
    }
    commission(price, qty) {
      const v = this.cfg.commissionValue;
      switch (this.cfg.commissionType) {
        case COMM_TYPE.cash_per_contract:
          return v * qty;
        case COMM_TYPE.cash_per_order:
          return qty > 0 ? v : 0;
        default:
          return v / 100 * price * qty;
      }
    }
    roundQty(q) {
      if (!(q > 0) || !Number.isFinite(q)) return 0;
      const step = fin(this.rt.config.qtyStep, 1);
      if (!(step > 0)) return q;
      return Math.max(0, Math.floor(q / step + 1e-9) * step);
    }
    openProfitNow(c) {
      let op = 0;
      for (const t of this.work.open) op += (c - t.entryPrice) * t.qty * t.dir - t.commission;
      return op;
    }
    equityNow(rt, c) {
      const w = this.work;
      return this.cfg.initialCapital + w.stats.netprofit + this.openProfitNow(c === void 0 ? rt.bars.close[rt.i] : c);
    }
    trackExtremes(t, high, low) {
      if (high > t.highest) t.highest = high;
      if (low < t.lowest) t.lowest = low;
    }
    excursion(t, qty) {
      const mfe = Math.max(0, (t.dir > 0 ? t.highest - t.entryPrice : t.entryPrice - t.lowest) * qty);
      const mae = Math.min(0, (t.dir > 0 ? t.lowest - t.entryPrice : t.entryPrice - t.highest) * qty);
      return { mfe, mae };
    }
    recomputePosition() {
      const w = this.work;
      let pos = 0, notional = 0, name = "";
      for (const t of w.open) {
        pos += t.dir * t.qty;
        notional += t.entryPrice * t.qty;
        name = t.id;
      }
      w.position = pos;
      w.avgPrice = pos === 0 ? NAN : notional / Math.abs(pos);
      w.entryName = pos === 0 ? "" : name;
    }
    updateStats(equity) {
      const s = this.work.stats;
      s.statBar = this.rt.i;
      if (Number.isNaN(s.peak)) {
        s.peak = equity;
        s.trough = equity;
      }
      if (equity > s.peak) s.peak = equity;
      if (equity < s.trough) s.trough = equity;
      const dd = s.peak - equity;
      if (dd > s.maxDrawdown) s.maxDrawdown = dd;
      if (s.peak > 0 && dd / s.peak * 100 > s.maxDrawdownPct) s.maxDrawdownPct = dd / s.peak * 100;
      const ru = equity - s.trough;
      if (ru > s.maxRunup) s.maxRunup = ru;
      if (s.trough > 0 && ru / s.trough * 100 > s.maxRunupPct) s.maxRunupPct = ru / s.trough * 100;
      const prev = Number.isNaN(s.prevEquity) ? this.cfg.initialCapital : s.prevEquity;
      s.prevEquity = equity;
      const r = prev !== 0 ? equity / prev - 1 : 0;
      const x = r - this.riskFreePerBar();
      s.retN++;
      if (x < 0) {
        s.dnN++;
        s.dnSum += x * x;
      }
      if (Number.isNaN(s.retMean)) {
        s.retMean = x;
        return;
      }
      const d1 = x - s.retMean;
      s.retMean += d1 / s.retN;
      s.retM2 += d1 * (x - s.retMean);
    }
    riskFreePerBar() {
      const sec = periodSeconds(this.rt.config.resolution);
      const perYear = sec > 0 ? 365 * 86400 / sec : 365;
      return Math.pow(1 + this.cfg.riskFreeRate / 100, 1 / perYear) - 1;
    }
    // return statistics including the forming bar's equity: during the body
    // execution the committed statistics stop at the previous close, while
    // strategy.equity is already marked at the current close
    withCurrent(eq2) {
      const s = this.work.stats;
      if (s.statBar === this.rt.i) return s;
      const prev = Number.isNaN(s.prevEquity) ? this.cfg.initialCapital : s.prevEquity;
      const x = (prev !== 0 ? eq2 / prev - 1 : 0) - this.riskFreePerBar();
      const neg = x < 0;
      if (Number.isNaN(s.retMean)) return { retN: 1, retMean: x, retM2: 0, dnN: neg ? 1 : 0, dnSum: neg ? x * x : 0 };
      const n = s.retN + 1, d1 = x - s.retMean, mean = s.retMean + d1 / n;
      return { retN: n, retMean: mean, retM2: s.retM2 + d1 * (x - mean), dnN: s.dnN + (neg ? 1 : 0), dnSum: s.dnSum + (neg ? x * x : 0) };
    }
    sharpeOf(n, mean, m2) {
      if (n < 2) return NAN;
      const sd = Math.sqrt(m2 / (n - 1));
      return sd > 0 ? mean / sd : NAN;
    }
    sortinoOf(mean, dnN, dnSum) {
      if (dnN === 0) return NAN;
      const dd = Math.sqrt(dnSum / dnN);
      return dd > 0 ? mean / dd : NAN;
    }
    // ---------------- order book ----------------
    newRecord(rt, o) {
      const w = this.work;
      const rec = Object.assign({
        seq: ++w.seq,
        id: "",
        entryId: "",
        direction: 1,
        type: "market",
        qty: 0,
        limitPrice: null,
        stopPrice: null,
        placedBar: rt.i,
        placedTime: rt.bars.time[rt.i],
        fillBar: null,
        fillTime: null,
        fillPrice: null,
        commission: null,
        status: "pending",
        comment: "",
        alertMessage: "",
        disableAlert: false,
        ocaName: "",
        ocaType: OCA_TYPE.none,
        kind: "order",
        logIdx: -1
      }, o);
      w.touched.push(rec);
      return rec;
    }
    // register a committed record (logIdx >= 0) that changed during this bar
    // so commit() replaces its version in the log
    touch(rec) {
      const w = this.work;
      if (rec.logIdx >= 0 && !w.touched.includes(rec)) w.touched.push(rec);
    }
    cancelRecord(rec) {
      if (rec.status !== "pending") return;
      rec.status = "cancelled";
      this.touch(rec);
    }
    // is a new order in `dir` allowed right now (risk rules + pyramiding)
    canEnter(rt, dir, isEntry) {
      const w = this.work, k = w.risk;
      if (w.halted) return false;
      if (isEntry) {
        if (dir > 0 && !k.allowLong) return false;
        if (dir < 0 && !k.allowShort) return false;
        if (this.cfg.pyramiding < 1 ? this.openUnits(dir) > EPS2 : this.openCount(dir) + this.pendingCount(dir) >= this.cfg.pyramiding) return false;
      }
      if (k.maxFilled !== null && w.filledToday >= k.maxFilled) return false;
      if (k.session) {
        const p = rt.timeParts(rt.bars.time[rt.i], rt.config.timezone);
        const hm = p.hour * 60 + p.minute;
        const s = k.session;
        const inside = s.start <= s.end ? hm >= s.start && hm < s.end : hm >= s.start || hm < s.end;
        if (!inside) return false;
      }
      return true;
    }
    openUnits(dir) {
      let q = 0;
      for (const t of this.work.open) if (t.dir === dir) q += t.qty;
      return q;
    }
    openCount(dir) {
      let n = 0;
      for (const t of this.work.open) if (t.dir === dir) n++;
      return n;
    }
    pendingCount(dir) {
      let n = 0;
      for (const r of this.work.pending) if (r.status === "pending" && r.kind === "entry" && r.direction === dir) n++;
      return n;
    }
    // cap an entry quantity by strategy.risk.max_position_size; 0 = reject
    capPosition(dir, qty) {
      const max = this.work.risk.maxPos;
      if (max === null) return qty;
      return Math.max(0, Math.min(qty, max - this.openUnits(dir)));
    }
    // default_qty_type sizing at order-generation time (close of this bar)
    orderQty(rt, a) {
      const q = a[2];
      if (typeof q === "number" && Number.isFinite(q) && q > 0) return this.roundQty(q);
      const price = rt.bars.close[rt.i];
      switch (this.cfg.qtyType) {
        case QTY_TYPE.cash:
          return this.roundQty(this.cfg.qtyValue / price);
        case QTY_TYPE.percent_of_equity:
        case QTY_TYPE.percent_of_equity_leverage:
          return this.roundQty(this.equityNow(rt) * (this.cfg.qtyValue / 100) / price);
        default:
          return this.roundQty(this.cfg.qtyValue);
      }
    }
    placeEntry(rt, a, isEntry) {
      const w = this.work;
      const id = str(a[0]);
      if (id === "") return NAN;
      const dir = a[1] === DIR.short || a[1] === "short" ? -1 : a[1] === DIR.long || a[1] === "long" ? 1 : NaN;
      if (Number.isNaN(dir)) throw new Error(`strategy.${isEntry ? "entry" : "order"}(): direction must be strategy.long or strategy.short`);
      if (!this.canEnter(rt, dir, isEntry)) return NAN;
      let qty = this.orderQty(rt, a);
      if (isEntry) {
        qty = this.capPosition(dir, qty);
        if (qty <= 0) return NAN;
      }
      const limit = num3(a[3]), stop = num3(a[4]);
      const hasLimit = !Number.isNaN(limit), hasStop = !Number.isNaN(stop);
      if (hasLimit && hasStop && !(dir > 0 ? stop <= limit : stop >= limit)) {
        throw new Error(`strategy.${isEntry ? "entry" : "order"}(): for a stop-limit order the limit price must be at or ${dir > 0 ? "above" : "below"} the stop price`);
      }
      let same = null;
      for (const list of [w.pending, w.placed, w.intraday]) {
        for (const r of list) if (r.status === "pending" && r.id === id && (r.kind === "entry" || r.kind === "order")) {
          same = r;
          break;
        }
        if (same) break;
      }
      const rec = this.newRecord(rt, {
        id,
        entryId: id,
        direction: dir,
        type: hasLimit && hasStop ? "stoplimit" : hasLimit ? "limit" : hasStop ? "stop" : "market",
        qty,
        limitPrice: hasLimit ? limit : null,
        stopPrice: hasStop ? stop : null,
        comment: str(a[7]),
        alertMessage: str(a[8]),
        disableAlert: bool(a[9]),
        ocaName: str(a[5]),
        ocaType: fin(a[6], OCA_TYPE.none),
        kind: isEntry ? "entry" : "order"
      });
      if (same) {
        Object.assign(same, {
          direction: dir,
          type: rec.type,
          qty,
          limitPrice: rec.limitPrice,
          stopPrice: rec.stopPrice,
          comment: rec.comment,
          alertMessage: rec.alertMessage,
          disableAlert: rec.disableAlert,
          ocaName: rec.ocaName,
          ocaType: rec.ocaType,
          kind: rec.kind
        });
        w.touched.pop();
        if (!w.touched.includes(same)) w.touched.push(same);
        return NAN;
      }
      w.placed.push(rec);
      return NAN;
    }
    entry(rt, a) {
      return this.placeEntry(rt, a, true);
    }
    order(rt, a) {
      return this.placeEntry(rt, a, false);
    }
    // strategy.exit: the specification stays in the working set until the
    // referenced trades close or it is cancelled; it spawns one pending
    // order record per (part, trade) — a profit target (limit) and a loss
    // stop (stop), which form an implicit OCA group
    exit(rt, a) {
      const w = this.work;
      const id = str(a[0]);
      const qty = num3(a[2]), qtyPct = num3(a[3]);
      const profit = num3(a[4]), limit = num3(a[5]), loss = num3(a[6]), stop = num3(a[7]);
      const trailPrice = num3(a[8]), trailPoints = num3(a[9]), trailOffset = num3(a[10]);
      if (!Number.isNaN(qty) && !Number.isNaN(qtyPct)) throw new Error("strategy.exit(): qty and qty_percent are mutually exclusive");
      if (Number.isNaN(profit) && Number.isNaN(limit) && Number.isNaN(loss) && Number.isNaN(stop) && Number.isNaN(trailPrice) && Number.isNaN(trailPoints) && Number.isNaN(trailOffset)) {
        throw new Error("strategy.exit(): at least one of profit, limit, loss, stop, trail_price, trail_points/trail_offset is required");
      }
      if ((!Number.isNaN(trailPrice) || !Number.isNaN(trailPoints)) && Number.isNaN(trailOffset)) {
        throw new Error("strategy.exit(): a trailing stop needs trail_offset together with trail_price or trail_points");
      }
      const fields = {
        from: str(a[1]),
        cancelled: false,
        qty: Number.isNaN(qty) ? null : qty,
        qtyPercent: Number.isNaN(qtyPct) ? null : qtyPct,
        profit,
        limit,
        loss,
        stop,
        trailPrice,
        trailPoints,
        trailOffset,
        comment: str(a[12]),
        alertMessage: str(a[13]),
        disableAlert: bool(a[14]),
        ocaName: str(a[11]),
        intraday: this.inRecalc
      };
      if (this.inRecalc) fields.intraday = true;
      let spec = w.exits.find((s) => s.id === id);
      if (spec) {
        const live = spec.intraday;
        Object.assign(spec, fields);
        spec.intraday = live || this.inRecalc;
        spec.filledQty = 0;
      } else {
        spec = Object.assign({ id, seq: ++w.seq, placedBar: rt.i, placedTime: rt.bars.time[rt.i], filledQty: 0 }, fields);
        w.exits.push(spec);
      }
      this.ensureExitRecords(rt, spec);
      return NAN;
    }
    specTrades(spec) {
      const w = this.work;
      if (spec.from !== "" && this.cfg.closeEntriesRule !== "ANY") return w.open.filter((t) => t.id === spec.from);
      return w.open.slice();
    }
    // the exit levels for one trade: a profit target (limit) and/or a loss
    // stop (stop) and/or a trailing stop
    exitParts(spec, t) {
      const mt = this.rt.config.mintick > 0 ? this.rt.config.mintick : 0.01;
      const parts = [];
      if (!Number.isNaN(spec.limit)) parts.push({ type: "limit", level: spec.limit });
      else if (!Number.isNaN(spec.profit)) parts.push({ type: "limit", level: t.entryPrice + spec.profit * mt * t.dir });
      if (!Number.isNaN(spec.stop)) parts.push({ type: "stop", level: spec.stop });
      else if (!Number.isNaN(spec.loss)) parts.push({ type: "stop", level: t.entryPrice - spec.loss * mt * t.dir });
      if (!Number.isNaN(spec.trailOffset) && (!Number.isNaN(spec.trailPrice) || !Number.isNaN(spec.trailPoints))) {
        const act = !Number.isNaN(spec.trailPrice) ? spec.trailPrice : t.entryPrice + spec.trailPoints * mt * t.dir;
        if (!spec.trailState) spec.trailState = {};
        if (!spec.trailState[t.tid]) spec.trailState[t.tid] = { extreme: t.entryPrice, active: false };
        parts.push({ type: "trail", activation: act, offset: spec.trailOffset * mt, state: spec.trailState[t.tid] });
      }
      return parts;
    }
    exitQtyFor(spec, t) {
      if (spec.qtyPercent !== null) return t.qty * spec.qtyPercent / 100;
      if (spec.qty !== null) return Math.max(0, Math.min(t.qty, spec.qty - spec.filledQty));
      return t.qty;
    }
    ensureExitRecords(rt, spec) {
      if (spec.cancelled) return;
      for (const t of this.specTrades(spec)) {
        for (const part of this.exitParts(spec, t)) {
          if (!spec.recs) spec.recs = {};
          const key = t.tid + ":" + part.type;
          const existing = spec.recs[key];
          if (existing && existing.status === "pending") {
            existing.qty = this.exitQtyFor(spec, t);
            existing.limitPrice = part.type === "limit" ? part.level : existing.limitPrice;
            existing.stopPrice = part.type === "stop" ? part.level : part.type === "trail" ? part.activation : existing.stopPrice;
            this.touch(existing);
            continue;
          }
          spec.recs[key] = this.newRecord(rt, {
            id: spec.id,
            entryId: t.id,
            direction: -t.dir,
            type: part.type === "limit" ? "limit" : "stop",
            qty: this.exitQtyFor(spec, t),
            limitPrice: part.type === "limit" ? part.level : null,
            stopPrice: part.type === "stop" ? part.level : part.type === "trail" ? part.activation : null,
            placedBar: spec.placedBar,
            placedTime: spec.placedTime,
            comment: spec.comment,
            alertMessage: spec.alertMessage,
            disableAlert: spec.disableAlert,
            ocaName: spec.ocaName,
            ocaType: OCA_TYPE.none,
            kind: "exit",
            exitRef: { tid: t.tid, part: part.type }
          });
        }
      }
    }
    cancelSpec(spec) {
      spec.cancelled = true;
      if (spec.recs) for (const k in spec.recs) this.cancelRecord(spec.recs[k]);
    }
    // drop exit specifications whose trades are all closed or that were
    // cancelled; cancel records for trades that no longer exist
    pruneExits() {
      const w = this.work;
      for (const spec of w.exits) {
        if (spec.cancelled) continue;
        const trades = this.specTrades(spec);
        if (trades.length === 0) {
          this.cancelSpec(spec);
          continue;
        }
        if (spec.recs) for (const k in spec.recs) {
          const rec = spec.recs[k];
          if (rec.status === "pending" && !trades.some((t) => t.tid === rec.exitRef.tid)) this.cancelRecord(rec);
        }
      }
      w.exits = w.exits.filter((s) => !s.cancelled);
    }
    closeTrades(rt, a, all) {
      const w = this.work;
      const id = str(a[0]);
      const immediately = bool(a[4], false);
      const comment = str(a[2]), alertMessage = str(a[3]), disableAlert = bool(a[5]);
      const targets = all ? w.open.slice() : w.open.filter((t) => t.id === id);
      if (!all && targets.length === 0) return NAN;
      for (const t of targets) {
        const rec = this.newRecord(rt, {
          id: all ? "close_all" : "close",
          entryId: t.id,
          direction: -t.dir,
          type: "market",
          qty: t.qty,
          comment,
          alertMessage,
          disableAlert,
          kind: "close",
          closeTid: t.tid,
          immediately
        });
        if (immediately) {
          this.fillRecord(rt, rec, this.rt.bars.close[rt.i], rt.i, rt.bars.time[rt.i], [this.rt.bars.close[rt.i]], 0);
        } else {
          w.placed.push(rec);
        }
      }
      return NAN;
    }
    close(rt, a) {
      return this.closeTrades(rt, a, false);
    }
    closeAll(rt, a) {
      return this.closeTrades(rt, a, true);
    }
    cancel(rt, a) {
      const id = str(a[0]);
      for (const rec of this.allPending()) if (rec.id === id) this.cancelRecord(rec);
      for (const spec of this.work.exits) if (spec.id === id) this.cancelSpec(spec);
      return NAN;
    }
    cancelAll(rt) {
      for (const rec of this.allPending()) this.cancelRecord(rec);
      for (const spec of this.work.exits) this.cancelSpec(spec);
      return NAN;
    }
    allPending() {
      const w = this.work, out = [];
      for (const r of w.pending) if (r.status === "pending") out.push(r);
      for (const r of w.placed) if (r.status === "pending") out.push(r);
      for (const r of w.intraday) if (r.status === "pending") out.push(r);
      for (const s of w.exits) if (s.recs) {
        for (const k in s.recs) if (s.recs[k].status === "pending") out.push(s.recs[k]);
      }
      return out;
    }
    // ---------------- risk rules ----------------
    allowEntryIn(rt, a) {
      let d = fin(a[0], DIR.both);
      if (typeof a[0] === "string") {
        const s = a[0].toLowerCase();
        d = s === "short" ? DIR.short : s === "long" ? DIR.long : DIR.both;
      }
      const k = this.work.risk;
      k.allowLong = d === DIR.long || d === DIR.both;
      k.allowShort = d === DIR.short || d === DIR.both;
      return NAN;
    }
    maxIntradayLoss(rt, a) {
      this.work.risk.maxLoss = { value: fin(a[0], NaN), type: fin(a[1], QTY_TYPE.cash), alert: str(a[2]) };
      return NAN;
    }
    maxIntradayFilledOrders(rt, a) {
      this.work.risk.maxFilled = fin(a[0], null);
      return NAN;
    }
    maxIntradayTimePeriod(rt, a) {
      const s = parseSession(a[0]);
      if (!s) throw new Error(`strategy.risk.max_intraday_time_period(): invalid session string "${str(a[0])}" (expected "HHMM-HHMM")`);
      this.work.risk.session = s;
      return NAN;
    }
    maxPositionSize(rt, a) {
      this.work.risk.maxPos = fin(a[0], null);
      return NAN;
    }
    checkRisk(rt, equity) {
      const w = this.work, k = w.risk;
      if (k.maxLoss !== null && !Number.isNaN(k.maxLoss.value) && !Number.isNaN(w.dayStartEquity)) {
        const limit = k.maxLoss.type === QTY_TYPE.percent_of_equity ? Math.abs(w.dayStartEquity) * k.maxLoss.value / 100 : k.maxLoss.value;
        if (limit > 0 && w.dayStartEquity - equity >= limit) this.halt(rt, "max_intraday_loss");
      }
    }
    // cancel pending orders, close open positions on the next open, stop
    // opening new positions until the next trading day
    halt(rt, reason) {
      const w = this.work;
      if (w.halted) return;
      w.halted = true;
      for (const rec of this.allPending()) this.cancelRecord(rec);
      for (const spec of w.exits) this.cancelSpec(spec);
      for (const t of w.open.slice()) {
        const rec = this.newRecord(rt, {
          id: "risk:" + reason,
          entryId: t.id,
          direction: -t.dir,
          type: "market",
          qty: t.qty,
          comment: "risk " + reason,
          kind: "close",
          closeTid: t.tid
        });
        w.pending.push(rec);
      }
    }
    // ---------------- broker emulator ----------------
    triggerOf(rec, pts) {
      const dir = rec.direction;
      switch (rec.type) {
        case "market":
          return { k: 0, price: pts[0] };
        case "limit":
          return hitLimit(pts, dir, rec.limitPrice);
        case "stop":
          return hitStop(pts, dir, rec.stopPrice);
        case "stoplimit": {
          const s = hitStop(pts, dir, rec.stopPrice);
          if (!s) return null;
          if (dir > 0 ? s.price <= rec.limitPrice : s.price >= rec.limitPrice) return s;
          const sub = pts.slice(s.k);
          sub[0] = s.price;
          const l = hitLimit(sub, dir, rec.limitPrice);
          return l ? { k: s.k + l.k, price: l.price } : null;
        }
        default:
          return null;
      }
    }
    // evaluate a set of order records and exit specifications against a bar
    // (or a single close price); fills apply in price-path order
    runPath(rt, pts, i, T, recs, specs, _unused) {
      const w = this.work;
      const cands = [];
      for (const rec of recs) {
        if (rec.status !== "pending") continue;
        const t = this.triggerOf(rec, pts);
        if (t) cands.push({ k: t.k, seq: rec.seq, rec, price: t.price });
      }
      for (const spec of specs) {
        if (spec.cancelled) continue;
        for (const t of this.specTrades(spec)) {
          for (const part of this.exitParts(spec, t)) {
            const dir = -t.dir;
            const hit = part.type === "limit" ? hitLimit(pts, dir, part.level) : part.type === "stop" ? hitStop(pts, dir, part.level) : hitTrail(pts, t.dir, part.activation, part.offset, part.state);
            if (hit) cands.push({ k: hit.k, seq: spec.seq, exit: { spec, t, part }, price: hit.price });
          }
        }
      }
      cands.sort((p, q) => p.k - q.k || p.seq - q.seq);
      for (const c of cands) {
        if (c.rec) {
          if (c.rec.status !== "pending") continue;
          this.fillRecord(rt, c.rec, c.price, i, T, pts, c.k);
        } else {
          const { spec, t, part } = c.exit;
          if (spec.cancelled || t.qty <= EPS2 || !w.open.includes(t)) continue;
          const q = this.exitQtyFor(spec, t);
          if (q <= EPS2) continue;
          const rec = spec.recs ? spec.recs[t.tid + ":" + part.type] : null;
          if (rec && rec.status !== "pending") continue;
          this.fillExit(rt, rec, spec, t, c.price, q, i, T, pts, c.k);
        }
      }
    }
    // close `qty` units of open trade `t` at `price`; returns the closed-trade record
    closeTrade(rt, t, qty, exit, i, T, commission, pts, k) {
      const w = this.work;
      qty = Math.min(qty, t.qty);
      const entryComm = t.commission * (qty / t.qty);
      t.commission -= entryComm;
      if (pts) for (let j = t.entryBar === i && t.entryK !== void 0 ? t.entryK : 0; j <= k; j++) this.trackExtremes(t, pts[j], pts[j]);
      this.trackExtremes(t, exit.price, exit.price);
      const { mfe, mae } = this.excursion(t, qty);
      const profit = (exit.price - t.entryPrice) * qty * t.dir - entryComm - commission;
      const rec = {
        entryId: t.id,
        direction: t.dir,
        qty,
        entryBar: t.entryBar,
        entryTime: t.entryTime,
        entryPrice: t.entryPrice,
        exitId: exit.id,
        exitBar: i,
        exitTime: T,
        exitPrice: exit.price,
        entryComment: t.entryComment,
        exitComment: exit.comment,
        profit,
        profitPercent: t.entryPrice > 0 ? profit / (t.entryPrice * qty) * 100 : NAN,
        commission: entryComm + commission,
        maxDrawdown: mae,
        maxRunup: mfe
      };
      w.closed.push(rec);
      t.qty -= qty;
      if (t.qty <= EPS2) {
        const idx = w.open.indexOf(t);
        if (idx >= 0) w.open.splice(idx, 1);
        this.cancelExitRecordsFor(t.tid);
      }
      this.recomputePosition();
      const s = w.stats;
      s.netprofit += profit;
      if (profit > 0) {
        s.grossprofit += profit;
        s.wintrades++;
      } else if (profit < 0) {
        s.grossloss += profit;
        s.losstrades++;
      } else s.eventrades++;
      s.closedtrades++;
      return rec;
    }
    fillExit(rt, rec, spec, t, price, qty, i, T, pts, k) {
      const w = this.work;
      if (rec && rec.type === "limit") {
      } else {
        const slip = this.slippage();
        price = t.dir > 0 ? price - slip : price + slip;
      }
      const commission = this.commission(price, qty);
      this.closeTrade(rt, t, qty, { id: spec.id, price, comment: spec.comment }, i, T, commission, pts, k);
      spec.filledQty += qty;
      if (rec) {
        rec.status = "filled";
        rec.fillBar = i;
        rec.fillTime = T;
        rec.fillPrice = price;
        rec.qty = qty;
        rec.commission = commission;
        this.touch(rec);
      }
      if (spec.recs) for (const key in spec.recs) {
        const r = spec.recs[key];
        if (r !== rec && r.status === "pending" && r.exitRef.tid === t.tid) this.cancelRecord(r);
      }
      this.alertFill(rt, rec || spec, price, qty, i, T);
    }
    fillRecord(rt, rec, price, i, T, pts, k) {
      const w = this.work;
      const dir = rec.direction;
      const slip = rec.type === "limit" ? 0 : this.slippage();
      price = dir > 0 ? price + slip : price - slip;
      if (rec.kind === "close") {
        const t = w.open.find((x) => x.tid === rec.closeTid);
        if (!t) {
          this.cancelRecord(rec);
          return;
        }
        const q = t.qty;
        const commission2 = this.commission(price, q);
        this.closeTrade(rt, t, q, { id: rec.id, price, comment: rec.comment }, i, T, commission2, pts, k);
        rec.status = "filled";
        rec.fillBar = i;
        rec.fillTime = T;
        rec.fillPrice = price;
        rec.qty = q;
        rec.commission = commission2;
        this.touch(rec);
        this.ocaAfterFill(rec, q);
        this.alertFill(rt, rec, price, q, i, T);
        return;
      }
      let qty = rec.qty;
      if (rec.kind === "entry" && w.position !== 0 && Math.sign(w.position) === -dir) qty += Math.abs(w.position);
      if (qty <= EPS2) {
        this.cancelRecord(rec);
        return;
      }
      const commission = this.commission(price, qty);
      let remaining = qty, closedComm = 0;
      if (w.position !== 0 && Math.sign(w.position) === -dir) {
        while (remaining > EPS2 && w.open.length > 0 && w.open[0].dir === -dir) {
          const t = w.open[0];
          const q = Math.min(remaining, t.qty);
          const c = commission * (q / qty);
          this.closeTrade(rt, t, q, { id: rec.id, price, comment: rec.comment }, i, T, c, pts, k);
          closedComm += c;
          remaining -= q;
        }
      }
      if (remaining > EPS2) {
        w.open.push({
          tid: ++w.tid,
          id: rec.id,
          dir,
          qty: remaining,
          entryPrice: price,
          entryBar: i,
          entryTime: T,
          entryComment: rec.comment,
          commission: commission - closedComm,
          highest: price,
          lowest: price,
          entryK: k
        });
        const nt = w.open[w.open.length - 1];
        if (pts) for (let j = k + 1; j < pts.length; j++) this.trackExtremes(nt, pts[j], pts[j]);
      }
      this.recomputePosition();
      rec.status = "filled";
      rec.fillBar = i;
      rec.fillTime = T;
      rec.fillPrice = price;
      rec.qty = qty;
      rec.commission = commission;
      this.touch(rec);
      this.ocaAfterFill(rec, qty);
      this.alertFill(rt, rec, price, qty, i, T);
      for (const spec of w.exits) this.ensureExitRecords(rt, spec);
    }
    cancelExitRecordsFor(tid) {
      for (const spec of this.work.exits) {
        if (!spec.recs) continue;
        for (const k in spec.recs) {
          const r = spec.recs[k];
          if (r.exitRef.tid === tid && r.status === "pending") this.cancelRecord(r);
        }
      }
    }
    ocaAfterFill(rec, qty) {
      if (!rec.ocaName || rec.ocaType === OCA_TYPE.none) return;
      for (const r of this.allPending()) {
        if (r === rec || r.ocaName !== rec.ocaName || r.status !== "pending") continue;
        if (rec.ocaType === OCA_TYPE.cancel || r.kind === "exit") this.cancelRecord(r);
        else {
          r.qty -= qty;
          if (r.qty <= EPS2) this.cancelRecord(r);
        }
      }
    }
    alertFill(rt, rec, price, qty, i, T) {
      const w = this.work;
      w.filledToday++;
      w.fills.push({ id: rec.id, price, qty, direction: rec.direction, barIndex: i, time: T });
      if (rec.disableAlert) return;
      const msg = typeof rec.alertMessage === "string" ? rec.alertMessage : "";
      if (!msg) return;
      rt.alertEvents.push({
        id: "strategy-fill:" + rec.seq,
        message: expandPlaceholders(msg, rec, price, qty, w.position),
        freq: 2,
        barIndex: i,
        orderId: rec.id,
        kind: "order_fill"
      });
    }
    // ---------------- views ----------------
    publicOrder(rec) {
      return {
        id: rec.id,
        entryId: rec.entryId,
        direction: rec.direction,
        type: rec.type === "stoplimit" ? "stop" : rec.type,
        qty: rec.qty,
        limitPrice: rec.limitPrice,
        stopPrice: rec.stopPrice,
        placedBar: rec.placedBar,
        placedTime: rec.placedTime,
        fillBar: rec.fillBar,
        fillTime: rec.fillTime,
        fillPrice: rec.fillPrice,
        commission: rec.commission,
        status: rec.status,
        comment: rec.comment
      };
    }
    viewOrders() {
      const out = new Array(this.orders.length);
      for (let k = 0; k < out.length; k++) out[k] = this.publicOrder(this.orders[k]);
      for (const rec of this.work.touched) {
        if (rec.logIdx >= 0) out[rec.logIdx] = this.publicOrder(rec);
        else out.push(this.publicOrder(rec));
      }
      return out;
    }
    viewTrades() {
      const w = this.work;
      const out = new Array(this.trades.length + w.closed.length);
      for (let k = 0; k < this.trades.length; k++) out[k] = Object.assign({}, this.trades[k]);
      const base = this.trades.length;
      for (let k = 0; k < w.closed.length; k++) out[base + k] = Object.assign({}, w.closed[k]);
      return out;
    }
    publicOpenTrade(rt, t) {
      const c = rt.bars.close[rt.i];
      const profit = (c - t.entryPrice) * t.qty * t.dir - t.commission;
      const { mfe, mae } = this.excursion(t, t.qty);
      return {
        entryId: t.id,
        direction: t.dir,
        qty: t.qty,
        entryBar: t.entryBar,
        entryTime: t.entryTime,
        entryPrice: t.entryPrice,
        profit,
        profitPercent: t.entryPrice > 0 ? profit / (t.entryPrice * t.qty) * 100 : NAN,
        commission: t.commission,
        maxDrawdown: mae,
        maxRunup: mfe
      };
    }
    viewOpenTrades() {
      const rt = this.rt;
      return this.work.open.map((t) => this.publicOpenTrade(rt, t));
    }
    summary() {
      const w = this.work, s = w.stats, rt = this.rt;
      const eq2 = this.equityNow(rt);
      const peak = Math.max(s.peak, eq2), trough = Math.min(s.trough, eq2);
      return {
        initialCapital: this.cfg.initialCapital,
        netprofit: s.netprofit,
        grossprofit: s.grossprofit,
        grossloss: s.grossloss,
        openprofit: this.openProfitNow(rt.bars.close[rt.i]),
        closedtrades: s.closedtrades,
        opentrades: w.open.length,
        wintrades: s.wintrades,
        losstrades: s.losstrades,
        eventrades: s.eventrades,
        winrate: s.closedtrades > 0 ? s.wintrades / s.closedtrades * 100 : NAN,
        profitFactor: s.grossloss < 0 ? s.grossprofit / -s.grossloss : NAN,
        avgTrade: s.closedtrades > 0 ? s.netprofit / s.closedtrades : NAN,
        maxDrawdown: Math.max(s.maxDrawdown, peak - eq2),
        maxDrawdownPercent: peak > 0 ? Math.max(s.maxDrawdownPct, (peak - eq2) / peak * 100) : NAN,
        maxRunup: Math.max(s.maxRunup, eq2 - trough),
        maxRunupPercent: trough > 0 ? Math.max(s.maxRunupPct, (eq2 - trough) / trough * 100) : NAN,
        sharpe: this.sharpeOf(s.retN, s.retMean, s.retM2),
        sortino: this.sortinoOf(s.retMean, s.dnN, s.dnSum)
      };
    }
    // ---------------- strategy.* variables and trade accessors ----------------
    var(name) {
      const rt = this.rt, w = this.work, s = w.stats;
      switch (name) {
        case "position_size":
          return w.position;
        case "position_avg_price":
          return w.position === 0 ? NAN : w.avgPrice;
        case "position_entry_name":
          return w.position === 0 ? NAN : w.entryName;
        case "opentrades":
          return w.open.length;
        case "closedtrades":
          return s.closedtrades;
        case "equity":
          return this.equityNow(rt);
        case "netprofit":
          return s.netprofit;
        case "grossprofit":
          return s.grossprofit;
        case "grossloss":
          return s.grossloss;
        case "openprofit":
          return this.openProfitNow(rt.bars.close[rt.i]);
        case "initial_capital":
          return this.cfg.initialCapital;
        case "wintrades":
          return s.wintrades;
        case "losstrades":
          return s.losstrades;
        case "eventrades":
          return s.eventrades;
        case "winrate":
          return s.closedtrades > 0 ? s.wintrades / s.closedtrades * 100 : NAN;
        case "avg_trade":
          return s.closedtrades > 0 ? s.netprofit / s.closedtrades : NAN;
        case "avg_winning_trade":
          return s.wintrades > 0 ? s.grossprofit / s.wintrades : NAN;
        case "avg_losing_trade":
          return s.losstrades > 0 ? s.grossloss / s.losstrades : NAN;
        case "profit_factor":
          return s.grossloss < 0 ? s.grossprofit / -s.grossloss : NAN;
        case "sharpe_ratio": {
          const c = this.withCurrent(this.equityNow(rt));
          return this.sharpeOf(c.retN, c.retMean, c.retM2);
        }
        case "sortino_ratio": {
          const c = this.withCurrent(this.equityNow(rt));
          return this.sortinoOf(c.retMean, c.dnN, c.dnSum);
        }
        case "account_currency":
          return this.cfg.currency;
        case "max_drawdown":
          return Math.max(s.maxDrawdown, Math.max(s.peak, this.equityNow(rt)) - this.equityNow(rt));
        case "max_drawdown_percent": {
          const eq2 = this.equityNow(rt), pk = Math.max(s.peak, eq2);
          return pk > 0 ? Math.max(s.maxDrawdownPct, (pk - eq2) / pk * 100) : NAN;
        }
        case "max_runup": {
          const eq2 = this.equityNow(rt);
          return Math.max(s.maxRunup, eq2 - Math.min(s.trough, eq2));
        }
        case "max_runup_percent": {
          const eq2 = this.equityNow(rt), tr = Math.min(s.trough, eq2);
          return tr > 0 ? Math.max(s.maxRunupPct, (eq2 - tr) / tr * 100) : NAN;
        }
        default:
          return NAN;
      }
    }
    // strategy.opentrades.<field>(index) / strategy.closedtrades.<field>(index)
    tradeField(which, field, idx) {
      if (typeof idx !== "number" || Number.isNaN(idx) || idx < 0) return NAN;
      idx = Math.trunc(idx);
      const rt = this.rt;
      if (which === "open") {
        const t2 = this.work.open[idx];
        if (!t2) return NAN;
        const pub = this.publicOpenTrade(rt, t2);
        switch (field) {
          case "entry_id":
            return t2.id;
          case "entry_price":
            return t2.entryPrice;
          case "entry_bar_index":
            return t2.entryBar;
          case "entry_time":
            return t2.entryTime;
          case "entry_comment":
            return t2.entryComment;
          case "size":
            return t2.dir * t2.qty;
          case "profit":
            return pub.profit;
          case "profit_percent":
            return pub.profitPercent;
          case "max_drawdown":
          case "max_adverse_excursion":
            return pub.maxDrawdown;
          case "max_runup":
          case "max_favorable_excursion":
            return pub.maxRunup;
          case "commission":
            return t2.commission;
          default:
            return NAN;
        }
      }
      const n = this.trades.length;
      const t = idx < n ? this.trades[idx] : this.work.closed[idx - n];
      if (!t) return NAN;
      if (field === "size") return t.direction * t.qty;
      const KEYS = { entry_bar_index: "entryBar", exit_bar_index: "exitBar", entry_time: "entryTime", exit_time: "exitTime" };
      const v = t[KEYS[field] || field.replace(/_([a-z])/g, (_, c) => c.toUpperCase())];
      return v === void 0 ? NAN : v;
    }
  };
  function logIdxOf(rec) {
    return rec.logIdx;
  }
  function expandPlaceholders(msg, rec, price, qty, position) {
    return msg.replace(/\{\{strategy\.([\w.]+)\}\}/g, (m, key) => {
      switch (key) {
        case "order.action":
          return rec.direction > 0 ? "buy" : "sell";
        case "order.id":
          return String(rec.id);
        case "order.comment":
          return String(rec.comment || "");
        case "order.contracts":
          return String(qty);
        case "order.price":
        case "order.fill_price":
          return String(price);
        case "order.alert_message":
          return String(rec.alertMessage || "");
        case "position_size":
          return String(position);
        default:
          return m;
      }
    });
  }
  var STRATEGY_IMPLS = {
    "strategy.entry": { site: false, step: (rt, a) => rt.strat.entry(rt, a) },
    "strategy.order": { site: false, step: (rt, a) => rt.strat.order(rt, a) },
    "strategy.exit": { site: false, step: (rt, a) => rt.strat.exit(rt, a) },
    "strategy.close": { site: false, step: (rt, a) => rt.strat.close(rt, a) },
    "strategy.close_all": { site: false, step: (rt, a) => rt.strat.closeAll(rt, a) },
    "strategy.cancel": { site: false, step: (rt, a) => rt.strat.cancel(rt, a) },
    "strategy.cancel_all": { site: false, step: (rt, a) => rt.strat.cancelAll(rt, a) },
    "strategy.risk.allow_entry_in": { site: false, step: (rt, a) => rt.strat.allowEntryIn(rt, a) },
    "strategy.risk.max_intraday_loss": { site: false, step: (rt, a) => rt.strat.maxIntradayLoss(rt, a) },
    "strategy.risk.max_intraday_filled_orders": { site: false, step: (rt, a) => rt.strat.maxIntradayFilledOrders(rt, a) },
    "strategy.risk.max_intraday_time_period": { site: false, step: (rt, a) => rt.strat.maxIntradayTimePeriod(rt, a) },
    "strategy.risk.max_position_size": { site: false, step: (rt, a) => rt.strat.maxPositionSize(rt, a) }
  };
  for (const f of TRADE_FIELDS) {
    STRATEGY_IMPLS["strategy.opentrades." + f] = { site: false, step: (rt, a) => rt.strat.tradeField("open", f, a[0]) };
    STRATEGY_IMPLS["strategy.closedtrades." + f] = { site: false, step: (rt, a) => rt.strat.tradeField("closed", f, a[0]) };
  }

  // pine-engine/src/runtime.js
  Object.assign(IMPLS, STRATEGY_IMPLS);
  var CKPT_NUM_KEYS = [
    "values",
    "colors",
    "topColors",
    "bottomColors",
    "open",
    "high",
    "low",
    "close",
    "wickcolors",
    "bordercolors",
    "equity",
    "drawdown"
  ];
  var CKPT_VAL_KEYS = ["texts", "messages"];
  function prefixCopy(a, n) {
    return a.slice(0, Math.max(n, 8));
  }
  function isGraphObj(v) {
    return v !== null && typeof v === "object" && !(v instanceof Buf) && v.__kind === void 0;
  }
  function graphCopier(memo) {
    const copy = (v) => {
      if (!isGraphObj(v)) return v;
      if (memo.has(v)) return memo.get(v);
      if (Array.isArray(v)) {
        const c = [];
        memo.set(v, c);
        for (let k = 0; k < v.length; k++) c[k] = copy(v[k]);
        return copyTags(v, c);
      }
      if (v instanceof Map) {
        const c = /* @__PURE__ */ new Map();
        memo.set(v, c);
        for (const [k, x] of v) c.set(k, copy(x));
        return c;
      }
      if (v.__t !== void 0) {
        const c = { __t: v.__t };
        memo.set(v, c);
        for (const k in v) c[k] = copy(v[k]);
        return c;
      }
      return copyState(v);
    };
    return copy;
  }
  var nan3 = (v) => typeof v === "number" && Number.isNaN(v);
  function copyJournalEntry(e) {
    if (e.t === "d") return { ...e, obj: { ...e.obj } };
    if (e.fields) return { ...e, fields: { ...e.fields } };
    return { ...e };
  }
  var PARAMS = Object.assign(/* @__PURE__ */ Object.create(null), {
    "plot": ["series", "title", "color", "linewidth", "style", "offset", "join", "editable", "show_last", "display", "precision", "format", "histbase"],
    "plotshape": ["series", "title", "style", "location", "color", "offset", "text", "textcolor", "editable", "size", "show_last", "display"],
    "plotchar": ["series", "title", "char", "location", "color", "offset", "text", "textcolor", "editable", "size", "show_last", "display"],
    "plotcandle": ["open", "high", "low", "close", "title", "color", "wickcolor", "editable", "show_last", "bordercolor", "display", "borderwidth"],
    "plotbar": ["open", "high", "low", "close", "title", "color", "editable", "show_last", "display"],
    "plotarrow": ["series", "title", "color", "offset", "editable", "show_last", "display"],
    "hline": ["price", "title", "color", "linestyle", "linewidth", "editable", "display"],
    "fill": ["plot1", "plot2", "color", "title", "editable", "show_last", "fillgaps", "display", "top_color", "bottom_color", "visible"],
    "bgcolor": ["color", "offset", "editable", "show_last", "title", "display"],
    "barcolor": ["color", "offset", "editable", "show_last", "title", "display"],
    "alertcondition": ["condition", "title", "message"],
    "alert": ["message", "freq"],
    "indicator": ["title", "shorttitle", "overlay", "format", "precision", "linewidth", "max_bars_back", "calc_bars_count"],
    "study": ["title", "shorttitle", "overlay", "format", "precision", "linewidth", "max_bars_back", "calc_bars_count"],
    "strategy": [
      "title",
      "shorttitle",
      "overlay",
      "format",
      "precision",
      "max_bars_back",
      "initial_capital",
      "currency",
      "default_qty_type",
      "default_qty_value",
      "commission_type",
      "commission_value",
      "slippage",
      "pyramiding",
      "process_orders_on_close",
      "calc_on_order_fills",
      "calc_on_every_tick",
      "close_entries_rule",
      "margin_long",
      "margin_short",
      "risk_free_rate",
      "use_bar_magnifier",
      "fill_orders_on_standard_ohlc"
    ],
    "strategy.entry": ["id", "direction", "qty", "limit", "stop", "oca_name", "oca_type", "comment", "alert_message", "disable_alert"],
    "strategy.order": ["id", "direction", "qty", "limit", "stop", "oca_name", "oca_type", "comment", "alert_message", "disable_alert"],
    "strategy.exit": [
      "id",
      "from_entry",
      "qty",
      "qty_percent",
      "profit",
      "limit",
      "loss",
      "stop",
      "trail_price",
      "trail_points",
      "trail_offset",
      "oca_name",
      "comment",
      "alert_message",
      "disable_alert"
    ],
    "strategy.close": ["id", "when", "comment", "alert_message", "immediately", "disable_alert"],
    "strategy.close_all": ["when", "comment", "alert_message", "disable_alert"],
    "strategy.cancel": ["id", "when", "comment", "disable_alert"],
    "strategy.cancel_all": ["when", "comment", "disable_alert"],
    "strategy.risk.allow_entry_in": ["direction"],
    "strategy.risk.max_intraday_loss": ["value", "type", "alert_message"],
    "strategy.risk.max_intraday_filled_orders": ["count", "alert_message"],
    "strategy.risk.max_intraday_time_period": ["session"],
    "strategy.risk.max_position_size": ["contracts"],
    "input.int": ["defval", "title", "minval", "maxval", "step", "options", "inline", "group", "tooltip"],
    "input.float": ["defval", "title", "minval", "maxval", "step", "options", "inline", "group", "tooltip"],
    "input.bool": ["defval", "title", "tooltip", "inline", "group"],
    "input.string": ["defval", "title", "options", "tooltip", "inline", "group"],
    "input.color": ["defval", "title", "tooltip", "inline", "group"],
    "input.source": ["defval", "title", "tooltip", "inline", "group"],
    "input.timeframe": ["defval", "title", "options", "tooltip", "inline", "group"],
    "input.symbol": ["defval", "title", "tooltip", "inline", "group", "confirm", "display"],
    "input.session": ["defval", "title", "tooltip", "inline", "group"],
    "input.text_area": ["defval", "title", "tooltip", "inline", "group"],
    "input.enum": ["defval", "title", "tooltip", "inline", "group"],
    "request.security": ["symbol", "timeframe", "expression", "gaps", "lookahead", "ignore_invalid_symbol", "currency"],
    // round 9 (R2): the intrabar request — one array of values per chart bar
    "request.security_lower_tf": ["symbol", "timeframe", "expression"],
    // round 9 (R4/R5): the fundamentals / economics call forms. gaps and
    // lookahead are accepted and ignored (the values are what the host fed);
    // ignore_invalid_symbol keeps the corpus call sites compiling.
    "request.earnings": ["tickerid", "field", "gaps", "lookahead", "ignore_invalid_symbol"],
    "request.dividends": ["tickerid", "field", "gaps", "lookahead", "ignore_invalid_symbol"],
    "request.splits": ["tickerid", "field", "gaps", "lookahead", "ignore_invalid_symbol"],
    "request.financial": ["symbol", "financial_id", "period", "gaps", "lookahead", "ignore_invalid_symbol"],
    "request.economic": ["country_code", "field", "gaps", "lookahead", "ignore_invalid_symbol"],
    "ticker.new": ["prefix", "ticker", "session", "adjustment"],
    "ticker.modify": ["tickerid", "session", "adjustment", "settlement_as_close"],
    "ticker.renko": ["tickerid", "style", "size"],
    // D3.1 drawing signatures (positional + named)
    "label.new": ["x", "y", "text", "xloc", "yloc", "color", "style", "textcolor", "size", "tooltip", "textalign", "text_font_family"],
    "label.set_xy": ["id", "x", "y"],
    "label.set_x": ["id", "x"],
    "label.set_y": ["id", "y"],
    "label.set_text": ["id", "text"],
    "label.set_color": ["id", "color"],
    "label.set_textcolor": ["id", "color"],
    "label.set_style": ["id", "style"],
    "label.set_size": ["id", "size"],
    "label.set_tooltip": ["id", "tooltip"],
    "label.set_xloc": ["id", "xloc"],
    "label.set_yloc": ["id", "yloc"],
    "line.new": ["x1", "y1", "x2", "y2", "xloc", "extend", "color", "style", "width"],
    "line.set_xy": ["id", "x1", "y1", "x2", "y2"],
    "line.set_first_point": ["id", "x", "y"],
    "line.set_second_point": ["id", "x", "y"],
    "line.set_color": ["id", "color"],
    "line.set_style": ["id", "style"],
    "line.set_width": ["id", "width"],
    "line.set_extend": ["id", "extend"],
    "box.new": ["left", "top", "right", "bottom", "border_color", "border_width", "border_style", "extend", "xloc", "bgcolor", "text", "text_color", "text_size"],
    "box.set_lefttop": ["id", "left", "top"],
    "box.set_rightbottom": ["id", "right", "bottom"],
    "box.set_left": ["id", "left"],
    "box.set_top": ["id", "top"],
    "box.set_right": ["id", "right"],
    "box.set_bottom": ["id", "bottom"],
    "box.set_border_color": ["id", "color"],
    "box.set_bgcolor": ["id", "bgcolor"],
    "linefill.new": ["line1", "line2", "color"],
    "polyline.new": ["points", "curved", "closed", "xloc", "color", "style", "linewidth"],
    "chart.point.new": ["time", "price", "index"],
    "chart.point.from_index": ["index", "price"],
    "chart.point.from_time": ["time", "price"],
    "chart.point.copy": ["from", "x", "y"],
    "matrix.new": ["rows", "columns", "init"],
    "matrix.get": ["id", "row", "column"],
    "matrix.set": ["id", "row", "column", "value"],
    "matrix.row": ["id", "row"],
    "matrix.col": ["id", "column"],
    "matrix.add_row": ["id", "index", "array_id"],
    "matrix.add_col": ["id", "index", "array_id"],
    "matrix.remove_row": ["id", "index"],
    "matrix.remove_col": ["id", "index"],
    // round 6: the complete matrix.* set (canonical names per the reference)
    "matrix.fill": ["id", "value", "from_row", "to_row", "from_column", "to_column"],
    "matrix.reshape": ["id", "rows", "columns"],
    "matrix.sort": ["id", "column", "order"],
    "matrix.submatrix": ["id", "from_row", "to_row", "from_column", "to_column"],
    "matrix.mult": ["id1", "id2", "elementwise"],
    "matrix.pow": ["id", "exponent"],
    "matrix.kron": ["id1", "id2"],
    "matrix.concat": ["id1", "id2"],
    "matrix.diff": ["id1", "id2"],
    "matrix.diag": ["id", "index"],
    "matrix.stdev": ["id", "biased"],
    "matrix.is_symmetric": ["id"],
    "matrix.transpose": ["id"],
    "matrix.reverse": ["id"],
    "ta.pivot_point_levels": ["type", "anchor", "developing"],
    "request.currency_rate": ["from", "to"],
    "table.merge_cells": ["table_id", "start_column", "start_row", "end_column", "end_row"],
    "time": ["timeframe", "session", "bars_back", "timeframe_bars_back"],
    "time_close": ["timeframe", "session", "bars_back", "timeframe_bars_back"],
    "linefill.set_color": ["id", "color"],
    "table.new": ["position", "columns", "rows", "bgcolor", "frame_color", "frame_width", "border_color", "border_width"],
    "table.cell": ["table_id", "column", "row", "text", "width", "height", "text_color", "text_halign", "text_valign", "text_size", "bgcolor", "tooltip"],
    // round 8 (R2): the runtime.* channels take exactly one argument
    "runtime.log": ["message"],
    "runtime.warning": ["message"]
  });
  var IGNORED_PARAMS = Object.assign(/* @__PURE__ */ Object.create(null), {
    "indicator": [
      "timeframe",
      "timeframe_gaps",
      "max_labels_count",
      "max_lines_count",
      "max_boxes_count",
      "max_polylines_count",
      "max_tables_count",
      "explicit_plot_zorder",
      "dynamic_requests",
      "behind_chart",
      "fitmethods",
      "scale",
      "hide_overlay",
      "linked_to"
    ],
    "study": [
      "timeframe",
      "timeframe_gaps",
      "max_labels_count",
      "max_lines_count",
      "max_boxes_count",
      "max_polylines_count",
      "max_tables_count",
      "explicit_plot_zorder",
      "dynamic_requests",
      "behind_chart",
      "fitmethods",
      "scale",
      "hide_overlay",
      "linked_to"
    ],
    "strategy": [
      "timeframe",
      "timeframe_gaps",
      "max_labels_count",
      "max_lines_count",
      "max_boxes_count",
      "max_polylines_count",
      "max_tables_count",
      "explicit_plot_zorder",
      "dynamic_requests",
      "behind_chart",
      "scale",
      "default_qty_value_limit",
      "max_charts_count"
    ],
    "plot": ["explicit_plot_zorder", "force_overlay", "trackprice"],
    "plotshape": ["explicit_plot_zorder", "force_overlay", "trackprice"],
    "plotchar": ["explicit_plot_zorder", "force_overlay", "trackprice"],
    "plotcandle": ["force_overlay", "trackprice"],
    "plotbar": ["force_overlay", "trackprice"],
    "plotarrow": ["force_overlay", "trackprice"],
    "hline": ["force_overlay"],
    "fill": ["force_overlay"],
    "bgcolor": ["force_overlay"],
    "barcolor": ["force_overlay"],
    "alertcondition": ["force_overlay"],
    "request.security": ["currency_adjust", "calc_bars_count"]
  });
  for (const k of ["label.new", "line.new", "box.new", "table.new", "polyline.new", "linefill.new"]) {
    IGNORED_PARAMS[k] = ["force_overlay"];
  }
  for (const k of [
    "input.int",
    "input.float",
    "input.bool",
    "input.string",
    "input.color",
    "input.source",
    "input.timeframe",
    "input.symbol",
    "input.session",
    "input.text_area",
    "input.enum"
  ]) {
    IGNORED_PARAMS[k] = ["display", "active", "confirm", "multiline", "extended_tooltip"];
  }
  function registerSlot(rt, s, make) {
    const key = "s" + s.id;
    let slot = rt.outputSlots[key];
    if (slot === void 0) {
      slot = make();
      slotKey(slot, key);
      rt.outputSlots[key] = slot;
      rt.outputs.push(slot);
    } else if (slot.__hidden) {
      rt.listSlot(slot);
    }
    return slot;
  }
  function slotKey(slot, key) {
    Object.defineProperty(slot, "__key", { value: key, enumerable: false, writable: false, configurable: true });
    Object.defineProperty(slot, "__hidden", { value: false, enumerable: false, writable: true, configurable: true });
    return slot;
  }
  var pnum = (v) => {
    const x = tokNum(v);
    return typeof x === "number" ? x : NaN;
  };
  IMPLS["plot"] = {
    site: true,
    argc: 1,
    step(rt, s, a) {
      const slot = registerSlot(rt, s, () => ({
        kind: "plot",
        id: s.id,
        title: a[1] !== void 0 ? String(a[1]) : "",
        style: a[4] !== void 0 ? a[4] : 0,
        linewidth: a[3] !== void 0 ? a[3] : 1,
        offset: a[5] !== void 0 ? Math.trunc(a[5]) : 0,
        join: a[6] !== void 0 ? a[6] : false,
        editable: a[7] !== void 0 ? a[7] : true,
        show_last: a[8] !== void 0 ? Math.trunc(a[8]) : 0,
        display: a[9] !== void 0 ? a[9] : 5,
        precision: a[10],
        format: a[11],
        histbase: a[12],
        values: new NumBuf(),
        colors: new NumBuf(),
        truncate(i2) {
          this.values.truncate(i2);
          this.colors.truncate(i2);
        }
      }));
      const i = rt.i;
      slot.values.setPad(i, pnum(a[0]));
      slot.colors.setPad(i, typeof a[1] === "object" ? NaN : a[2] !== void 0 && typeof a[2] === "number" ? a[2] : NaN);
      return slot;
    }
  };
  IMPLS["plotshape"] = {
    site: true,
    argc: 1,
    step(rt, s, a) {
      const slot = registerSlot(rt, s, () => ({
        kind: "shape",
        id: s.id,
        title: a[1] !== void 0 ? String(a[1]) : "",
        style: a[2] !== void 0 ? a[2] : 6,
        location: a[3] !== void 0 ? a[3] : 0,
        color: a[4],
        offset: a[5] !== void 0 ? Math.trunc(a[5]) : 0,
        text: a[6],
        textcolor: a[7],
        editable: a[8] !== void 0 ? a[8] : true,
        size: a[9] !== void 0 ? a[9] : 0,
        show_last: a[10] !== void 0 ? Math.trunc(a[10]) : 0,
        display: a[11] !== void 0 ? a[11] : 5,
        values: new NumBuf(),
        colors: new NumBuf(),
        texts: new ValBuf(),
        truncate(i2) {
          this.values.truncate(i2);
          this.colors.truncate(i2);
          this.texts.truncate(i2);
        }
      }));
      const i = rt.i;
      const cond = rt.truthy(a[0]);
      const v0 = pnum(a[0]);
      slot.values.setPad(i, cond && !Number.isNaN(v0) ? v0 : cond ? 1 : NaN);
      slot.colors.setPad(i, a[4] !== void 0 && typeof a[4] === "number" ? a[4] : NaN);
      slot.texts.set(i, a[6] !== void 0 && typeof a[6] === "string" ? a[6] : NA);
      return slot;
    }
  };
  IMPLS["plotchar"] = {
    site: true,
    argc: 1,
    step(rt, s, a) {
      const slot = registerSlot(rt, s, () => ({
        kind: "char",
        id: s.id,
        title: a[1] !== void 0 ? String(a[1]) : "",
        char: a[2] !== void 0 ? String(a[2]).slice(0, 1) : "",
        location: a[3] !== void 0 ? a[3] : 0,
        color: a[4],
        offset: a[5] !== void 0 ? Math.trunc(a[5]) : 0,
        text: a[6],
        textcolor: a[7],
        editable: a[8] !== void 0 ? a[8] : true,
        size: a[9] !== void 0 ? a[9] : 0,
        show_last: a[10] !== void 0 ? Math.trunc(a[10]) : 0,
        display: a[11] !== void 0 ? a[11] : 5,
        values: new NumBuf(),
        colors: new NumBuf(),
        texts: new ValBuf(),
        truncate(i2) {
          this.values.truncate(i2);
          this.colors.truncate(i2);
          this.texts.truncate(i2);
        }
      }));
      const i = rt.i;
      const cond = rt.truthy(a[0]);
      const v0 = pnum(a[0]);
      slot.values.setPad(i, cond && !Number.isNaN(v0) ? v0 : cond ? 1 : NaN);
      slot.colors.setPad(i, a[4] !== void 0 && typeof a[4] === "number" ? a[4] : NaN);
      slot.texts.set(i, a[6] !== void 0 && typeof a[6] === "string" ? a[6] : NA);
      return slot;
    }
  };
  IMPLS["hline"] = {
    site: true,
    argc: 1,
    step(rt, s, a) {
      const slot = registerSlot(rt, s, () => ({
        kind: "hline",
        id: s.id,
        title: a[1] !== void 0 ? String(a[1]) : "",
        value: a[0],
        color: a[2] !== void 0 ? a[2] : 4281743941,
        linestyle: a[3] !== void 0 ? a[3] : 2,
        linewidth: a[4] !== void 0 ? a[4] : 1,
        editable: a[5] !== void 0 ? a[5] : true,
        display: a[6] !== void 0 ? a[6] : 5,
        truncate() {
        }
      }));
      return slot;
    }
  };
  IMPLS["plotcandle"] = {
    site: true,
    argc: 4,
    step(rt, s, a) {
      const slot = registerSlot(rt, s, () => ({
        kind: "candle",
        form: "candle",
        id: s.id,
        title: a[4] !== void 0 ? String(a[4]) : "",
        editable: a[7] !== void 0 ? a[7] : true,
        show_last: a[8] !== void 0 ? Math.trunc(a[8]) : 0,
        display: a[10] !== void 0 ? a[10] : 5,
        borderWidth: a[11] !== void 0 ? a[11] : NaN,
        open: new NumBuf(),
        high: new NumBuf(),
        low: new NumBuf(),
        close: new NumBuf(),
        colors: new NumBuf(),
        wickcolors: new NumBuf(),
        bordercolors: new NumBuf(),
        truncate(i2) {
          this.open.truncate(i2);
          this.high.truncate(i2);
          this.low.truncate(i2);
          this.close.truncate(i2);
          this.colors.truncate(i2);
          this.wickcolors.truncate(i2);
          this.bordercolors.truncate(i2);
        }
      }));
      const i = rt.i;
      const vals = [pnum(a[0]), pnum(a[1]), pnum(a[2]), pnum(a[3])];
      const bad = vals.some((v) => Number.isNaN(v));
      const bufs = [slot.open, slot.high, slot.low, slot.close];
      for (let k = 0; k < 4; k++) bufs[k].setPad(i, bad ? NaN : vals[k]);
      slot.colors.setPad(i, typeof a[5] === "number" ? a[5] : NaN);
      slot.wickcolors.setPad(i, typeof a[6] === "number" ? a[6] : NaN);
      slot.bordercolors.setPad(i, typeof a[9] === "number" ? a[9] : NaN);
      return slot;
    }
  };
  IMPLS["plotbar"] = {
    site: true,
    argc: 4,
    step(rt, s, a) {
      const slot = registerSlot(rt, s, () => ({
        kind: "candle",
        form: "bar",
        id: s.id,
        title: a[4] !== void 0 ? String(a[4]) : "",
        editable: a[6] !== void 0 ? a[6] : true,
        show_last: a[7] !== void 0 ? Math.trunc(a[7]) : 0,
        display: a[8] !== void 0 ? a[8] : 5,
        open: new NumBuf(),
        high: new NumBuf(),
        low: new NumBuf(),
        close: new NumBuf(),
        colors: new NumBuf(),
        truncate(i2) {
          this.open.truncate(i2);
          this.high.truncate(i2);
          this.low.truncate(i2);
          this.close.truncate(i2);
          this.colors.truncate(i2);
        }
      }));
      const i = rt.i;
      const vals = [pnum(a[0]), pnum(a[1]), pnum(a[2]), pnum(a[3])];
      const bad = vals.some((v) => Number.isNaN(v));
      const bufs = [slot.open, slot.high, slot.low, slot.close];
      for (let k = 0; k < 4; k++) bufs[k].setPad(i, bad ? NaN : vals[k]);
      slot.colors.setPad(i, typeof a[4] === "number" ? a[4] : NaN);
      return slot;
    }
  };
  IMPLS["plotarrow"] = {
    site: true,
    argc: 1,
    step(rt, s, a) {
      const slot = registerSlot(rt, s, () => ({
        kind: "arrow",
        id: s.id,
        title: a[1] !== void 0 ? String(a[1]) : "",
        offset: a[3] !== void 0 ? Math.trunc(a[3]) : 0,
        editable: a[4] !== void 0 ? a[4] : true,
        show_last: a[5] !== void 0 ? Math.trunc(a[5]) : 0,
        display: a[6] !== void 0 ? a[6] : 5,
        values: new NumBuf(),
        colors: new NumBuf(),
        truncate(i2) {
          this.values.truncate(i2);
          this.colors.truncate(i2);
        }
      }));
      const i = rt.i;
      slot.values.setPad(i, pnum(a[0]));
      slot.colors.setPad(i, typeof a[2] === "number" ? a[2] : NaN);
      return slot;
    }
  };
  IMPLS["fill"] = {
    site: true,
    argc: 2,
    step(rt, s, a) {
      const pa = a[0], pb = a[1];
      if (!pa || !pb || pa.kind !== "plot" && pa.kind !== "hline" || pb.kind !== "plot" && pb.kind !== "hline") {
        throw new Error("fill() expects two plot/hline handles");
      }
      const slot = registerSlot(rt, s, () => ({
        kind: "fill",
        id: s.id,
        a: pa.id,
        b: pb.id,
        title: a[3] !== void 0 ? String(a[3]) : "",
        editable: a[4] !== void 0 ? a[4] : true,
        show_last: a[5] !== void 0 ? Math.trunc(a[5]) : 0,
        fillgaps: a[6] !== void 0 ? a[6] : false,
        display: a[7] !== void 0 ? a[7] : 5,
        visible: a[10] !== void 0 ? a[10] : true,
        colors: new NumBuf(),
        // single band: `color`, or top_color as its alias
        topColors: new NumBuf(),
        // gradient form (R4)
        bottomColors: new NumBuf(),
        truncate(i2) {
          this.colors.truncate(i2);
          this.topColors.truncate(i2);
          this.bottomColors.truncate(i2);
        }
      }));
      const i = rt.i;
      const band = a[2] !== void 0 && typeof a[2] === "number" ? a[2] : a[8] !== void 0 && typeof a[8] === "number" ? a[8] : NaN;
      slot.colors.setPad(i, band);
      slot.topColors.setPad(i, a[8] !== void 0 && typeof a[8] === "number" ? a[8] : NaN);
      slot.bottomColors.setPad(i, a[9] !== void 0 && typeof a[9] === "number" ? a[9] : NaN);
      return slot;
    }
  };
  IMPLS["bgcolor"] = {
    site: true,
    argc: 1,
    step(rt, s, a) {
      const slot = registerSlot(rt, s, () => ({
        kind: "bgcolor",
        id: s.id,
        offset: a[1] !== void 0 ? Math.trunc(a[1]) : 0,
        title: a[5] !== void 0 ? String(a[5]) : "",
        colors: new NumBuf(),
        truncate(i) {
          this.colors.truncate(i);
        }
      }));
      slot.colors.setPad(rt.i, typeof a[0] === "number" ? a[0] : NaN);
      return slot;
    }
  };
  IMPLS["barcolor"] = {
    site: true,
    argc: 1,
    step(rt, s, a) {
      const slot = registerSlot(rt, s, () => ({
        kind: "barcolor",
        id: s.id,
        offset: a[1] !== void 0 ? Math.trunc(a[1]) : 0,
        title: a[5] !== void 0 ? String(a[5]) : "",
        colors: new NumBuf(),
        truncate(i) {
          this.colors.truncate(i);
        }
      }));
      slot.colors.setPad(rt.i, typeof a[0] === "number" ? a[0] : NaN);
      return slot;
    }
  };
  IMPLS["alertcondition"] = {
    site: true,
    argc: 1,
    step(rt, s, a) {
      const slot = registerSlot(rt, s, () => ({
        kind: "alert",
        id: s.id,
        title: a[1] !== void 0 ? String(a[1]) : "",
        message: a[2] !== void 0 ? String(a[2]) : "",
        values: new NumBuf(),
        truncate(i) {
          this.values.truncate(i);
        }
      }));
      slot.values.setPad(rt.i, rt.truthy(a[0]) ? 1 : NaN);
      return slot;
    }
  };
  var EMPTY_L = /* @__PURE__ */ Object.create(null);
  function secVal(buf, i) {
    if (i < 0 || i >= buf.n) return NaN;
    const v = buf.a[i];
    return v === NA || v === void 0 ? NaN : v;
  }
  function parseResSec(r) {
    const s = String(r == null ? "" : r).trim();
    let m = /^(\d+)S$/i.exec(s);
    if (m) return { kind: "second", period: +m[1], periodSec: +m[1] };
    m = /^(\d+)m$/.exec(s);
    if (m) return { kind: "minute", period: +m[1], periodSec: +m[1] * 60 };
    m = /^(\d+)$/.exec(s);
    if (m) return { kind: "minute", period: +m[1], periodSec: +m[1] * 60 };
    m = /^(\d+)[Hh]$/.exec(s);
    if (m) return { kind: "minute", period: +m[1] * 60, periodSec: +m[1] * 3600 };
    m = /^(\d*)[Dd]$/.exec(s);
    if (m) return { kind: "day", period: m[1] ? +m[1] : 1, periodSec: (m[1] ? +m[1] : 1) * 86400 };
    m = /^(\d*)[Ww]$/.exec(s);
    if (m) return { kind: "week", period: m[1] ? +m[1] : 1, periodSec: (m[1] ? +m[1] : 1) * 604800 };
    m = /^(\d*)M$/.exec(s);
    if (m) return { kind: "month", period: m[1] ? +m[1] : 1, periodSec: (m[1] ? +m[1] : 1) * 2592e3 };
    return null;
  }
  function bucketOf(res, t) {
    if (res.kind === "minute" || res.kind === "second") return Math.floor(t / res.periodSec);
    if (res.kind === "day") return Math.floor(t / 86400);
    if (res.kind === "week") return Math.floor((t + 345600) / 604800);
    const d = new Date(t * 1e3);
    return d.getUTCFullYear() * 12 + d.getUTCMonth();
  }
  function resolveSymbolFeed(rt, symStr, tf, prefix) {
    const provider = rt.config && typeof rt.config.symbolBars === "function" ? rt.config.symbolBars : null;
    if (!provider) return null;
    const feed = provider(symStr, tf);
    if (feed === null || feed === void 0) return null;
    if (!Array.isArray(feed)) {
      throw new Error(`${prefix}: config.symbolBars('${symStr}', '${tf}') must return an array of {time, open, high, low, close, volume} bars`);
    }
    let lastT = -Infinity;
    for (const b of feed) {
      if (!b || typeof b.time !== "number") {
        throw new Error(`${prefix}: config.symbolBars('${symStr}', '${tf}') returned a bar without a numeric time`);
      }
      if (b.time < lastT) {
        throw new Error(`${prefix}: config.symbolBars('${symStr}', '${tf}') returned unsorted bars`);
      }
      lastT = b.time;
    }
    return feed;
  }
  function newSecurityStubRt(rt, sec) {
    const sub = new ScriptRuntime({
      decl: { title: "security" },
      body: [],
      globals: [],
      nGlobals: 0,
      fns: [],
      nSites: 0,
      source: ""
    }, { bars: sec.series, inputs: rt.inputs, config: Object.assign({}, rt.config, { resolution: sec.tf }) });
    sub.parentRt = rt;
    return sub;
  }
  function newSecurityState(rt, s, a) {
    const tf = String(a[1] == null ? "" : a[1]).trim();
    const res = parseResSec(tf);
    if (!res) throw new Error(`request.security: invalid timeframe '${tf}'`);
    const chartRes = parseRes(rt.config.resolution);
    const same = res.kind === chartRes.kind && res.period === chartRes.period;
    const lower = !same && res.periodSec < chartRes.periodSec;
    let symbol = a[0];
    if (symbol === void 0 || symbol === null) symbol = rt.config.tickerid;
    const symStr = String(symbol);
    const isChart = symStr === "" || symStr === String(rt.config.tickerid);
    const sec = {
      res,
      tf,
      symbol: symStr,
      chart: isChart,
      cross: null,
      lower,
      series: new BarSeries(),
      lastBucket: null,
      subRt: null,
      exprC: a[2],
      values: new ValBuf(),
      // expression value per revealed bar index (tuples allowed)
      returns: new ValBuf(),
      // result per main bar index (tuples allowed)
      pending: [],
      // main-bar indices in the forming bucket (lookahead_on)
      lastMain: -1,
      savedLen: -1,
      savedLast: null,
      savedBucket: null,
      savedAppend: false
    };
    if (lower || !isChart) {
      const feed = resolveSymbolFeed(rt, symStr, tf, "request.security");
      if (feed) sec.cross = { feed, applied: 0, savedApplied: 0 };
    }
    sec.subRt = newSecurityStubRt(rt, sec);
    return sec;
  }
  function newLowerTfState(rt, s, a) {
    const tf = String(a[1] == null ? "" : a[1]).trim();
    const res = parseResSec(tf);
    if (!res) throw new Error(`request.security_lower_tf: invalid timeframe '${tf}'`);
    const chartRes = parseRes(rt.config.resolution);
    const same = res.kind === chartRes.kind && res.period === chartRes.period;
    if (same || res.periodSec >= chartRes.periodSec) {
      throw new Error(`request.security_lower_tf: timeframe '${tf}' must be lower than the chart timeframe '${rt.config.resolution}'`);
    }
    let symbol = a[0];
    if (symbol === void 0 || symbol === null) symbol = rt.config.tickerid;
    const symStr = String(symbol);
    const sec = {
      res,
      tf,
      symbol: symStr,
      chart: false,
      cross: null,
      lower: true,
      series: new BarSeries(),
      lastBucket: null,
      subRt: null,
      exprC: a[2],
      values: new ValBuf(),
      // the expression's value per intrabar
      returns: new ValBuf(),
      // the last array returned per main bar (rollback)
      pending: [],
      lastMain: -1,
      savedLen: -1,
      savedLast: null,
      savedBucket: null,
      savedAppend: false
    };
    const feed = resolveSymbolFeed(rt, symStr, tf, "request.security_lower_tf");
    if (feed) sec.cross = { feed, applied: 0, savedApplied: 0 };
    sec.subRt = newSecurityStubRt(rt, sec);
    return sec;
  }
  function securityApply(rt, sec, bar) {
    sec.savedLen = sec.series.length;
    sec.savedLast = sec.savedLen > 0 ? sec.series.barAt(sec.savedLen - 1) : null;
    sec.savedBucket = sec.lastBucket;
    const b = bucketOf(sec.res, bar.time);
    let applied;
    if (sec.lastBucket === null || b > sec.lastBucket) {
      sec.lastBucket = b;
      sec.savedAppend = true;
      sec.series.appendBar({ time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume });
      applied = "append";
    } else {
      sec.savedAppend = false;
      const i = sec.series.length - 1;
      const cur = sec.series.barAt(i);
      const vol = (Number.isNaN(cur.volume) ? 0 : cur.volume) + (Number.isNaN(bar.volume) ? 0 : bar.volume);
      sec.series.updateBar({
        time: cur.time,
        open: cur.open,
        high: Math.max(cur.high, bar.high),
        low: Math.min(cur.low, bar.low),
        close: bar.close,
        volume: vol
      });
      applied = "update";
    }
    return applied;
  }
  function securityApplyCross(rt, sec, i) {
    const chartPeriodSec = parseRes(rt.config.resolution).periodSec;
    const mainClose = rt.bars.time[i] + chartPeriodSec;
    const cross = sec.cross;
    cross.savedApplied = cross.applied;
    const feed = cross.feed;
    let j = cross.applied;
    while (j < feed.length && feed[j].time + sec.res.periodSec <= mainClose) {
      const b = feed[j];
      sec.series.appendBar({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
      j++;
    }
    cross.applied = j;
    return j > cross.savedApplied ? "append" : "update";
  }
  function securityApplyIntrabar(rt, sec, i, reentry) {
    const cross = sec.cross;
    if (!cross) return "update";
    const chartPeriodSec = parseRes(rt.config.resolution).periodSec;
    const mainClose = rt.bars.time[i] + chartPeriodSec;
    if (!reentry) cross.savedApplied = cross.applied;
    const feed = cross.feed;
    let j = cross.applied;
    while (j < feed.length && feed[j].time + sec.res.periodSec <= mainClose) {
      const b = feed[j];
      sec.series.appendBar({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
      j++;
    }
    cross.applied = j;
    if (!reentry) {
      for (let k = cross.savedApplied; k < j; k++) {
        sec.subRt.bars = sec.series;
        sec.subRt.execBar(k);
        sec.values.set(k, typeof sec.exprC === "function" ? sec.exprC(sec.subRt, EMPTY_L) : NaN);
      }
    } else if (j > cross.savedApplied) {
      const h = j - 1;
      sec.subRt.bars = sec.series;
      sec.subRt.execBar(h);
      sec.values.set(h, typeof sec.exprC === "function" ? sec.exprC(sec.subRt, EMPTY_L) : NaN);
    }
    return j > cross.savedApplied ? "append" : "update";
  }
  function securityRollback(rt, sec) {
    const i = rt.lastBar;
    if (sec.lastMain !== i) return;
    if (sec.lower) {
      sec.returns.truncate(i);
      if (sec.pending.length && sec.pending[sec.pending.length - 1] === i) sec.pending.pop();
      return;
    }
    if (sec.cross) {
      if (sec.cross.savedApplied >= 0) {
        sec.series.truncate(sec.cross.savedApplied);
        sec.values.truncate(sec.cross.savedApplied);
        sec.cross.applied = sec.cross.savedApplied;
      }
    } else if (sec.savedLen >= 0) {
      if (sec.savedAppend) {
        sec.series.truncate(sec.savedLen);
        sec.values.truncate(sec.savedLen);
      } else if (sec.savedLast) {
        const h = sec.series.length - 1;
        if (sec.series.barAt(h) && sec.series.barAt(h).time === sec.savedLast.time) sec.series.updateBar(sec.savedLast);
        sec.values.truncate(h);
      }
      sec.lastBucket = sec.savedBucket;
    }
    sec.returns.truncate(i);
    if (sec.pending.length && sec.pending[sec.pending.length - 1] === i) sec.pending.pop();
  }
  IMPLS["request.security"] = {
    site: true,
    argc: 3,
    step(rt, s, a) {
      let sec = rt.securitySites[s.id];
      if (sec === void 0) sec = rt.securitySites[s.id] = newSecurityState(rt, s, a);
      const i = rt.i;
      if (i === sec.lastMain) {
        securityRollback(rt, sec);
      } else if (sec.lastMain !== -1 && i !== sec.lastMain + 1) {
        sec = rt.securitySites[s.id] = newSecurityState(rt, s, a);
      }
      let applied = "update";
      if (sec.chart && !sec.lower) {
        applied = securityApply(rt, sec, rt.bars.barAt(i));
      } else if (sec.cross) {
        applied = sec.lower ? securityApplyIntrabar(rt, sec, i, i === sec.lastMain) : securityApplyCross(rt, sec, i);
      }
      const h = sec.series.length - 1;
      let v = NaN;
      if (sec.lower) {
        v = h >= 0 ? secVal(sec.values, h) : NaN;
      } else if (h >= 0) {
        sec.subRt.bars = sec.series;
        sec.subRt.execBar(h);
        v = typeof sec.exprC === "function" ? sec.exprC(sec.subRt, EMPTY_L) : NaN;
        sec.values.set(h, v);
      }
      const lookaheadOn = a[4] === 2;
      const gapsOn = a[3] === 0;
      let result;
      if (sec.lower) {
        result = v;
      } else if (lookaheadOn) {
        result = v;
        if (sec.pending[sec.pending.length - 1] !== i) sec.pending.push(i);
      } else {
        const j = h - 1;
        result = j >= 0 ? secVal(sec.values, j) : NaN;
      }
      if (gapsOn && applied !== "append") result = NaN;
      sec.returns.set(i, result);
      sec.lastMain = i;
      if (!sec.lower && applied === "append" && h > 0 && sec.pending.length && sec.pending[sec.pending.length - 1] !== i) {
        const finalV = secVal(sec.values, h - 1);
        for (const idx of sec.pending) sec.returns.set(idx, finalV);
        sec.pending = [];
      }
      const out = secVal(sec.returns, i);
      return out === void 0 ? NaN : out;
    }
  };
  IMPLS["request.security_lower_tf"] = {
    site: true,
    argc: 3,
    step(rt, s, a) {
      let sec = rt.securitySites[s.id];
      if (sec === void 0) sec = rt.securitySites[s.id] = newLowerTfState(rt, s, a);
      const i = rt.i;
      if (i === sec.lastMain) {
        securityRollback(rt, sec);
      } else if (sec.lastMain !== -1 && i !== sec.lastMain + 1) {
        sec = rt.securitySites[s.id] = newLowerTfState(rt, s, a);
      }
      securityApplyIntrabar(rt, sec, i, i === sec.lastMain);
      const cross = sec.cross;
      const from = cross ? cross.savedApplied : 0;
      const to = cross ? cross.applied : 0;
      const out = new Array(to - from);
      for (let k = from; k < to; k++) out[k - from] = secVal(sec.values, k);
      sec.returns.set(i, out);
      sec.lastMain = i;
      return out;
    }
  };
  function fundFieldArg(a) {
    const f = a[1];
    return f !== null && typeof f === "object" && typeof f.__fundField === "string" ? f : null;
  }
  function fundGroupCall(group) {
    return {
      site: false,
      argc: 2,
      step: (rt, a) => {
        const tok = fundFieldArg(a);
        if (tok) return rt.fundValue(tok.__fundField, String(tok.key));
        return rt.fundValue(group, a[1] == null ? "" : String(a[1]));
      }
    };
  }
  IMPLS["request.earnings"] = fundGroupCall("earnings");
  IMPLS["request.dividends"] = fundGroupCall("dividends");
  IMPLS["request.splits"] = fundGroupCall("splits");
  IMPLS["request.financial"] = {
    // financial_id is a string; period is "FQ" | "FY" | "TTM" — anything else
    // (an unrecognised period, a missing one) is na, not a throw
    site: false,
    argc: 2,
    step: (rt, a) => {
      const per = a[2] == null ? "" : String(a[2]);
      if (per !== "FQ" && per !== "FY" && per !== "TTM") return NaN;
      return rt.fundValue("financial", a[1] == null ? "" : String(a[1]));
    }
  };
  IMPLS["request.economic"] = {
    site: false,
    argc: 2,
    step: (rt, a) => {
      const eco = rt.config && rt.config.economics;
      const c = eco ? eco[a[0] == null ? "" : String(a[0])] : void 0;
      const v = c ? c[a[1] == null ? "" : String(a[1])] : void 0;
      return typeof v === "number" ? v : NaN;
    }
  };
  IMPLS["alert"] = {
    site: true,
    argc: 1,
    init: () => ({ firedBar: -1 }),
    step(rt, s, a) {
      const freq = a.length > 1 && a[1] !== void 0 ? a[1] : 0;
      const msg = a[0] === void 0 || a[0] === null ? "" : typeof a[0] === "number" && Number.isNaN(a[0]) ? "NaN" : String(a[0]);
      if (freq === 0 && s.st.firedBar === rt.i) return NaN;
      s.st.firedBar = rt.i;
      const slot = registerSlot(rt, s, () => ({
        kind: "alertcall",
        id: s.id,
        title: "",
        freq,
        values: new NumBuf(),
        messages: new ValBuf(),
        truncate(i2) {
          this.values.truncate(i2);
          this.messages.truncate(i2);
        }
      }));
      const i = rt.i;
      slot.values.setPad(i, 1);
      slot.messages.set(i, msg);
      rt.alertEvents.push({ id: s.id, message: msg, freq, barIndex: i });
      return NaN;
    }
  };
  IMPLS["runtime.error"] = {
    site: false,
    step(rt, a) {
      throw new Error(a[0] === void 0 || a[0] === null ? "runtime.error" : String(a[0]));
    }
  };
  IMPLS["runtime.log"] = {
    site: false,
    argc: 1,
    step: (rt, a) => rt.addLog("log", IMPLS["str.tostring"].step(rt, [a[0]]))
  };
  IMPLS["runtime.warning"] = {
    site: false,
    argc: 1,
    step: (rt, a) => rt.addLog("warning", IMPLS["str.tostring"].step(rt, [a[0]]))
  };
  var LOG_LIMIT = 1e3;
  IMPLS["timeframe.in_seconds"] = {
    site: false,
    step(rt, a) {
      const r = parseRes(a[0] !== void 0 && a[0] !== null ? String(a[0]) : rt.config.resolution);
      return r.periodSec;
    }
  };
  IMPLS["timeframe.change"] = {
    site: true,
    argc: 1,
    init: () => ({ lastBucket: null }),
    step(rt, s, a) {
      const tf = String(a[0] == null ? "" : a[0]).trim();
      const res = parseResSec(tf);
      if (!res) throw new Error(`timeframe.change: invalid timeframe '${tf}'`);
      const bucket = bucketOf(res, rt.bars.time[rt.i]);
      const changed = s.st.lastBucket === null || bucket !== s.st.lastBucket;
      s.st.lastBucket = bucket;
      return changed;
    }
  };
  var ScriptRuntime = class {
    constructor(prog, opts = {}) {
      this.prog = prog;
      this.bars = opts.bars;
      this.inputs = Object.assign(/* @__PURE__ */ Object.create(null), opts.inputs || {});
      this.config = Object.assign({
        symbol: "SYMBOL",
        tickerid: "SYMBOL",
        description: "",
        type: "",
        currency: "USD",
        mintick: 0.01,
        timezone: "UTC",
        resolution: "60",
        session: "0000-0000",
        volumePrecision: 0
      }, opts.config || {});
      this.realtime = !!opts.realtime;
      this.parentRt = null;
      const n = prog.nGlobals;
      this.gvals = new Array(n).fill(void 0);
      this.ginit = new Array(n).fill(false);
      this.gCommInit = new Array(n).fill(false);
      this.ghist = new Array(n);
      for (let k = 0; k < n; k++) {
        const g = prog.globals[k];
        this.ghist[k] = g && g.hist ? new ValBuf() : null;
      }
      this.sites = [];
      this.siteIds = [];
      this.fnPath = "";
      this.siteKeys = /* @__PURE__ */ new Map();
      this.nextPseudoSite = (prog.nSites || 0) + 1;
      this.outputs = [];
      this.outputSlots = /* @__PURE__ */ Object.create(null);
      this.securitySites = /* @__PURE__ */ Object.create(null);
      this.histBufs = [];
      this.alertEvents = [];
      this.logRecords = [];
      this.logStart = 0;
      this.logMark = 0;
      this.logStartMark = 0;
      this.inputSpecs = [];
      this.drawings = /* @__PURE__ */ Object.create(null);
      this.varStore = /* @__PURE__ */ new Map();
      this.touchedArrays = /* @__PURE__ */ new Map();
      this.touchedMaps = /* @__PURE__ */ new Map();
      this.touchedVars = /* @__PURE__ */ new Map();
      this.touchedObjs = /* @__PURE__ */ new Map();
      this.lastBar = -1;
      this.i = -1;
      this.barRuns = 0;
      this.isNewBar = false;
      this.confirmed = false;
      this.usesLastBarstate = false;
      this.ranAsLast = false;
      this.copyBufs = false;
      this.cleanTop = -1;
      this.aliasTop = -1;
      this.error = null;
      this.execCount = 0;
      this._tzCache = /* @__PURE__ */ new Map();
      this._partsCache = /* @__PURE__ */ new Map();
      this.ckptEvery = Number(this.config.checkpointEvery) > 0 ? Number(this.config.checkpointEvery) : 32;
      this.ckptKeep = Number(this.config.checkpointKeep) > 0 ? Number(this.config.checkpointKeep) : 8;
      this.ckptMax = Number(this.config.checkpointMax) > 0 ? Number(this.config.checkpointMax) : 2048;
      this.ckpts = [];
      this.strat = null;
      this.initStrategy();
      this.zeroSnap = this.snapRuntime();
    }
    // strategy() scripts carry one StrategyState (broker emulator + order
    // book); its output slot is the first slot of the script
    initStrategy() {
      this.strat = null;
      const d = this.prog.decl;
      if (d && d.strategy) {
        this.strat = new StrategyState(this, d.strategy);
        slotKey(this.strat.slot, "strategy");
        this.outputSlots["strategy"] = this.strat.slot;
        this.outputs.push(this.strat.slot);
      }
    }
    // (re-)enter a slot at the end of the output list: the order a from-scratch
    // run over the current history produces
    listSlot(slot) {
      slot.__hidden = false;
      this.outputs.push(slot);
    }
    stratVar(name) {
      return this.strat ? this.strat.var(name) : NaN;
    }
    // ---------------- driver ----------------
    // exact: the call is a truncate(n) forward step, whose result must equal
    // a from-scratch run over bars 0..i (not the continuation of a live feed)
    execBar(i, exact = false) {
      if (this.error || i < 0) return;
      this.execCount++;
      try {
        this.applyBarRevisions();
        const stepOn = exact && this.usesLastBarstate && i === this.lastBar + 1;
        if (i === this.lastBar) {
          this.rollback();
        } else if (i === this.lastBar + 1 && !stepOn) {
          if (this.lastBar >= 0) {
            this.commit(this.lastBar);
            this.maybeCkpt(this.lastBar);
          }
          this.barRuns = 0;
        } else if (i > this.lastBar || stepOn) {
          const cp = this.findCkpt(i - 1);
          if (cp && (cp.bar >= this.lastBar || this.usesLastBarstate)) {
            this.restoreCkpt(cp);
            this.replayRange(cp.bar + 1, i);
          } else if (cp || this.lastBar < 0 || !this.usesLastBarstate) {
            if (this.lastBar >= 0) {
              this.commit(this.lastBar);
              this.maybeCkpt(this.lastBar);
            }
            this.replayRange(this.lastBar + 1, i);
          } else {
            if (this.ckpts.length) this.rewind();
            else this.reset();
            this.replayRange(0, i);
          }
          this.barRuns = 0;
        } else {
          const cp = this.findCkpt(i - 1);
          if (cp) {
            this.restoreCkpt(cp);
            this.replayRange(cp.bar + 1, i);
          } else {
            if (this.ckpts.length) this.rewind();
            else this.reset();
            this.replayRange(0, i);
          }
          this.barRuns = 0;
        }
        this.lastBar = i;
        this.i = i;
        this.barRuns++;
        this.isNewBar = this.barRuns === 1;
        this.confirmed = i < this.bars.length - 1;
        if (this.usesLastBarstate && this.aliasTop >= i && i >= this.bars.length - 1) this.detachBufs();
        this.runProgram();
      } catch (e) {
        this.error = { message: e && e.message ? e.message : String(e), barIndex: this.i };
        throw e instanceof Error ? e : new Error(String(e));
      }
    }
    // Checkpoints hold zero-copy prefixes of the per-bar buffers and state
    // computed from the bars as they were. A revised bar (BarSeries.takeRevision
    // reports the lowest index) makes every checkpoint at or after it stale.
    applyBarRevisions() {
      const bars = this.bars;
      if (!bars || typeof bars.takeRevision !== "function") return;
      const rev = bars.takeRevision();
      if (rev >= 0 && this.ckpts.length && this.ckpts[this.ckpts.length - 1].bar >= rev) {
        this.ckpts = this.ckpts.filter((c) => c.bar < rev);
      }
    }
    // Back to the state before bar 0, in place: sites, output slots and the
    // security states keep their objects, so checkpoints further on (which
    // reference them) stay restorable. reset() rebuilds those objects instead,
    // which is why it has to drop the checkpoints.
    rewind() {
      const secs = this.securitySites;
      this.securitySites = /* @__PURE__ */ Object.create(null);
      this.restoreRuntime(this.zeroSnap);
      this.securitySites = secs;
      for (const id in secs) this.resetSec(secs[id]);
      this._partsCache.clear();
      this.lastBar = -1;
      this.i = -1;
      this.barRuns = 0;
      this.isNewBar = false;
      this.confirmed = false;
    }
    // a security state back to what newSecurityState() builds, object identity
    // kept: its series, buffers and sub-runtime are restored in place by
    // restoreSec(), which needs them to exist
    resetSec(sec) {
      sec.lastBucket = null;
      sec.lastMain = -1;
      sec.savedLen = -1;
      sec.savedLast = null;
      sec.savedBucket = null;
      sec.savedAppend = false;
      sec.series.truncate(0);
      sec.values.truncate(0);
      sec.returns.truncate(0);
      sec.pending = [];
      if (sec.cross) {
        sec.cross.applied = 0;
        sec.cross.savedApplied = 0;
      }
      sec.subRt.rewind();
    }
    // replay bars [from, to) as committed history, taking checkpoints on the
    // way so the cadence survives truncation
    replayRange(from, to) {
      for (let k = from; k < to; k++) {
        this.lastBar = k;
        this.i = k;
        this.barRuns = 1;
        this.isNewBar = true;
        this.confirmed = k < this.bars.length - 1;
        this.runProgram();
        this.commit(k);
        this.maybeCkpt(k);
      }
    }
    // R2: one runtime.log / runtime.warning record. The record belongs to the
    // bar the MAIN runtime is on (a call inside a request.security expression is
    // attributed to the chart bar that requested it). logRecords keeps the last
    // LOG_LIMIT records as [logStart, length): the oldest one is dropped by
    // moving logStart, never by shifting the array in place — the checkpoints
    // hold that array as a zero-copy prefix (see snapRuntime).
    //
    // A drop made by an execution in progress is that execution's doing, like
    // any other mutation: rollback() brings logStart back to logStartMark, so a
    // tick that re-runs the bar ends with exactly the records of its last
    // execution — capped log or not. Slots below logStartMark were dropped by
    // bars that are final; runProgram() moves the live part into a new array
    // once too many of them pile up (the old one stays with the checkpoints).
    addLog(level, message) {
      let rt = this;
      while (rt.parentRt) rt = rt.parentRt;
      const a = rt.logRecords;
      if (a.length - rt.logStart >= LOG_LIMIT) rt.logStart++;
      a.push({ level, message, bar: rt.i, time: rt.bars.time[rt.i] });
      return NaN;
    }
    runProgram() {
      this.ranAsLast = this.i >= this.bars.length - 1;
      if (this.logStartMark >= LOG_LIMIT / 2) {
        this.logRecords = this.logRecords.slice(this.logStartMark);
        this.logStart -= this.logStartMark;
        this.logStartMark = 0;
      }
      this.logMark = this.logRecords.length;
      this.logStartMark = this.logStart;
      const strat = this.strat;
      if (strat) strat.begin(this);
      this.runBody();
      if (strat && strat.recalcAfterFills()) {
        strat.takeIntradayOrders();
        this.rollback(false);
        this.runBody();
      }
      if (strat) strat.end(this);
    }
    runBody() {
      const L = /* @__PURE__ */ Object.create(null);
      const body = this.prog.body;
      for (let k = 0; k < body.length; k++) body[k](this, L);
    }
    // withStrategy=false rolls back the Pine state only (used by the
    // calc_on_order_fills recalculation, whose fills are final)
    rollback(withStrategy = true) {
      const i = this.lastBar;
      if (withStrategy && this.strat) this.strat.rollback();
      const g = this.prog.globals;
      for (let k = 0; k < g.length; k++) {
        if (g[k].varip) continue;
        if (this.gCommInit[k]) {
          this.gvals[k] = i > 0 && this.ghist[k] ? this.ghist[k].get(i - 1) : void 0;
          this.ginit[k] = true;
        } else {
          this.gvals[k] = void 0;
          this.ginit[k] = false;
        }
      }
      for (const s of this.sites) if (s && s.bar === i) s.softRollback();
      for (const o of this.outputs) o.truncate(i);
      for (let k = 0; k < this.histBufs.length; k++) if (this.histBufs[k]) this.histBufs[k].truncate(i);
      if (this.alertEvents.length) {
        this.alertEvents = this.alertEvents.filter((e) => e.barIndex < i);
      }
      if (this.logRecords.length > this.logMark) this.logRecords.length = this.logMark;
      this.logStart = this.logStartMark;
      this.rollbackDrawings();
      for (const key in this.securitySites) securityRollback(this, this.securitySites[key]);
      for (const [arr, snap] of this.touchedArrays) {
        arr.length = 0;
        for (let k = 0; k < snap.length; k++) arr.push(snap[k]);
        if (arr.__tv) arr.__tv.bar = -1;
      }
      this.touchedArrays.clear();
      for (const [m, snap] of this.touchedMaps) {
        m.clear();
        for (const [k, v] of snap) m.set(k, v);
        if (m.__tv) m.__tv.bar = -1;
      }
      this.touchedMaps.clear();
      for (const [key, saved] of this.touchedVars) {
        if (saved === void 0) this.varStore.delete(key);
        else this.varStore.set(key, saved);
      }
      this.touchedVars.clear();
      for (const [o, snap] of this.touchedObjs) {
        for (const k in snap) o[k] = snap[k];
        if (o.__tv) o.__tv.bar = -1;
      }
      this.touchedObjs.clear();
    }
    commit(j) {
      const g = this.prog.globals;
      for (let k = 0; k < g.length; k++) {
        const h = this.ghist[k];
        if (h) h.set(j, this.gvals[k]);
        this.gCommInit[k] = this.ginit[k];
      }
      this.touchedArrays.clear();
      this.touchedMaps.clear();
      this.touchedVars.clear();
      this.touchedObjs.clear();
      this.commitDrawings();
      if (this.strat) this.strat.commit();
      this.isNewBar = false;
    }
    reset() {
      this.gvals.fill(void 0);
      this.ginit.fill(false);
      this.gCommInit.fill(false);
      for (const h of this.ghist) if (h) h.truncate(0);
      this.sites = [];
      this.fnPath = "";
      this.siteKeys.clear();
      this.nextPseudoSite = (this.prog.nSites || 0) + 1;
      this.outputs = [];
      this.outputSlots = /* @__PURE__ */ Object.create(null);
      this.securitySites = /* @__PURE__ */ Object.create(null);
      this.histBufs = [];
      this.alertEvents = [];
      this.logRecords = [];
      this.logStart = 0;
      this.logMark = 0;
      this.logStartMark = 0;
      this.inputSpecs = [];
      this.varStore.clear();
      this.touchedArrays.clear();
      this.touchedMaps.clear();
      this.touchedVars.clear();
      this.touchedObjs.clear();
      this.drawings = /* @__PURE__ */ Object.create(null);
      this.lastBar = -1;
      this.i = -1;
      this.barRuns = 0;
      this._partsCache.clear();
      this.ckpts.length = 0;
      this.cleanTop = -1;
      this.aliasTop = -1;
      this.initStrategy();
    }
    // ---------------- S8: checkpoints for truncate() ----------------
    // A checkpoint captures the engine state as-of COMMITTED bar k.
    //
    // Zero-copy discipline: the per-bar buffers (plot slots, site bufs,
    // histBufs, ghist, security `returns`) are append-only with an immutable
    // prefix — writes land at indices >= the buffer's length at snapshot
    // time, and same-index rewrites (ticks, loop re-entry) only touch the
    // forming bar, which is one past the snapshot's length. Checkpoints
    // therefore keep REFERENCES to those arrays plus the length; restoring
    // is just re-pointing the buffer and resetting n. In-place mutable
    // state (site `st`, var stores, the security sub-series and its values,
    // alert events, drawings) is deep-copied — it is small.
    //
    // restoreCkpt() writes state back; execBar then replays [k+1, n] —
    // O(K) instead of a full O(N) replay.
    //
    // Round 7, exactness of the restored state against a from-scratch run
    // over bars 0..n (each point was a corpus-observable difference):
    //   * the output list: slots registered after bar k leave it and are
    //     re-listed by the replay in creation order (restoreOutputs);
    //   * drawing handles are immutable {__kind, id} indirections, so a
    //     copied `var line l` keeps pointing at the live drawing;
    //   * object graphs (globals, local vars, request.security values, the
    //     sub-runtime's vars) are copied with ONE memo per snapshot and per
    //     restore: an object reachable from several of them stays one object;
    //   * the security sub-runtime's rollback baselines come back with it
    //     (snapRollback): it is checkpointed in the middle of its forming
    //     HTF bar, and the next main bar starts by rolling that bar back;
    //   * a script that reads barstate.islast / isconfirmed /
    //     islastconfirmedhistory writes other values at a bar that ran as
    //     the last bar than a from-scratch run does: checkpoints taken there
    //     are marked `last` and never used (maybeCkpt / findCkpt), and a
    //     restore copies the buffer prefixes instead of sharing them (putBuf),
    //     and a position reached without a restore gets private copies before
    //     its bar runs as the last one (detachBufs).
    maybeCkpt(k) {
      if ((k + 1) % this.ckptEvery !== 0) return;
      const coarse = (k + 1) % (this.ckptEvery * 8) === 0;
      const last = this.ranAsLast && this.usesLastBarstate;
      if (!last) {
        if (k > this.cleanTop) this.cleanTop = k;
        if (k > this.aliasTop) this.aliasTop = k;
      }
      const at = this.ckpts.findIndex((c) => c.bar === k);
      if (at >= 0) {
        if (last || !this.ckpts[at].last) return;
        this.ckpts[at] = { bar: k, snap: this.snapRuntime(), coarse, last };
        return;
      }
      this.ckpts.push({ bar: k, snap: this.snapRuntime(), coarse, last });
      const n = this.ckpts.length;
      if (n > 1 && this.ckpts[n - 2].bar > k) this.ckpts.sort((a, b) => a.bar - b.bar);
      while (this.ckpts.length > this.ckptMax) {
        const idx = this.ckpts.findIndex((c) => !c.coarse);
        if (idx < 0) {
          this.ckpts.shift();
          continue;
        }
        this.ckpts.splice(idx, 1);
      }
    }
    // the nearest checkpoint at or below maxBar that a replay may start from:
    // one whose bar did not run as the last bar of the series
    findCkpt(maxBar) {
      let best = null;
      for (const c of this.ckpts) {
        if (c.last || c.bar > maxBar) continue;
        if (best === null || c.bar > best.bar) best = c;
      }
      return best;
    }
    restoreCkpt(cp) {
      this.restoreRuntime(cp.snap);
      this.lastBar = cp.bar;
      this.i = cp.bar;
      this.barRuns = 0;
      this.isNewBar = false;
      this.confirmed = true;
    }
    snapRuntime() {
      const n = this.gvals.length;
      const copy = graphCopier(/* @__PURE__ */ new Map());
      const ghist = new Array(n);
      for (let k = 0; k < n; k++) {
        const h = this.ghist[k];
        if (!h) {
          ghist[k] = null;
          continue;
        }
        if (isGraphObj(this.gvals[k])) ghist[k] = { a: h.a.slice(0, h.n).map(copy), n: h.n, obj: true };
        else ghist[k] = { a: h.a, n: h.n };
      }
      let objG = false;
      for (let k = 0; k < n; k++) {
        const v = this.gvals[k];
        if (v !== null && typeof v === "object") {
          objG = true;
          break;
        }
      }
      const sites = this.sites.map((s) => s ? {
        st: copyState(s.st),
        saved: s.saved === null ? null : copyState(s.saved),
        bar: s.bar,
        bufs: s.bufs.map((b) => ({ a: b.a, n: b.n, savedLen: b.savedLen }))
      } : null);
      const histBufs = this.histBufs.map((b) => b ? { a: b.a, n: b.n } : null);
      const outputs = this.snapOutputs();
      const varStore = /* @__PURE__ */ new Map();
      for (const [key, v] of this.varStore) varStore.set(key, copy(v));
      const securitySites = /* @__PURE__ */ Object.create(null);
      for (const id in this.securitySites) securitySites[id] = this.snapSec(this.securitySites[id], copy);
      return {
        objG,
        gvals: objG ? this.gvals.map(copy) : this.gvals.slice(),
        ginit: this.ginit.slice(),
        gCommInit: this.gCommInit.slice(),
        ghist,
        sites,
        histBufs,
        outputs,
        varStore,
        securitySites,
        alertEvents: this.alertEvents.slice(),
        // R2: the log as of the committed bar — a view of the live array (the
        // records before `n` are never rewritten: see addLog), so a replay from
        // here reproduces the records of the bars after it exactly. None before
        // bar 0 (zeroSnap).
        logs: this.logRecords.length > this.logStart ? { a: this.logRecords, start: this.logStart, n: this.logRecords.length } : null,
        drawings: this.snapDrawings(),
        strategy: this.strat ? this.strat.snap() : null
      };
    }
    restoreRuntime(snap) {
      const copy = graphCopier(/* @__PURE__ */ new Map());
      this.copyBufs = this.usesLastBarstate;
      this.aliasTop = this.copyBufs && snap !== this.zeroSnap ? -1 : this.cleanTop;
      this.gvals = snap.objG ? snap.gvals.map(copy) : snap.gvals.slice();
      this.ginit = snap.ginit.slice();
      this.gCommInit = snap.gCommInit.slice();
      for (let k = 0; k < this.ghist.length; k++) {
        const s = snap.ghist[k], h = this.ghist[k];
        if (s && h) {
          if (s.obj) {
            h.a = s.a.map(copy);
            h.n = s.n;
          } else this.putBuf(h, s);
        }
      }
      for (let k = 0; k < snap.sites.length; k++) {
        const ss = snap.sites[k], s = this.sites[k];
        if (!ss || !s) continue;
        s.st = copyState(ss.st);
        s.saved = ss.saved === null ? null : copyState(ss.saved);
        s.bar = ss.bar;
        if (s.bufs.length > ss.bufs.length) s.bufs.length = ss.bufs.length;
        while (s.bufs.length < ss.bufs.length) s.bufs.push(new Buf());
        for (let b = 0; b < ss.bufs.length; b++) {
          const sb = ss.bufs[b], bb = s.bufs[b];
          this.putBuf(bb, sb);
          bb.savedLen = sb.savedLen;
        }
      }
      for (let k = 0; k < snap.histBufs.length; k++) {
        const sb = snap.histBufs[k], b = this.histBufs[k];
        if (sb && b) this.putBuf(b, sb);
      }
      for (let k = snap.histBufs.length; k < this.histBufs.length; k++) {
        const b = this.histBufs[k];
        if (b) b.truncate(0);
      }
      this.restoreOutputs(snap.outputs);
      for (let k = snap.sites.length; k < this.sites.length; k++) {
        const s = this.sites[k];
        if (!s) continue;
        s.st = s.impl.init ? s.impl.init([]) : {};
        s.saved = null;
        s.bar = -1;
        for (const b of s.bufs) b.truncate(0);
      }
      for (const id in this.securitySites) {
        if (!(id in snap.securitySites)) delete this.securitySites[id];
      }
      this.varStore = /* @__PURE__ */ new Map();
      for (const [key, v] of snap.varStore) this.varStore.set(key, copy(v));
      this.alertEvents = snap.alertEvents.slice();
      this.logRecords = snap.logs ? snap.logs.a.slice(snap.logs.start, snap.logs.n) : [];
      this.logStart = 0;
      this.logMark = this.logRecords.length;
      this.logStartMark = 0;
      for (const id in this.securitySites) {
        this.restoreSec(this.securitySites[id], snap.securitySites[id], copy);
      }
      if (snap.drawings) this.restoreDrawings(snap.drawings);
      if (this.strat && snap.strategy) this.strat.restore(snap.strategy);
      this.touchedArrays.clear();
      this.touchedMaps.clear();
      this.touchedVars.clear();
      this.touchedObjs.clear();
    }
    // A checkpoint keeps a REFERENCE to a per-bar buffer plus its length,
    // valid while the prefix below that length is never rewritten with another
    // value. That holds for every value computed from the bars alone, but a
    // script that reads the last-bar barstate flags writes a different value
    // at bar j when j runs as the last bar than a from-scratch run does — and
    // the replay after a restore to an OLDER checkpoint writes into the very
    // arrays the newer checkpoints still reference. For such a script a
    // restore copies the prefix instead of sharing it (copyBufs, set per
    // restore by restoreRuntime; the main runtime's flag covers the security
    // sub-runtimes, restored inside the same call).
    putBuf(buf, s) {
      buf.a = this.copyBufs ? prefixCopy(s.a, s.n) : s.a;
      buf.n = s.n;
    }
    // Private copies of the live per-bar buffer prefixes: from here on no
    // checkpoint references them. A restore gets that for free (putBuf); this
    // is for a position reached WITHOUT one — replayed from bar 0 after
    // rewind(), or run straight on from there — where the live buffers are
    // still the arrays clean checkpoints further on were taken from. A tick, or
    // the bar itself, running as the last bar would otherwise write its
    // last-bar values into their prefixes.
    detachBufs() {
      for (const h of this.ghist) if (h) h.a = prefixCopy(h.a, h.n);
      for (const s of this.sites) {
        if (s) for (const b of s.bufs) b.a = prefixCopy(b.a, b.n);
      }
      for (const b of this.histBufs) if (b) b.a = prefixCopy(b.a, b.n);
      for (const key in this.outputSlots) {
        const o = this.outputSlots[key];
        for (const k of CKPT_NUM_KEYS) if (o[k]) o[k].a = prefixCopy(o[k].a, o[k].n);
        for (const k of CKPT_VAL_KEYS) if (o[k]) o[k].a = prefixCopy(o[k].a, o[k].n);
      }
      for (const id in this.securitySites) {
        const sec = this.securitySites[id];
        sec.values.a = prefixCopy(sec.values.a, sec.values.n);
        sec.returns.a = prefixCopy(sec.returns.a, sec.returns.n);
        if (sec.subRt) sec.subRt.detachBufs();
      }
      this.aliasTop = -1;
    }
    // per-bar output buffers that participate in checkpoints (module const)
    snapSlot(o) {
      const s = {};
      for (const key of CKPT_NUM_KEYS) if (o[key]) s[key] = { a: o[key].a, n: o[key].n };
      for (const key of CKPT_VAL_KEYS) if (o[key]) s[key] = { a: o[key].a, n: o[key].n };
      return s;
    }
    // the output list for a checkpoint: one entry per listed slot, in list
    // order, keyed by the slot's stable key
    snapOutputs() {
      return this.outputs.map((o) => ({ key: o.__key, snap: this.snapSlot(o) }));
    }
    // Puts the output list back to what a from-scratch run over bars 0..k
    // holds: the checkpoint's slots, in its order. Slots registered after the
    // checkpoint's bar (conditional code paths, a drawing kind first used
    // later) do not exist for that run: they leave the list and their buffers
    // are reset; the replay lists them again when their call site runs.
    restoreOutputs(snap) {
      const listed = /* @__PURE__ */ new Set();
      const order = [];
      for (const e of snap) {
        const o = this.outputSlots[e.key];
        if (!o) continue;
        o.__hidden = false;
        this.restoreSlot(o, e.snap);
        order.push(o);
        listed.add(e.key);
      }
      for (const o of this.outputs) {
        if (listed.has(o.__key)) continue;
        o.__hidden = true;
        for (const key of CKPT_NUM_KEYS) if (o[key]) o[key].truncate(0);
        for (const key of CKPT_VAL_KEYS) if (o[key]) o[key].truncate(0);
      }
      this.outputs.length = 0;
      for (const o of order) this.outputs.push(o);
    }
    restoreSlot(o, s) {
      if (!o || !s) return;
      for (const key of CKPT_NUM_KEYS) if (s[key] && o[key]) this.putBuf(o[key], s[key]);
      for (const key of CKPT_VAL_KEYS) if (s[key] && o[key]) this.putBuf(o[key], s[key]);
    }
    snapSec(sec, copy) {
      return {
        lastBucket: sec.lastBucket,
        lastMain: sec.lastMain,
        savedLen: sec.savedLen,
        savedBucket: sec.savedBucket,
        savedAppend: sec.savedAppend,
        savedLast: sec.savedLast ? { ...sec.savedLast } : null,
        // The HTF series and the per-HTF-bar values are mutated in place on
        // the forming bar — copied (small). Of the values only the forming
        // bucket's entry and the closed one before it are ever read after a
        // restore (every later read is of an entry the replay writes first),
        // and those two are copied as object graphs: a tuple of the
        // sub-runtime's `var` collections IS those collections, and they keep
        // growing after the checkpoint. `returns` is read only at the bar that
        // writes it — reference. The cross feed is provider-owned and
        // immutable — shared by reference.
        series: this.snapBarSeries(sec.series),
        values: this.snapSecValues(sec, copy),
        returns: { a: sec.returns.a, n: sec.returns.n },
        pending: sec.pending.slice(),
        cross: sec.cross ? { feed: sec.cross.feed, applied: sec.cross.applied, savedApplied: sec.cross.savedApplied } : null,
        subRt: this.snapSubRt(sec.subRt, copy)
      };
    }
    snapSecValues(sec, copy) {
      const n = sec.values.n;
      const a = sec.values.a.slice(0, n);
      let obj = false;
      for (let idx = n - 2; idx < n; idx++) {
        if (isGraphObj(a[idx])) {
          a[idx] = copy(a[idx]);
          obj = true;
        }
      }
      return { a, n, obj };
    }
    restoreSec(sec, s, copy) {
      if (!sec || !s) return;
      sec.lastBucket = s.lastBucket;
      sec.lastMain = s.lastMain;
      sec.savedLen = s.savedLen;
      sec.savedBucket = s.savedBucket;
      sec.savedAppend = s.savedAppend;
      sec.savedLast = s.savedLast ? { ...s.savedLast } : null;
      this.restoreBarSeries(sec.series, s.series);
      sec.values.a = s.values.a.slice();
      sec.values.n = s.values.n;
      if (s.values.obj) {
        const a = sec.values.a;
        for (let idx = s.values.n - 2; idx < s.values.n; idx++) if (isGraphObj(a[idx])) a[idx] = copy(a[idx]);
      }
      this.putBuf(sec.returns, s.returns);
      sec.pending = s.pending.slice();
      if (sec.cross && s.cross) {
        sec.cross.feed = s.cross.feed;
        sec.cross.applied = s.cross.applied;
        sec.cross.savedApplied = s.cross.savedApplied;
      }
      this.restoreSubRt(sec.subRt, s.subRt, copy);
      sec.subRt.bars = sec.series;
    }
    snapBarSeries(bs) {
      return {
        time: bs.time.slice(),
        open: bs.open.slice(),
        high: bs.high.slice(),
        low: bs.low.slice(),
        close: bs.close.slice(),
        volume: bs.volume.slice(),
        n: bs.n
      };
    }
    restoreBarSeries(bs, s) {
      bs.time = s.time.slice();
      bs.open = s.open.slice();
      bs.high = s.high.slice();
      bs.low = s.low.slice();
      bs.close = s.close.slice();
      bs.volume = s.volume.slice();
      bs.n = s.n;
      bs._retained = s.n;
      bs._base = null;
      bs._revFrom = -1;
    }
    // the security sub-runtime: sites/histBufs/varStore replay the
    // main snapshot logic; its globals are the empty stub program's
    snapSubRt(rt, copy) {
      const snap = {
        i: rt.i,
        lastBar: rt.lastBar,
        barRuns: rt.barRuns,
        isNewBar: rt.isNewBar,
        confirmed: rt.confirmed,
        sites: rt.sites.map((s) => s ? {
          st: copyState(s.st),
          saved: s.saved === null ? null : copyState(s.saved),
          bar: s.bar,
          bufs: s.bufs.map((b) => ({ a: b.a, n: b.n, savedLen: b.savedLen }))
        } : null),
        histBufs: rt.histBufs.map((b) => b ? { a: b.a, n: b.n } : null),
        outputs: rt.snapOutputs(),
        varStore: /* @__PURE__ */ new Map(),
        alertEvents: rt.alertEvents.slice(),
        drawings: this.snapDrawingsOf(rt),
        // mid-bar: the sub-runtime is checkpointed while its HTF bar is still
        // forming, and the next main bar starts with rollback() on it
        rollback: this.snapRollback(rt, copy),
        securitySites: /* @__PURE__ */ Object.create(null)
      };
      for (const [key, v] of rt.varStore) snap.varStore.set(key, copy(v));
      for (const id in rt.securitySites) snap.securitySites[id] = this.snapSec(rt.securitySites[id], copy);
      return snap;
    }
    // What rollback() consumes: the pre-bar state of the local vars and the
    // collections touched on the forming bar, and the drawing journal. Empty
    // for the main runtime at its checkpoint points (taken after commit(),
    // which clears all of it). A security sub-runtime is checkpointed in the
    // middle of its forming HTF bar — every main bar re-executes that bar
    // from its pre-bar state — so without these baselines the first replayed
    // bar would apply the bar's effects a second time (round 7). The keys of
    // the collection maps are the collections themselves: they go through the
    // same memo as the values, so a baseline belongs to the restored copy of
    // the collection it was taken for.
    snapRollback(rt, copy) {
      const snap = { vars: [], arrays: [], maps: [], objs: [] };
      for (const [key, saved] of rt.touchedVars) snap.vars.push([key, saved === void 0 ? void 0 : copy(saved)]);
      for (const [arr, saved] of rt.touchedArrays) snap.arrays.push([copy(arr), saved.map(copy)]);
      for (const [m, saved] of rt.touchedMaps) snap.maps.push([copy(m), [...saved].map(([k, v]) => [copy(k), copy(v)])]);
      for (const [o, saved] of rt.touchedObjs) snap.objs.push([copy(o), copy(saved)]);
      return snap;
    }
    restoreRollback(rt, snap, copy) {
      rt.touchedVars.clear();
      for (const [key, saved] of snap.vars) rt.touchedVars.set(key, saved === void 0 ? void 0 : copy(saved));
      rt.touchedArrays.clear();
      for (const [arr, saved] of snap.arrays) rt.touchedArrays.set(copy(arr), saved.map(copy));
      rt.touchedMaps.clear();
      for (const [m, saved] of snap.maps) rt.touchedMaps.set(copy(m), new Map(saved.map(([k, v]) => [copy(k), copy(v)])));
      rt.touchedObjs.clear();
      for (const [o, saved] of snap.objs) rt.touchedObjs.set(copy(o), copy(saved));
    }
    restoreSubRt(rt, snap, copy) {
      rt.i = snap.i;
      rt.lastBar = snap.lastBar;
      rt.barRuns = snap.barRuns;
      rt.isNewBar = snap.isNewBar;
      rt.confirmed = snap.confirmed;
      for (let k = 0; k < snap.sites.length; k++) {
        const ss = snap.sites[k], s = rt.sites[k];
        if (!ss || !s) continue;
        s.st = copyState(ss.st);
        s.saved = ss.saved === null ? null : copyState(ss.saved);
        s.bar = ss.bar;
        if (s.bufs.length > ss.bufs.length) s.bufs.length = ss.bufs.length;
        while (s.bufs.length < ss.bufs.length) s.bufs.push(new Buf());
        for (let b = 0; b < ss.bufs.length; b++) {
          const sb = ss.bufs[b], bb = s.bufs[b];
          this.putBuf(bb, sb);
          bb.savedLen = sb.savedLen;
        }
      }
      for (let k = 0; k < snap.histBufs.length; k++) {
        const sb = snap.histBufs[k], b = rt.histBufs[k];
        if (sb && b) this.putBuf(b, sb);
      }
      for (let k = snap.histBufs.length; k < rt.histBufs.length; k++) {
        const b = rt.histBufs[k];
        if (b) b.truncate(0);
      }
      rt.restoreOutputs(snap.outputs);
      for (let k = snap.sites.length; k < rt.sites.length; k++) {
        const s = rt.sites[k];
        if (!s) continue;
        s.st = s.impl.init ? s.impl.init([]) : {};
        s.saved = null;
        s.bar = -1;
        for (const b of s.bufs) b.truncate(0);
      }
      for (const id in rt.securitySites) {
        if (!(id in snap.securitySites)) delete rt.securitySites[id];
      }
      rt.varStore = /* @__PURE__ */ new Map();
      for (const [key, v] of snap.varStore) rt.varStore.set(key, copy(v));
      rt.alertEvents = snap.alertEvents.slice();
      if (snap.drawings) rt.restoreDrawings(snap.drawings);
      this.restoreRollback(rt, snap.rollback, copy);
      for (const id in snap.securitySites) this.restoreSec(rt.securitySites[id], snap.securitySites[id], copy);
    }
    // ---------------- globals ----------------
    gv(k) {
      return this.gvals[k];
    }
    // global read from a request.security sub-runtime: resolves against the
    // parent (main) context, where input-derived globals hold their values
    secGV(k) {
      return this.parentRt ? this.parentRt.gvals[k] : this.gvals[k];
    }
    gisInit(k) {
      return this.ginit[k];
    }
    gset(k, v) {
      this.gvals[k] = v;
      this.ginit[k] = true;
    }
    gsetInit(k, v) {
      if (!this.ginit[k]) {
        this.gvals[k] = v;
        this.ginit[k] = true;
      }
    }
    gget(k, off) {
      if (off === 0) return this.gvals[k];
      const h = this.ghist[k];
      if (!h) return NaN;
      const v = h.get(this.i - off);
      return v === void 0 || v === NA ? NaN : v;
    }
    // ---------------- series history on expressions/locals (D1.10/D2.1) ------
    // Buffers are keyed by compile-assigned site ids and indexed by bar index;
    // setPad fills skipped bars with NaN. Rollback truncates to the forming
    // bar so a re-run overwrites deterministically.
    histWrite(id, v) {
      let b = this.histBufs[id];
      if (b === void 0) b = this.histBufs[id] = new NumBuf();
      b.setPad(this.i, typeof v === "number" ? v : NaN);
    }
    histRead(id, off) {
      const b = this.histBufs[id];
      return b === void 0 ? NaN : b.get(this.i - off);
    }
    histRecord(id, v, off) {
      let b = this.histBufs[id];
      if (b === void 0) b = this.histBufs[id] = new NumBuf();
      const i = this.i;
      b.setPad(i, typeof v === "number" ? v : NaN);
      const j = i - off;
      return j >= 0 && j < b.n ? b.a[j] : NaN;
    }
    // local `var` storage with rollback snapshots
    vvGet(key) {
      const v = this.varStore.get(key);
      return v === void 0 || v === NA ? NaN : v;
    }
    vvHas(key) {
      return this.varStore.has(key);
    }
    vvSet(key, v, isVarip) {
      if (!isVarip && !this.touchedVars.has(key)) {
        this.touchedVars.set(key, this.varStore.has(key) ? this.varStore.get(key) : void 0);
      }
      this.varStore.set(key, v);
    }
    // ---------------- dispatch ----------------
    call(name, siteId, args) {
      if (name.charCodeAt(0) === 105 && name.startsWith("input.")) return this.inputValue(name, siteId, args);
      const impl = IMPLS[name];
      if (impl === void 0) throw new Error(`Unknown function: '${name}'`);
      if (impl.site === false) return impl.step(this, args, siteId);
      let slot = siteId;
      if (this.fnPath !== "") {
        const key = this.fnPath + "#" + siteId;
        const mapped = this.siteKeys.get(key);
        if (mapped === void 0) {
          slot = this.nextPseudoSite++;
          this.siteKeys.set(key, slot);
        } else {
          slot = mapped;
        }
      }
      let s = this.sites[slot];
      if (s === void 0) s = this.sites[slot] = new Site(impl, args);
      s.id = slot;
      s.enter(this.i);
      return impl.step(this, s, args);
    }
    callUser(fnIdx, args, callSite) {
      const prev = this.fnPath;
      const tag2 = callSite === void 0 ? "m" + fnIdx : String(callSite);
      this.fnPath = prev === "" ? "f" + tag2 : prev + "." + tag2;
      try {
        return this.prog.fns[fnIdx].invoke(this, args);
      } finally {
        this.fnPath = prev;
      }
    }
    callMethod(obj, name, args) {
      if (obj !== null && obj !== void 0 && typeof obj === "object" && !Array.isArray(obj)) {
        const tag2 = obj.__t !== void 0 ? obj.__t : obj.__kind;
        if (tag2 !== void 0) {
          const key = tag2 + "." + name;
          const meth = this.prog.methods ? this.prog.methods.get(key) : void 0;
          if (meth) return this.callUser(meth.fnIdx, [obj].concat(args));
          let prt = this.parentRt;
          while (prt) {
            const m2 = prt.prog.methods ? prt.prog.methods.get(key) : void 0;
            if (m2) return prt.callUser(m2.fnIdx, [obj].concat(args));
            prt = prt.parentRt;
          }
        }
      } else if (Array.isArray(obj)) {
        const list = this.prog.arrayMethods ? this.prog.arrayMethods.get(name) : void 0;
        if (list && list.length) {
          const elem = obj.length ? arrayElemTag(obj[0]) : null;
          let hit = null;
          for (const e of list) {
            if (e.elem === "*") {
              if (!hit) hit = e;
            } else if (e.elem === elem) {
              hit = e;
              break;
            }
          }
          if (hit) return this.callUser(hit.fnIdx, [obj].concat(args));
          let prt = this.parentRt;
          while (prt) {
            const l2 = prt.prog.arrayMethods ? prt.prog.arrayMethods.get(name) : void 0;
            if (l2) {
              for (const e of l2) {
                if (e.elem === elem || e.elem === "*") return prt.callUser(e.fnIdx, [obj].concat(args));
              }
            }
            prt = prt.parentRt;
          }
        }
      }
      if (Array.isArray(obj)) {
        const mm = matrixMethod(obj, name, args);
        if (mm) return mm[0](this, obj, mm[1]);
      }
      if (obj instanceof Map && IMPLS["map." + name] !== void 0) {
        return this.call("map." + name, -1, [obj].concat(args));
      }
      const m = METHODS[name];
      if (m === void 0) {
        throw new Error(`Unknown method '.${name}()' for value of type ${typeName2(obj)}`);
      }
      return m(this, obj, args);
    }
    // ---------------- inputs ----------------
    inputValue(name, siteId, args) {
      let spec = this.inputSpecs[siteId];
      if (spec === void 0) {
        const kind = name.slice(6);
        const isStringKind = kind === "string" || kind === "timeframe" || kind === "symbol" || kind === "session" || kind === "text_area" || kind === "enum";
        spec = {
          id: siteId,
          kind,
          defval: args[0],
          title: args[1] !== void 0 && args[1] !== "" ? String(args[1]) : null,
          minval: isStringKind ? void 0 : args[2],
          maxval: isStringKind ? void 0 : args[3],
          step: isStringKind ? void 0 : args[4],
          options: isStringKind ? args[2] : args[5],
          multiline: kind === "text_area" ? true : void 0
          // R10
        };
        spec.key = spec.title || "__input_" + siteId;
        this.inputSpecs[siteId] = spec;
      }
      const provided = this.inputs[spec.key];
      if (name === "input.source") {
        const src = typeof provided === "string" ? provided : typeof spec.defval === "string" ? spec.defval : "close";
        return this.src(src, 0);
      }
      if (provided === void 0) return spec.defval;
      switch (spec.kind) {
        case "int":
          return typeof provided === "number" ? Math.trunc(provided) : spec.defval;
        case "float":
          return typeof provided === "number" ? provided : spec.defval;
        case "bool":
          return typeof provided === "boolean" ? provided : !!provided;
        default:
          return provided;
      }
    }
    inputSpecList() {
      const out = [];
      for (const s of this.inputSpecs) if (s) out.push(s);
      return out;
    }
    // ---------------- built-in series / scalars ----------------
    // Round 9 (R3): open_interest is a host-fed chart-bar series —
    // config.openInterest[i] by bar index (a missing, non-numeric or past-the-
    // end element is na, no interpolation). Like close: history reads
    // (open_interest[1]) shift the index, arithmetic and na() work, and a
    // sub-runtime (request.security) reads it on its own timeline.
    src(name, offset) {
      if (name === "open_interest") {
        const oi = this.config && this.config.openInterest;
        const v = Array.isArray(oi) ? oi[this.i - offset] : void 0;
        return typeof v === "number" ? v : NaN;
      }
      return this.bars.src(name, this.i, offset);
    }
    barstate(k) {
      switch (k) {
        case "isfirst":
          return this.i === 0;
        // the three last-bar flags: their value at a bar that ran as the last
        // bar differs from a from-scratch run over a longer history, which
        // executes that bar as a historical one. Checkpoints taken there are
        // marked (maybeCkpt) once the script has read one of them.
        case "islast":
          this.usesLastBarstate = true;
          return this.i >= this.bars.length - 1;
        // S1: true only on the final historical bar — the last bar of the
        // loaded history when the engine runs without a live feed; false on
        // every earlier bar and on every bar while realtime. Moves by itself
        // when a new bar is appended (i === length - 1 is recomputed).
        case "islastconfirmedhistory":
          this.usesLastBarstate = true;
          return !this.realtime && this.i === this.bars.length - 1;
        case "isnew":
          return this.isNewBar;
        case "isrealtime":
          return this.realtime;
        case "ishistory":
          return !this.realtime;
        case "isconfirmed":
          this.usesLastBarstate = true;
          return this.confirmed;
        case "isbarstate":
          return true;
        default:
          throw new Error("Unknown barstate member: " + k);
      }
    }
    // S4 + round 8 (R3): chart.* viewport values. The host feeds
    // config.chart = { leftVisibleBarTime, rightVisibleBarTime } (unix
    // milliseconds); config.visibleRange = {from, to} (bar.time units) is the
    // older feed. Unset means na — nothing is invented. The config is read on
    // every execution, so a changed range plus a tick re-runs the bar on it.
    chartValue(key) {
      switch (key) {
        case "left_visible_bar_time": {
          const c = this.config.chart;
          if (c && typeof c.leftVisibleBarTime === "number") return c.leftVisibleBarTime;
          const r = this.config.visibleRange;
          return r && r.from !== void 0 ? r.from : NaN;
        }
        case "right_visible_bar_time": {
          const c = this.config.chart;
          if (c && typeof c.rightVisibleBarTime === "number") return c.rightVisibleBarTime;
          const r = this.config.visibleRange;
          return r && r.to !== void 0 ? r.to : NaN;
        }
        case "bg_color": {
          const v = this.config.backgroundColor;
          return v === void 0 ? NaN : v;
        }
        case "fg_color": {
          const v = this.config.foregroundColor;
          return v === void 0 ? NaN : v;
        }
        default:
          throw new Error("Unknown chart member: " + key);
      }
    }
    configValue(key) {
      if (key in this.config) return this.config[key];
      switch (key) {
        case "ticker": {
          const t = String(this.config.tickerid || "");
          const idx = t.lastIndexOf(":");
          return idx >= 0 ? t.slice(idx + 1) : t;
        }
        case "prefix": {
          const t = String(this.config.tickerid || "");
          const idx = t.lastIndexOf(":");
          return idx >= 0 ? t.slice(0, idx) : "";
        }
        // volume classification the data vendor reports — na unless the host
        // injects it (never guessed)
        case "volumetype": {
          const v = this.config.volumetype;
          return v === void 0 ? NaN : v;
        }
        // analyst price-target fields (price bounds + date, unix seconds) —
        // host-injected via config.targetPriceHigh/Low/Date, na when unset;
        // never invented
        case "target_price_date": {
          const v = this.config.targetPriceDate;
          return v === void 0 ? NaN : v;
        }
        case "target_price_high": {
          const v = this.config.targetPriceHigh;
          return v === void 0 ? NaN : v;
        }
        case "target_price_low": {
          const v = this.config.targetPriceLow;
          return v === void 0 ? NaN : v;
        }
        case "target_price_average": {
          const v = this.config.targetPriceAverage;
          return v === void 0 ? NaN : v;
        }
        default:
          throw new Error("Unknown syminfo member: " + key);
      }
    }
    // Fundamentals injection point (R11): request.earnings.* and friends have
    // no feed in this engine. The host can supply values via
    // config.fundamentals = { earnings: { morning: 1.2, ... } }; anything not
    // provided is na (NaN), never a made-up 0.
    fundValue(group, field) {
      const f = this.config && this.config.fundamentals;
      const g = f ? f[group] : void 0;
      if (g && g[field] !== void 0) return g[field];
      return NaN;
    }
    // Round 9 (R4.2): the value of a fundamentals member — a field token. Where
    // a number is expected (arithmetic, nz, the plot buffers) it IS the field's
    // configured number, na when unset (Symbol.toPrimitive); the request.*
    // call forms read its group and key off it.
    fundField(group, field) {
      const rt = this;
      return {
        __fundField: group,
        key: field,
        [Symbol.toPrimitive]() {
          return rt.fundValue(group, field);
        }
      };
    }
    timeframeValue(key) {
      const tf = parseRes(this.config.resolution);
      switch (key) {
        case "period":
          return tf.period;
        case "multiplier":
          return tf.kind === "minute" || tf.kind === "second" ? tf.period : tf.kind === "day" ? 1440 : tf.kind === "week" ? 10080 : 43200;
        case "seconds":
          return tf.kind === "second" ? tf.period : 0;
        case "minutes":
          return tf.kind === "minute" ? tf.period : 0;
        case "isintraday":
          return tf.kind === "minute" || tf.kind === "second";
        case "isdwm":
          return tf.kind === "day" || tf.kind === "week" || tf.kind === "month";
        case "isdaily":
          return tf.kind === "day";
        case "isweekly":
          return tf.kind === "week";
        case "ismonthly":
          return tf.kind === "month";
        case "isseconds":
          return tf.kind === "second";
        case "isminutes":
          return tf.kind === "minute";
        default:
          throw new Error("Unknown timeframe member: " + key);
      }
    }
    // ---------------- time ----------------
    timeParts(time, tz) {
      const key = tz + "|" + time;
      let p = this._partsCache.get(key);
      if (p) return p;
      if (this._partsCache.size > 2e4) this._partsCache.clear();
      const off = tzOffsetSeconds(tz);
      if (off !== null) {
        const d = new Date((time + off) * 1e3);
        p = { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(), dow: d.getUTCDay() };
      } else {
        const f = getFormatter(tz);
        const parts = f.formatToParts(new Date(time * 1e3));
        const m = {};
        for (const q of parts) if (q.type !== "literal") m[q.type] = q.value;
        p = {
          year: +m.year,
          month: +m.month,
          day: +m.day,
          hour: +(m.hour % 12) + (m.dayPeriod === "PM" ? 12 : 0) || (m.hour === "12" ? 12 : 0),
          minute: +m.minute,
          second: +m.second,
          dow: +m.weekday % 7
        };
        if (m.hour === "12" && m.dayPeriod === "AM") p.hour = 0;
        p.dow = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 }[(m.weekday || "sun").toLowerCase()] ?? 0;
      }
      this._partsCache.set(key, p);
      return p;
    }
    timePart(part, args) {
      let time = args.length > 0 && typeof args[0] === "number" && !Number.isNaN(args[0]) ? args[0] : this.bars.time[this.i];
      const tz = args.length > 1 && typeof args[1] === "string" ? args[1] : args.length > 0 && typeof args[0] === "string" && args.length === 1 ? args[0] : this.config.timezone;
      const p = this.timeParts(time, tz);
      switch (part) {
        case "year":
          return p.year;
        case "month":
          return p.month;
        case "dayofmonth":
          return p.day;
        case "dayofweek":
          return p.dow === 0 ? 7 : p.dow;
        case "hour":
          return p.hour;
        case "minute":
          return p.minute;
        case "second":
          return p.second;
        default:
          return NaN;
      }
    }
    barTime() {
      return this.bars.time[this.i];
    }
    barTimeClose() {
      const tf = parseRes(this.config.resolution);
      return this.bars.time[this.i] + tf.periodSec;
    }
    barTradingDay() {
      return Math.floor(this.bars.time[this.i] / 86400) * 86400;
    }
    // ---------------- helpers ----------------
    truthy(v) {
      return v === true || typeof v === "number" && v !== 0 && !Number.isNaN(v);
    }
    add(a, b) {
      if (typeof a === "string" || typeof b === "string") {
        if (typeof a === "string" && typeof b === "string") return a + b;
        throw new Error("Cannot add string and number \u2014 use str.tostring()");
      }
      return (typeof a === "number" ? a : NaN) + (typeof b === "number" ? b : NaN);
    }
    idiv(a, b) {
      if (nan3(a) || nan3(b) || b === 0) return NaN;
      return Math.trunc(a / b);
    }
    markArray(arr) {
      if (!Array.isArray(arr)) return arr;
      if (arr.__tv === void 0) {
        Object.defineProperty(arr, "__tv", { value: { bar: -1 }, writable: true, enumerable: false, configurable: true });
      }
      return arr;
    }
    markArrayMut(arr) {
      this.markArray(arr);
      const t = arr.__tv;
      if (t.bar !== this.i) {
        t.bar = this.i;
        this.touchedArrays.set(arr, arr.slice());
      }
    }
    markMap(m) {
      if (!(m instanceof Map)) return m;
      if (m.__tv === void 0) {
        Object.defineProperty(m, "__tv", { value: { bar: -1 }, writable: true, enumerable: false, configurable: true });
      }
      return m;
    }
    markMapMut(m) {
      this.markMap(m);
      const t = m.__tv;
      if (t.bar !== this.i) {
        t.bar = this.i;
        this.touchedMaps.set(m, new Map(m));
      }
    }
    // D2.6: user-object field write with rollback journaling — the first
    // mutation within a bar snapshots the field values (content, not identity),
    // exactly like array contents
    markObjMut(o) {
      if (o.__tv === void 0) {
        Object.defineProperty(o, "__tv", { value: { bar: -1 }, writable: true, enumerable: false, configurable: true });
      }
      const t = o.__tv;
      if (t.bar !== this.i) {
        t.bar = this.i;
        const snap = { __t: o.__t };
        for (const k in o) if (k !== "__tv") snap[k] = o[k];
        this.touchedObjs.set(o, snap);
      }
    }
    objSet(o, name, v) {
      this.markObjMut(o);
      o[name] = v;
    }
    // Host-facing output snapshot.
    outputsSnapshot() {
      return this.outputs.map((o) => ({
        ...o,
        values: o.values ? o.values.toArray() : void 0,
        colors: o.colors ? o.colors.toArray() : void 0,
        topColors: o.topColors ? o.topColors.toArray() : void 0,
        bottomColors: o.bottomColors ? o.bottomColors.toArray() : void 0,
        open: o.open ? o.open.toArray() : void 0,
        high: o.high ? o.high.toArray() : void 0,
        low: o.low ? o.low.toArray() : void 0,
        close: o.close ? o.close.toArray() : void 0,
        wickcolors: o.wickcolors ? o.wickcolors.toArray() : void 0,
        bordercolors: o.bordercolors ? o.bordercolors.toArray() : void 0,
        texts: o.texts ? o.texts.toArray() : void 0,
        messages: o.messages ? o.messages.toArray() : void 0,
        equity: o.equity && o.equity.toArray ? o.equity.toArray() : o.equity,
        drawdown: o.drawdown && o.drawdown.toArray ? o.drawdown.toArray() : o.drawdown,
        drawings: o.drawings ? o.drawings.map((d) => ({ ...d })) : void 0
        // D3.1
      }));
    }
    // ---------------- D3.1: drawings (data only) ----------------
    // Drawing objects are plain data records (`kind:'drawing'` output slots,
    // one per drawing kind, the slot's `drawings` array IS the live list).
    // Per-bar mutations are journaled and undone on rollback, exactly like
    // arrays/maps: create pushes {c,id}, delete {d,id,idx,obj}, mutation
    // {m,id,fields} with the pre-bar values. FIFO caps follow the
    // indicator()/study() max_*_count arguments (default 50, tables 5).
    drawingState(kind) {
      let st = this.drawings[kind];
      if (st === void 0) {
        const caps = this.prog.decl && this.prog.decl.drawingCaps || {};
        const DEFAULT_CAPS = { label: 50, line: 50, box: 50, polyline: 50, linefill: 50, table: 5 };
        st = this.drawings[kind] = {
          cap: caps[kind] !== void 0 ? caps[kind] : DEFAULT_CAPS[kind],
          nextId: 1,
          list: [],
          byId: /* @__PURE__ */ new Map(),
          journal: [],
          handles: /* @__PURE__ */ new Map(),
          // id -> the handle the script holds (drawingHandle)
          slot: null
        };
        const slot = st.slot = slotKey({
          kind: "drawing",
          drawing: kind,
          cap: st.cap,
          drawings: st.list,
          truncate() {
          }
          // per-bar rollback is journal-based; nothing to truncate
        }, "d:" + kind);
        this.outputSlots["d:" + kind] = slot;
        this.outputs.push(slot);
      } else if (st.slot.__hidden) {
        this.listSlot(st.slot);
      }
      return st;
    }
    // Creates the data record and returns the script's handle for it. The two
    // are separate objects: the record is mutated in place and snapshotted
    // with the drawing state, the handle never changes, so a checkpoint copy
    // of a global (`var line l = line.new(...)`) keeps pointing at the live
    // drawing after a restore (round 7).
    drawingCreate(kind, o) {
      const st = this.drawingState(kind);
      o.__kind = kind;
      o.id = st.nextId++;
      st.list.push(o);
      st.byId.set(o.id, o);
      st.journal.push({ t: "c", id: o.id });
      this.drawingEvict(st);
      return this.drawingHandle(st, o.id);
    }
    drawingHandle(st, id) {
      let h = st.handles.get(id);
      if (h === void 0) {
        h = { __kind: st.slot.drawing, id };
        st.handles.set(id, h);
      }
      return h;
    }
    drawingEvict(st) {
      while (st.list.length > st.cap) {
        const old = st.list.shift();
        st.byId.delete(old.id);
        st.journal.push({ t: "d", id: old.id, idx: 0, obj: old });
      }
    }
    drawingDelete(kind, h) {
      const st = this.drawings[kind];
      if (!st || !h || h.__kind !== kind) return;
      const obj = st.byId.get(h.id);
      if (!obj) return;
      const idx = st.list.indexOf(obj);
      st.list.splice(idx, 1);
      st.byId.delete(obj.id);
      st.journal.push({ t: "d", id: obj.id, idx, obj });
    }
    // fields: {prop: newValue}; journal keeps the pre-bar values
    drawingSet(kind, h, fields) {
      const st = this.drawings[kind];
      if (!st || !h || h.__kind !== kind) return;
      const obj = st.byId.get(h.id);
      if (!obj) return;
      const before = {};
      for (const k in fields) {
        before[k] = obj[k];
        obj[k] = fields[k];
      }
      st.journal.push({ t: "m", id: obj.id, fields: before });
    }
    // live handles for label.all / line.all — a slice, so deleting during a
    // for-in iteration does not skip entries (handles are id-keyed)
    drawingAll(kind) {
      const st = this.drawings[kind];
      return st ? st.list.map((o) => this.drawingHandle(st, o.id)) : [];
    }
    drawingGet(kind, h) {
      const st = this.drawings[kind];
      return st && h && h.__kind === kind ? st.byId.get(h.id) : void 0;
    }
    rollbackDrawings() {
      for (const kind in this.drawings) {
        const st = this.drawings[kind];
        const j = st.journal;
        for (let k = j.length - 1; k >= 0; k--) {
          const e = j[k];
          if (e.t === "c") {
            const obj = st.byId.get(e.id);
            if (obj) {
              const idx = st.list.indexOf(obj);
              if (idx >= 0) st.list.splice(idx, 1);
              st.byId.delete(e.id);
            }
            if (e.id === st.nextId - 1) st.nextId--;
          } else if (e.t === "d") {
            st.list.splice(Math.min(e.idx, st.list.length), 0, e.obj);
            st.byId.set(e.id, e.obj);
          } else {
            const obj = st.byId.get(e.id);
            if (obj) Object.assign(obj, e.fields);
          }
        }
        j.length = 0;
      }
    }
    commitDrawings() {
      for (const kind in this.drawings) this.drawings[kind].journal.length = 0;
    }
    // S8: drawings in checkpoints — copies (lists are small). The journal is
    // the forming bar's undo log: empty for the main runtime at its commit-
    // time snapshot points, live for a security sub-runtime snapshot mid-bar.
    snapDrawings() {
      return this.snapDrawingsOf(this);
    }
    snapDrawingsOf(rt) {
      const out = /* @__PURE__ */ Object.create(null);
      for (const kind in rt.drawings) {
        const st = rt.drawings[kind];
        out[kind] = { cap: st.cap, nextId: st.nextId, list: st.list.map((o) => ({ ...o })), journal: st.journal.map(copyJournalEntry) };
      }
      return out;
    }
    restoreDrawings(snap) {
      for (const kind in snap) {
        const s = snap[kind];
        const st = this.drawingState(kind);
        st.cap = s.cap;
        st.nextId = s.nextId;
        st.list.length = 0;
        st.byId.clear();
        for (const o of s.list) {
          const c = { ...o };
          st.list.push(c);
          st.byId.set(c.id, c);
        }
        st.journal.length = 0;
        for (const e of s.journal || []) st.journal.push(copyJournalEntry(e));
      }
      for (const kind in this.drawings) {
        if (snap[kind] !== void 0) continue;
        const st = this.drawings[kind];
        st.list.length = 0;
        st.byId.clear();
        st.journal.length = 0;
        st.nextId = 1;
      }
    }
  };
  function typeName2(v) {
    if (Array.isArray(v)) return "array";
    if (v !== null && v !== void 0 && typeof v === "object") {
      if (v.__t !== void 0) return String(v.__t);
      if (v.__kind !== void 0) return String(v.__kind);
    }
    if (v === null || v === void 0) return "na";
    return typeof v;
  }
  function arrayElemTag(v) {
    if (v === null || v === void 0) return null;
    if (typeof v === "number") return "float";
    if (typeof v === "boolean") return "bool";
    if (typeof v === "string") return "string";
    if (typeof v === "object") return v.__t !== void 0 ? String(v.__t) : "*";
    return null;
  }
  function parseRes(r) {
    const s = String(r == null ? "60" : r).trim();
    let m = /^(\d+)S$/i.exec(s);
    if (m) return { kind: "second", period: +m[1], periodSec: +m[1] };
    m = /^(\d+)m$/.exec(s);
    if (m) return { kind: "minute", period: +m[1], periodSec: +m[1] * 60 };
    m = /^(\d+)$/.exec(s);
    if (m) return { kind: "minute", period: +m[1], periodSec: +m[1] * 60 };
    m = /^(\d+)[Hh]$/.exec(s);
    if (m) return { kind: "minute", period: +m[1] * 60, periodSec: +m[1] * 3600 };
    m = /^(\d*)[Dd]$/.exec(s);
    if (m) return { kind: "day", period: m[1] ? +m[1] : 1, periodSec: (m[1] ? +m[1] : 1) * 86400 };
    m = /^(\d*)[Ww]$/.exec(s);
    if (m) return { kind: "week", period: m[1] ? +m[1] : 1, periodSec: (m[1] ? +m[1] : 1) * 604800 };
    m = /^(\d*)M$/.exec(s);
    if (m) return { kind: "month", period: m[1] ? +m[1] : 1, periodSec: (m[1] ? +m[1] : 1) * 2592e3 };
    return { kind: "minute", period: 60, periodSec: 3600 };
  }
  function tzOffsetSeconds(tz) {
    if (tz === void 0 || tz === null) return 0;
    const s = String(tz).trim();
    if (s === "" || s === "UTC" || s === "GMT" || s === "Etc/UTC") return 0;
    let m = /^(?:GMT|UTC)?([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(s);
    if (m) {
      const sign = m[1] === "-" ? -1 : 1;
      return sign * (+m[2] * 3600 + (m[3] ? +m[3] * 60 : 0));
    }
    return null;
  }
  var FORMATTERS = /* @__PURE__ */ new Map();
  function getFormatter(tz) {
    let f = FORMATTERS.get(tz);
    if (!f) {
      f = new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        hour12: false,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        weekday: "short"
      });
      FORMATTERS.set(tz, f);
    }
    return f;
  }
  var TIME_FN_PARTS = ["year", "month", "dayofmonth", "dayofweek", "hour", "minute", "second"];
  for (const p of TIME_FN_PARTS) {
    IMPLS[p] = { site: false, step: (rt, a) => rt.timePart(p, a) };
  }
  function periodBounds(res, t) {
    const b = bucketOf(res, t);
    if (res.kind === "month") {
      const y = Math.floor(b / 12), m = b % 12;
      return [Date.UTC(y, m, 1) / 1e3, Date.UTC(y, m + 1, 1) / 1e3];
    }
    if (res.kind === "week") {
      const start2 = b * 604800 - 345600;
      return [start2, start2 + 604800];
    }
    const start = b * res.periodSec;
    return [start, start + res.periodSec];
  }
  function resArg(rt, a) {
    const tf = String(a[0] == null ? "" : a[0]).trim();
    if (tf === "") return parseRes(rt.config.resolution);
    const res = parseResSec(tf);
    if (!res) throw new Error(`time(): invalid timeframe '${tf}'`);
    return res;
  }
  function barsBackArg(a) {
    const bb = a[2] !== void 0 && a[2] !== null ? a[2] : a[3];
    return bb === void 0 || bb === null || Number.isNaN(bb) ? 0 : Math.trunc(bb);
  }
  function inSession(rt, t, session, tz) {
    const s = String(session == null ? "" : session).trim();
    if (!s) return true;
    const p = rt.timeParts(t, tz);
    const mod = p.hour * 60 + p.minute;
    for (const part of s.split(":")) {
      const m = /^(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(part);
      if (!m) continue;
      const a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4];
      if (a <= b ? mod >= a && mod < b : mod >= a || mod < b) return true;
    }
    return false;
  }
  IMPLS["time"] = {
    site: false,
    step: (rt, a) => {
      if (a.length && typeof a[0] === "string") {
        const res = resArg(rt, a);
        const bb = barsBackArg(a);
        const t = rt.bars.time[rt.i];
        if (a[1] !== void 0 && a[1] !== null && typeof a[1] === "string" && String(a[1]).includes("-")) {
          const tz = a[2] !== void 0 && typeof a[2] === "string" ? a[2] : rt.config.timezone;
          return inSession(rt, t, a[1], tz) ? t : NaN;
        }
        return periodBounds(res, t)[0] - bb * res.periodSec;
      }
      return rt.barTime();
    }
  };
  IMPLS["time_close"] = {
    site: false,
    step: (rt, a) => {
      if (a.length && typeof a[0] === "string") {
        const res = resArg(rt, a);
        const bb = barsBackArg(a);
        return periodBounds(res, rt.bars.time[rt.i])[1] - bb * res.periodSec;
      }
      return rt.barTimeClose();
    }
  };
  IMPLS["time_tradingday"] = { site: false, step: (rt) => rt.barTradingDay() };
  IMPLS["timestamp"] = { site: false, step: (rt, a) => Math.round(Date.UTC(...a.map((v) => Math.trunc(v))) / 1e3) };

  // pine-engine/src/libraries.js
  var LIBS = Object.assign(/* @__PURE__ */ Object.create(null), {
    // ------------------------------------------------------------------
    // TradingView/ta/* — the technical-analysis helper library.
    // ------------------------------------------------------------------
    "TradingView/ta/7": `//@version=5
library("ta")

// Relative volume of the current bar against the average volume of the
// last "length" bars. Returns [current, average, length]; the anchor
// timeframe and realtime adjustment arguments are accepted and the
// calculation runs on the chart timeframe.
export relativeVolume(int length, string anchorTimeframe, bool cumulative, bool adjustRealtime) =>
    float currentVolume = volume
    float pastVolume = ta.sma(volume, math.max(length, 1))
    [currentVolume, pastVolume, length]
`,
    "TradingView/ta/8": `//@version=5
library("ta")

// Up/down volume split (approximated on the chart timeframe: the real
// library requests lower-timeframe data, which this engine does not feed).
// Returns [upVolume, downVolume, delta] as running totals.
export requestUpAndDownVolume(string timeframe) =>
    float upVolume = ta.cum(nz(volume) * (close > open ? 1 : close == open ? 0.5 : 0))
    float downVolume = ta.cum(nz(volume) * (close < open ? 1 : close == open ? 0.5 : 0))
    [upVolume, downVolume, upVolume - downVolume]
`,
    "TradingView/ta/11": `//@version=5
library("ta")

// Aroon oscillator: 0..100 strength of the most recent highest high /
// lowest low over "length" bars. Returns [aroonUp, aroonDown].
export aroon(int length) =>
    float aroonUp = 100 * (length + ta.highestbars(high, length)) / length
    float aroonDown = 100 * (length + ta.lowestbars(low, length)) / length
    [aroonUp, aroonDown]

// Chandelier exit: highest high / lowest low minus a multiple of ATR.
// Returns [longExit, shortExit].
export chandelier(int length, int atrLength, float atrMultiplier) =>
    float longExit = ta.highest(high, length) - atrMultiplier * ta.atr(atrLength)
    float shortExit = ta.lowest(low, length) + atrMultiplier * ta.atr(atrLength)
    [longExit, shortExit]

// Kaufman adaptive moving average.
export kama(float source, int erLength, int fastLength, int slowLength) =>
    float change = math.abs(source - source[erLength])
    float volatility = ta.sma(math.abs(source - source[1]), erLength) * erLength
    float er = volatility != 0 ? change / volatility : 0.0
    float fastSC = 2.0 / (fastLength + 1)
    float slowSC = 2.0 / (slowLength + 1)
    float sc = math.pow(er * (fastSC - slowSC) + slowSC, 2)
    var float kamaValue = na
    kamaValue := na(kamaValue) ? source : kamaValue + sc * (source - kamaValue)
    kamaValue

// Price momentum oscillator: a doubly-smoothed rate of change scaled by
// 10, plus its signal line. Returns [pmo, signal].
export pmo(float source, int length1, int length2, int signalLength) =>
    float roc = 100.0 * ta.mom(source, 1) / math.abs(source[1])
    float pmo = 10.0 * ta.ema(ta.ema(roc, length1), length2)
    float signal = ta.ema(pmo, signalLength)
    [pmo, signal]

// Pring's Special K: a sum of smoothed rate-of-change cycles of increasing
// length. Returns [specialK, signal].
export specialK(float source, int length1, int length2) =>
    float roc = 100.0 * ta.mom(source, 1) / math.abs(source[1])
    float cycle1 = ta.sma(roc, length1)
    float cycle2 = ta.sma(roc, length1 * 2)
    float cycle3 = ta.sma(roc, length2 * 2)
    float cycle4 = ta.sma(roc, length2 * 3)
    float specialK = cycle1 + cycle2 + cycle3 + cycle4
    float signal = ta.sma(specialK, length2)
    [specialK, signal]

// Ulcer index: root-mean-square of the percentage drawdowns over the last
// "length" values of "source".
export ulcerIndex(float source, int length) =>
    var array<float> buf = array.new<float>()
    buf.push(source)
    if buf.size() > length
        buf.shift()
    float maxC = buf.max()
    float sumSq = 0.0
    for v in buf
        float dd = 100.0 * (v - maxC) / maxC
        sumSq := sumSq + dd * dd
    math.sqrt(sumSq / buf.size())
`,
    "TradingView/ta/12": `//@version=5
library("ta")

// Volume delta (approximated on the chart timeframe from the OHLC bar:
// volume distributed by the close position within the bar range).
// Returns [openVolume, maxVolume, minVolume, lastVolume] over a rolling
// window of 20 bars.
export requestVolumeDelta(string timeframe, string anchor) =>
    float rangeHL = high - low
    float frac = rangeHL > 0 ? (close - low) / rangeHL : 0.5
    float delta = nz(volume) * (2.0 * frac - 1.0)
    var array<float> win = array.new<float>()
    win.push(delta)
    if win.size() > 20
        win.shift()
    [win.first(), win.max(), win.min(), win.last()]
`,
    // ------------------------------------------------------------------
    // TradingView/ZigZag/* — pivot detection with a deviation threshold.
    // ------------------------------------------------------------------
    "TradingView/ZigZag/7": `//@version=5
library("ZigZag")

//@type Settings for the ZigZag calculation.
type Settings
    float devThreshold
    int depth
    color lineColor
    bool project
    bool showPrice
    bool showVol
    bool showChg
    string priceDiff
    bool lastPivot

//@type One confirmed pivot: the leg from the previous pivot to this one.
type Pivot
    chart.point start
    chart.point end

//@type The running ZigZag state.
type ZigZag
    Settings settings
    array<Pivot> pivots
    int dir
    chart.point prevPoint
    chart.point extPoint
    float extPrice
    int barsSinceExt

//@function Create a ZigZag instance from settings.
export newInstance(Settings settings) =>
    ZigZag.new(settings, array.new<Pivot>(), 1, chart.point.new(na, na, na), chart.point.new(na, na, na), na, 0)

//@function The most recent pivot, or na when none is confirmed yet.
export method lastPivot(ZigZag this) =>
    this.pivots.size() > 0 ? this.pivots.last() : na

//@function Advance the state by one bar. Returns true when a pivot was
// confirmed on this bar. A pivot is confirmed when price deviates from the
// running extreme by at least the devThreshold percent, or when "depth"
// bars passed without a new extreme.
method update(ZigZag this) =>
    bool added = false
    if na(this.extPrice)
        this.extPrice := close
        this.extPoint := chart.point.from_time(time, close)
        this.prevPoint := chart.point.from_time(time, close)
    float threshold = this.settings.devThreshold
    if this.dir == 1
        if high > this.extPrice
            this.extPrice := high
            this.extPoint := chart.point.from_time(time, high)
            this.barsSinceExt := 0
        else
            this.barsSinceExt += 1
            float drawdown = 100.0 * (this.extPrice - close) / this.extPrice
            if drawdown >= threshold or this.barsSinceExt >= this.settings.depth
                this.pivots.push(Pivot.new(this.prevPoint, this.extPoint))
                added := true
                this.prevPoint := this.extPoint
                this.dir := -1
                this.extPrice := low
                this.extPoint := chart.point.from_time(time, low)
                this.barsSinceExt := 0
    else
        if low < this.extPrice
            this.extPrice := low
            this.extPoint := chart.point.from_time(time, low)
            this.barsSinceExt := 0
        else
            this.barsSinceExt += 1
            float rally = 100.0 * (close - this.extPrice) / this.extPrice
            if rally >= threshold or this.barsSinceExt >= this.settings.depth
                this.pivots.push(Pivot.new(this.prevPoint, this.extPoint))
                added := true
                this.prevPoint := this.extPoint
                this.dir := 1
                this.extPrice := high
                this.extPoint := chart.point.from_time(time, high)
                this.barsSinceExt := 0
    if this.pivots.size() > 500
        this.pivots.shift()
    added
`,
    "TradingView/ZigZag/9": `//@version=5
library("ZigZag")

//@type Settings for the ZigZag calculation.
type Settings
    float devThreshold
    int depth
    color lineColor
    bool project
    bool showPrice
    bool showVol
    bool showChg
    string priceDiff
    bool lastPivot

//@type One confirmed pivot: the leg from the previous pivot to this one.
type Pivot
    chart.point start
    chart.point end

//@type The running ZigZag state.
type ZigZag
    Settings settings
    array<Pivot> pivots
    int dir
    chart.point prevPoint
    chart.point extPoint
    float extPrice
    int barsSinceExt

//@function Create a ZigZag instance from settings.
export newInstance(Settings settings) =>
    ZigZag.new(settings, array.new<Pivot>(), 1, chart.point.new(na, na, na), chart.point.new(na, na, na), na, 0)

//@function The most recent pivot, or na when none is confirmed yet.
export method lastPivot(ZigZag this) =>
    this.pivots.size() > 0 ? this.pivots.last() : na

//@function Advance the state by one bar, drawing the zigzag legs and
// price labels as pivots confirm. Returns true when a pivot was confirmed.
method update(ZigZag this) =>
    bool added = false
    if na(this.extPrice)
        this.extPrice := close
        this.extPoint := chart.point.from_time(time, close)
        this.prevPoint := chart.point.from_time(time, close)
    float threshold = this.settings.devThreshold
    if this.dir == 1
        if high > this.extPrice
            this.extPrice := high
            this.extPoint := chart.point.from_time(time, high)
            this.barsSinceExt := 0
        else
            this.barsSinceExt += 1
            float drawdown = 100.0 * (this.extPrice - close) / this.extPrice
            if drawdown >= threshold or this.barsSinceExt >= this.settings.depth
                this.pivots.push(Pivot.new(this.prevPoint, this.extPoint))
                line.new(this.prevPoint.time, this.prevPoint.price, this.extPoint.time, this.extPoint.price, xloc = xloc.bar_time, color = this.settings.lineColor, width = 2)
                if this.settings.showPrice
                    label.new(this.extPoint.time, this.extPoint.price, str.tostring(this.extPoint.price, format.mintick), xloc = xloc.bar_time, style = this.dir == 1 ? label.style_label_down : label.style_label_up, textcolor = this.settings.lineColor, color = color(na))
                added := true
                this.prevPoint := this.extPoint
                this.dir := -1
                this.extPrice := low
                this.extPoint := chart.point.from_time(time, low)
                this.barsSinceExt := 0
    else
        if low < this.extPrice
            this.extPrice := low
            this.extPoint := chart.point.from_time(time, low)
            this.barsSinceExt := 0
        else
            this.barsSinceExt += 1
            float rally = 100.0 * (close - this.extPrice) / this.extPrice
            if rally >= threshold or this.barsSinceExt >= this.settings.depth
                this.pivots.push(Pivot.new(this.prevPoint, this.extPoint))
                line.new(this.prevPoint.time, this.prevPoint.price, this.extPoint.time, this.extPoint.price, xloc = xloc.bar_time, color = this.settings.lineColor, width = 2)
                if this.settings.showPrice
                    label.new(this.extPoint.time, this.extPoint.price, str.tostring(this.extPoint.price, format.mintick), xloc = xloc.bar_time, style = this.dir == 1 ? label.style_label_down : label.style_label_up, textcolor = this.settings.lineColor, color = color(na))
                added := true
                this.prevPoint := this.extPoint
                this.dir := 1
                this.extPrice := high
                this.extPoint := chart.point.from_time(time, high)
                this.barsSinceExt := 0
    if this.pivots.size() > 500
        this.pivots.shift()
    added
`,
    // ------------------------------------------------------------------
    // TradingView/TechnicalRating/3 — aggregate trend/momentum ratings.
    // ------------------------------------------------------------------
    "TradingView/TechnicalRating/3": `//@version=5
library("TechnicalRating")

//@function Map a rating value in [-1, 1] to its status string.
export ratingStatus(float rating) =>
    string status = na(rating) ? "-" : rating >= 0.5 ? "Strong\\nBuy" : rating >= 0.1 ? "Buy" : rating <= -0.5 ? "Strong\\nSell" : rating <= -0.1 ? "Sell" : "Neutral"
    status

//@function Count of consecutive bars (ending on this one) where "src" > 0.
export countRising(float src) =>
    var int count = 0
    count := src > 0 ? count + 1 : 0
    count

//@function Aggregate ratings across moving averages and oscillators.
// Returns [ratingTotal, ratingOsc, ratingMA], each in [-1, 1].
export calcRatingAll() =>
    float maSum = 0.0
    maSum += math.sign(close - ta.sma(close, 10))
    maSum += math.sign(close - ta.sma(close, 20))
    maSum += math.sign(close - ta.sma(close, 30))
    maSum += math.sign(close - ta.sma(close, 50))
    maSum += math.sign(close - ta.sma(close, 100))
    maSum += math.sign(close - ta.sma(close, 200))
    maSum += math.sign(ta.ema(close, 5) - ta.ema(close, 35))
    float ratingMA = maSum / 7.0

    float oscSum = 0.0
    oscSum += (ta.rsi(close, 14) - 50.0) / 50.0
    oscSum += math.sign(ta.macd(close, 12, 26, 9)[0])
    oscSum += (ta.stoch(close, high, low, 14) - 50.0) / 50.0
    oscSum += ta.cci(close, 20) / 150.0
    oscSum += ta.wpr(14) / 50.0 + 1.0
    float ratingOsc = oscSum / 5.0

    float ratingTotal = (ratingMA + ratingOsc) / 2.0
    [ratingTotal, ratingOsc, ratingMA]
`,
    // ------------------------------------------------------------------
    // PineCoders/getSeries/1 — rolling window helpers.
    // ------------------------------------------------------------------
    "PineCoders/getSeries/1": `//@version=5
library("getSeries")

//@function The values of "source" whose bar times fall within the last
// "msWindow" milliseconds (a rolling time window, evaluated per bar).
export rollOnTimeWhen(float source, int msWindow) =>
    var array<float> vals = array.new<float>()
    var array<int> times = array.new<int>()
    vals.push(nz(source))
    times.push(time)
    int windowSec = msWindow / 1000
    while times.size() > 0 and time - times.first() >= windowSec
        times.shift()
        vals.shift()
    vals

//@function The last "length" values of "source" (oldest first).
export get(float source, int length) =>
    var array<float> vals = array.new<float>()
    vals.push(nz(source))
    if vals.size() > length
        vals.shift()
    vals
`
  });

  // pine-engine/src/compile.js
  var CompileError = class extends Error {
    constructor(msg, line) {
      super(msg + (line ? ` (line ${line})` : ""));
      this.line = line;
    }
  };
  var BUILTIN_SERIES = /* @__PURE__ */ new Set(["open", "high", "low", "close", "volume", "hl2", "hlc3", "ohlc4", "hlcc4", "open_interest"]);
  var NAMESPACES = /* @__PURE__ */ new Set([
    "ta",
    "math",
    "str",
    "array",
    "matrix",
    "map",
    "color",
    "input",
    "request",
    "plot",
    "hline",
    "fill",
    "bgcolor",
    "barcolor",
    "alertcondition",
    "alert",
    "strategy",
    "barstate",
    "syminfo",
    "timeframe",
    "session",
    "barmerge",
    "format",
    "display",
    "shape",
    "location",
    "size",
    "text",
    "alert",
    "indicator",
    "study",
    "na",
    "nz",
    "fixnan",
    "dayofweek",
    "line",
    "label",
    "box",
    "table",
    "polyline",
    "linefill",
    "chart",
    "financial",
    "economy",
    "dividends",
    "earnings",
    "split",
    "splits",
    "currency",
    "adjust",
    "backadjust",
    "order",
    "sort",
    "scales",
    "freq",
    "runtime",
    "timeframe",
    "ticker",
    "xloc",
    "yloc",
    "position",
    "extend",
    "settlement_as_close"
  ]);
  var CHART_POINT = {
    qname: "chart.point",
    name: "chart.point",
    fields: [
      { name: "time", vtype: "int", defC: null },
      { name: "price", vtype: "float", defC: null },
      { name: "index", vtype: "int", defC: null }
    ]
  };
  var UNSUPPORTED = {};
  var FUND_TOKEN_NS = /* @__PURE__ */ new Set(["earnings", "dividends", "splits", "financial"]);
  var ENUM_RESERVED_NAMES = /* @__PURE__ */ new Set([
    "int",
    "float",
    "bool",
    "string",
    "color",
    "line",
    "label",
    "box",
    "table",
    "plot",
    "hline",
    "linefill",
    "polyline",
    "chart.point",
    "array",
    "matrix",
    "map",
    "na"
  ]);
  var DRAWING_NS = /* @__PURE__ */ new Set(["label", "line", "box", "table", "polyline", "linefill"]);
  var DRAWING_MSG = (dotted) => `drawing member '${dotted}' is not supported in this build (label/line/box/table/linefill/polyline objects are \u2014 this member is not)`;
  function inferInt(node, ctx) {
    switch (node.type) {
      case "Num":
        return !node.isFloat;
      case "Unary":
        return node.op === "-" ? inferInt(node.e, ctx) : false;
      case "Index":
        return inferInt(node.base, ctx);
      case "Ternary":
        return inferInt(node.a, ctx) && inferInt(node.b, ctx);
      case "Binary":
        if (["+", "-", "*", "%"].includes(node.op)) return inferInt(node.l, ctx) && inferInt(node.r, ctx);
        if (node.op === "/") return inferInt(node.l, ctx) && inferInt(node.r, ctx);
        return false;
      case "Ident": {
        const b = ctx.lookup(node.name);
        if (b && b.kind === "global" && b.vtype === "int") return true;
        if (b && b.kind === "local" && b.vtype === "int") return true;
        return INT_BUILTIN_VARS.has(node.name);
      }
      case "Call": {
        const d = dottedName(node.callee);
        if (d && INT_RETURNING.has(d)) return true;
        if (d === null && node.callee.type === "Ident") {
          const b = ctx.lookup(node.callee.name);
          if (b && b.kind === "fn" && b.intReturn) return true;
        }
        return false;
      }
      default:
        return false;
    }
  }
  var INT_BUILTIN_VARS = /* @__PURE__ */ new Set(["bar_index", "last_bar_index", "time", "time_close", "time_tradingday"]);
  var HISTABLE_BUILTINS = {
    time: (rt, j) => j >= 0 && j < rt.bars.length ? rt.bars.time[j] : NaN,
    time_close: (rt, j) => j >= 0 && j < rt.bars.length ? rt.bars.time[j] + parseRes(rt.config.resolution).periodSec : NaN,
    time_tradingday: (rt, j) => j >= 0 && j < rt.bars.length ? Math.floor(rt.bars.time[j] / 86400) * 86400 : NaN,
    bar_index: (rt, j) => j >= 0 ? j : NaN,
    last_bar_index: (rt, j) => rt.bars.length - 1
  };
  var CAL_PART_KEYS = { year: "year", month: "month", dayofmonth: "day", dayofweek: "dow", hour: "hour", minute: "minute", second: "second" };
  for (const cal of Object.keys(CAL_PART_KEYS)) {
    const key = CAL_PART_KEYS[cal];
    HISTABLE_BUILTINS[cal] = (rt, j) => j >= 0 && j < rt.bars.length ? rt.timeParts(rt.bars.time[j], rt.config.timezone)[key] : NaN;
  }
  var INT_RETURNING = /* @__PURE__ */ new Set([
    "math.round",
    "math.floor",
    "math.ceil",
    "array.size",
    "str.length",
    "str.pos",
    "input.int",
    "int",
    "year",
    "month",
    "dayofmonth",
    "dayofweek",
    "hour",
    "minute",
    "second",
    "timestamp",
    "ta.barssince",
    "ta.highestbars",
    "ta.lowestbars",
    "ta.valuewhen"
  ]);
  var VAR_STYLE_FNS = /* @__PURE__ */ new Set([
    "ta.obv",
    "ta.pvt",
    "ta.accdist",
    "ta.nvi",
    "ta.pvi",
    "ta.wad",
    "ta.pvol",
    "ta.tr"
  ]);
  function compile(source, options) {
    const { tokens, meta } = lex(source);
    const ast = parse(tokens, meta);
    const c = new Compiler(source, options);
    return c.compileProgram(ast);
  }
  function collectHistoryNames(node, set) {
    if (node === null || node === void 0 || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const n of node) collectHistoryNames(n, set);
      return;
    }
    switch (node.type) {
      case "Index":
        if (node.base && node.base.type === "Ident") set.add(node.base.name);
        collectHistoryNames(node.base, set);
        collectHistoryNames(node.offset, set);
        return;
      case "Program":
        collectHistoryNames(node.decl, set);
        collectHistoryNames(node.body, set);
        return;
      case "VarDecl":
        collectHistoryNames(node.value, set);
        return;
      case "Assign":
        collectHistoryNames(node.value, set);
        return;
      case "FieldAssign":
        collectHistoryNames(node.obj, set);
        collectHistoryNames(node.value, set);
        return;
      case "ExprStmt":
        collectHistoryNames(node.expr, set);
        return;
      case "FuncDecl":
        collectHistoryNames(node.body, set);
        for (const p of node.params) collectHistoryNames(p.def, set);
        return;
      case "If":
        for (const b of node.branches) {
          collectHistoryNames(b.cond, set);
          collectHistoryNames(b.body, set);
        }
        collectHistoryNames(node.elseBody, set);
        return;
      case "ForRange":
        collectHistoryNames(node.from, set);
        collectHistoryNames(node.to, set);
        collectHistoryNames(node.by, set);
        collectHistoryNames(node.body, set);
        return;
      case "ForIn":
        collectHistoryNames(node.coll, set);
        collectHistoryNames(node.body, set);
        return;
      case "While":
        collectHistoryNames(node.cond, set);
        collectHistoryNames(node.body, set);
        return;
      case "Switch":
        collectHistoryNames(node.subject, set);
        for (const c of node.cases) {
          collectHistoryNames(c.match, set);
          collectHistoryNames(c.value, set);
        }
        return;
      case "Call":
        collectHistoryNames(node.callee, set);
        for (const a of node.args) collectHistoryNames(a.value, set);
        return;
      case "Member":
        collectHistoryNames(node.obj, set);
        return;
      case "Tuple":
        for (const it of node.items) collectHistoryNames(it, set);
        return;
      case "Unary":
        collectHistoryNames(node.e, set);
        return;
      case "Binary":
        collectHistoryNames(node.l, set);
        collectHistoryNames(node.r, set);
        return;
      case "Ternary":
        collectHistoryNames(node.cond, set);
        collectHistoryNames(node.a, set);
        collectHistoryNames(node.b, set);
        return;
      case "Block":
        collectHistoryNames(node.body, set);
        return;
      default:
        return;
    }
  }
  var Compiler = class {
    constructor(source, options) {
      this.source = source;
      this.libraries = Object.assign(/* @__PURE__ */ Object.create(null), LIBS);
      if (options && options.libraries) {
        for (const k of Object.keys(options.libraries)) this.libraries[k] = options.libraries[k];
      }
      this.globals = [];
      this.gByName = /* @__PURE__ */ new Map();
      this.fns = [];
      this.fByName = /* @__PURE__ */ new Map();
      this.nSites = 0;
      this.nCallSites = 0;
      this.mangle = 0;
      this.loopDepth = 0;
      this.blockDepth = 0;
      this.histNames = /* @__PURE__ */ new Set();
      this.fnNodes = [];
      this.secFnVariants = /* @__PURE__ */ new Map();
      this.errors = [];
      this.types = /* @__PURE__ */ new Map();
      this.methods = /* @__PURE__ */ new Map();
      this.arrayMethods = /* @__PURE__ */ new Map();
      this.modulesByName = /* @__PURE__ */ new Map();
      this.parsedModules = /* @__PURE__ */ new Map();
      this.moduleDepth = 0;
      this.enums = /* @__PURE__ */ new Map();
    }
    err(msg, line) {
      throw new CompileError(msg, line);
    }
    compileProgram(ast) {
      collectHistoryNames(ast, this.histNames);
      this.quirks = !(ast.version >= 5);
      let decl = null;
      this.isStrategy = false;
      if (ast.decl) {
        const d = dottedName(ast.decl.callee);
        const args = this.constEvalCallArgs(ast.decl, d);
        const capOf = (name) => {
          for (const a of ast.decl.args) {
            if (a.name === name) {
              const v = this.constEval(a.value);
              if (v.ok && typeof v.value === "number" && Number.isFinite(v.value)) {
                return Math.max(0, Math.trunc(v.value));
              }
            }
          }
          return void 0;
        };
        this.isStrategy = d === "strategy";
        decl = {
          kind: d,
          title: args.title !== void 0 ? String(args.title) : "Script",
          shorttitle: args.shorttitle !== void 0 ? String(args.shorttitle) : void 0,
          overlay: args.overlay !== void 0 ? args.overlay === true : d === "strategy",
          format: args.format,
          precision: args.precision,
          linewidth: args.linewidth,
          maxBarsBack: args.max_bars_back,
          drawingCaps: {
            label: capOf("max_labels_count"),
            line: capOf("max_lines_count"),
            box: capOf("max_boxes_count"),
            polyline: capOf("max_polylines_count"),
            table: capOf("max_tables_count")
          }
        };
        if (d === "strategy") decl.strategy = args;
      } else {
        decl = { title: "Script", overlay: false };
      }
      const globalScope = { parent: null, isGlobal: true, isFunction: false, names: /* @__PURE__ */ new Map(), types: /* @__PURE__ */ new Map() };
      this.scope = globalScope;
      this.planImports(ast, null);
      const histSet = /* @__PURE__ */ new Set();
      collectHistoryNames(ast, histSet);
      for (const m of this.parsedModules.values()) collectHistoryNames(m.ast, histSet);
      this.histNames = histSet;
      for (const stmt of ast.body) {
        if (stmt.type === "EnumDecl") this.compileEnumDecl(stmt, globalScope, null, null);
      }
      const body = [];
      for (const stmt of ast.body) {
        if (stmt === ast.declHolder) continue;
        if (stmt.type === "ExprStmt" && stmt.expr === ast.decl) continue;
        if (stmt.type === "Import") {
          if (this.moduleDepth > 0) this.err("Library imports must be at the top level of the script", stmt.line);
          const modStmts = this.compileImport(stmt, globalScope);
          for (const s of modStmts) body.push(s);
          continue;
        }
        const fn = this.compileStmt(stmt, globalScope);
        if (fn) body.push(fn);
      }
      for (const g of this.globals) {
        g.hist = this.histNames.has(g.name) || g.varKind === "var" || !!g.condAssign;
      }
      return {
        decl,
        body,
        globals: this.globals,
        nGlobals: this.globals.length,
        fns: this.fns,
        nSites: this.nSites,
        source: this.source,
        quirks: this.quirks,
        // D2.6/D3.3 surfaces for the runtime's method dispatch
        types: this.types,
        methods: this.methods,
        arrayMethods: this.arrayMethods
      };
    }
    // ---------------- D3.3: library imports ----------------
    // Resolve and parse every `import path/…/version [as alias]` reachable from
    // this program (modules may import further modules). Parsed ASTs are kept
    // for the compile pass; sources come from the registry (built-in LIBS +
    // compile(source, {libraries}) overlays) — never from disk.
    planImports(ast, parentPath) {
      for (const stmt of ast.body) {
        if (stmt.type !== "Import") continue;
        if (this.parsedModules.has(stmt.path)) continue;
        const src = this.libraries[stmt.path];
        if (src === void 0) {
          this.err(`import: library '${stmt.path}' is not available in this build (no source registered; pass one via compile(source, {libraries}))`, stmt.line);
        }
        const { tokens, meta } = lex(src);
        const modAst = parse(tokens, meta);
        this.parsedModules.set(stmt.path, { ast: modAst, alias: null });
        this.planImports(modAst, stmt.path);
      }
    }
    defaultAlias(path) {
      const parts = path.split("/");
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
        return [];
      }
      const mod = this.parsedModules.get(node.path);
      const modScope = { parent: null, isGlobal: true, isModule: true, modulePath: node.path, noGlobals: true, names: /* @__PURE__ */ new Map(), types: /* @__PURE__ */ new Map(), enums: /* @__PURE__ */ new Map() };
      const exports = { fns: /* @__PURE__ */ new Map(), types: /* @__PURE__ */ new Map(), enums: /* @__PURE__ */ new Map() };
      const modBody = [];
      this.modulesByName.set(alias, { path: node.path, exports });
      this.moduleDepth++;
      const savedScope = this.scope;
      this.scope = modScope;
      for (const st of mod.ast.body) {
        if (st.type === "ExprStmt" && st.expr === mod.ast.decl) continue;
        if (st.type === "Import") {
          if (this.moduleDepth > 10) this.err("Library imports nested too deep", st.line);
          const nested = this.compileImport(st, modScope);
          for (const s of nested) modBody.push(s);
          continue;
        }
        if (st.type === "TypeDecl") {
          this.compileTypeDecl(st, modScope, exports, alias);
          continue;
        }
        if (st.type === "EnumDecl") {
          this.compileEnumDecl(st, modScope, exports, alias);
          continue;
        }
        if (st.type === "FuncDecl") {
          this.compileFunction(st, modScope, st.isExport ? exports : null, alias);
          continue;
        }
        const fn = this.compileStmt(st, modScope);
        if (fn) modBody.push(fn);
      }
      this.scope = savedScope;
      this.moduleDepth--;
      scope.names.set(alias, { kind: "module", path: node.path, exports });
      return modBody;
    }
    // ---------------- D2.6: user-defined types ----------------
    compileTypeDecl(node, scope, exports, moduleAlias) {
      const qname = moduleAlias ? moduleAlias + "." + node.name : node.name;
      if (this.types.has(qname)) this.err(`type '${qname}' is already declared`, node.line);
      if (this.enums.has(qname)) this.err(`'${qname}' is already declared as an enum`, node.line);
      const fields = node.fields.map((f) => {
        const defC = f.def ? this.compileExpr(f.def, scope) : null;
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
      if (name === "chart.point") return CHART_POINT;
      if (name === null || name === void 0) return null;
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
      const qname = moduleAlias ? moduleAlias + "." + name : name;
      if (!node.members.length) this.err(`enum '${name}' has no members \u2014 declare one 'name = "title"' line per member, indented under the enum`, node.line);
      if (this.enums.has(qname)) this.err(`enum '${qname}' is already declared`, node.line);
      if (this.types.has(qname)) this.err(`'${qname}' is already declared as a type`, node.line);
      if (!moduleAlias && (NAMESPACES.has(name) || BUILTIN_SERIES.has(name) || ENUM_RESERVED_NAMES.has(name))) {
        this.err(`'${name}' is a built-in name; an enum cannot shadow built-in types or namespaces`, node.line);
      }
      const members = /* @__PURE__ */ new Map();
      const byValue = /* @__PURE__ */ new Map();
      for (const m of node.members) {
        if (members.has(m.name)) this.err(`enum '${name}': duplicate member '${m.name}'`, m.line);
        if (m.value === null) {
          this.err(`enum '${name}': member '${m.name}' has no value \u2014 declare it as ${m.name} = "title" (a const string)`, m.line);
        }
        const ev = this.constEval(m.value);
        if (!ev.ok || typeof ev.value !== "string") {
          const got = !ev.ok ? "an expression that is not a compile-time constant" : typeof ev.value === "boolean" ? `a bool (${ev.value})` : `a number (${ev.value})`;
          this.err(`enum '${name}': member '${m.name}' must have a const string value; got ${got}`, m.line);
        }
        const other = byValue.get(ev.value);
        if (other !== void 0) this.err(`enum '${name}': duplicate value "${ev.value}" (members '${other}' and '${m.name}')`, m.line);
        members.set(m.name, { name: m.name, value: ev.value, line: m.line });
        byValue.set(ev.value, m.name);
      }
      const entry = { qname, name, members, byValue };
      this.enums.set(qname, entry);
      if (exports) exports.enums.set(name, entry);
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
      if (objNode.type === "Ident") {
        if (scope && this.lookup(objNode.name, scope)) return null;
        return this.lookupEnum(objNode.name, scope);
      }
      if (objNode.type === "Member" && objNode.obj && objNode.obj.type === "Ident") {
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
      if (!identNode || identNode.type !== "Ident") return null;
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
        case "Member":
          return this.enumOf(node.obj, scope);
        case "Ident": {
          const b = this.lookup(node.name, scope);
          if (!b) return null;
          let vt = b.vtype;
          if (!vt && b.kind === "global" && this.globals[b.gidx]) vt = this.globals[b.gidx].vtype;
          const fromType = this.enumOfType(vt, scope);
          if (fromType || vt) return fromType;
          return this.enumTypeOf(this.initOf(node, scope), scope, depth + 1);
        }
        case "Call": {
          if (!node.callee || node.callee.type !== "Ident") return null;
          const b = this.lookup(node.callee.name, scope);
          const fn = b && b.kind === "fn" ? this.fnNodes[b.fnIdx] : null;
          return fn ? this.enumOfType(fn.retVtype, scope) : null;
        }
        case "Ternary": {
          const a = this.enumTypeOf(node.a, scope, depth), b = this.enumTypeOf(node.b, scope, depth);
          return a && b && a !== b ? null : a || b;
        }
        default:
          return null;
      }
    }
    // true when the expression is provably a plain string (rule 7: that is
    // what may not go into an enum-typed target)
    isPlainString(node, scope, depth = 0) {
      if (!node || depth > 8) return false;
      switch (node.type) {
        case "Str":
          return true;
        case "Ident": {
          const b = this.lookup(node.name, scope);
          if (!b) return false;
          let vt = b.vtype;
          if (!vt && b.kind === "global" && this.globals[b.gidx]) vt = this.globals[b.gidx].vtype;
          if (vt) return vt === "string";
          return this.isPlainString(this.initOf(node, scope), scope, depth + 1);
        }
        case "Binary":
          return node.op === "+" && (this.isPlainString(node.l, scope, depth) || this.isPlainString(node.r, scope, depth));
        case "Ternary":
          return this.isPlainString(node.a, scope, depth) && this.isPlainString(node.b, scope, depth);
        case "Call": {
          const d = node.callee ? dottedName(node.callee) : null;
          return !!d && d.startsWith("str.") && d !== "str.tonumber" && d !== "str.pos" && d !== "str.length";
        }
        default:
          return false;
      }
    }
    // R1 rule 7: the value going into an enum-typed target (a variable, a
    // parameter, a UDT field, a collection slot) must be a member of that enum,
    // na, or a value of the same enum type. A plain string is a compile error.
    // An expression whose type is not known at compile time (a call without an
    // annotation, a collection element, …) passes, like every other annotation
    // in this engine.
    checkEnumAssign(en, valueNode, what, scope, line) {
      if (!valueNode || valueNode.type === "Na") return;
      const from = this.enumTypeOf(valueNode, scope);
      if (from) {
        if (from !== en) this.err(`cannot use a member of enum '${from.name}' as ${what} of enum type '${en.name}'`, line);
        return;
      }
      if (this.isPlainString(valueNode, scope)) {
        const first = en.members.values().next().value.name;
        this.err(`cannot assign a string to ${what} of enum type '${en.name}' \u2014 use a member such as ${en.name}.${first}`, line);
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
      if (node.type === "Ident") {
        const b = this.lookup(node.name, scope);
        if (!b) return null;
        if (!b.vtype) return this.collectionElemTypes(b.initNode, scope, depth + 1);
        targs = b.vtype;
      } else if (node.type === "Call" && node.callee && node.callee.type === "Member" && node.callee.targs && (node.callee.name === "new" || node.callee.name === "from")) {
        const ns = node.callee.obj ? dottedName(node.callee.obj) : null;
        if (ns === "array" || ns === "matrix" || ns === "map") targs = ns + "<" + node.callee.targs + ">";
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
        const en = this.enumOfType(ets[0], scope);
        if (en && last && ["push", "unshift", "insert", "set"].includes(name)) {
          this.checkEnumAssign(en, last.value, `an element of array<${en.name}>`, scope, line);
        }
        return;
      }
      if (name !== "put" || positional.length < 2) return;
      const ke = this.enumOfType(ets[0], scope), ve = this.enumOfType(ets[1], scope);
      if (ke) this.checkEnumAssign(ke, positional[0].value, `a key of map<${ke.name}, \u2026>`, scope, line);
      if (ve) this.checkEnumAssign(ve, positional[1].value, `a value of map<\u2026, ${ve.name}>`, scope, line);
    }
    // compile a `Name.new(...)` / `alias.Name.new(...)` constructor call
    compileCtorCall(t, node, scope) {
      const fields = t.fields;
      const argCs = new Array(fields.length).fill(null);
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
      const defs = fields.map((f, k) => argCs[k] === null && f.defC ? f.defC : null);
      const qname = t.qname;
      const fnames = fields.map((f) => f.name);
      return (rt, L) => {
        const o = { __t: qname };
        for (let k = 0; k < fnames.length; k++) {
          const v = argCs[k] !== null ? argCs[k](rt, L) : defs[k] ? defs[k](rt, L) : NaN;
          o[fnames[k]] = v === void 0 ? NaN : v;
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
      if (node.type === "Ident") {
        const b = this.lookup(node.name, scope);
        const vt = b ? b.vtype : null;
        if (vt && vt.startsWith("matrix<") && vt.endsWith(">")) return vt.slice(7, -1);
        return null;
      }
      if (node.type !== "Call" || !node.callee || node.callee.type !== "Member") return null;
      const d = dottedName(node.callee);
      const fn = d && d.startsWith("matrix.") ? d.slice(7) : null;
      if (fn === "new") return node.callee.targs || null;
      if (fn === null) {
        const et = this.matrixElemTypeOf(node.callee.obj, scope);
        if (!et) return null;
        const name = node.callee.name;
        if (MATRIX_SHAPE_KEEPERS.has(name)) return et;
        if (name === "mult" || name === "diff" || name === "kron" || name === "pow") return "float";
        return null;
      }
      if (fn === "identity" || fn === "inv" || fn === "pinv" || fn === "eigenvalues" || fn === "eigenvectors") return "float";
      if (fn === "mult" || fn === "diff" || fn === "kron" || fn === "pow") return "float";
      if (MATRIX_SHAPE_KEEPERS.has(fn)) return this.matrixElemTypeOf(firstMatrixArg(node), scope);
      return null;
    }
    // a binding without an annotation still carries its matrix element type
    // when the initializer pins it down (matrix.new<T>(…), or a shape-preserving
    // function of such a binding) — so algebra on a matrix<string> is a compile
    // error instead of a runtime one
    inferredVType(value, scope) {
      const et = this.matrixElemTypeOf(value, scope);
      return et ? "matrix<" + et + ">" : null;
    }
    // compile-time guarantees for matrix.*: numeric-only algebra, and the
    // two-argument matrix.diff of Pine (version-less sources keep the
    // one-argument "successive differences" form — quirks mode)
    checkMatrixCall(dotted, node, scope) {
      const fn = dotted.slice(7);
      if (fn === "diff" && !this.quirks && node.args.length < 2) {
        this.err("matrix.diff() expects 2 arguments \u2014 matrix.diff(id1, id2) subtracts a matrix or a scalar from a matrix", node.line);
      }
      if (!MATRIX_NUMERIC.has(fn)) return;
      const first = firstMatrixArg(node);
      const et = first ? this.matrixElemTypeOf(first, scope) : null;
      if (et !== null && et !== "int" && et !== "float") {
        this.err(`matrix.${fn}() requires a numeric matrix (matrix<int> or matrix<float>); this is matrix<${et}>`, node.line);
      }
    }
    // the user type a `Name.new(...)` / `alias.Name.new(...)` call constructs —
    // the type of an unannotated binding initialized by it (`var p = P.new(…)`)
    ctorTypeOf(node, scope) {
      if (!node || node.type !== "Call" || !node.callee || node.callee.type !== "Member" || node.callee.name !== "new") return null;
      const obj = node.callee.obj;
      if (obj && obj.type === "Ident") return this.lookupType(obj.name, scope);
      if (obj && obj.type === "Member" && obj.obj && obj.obj.type === "Ident") {
        const mod = this.modulesByName.get(obj.obj.name);
        if (mod && mod.exports.types.has(obj.name)) return mod.exports.types.get(obj.name);
        return this.types.get(dottedName(obj)) || null;
      }
      return null;
    }
    staticTypeOf(node, scope) {
      if (!node || node.type !== "Ident") return null;
      const b = this.lookup(node.name, scope);
      if (!b) return null;
      let vt = b.vtype;
      if (!vt && b.kind === "global" && this.globals[b.gidx]) vt = this.globals[b.gidx].vtype;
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
        case "VarDecl":
          return this.compileVarDecl(node, scope);
        case "Assign":
          return this.compileAssign(node, scope);
        case "ExprStmt": {
          const e = this.compileExpr(node.expr, scope);
          return (rt, L) => e(rt, L);
        }
        case "FuncDecl": {
          if (!scope.isGlobal) this.err("Function declarations are only allowed at global scope", node.declLine);
          this.compileFunction(node, scope, null, null);
          return null;
        }
        case "TypeDecl": {
          if (!scope.isGlobal) this.err("Type declarations are only allowed at global scope", node.line);
          this.compileTypeDecl(node, scope, null, null);
          return null;
        }
        case "EnumDecl": {
          if (!scope.isGlobal) this.err("Enum declarations are only allowed at global scope", node.line);
          if (!this.enums.has(node.name)) this.compileEnumDecl(node, scope, null, null);
          return null;
        }
        case "Import":
          this.err("Library imports must be at the top level of the script", node.line);
          break;
        case "FieldAssign":
          return this.compileFieldAssign(node, scope);
        case "If":
          return this.compileIf(node, scope, false);
        case "ForRange":
          return this.compileForRange(node, scope);
        case "ForIn":
          return this.compileForIn(node, scope);
        case "While":
          return this.compileWhile(node, scope);
        case "Switch": {
          const e = this.compileSwitch(node, scope, false);
          return (rt, L) => e(rt, L);
        }
        case "Break": {
          if (this.loopDepth === 0) this.err("'break' outside of a loop", node.line);
          return (rt) => {
            rt.ctrl = "break";
          };
        }
        case "Continue": {
          if (this.loopDepth === 0) this.err("'continue' outside of a loop", node.line);
          return (rt) => {
            rt.ctrl = "continue";
          };
        }
        default:
          this.err("Unsupported statement: " + node.type, node.line);
      }
    }
    compileVarDecl(node, scope) {
      if (node.tupleNames) return this.compileTupleDecl(node, scope);
      const name = node.name;
      const known = scope.isGlobal && !scope.isModule ? this.gByName.get(name) : null;
      const enDecl = this.enumOfType(node.vtype, scope) || this.enumOfType(known ? known.vtype : null, scope);
      if (enDecl) this.checkEnumAssign(enDecl, node.value, `'${name}'`, scope, node.line);
      if (scope.isGlobal) {
        if (scope.isModule) {
          if (scope.names.has(name)) this.err(`'${name}' is already declared in library '${scope.modulePath}'`, node.line);
          const gidx2 = this.globals.length;
          const ivt = node.vtype || this.inferredVType(node.value, scope);
          const b3 = { kind: "global", gidx: gidx2, varKind: node.kind, varip: node.kind === "varip", vtype: ivt, name, initNode: node.value || null };
          this.globals.push({ name: scope.modulePath + "::" + name, varKind: node.kind || null, varip: node.kind === "varip", vtype: ivt || null, condAssign: this.blockDepth > 0 });
          scope.names.set(name, b3);
          const vC3 = node.value ? this.compileExpr(node.value, scope) : null;
          const kind2 = node.kind;
          if (kind2) {
            return (rt, L) => {
              if (!rt.gisInit(gidx2)) {
                const v = vC3 ? vC3(rt, L) : NaN;
                rt.gset(gidx2, v);
                return v;
              }
              return rt.gv(gidx2);
            };
          }
          return (rt, L) => {
            const v = vC3 ? vC3(rt, L) : NaN;
            rt.gset(gidx2, v);
            return v;
          };
        }
        let b2 = this.gByName.get(name);
        const gidx = b2 ? b2.gidx : this.globals.length;
        if (!b2) {
          const ivt = node.vtype || this.inferredVType(node.value, scope);
          b2 = { kind: "global", gidx, varKind: node.kind, varip: node.kind === "varip", vtype: ivt, name, initNode: node.value || null };
          this.globals.push({ name, varKind: node.kind || null, varip: node.kind === "varip", vtype: ivt || null, condAssign: this.blockDepth > 0 });
          this.gByName.set(name, b2);
          scope.names.set(name, b2);
        } else {
          b2.varKind = node.kind;
          b2.initNode = node.value || b2.initNode;
          if (!b2.vtype) {
            b2.vtype = node.vtype || this.inferredVType(node.value, scope);
            if (b2.vtype) this.globals[gidx].vtype = b2.vtype;
          }
          if (this.blockDepth > 0) this.globals[gidx].condAssign = true;
        }
        const vC2 = node.value ? this.compileExpr(node.value, scope) : null;
        const kind = node.kind;
        if (kind) {
          return (rt, L) => {
            if (!rt.gisInit(gidx)) {
              const v = vC2 ? vC2(rt, L) : NaN;
              rt.gset(gidx, v);
              return v;
            }
            return rt.gv(gidx);
          };
        }
        return (rt, L) => {
          const v = vC2 ? vC2(rt, L) : NaN;
          rt.gset(gidx, v);
          return v;
        };
      }
      const key = this.mangleName(name);
      const histId = this.histNames.has(name) ? ++this.nSites : 0;
      const b = { kind: "local", key, histId, varKind: node.kind, varip: node.kind === "varip", vtype: node.vtype || this.inferredVType(node.value, scope), initNode: node.value || null };
      scope.names.set(name, b);
      const vC = node.value ? this.compileExpr(node.value, scope) : null;
      if (node.kind) {
        const varip = node.kind === "varip";
        if (histId) {
          return (rt, L) => {
            if (!rt.vvHas(key)) {
              const v = vC ? vC(rt, L) : NaN;
              rt.vvSet(key, v, varip);
            }
            L[key] = rt.vvGet(key);
            rt.histWrite(histId, L[key]);
            return L[key];
          };
        }
        return (rt, L) => {
          if (!rt.vvHas(key)) {
            const v = vC ? vC(rt, L) : NaN;
            rt.vvSet(key, v, varip);
          }
          L[key] = rt.vvGet(key);
          return L[key];
        };
      }
      if (histId) {
        return (rt, L) => {
          const v = vC ? vC(rt, L) : NaN;
          L[key] = v;
          rt.histWrite(histId, v);
          return v;
        };
      }
      return (rt, L) => {
        const v = vC ? vC(rt, L) : NaN;
        L[key] = v;
        return v;
      };
    }
    compileTupleDecl(node, scope) {
      const vC = this.compileExpr(node.value, scope);
      const nested = this.blockDepth > 0;
      const targets = node.tupleNames.map((name) => {
        if (scope.isGlobal) {
          let b = this.gByName.get(name);
          const gidx = b ? b.gidx : this.globals.length;
          if (!b) {
            b = { kind: "global", gidx, varKind: null, varip: false, vtype: null, name };
            this.globals.push({ name, varKind: null, varip: false, vtype: null, condAssign: nested });
            this.gByName.set(name, b);
            scope.names.set(name, b);
          } else if (nested) {
            this.globals[gidx].condAssign = true;
          }
          return { kind: "global", gidx: b.gidx };
        }
        const key = this.mangleName(name);
        scope.names.set(name, { kind: "local", key, varKind: null, varip: false, vtype: null });
        return { kind: "local", key };
      });
      return (rt, L) => {
        const t = vC(rt, L);
        if (!Array.isArray(t)) {
          const fill = t === void 0 ? NaN : t;
          for (let k = 0; k < targets.length; k++) {
            if (targets[k].kind === "global") rt.gset(targets[k].gidx, fill);
            else L[targets[k].key] = fill;
          }
          return fill;
        }
        for (let k = 0; k < targets.length; k++) {
          const v = k < t.length ? t[k] : NaN;
          if (targets[k].kind === "global") rt.gset(targets[k].gidx, v);
          else L[targets[k].key] = v;
        }
        return t;
      };
    }
    compileAssign(node, scope) {
      const b = this.lookup(node.name, scope);
      if (!b) this.err(`Unknown variable '${node.name}'`, node.line);
      if (!node.op) {
        let vt = b.vtype;
        if (!vt && b.kind === "global" && this.globals[b.gidx]) vt = this.globals[b.gidx].vtype;
        const en = this.enumOfType(vt, scope);
        if (en) this.checkEnumAssign(en, node.value, `'${node.name}'`, scope, node.line);
      }
      const vC = this.compileExpr(node.value, scope);
      const histId = b.kind === "local" ? b.histId : 0;
      if (node.op) {
        const op = node.op;
        const apply = { "+": (x, y) => x + y, "-": (x, y) => x - y, "*": (x, y) => x * y, "/": (x, y) => x / y, "%": (x, y) => x % y }[op];
        if (b.kind === "global") {
          const g = b.gidx;
          if (scope.securityCtx) this.err(`Cannot assign global '${node.name}' inside request.security (it would be re-derived on the HTF timeline)`, node.line);
          if (this.blockDepth > 0) this.globals[g].condAssign = true;
          return (rt, L) => {
            const v = apply(rt.gv(g), vC(rt, L));
            rt.gset(g, v);
            return v;
          };
        }
        const key2 = b.key, varip2 = b.varip, isVar2 = !!b.varKind;
        if (histId) {
          return (rt, L) => {
            const v = apply(L[key2], vC(rt, L));
            if (isVar2) rt.vvSet(key2, v, varip2);
            L[key2] = v;
            rt.histWrite(histId, v);
            return v;
          };
        }
        return (rt, L) => {
          const v = apply(L[key2], vC(rt, L));
          if (isVar2) rt.vvSet(key2, v, varip2);
          L[key2] = v;
          return v;
        };
      }
      if (b.kind === "global") {
        const g = b.gidx;
        if (scope.securityCtx) this.err(`Cannot assign global '${node.name}' inside request.security (it would be re-derived on the HTF timeline)`, node.line);
        if (this.blockDepth > 0) this.globals[g].condAssign = true;
        return (rt, L) => {
          const v = vC(rt, L);
          rt.gset(g, v);
          return v;
        };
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
      const ot = t || this.ownerTypeOf(node.obj, scope);
      const field = ot ? ot.fields.find((f) => f.name === node.name) : null;
      const en = field ? this.enumOfType(field.vtype, scope) : null;
      if (en && !node.op) this.checkEnumAssign(en, node.value, `field '${node.name}' of '${ot.qname}'`, scope, node.line);
      const name = node.name;
      let apply = null;
      if (node.op) {
        apply = { "+": (x, y) => x + y, "-": (x, y) => x - y, "*": (x, y) => x * y, "/": (x, y) => x / y, "%": (x, y) => x % y }[node.op];
      }
      return (rt, L) => {
        const o = objC(rt, L);
        if (o === null || o === void 0 || typeof o !== "object" || o.__t === void 0) {
          throw new Error(`Cannot assign field '${name}' on a value of type ${o === null || o === void 0 ? "na" : typeof o} (user object required)`);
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
      inner.names.set(node.var, { kind: "local", key: varKey, varKind: null, varip: false, vtype: null });
      this.blockDepth++;
      this.loopDepth++;
      const { stmts } = this.compileBlockForValue(node.body, inner);
      this.blockDepth--;
      const out = (rt, L) => {
        const from = Math.trunc(fromC(rt, L));
        const to = Math.trunc(toC(rt, L));
        let by = byC ? Math.trunc(byC(rt, L)) : 1;
        if (!(by > 0 || by < 0)) by = 1;
        const savedCtrl = rt.ctrl;
        rt.ctrl = null;
        for (let v = from; by > 0 ? v <= to : v >= to; v += by) {
          L[varKey] = v;
          for (const st of stmts) {
            st(rt, L);
            if (rt.ctrl) break;
          }
          if (rt.ctrl === "break") break;
          if (rt.ctrl === "continue") {
            rt.ctrl = null;
            continue;
          }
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
      inner.names.set(node.valVar, { kind: "local", key: valKey, varKind: null, varip: false, vtype: null });
      if (node.keyVar) inner.names.set(node.keyVar, { kind: "local", key: keyKey, varKind: null, varip: false, vtype: null });
      this.blockDepth++;
      this.loopDepth++;
      const { stmts } = this.compileBlockForValue(node.body, inner);
      this.blockDepth--;
      const out = (rt, L) => {
        const coll = collC(rt, L);
        let arr;
        if (Array.isArray(coll)) arr = coll.slice();
        else if (typeof coll === "string") arr = coll.split("");
        else if (coll === void 0 || coll === null || typeof coll === "number" && Number.isNaN(coll)) arr = [];
        else throw new Error("for-in expects an array or string");
        const savedCtrl = rt.ctrl;
        rt.ctrl = null;
        for (let k = 0; k < arr.length; k++) {
          if (keyKey) L[keyKey] = k;
          L[valKey] = arr[k];
          for (const st of stmts) {
            st(rt, L);
            if (rt.ctrl) break;
          }
          if (rt.ctrl === "break") break;
          if (rt.ctrl === "continue") {
            rt.ctrl = null;
            continue;
          }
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
      this.loopDepth++;
      const { stmts } = this.compileBlockForValue(node.body, inner);
      this.blockDepth--;
      const out = (rt, L) => {
        const savedCtrl = rt.ctrl;
        rt.ctrl = null;
        let guard = 0;
        while (rt.truthy(condC(rt, L))) {
          if (++guard > 1e6) throw new Error("while loop exceeded 1,000,000 iterations");
          for (const st of stmts) {
            st(rt, L);
            if (rt.ctrl) break;
          }
          if (rt.ctrl === "break") break;
          if (rt.ctrl === "continue") {
            rt.ctrl = null;
            continue;
          }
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
        if (c.value && c.value.type === "Block") {
          const b = this.compileBlockForValue(c.value, inner);
          valueC = b.valueC;
        } else {
          valueC = this.compileExpr(c.value, inner);
        }
        return { matchC, valueC, isDefault: c.isDefault };
      });
      this.blockDepth--;
      return (rt, L) => {
        const subj = subjC ? subjC(rt, L) : void 0;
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
      this.fnNodes[fnIdx] = node;
      this.fnNodes[fnIdx].modScope = scope.isModule ? scope : null;
      if (scope.isModule) {
        if (scope.names.has(name)) this.err(`'${name}' is already declared in library '${scope.modulePath}'`, node.declLine);
        scope.names.set(name, { kind: "fn", fnIdx, intReturn: false });
      } else {
        this.fByName.set(name, { kind: "fn", fnIdx, intReturn: false });
        scope.names.set(name, { kind: "fn", fnIdx, intReturn: false });
      }
      if (exports) exports.fns.set(name, fnIdx);
      const fScope = { parent: scope, isGlobal: false, isFunction: true, names: /* @__PURE__ */ new Map() };
      this.blockDepth++;
      const params = node.params.map((p) => {
        const key = this.mangleName(p.name);
        const histId = this.histNames.has(p.name) ? ++this.nSites : 0;
        const defC = p.def ? this.compileExpr(p.def, fScope) : null;
        fScope.names.set(p.name, { kind: "local", key, histId, varKind: null, varip: false, vtype: p.vtype });
        return { key, defC, histId };
      });
      const savedLoopDepth = this.loopDepth;
      this.loopDepth = 0;
      const { stmts, valueC } = this.compileBlockForValue(node.body, fScope);
      this.loopDepth = savedLoopDepth;
      this.blockDepth--;
      fnObj.invoke = (rt, args) => {
        if (rt._fnDepth > 200) throw new Error("Function recursion too deep");
        const L = /* @__PURE__ */ Object.create(null);
        for (let p = 0; p < params.length; p++) {
          const spec = params[p];
          const v = p < args.length && args[p] !== void 0 ? args[p] : spec.defC ? spec.defC(rt, L) : NaN;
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
      if (node.body && node.body.type === "Block" && node.body.body.length) {
        const last = node.body.body[node.body.body.length - 1];
        if (last.type === "ExprStmt") fnObj.intReturn = inferInt(last.expr, this.makeCtx(fScope));
        const en = this.enumOfType(node.retVtype, fScope);
        if (en && last.type === "ExprStmt") this.checkEnumAssign(en, last.expr, `the return value of '${name}()'`, fScope, last.line || node.declLine);
      }
      if (scope.isModule) {
        scope.names.set(name, { kind: "fn", fnIdx, intReturn: !!fnObj.intReturn });
      } else {
        this.fByName.set(name, { kind: "fn", fnIdx, intReturn: !!fnObj.intReturn });
        scope.names.set(name, { kind: "fn", fnIdx, intReturn: !!fnObj.intReturn });
      }
      if (node.isMethod && node.params.length) {
        const recv = node.params[0];
        const rest = node.params.slice(1).map((p) => p.name);
        let key = null;
        if (recv.vtype && /^array</.test(recv.vtype)) {
          const inner = recv.vtype.slice(6, -1);
          const elems = inner === "int" || inner === "float" ? ["array.float"] : inner === "bool" ? ["array.bool"] : inner === "string" ? ["array.string"] : ["array." + this.qualifyTypeName(inner, scope), "array.*"];
          for (const e of elems) this.methods.set(e + "." + name, { fnIdx, params: rest });
          let list = this.arrayMethods.get(name);
          if (!list) this.arrayMethods.set(name, list = []);
          for (const e of elems) list.push({ elem: e === "array.*" ? "*" : e.slice(6), fnIdx, params: rest });
        } else if (recv.vtype) {
          const t = this.lookupType(recv.vtype, scope);
          key = (t ? t.qname : recv.vtype) + "." + name;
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
      const declScope = fnNode.modScope || scope;
      const argC = (idx, a) => {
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
      if (variant === void 0) {
        variant = this.compileSecurityFnVariant(fnIdx);
        this.secFnVariants.set(fnIdx, variant);
      }
      const argCs = this.userCallArgCs(fnIdx, callNode, scope);
      return (rt, L) => {
        const vals = new Array(argCs.length);
        for (let k = 0; k < argCs.length; k++) vals[k] = argCs[k] ? argCs[k](rt, L) : void 0;
        return variant.invoke(rt, vals);
      };
    }
    compileSecurityFnVariant(fnIdx) {
      const node = this.fnNodes[fnIdx];
      const fScope = { parent: node.modScope || null, isGlobal: false, isFunction: true, securityCtx: true, names: /* @__PURE__ */ new Map() };
      this.blockDepth++;
      const params = node.params.map((p) => {
        const key = this.mangleName(p.name);
        const histId = this.histNames.has(p.name) ? ++this.nSites : 0;
        const defC = p.def ? this.compileExpr(p.def, fScope) : null;
        fScope.names.set(p.name, { kind: "local", key, histId, varKind: null, varip: false, vtype: p.vtype });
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
          if (rt._fnDepth > 200) throw new Error("Function recursion too deep");
          const L = /* @__PURE__ */ Object.create(null);
          for (let p = 0; p < params.length; p++) {
            const spec = params[p];
            const v = p < args.length && args[p] !== void 0 ? args[p] : spec.defC ? spec.defC(rt, L) : NaN;
            L[spec.key] = v;
            if (spec.histId) rt.histWrite(spec.histId, v);
          }
          rt._fnDepth = (rt._fnDepth || 0) + 1;
          try {
            return valueC(rt, L);
          } finally {
            rt._fnDepth--;
          }
        }
      };
    }
    // compile a Block into {stmts, valueC}. ALL statements run through `stmts`;
    // `valueC` runs them and returns the last statement's value (na if the
    // last statement produces none). Statement closures return their value.
    compileBlockForValue(block, scope) {
      if (block === null || block === void 0) return { stmts: [], valueC: (rt, L) => NaN };
      if (block.type !== "Block") {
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
        return v === void 0 ? NaN : v;
      };
      return { stmts, valueC };
    }
    // ---------------- expressions ----------------
    compileExpr(node, scope) {
      switch (node.type) {
        case "Num": {
          const v = node.v;
          return () => v;
        }
        case "Str": {
          const v = node.v;
          return () => v;
        }
        case "Color": {
          const v = node.v;
          return () => v;
        }
        case "Bool": {
          const v = node.v;
          return () => v;
        }
        case "Na":
          return () => NaN;
        case "Ident":
          return this.compileIdent(node, scope, 0);
        case "Index":
          return this.compileIndex(node, scope);
        case "Member":
          return this.compileMember(node, scope);
        case "Call":
          return this.compileCall(node, scope);
        case "Tuple": {
          const items = node.items.map((i) => this.compileExpr(i, scope));
          return (rt, L) => items.map((i) => i(rt, L));
        }
        case "Unary": {
          if (node.op === "-") {
            const e = this.compileExpr(node.e, scope);
            return (rt, L) => -e(rt, L);
          }
          if (node.op === "not") {
            const e = this.compileExpr(node.e, scope);
            return (rt, L) => !rt.truthy(e(rt, L));
          }
          this.err("Unknown unary operator " + node.op, node.line);
          break;
        }
        case "Binary": {
          const l = this.compileExpr(node.l, scope);
          const r = this.compileExpr(node.r, scope);
          const ctx = this.makeCtx(scope);
          switch (node.op) {
            case "+":
              return (rt, L) => l(rt, L) + r(rt, L);
            case "-":
              return (rt, L) => l(rt, L) - r(rt, L);
            case "*":
              return (rt, L) => l(rt, L) * r(rt, L);
            case "/": {
              if (inferInt(node.l, ctx) && inferInt(node.r, ctx)) {
                return (rt, L) => {
                  const b = r(rt, L);
                  const a = l(rt, L);
                  return rt.idiv(a, b);
                };
              }
              return (rt, L) => l(rt, L) / r(rt, L);
            }
            case "%":
              return (rt, L) => l(rt, L) % r(rt, L);
            case "==":
              return (rt, L) => l(rt, L) === r(rt, L);
            case "!=":
              return (rt, L) => l(rt, L) !== r(rt, L);
            case "<":
              return (rt, L) => l(rt, L) < r(rt, L);
            case "<=":
              return (rt, L) => l(rt, L) <= r(rt, L);
            case ">":
              return (rt, L) => l(rt, L) > r(rt, L);
            case ">=":
              return (rt, L) => l(rt, L) >= r(rt, L);
            // and/or short-circuit (Pine v5 semantics): the second operand is
            // evaluated only when it can change the result — guarded field and
            // method chains (rows() > 0 and m.row(...).last().f) stay safe
            case "and":
              return (rt, L) => {
                const x = l(rt, L);
                return rt.truthy(x) ? rt.truthy(r(rt, L)) : false;
              };
            case "or":
              return (rt, L) => {
                const x = l(rt, L);
                return rt.truthy(x) ? true : rt.truthy(r(rt, L));
              };
            default:
              this.err("Unknown operator " + node.op, node.line);
          }
          break;
        }
        case "Ternary": {
          const c = this.compileExpr(node.cond, scope);
          const a = this.compileExpr(node.a, scope);
          const b = this.compileExpr(node.b, scope);
          return (rt, L) => rt.truthy(c(rt, L)) ? a(rt, L) : b(rt, L);
        }
        case "If":
          return this.compileIf(node, scope, true);
        case "Switch":
          return this.compileSwitch(node, scope, true);
        default:
          this.err("Unsupported expression: " + node.type, node.line);
      }
    }
    compileIdent(node, scope) {
      const b = this.lookup(node.name, scope);
      if (b) {
        if (b.kind === "fn") this.err(`'${node.name}' is a function; call it with ()`, node.line);
        if (b.kind === "global") {
          if (scope.securityCtx) {
            const g2 = b.gidx;
            return (rt, L) => rt.secGV(g2);
          }
          const g = b.gidx;
          return (rt, L) => rt.gv(g);
        }
        const key = b.key;
        return (rt, L) => L[key];
      }
      if (BUILTIN_SERIES.has(node.name)) {
        const n = node.name;
        return (rt) => rt.src(n, 0);
      }
      switch (node.name) {
        case "bar_index":
          return (rt) => rt.i;
        case "last_bar_index":
          return (rt) => rt.bars.length - 1;
        case "last_bar_time":
          return (rt) => rt.bars.time[rt.bars.length - 1];
        case "time":
          return (rt) => rt.barTime();
        case "time_close":
          return (rt) => rt.barTimeClose();
        case "time_tradingday":
          return (rt) => rt.barTradingDay();
        // round 9: Pine's calendar builtins are both functions (year(time)) and
        // per-bar variables (year) — the variable form reads the current bar's
        // time (the corpus's VWAP script reaches `year % 10` once its
        // fundamentals calls compile)
        case "year":
        case "month":
        case "dayofmonth":
        case "dayofweek":
        case "hour":
        case "minute":
        case "second": {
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
      const offC = this.compileExpr(node.offset, scope);
      if (node.base.type === "Ident") {
        const name = node.base.name;
        const b = this.lookup(name, scope);
        if (b) {
          if (b.kind === "global") {
            const g = b.gidx;
            if (scope.securityCtx) {
              return (rt, L) => {
                const prt = rt.parentRt || rt;
                return prt.gget(g, Math.trunc(offC(rt, L)));
              };
            }
            return (rt, L) => rt.gget(g, Math.trunc(offC(rt, L)));
          }
          if (b.kind === "local") {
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
          if (b.kind === "fn") this.err("Cannot index a function call result", node.line);
        }
        if (BUILTIN_SERIES.has(name)) {
          const n = name;
          return (rt, L) => rt.src(n, Math.trunc(offC(rt, L)));
        }
        const histRead = HISTABLE_BUILTINS[name];
        if (histRead) {
          return (rt, L) => histRead(rt, rt.i - Math.trunc(offC(rt, L)));
        }
        this.err(`Unknown identifier '${name}'`, node.line);
      }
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
      const en = this.enumOf(node.obj, scope);
      if (en) {
        const m = en.members.get(node.name);
        if (!m) this.err(`enum '${en.name}' has no member '${node.name}' (members: ${[...en.members.keys()].join(", ")})`, node.line);
        const v = m.value;
        return () => v;
      }
      if (dotted) {
        const root = dotted.split(".")[0];
        const isNs = NAMESPACES.has(root) || BUILTIN_SERIES.has(root);
        if (isNs) {
          if (FUND_TOKEN_NS.has(root)) {
            const group = root, field = node.name;
            return (rt) => rt.fundField(group, field);
          }
          if (dotted in CONSTS) {
            const v = CONSTS[dotted];
            return () => v;
          }
          if (root === "strategy" && STRATEGY_VARS.has(node.name)) {
            if (scope.securityCtx) this.err(`'${dotted}' is not available inside request.security (strategy state belongs to the chart's symbol)`, node.line);
            const vn = node.name;
            return (rt) => rt.stratVar(vn);
          }
          if (root === "barstate") {
            const k = node.name;
            return (rt) => rt.barstate(k);
          }
          if (root === "syminfo") {
            const k = node.name;
            return (rt) => rt.configValue(k);
          }
          if (root === "timeframe") {
            const k = node.name;
            return (rt) => rt.timeframeValue(k);
          }
          if (root === "format" && node.name === "mintick") return (rt) => rt.config.mintick === void 0 ? NaN : rt.config.mintick;
          if (root === "chart") {
            const k = node.name;
            return (rt) => rt.chartValue(k);
          }
          if (root === "request" && node.obj && node.obj.type === "Member" && node.obj.obj && node.obj.obj.name === "request") {
            const group = node.obj.name;
            if (group !== "security" && group !== "security_lower_tf") {
              const field = node.name;
              return (rt) => rt.fundField(group, field);
            }
          }
          if (dotted === "na") return () => NaN;
          if (VAR_STYLE_FNS.has(dotted)) {
            const siteId = ++this.nSites;
            const name = dotted;
            return (rt, L) => rt.call(name, siteId, []);
          }
          if (DRAWING_NS.has(root) && node.name === "all") {
            const kind = root;
            return (rt) => rt.drawingAll(kind);
          }
          if (IMPLS[dotted] !== void 0) this.err(`'${dotted}' must be called as a function`, node.line);
          if (DRAWING_NS.has(root)) this.err(DRAWING_MSG(dotted), node.line);
          this.err(`Unknown constant '${dotted}'`, node.line);
        }
      }
      if (dotted && node.obj && node.obj.type === "Ident") {
        const mod = this.modulesByName.get(node.obj.name);
        if (mod) {
          if (mod.exports.fns.has(node.name)) this.err(`'${dotted}' must be called as a function`, node.line);
          if (mod.exports.types.has(node.name)) this.err(`'${dotted}' is a type; construct values with ${dotted}.new(...)`, node.line);
          this.err(`'${node.name}' is not exported by library '${mod.path}' (imported as '${node.obj.name}')`, node.line);
        }
      }
      const litType = { Num: "number", Str: "string", Bool: "bool", Color: "color" }[node.obj.type];
      if (litType) this.err(`Cannot access field '${node.name}' on a ${litType} value (user object required)`, node.line);
      const t = this.staticTypeOf(node.obj, scope);
      if (t && !t.fields.some((f) => f.name === node.name)) {
        this.err(`type '${t.qname}' has no field '${node.name}'`, node.line);
      }
      const objC = this.compileExpr(node.obj, scope);
      const fname = node.name;
      return (rt, L) => {
        const o = objC(rt, L);
        if (o === null || o === void 0 || typeof o !== "object" || o.__t === void 0) {
          const got = o === null || o === void 0 ? "na" : Number.isNaN(o) ? "na" : typeof o;
          throw new Error(`Cannot read field '${fname}' of a value of type ${got} (a user object is required)`);
        }
        const v = o[fname];
        return v === void 0 ? NaN : v;
      };
    }
    compileCall(node, scope) {
      const callee = node.callee;
      let dotted = dottedName(callee);
      if (callee.type === "Member") {
        const cen = this.enumOf(callee.obj, scope);
        if (cen) {
          const first = cen.members.keys().next().value;
          if (callee.name === "new") this.err(`'${cen.name}' is an enum type, not a user-defined type \u2014 use a member such as ${cen.name}.${first}`, node.line);
          if (!cen.members.has(callee.name)) this.err(`enum '${cen.name}' has no member '${callee.name}' (members: ${[...cen.members.keys()].join(", ")})`, node.line);
          this.err(`'${dotted}' is an enum member (a const string), not a function`, node.line);
        }
      }
      if (dotted === "input") {
        const defArg = node.args.find((a) => a.name === "defval") || (node.args.length && !node.args[0].name ? node.args[0] : null);
        const defNode = defArg ? defArg.value : null;
        let target = "input.float";
        if (defNode) {
          if (defNode.type === "Ident" && BUILTIN_SERIES.has(defNode.name)) {
            target = "input.source";
            defArg.value = { type: "Str", v: defNode.name, line: defNode.line };
          } else if (defNode.type === "Num") target = defNode.isFloat || !Number.isInteger(defNode.v) ? "input.float" : "input.int";
          else if (defNode.type === "Bool") target = "input.bool";
          else if (defNode.type === "Str") target = "input.string";
          else if (defNode.type === "Color") target = "input.color";
          else if (defNode.type === "Member" && this.enumOf(defNode.obj, scope)) target = "input.enum";
        }
        dotted = target;
      }
      if (dotted === "input.source") {
        const srcArg = node.args.find((a) => a.name === "defval") || (node.args.length && !node.args[0].name ? node.args[0] : null);
        const d0 = srcArg && srcArg.value;
        if (d0 && d0.type === "Ident" && BUILTIN_SERIES.has(d0.name)) {
          srcArg.value = { type: "Str", v: d0.name, line: d0.line };
        }
      }
      if (callee.type === "Member" && callee.name === "new") {
        if (callee.obj && callee.obj.type === "Ident") {
          const t = this.lookupType(callee.obj.name, scope);
          if (t) return this.compileCtorCall(t, node, scope);
        } else if (callee.obj && callee.obj.type === "Member" && callee.obj.obj && callee.obj.obj.type === "Ident") {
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
      if (callee.type === "Member" && callee.obj && callee.obj.type === "Ident") {
        const rootName = callee.obj.name;
        const shadowed = this.lookup(rootName, scope);
        if (!shadowed || shadowed.kind === "module") {
          const mod = this.modulesByName.get(rootName);
          if (mod) {
            if (mod.exports.fns.has(callee.name)) {
              const fnIdx = mod.exports.fns.get(callee.name);
              if (scope.securityCtx) return this.compileSecurityFnCall(fnIdx, node, scope);
              const argCs = this.userCallArgCs(fnIdx, node, scope);
              const callSite = ++this.nCallSites;
              return (rt, L) => {
                const vals = new Array(argCs.length);
                for (let k = 0; k < argCs.length; k++) vals[k] = argCs[k] ? argCs[k](rt, L) : void 0;
                return rt.callUser(fnIdx, vals, callSite);
              };
            }
            if (!NAMESPACES.has(rootName)) {
              if (mod.exports.types.has(callee.name)) {
                this.err(`'${rootName}.${callee.name}' is a type; construct values with ${rootName}.${callee.name}.new(...)`, node.line);
              }
              this.err(`'${callee.name}' is not exported by library '${mod.path}' (imported as '${rootName}')`, node.line);
            }
          }
        }
      }
      if (callee.type === "Ident") {
        const b = this.lookup(callee.name, scope);
        if (b && b.kind === "fn") {
          if (scope.securityCtx) return this.compileSecurityFnCall(b.fnIdx, node, scope);
          const fnIdx = b.fnIdx;
          const argCs = this.userCallArgCs(fnIdx, node, scope);
          const callSite = ++this.nCallSites;
          return (rt, L) => {
            const vals = new Array(argCs.length);
            for (let k = 0; k < argCs.length; k++) vals[k] = argCs[k] ? argCs[k](rt, L) : void 0;
            return rt.callUser(fnIdx, vals, callSite);
          };
        }
        if (!b && !IMPLS[callee.name] && !IMPLS[dotted] && !BUILTIN_SERIES.has(callee.name)) {
          if (scope.securityCtx && this.fByName.has(callee.name)) {
            return this.compileSecurityFnCall(this.fByName.get(callee.name).fnIdx, node, scope);
          }
          this.err(`Unknown function '${callee.name}'`, node.line);
        }
      }
      if (dotted && UNSUPPORTED[dotted]) this.err(UNSUPPORTED[dotted], node.line);
      if (dotted && DRAWING_NS.has(dotted.split(".")[0]) && IMPLS[dotted] === void 0 && !(dotted in CONSTS)) {
        this.err(DRAWING_MSG(dotted), node.line);
      }
      if (callee.type === "Member") {
        const root = dotted ? dotted.split(".")[0] : null;
        const rootBound = root ? this.lookup(root, scope) : null;
        const builtinCall = dotted && (IMPLS[dotted] !== void 0 || UNSUPPORTED[dotted] || dotted in CONSTS);
        const isNamespace = root && (!rootBound || builtinCall) && (NAMESPACES.has(root) || BUILTIN_SERIES.has(root));
        if (!isNamespace) {
          const objC = this.compileExpr(callee.obj, scope);
          const m = callee.name;
          this.checkCollectionEnumCall(callee.obj, m, node.args, scope, node.line);
          if (MATRIX_NUMERIC.has(m)) {
            const et = this.matrixElemTypeOf(callee.obj, scope);
            if (et && et !== "int" && et !== "float") {
              this.err(`matrix.${m}() requires a numeric matrix (matrix<int> or matrix<float>); this is matrix<${et}>`, node.line);
            }
          }
          const mparams = METHODS[m] && METHODS[m].params || this.userMethodParams(m);
          const hasNamed = node.args.some((a) => a.name);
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
            argCs = node.args.map((a) => this.compileExpr(a.value, scope));
          }
          return (rt, L) => {
            const vals = new Array(argCs.length);
            for (let k = 0; k < argCs.length; k++) vals[k] = argCs[k] ? argCs[k](rt, L) : void 0;
            return rt.callMethod(objC(rt, L), m, vals);
          };
        }
      }
      if (dotted && IMPLS[dotted] !== void 0) {
        const impl = IMPLS[dotted];
        if ((dotted.startsWith("array.") || dotted.startsWith("map.")) && node.args.length && !node.args[0].name) {
          this.checkCollectionEnumCall(node.args[0].value, dotted.split(".")[1], node.args.slice(1), scope, node.line);
        }
        if (dotted === "array.new" && callee.targs) {
          const en = this.enumOfType(callee.targs, scope);
          const init = node.args.find((a) => a.name === "initial_value") || (node.args.length > 1 && !node.args[1].name && !node.args[0].name ? node.args[1] : null);
          if (en && init) this.checkEnumAssign(en, init.value, `an element of array<${en.name}>`, scope, node.line);
        }
        if (dotted === "array.from" && callee.targs) {
          const en = this.enumOfType(callee.targs, scope);
          if (en) for (const a of node.args) this.checkEnumAssign(en, a.value, `an element of array<${en.name}>`, scope, node.line);
        }
        if (dotted.startsWith("strategy.")) {
          if (!this.isStrategy) this.err(`'${dotted}' requires a strategy() declaration (this script is an indicator)`, node.line);
          if (scope.securityCtx) {
            if (STRATEGY_ORDER_FNS.has(dotted)) this.err(`'${dotted}' cannot place orders inside request.security: orders are filled on the chart symbol's own bars`, node.line);
            this.err(`'${dotted}' is not available inside request.security (strategy state belongs to the chart's symbol)`, node.line);
          }
        }
        let params = PARAMS[dotted];
        const ignored = IGNORED_PARAMS[dotted];
        if (node.args.some((a) => a.name) && !params && !ignored) {
          this.err(`Named arguments are not supported for '${dotted}'`, node.line);
        }
        const isSecurity = dotted === "request.security" || dotted === "request.security_lower_tf";
        let argCs;
        if (params || ignored) {
          const len = params ? params.length : 0;
          argCs = new Array(len).fill(null);
          let pos = 0;
          for (const a of node.args) {
            if (a.name) {
              const idx = params ? params.indexOf(a.name) : -1;
              if (idx < 0) {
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
          if (dotted === "input.source" && argCs[0] === null) argCs[0] = () => "close";
        } else {
          argCs = node.args.map((a) => this.compileExpr(a.value, scope));
        }
        const name = dotted;
        const siteId = impl.site === false ? -1 : ++this.nSites;
        if (impl.argc !== void 0 && node.args.length < impl.argc) {
          this.err(`'${dotted}' expects at least ${impl.argc} arguments`, node.line);
        }
        if (dotted.startsWith("matrix.")) {
          this.checkMatrixCall(dotted, node, scope);
          if (dotted === "matrix.new" && callee.targs) {
            const et = callee.targs;
            argCs.push(() => et);
          }
        }
        if (isSecurity) {
          return (rt, L) => {
            const vals = new Array(argCs.length);
            for (let k = 0; k < argCs.length; k++) {
              vals[k] = argCs[k] ? k === 2 ? ((subRt) => argCs[2](subRt, L)) : argCs[k](rt, L) : void 0;
            }
            return rt.call(name, siteId, vals);
          };
        }
        if (siteId === -1) {
          return (rt, L) => {
            const vals = new Array(argCs.length);
            for (let k = 0; k < argCs.length; k++) vals[k] = argCs[k] ? argCs[k](rt, L) : void 0;
            return rt.call(name, -1, vals);
          };
        }
        return (rt, L) => {
          const vals = new Array(argCs.length);
          for (let k = 0; k < argCs.length; k++) vals[k] = argCs[k] ? argCs[k](rt, L) : void 0;
          return rt.call(name, siteId, vals);
        };
      }
      if (dotted) {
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
            if (ignored && ignored.includes(a.name)) continue;
            this.err(`Unknown argument '${a.name}' for ${name}`, callNode.line);
          }
        } else if (idx < params.length) pos++;
        const v = this.constEval(a.value);
        if (v.ok) out[params[idx] ?? idx] = v.value;
      }
      return out;
    }
    constEval(node) {
      switch (node.type) {
        case "Num":
        case "Str":
        case "Color":
        case "Bool":
          return { ok: true, value: node.v };
        case "Na":
          return { ok: true, value: NaN };
        case "Unary": {
          if (node.op === "-") {
            const v = this.constEval(node.e);
            return v.ok ? { ok: true, value: -v.value } : { ok: false };
          }
          return { ok: false };
        }
        case "Binary": {
          const a = this.constEval(node.l), b = this.constEval(node.r);
          if (!a.ok || !b.ok) return { ok: false };
          switch (node.op) {
            case "+":
              return { ok: true, value: a.value + b.value };
            case "-":
              return { ok: true, value: a.value - b.value };
            case "*":
              return { ok: true, value: a.value * b.value };
            case "/":
              return { ok: true, value: a.value / b.value };
            default:
              return { ok: false };
          }
        }
        case "Member": {
          const d = dottedName(node);
          if (d && d in CONSTS) return { ok: true, value: CONSTS[d] };
          const en = this.enumOf(node.obj, null);
          if (en) {
            const m = en.members.get(node.name);
            if (m) return { ok: true, value: m.value };
          }
          return { ok: false };
        }
        default:
          return { ok: false };
      }
    }
    // ---------------- scope utils ----------------
    lookup(name, scope) {
      let s = scope;
      while (s) {
        const b = s.names.get(name);
        if (b) return b;
        if (s.noGlobals) return null;
        s = s.parent;
      }
      return this.gByName.get(name) || null;
    }
    mangleName(name) {
      return name + "$" + ++this.mangle;
    }
    // Scope for request.security expressions: built-in series, inputs, ta.*,
    // simple script globals (read from the main context at call time), and —
    // since R13/R14 — the parameters/locals of the enclosing function(s).
    // Locals compile to plain `L[key]` reads and the expression closure is
    // invoked with the ENCLOSING frame, so the argument value is captured at
    // the call site, not re-derived. User functions and history references
    // are still rejected with clear errors.
    restrictedScope(scope) {
      const names = /* @__PURE__ */ new Map();
      let s = scope;
      while (s && s.parent !== null) {
        for (const [n, b] of s.names) if (b.kind === "local") names.set(n, b);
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
        }
      };
    }
  };
  function firstMatrixArg(node) {
    for (const a of node.args) if (!a.name) return a.value;
    for (const a of node.args) if (a.name === "id" || a.name === "id1") return a.value;
    return null;
  }

  // pine-engine/src/engine-helpers.js
  function fromCssSafe(css) {
    try {
      return parseHex(css);
    } catch {
      return null;
    }
  }

  // pine-engine/src/engine.js
  var ScriptRunner = class {
    constructor(compiled, opts = {}) {
      this.compiled = compiled;
      this.bars = opts.bars instanceof BarSeries ? opts.bars : new BarSeries(opts.bars || []);
      this.rt = new ScriptRuntime(compiled, {
        bars: this.bars,
        inputs: opts.inputs,
        config: opts.config,
        realtime: !!opts.realtime
      });
      this.onChange = opts.onChange || null;
      this.lastProcessed = -1;
      this._initialRun();
    }
    _initialRun() {
      if (this.bars.length > 0) this._process(this.bars.length - 1, "history");
    }
    setInputs(inputs) {
      this.rt.inputs = Object.assign(/* @__PURE__ */ Object.create(null), inputs || {});
      this.rt.reset();
      this.lastProcessed = -1;
      if (this.bars.length > 0) this._process(this.bars.length - 1, "inputs");
    }
    setConfig(config) {
      Object.assign(this.rt.config, config || {});
      this.recalcAll();
    }
    // Replace the whole history (and recompute from scratch).
    setHistory(bars) {
      if (bars instanceof BarSeries) this.bars = bars;
      else this.bars.load(bars);
      this.rt.bars = this.bars;
      this.rt.reset();
      this.lastProcessed = -1;
      if (this.bars.length > 0) this._process(this.bars.length - 1, "history");
    }
    // Live update of the forming bar (a "tick"): recomputes ONE bar.
    onTick(bar) {
      this.bars.updateBar(bar);
      this._process(this.bars.length - 1, "tick");
    }
    // New bar arrives: appends and computes it (commits the previous).
    onBar(bar) {
      this.bars.appendBar(bar);
      this._process(this.bars.length - 1, "bar");
    }
    // Feed-style entry point: append or update by bar time.
    applyBar(bar) {
      const kind = this.bars.applyBar(bar);
      if (kind === "stale") return "stale";
      this._process(this.bars.length - 1, kind === "append" ? "bar" : "tick");
      return kind;
    }
    // Bar-replay stepper: make the series be bars 0..n, computed exactly as a
    // from-scratch run over those bars (bar n is the forming bar).
    //
    //  * n < bars.length — cut: bars after n leave the series (their data stays
    //    retained inside it) and the state is restored from the nearest
    //    checkpoint below n, in well under a millisecond.
    //  * n >= bars.length — re-advance over bars the series still retains
    //    (cut away earlier and not replaced since): from the nearest retained
    //    checkpoint when the ladder holds one, else replayed bar by bar.
    //    Result: identical to a from-scratch run over bars 0..n.
    //  * nothing usable — throws, and changes nothing. That is the case when
    //    no cut was made, when a bar that differs from the retained data became
    //    final (a changed forming bar followed by the next bar, a re-sent bar
    //    with other values), or when the forming bar currently differs from
    //    the values the tail was kept for (a tick storm in progress).
    //
    // It never returns a stale or shortened series silently. Forward stepping
    // over new data is onBar()/applyBar().
    truncate(n) {
      if (!Number.isInteger(n) || n < -1) {
        throw new RangeError(`truncate(n): n must be an integer >= -1 (bars are indexed from 0); got ${String(n)}`);
      }
      const bs = this.bars;
      if (n >= bs.length && n > bs.forwardLimit()) {
        const held = `the series holds ${bs.length} bar(s)${bs.length ? ` (indexes 0..${bs.length - 1})` : ""}`;
        const why = bs.tailBlocked() ? ", and the bars cut away after it are no longer usable because the forming bar changed since the cut" : bs.forwardLimit() >= bs.length ? `, and bars up to index ${bs.forwardLimit()} can still be re-advanced with truncate(${bs.length}..${bs.forwardLimit()})` : "; nothing cut away is left to re-advance to";
        throw new Error(`truncate(${n}): cannot re-advance \u2014 ${held}${why}. truncate(n) cuts history after index n; to move forward over new bars use onBar()/applyBar(), or load a longer history with setHistory().`);
      }
      if (n >= bs.length) {
        bs.reveal(n + 1);
        this._process(n, "truncate");
        return;
      }
      bs.truncate(n + 1);
      if (bs.length === 0) {
        if (this.rt.ckpts.length) this.rt.rewind();
        else this.rt.reset();
        this.lastProcessed = -1;
        return;
      }
      this._process(bs.length - 1, "truncate");
    }
    recalcAll() {
      this.rt.reset();
      this.lastProcessed = -1;
      if (this.bars.length > 0) this._process(this.bars.length - 1, "recalc");
    }
    _process(i, mode) {
      if (this.rt.error) return;
      try {
        this.rt.execBar(i, mode === "truncate");
      } catch (e) {
        if (this.onChange) this.onChange(this, { mode: "error", error: this.rt.error });
        return;
      }
      this.lastProcessed = i;
      const ev = {
        mode,
        index: i,
        from: mode === "tick" || mode === "bar" ? i : 0,
        realtime: mode === "tick",
        confirmed: i < this.bars.length - 1
      };
      if (this.onChange) this.onChange(this, ev);
    }
    // Live output objects (NumBuf-backed; call .toArray() to copy).
    outputs() {
      return this.rt.outputs;
    }
    outputsSnapshot() {
      return this.rt.outputsSnapshot();
    }
    inputSpecs() {
      return this.rt.inputSpecList();
    }
    error() {
      return this.rt.error;
    }
    runtime() {
      return this.rt;
    }
    // Round 8 (R2): the runtime.log / runtime.warning records, oldest first, in
    // bar order: { level: 'log' | 'warning', message, bar, time } — `bar` is the
    // bar index the call ran on, `time` that bar's time (what `time` returns).
    // At most 1000 per runner (the most recent). Copies, so the host may keep
    // or change them freely: the engine keeps its own.
    logs() {
      const a = this.rt.logRecords;
      const out = new Array(a.length - this.rt.logStart);
      for (let k = this.rt.logStart, j = 0; k < a.length; k++, j++) {
        const r = a[k];
        out[j] = { level: r.level, message: r.message, bar: r.bar, time: r.time };
      }
      return out;
    }
    // Convenience: plot values by plot title or zero-based plot index.
    plotValues(titleOrIndex) {
      if (typeof titleOrIndex === "number") {
        const plots = this.rt.outputs.filter((o) => o.kind === "plot");
        return plots[titleOrIndex] ? plots[titleOrIndex].values : null;
      }
      for (const o of this.rt.outputs) {
        if (o.kind === "plot" && (o.title === titleOrIndex || o.id === titleOrIndex)) return o.values;
      }
      return null;
    }
  };
  return __toCommonJS(index_exports);
})();
