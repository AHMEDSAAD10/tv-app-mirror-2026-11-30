// PineTS compute worker — replaces the transpiler descriptors for every
// Pine-backed study. Loads the single PineTS browser bundle and runs raw Pine
// source against the bars the engine already has.
//
// in : { id, slug, bars:[{t,o,h,l,c,v}], inputs:{in_N:value}, resolution }
// out: { id, ok, rows:[[t, plot0, plot1, ...], ...], plots:[{title,color}],
//        drawings:{labels,lines,boxes,tables,bgcolors}, wire:<graphicsCmds create>, error? }
//
// `wire` is the chart's own non-series graphics payload (same shape the real
// TradingView server sends): PineTS drawings converted to bar ordinals, RGBA
// integer colors and the Dwg* enum codes the study pane views switch on.
// Pine engine: pine-engine v0.8.0 (ESM, bundled to an IIFE) plus the facade
// that exposes the PineTS API this worker is written against.
importScripts('/app-local/pinets/pine-engine.browser.js', '/app-local/pinets/pine-engine-facade.js');

var P = self.createPineEngineFacade(self.PineEngineLib);
self.PineTSLib = P;
var PineTS = P.PineTS;
var Indicator = P.Indicator;

var BASE = '/pine-facade.tradingview.com/pine-facade';
var libCache = new Map();
var srcCache = new Map();

function libSource(user, name, version) {
  var ck = user + '/' + name + '/' + (version || 'last');
  if (libCache.has(ck)) return libCache.get(ck);
  var p = fetch(BASE + '/get_lib_export_data/' + encodeURIComponent(user) + '/' + encodeURIComponent(name) + '/' + (version || 'last'))
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (info) {
      if (!info || !info.libInfo) return null;
      return fetch(BASE + '/get/' + encodeURIComponent(info.libInfo.scriptIdPart) + '/' + encodeURIComponent(info.libInfo.version))
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { return (j && j.source) || null; });
    })
    .catch(function () { return null; });
  libCache.set(ck, p);
  return p;
}

function sourceFor(slug) {
  if (srcCache.has(slug)) return srcCache.get(slug);
  var p = fetch('/app-local/pinets/src/' + encodeURIComponent(slug) + '.pine')
    .then(function (r) { if (!r.ok) throw new Error('source HTTP ' + r.status + ' for ' + slug); return r.text(); });
  srcCache.set(slug, p);
  return p;
}

function toMs(t) { return (typeof t === 'number' && t > 0 && t < 1e11) ? t * 1000 : t; }

// ------------------------------------------------------------------ drawing -> wire
// TradingView pane views (study-pane-views) switch on these exact short codes.
var LABEL_STYLE = {
  style_none: 'n', style_xcross: 'xcr', style_cross: 'cr', style_triangleup: 'tup',
  style_triangledown: 'tdn', style_flag: 'flg', style_circle: 'cir', style_arrowup: 'aup',
  style_arrowdown: 'adn', style_label_up: 'lup', style_label_down: 'ldn', style_label_left: 'llf',
  style_label_right: 'lrg', style_label_center: 'lcn', style_label_left_up: 'luplf',
  style_label_left_down: 'llwlf', style_label_right_up: 'luprg', style_label_right_down: 'llwrg',
  style_square: 'sq', style_diamond: 'dia', style_text_outline: 'to',
};
var LINE_STYLE = { style_solid: 'sol', style_dotted: 'dot', style_dashed: 'dsh', style_arrow_left: 'al', style_arrow_right: 'ar', style_arrow_both: 'ab' };
var BOX_STYLE = { style_solid: 'sol', style_dotted: 'dot', style_dashed: 'dsh', style_arrow_left: 'al', style_arrow_right: 'ar', style_arrow_both: 'ab' };
var POLY_STYLE = { style_solid: 'sol', style_dotted: 'dot', style_dashed: 'dsh', style_arrow_left: 'al', style_arrow_right: 'ar', style_arrow_both: 'ab' };
var EXTEND = { none: 'n', left: 'l', right: 'r', both: 'b' };

// "#RRGGBB"/"#RRGGBBAA" -> RGBA integer (r + g<<8 + b<<16 + a<<24), what
// _rgbaFromInteger() decomposes in the pane views.
function hexToInt(c) {
  if (typeof c !== 'string') return null;
  var s = c.trim();
  if (!s || s.charAt(0) !== '#') return null;
  s = s.slice(1);
  if (s.length === 3) s = s.charAt(0) + s.charAt(0) + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2);
  var r, g, b, a = 255;
  if (s.length === 6) { r = parseInt(s.slice(0, 2), 16); g = parseInt(s.slice(2, 4), 16); b = parseInt(s.slice(4, 6), 16); }
  else if (s.length === 8) { r = parseInt(s.slice(0, 2), 16); g = parseInt(s.slice(2, 4), 16); b = parseInt(s.slice(4, 6), 16); a = parseInt(s.slice(6, 8), 16); }
  else return null;
  if (isNaN(r) || isNaN(g) || isNaN(b) || isNaN(a)) return null;
  return r + 256 * g + 65536 * b + 16777216 * a;
}

function fontType(v) { return v === 'monospace' ? 'monospace' : null; }
function fmtCode(v) {
  var t = String(v == null ? '' : v).toLowerCase();
  var bold = t.indexOf('bold') >= 0, ital = t.indexOf('italic') >= 0;
  if (bold && ital) return 3;
  if (bold) return 1;
  if (ital) return 2;
  return 0;
}
function num(v) { return (typeof v === 'number' && isFinite(v)) ? v : null; }

