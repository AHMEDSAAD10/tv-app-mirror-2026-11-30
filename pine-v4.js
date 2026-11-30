// pine-v4.js — normalize legacy Pine source (v1–v4) to v5 so PineTS can compile it.
//
// PineTS only accepts `//@version=5` and above (markerless source is treated as
// raw JS and rejected). Published community scripts from the 2019–2022 era are
// usually v4 and use `study(...)` plus un-namespaced built-ins (`atr`, `ema`,
// `crossover`, `max`, ...). This module is a pure, dependency-free string
// rewriter: no runtime packages, so it can run server-side at registration time
// and its output is what gets written to /app-local/pinets/src/<slug>.pine.
//
// The bare->qualified table below mirrors the transpiler's own v4→v5 mapping
// (`getAllPineFunctionNames`), restricted to the namespaces v4 exposed without a
// prefix (`ta`, `math`, `str`). `sum` collides (ta.sum vs math.sum); v4's `sum()`
// was the rolling series sum, so `ta.sum` wins.
'use strict';

// Derived from @opus-aether-ai/pine-transpiler getAllPineFunctionNames() filtered
// to ta/math/str. Only rewritten when used as a call (`name(`) and not part of a
// longer dotted path, so identifiers and method calls are left alone.
var NS_MAP = {
  abs: 'math.abs', sign: 'math.sign', floor: 'math.floor', ceil: 'math.ceil',
  round: 'math.round', round_to_mintick: 'math.round_to_mintick', pow: 'math.pow',
  sqrt: 'math.sqrt', exp: 'math.exp', log: 'math.log', log10: 'math.log10',
  sin: 'math.sin', cos: 'math.cos', tan: 'math.tan', asin: 'math.asin',
  acos: 'math.acos', atan: 'math.atan', todegrees: 'math.todegrees',
  toradians: 'math.toradians', max: 'math.max', min: 'math.min', avg: 'math.avg',
  sum: 'math.sum', random: 'math.random',
  sma: 'ta.sma', ema: 'ta.ema', wma: 'ta.wma', rma: 'ta.rma', vwma: 'ta.vwma',
  swma: 'ta.swma', alma: 'ta.alma', hma: 'ta.hma', linreg: 'ta.linreg',
  smma: 'ta.smma', rsi: 'ta.rsi', stoch: 'ta.stoch', tsi: 'ta.tsi', cci: 'ta.cci',
  mfi: 'ta.mfi', roc: 'ta.roc', mom: 'ta.mom', change: 'ta.change',
  percentrank: 'ta.percentrank', wpr: 'ta.wpr', cmo: 'ta.cmo', ao: 'ta.ao',
  atr: 'ta.atr', tr: 'ta.tr', stdev: 'ta.stdev', variance: 'ta.variance',
  dev: 'ta.dev', highest: 'ta.highest', lowest: 'ta.lowest',
  highestbars: 'ta.highestbars', lowestbars: 'ta.lowestbars', median: 'ta.median',
  mode: 'ta.mode', adx: 'ta.adx', supertrend: 'ta.supertrend', sar: 'ta.sar',
  pivothigh: 'ta.pivothigh', pivotlow: 'ta.pivotlow', cross: 'ta.cross',
  crossover: 'ta.crossover', crossunder: 'ta.crossunder', rising: 'ta.rising',
  falling: 'ta.falling', obv: 'ta.obv', cum: 'ta.cum', accdist: 'ta.accdist',
  vwap: 'ta.vwap', bbands: 'ta.bbands', bb: 'ta.bb', bbw: 'ta.bbw', kc: 'ta.kc',
  kcw: 'ta.kcw', donchian: 'ta.donchian', correlation: 'ta.correlation',
  cov: 'ta.cov', barssince: 'ta.barssince', valuewhen: 'ta.valuewhen',
  macd: 'ta.macd', dmi: 'ta.dmi', tostring: 'str.tostring',
};

function versionOf(src) {
  var m = /\/\/\s*@version\s*=\s*(\d+)/.exec(src);
  return m ? parseInt(m[1], 10) : 0;
}

