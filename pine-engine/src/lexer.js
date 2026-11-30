// Pine lexer: turns source text into a token stream with Pine's
// newline/indentation block structure.
//
// Tokens: { t: 'id'|'num'|'str'|'color'|'op'|'nl'|'indent'|'dedent'|'eof',
//           v, val?, line, col }
//
// Continuation rules (a physical line joins the previous logical line when):
//   1. brackets are still open from a previous line, or
//   2. the previous line's last token is an operator/comma (but not `=>`,
//      which introduces an indented function body), or
//   3. the line's first token is a binary operator/comma.
// This is slightly more lenient than TradingView's compiler but accepts
// everything TradingView accepts.

const OPS3 = ['===', '!==', '=>>', '...'];
const OPS2 = [':=', '=>', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '::'];
const OPS1 = '+-*/%<>=(),:[]?.&|!~^';
// Trailing tokens that keep a logical line open (=> excluded: body follows).
const CONT_TRAIL = new Set(['+', '-', '*', '/', '%', '<', '>', '=', ':', '?', ',',
  '==', '!=', '<=', '>=', ':=', '+=', '-=', '*=', '/=', '%=', 'and', 'or']);
// Leading tokens that join onto the previous line.
const CONT_LEAD = new Set(['+', '-', '*', '/', '%', '<', '>', ':', '?', ',', '==', '!=', '<=', '>=', 'and', 'or']);