// xloc: 'bi' -> bar index, 'bt' -> bar time (ms). Everything becomes a 0-based
// row into the bars array the engine sent.
function makeRowMapper(candles) {
  var times = [], byMs = new Map();
  for (var i = 0; i < candles.length; i++) { times.push(candles[i].openTime); byMs.set(candles[i].openTime, i); }
  function atOrBefore(ms) {
    var lo = 0, hi = times.length - 1, res = -1;
    while (lo <= hi) { var mid = (lo + hi) >> 1; if (times[mid] <= ms) { res = mid; lo = mid + 1; } else hi = mid - 1; }
    return res;
  }
  return function (x, xloc) {
    if (typeof x !== 'number' || !isFinite(x)) return null;
    if (xloc === 'bi') { var r = Math.round(x); return (r >= 0 && r < times.length) ? r : null; }
    if (xloc === 'bti') return null;
    if (byMs.has(x)) return byMs.get(x);
    var r2 = atOrBefore(x);
    return r2 >= 0 ? r2 : null;
  };
}

function collectChan(plots, name) {
  var out = [];
  var p = plots[name];
  var d = (p && p.data) || [];
  for (var k = 0; k < d.length; k++) {
    var v = d[k] && d[k].value;
    if (Array.isArray(v)) for (var x = 0; x < v.length; x++) { if (v[x]) out.push(v[x]); }
    else if (v && typeof v === 'object') out.push(v);
  }
  return out;
}

// PineTS emits a drawing object once per bar it is touched on and marks
// deleted ones with `_deleted`. Keep the most recent state of each id and drop
// the deletions, so the wire carries exactly the live drawings.
function liveDrawings(plots, name) {
  var arr = collectChan(plots, name);
  var seen = new Map();
  for (var i = 0; i < arr.length; i++) {
    var it = arr[i];
    if (!it || it._deleted) continue;
    seen.set(it.id != null ? it.id : '#' + i, it);
  }
  return Array.from(seen.values());
}

function buildWire(plots, candles) {
  var rowOf = makeRowMapper(candles);
  var create = {};

  var labels = liveDrawings(plots, '__labels__').map(function (L) {
    var row = rowOf(L.x, L.xloc);
    if (row === null) return null;
    return {
      id: L.id, fo: !!L.force_overlay,
      x: row, y: num(L.y), yl: L.yloc || 'pr',
      t: L.text == null ? '' : String(L.text),
      st: LABEL_STYLE[L.style] || 'n', sz: L.size || 'normal',
      ci: hexToInt(L.color), tci: hexToInt(L.textcolor),
      ta: L.textalign || 'center', tt: L.tooltip || '',
      tf: fontType(L.text_font_family), tfrm: fmtCode(L.text_formatting),
    };
  }).filter(Boolean);

  var lines = liveDrawings(plots, '__lines__').map(function (L) {
    var x1 = rowOf(L.x1, L.xloc), x2 = rowOf(L.x2, L.xloc);
    if (x1 === null || x2 === null) return null;
    if (num(L.y1) === null || num(L.y2) === null) return null;
    return {
      id: L.id, fo: !!L.force_overlay,
      x1: x1, y1: L.y1, x2: x2, y2: L.y2,
      ex: EXTEND[L.extend] || 'n', st: LINE_STYLE[L.style] || 'sol',
      w: (typeof L.width === 'number' ? L.width : 1), ci: hexToInt(L.color),
    };
  }).filter(Boolean);

  var boxes = liveDrawings(plots, '__boxes__').map(function (B) {
    var x1 = rowOf(B.left, B.xloc), x2 = rowOf(B.right, B.xloc);
    if (x1 === null || x2 === null) return null;
    return {
      id: B.id, fo: !!B.force_overlay,
      x1: x1, y1: num(B.top), x2: x2, y2: num(B.bottom),
      c: hexToInt(B.border_color), bc: hexToInt(B.bgcolor),
      ex: EXTEND[B.extend] || 'n', st: BOX_STYLE[B.border_style] || 'sol',
      w: (typeof B.border_width === 'number' ? B.border_width : 1),
      t: B.text == null ? '' : String(B.text), tw: !!B.text_wrap,
      tha: B.text_halign || 'center', tva: B.text_valign || 'center',
      ts: B.text_size || 'normal', tc: hexToInt(B.text_color),
      tf: fontType(B.text_font_family), tfrm: fmtCode(B.text_formatting),
    };
  }).filter(Boolean);

  var polylines = liveDrawings(plots, '__polylines__').map(function (P) {
    var pts = (P.points || []).map(function (pt) { var r = rowOf(pt.x, P.xloc); return r === null ? null : { x: r, y: num(pt.y) }; }).filter(Boolean);
    if (!pts.length) return null;
    return { id: P.id, points: pts, w: (typeof P.width === 'number' ? P.width : 1),
      crv: !!P.curved, cls: !!P.closed, c: hexToInt(P.color), fc: hexToInt(P.fill_color),
      st: POLY_STYLE[P.style] || 'sol', fo: !!P.force_overlay };
  }).filter(Boolean);

  var linefills = liveDrawings(plots, '__linefills__').map(function (F) {
    var l1 = F.line1 && typeof F.line1 === 'object' ? F.line1.id : F.line1;
    var l2 = F.line2 && typeof F.line2 === 'object' ? F.line2.id : F.line2;
    if (l1 == null || l2 == null) return null;
    return { id: F.id, line1: l1, line2: l2, ci: hexToInt(F.color) };
  }).filter(Boolean);

  var tables = [];
  var cells = [];
  var cellSeq = 0;
  liveDrawings(plots, '__tables__').forEach(function (T) {
    tables.push({
      id: T.id, pos: T.position, rows: T.rows, cols: T.columns,
      bgc: hexToInt(T.bgcolor), frmc: hexToInt(T.frame_color),
      frmw: (typeof T.frame_width === 'number' ? T.frame_width : 0),
      brdc: hexToInt(T.border_color), brdw: (typeof T.border_width === 'number' ? T.border_width : 0),
      fo: !!T.force_overlay,
    });
    var grid = T.cells || [];
    for (var r = 0; r < grid.length; r++) {
      var rowCells = grid[r] || [];
      for (var c = 0; c < rowCells.length; c++) {
        var cell = rowCells[c];
        if (!cell) continue;
        cells.push({
          id: ++cellSeq, tid: T.id, row: r, col: c, w: cell.width, h: cell.height,
          t: cell.text == null ? '' : String(cell.text),
          tc: hexToInt(cell.text_color), tha: cell.text_halign || 'center', tva: cell.text_valign || 'center',
          ts: cell.text_size || 'normal', bgc: hexToInt(cell.bgcolor),
          colspan: 1, rowspan: 1, tt: cell.tooltip || '',
          tf: fontType(cell.text_font_family), tfrm: fmtCode(cell.text_formatting),
        });
      }
    }
  });

  if (labels.length) create.dwglabels = [{ styleId: 'labels', data: labels }];
  if (lines.length) create.dwglines = [{ styleId: 'lines', data: lines }];
  if (linefills.length) create.dwglinefills = [{ styleId: 'linefills', data: linefills }];
  if (boxes.length) create.dwgboxes = [{ styleId: 'boxes', data: boxes }];
  if (polylines.length) create.dwgpolylines = [{ styleId: 'polylines', data: polylines }];
  if (tables.length) create.dwgtables = [{ styleId: 'tables', data: tables }];
  if (cells.length) create.dwgtablecells = [{ styleId: 'tableCells', data: cells }];

  if (!Object.keys(create).length) return null;
  return { create: create, erase: [{ action: 'all' }] };
}

