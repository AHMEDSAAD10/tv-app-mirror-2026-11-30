// Build-time: fetch TradingView built-in Pine sources (STD;*) through the local
// mirror, resolve + inline their `import <user>/<lib>/<ver> as <alias>` lines,
// and emit one .pine file per built-in for pine-build/compile.js.
// Library code is pruned to the exports the script actually calls (transitively)
// so descriptors stay small.
//
// Usage:
//   node fetch-source.js                 -> all built-in STUDIES (kind:study)
//   node fetch-source.js chandelier harm -> only names matching the substrings
//
// Writes:
//   scripts/<slug>.pine          inlined source
//   std-names.json               merged map slug -> raw STD wire name
//   scripts/_fetch-report.json   per-script status for the build report
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASE = 'http://127.0.0.1:8288/pine-facade.tradingview.com/pine-facade';
const LIST_FILES = [
  path.join(ROOT, 'pine-facade.tradingview.com', 'pine-facade', 'list-7c2c823b94c56.html'),   // Technicals
  path.join(ROOT, 'pine-facade.tradingview.com', 'pine-facade', 'list-0ceda9546bd118.html'),  // Candlestick patterns
];
const SCRIPTS = path.join(__dirname, 'scripts');
const NAMES_FILE = path.join(__dirname, 'std-names.json');
const REPORT_FILE = path.join(__dirname, 'scripts', '_fetch-report.json');

const ONLY = process.argv.slice(2).map(function (s) { return s.toLowerCase(); });

function enc(s) { return encodeURIComponent(s); }
async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + url.slice(BASE.length, BASE.length + 80));
  return r.json();
}
// get/STD;... may be answered by the mirror's own handler with plain .pine text
// (already-compiled built-ins) or by upstream with a JSON envelope. Accept both.
async function getSource(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + url.slice(BASE.length, BASE.length + 80));
  const t = await r.text();
  if (t.charAt(0) === '{') {
    try { return JSON.parse(t).source; } catch (e) {}
  }
  return t;
}

// ---------------------------------------------------------------- import parsing
// `as <alias>` is OPTIONAL in Pine: `import TradingView/ta/8` is legal and the
// alias defaults to the library name (only the last import may omit it).
// Requiring `as` left the import line in the output and the lib unresolved,
// so calls like `ta.requestUpAndDownVolume(...)` stayed unrewritten and the
// study failed at runtime (net-volume/up-down-volume/volume-delta/CVD).
const IMPORT_RE = /^[ \t]*import[ \t]+([A-Za-z_]\w*)\/([A-Za-z_]\w*)\/(\d+)(?:[ \t]+as[ \t]+([A-Za-z_]\w*))?[^\n]*/gm;
function parseImports(src) {
  const out = [];
  let m;
  IMPORT_RE.lastIndex = 0;
  while ((m = IMPORT_RE.exec(src))) out.push({ user: m[1], lib: m[2], ver: m[3], alias: m[4] || m[2] });
  return out;
}
function stripImports(src) {
  return src.replace(IMPORT_RE, '').replace(/^\n+/, '');
}

// ---------------------------------------------------------------- lib resolution
// Every library's exported functions get canonical names __<libkey>_<fname>, so
// aliases at call sites (TVta.chandelier) rewrite to the same canonical name no
// matter which script imports it. libkey is the sanitized lib name (e.g. "ta").
const libCache = new Map(); // user/lib -> { full, key, names }
const libOrder = [];        // resolved libs, deepest first (declare-before-use safe)