function isDigit(c) { return c >= '0' && c <= '9'; }
function isHex(c) { return isDigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'); }
function isIdStart(c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_'; }
function isIdChar(c) { return isIdStart(c) || isDigit(c); }

export class LexError extends Error {
  constructor(msg, line, col) { super(`${msg} (line ${line}, col ${col})`); this.line = line; this.col = col; }
}

export function lex(src) {
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  const toks = [];
  const indents = [0];
  let bracket = 0;          // open ( and [ across lines
  let lastSig = null;       // last significant token of the current logical line
  let pendingCont = false;  // previous line ended in a continuation state
  const meta = { version: null };
  const verMatch = /^\s*\/\/\s*@version=(\d+)/.exec(src);
  if (verMatch) meta.version = +verMatch[1];

  for (let li = 0; li < lines.length; li++) {
    const raw = lines[li];
    // Blank / comment-only lines are ignored entirely.
    const trimmedEnd = raw.replace(/\s+$/, '');
    if (!trimmedEnd.trim() || trimmedEnd.trim().startsWith('//')) continue;

    // ---- indentation ----
    let col = 0, width = 0;
    while (col < raw.length && (raw[col] === ' ' || raw[col] === '\t')) {
      width += raw[col] === '\t' ? 4 : 1; col++;
    }
    // line continuation? (brackets open, or trailing operator, or leading operator)
    const firstNonWs = raw.slice(col);
    const leadIsCont = (() => {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(firstNonWs);
      const w = m ? m[0] : null;
      if (w && CONT_LEAD.has(w)) return true;
      if (!w && firstNonWs[0] && CONT_LEAD.has(firstNonWs[0])) return true;
      return false;
    })();
    const cont = bracket > 0 || pendingCont || (toks.length > 0 && leadIsCont && lastSig && lastSig.t !== 'nl');
    pendingCont = false;
    if (!cont) {
      // close previous logical line
      if (toks.length && toks[toks.length - 1].t !== 'nl' && toks[toks.length - 1].t !== 'indent' && toks[toks.length - 1].t !== 'dedent') {
        toks.push({ t: 'nl', v: '\\n', line: li + 1, col: 0 });
      }
      const cur = indents[indents.length - 1];
      if (width > cur) {
        indents.push(width);
        toks.push({ t: 'indent', v: '->', line: li + 1, col: col + 1 });
      } else if (width < cur) {
        while (indents.length > 1 && indents[indents.length - 1] > width) {
          indents.pop();
          toks.push({ t: 'dedent', v: '<-', line: li + 1, col: col + 1 });
        }
        if (indents[indents.length - 1] !== width) {
          throw new LexError(`Unindent does not match any outer indentation level (got ${width}, expected ${indents[indents.length - 1]})`, li + 1, col + 1);
        }
      }
    }

    // ---- tokens in the line ----
    let i = col;
    const line = raw;
    while (i < line.length) {
      const c = line[i];
      if (c === ' ' || c === '\t') { i++; continue; }
      if (c === '/' && line[i + 1] === '/') break; // rest-of-line comment
      const tk = { line: li + 1, col: i + 1 };

      // string
      if (c === '"' || c === "'") {
        let j = i + 1, out = '';
        while (j < line.length && line[j] !== c) {
          if (line[j] === '\\') {
            const e = line[j + 1];
            out += e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '\r' : e === '0' ? '\0' : e;
            j += 2;
          } else { out += line[j]; j++; }
        }
        if (j >= line.length) throw new LexError('Unterminated string', li + 1, i + 1);
        tk.t = 'str'; tk.v = out; i = j + 1;
        push(tk); continue;
      }
      // color literal
      if (c === '#' && isHex(line[i + 1]) && isHex(line[i + 2])) {
        let j = i + 1;
        while (j < line.length && isHex(line[j])) j++;
        const hex = line.slice(i + 1, j);
        if (hex.length === 6 || hex.length === 8) {
          tk.t = 'color'; tk.v = '#' + hex;
          if (hex.length === 6) tk.val = (0xFF000000 + parseInt(hex, 16)) >>> 0;
          else tk.val = (parseInt(hex.slice(6, 8), 16) * 0x1000000 + parseInt(hex.slice(0, 6), 16)) >>> 0;
          i = j; push(tk); continue;
        }
      }
      // number
      if (isDigit(c) || (c === '.' && isDigit(line[i + 1]))) {
        let j = i, sawDot = false, sawExp = false;
        while (j < line.length) {
          const d = line[j];
          if (isDigit(d)) { j++; continue; }
          if (d === '.' && !sawDot && !sawExp) { sawDot = true; j++; continue; }
          if ((d === 'e' || d === 'E') && !sawExp && j > i) {
            const n1 = line[j + 1];
            if (isDigit(n1) || ((n1 === '+' || n1 === '-') && isDigit(line[j + 2]))) { sawExp = true; j += 2; continue; }
          }
          break;
        }
        // `0.` / `1.` / `100.` are valid Pine float literals: keep the
        // trailing dot unless the next character starts an identifier, so
        // `1.foo` stays number + member access instead of lexing as a float.
        if (sawDot && !isDigit(line[j - 1]) && isIdStart(line[j])) { j--; sawDot = false; }
        tk.t = 'num'; tk.v = line.slice(i, j); tk.val = +tk.v; tk.isFloat = sawDot || sawExp;
        i = j; push(tk); continue;
      }
      // identifier
      if (isIdStart(c)) {
        let j = i;
        while (j < line.length && isIdChar(line[j])) j++;
        tk.t = 'id'; tk.v = line.slice(i, j); i = j; push(tk); continue;
      }
      // operators
      let op = null, len = 0;
      for (const o of OPS3) if (line.startsWith(o, i)) { op = o; len = 3; break; }
      if (!op) for (const o of OPS2) if (line.startsWith(o, i)) { op = o; len = 2; break; }
      if (!op && OPS1.includes(c)) { op = c; len = 1; }
      if (!op) throw new LexError(`Unexpected character '${c}'`, li + 1, i + 1);
      tk.t = 'op'; tk.v = op; i += len;
      if (op === '(' || op === '[') bracket++;
      if (op === ')' || op === ']') bracket = Math.max(0, bracket - 1);
      push(tk); continue;
    }
    // end of physical line: compute continuation state for the next line
    if (bracket > 0) pendingCont = true;
    else if (lastSig && lastSig.t === 'op' && CONT_TRAIL.has(lastSig.v)) pendingCont = true;
    else if (lastSig && lastSig.t === 'id' && (lastSig.v === 'and' || lastSig.v === 'or')) pendingCont = true;
    else pendingCont = false;
  }
  // final newline + EOF (with trailing dedents)
  if (toks.length && toks[toks.length - 1].t !== 'nl' && toks[toks.length - 1].t !== 'dedent') {
    toks.push({ t: 'nl', v: '\\n', line: lines.length, col: 1 });
  }
  while (indents.length > 1) { indents.pop(); toks.push({ t: 'dedent', v: '<-', line: lines.length, col: 1 }); }
  toks.push({ t: 'eof', v: '<eof>', line: lines.length, col: 1 });
  return { tokens: toks, meta };

  function push(tk) {
    toks.push(tk);
    lastSig = tk;
    if (tk.t === 'id' && (tk.v === 'and' || tk.v === 'or')) { /* treat as operator for continuation */ }
  }
}