// ------------------------------------------------------------------ streaming runtime
// One persistent PineTS stream per study (slug + inputs + bar set). PineTS
// itself provides the TradingView-style execution model we mirror:
//   - historical bars run page by page (progressive paint);
//   - a snapshot of var state is taken before the last bar;
//   - a live tick only re-executes the last bar from that snapshot (~ms), and
//     PineTS throttles same-bar refreshes to 1/s.
// We verified in Node: tick re-execution and history are byte-exact vs a
// fresh full run. A NEW bar invalidates the snapshot, so the engine restarts
// the stream on bar close / older-history load / input change; the transpile
// is the only repeated cost (~0.1-0.4s), the sweep is progressive.
var PAGE = 30000;       // bars per PineTS sweep page: one page = one pass, no per-page sleeps
// PineTS `stream` sleeps `interval` after EVERY page, so the historical sweep
// time = pages * interval. A 1200-bar chart = 20 pages; 300ms/page meant the
// newest (visible) bar was only computed after ~6.3s (measured), so a study
// appeared to crawl in from the past. 16ms makes the same sweep land the
// visible bar in <1s (measured 0.86s) and only costs an idle poll cycle.
var IDLE_INTERVAL = 16; // ms between sweep pages / live fetch cycles

function ChartProvider(candles) {
  this.candles = candles;
  this.queue = [];
}
ChartProvider.prototype.getMarketData = function (ticker, tf, limit, sDate) {
  if (sDate == null) return Promise.resolve(this.candles.slice());
  var q = this.queue; this.queue = [];
  return Promise.resolve(q);
};
ChartProvider.prototype.push = function (cs) { for (var i = 0; i < cs.length; i++) this.queue.push(cs[i]); };

var streams = new Map();   // sid -> rec
var srcPending = new Map(); // slug -> Promise<source>

// ---- study cache (data engine) ----------------------------------------------
// Cache rows live in cloud.db behind serve.js's /api/local/study-cache; the
// key (slug@sha1(source), symbol, tf, sha1(inputs)) is computed server-side —
// the worker just passes its identity through. Every call is fail-soft: a
// down cache answers a miss and the compute happens exactly as before.
var RUN_COUNT = 0; // actual Pine executions: one-shot runs + stream sweeps

function cacheGet(m) {
  if (!m.slug || !m.symbol) return Promise.resolve(null);
  var q = '/api/local/study-cache?slug=' + encodeURIComponent(m.slug)
    + '&symbol=' + encodeURIComponent(m.symbol)
    + '&tf=' + encodeURIComponent(m.resolution || '1')
    + '&inputs=' + encodeURIComponent(JSON.stringify(m.inputs || {}));
  return fetch(q).then(function (r) {
    if (!r.ok) return null;
    return r.json().then(function (j) {
      return (j && j.ok && j.plots) ? { plots: j.plots, lastBarT: Number(j.lastBarT) } : null;
    });
  }).catch(function () { return null; });
}

function cachePut(m, plots, lastBarT) {
  if (!m.slug || !m.symbol || !plots) return;
  try {
    fetch('/api/local/study-cache', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        slug: m.slug, symbol: m.symbol, tf: m.resolution || '1',
        inputs: m.inputs || {}, lastBarT: lastBarT, plots: plots,
      }),
    }).catch(function () { /* cache down: ignore */ });
  } catch (e) { /* fetch unavailable: ignore */ }
}