function splitTopLevelBlocks(code) {
  // Pine top-level decls start at column 0 ("name(...) =>"). A new block begins
  // at every column-0 function header or `type <Name>` declaration; everything
  // indented continues the current block. Without the type rule, exported UDT
  // declarations ride inside the previous block (usually `library(...)`) and
  // get dropped by the pruner (zigzag: `__ZigZag_Settings is not defined`).
  const blocks = [];
  let cur = null;
  for (const line of code.split('\n')) {
    // `method name(` defs must start a block too: without it, an exported
    // method definition rode inside the previous block and was pruned away
    // (ZigZag's `method update(` -> "__ZigZag_update is not defined").
    if (!cur
      || /^(?:export[ \t]+)?(?:method[ \t]+)?[A-Za-z_][A-Za-z0-9_]*[ \t]*\(/.test(line)
      || /^type[ \t]+[A-Za-z_]/.test(line)) {
      if (cur) blocks.push(cur);
      cur = { head: line, lines: [line] };
    } else {
      cur.lines.push(line);
    }
  }
  if (cur) blocks.push(cur);
  return blocks.map(function (b) { return { head: b.head, code: b.lines.join('\n') }; });
}

// A block's prune key: the function name for function heads (incl. `method`
// exports), the type name for `type <Name>` heads, else the first word.
function blockKey(head) {
  const t = /^type[ \t]+([A-Za-z_]\w*)/.exec(head);
  if (t) return t[1];
  const f = /^(?:method[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)/.exec(head);
  return f ? f[1] : null;
}

function renameExportedNames(libSrc, key) {
  const names = new Set();
  const methods = new Set();
  const decl = /^[ \t]*export[ \t]+(?:(?:method|type|varip|simple|series)\b[ \t]*)*([A-Za-z_]\w*)/gm;
  const mdecl = /^[ \t]*export[ \t]+method[ \t]+([A-Za-z_]\w*)/gm;
  let d;
  while ((d = decl.exec(libSrc))) names.add(d[1]);
  while ((d = mdecl.exec(libSrc))) methods.add(d[1]);
  // Method exports keep their BARE name everywhere: the transpiler binds
  // method-style calls (inst.f(...)) to `method f(...)` defs by name, and
  // renaming them would orphan every main-side call site (auto-pitchfork's
  // `zigZag.update()`). A same-name PLAIN overload (ValueAtTime ships both
  // shapes) IS renamed canonically — its call sites are those NOT preceded
  // by a dot — so the two defs don't collide in the emitted JS (the
  // transpiler resolves same-name functions last-wins).
  for (const n of names) {
    if (methods.has(n)) continue;
    libSrc = libSrc.replace(new RegExp('\\b' + n + '\\b', 'g'), '__' + key + '_' + n);
  }
  for (const n of methods) {
    libSrc = libSrc.replace(new RegExp('(?<!method[ \t])(?<![.\\w$])' + n + '([ \t]*\\()', 'gm'), '__' + key + '_' + n + '$1');
  }
  libSrc = libSrc.replace(/^[ \t]*export[ \t]+/gm, '');
  return {
    code: libSrc,
    names: Array.from(names).map(function (n) { return '__' + key + '_' + n; }),
    methods: Array.from(methods),
  };
}
function rewriteAliasCalls(code, alias, subKey) {
  return code.replace(new RegExp('\\b' + alias + '\\.(\\w+)[ \\t]*\\(', 'g'), '__' + subKey + '_$1(');
}

// Code scanning helpers: TV's compiler accepts constructs the transpiler does
// not; normalize at fetch time (main sources AND inlined libraries). All
// scanners are string- and comment-aware (strings are single-line after the
// first pass; comments can contain unbalanced parens).
function codePart(line) {
  let inStr = false, esc = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (esc) { esc = false; continue; }
    if (c === '\\') { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (!inStr && c === '/' && line[i + 1] === '/') return line.slice(0, i);
  }
  return line;
}
function parenDelta(code) {
  let inStr = false, esc = false, n = 0;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (esc) { esc = false; continue; }
    if (c === '\\') { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === '(' || c === '[') n++;
    else if (c === ')' || c === ']') n--;
  }
  return n;
}
// Join statements spanning lines: a line whose code parens/brackets are
// unbalanced at EOL continues on the following lines (TV multi-line
// signatures, long expressions, multi-line calls). Also joins operator
// continuations (`x = a +\n    b`) when the next line is indented.
// Without this, the transpiler treats each fragment as its own statement and
// silently drops or free-var-breaks the script (moon-phases anomalyMoon).
function joinContinuations(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = codePart(raw).trim();
    if (!trimmed) { out.push(raw); i++; continue; }
    const indent = /^[ \t]*/.exec(raw)[0];
    let buf = trimmed;
    let bal = parenDelta(buf);
    let merged = false;
    while (true) {
      if (bal > 0 && i + 1 < lines.length) {
        let j = i + 1;
        let c2 = '';
        while (j < lines.length) { const c = codePart(lines[j]).trim(); if (c) { c2 = c; break; } j++; }
        if (!c2) break;
        buf += ' ' + c2;
        bal += parenDelta(c2);
        i = j;
        merged = true;
        continue;
      }
      if (bal <= 0 && i + 1 < lines.length && /^[ \t]/.test(lines[i + 1])) {
        const lastCh = buf[buf.length - 1];
        const endsBinop = /[+\-*/%=<>?:&|^,]/.test(lastCh) && !/=>$/.test(buf) && lastCh !== '>';
        // Symmetric case: the NEXT line STARTS with a binary operator and is
        // indented deeper — Pine's continuation form. Without joining, a long
        // such chain makes the transpiler silently drop the whole unit
        // (moon-phases: 12-line `dev = ...`, cur/moonPhase def lost, empty
        // study). Never join a block header (`if x` + `-y`) or a def header,
        // and never join a switch default arm (`=> value`).
        const nextRaw = lines[i + 1];
        const nextCode = codePart(nextRaw).trim();
        const nextIndent = /^[ \t]*/.exec(nextRaw)[0].length;
        const startsBinop = /^[+\-*/%<>&|^?]/.test(nextCode) &&
          nextIndent > /^[ \t]*/.exec(raw)[0].length &&
          !/^(if|else|for|while|switch)\b/.test(buf) &&
          !/=>$/.test(buf);
        if (endsBinop || startsBinop) {
          const c2 = nextCode;
          if (c2) { buf += ' ' + c2; bal += parenDelta(c2); i++; merged = true; continue; }
        }
      }
      break;
    }
    // CRITICAL: untouched lines keep their RAW form — trimming every line
    // destroyed block indentation (`if` bodies), which the transpiler needs.
    // A MERGED line keeps the first line's own indentation for the same
    // reason: flattening a multi-line call that sat inside a loop/method body
    // to column 0 breaks the block (gaps.pine's registerNewGap).
    out.push(merged ? indent + buf : raw);
    i++;
  }
  return out;
}
// Strip type qualifiers/annotations from def signature params. The transpiler
// binds params correctly only for bare names or 1-token types (`float a`);
// qualifier words (`series|simple|const|varip`) make it SILENTLY DROP the
// whole compilation unit or mis-bind (probed: f(series int length) -> empty
// body; kaufman -> transpile throw). Defaults are kept (`n = na` works).
// Method receivers (`T this`) are kept verbatim — the transpiler binds them
// by that exact shape.
function stripParamTypes(line) {
  const m = /^(export[ \t]+)?(method[ \t]+)?([A-Za-z_][A-Za-z0-9_.]*)[ \t]*\(/.exec(line);
  if (!m || !/=>[ \t]*$/.test(line)) return line;
  const isMethod = !!m[2];
  const open = line.indexOf('(');
  let depth = 0, inStr = false, esc = false, close = -1;
  for (let i = open; i < line.length; i++) {
    const c = line[i];
    if (esc) { esc = false; continue; }
    if (c === '\\') { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') { depth--; if (depth === 0) { close = i; break; } }
  }
  if (close < 0) return line;
  const paramsSrc = line.slice(open + 1, close);
  const tail = line.slice(close);
  const parts = [];
  let d = 0, cur = '', inS = false, e2 = false;
  for (const ch of paramsSrc) {
    if (e2) { cur += ch; e2 = false; continue; }
    if (ch === '\\') { cur += ch; e2 = true; continue; }
    if (ch === '"') { inS = !inS; cur += ch; continue; }
    if (inS) { cur += ch; continue; }
    if (ch === '(' || ch === '[') { d++; cur += ch; continue; }
    if (ch === ')' || ch === ']') { d--; cur += ch; continue; }
    if (ch === ',' && d === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  const rebuilt = parts.map(function (p, idx) {
    const param = p.trim();
    if (!param) return param;
    let namePart = param, defPart = null;
    let d2 = 0, inS2 = false, es2 = false;
    for (let i = 0; i < param.length; i++) {
      const ch = param[i];
      if (es2) { es2 = false; continue; }
      if (ch === '\\') { es2 = true; continue; }
      if (ch === '"') { inS2 = !inS2; continue; }
      if (inS2) continue;
      if (ch === '(' || ch === '[') { d2++; continue; }
      if (ch === ')' || ch === ']') { d2--; continue; }
      if (ch === '=' && d2 === 0 && param[i + 1] !== '=') {
        namePart = param.slice(0, i);
        defPart = param.slice(i + 1);
        break;
      }
    }
    const tokens = namePart.trim().split(/\s+/).filter(Boolean);
    let out;
    if (isMethod && idx === 0) {
      // Method receiver: the transpiler binds `this`/`data` only when the
      // receiver keeps its TYPE (`Gap this`, `__ValueAtTime_Data data` —
      // probed: bare `this` leaves the method undispatched). Drop only the
      // qualifier words; generic types (map<..>, array<..>) survive the
      // split/join round-trip.
      out = tokens.filter(function (t) { return !/^(series|simple|const|varip)$/.test(t); }).join(' ');
    } else {
      out = tokens.length ? tokens[tokens.length - 1] : '';
    }
    if (defPart !== null) out += ' = ' + defPart.trim();
    return out;
  }).join(', ');
  return line.slice(0, open + 1) + rebuilt + tail;
}
function normalizePine(src) {
  // Library sources come back CRLF; main sources LF. Every scanner below
  // anchors on `$`, which silently fails on a trailing `\r` (a single-line
  // typed def in a lib then never gets its qualifiers stripped, and the
  // transpiler drops it -> free-variable at runtime). Normalize first.
  src = src.replace(/\r\n?/g, '\n');
  // Leading TABS silently break the transpiler's indentation model (probed:
  // a tab-indented line inside a function body makes it emit nothing for the
  // unit). TV sources mix tabs and spaces (moon-phases). Expand to 4 spaces.
  src = src.replace(/^[ \t]+/gm, function (m) { return m.replace(/\t/g, '    '); });
  src = src.replace(/"(?:\\.|[^"\\])*"/gs, (s) => s.replace(/\r?\n[ \t]*/g, '\\n'));
  const lines = joinContinuations(src.split('\n'));
  return lines.map(function (line) { return stripParamTypes(line); }).join('\n');
}

// Re-push a (possibly cached) lib into libOrder WITH its nested deps: libOrder
// must hold every lib this script needs, deepest first (declare-before-use).
function ensureInOrder(entry) {
  if (libOrder.indexOf(entry) >= 0) return;
  for (const sub of entry.subs) ensureInOrder(sub);
  libOrder.push(entry);
}

async function resolveLib(user, lib) {
  const ck = user + '/' + lib;
  if (libCache.has(ck)) {
    // Cache hit. libOrder is per-script (reset by fetchBuiltIn after use) and
    // the pruner inlines exactly the libs in libOrder — a cached lib MUST be
    // re-pushed for this script, WITH its nested deps (ta imports
    // RelativeValue; missing the nested dep left call refs without defs in
    // every script after the first user of that lib).
    const cached = libCache.get(ck);
    ensureInOrder(cached);
    return cached;
  }
  const info = await getJSON(BASE + '/get_lib_export_data/' + enc(user) + '/' + enc(lib) + '/last');
  const part = info.libInfo.scriptIdPart;      // PUB;<hash>
  const ver = info.libInfo.version;
  const j = await getJSON(BASE + '/get/' + enc(part) + '/' + enc(ver));
  const key = String(lib).replace(/[^A-Za-z0-9]/g, '') || 'lib';
  const entry = { full: null, key: key, names: [], methods: [], subs: [], blocks: null };
  libCache.set(ck, entry);
  let src = j.source;
  src = normalizePine(src);
  const subs = parseImports(src);
  for (const im of subs) {
    const sub = await resolveLib(im.user, im.lib);
    entry.subs.push(sub);
    // Rewrite only EXPORTED names: `alias.x` where x is not an export is the
    // PINE BUILT-IN namespace (e.g. a lib importing TradingView/ta as `ta`
    // still calls built-in ta.crossover) and must stay untouched.
    const prefix = '__' + sub.key + '_';
    for (const canon of sub.names) {
      const orig = canon.slice(prefix.length);
      if (sub.methods.indexOf(orig) >= 0) continue;   // method-style calls bind by bare name
      src = src.replace(new RegExp('\\b' + im.alias + '\\.' + orig + '\\b', 'g'), canon);
    }
  }
  src = stripImports(src);
  // The library() annotation is a compile-time declaration; the transpiler
  // emits it as a bare runtime call (probed: `library is not defined`).
  src = src.replace(/^[ \t]*library\([^\n]*$/m, '');
  const rn = renameExportedNames(src, key);
  entry.full = rn.code;
  entry.names = rn.names;
  entry.methods = rn.methods;
  entry.blocks = splitTopLevelBlocks(rn.code);
  libOrder.push(entry);
  return entry;
}

// Keep only the functions the script (transitively) calls: seed from canonical
// calls in the MAIN source, expand through any call to another block's function
// (canonical __lib_name calls and bare same-lib helpers like zone()/flag()).
function pruneLib(entry, mainSrc) {
  const pre = '__' + entry.key + '_';
  const byFn = new Map();          // top-level fn/type name -> first block with that key
  for (const b of entry.blocks) {
    const key = blockKey(b.head);
    if (key && !byFn.has(key)) byFn.set(key, b);
  }
  const kept = new Set();
  // Word-based matching (not call-based): types are referenced as annotations
  // (`__ZigZag_Settings settings = na`) with no `(` after them.
  const wordRe = function (name) { return new RegExp('\\b' + name + '\\b'); };
  for (const n of entry.names) {                     // entry.names are canonical (renamed)
    if (byFn.has(n) && wordRe(n).test(mainSrc)) kept.add(n);
  }
  if (!kept.size) return '';
  const fnNames = Array.from(byFn.keys());
  let changed = true;
  while (changed) {
    changed = false;
    for (const fn of Array.from(kept)) {
      const b = byFn.get(fn);
      if (!b) continue;
      for (const other of fnNames) {
        if (kept.has(other) || other === fn) continue;
        if (wordRe(other).test(b.code)) { kept.add(other); changed = true; }
      }
    }
  }
  const out = [];
  for (const b of entry.blocks) {
    const key = blockKey(b.head);
    if (!key) { out.push(b.code); continue; }             // stray top-level lines
    if (byFn.get(key) === b && kept.has(key)) out.push(b.code);  // kept fn/type
    else if (!byFn.has(key)) out.push(b.code);            // non-function head (defensive)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Global pruning across ALL inlined libs. Seed ONLY from the MAIN source:
//   - canonical __Lib_name references (word match, so UDT annotations count)
//   - lib method calls (`zz.update(`) for the libs' exported methods
// then expand transitively through kept blocks: any canonical reference and
// any bare same-lib helper name found in a kept block keeps its def.
// (Seeding from the libs' own full code instead kept EVERY export and
// ballooned descriptors to the whole ta lib; seeding per-lib from the main
// alone missed nested lib->lib calls — TechnicalRating -> ta.ema.)
// A block's global keep-key. Renamed def heads already carry the canonical
// name (`__ta_chandelier(`), so blockKey(head) returns it verbatim — building
// '__' + key + '_' + that would double the prefix and never match the kept
// set. Bare heads (methods, helpers) get the canonical prefix added here.
function gkey(l, head) {
  const local = blockKey(head);
  if (!local) return null;
  return local.indexOf('__' + l.key + '_') === 0 ? local : '__' + l.key + '_' + local;
}

function pruneAll(libs, mainSrc) {
  const wordRe = function (n) { return new RegExp('\\b' + n + '\\b'); };
  const canonIndex = new Map();    // __Lib_name -> { lib, local, isMethod }
  for (const l of libs) {
    const pre = '__' + l.key + '_';
    for (const canon of l.names) {
      const local = canon.slice(pre.length);
      canonIndex.set(canon, { lib: l, local: local, isMethod: l.methods.indexOf(local) >= 0 });
    }
  }
  const kept = new Set();          // canonical keys incl. non-exported helper blocks
  for (const [canon, ref] of canonIndex) {
    if (ref.isMethod) {
      // method-style call site in the main source (`zz.update(`)
      if (new RegExp('\\.\\s*' + ref.local + '\\s*\\(').test(mainSrc)) kept.add(canon);
    } else if (wordRe(canon).test(mainSrc)) kept.add(canon);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const l of libs) {
      for (const b of l.blocks) {
        const gk = gkey(l, b.head);
        if (!gk || !kept.has(gk)) continue;
        for (const canon of canonIndex.keys()) {
          if (!kept.has(canon) && wordRe(canon).test(b.code)) { kept.add(canon); changed = true; }
        }
        for (const b2 of l.blocks) {
          const gk2 = gkey(l, b2.head);
          if (!gk2) continue;
          if (!kept.has(gk2) && wordRe(blockKey(b2.head)).test(b.code)) { kept.add(gk2); changed = true; }
        }
      }
    }
  }
  return libs.map(function (l) {
    let any = false;
    const out = [];
    for (const b of l.blocks) {
      const gk = gkey(l, b.head);
      if (!gk) continue;                     // stray comments drop with the lib
      if (kept.has(gk)) { out.push(b.code); any = true; }
    }
    return any ? out.join('\n').replace(/\n{3,}/g, '\n\n').trim() : '';
  });
}

// ---------------------------------------------------------------- feature pass
// Transpiler namespace gaps, fixed at fetch time (main sources AND inlined
// lib code, which uses the same constructs):
//   - method-syntax calls on label handles (`this.lb.set_text(t)`) emit as
//     unbound property calls; rewrite to the function form the transpiler
//     supports (`label.set_text(id, t)`). The label namespace form itself is
//     left untouched.
//   - max_bars_back(source, n) is a compile-time buffer hint the transpiler
//     emits as a bare free call; strip the statement.
//   - ticker.standard(x) has no namespace in the emitted code; rewritten to a
//     Pine identity helper that fetchBuiltIn injects into the main source.
// The transpiler emits `x = switch` arms as a bare if/else chain but DISCARDS
// each branch's value: the variable is never assigned, so every later read is
// a free variable (net-volume/up-down-volume/volume-delta/CVD died this way;
// 24-hour-volume/bbtrend/linear-regression-channel silently plotted nothing).
// Lower the switch to a nested ternary, which the transpiler binds correctly.
function rewriteSwitchAssignments(code) {
  const lines = code.split('\n');
  const out = [];
  const HEAD = /^([ \t]*)(var[ \t]+)?([A-Za-z_]\w*)[ \t]*=[ \t]*switch[ \t]*$/;
  let i = 0;
  while (i < lines.length) {
    const m = HEAD.exec(lines[i]);
    if (!m) { out.push(lines[i]); i++; continue; }
    const baseIndent = m[1].length;
    const arms = [];
    let j = i + 1, ok = true, sawDefault = false;
    while (j < lines.length) {
      const ln = lines[j];
      if (!ln.trim() || /^[ \t]*\/\//.test(ln)) { j++; continue; }
      const ind = /^[ \t]*/.exec(ln)[0].length;
      if (ind <= baseIndent) break;
      const k = ln.indexOf('=>');
      if (k < 0) { ok = false; break; }
      const cond = ln.slice(0, k).trim();
      const val = ln.slice(k + 2).trim();
      if (!val) { ok = false; break; }
      if (!cond) { if (sawDefault) { ok = false; break; } sawDefault = true; }
      arms.push({ cond: cond, val: val, isDefault: !cond });
      j++;
    }
    if (!ok || !arms.length || !sawDefault || !arms[arms.length - 1].isDefault) {
      out.push(lines[i]); i++; continue;
    }
    let expr = arms[arms.length - 1].val;
    for (let a = arms.length - 2; a >= 0; a--) {
      expr = arms[a].cond + ' ? ' + arms[a].val + ' : ' + expr;
    }
    out.push(m[1] + (m[2] || '') + m[3] + ' = ' + expr);
    i = j;
  }
  return out.join('\n');
}

function applyFeaturePass(code) {
  code = code.replace(/(?<![\w$])((?:[\w$]+\.)*[\w$]+)\.get_text[ \t]*\(\s*\)/g, function (m0, recv) {
    return recv === 'label' ? m0 : 'label.get_text(' + recv + ')';
  });
  code = code.replace(/(?<![\w$])((?:[\w$]+\.)*[\w$]+)\.set_text[ \t]*\(/g, function (m0, recv) {
    return recv === 'label' ? m0 : 'label.set_text(' + recv + ', ';
  });
  code = code.replace(/^[ \t]*max_bars_back\([^\n]*$/gm, '');
  code = code.replace(/ticker\.standard[ \t]*\(/g, '__tickstd(');
  // Pine built-in globals with no transpiler namespace:
  //   - `settlement_as_close.on/off` is an enum namespace passed to
  //     ticker.modify(); the transpiler emits it as a bare free variable
  //     (pivot-points-standard died at load). The arg NAME is untouched;
  //     only the dotted value is lowered.
  //   - `last_bar_index` is read only inside an insufficient-history guard
  //     (`if last_bar_index < N ... runtime.error(...)`); it too emits as a
  //     free variable and throws at load even though the body never runs
  //     (pring's special K). A large constant disables the guard.
  code = code.replace(/(?<![\w$])settlement_as_close\.(on|off)\b/g, function (m0, w) { return w === 'on' ? 'true' : 'false'; });
  code = code.replace(/(?<![\w$])last_bar_index\b/g, '(1e9)');
  code = rewriteCandlePlots(code);
  code = rewriteChartPoint(code);
  code = rewriteSwitchAssignments(code);
  return code;
}

// The transpiler has no `chart.point` namespace: a type annotation
// (`chart.point p = ...`, `var chart.point[] ps = ...`) makes it SILENTLY DROP
// the whole unit (probed: auto-fib-extension's __own_update, the zigzag
// family's pivot builders). Substitute a real UDT `__CPt` (declared by
// fetchBuiltIn before all inlined lib code) with the same fields, and lower
// the constructors to positional `.new(...)`.
function rewriteChartPoint(code) {
  const KEY = 'chart.point.';
  let idx;
  while ((idx = code.indexOf(KEY)) >= 0) {
    const before = idx > 0 ? code[idx - 1] : '';
    if (/[.\w$]/.test(before)) break;
    const afterDot = idx + KEY.length;
    const m = /^([A-Za-z_]\w*)[ \t]*\(/.exec(code.slice(afterDot, afterDot + 40));
    if (!m) break;
    const openParen = afterDot + m[0].length - 1;
    let depth = 0, i = openParen, inStr = false, esc = false, close = -1;
    for (; i < code.length; i++) {
      const c = code[i];
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') { inStr = !inStr; continue; }
      if (inStr) continue;
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0) { close = i; break; } }
    }
    if (close < 0) break;
    const a = splitTopLevelArgs(code.slice(openParen + 1, close)).map(function (x) { return x.trim(); });
    const name = m[1];
    let repl;
    if (name === 'from_index') repl = '__CPt.new(na, ' + a[0] + ', ' + a[1] + ')';
    else if (name === 'from_time') repl = '__CPt.new(' + a[0] + ', na, ' + a[1] + ')';
    else if (name === 'now') repl = '__CPt.new(na, na, ' + a[0] + ')';
    else if (name === 'copy') repl = '__CPt.new(' + a[0] + '.time, ' + a[0] + '.index, ' + a[0] + '.price)';
    else repl = '__CPt.new(' + a.join(', ') + ')';
    code = code.slice(0, idx) + repl + code.slice(close + 1);
  }
  return code.replace(/\bchart\.point\b/g, '__CPt');
}

// plotcandle/plotbar are not in the transpiler's injected namespace (probed:
// emitted as free variables -> the whole study fails). Rewrite to a numeric
// plot of the candle's value argument (4th positional) so the series still
// computes and draws. Candle body/wick rendering is a host capability we do
// not have; the value is faithful.
function splitTopLevelArgs(s) {
  const parts = [];
  let d = 0, cur = '', inS = false, esc = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (esc) { cur += ch; esc = false; continue; }
    if (ch === '\\') { cur += ch; esc = true; continue; }
    if (ch === '"') { inS = !inS; cur += ch; continue; }
    if (inS) { cur += ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') { d++; cur += ch; continue; }
    if (ch === ')' || ch === ']' || ch === '}') { d--; cur += ch; continue; }
    if (ch === ',' && d === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}
function rewriteCandlePlots(code) {
  for (const nm of ['plotcandle', 'plotbar']) {
    let idx;
    while ((idx = code.indexOf(nm + '(')) >= 0) {
      const before = idx > 0 ? code[idx - 1] : '';
      if (/[.\w$]/.test(before)) break;
      let depth = 0, i = idx + nm.length, inStr = false, esc = false, close = -1;
      for (; i < code.length; i++) {
        const c = code[i];
        if (esc) { esc = false; continue; }
        if (c === '\\') { esc = true; continue; }
        if (c === '"') { inStr = !inStr; continue; }
        if (inStr) continue;
        if (c === '(') depth++;
        else if (c === ')') { depth--; if (depth === 0) { close = i; break; } }
      }
      if (close < 0) break;
      const args = splitTopLevelArgs(code.slice(idx + nm.length + 1, close));
      const val = args[3] !== undefined ? args[3].trim() : (args[0] !== undefined ? args[0].trim() : 'close');
      code = code.slice(0, idx) + 'plot(' + val + ')' + code.slice(close + 1);
    }
  }
  return code;
}

// ---------------------------------------------------------------- main flow
function slugify(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'script';
}

async function fetchBuiltIn(entry) {
  libOrder.length = 0;         // defensive: a previously failed fetch leaves stale entries
  const raw = entry.scriptIdPart.slice('STD;'.length);   // e.g. Bull%Bear%Power
  const src0 = await getSource(BASE + '/get/STD;' + enc(raw) + '/' + enc(entry.version));
  if (!src0 || typeof src0 !== 'string' || src0.length < 10) throw new Error('empty source');
  let src = src0;
  src = normalizePine(src);
  const imports = parseImports(src);
  const libRefs = [];
  for (const im of imports) {
    const sub = await resolveLib(im.user, im.lib);
    libRefs.push({ alias: im.alias, entry: sub });
  }
  // Rewrite `alias.Name` (calls AND type annotations) to the canonical
  // `__<libkey>_<Name>`. rewriteAliasCalls only matched call syntax, leaving
  // UDT type annotations (`zigzag.Settings x = na`) as free variables.
  for (const lr of libRefs) {
    const prefix = '__' + lr.entry.key + '_';
    for (const canon of lr.entry.names) {
      const orig = canon.slice(prefix.length);
      if (lr.entry.methods.indexOf(orig) >= 0) continue;   // method-style calls bind by bare name
      src = src.replace(new RegExp('\\b' + lr.alias + '\\.' + orig + '\\b', 'g'), canon);
    }
  }
  // unresolved references (alias used without a known export, e.g. UDT fields)
  const loose = [];
  for (const lr of libRefs) {
    const re = new RegExp('\\b' + lr.alias + '\\.[A-Za-z_][A-Za-z0-9_]*', 'g');
    let m;
    while ((m = re.exec(src))) loose.push(m[0]);
  }
  src = stripImports(src);
  // Method sanity: two inlined libs (or a lib + the script's own code)
  // exporting the same method name would emit two same-name functions whose
  // dispatch is last-wins — wrong values silently. Fail the script loudly.
  const seenMethods = new Map();
  for (const l of libOrder) {
    for (const m of l.methods) {
      if (seenMethods.has(m)) throw new Error('method name collision: ' + m + ' (' + seenMethods.get(m) + ' vs ' + l.key + ')');
      seenMethods.set(m, l.key);
    }
  }
  for (const [m, lk] of seenMethods) {
    if (new RegExp('^method[ \t]+' + m + '[ \t]*\\(', 'm').test(src)) {
      throw new Error('method name collision with script: ' + m + ' (' + lk + ')');
    }
  }
  // Script-side PLAIN defs sharing a lib method name shadow the method at
  // runtime: both emit as same-name `function <name>` and the script-local
  // one wins, hijacking every `x.<name>()` call (probed: auto-fib-retracement
  // class — p.f(2.0) returned the zero-arg result). Rename the script's def
  // and bare call sites to __own_<name>; method-style calls (x.f()) are
  // protected by the `.` lookbehind.
  for (const m of seenMethods.keys()) {
    const ownDef = new RegExp('^(?:' + m + '[ \t]*\\()[^\\n]*=>[ \t]*$', 'm');
    if (!ownDef.test(src)) continue;
    src = src.replace(new RegExp('(?<![.\\w$])' + m + '(?![\\w$])', 'g'), '__own_' + m);
  }
  // Feature pass on the main source; ticker.standard gets a Pine identity
  // helper injected right after the version comment (def-before-use).
  src = applyFeaturePass(src);
  if (/__tickstd\(/.test(src)) {
    src = src.replace(/(^[ \t]*\/\/@version=\d+[^\n]*\n)/m, '$1\n__tickstd(s) =>\n    s\n\n');
  }
  const libCodes = pruneAll(libOrder, src);
  const libCode = libCodes.filter(function (c) { return c; })
    .map(function (c) { return applyFeaturePass(c).replace(/^[ \t]*\/\/@version=\d+[^\n]*$/gm, '').trim() + '\n'; }).join('\n');
  // Method-def presence: a `.name(` call in the script needs its
  // `method name(` def in the pruned lib code, else the transpiler emits an
  // unbound property call (free variable at runtime).
  const missingMethods = [];
  for (const [m, lk] of seenMethods) {
    if (new RegExp('\\.\\s*' + m + '\\s*\\(').test(src) && !new RegExp('^method[ \t]+' + m + '[ \t]*\\(', 'm').test(libCode)) {
      missingMethods.push(lk + '.' + m);
    }
  }
  if (missingMethods.length) throw new Error('missing method definitions: ' + missingMethods.join(', '));
  libOrder.length = 0;
  // The substituted chart.point UDT must be declared before any inlined lib
  // code that builds pivots from it.
  const cptDecl = /__CPt/.test(src) || /__CPt/.test(libCode)
    ? 'type __CPt\n    float time\n    int index\n    float price\n\n' : '';
  // `bid`/`ask` are tick-only built-in series the transpiler never injects, but
  // the volume libs reference them in their tick path (net-volume and friends
  // died on `ask is not defined` at load). Bind to na: every tick branch then
  // compares na and falls through to the close-based branch.
  const bidAskDecl = /(?<![\w.])(?:bid|ask)(?![\w])/.test(libCode)
    ? 'float bid = na\nfloat ask = na\n\n' : '';
  return {
    code: '// ' + entry.scriptName + ' — TradingView built-in (' + entry.scriptIdPart + ' v' + entry.version + ')\n'
      + '// imports inlined + pruned at build time by fetch-source.js\n'
      + src.replace(/^([ \t]*\/\/@version=\d+[^\n]*\n)/, '$1\n' + bidAskDecl + cptDecl + (libCode ? libCode + '\n' : '')),
    libs: libRefs.length, loose: loose, bytes: src.length
  };
}

async function main() {
  const list = LIST_FILES.flatMap(function (f) {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return []; }
  });
  // dedupe by scriptIdPart (candlestick patterns overlap nothing, but be safe)
  const seen = new Set();
  const dedup = list.filter(function (s) {
    if (!s.scriptIdPart || seen.has(s.scriptIdPart)) return false;
    seen.add(s.scriptIdPart);
    return true;
  });
  fs.mkdirSync(SCRIPTS, { recursive: true });
  const names = (() => { try { return JSON.parse(fs.readFileSync(NAMES_FILE, 'utf8')); } catch (e) { return {}; } })();

  const wanted = dedup.filter(function (s) {
    if (!s.scriptIdPart || s.scriptIdPart.indexOf('STD;') !== 0) return false;
    if (s.scriptAccess !== 'open_no_auth') return false;
    if (s.extra && s.extra.kind !== 'study') return false;
    if (ONLY.length) {
      const hay = (s.scriptName + ' ' + s.scriptIdPart).toLowerCase();
      return ONLY.some(function (o) { return hay.indexOf(o) >= 0; });
    }
    return true;
  });

  const report = { fetched: [], failed: [] };
  let i = 0;
  for (const s of wanted) {
    i++;
    const slug = slugify(s.scriptName);
    try {
      const r = await fetchBuiltIn(s);
      fs.writeFileSync(path.join(SCRIPTS, slug + '.pine'), r.code, 'utf8');
      names[slug] = s.scriptIdPart.slice('STD;'.length);
      report.fetched.push({ name: s.scriptName, slug: slug, id: s.scriptIdPart, v: s.version, libs: r.libs, loose: r.loose, bytes: r.bytes });
      process.stdout.write('OK   ' + i + '/' + wanted.length + '  ' + slug + '  (' + r.bytes + ' B, libs ' + r.libs + (r.loose.length ? ', LOOSE ' + r.loose.join(',') : '') + ')\n');
    } catch (e) {
      report.failed.push({ name: s.scriptName, slug: slug, id: s.scriptIdPart, err: String(e && e.message) });
      process.stdout.write('FAIL ' + i + '/' + wanted.length + '  ' + slug + '  ' + (e && e.message) + '\n');
    }
  }
  fs.writeFileSync(NAMES_FILE, JSON.stringify(names, null, 2) + '\n');
  fs.writeFileSync(REPORT_FILE, JSON.stringify(report, null, 2));
  console.log('---\nfetched ' + report.fetched.length + ', failed ' + report.failed.length + ' -> ' + path.basename(REPORT_FILE));
}

if (require.main === module) {
  main().catch(function (e) { console.error('fatal:', e); process.exit(1); });
}

// Exposed for build-time debug harnesses (_dbg-*.js); main() above still only
// runs when this file is the entry script.
module.exports = {
  normalizePine: normalizePine,
  parseImports: parseImports,
  stripImports: stripImports,
  splitTopLevelBlocks: splitTopLevelBlocks,
  renameExportedNames: renameExportedNames,
  rewriteAliasCalls: rewriteAliasCalls,
  pruneLib: pruneLib,
  libOrder: libOrder,
  libCache: libCache,
  getSource: getSource,
  getJSON: getJSON,
  BASE: BASE,
};