// `iff(cond, a, b)` -> `(cond) ? (a) : (b)`, innermost first. Balanced-paren scan
// so nested iff() (very common in v4) resolve correctly.
function rewriteIff(src) {
  for (var guard = 0; guard < 500; guard++) {
    var m = /(^|[^\w.])iff\s*\(/.exec(src);
    if (!m) break;
    var at = m.index + m[1].length;
    var j = at + 4, depth = 1, args = [], cur = '';
    while (j < src.length && depth > 0) {
      var ch = src[j];
      if (ch === '(') { depth++; cur += ch; }
      else if (ch === ')') { depth--; if (depth === 0) break; cur += ch; }
      else if (ch === ',' && depth === 1) { args.push(cur); cur = ''; }
      else cur += ch;
      j++;
    }
    args.push(cur);
    if (args.length !== 3) {                    // not an iff() call shape; stop
      break;
    }
    src = src.slice(0, at) + '(' + args[0].trim() + ') ? (' + args[1].trim() +
      ') : (' + args[2].trim() + ')' + src.slice(j + 1);
  }
  return src;
}

function namespaceBuiltins(src) {
  return src.replace(/(?<![\w.$])([a-z_][a-z0-9_]*)\s*\(/g, function (all, fn) {
    var to = NS_MAP[fn];
    return to ? all.replace(/^[a-z_][a-z0-9_]*/, to) : all;
  });
}

// v4 also exposed some built-ins as bare *series variables* (no call): `tr`,
// `vwap`, `obv`, `accdist`. Namespace them when they are a plain reference.
var VAR_MAP = { tr: 'ta.tr', vwap: 'ta.vwap', obv: 'ta.obv', accdist: 'ta.accdist', nz: 'nz' };
function namespaceVars(src) {
  src = src.replace(/(?<![\w.$])(tr|vwap|obv|accdist)\b(?!\s*[=(\[])/g, 'ta.$1');
  // v4 timeframe.* flags were bare (isintraday); v5 needs the timeframe. prefix.
  src = src.replace(/(?<![\w.$])(isintraday|isdwm|isdaily|isweekly|ismonthly|isseconds|isminutes|isrealtime)\b/g, 'timeframe.$1');
  // v4 `interval` (current resolution) -> v5 `timeframe.period`.
  src = src.replace(/(?<![\w.$])interval\b(?!\s*:?=)/g, 'timeframe.period');
  return src;
}

// v4 exposed the current Heikin-Ashi bar series as bare `haOpen`/`haHigh`/
// `haLow`/`haClose`. v5 has no such built-ins, so synthesize them from the HA
// ticker (the script itself does not define them).
function injectHeikinAshi(src) {
  if (!/\bha(Open|High|Low|Close)\b/.test(src)) return src;
  if (/\bha(Open|High|Low|Close)\s*:?=/.test(src)) return src;    // already defined
  var defs = [
    'haOpen = request.security(ticker.heikinashi(syminfo.tickerid), timeframe.period, open)',
    'haHigh = request.security(ticker.heikinashi(syminfo.tickerid), timeframe.period, high)',
    'haLow = request.security(ticker.heikinashi(syminfo.tickerid), timeframe.period, low)',
    'haClose = request.security(ticker.heikinashi(syminfo.tickerid), timeframe.period, close)',
  ].join('\n');
  var m = /(^|\n)([ \t]*)(indicator|strategy)\s*\(/.exec(src);
  if (!m) return src;
  var open = m.index + m[1].length + m[2].length + m[3].length;
  var p = src.indexOf('(', open), depth = 1, j = p + 1;
  while (j < src.length && depth > 0) {
    var ch = src[j];
    if (ch === '(') depth++;
    else if (ch === ')') { depth--; if (depth === 0) break; }
    j++;
  }
  return src.slice(0, j + 1) + '\n' + defs + src.slice(j + 1);
}

// v4 scripts often alias the type enums (`bool_ = input.bool`) and pass them as
// `type=bool_`. Those aliases are unused once the args are converted and upset
// PineTS's transpiler, so blank them out.
function stripTypeAliases(src) {
  return src.replace(/^([ \t]*)([A-Za-z_]\w*)\s*=\s*input\.(bool|int|integer|float|string|source|resolution|timeframe|session|symbol|color|time|price)\s*$/gm,
    '$1$2 = 0');
}

// v4 exposed color constants bare (`red`, `green`, ...); v5 requires `color.red`.
// Only rewrite when it is a plain reference (not `red =` and not `red(`).
var COLOR_CONSTS = ['aqua', 'black', 'blue', 'fuchsia', 'gray', 'green', 'lime',
  'maroon', 'navy', 'olive', 'orange', 'purple', 'red', 'silver', 'teal',
  'white', 'yellow'];
var COLOR_RE = new RegExp('(?<![\\w.$])(' + COLOR_CONSTS.join('|') + ')\\b(?!\\s*[(=])', 'g');
function namespaceColors(src) {
  return src.replace(COLOR_RE, 'color.$1');
}

// v4 `input(defval, title=, type=integer, minval=, maxval=, step=, options=)`
// became the typed v5 helpers. Rewrite each input(...) call: drop the `type=`
// argument, pick the matching helper, and keep only the args that helper owns.
var INPUT_TYPE_FN = {
  integer: 'input.int', float: 'input.float', bool: 'input.bool',
  string: 'input.string', source: 'input.source', resolution: 'input.timeframe',
  timeframe: 'input.timeframe', session: 'input.session', symbol: 'input.symbol',
  color: 'input.color', time: 'input.time', price: 'input.price', '': 'input',
};
var INPUT_ALLOWED = {
  'input.int': { minval: 1, maxval: 1, step: 1, options: 1, tooltip: 1, inline: 1, group: 1, confirm: 1, display: 1, title: 1, defval: 1 },
  'input.float': { minval: 1, maxval: 1, step: 1, options: 1, tooltip: 1, inline: 1, group: 1, confirm: 1, display: 1, title: 1, defval: 1 },
  'input.bool': { tooltip: 1, inline: 1, group: 1, confirm: 1, display: 1, title: 1, defval: 1 },
  'input.string': { options: 1, tooltip: 1, inline: 1, group: 1, confirm: 1, display: 1, title: 1, defval: 1 },
  'input.source': { tooltip: 1, inline: 1, group: 1, display: 1, title: 1, defval: 1 },
  'input.timeframe': { options: 1, tooltip: 1, inline: 1, group: 1, display: 1, title: 1, defval: 1 },
  'input.session': { options: 1, tooltip: 1, inline: 1, group: 1, display: 1, title: 1, defval: 1 },
  'input.symbol': { tooltip: 1, inline: 1, group: 1, display: 1, title: 1, defval: 1 },
  'input.color': { tooltip: 1, inline: 1, group: 1, display: 1, title: 1, defval: 1 },
  'input.time': { tooltip: 1, inline: 1, group: 1, display: 1, title: 1, defval: 1 },
  'input.price': { tooltip: 1, inline: 1, group: 1, display: 1, title: 1, defval: 1 },
  'input': { title: 1, defval: 1, tooltip: 1, inline: 1, group: 1, display: 1 },
};

function splitTopLevel(s) {
  var out = [], cur = '', depth = 0;
  for (var i = 0; i < s.length; i++) {
    var ch = s[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

// Rewrite every `input(...)` call. Returns src with v4 inputs mapped to v5.
function rewriteInputs(src) {
  var re = /(?<![\w.$])input\s*\(/g;
  var out = '', last = 0, m;
  while ((m = re.exec(src))) {
    var start = m.index;                          // index of 'input'
    var p = src.indexOf('(', start);              // index of '('
    var depth = 1, j = p + 1;
    while (j < src.length && depth > 0) {
      var ch = src[j];
      if (ch === '(') depth++;
      else if (ch === ')') { depth--; if (depth === 0) break; }
      j++;
    }
    var inner = src.slice(p + 1, j);
    var args = splitTopLevel(inner).filter(function (a) { return a.trim() !== ''; });
    var typeName = null, kept = [];
    for (var k = 0; k < args.length; k++) {
      var tm = /^\s*type\s*=\s*([A-Za-z_][\w.]*)\s*$/.exec(args[k]);       // type=integer | type=input.integer
      var pm = /^\s*input\.([A-Za-z_][\w]*)\s*$/.exec(args[k]);           // positional: input.integer
      if (tm) { typeName = tm[1].toLowerCase().replace(/^input\./, ''); continue; }
      if (pm) { typeName = pm[1].toLowerCase(); continue; }
      kept.push(args[k]);
    }
    if (typeName === null) {
      // No explicit type. Only retype when minval/maxval/step/options demand it.
      var has = function (n) { return kept.some(function (a) { return new RegExp('^\\s*' + n + '\\s*=').test(a); }); };
      if (has('options')) typeName = 'string';
      else if (has('minval') || has('maxval') || has('step')) {
        var dv = (kept[0] || '').trim();
        var boundsFrac = kept.some(function (a) { return /^\s*(minval|maxval|step)\s*=\s*-?\d*\.\d/.test(a); });
        typeName = (!boundsFrac && /^-?\d+$/.test(dv)) ? 'integer' : 'float';
      }
    }
    var fn = INPUT_TYPE_FN[typeName === null ? '' : typeName] || 'input';
    var allow = INPUT_ALLOWED[fn] || INPUT_ALLOWED['input'];
    if (typeName !== null) {
      kept = kept.filter(function (a) {
        var nm = /^\s*([A-Za-z_]\w*)\s*=/.exec(a);
        return !nm || allow[nm[1]] === 1;
      });
    }
    out += src.slice(last, start) + fn + '(' + kept.map(function (a) { return a.trim(); }).join(', ') + ')';
    last = j + 1;
    re.lastIndex = j + 1;
  }
  out += src.slice(last);
  return out;
}

// PineTS's transpiler reserves an identifier that v4 allowed as a user variable
// (`range`). Rename it only when the source actually declares it, so user code
// and its references stay consistent.
function renameReserved(src) {
  if (!/(?<![\w.$])range\s*:?=/.test(src)) return src;
  return src.replace(/(?<![\w.$])range\b/g, 'range_var');
}

// v4 `study(..., resolution=...)` has no v5 equivalent; drop the argument.
// Balanced-paren rewrite of the declaration's argument list.
function dropResolutionArg(src) {
  var re = /(^|\n)([ \t]*)(indicator|strategy)\s*\(/g;
  var out = '', last = 0, m;
  while ((m = re.exec(src))) {
    var open = m.index + m[1].length + m[2].length + m[3].length;
    var p = open + 1, depth = 1, j = p;
    while (j < src.length && depth > 0) {
      var ch = src[j];
      if (ch === '(') depth++;
      else if (ch === ')') { depth--; if (depth === 0) break; }
      j++;
    }
    var inner = src.slice(p, j);
    if (!/\bresolution\s*=/.test(inner)) { re.lastIndex = j; continue; }
    var args = splitTopLevel(inner).filter(function (a) { return !/^\s*resolution\s*=/.test(a) && a.trim() !== ''; });
    out += src.slice(last, open + 1) + args.map(function (a) { return a.trim(); }).join(', ') + ')';
    last = j + 1;
    re.lastIndex = j + 1;
  }
  out += src.slice(last);
  return out;
}

// Public: true when the source is pre-v5 and worth normalizing.
// PineTS is stricter than TradingView about integer arguments: `input.int(0,
// minval = 0.)` is accepted upstream but rejected here with "An argument of
// 'literal float' type was used but a 'const int' is expected". Inside every
// `input.int(...)` call, drop a trailing `.`/`.0*` from numeric literals that sit
// outside string literals (tooltips quote such text verbatim).
function coerceIntLiterals(src) {
  var out = '', i = 0, needle = 'input.int(';
  while (i < src.length) {
    var at = src.indexOf(needle, i);
    if (at < 0) { out += src.slice(i); break; }
    out += src.slice(i, at + needle.length);
    var j = at + needle.length, depth = 1, quote = null, buf = '';
    for (; j < src.length; j++) {
      var ch = src[j];
      if (quote) {
        buf += ch;
        if (ch === '\\') { buf += src[j + 1] || ''; j++; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; buf += ch; continue; }
      if (ch === '(') depth++;
      else if (ch === ')') { depth--; if (depth === 0) break; }
      buf += ch;
    }
    buf = buf.replace(/\b(\d+)\.0+\b/g, '$1').replace(/\b(\d+)\.(?=\s*[,)]|\s*$)/g, '$1');
    out += buf + (j < src.length ? ')' : '');
    i = j + 1;
  }
  return out;
}

// v5 moved a few global built-ins into a namespace without removing the call
// sites that older public scripts still use (`tonumber`, `tostring`). Qualify
// them so PineTS resolves them; safe for already-qualified calls.
function qualifyRemovedBuiltins(src) {
  return String(src || '')
    .replace(/(^|[^\w.$])tonumber\s*\(/g, '$1str.tonumber(')
    .replace(/(^|[^\w.$])tostring\s*\(/g, '$1str.tostring(');
}

function needsNormalize(src) {
  var v = versionOf(src);
  if (v > 0) return v < 5;
  // No version marker at all: Pine v5+ requires one, so a markerless script is
  // legacy v3/v4 written before the directive existed. Normalize it too (this is
  // what used to fail with "study is not defined" / "Unexpected token").
  return /(^|\n)[ \t]*(study|strategy|indicator)\s*\(/.test(String(src || ''));
}

// Public: normalize legacy Pine to v5. Idempotent-ish: v5 source passes through
// with only the harmless transforms (nothing to rename when already namespaced).
function toV5(src) {
  src = String(src || '');
  src = src.replace(/\/{2,}[ \t]*@version[ \t]*=[ \t]*\d+/, '//@version=5');
  // Markerless legacy source (or a mangled marker such as `//versionn4`): v5
  // needs the directive on the first line, so add one before anything else.
  if (versionOf(src) === 0) src = '//@version=5\n' + src;
  // A legacy file may carry the marker below a licence header. Pine only reads
  // the directive from line 1, so hoist it and drop the duplicate.
  {
    var lines = src.split(/\r?\n/);
    if (lines.length && lines[0].trim() !== '//@version=5') {
      var at = -1;
      for (var li = 1; li < lines.length; li++) {
        if (lines[li].trim() === '//@version=5') { at = li; break; }
      }
      if (at > 0) {
        lines.splice(at, 1);
        lines.unshift('//@version=5');
        src = lines.join('\n');
      }
    }
  }
  // declaration
  src = src.replace(/(^|\n)([ \t]*)(study|strategy)\s*\(/g, function (m, nl, ind, fn) {
    return nl + ind + (fn === 'study' ? 'indicator(' : 'strategy(');
  });
  src = dropResolutionArg(src);
  // v4 built-ins whose v5 home moved namespace
  src = src.replace(/(^|[^\w.$])security\s*\(/g, '$1request.security(');
  src = src.replace(/(^|[^\w.$])heikinashi\s*\(/g, '$1ticker.heikinashi(');
  src = src.replace(/(^|[^\w.$])tickerid\b/g, '$1syminfo.tickerid');
  src = src.replace(/(^|[^\w.$])timeframe\.period\b/g, '$1timeframe.period');
  // lookahead bool -> barmerge enum
  src = src.replace(/lookahead\s*=\s*false\b/g, 'lookahead = barmerge.lookahead_off');
  src = src.replace(/lookahead\s*=\s*true\b/g, 'lookahead = barmerge.lookahead_on');
  // v4 typed inputs -> v5 input.int/float/... helpers
  src = rewriteInputs(src);
  src = stripTypeAliases(src);
  src = renameReserved(src);
  // iff -> ternary
  src = rewriteIff(src);
  // un-namespaced ta/math/str built-ins and bare color constants
  src = namespaceBuiltins(src);
  src = namespaceVars(src);
  src = namespaceColors(src);
  src = injectHeikinAshi(src);
  src = coerceIntLiterals(src);
  return src;
}

module.exports = { toV5: toV5, needsNormalize: needsNormalize, versionOf: versionOf, coerceIntLiterals: coerceIntLiterals, qualifyRemovedBuiltins: qualifyRemovedBuiltins,
  _internals: { rewriteInputs: rewriteInputs, rewriteIff: rewriteIff, namespaceBuiltins: namespaceBuiltins, namespaceColors: namespaceColors, dropResolutionArg: dropResolutionArg, injectHeikinAshi: injectHeikinAshi } };