// ---- request.security routing (data engine, Task 6) -------------------------
// The engine resolves request.security(symbol, tf, ...) through the runner
// config's symbolBars hook: (symbol, tf) -> [{time, open, high, low, close,
// volume}] with time in SECONDS, synchronously. Cross-symbol data comes from
// the bar store via serve.js's /api/local/bars (the feeds registry's store —
// every feed writes through it). The engine needs the array synchronously, so
// the first miss kicks an async fetch, reports the miss to the running study
// (a run with unresolved securities is never cached), and restarts the live
// streams once the bars land; the next run answers from the cache.
var secBars = new Map();   // "symbol\0tf" -> [{time,open,high,low,close,volume}]
var secPending = new Set();

function secondaryBars(symbol, tf, missCtx) {
  var key = String(symbol) + '\u0000' + String(tf);
  if (secBars.has(key)) return secBars.get(key);
  fetchSecBars(symbol, tf);
  if (missCtx && typeof missCtx.onMiss === 'function') missCtx.onMiss(String(symbol), String(tf));
  return null; // missing data is na this round, never invented
}

function fetchSecBars(symbol, tf) {
  var key = String(symbol) + '\u0000' + String(tf);
  if (secPending.has(key)) return;
  secPending.add(key);
  fetch('/api/local/bars?symbol=' + encodeURIComponent(symbol) + '&tf=' + encodeURIComponent(tf))
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      var bars = [];
      var rows = (j && j.ok && Array.isArray(j.rows)) ? j.rows : [];
      for (var i = 0; i < rows.length; i++) {
        var b = rows[i];
        if (!b || typeof b.t !== 'number' || !isFinite(b.t)) continue;
        bars.push({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c, volume: (typeof b.v === 'number' ? b.v : 0) });
      }
      // An empty result is cached too: a symbol the store does not know
      // answers na without a fetch per bar.
      secBars.set(key, bars);
      // Restart the studies that missed this symbol so their securities
      // resolve with the fresh data (the one-shot path re-computes on the
      // caller's next request).
      var toRestart = [];
      streams.forEach(function (rec) { if (rec && rec.secMissed && !rec.cached) toRestart.push(rec); });
      for (var s = 0; s < toRestart.length; s++) {
        var rec = toRestart[s];
        self.postMessage({
          t: 'restart', sid: rec.sid, slug: rec.slug, inputs: rec.inputs,
          resolution: rec.resolution, symbol: rec.symbol, bars: rebuildBars(rec),
        });
      }
    })
    .catch(function () { secBars.set(key, []); });
}

// PineTS with the symbolBars hook. The facade already threads `_runner`'s
// extraConfig into the engine config — this subclass only fills that in; the
// facade itself is untouched.
function PineTSWithFeeds(bars, ticker, resolution, length, missCtx) {
  PineTS.call(this, bars, ticker, resolution, length);
  this._secMissCtx = missCtx || null;
}
PineTSWithFeeds.prototype = Object.create(PineTS.prototype);
PineTSWithFeeds.prototype.constructor = PineTSWithFeeds;
PineTSWithFeeds.prototype._runner = function (compiled, ind, candles, extraConfig) {
  var cfg = extraConfig ? Object.assign({}, extraConfig) : {};
  if (!cfg.symbolBars) {
    var ctx = this._secMissCtx;
    cfg.symbolBars = function (symbol, tf) { return secondaryBars(symbol, tf, ctx); };
  }
  return PineTS.prototype._runner.call(this, compiled, ind, candles, cfg);
};

function sourceCached(slug) {
  if (!srcPending.has(slug)) srcPending.set(slug, sourceFor(slug));
  return srcPending.get(slug);
}

function candlesOf(bars) {
  var out = [];
  for (var i = 0; i < bars.length; i++) {
    var b = bars[i];
    out.push({ open: b.o, high: b.h, low: b.l, close: b.c, volume: (typeof b.v === 'number' ? b.v : 0), openTime: toMs(b.t) });
  }
  return out;
}

function stopStream(rec) {
  try { rec.handle.stop(); } catch (e) {}
}

// ---- incremental plot consumption -------------------------------------------------
// PineTS appends one entry per bar to plots[key].data and re-executed bars
// append duplicates of the same bar (only `result` is popped internally), so
// we consume each channel monotonically and collapse every bar to its latest
// entry. Drawing channels keep a live id -> object map instead: the wire is
// rebuilt from that (matches liveDrawings dedup, without rescanning history).
var DRAW_CHANNELS = ['__labels__', '__lines__', '__boxes__', '__polylines__', '__linefills__', '__tables__'];

function isTitleKey(k) { return k.indexOf('__') !== 0 && k.indexOf('bgcolor#') !== 0; }

function sigOfPoint(pt) {
  if (!pt) return '';
  return String(pt.time) + '|' + String(pt.value);
}

function consumePlots(rec, plots, touched) {
  var titles = [];
  for (var k in plots) {
    if (!Object.prototype.hasOwnProperty.call(plots, k)) continue;
    if (isTitleKey(k)) titles.push(k);
  }
  var titlesChanged = !rec.titles || titles.length !== rec.titles.length || titles.join('|') !== rec.titles.join('|');
  if (titlesChanged) { rec.titles = titles; rec.colOf = {}; for (var i = 0; i < titles.length; i++) rec.colOf[titles[i]] = i; }
  for (var t = 0; t < titles.length; t++) {
    var key = titles[t];
    var pd = (plots[key] && plots[key].data) || [];
    var consumedN = rec.consumed[key] || 0;
    // A live tick rewrites the last series entry IN PLACE (the facade's
    // updateBar): the length does not grow, only the value changes. Length-based
    // consumption alone therefore sees nothing on a tick and reports zero rows.
    // Watch the tail signature so an in-place rewrite is consumed exactly once.
    // A commit feed additionally rewrites an EARLIER entry in place (the
    // finalised forming bar) before appending the new bars, so re-consume a
    // window as wide as the last feed batch: entries carry the latest values,
    // so re-consuming unchanged entries is a no-op.
    var from = consumedN - (rec.reconsumeWindow || 0);
    if (from < 0) from = 0;
    var startJ = from;
    if (pd.length > consumedN) {
      rec.tailSig[key] = sigOfPoint(pd[pd.length - 1]);
    } else if (pd.length === consumedN && pd.length > 0) {
      var sig = sigOfPoint(pd[pd.length - 1]);
      if (rec.tailSig[key] !== sig) { rec.tailSig[key] = sig; startJ = Math.min(startJ, pd.length - 1); }
    }
    if (startJ < pd.length) {
      var col = rec.colOf[key] + 1;
      for (var j = startJ; j < pd.length; j++) {
        var pt = pd[j];
        if (!pt || typeof pt.time !== 'number') continue;
        var et = rec.engineT.get(pt.time);
        if (et === undefined) continue;
        var row = rec.rows.get(et);
        if (!row) { row = new Array(rec.titles.length + 1); row[0] = et; rec.rows.set(et, row); }
        var v = pt.value;
        row[col] = (typeof v === 'number' && isFinite(v)) ? v : null;
        touched.add(et);
      }
      rec.consumed[key] = pd.length;
    }
  }
  return titlesChanged;
}

function consumeDrawings(rec, plots) {
  var dirty = false;
  for (var c = 0; c < DRAW_CHANNELS.length; c++) {
    var key = DRAW_CHANNELS[c];
    var pd = (plots[key] && plots[key].data) || [];
    var consumedN = rec.consumed[key] || 0;
    // Same window as the title channels: a finalised bar rewrites its drawing
    // entry in place. The id-keyed state map makes re-processing idempotent.
    var from = Math.max(0, consumedN - (rec.reconsumeWindow || 0));
    if (pd.length > from) {
      dirty = true;
      var map = rec.drawState[key] || (rec.drawState[key] = new Map());
      for (var j = from; j < pd.length; j++) {
        var entry = pd[j];
        if (!entry) continue;
        var items = Array.isArray(entry.value) ? entry.value : (entry.value && typeof entry.value === 'object' ? [entry.value] : null);
        if (!items) continue;
        for (var x = 0; x < items.length; x++) {
          var it = items[x];
          if (!it) continue;
          var dk = (it.id != null ? String(it.id) : (toMsSafe(entry.time) + '_' + x));
          if (it._deleted) map.delete(dk); else map.set(dk, it);
        }
      }
      rec.consumed[key] = pd.length;
    }
  }
  return dirty;
}
function toMsSafe(t) { return typeof t === 'number' ? t : 'x'; }

// plots-shaped view over the live drawing state so buildWire() is reused as-is.
function wirePlots(rec) {
  var out = {};
  for (var c = 0; c < DRAW_CHANNELS.length; c++) {
    var key = DRAW_CHANNELS[c];
    var map = rec.drawState[key];
    if (map && map.size) {
      var data = [];
      map.forEach(function (it) { data.push({ value: [it] }); });
      out[key] = { data: data };
    }
  }
  return out;
}

function plotMetaOf(rec, plots) {
  var out = [];
  for (var i = 0; i < rec.titles.length; i++) {
    var pd = (plots[rec.titles[i]] && plots[rec.titles[i]].data) || [];
    var first = null;
    for (var j = 0; j < pd.length; j++) { if (pd[j] && pd[j].options) { first = pd[j].options; break; } }
    out.push({ title: rec.titles[i], color: first && first.color, style: first && first.style });
  }
  return out;
}

function streamOpen(m) {
  var sid = m.sid;
  var old = streams.get(sid);
  if (old) { stopStream(old); streams.delete(sid); }
  var bars = m.bars || [];
  // Study cache: a previous run over this exact (script, symbol, tf, inputs)
  // and the same last bar time already produced the channel map — convert it
  // and post the full series now, with no source fetch, transpile or Pine
  // run (the compute counter must not move). No stream is started: the host
  // re-opens with the live bar set on its next change (the rows event says
  // `cached`), and a feed that slips in before that self-heals in streamFeed.
  cacheGet(m).then(function (hit) {
    if (hit && hit.plots && bars.length && Number(hit.lastBarT) === bars[bars.length - 1].t) {
      var rec = newCachedRec(sid, m, bars);
      streams.set(sid, rec);
      var out = convertPlots(hit.plots, bars);
      self.postMessage({
        t: 'rows', sid: sid, rows: out.rows, plots: out.plots, full: true, done: true, cached: true,
        timing: { openToFirst: 0, total: Date.now() - rec.openAt, bars: bars.length },
      });
      return;
    }
    openRealStream(sid, m, bars);
  });
}

function newCachedRec(sid, m, bars) {
  var candles = candlesOf(bars);
  var engineT = new Map();
  var candleIdx = new Map();
  for (var i = 0; i < bars.length; i++) {
    engineT.set(candles[i].openTime, bars[i].t);
    candleIdx.set(candles[i].openTime, i);
  }
  return {
    sid: sid, slug: m.slug, inputs: m.inputs || {}, resolution: m.resolution || '1',
    symbol: m.symbol || null, cached: true,
    candles: candles, engineT: engineT, candleIdx: candleIdx, openAt: Date.now(),
  };
}

function openRealStream(sid, m, bars) {
  // Fresh Indicator per stream: prepare()/inputs live on the instance, so two
  // studies of the same script with different inputs must not share one.
  // Only the source fetch is shared (sourceCached); lib sources cache in
  // libCache, so a stream's one-time cost is transpile (~0.1-0.4s) + sweep.
  sourceCached(m.slug).then(function (source) {
    var ind = new Indicator(source);
    return ind.resolveImports(function (path, info) {
      return libSource(info.user, info.name, info.version);
    }).then(function () {
      var candles = candlesOf(bars);
      var engineT = new Map();
      var candleIdx = new Map();
      for (var i = 0; i < bars.length; i++) {
        engineT.set(candles[i].openTime, bars[i].t);
        candleIdx.set(candles[i].openTime, i);
      }
      var prov = new ChartProvider(candles);
      // The chart's own ticker, so syminfo (and the open-interest script's
      // `<ticker>_OI` derivation) name the real symbol; the provider serves
      // the chart series regardless of the ticker it is asked for.
      var pine = new PineTSWithFeeds(prov, m.symbol || 'LOCAL', m.resolution || '1', 0, {
        onMiss: function () { rec.secMissed = true; },
      });
      pine.setImportResolver(function (path, info) {
        return libSource(info.user, info.name, info.version);
      });
      var inputs = m.inputs || {};
      Object.keys(inputs).forEach(function (k) {
        try { ind.input[k] = inputs[k]; } catch (e) { /* unknown key: ignore */ }
      });
      var rec = {
        sid: sid, slug: m.slug, inputs: inputs, resolution: m.resolution || '1', symbol: m.symbol || null,
        pine: pine, ind: ind, handle: null, prov: prov, candles: candles, engineT: engineT, candleIdx: candleIdx,
        rows: new Map(), titles: null, colOf: {}, consumed: {}, tailSig: {}, drawState: {},
        wireJSON: null, metaCache: null, drawDirty: false, state: 'sweeping',
        pendingFeed: null, ticks: 0, reconsumeWindow: 0,
        sweepStart: Date.now(), midFlushed: false, openAt: Date.now(),
      };
      RUN_COUNT++;
      var handle = pine.stream(ind, { pageSize: PAGE, live: true, interval: IDLE_INTERVAL });
      rec.handle = handle;
      streams.set(sid, rec);
      handle.on('data', function (ctx) { streamData(rec, ctx); });
      handle.on('error', function (e) {
        streams.delete(sid);
        self.postMessage({ t: 'error', sid: sid, error: String((e && e.message) || e) });
      });
    });
  }).catch(function (e) {
    self.postMessage({ t: 'error', sid: sid, error: String((e && e.message) || e) });
  });
}

function streamData(rec, ctx) {
  var touched = new Set();
  var titlesChanged = consumePlots(rec, ctx.plots || {}, touched);
  var drawDirty = consumeDrawings(rec, ctx.plots || {}) || rec.drawDirty;
  var idx = ctx.idx;
  var done = false;
  if (rec.state === 'sweeping' && typeof idx === 'number' && idx >= rec.candles.length - 1) {
    rec.state = 'live';
    done = true;
  }
  // Coalesce the sweep into ONE chart update: PineTS yields a data event per
  // 60-bar page and posting every page makes the chart repaint 20+ times,
  // which reads as the study "crawling in" from the oldest bar and leaves the
  // chart merging a half-finished row set while the user watches. Hold rows
  // and drawings until the sweep completes and post the whole series once,
  // exactly like the server does. Very long sweeps flush once after 1.5s so
  // a huge history still shows something before the final full paint.
  if (!done && rec.state === 'sweeping') {
    if (rec.midFlushed || Date.now() - rec.sweepStart < 1500) return;
    rec.midFlushed = true;
  }
  // rows: full on the first event, when the plot set changed, and ALWAYS on the
  // sweep finish so the chart replaces its merged row set with the complete one.
  var full = done || !rec.firstEvent || titlesChanged;
  var rows = [];
  if (full) {
    rec.rows.forEach(function (row) { rows.push(row); });
  } else {
    touched.forEach(function (et) { var row = rec.rows.get(et); if (row) rows.push(row); });
  }
  // The drawing wire is a potentially large JSON blob: rebuild it only when the
  // drawing channels actually gained/lost entries, not on every plot event.
  var wire = null;
  if (drawDirty) {
    rec.drawDirty = false;
    try {
      var wp = wirePlots(rec);
      if (Object.keys(wp).length) {
        var w = buildWire(wp, rec.candles);
        if (w) {
          var wj = JSON.stringify(w);
          if (wj !== rec.wireJSON) { rec.wireJSON = wj; wire = w; }
        }
      } else if (rec.wireJSON !== null) {
        rec.wireJSON = null;
        wire = { create: {}, erase: [{ action: 'all' }] };
      }
    } catch (e) { /* keep rows even if drawings fail */ }
  }
  rec.firstEvent = true;
  if (!rec.firstDataAt) rec.firstDataAt = Date.now();
  // Plot meta (title/color/style) only changes when the plot set changes.
  var plotsMeta;
  if (titlesChanged || !rec.metaCache) {
    rec.metaCache = plotMetaOf(rec, ctx.plots || {});
  }
  plotsMeta = rec.metaCache;
  var msg = { t: 'rows', sid: rec.sid, rows: rows, full: full, done: done, titles: rec.titles, plots: plotsMeta };
  if (done) msg.timing = { openToFirst: rec.firstDataAt - rec.openAt, total: Date.now() - rec.openAt, bars: rec.candles.length };
  if (wire) msg.wire = wire;
  self.postMessage(msg);
  if (done) {
    // Long-session safety valve: PineTS keeps every plot entry for re-executed
    // bars in memory and some state drifts on backward re-execution, so a very
    // long live session is rebuilt from scratch after a few thousand ticks
    // (the engineT map lets us rebuild bars; the sweep is progressive again).
    if (rec.ticks >= 2000) {
      self.postMessage({ t: 'restart', sid: rec.sid, slug: rec.slug, inputs: rec.inputs, resolution: rec.resolution, symbol: rec.symbol, bars: rebuildBars(rec) });
      return;
    }
    // Store the completed run for the next open of this exact bar set (study
    // cache, data engine) — never a run whose securities were still
    // unresolved (its values would be na forever). Fire-and-forget: a PUT can
    // never block the stream.
    if (rec.symbol && rec.candles.length && !rec.secMissed) {
      cachePut(rec, ctx.plots || {}, rec.engineT.get(rec.candles[rec.candles.length - 1].openTime));
    }
    var feed = rec.pendingFeed; rec.pendingFeed = null;
    if (feed) feedBars(rec, feed);
  }
  // The re-consume window covered exactly this event; a later feed re-arms it.
  rec.reconsumeWindow = 0;
}

function streamFeed(m) {
  var rec = streams.get(m.sid);
  if (!rec) return;
  var bars = m.bars || [];
  if (!bars.length) return;
  if (rec.cached) {
    // Bars moved after a cached draw (the host's re-open raced a feed): fold
    // them into the stored set and ask for a fresh open — the same
    // safety-valve restart event the long-session valve below uses.
    foldCandles(rec, bars);
    self.postMessage({
      t: 'restart', sid: rec.sid, slug: rec.slug, inputs: rec.inputs,
      resolution: rec.resolution, symbol: rec.symbol, bars: rebuildBars(rec),
    });
    return;
  }
  if (rec.state === 'sweeping') { rec.pendingFeed = mergeFeed(rec.pendingFeed, bars); return; }
  feedBars(rec, bars);
}

// Fold a feed batch into the worker's candle set: a new bar time extends it
// (engineT maps the time to a row; the wire's row mapper and the long-session
// rebuild see the new bar), a known time updates the stored values (the
// previously forming bar arrives finalised). Returns the candles to push.
function foldCandles(rec, bars) {
  var cs = [];
  for (var i = 0; i < bars.length; i++) {
    var b = bars[i];
    if (typeof b.t !== 'number' || !isFinite(b.t)) continue;
    var ms = toMs(b.t);
    var candle = { open: b.o, high: b.h, low: b.l, close: b.c, volume: (typeof b.v === 'number' ? b.v : 0), openTime: ms };
    var idx = rec.candleIdx.get(ms);
    if (idx === undefined) {
      idx = rec.candles.length;
      rec.candleIdx.set(ms, idx);
      rec.candles.push(candle);
      rec.engineT.set(ms, b.t);
    } else {
      rec.candles[idx] = candle;
    }
    cs.push(candle);
  }
  return cs;
}

function feedBars(rec, bars) {
  var cs = foldCandles(rec, bars);
  if (!cs.length) return;
  rec.prov.push(cs);
  rec.ticks++;
  // The batch finalised earlier bars in place (the facade rewrites their plot
  // entries instead of appending), so the next data event must re-consume a
  // window this wide; points carry the latest values, so re-consuming
  // unchanged entries is a no-op.
  rec.reconsumeWindow = Math.min(Math.max(rec.reconsumeWindow || 0, cs.length + 2), 256);
}

// During a sweep, later batches supersede earlier ones bar-by-bar: keep the
// newest state of each held bar time and append genuinely new times.
function mergeFeed(pending, bars) {
  if (!pending || !pending.length) return bars.slice();
  var out = pending.slice();
  var lastT = out[out.length - 1].t;
  for (var i = 0; i < bars.length; i++) {
    if (typeof bars[i].t !== 'number' || bars[i].t < lastT) continue;
    if (bars[i].t === lastT) out[out.length - 1] = bars[i];
    else out.push(bars[i]);
  }
  return out;
}

function rebuildBars(rec) {
  var bars = [];
  for (var i = 0; i < rec.candles.length; i++) {
    var c = rec.candles[i];
    bars.push({ t: rec.engineT.get(c.openTime), o: c.open, h: c.high, l: c.low, c: c.close, v: c.volume });
  }
  return bars;
}

function streamRestart(m) {
  // Abort any in-flight sweep immediately: a queued restart used to wait for
  // the current sweep to finish, so rapid scroll-backs serialized full
  // recomputes (one wasted sweep per prepend). The new bar set supersedes the
  // old one, and the engine's restart message already carries every bar,
  // including the newest, so dropping a pending same-bar feed is safe.
  var rec = streams.get(m.sid);
  if (rec) stopStream(rec);
  streams.delete(m.sid);
  streamOpen(m);
}

function streamClose(m) {
  var rec = streams.get(m.sid);
  if (rec) { stopStream(rec); streams.delete(m.sid); }
}

self.onmessage = function (ev) {
  var m = ev.data || {};
  if (m.t === 'open') return streamOpen(m);
  if (m.t === 'feed') return streamFeed(m);
  if (m.t === 'restart') return streamRestart(m);
  if (m.t === 'close') return streamClose(m);
  if (m.t === 'stats') return streamStats(m);
  computeOnce(m);
};

// Diagnostics: how much Pine actually ran (runs), the stream's candle count,
// and its full row set. Never used on the chart path — tests and perf checks
// only.
function streamStats(m) {
  var rec = streams.get(m.sid);
  var fullRows = null;
  if (rec && rec.rows) {
    fullRows = [];
    rec.rows.forEach(function (row) { fullRows.push(row); });
  }
  self.postMessage({
    t: 'stats', sid: m.sid, runs: RUN_COUNT,
    bars: rec ? rec.candles.length : null,
    ticks: rec && typeof rec.ticks === 'number' ? rec.ticks : null,
    cached: !!(rec && rec.cached),
    fullRows: fullRows,
  });
}

// The compute result shape: rows keyed by the engine's own bar times, plot
// meta, raw drawings and the chart wire. A fresh Pine run and a cached
// channel map flow through the exact same conversion — the cached map IS the
// run's output.
function convertPlots(plots, bars) {
  var candles = bars.map(function (b) {
    return { open: b.o, high: b.h, low: b.l, close: b.c, volume: (typeof b.v === 'number' ? b.v : 0), openTime: toMs(b.t) };
  });
  var keys = Object.keys(plots);
  var titles = keys.filter(function (k) { return k.indexOf('__') !== 0 && k.indexOf('bgcolor#') !== 0; });
  // time -> row index (ms)
  var idxByTime = new Map();
  for (var i = 0; i < candles.length; i++) idxByTime.set(candles[i].openTime, i);
  var cols = titles.map(function (title) {
    var col = new Array(candles.length);
    var d = (plots[title] && plots[title].data) || [];
    for (var j = 0; j < d.length; j++) {
      var pt = d[j];
      var row = idxByTime.get(pt && pt.time);
      if (row !== undefined) col[row] = (typeof pt.value === 'number' && isFinite(pt.value)) ? pt.value : null;
    }
    return col;
  });
  var rows = new Array(candles.length);
  for (var r = 0; r < candles.length; r++) {
    var rowArr = new Array(titles.length + 1);
    rowArr[0] = bars[r].t;              // echo the engine's own time unit
    for (var c = 0; c < titles.length; c++) rowArr[c + 1] = (cols[c][r] === undefined ? null : cols[c][r]);
    rows[r] = rowArr;
  }
  var drawing = { labels: collectChan(plots, '__labels__'), lines: collectChan(plots, '__lines__'), boxes: collectChan(plots, '__boxes__'), tables: collectChan(plots, '__tables__'), bgcolors: [] };
  keys.forEach(function (k) {
    if (k.indexOf('bgcolor#') === 0) {
      var d = (plots[k] && plots[k].data) || [];
      for (var j2 = 0; j2 < d.length; j2++) if (d[j2] && d[j2].options && d[j2].options.color) drawing.bgcolors.push({ time: d[j2].time, color: d[j2].options.color });
    }
  });
  var plotMeta = titles.map(function (title) {
    var d = (plots[title] && plots[title].data) || [];
    var first = null;
    for (var j3 = 0; j3 < d.length; j3++) if (d[j3] && d[j3].options) { first = d[j3].options; break; }
    return { title: title, color: first && first.color, style: first && first.style };
  });
  var wire = null;
  try { wire = buildWire(plots, candles); } catch (e) { /* keep plots even if drawings fail */ }
  return { rows: rows, plots: plotMeta, drawings: drawing, wire: wire };
}

function computeOnce(m) {
  var id = m.id;
  if (!m.slug) { self.postMessage({ id: id, ok: false, error: 'no slug' }); return; }
  var bars = m.bars || [];
  // Study cache first: an exact (script, symbol, tf, inputs, last bar) hit
  // converts the stored channel map with no fetch, transpile or Pine run, so
  // the compute counter does not move.
  cacheGet(m).then(function (hit) {
    if (hit && hit.plots && bars.length && Number(hit.lastBarT) === bars[bars.length - 1].t) {
      self.postMessage(Object.assign(convertPlots(hit.plots, bars), { id: id, ok: true, runs: RUN_COUNT }));
      return null;
    }
    return sourceFor(m.slug).then(function (source) {
      var candles = bars.map(function (b) {
        return { open: b.o, high: b.h, low: b.l, close: b.c, volume: (typeof b.v === 'number' ? b.v : 0), openTime: toMs(b.t) };
      });
      var secMissed = false;
      var pine = new PineTSWithFeeds(candles, m.symbol || 'LOCAL', m.resolution || '1', candles.length, {
        onMiss: function () { secMissed = true; },
      });
      pine.setImportResolver(function (path, info) {
        return libSource(info.user, info.name, info.version);
      });
      var ind = new Indicator(source);
      var inputs = m.inputs || {};
      Object.keys(inputs).forEach(function (k) {
        try { ind.input[k] = inputs[k]; } catch (e) { /* unknown key: ignore */ }
      });
      RUN_COUNT++;
      return pine.run(ind).then(function (res) {
        var plots = res.plots || {};
        // a run with unresolved securities is never cached (na forever)
        if (!secMissed) cachePut(m, plots, bars.length ? bars[bars.length - 1].t : 0);
        return convertPlots(plots, bars);
      });
    }).then(function (out) {
      if (out) self.postMessage(Object.assign(out, { id: id, ok: true, runs: RUN_COUNT }));
    });
  }).catch(function (e) {
    self.postMessage({ id: id, ok: false, error: String((e && e.message) || e) });
  });
};
