// pine-engine-facade.js — PineTS-compatible surface over pine-engine v8.
//
// The chart app and the server were both written against PineTS's API:
//
//   browser worker (app-local/pinets/pinets.worker.js)
//     importScripts pinets bundle -> self.PineTSLib = { PineTS, Indicator }
//     new Indicator(source) / ind.input / ind.resolveImports(fn)
//     new PineTS(provider, ticker, resolution) / pine.setImportResolver(fn)
//     pine.stream(ind, {pageSize, live, interval}) -> handle.on('data'|'error')
//     pine.run(ind) -> { plots }
//
//   node (pine-local.js)
//     new P.PineTS(candles, 'SYNTH', '1D', n) / pine.run(ind)
//     ind.resolveImports(fn) / ind.prepare() / ind.getInputsMeta()
//
// This file implements exactly that surface on top of pine-engine v8 and
// converts v8 outputs into the PineTS plot/running-drawing shapes the rest of
// the app already consumes. Nothing else in the app has to change.
//
// Loads two ways:
//   worker:  importScripts('.../pine-engine.browser.js', '.../pine-engine-facade.js')
//            self.PineTSLib = self.createPineEngineFacade(self.PineEngineLib)
//   node:    const create = require('./pine-engine-facade.js');
//            const P = create(await import('./pine-engine/index.js'));
//
// Unit contract: candles come in with openTime in MILLISECONDS (the chart's
// unit); v8 bars use seconds; every plot entry handed back carries the bar's
// open time in milliseconds again, because the worker maps rows by that time.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.createPineEngineFacade = factory;
})(typeof self !== 'undefined' ? self : this, function createPineEngineFacade(ENGINE) {
  'use strict';
  if (!ENGINE || typeof ENGINE.compile !== 'function') {
    throw new Error('pine-engine-facade: pine-engine namespace missing (bundle not loaded?)');
  }

  var compile = ENGINE.compile;
  var ScriptRunner = ENGINE.ScriptRunner;
  var BarSeries = ENGINE.BarSeries;
  var VERSION = (ENGINE.version || '0.8.0');

  // ---------------------------------------------------------------- constants
  // v8 stores drawing enums as opaque integers; PineTS carried the enum names
  // and the worker switches on those names. These tables are the v8 -> name
  // direction (values from pine-engine/src/stdlib.js).
  var LABEL_STYLE = ['style_label_up', 'style_label_down', 'style_label_left', 'style_label_right',
    'style_label_center', 'style_label_left_up', 'style_label_right_up', 'style_label_left_down',
    'style_label_right_down', 'style_none', 'style_text_outline'];
  var SIZE_NAMES = ['auto', 'tiny', 'small', 'normal', 'large', 'huge'];
  var XLOC_NAMES = ['bi', 'bt'];
  var YLOC_NAMES = ['pr', 'ab', 'bl'];
  var LINE_STYLES = ['style_solid', 'style_dotted', 'style_dashed'];
  var EXTEND_NAMES = ['none', 'left', 'right', 'both'];
  var POSITION_NAMES = ['top_left', 'top_center', 'top_right', 'middle_left', 'middle_center',
    'middle_right', 'bottom_left', 'bottom_center', 'bottom_right'];
  var SHAPE_NAMES = ['shape_xcross', 'shape_cross', 'shape_triangle_up', 'shape_triangle_down',
    'shape_flag', 'shape_circle', 'shape_arrow_up', 'shape_arrow_down', 'shape_label_up',
    'shape_label_down', 'shape_diamond', 'shape_square', 'shape_triangle_left',
    'shape_triangle_right', 'shape_arrow_up_left', 'shape_arrow_up_right', 'shape_arrow_left',
    'shape_arrow_right', 'shape_arrow_down_left', 'shape_arrow_down_right'];
  var LOCATION_NAMES = { 0: 'AboveBar', 1: 'BelowBar', 2: 'Top', 3: 'Bottom', 4: 'Absolute', 5: 'Overlay' };

  var DRAW_CHANNELS = {
    label: '__labels__',
    line: '__lines__',
    box: '__boxes__',
    table: '__tables__',
    linefill: '__linefills__',
    polyline: '__polylines__'
  };

  function pick(table, v) { return v === undefined || v === null ? undefined : table[v]; }

  // ---------------------------------------------------------------- units
  function toSec(t) {
    if (typeof t !== 'number' || !isFinite(t)) return 0;
    return t >= 1e11 ? Math.round(t / 1000) : Math.round(t);
  }
  function toMs(t) {
    if (typeof t !== 'number' || !isFinite(t)) return 0;
    return t >= 1e11 ? t : t * 1000;
  }
  function candleOf(c) {
    var t = c.openTime != null ? c.openTime : (c.time != null ? c.time : 0);
    return {
      time: toSec(t),
      open: c.open, high: c.high, low: c.low, close: c.close,
      volume: (typeof c.volume === 'number' && isFinite(c.volume)) ? c.volume : 0,
    };
  }
  function barsOf(candles) {
    var out = [];
    for (var i = 0; i < candles.length; i++) out.push(candleOf(candles[i]));
    return out;
  }
  function bufGet(buf, i) {
    if (!buf) return NaN;
    if (typeof buf.get === 'function') return buf.get(i);
    if (typeof buf.length === 'number') return buf[i];
    return NaN;
  }
  // PineTS rounded every plotted value to 10 decimals before handing it over;
  // keep that so the rows the chart receives stay byte-comparable.
  function num(v) {
    if (typeof v !== 'number' || !isFinite(v)) return null;
    return Number(v.toFixed(10));
  }

  // 0xAARRGGBB int -> '#rrggbb' / '#rrggbbaa' (the form the drawing bridge
  // parses; PineTS emitted exactly this).
  function cssColor(v) {
    if (typeof v !== 'number' || !isFinite(v)) return undefined;
    var a = (v >>> 24) & 255, r = (v >>> 16) & 255, g = (v >>> 8) & 255, b = v & 255;
    function h(n) { return (n < 16 ? '0' : '') + n.toString(16); }
    return '#' + h(r) + h(g) + h(b) + (a === 255 ? '' : h(a));
  }

  // ---------------------------------------------------------------- imports
  // v8 takes library sources at compile time (`{libraries: {path: source}}`).
  // PineTS took an async resolver at run time. Bridge the two here: scan the
  // source, ask the resolver for each path once, compile against what came back.
  var IMPORT_RE = /^[ \t]*import[ \t]+([A-Za-z0-9_]+(?:\/[A-Za-z0-9_]+)+)(?:[ \t]+as[ \t]+([A-Za-z0-9_]+))?[ \t]*$/gm;

  function scanImports(source) {
    var out = [], seen = Object.create(null), m;
    IMPORT_RE.lastIndex = 0;
    while ((m = IMPORT_RE.exec(String(source || ''))) !== null) {
      var path = m[1];
      if (seen[path]) continue;
      seen[path] = 1;
      var parts = path.split('/');
      out.push({
        path: path,
        info: { user: parts[0] || '', name: parts[1] || '', version: parts[2] || '' },
      });
    }
    return out;
  }

  function resolveLibraries(source, resolver) {
    var reqs = scanImports(source);
    if (!reqs.length) return Promise.resolve({});
    return Promise.all(reqs.map(function (r) {
      return Promise.resolve()
        .then(function () { return typeof resolver === 'function' ? resolver(r.path, r.info) : null; })
        .catch(function () { return null; });
    })).then(function (sources) {
      var libs = {};
      for (var i = 0; i < reqs.length; i++) if (sources[i]) libs[reqs[i].path] = sources[i];
      return libs;
    });
  }

  // ---------------------------------------------------------------- Indicator
  // Source holder. v8 compiles eagerly; PineTS deferred to prepare()/run(), so
  // the facade defers too and caches the compiled script.
  function Indicator(source) {
    this.source = String(source == null ? '' : source);
    this.input = {};
    this._resolver = null;
    this._libs = null;
    this._compiled = null;
    this._compiledWith = null;
  }

  Indicator.prototype.setImportResolver = function (fn) {
    if (typeof fn === 'function') this._resolver = fn;
    return this;
  };

  Indicator.prototype.resolveImports = function (fn) {
    if (typeof fn === 'function') this._resolver = fn;
    var self = this;
    return resolveLibraries(this.source, this._resolver).then(function (libs) {
      self._libs = libs;
      return libs;
    });
  };

  Indicator.prototype.compiled = function (libs) {
    var use = libs || this._libs || {};
    if (this._compiled && this._compiledWith === use) return this._compiled;
    this._compiled = compile(this.source, { libraries: use });
    this._compiledWith = use;
    return this._compiled;
  };

  // Kept for the server path (pine-local.js): throws on a bad script, like
  // PineTS's prepare() did.
  Indicator.prototype.prepare = function () {
    this.compiled();
    return true;
  };

  // Input descriptors for the study dialog. v8 exposes them from a runner, so
  // build one over two synthetic bars. A script that needs real data can throw
  // here; the caller already tolerates that.
  Indicator.prototype.getInputsMeta = function () {
    var compiled = this.compiled();
    var probe = new BarSeries([
      { time: 0, open: 1, high: 1, low: 1, close: 1, volume: 0 },
      { time: 60, open: 1, high: 1, low: 1, close: 1, volume: 0 },
    ]);
    var runner = new ScriptRunner(compiled, { bars: probe, inputs: this.input });
    var specs = runner.inputSpecs() || [];
    return specs.map(function (s, i) {
      return {
        id: s.id != null ? s.id : i + 1,
        title: s.title || ('Input ' + (i + 1)),
        name: s.title || ('Input ' + (i + 1)),
        type: s.kind || 'text',
        defval: s.defval,
        options: s.options || [],
        group: s.group,
        minval: s.minval,
        maxval: s.maxval,
        step: s.step,
      };
    });
  };

  // ---------------------------------------------------------------- outputs
  // Channel descriptors are rebuilt from runner.outputs() on every compute, so
  // the append helpers stay in step with the script's current plot set.
  function channelPlan(outputs) {
    var plan = [], auto = 0;
    for (var i = 0; i < outputs.length; i++) {
      var o = outputs[i];
      if (!o) continue;
      if (o.kind === 'plot' || o.kind === 'shape' || o.kind === 'char') {
        plan.push({ type: 'series', out: o, key: o.title || ('#' + (++auto)) });
      } else if (o.kind === 'hline') {
        // PineTS named an hline by its title when it had one ("Upper Band"),
        // and only fell back to the shared `#N` counter when it did not.
        plan.push({ type: 'hline', out: o, key: o.title || ('#' + (++auto)) });
      } else if (o.kind === 'bgcolor') {
        // PineTS allocated one auto-title number per unnamed channel, bgcolor
        // included, so a hline after a bgcolor is `#2`, not `#1`.
        plan.push({ type: 'bgcolor', out: o, key: 'bgcolor#' + (auto++) });
      } else if (o.kind === 'fill') {
        // PineTS carried plot fills as a named channel with no numeric value
        // (the band is drawn by the study, not the plot series). Keep the
        // channel so the output set matches.
        plan.push({ type: 'fill', out: o, key: o.title || ('#' + (++auto)) });
      } else if (o.kind === 'drawing') {
        plan.push({ type: 'drawing', out: o, key: DRAW_CHANNELS[o.drawing] || ('__' + o.drawing + '__') });
      }
    }
    return plan;
  }

  function seriesOptions(o) {
    var opt = {};
    if (o.kind === 'shape' || o.kind === 'char') {
      var c = cssColor(o.color);
      if (c) opt.color = c;
      var sh = pick(SHAPE_NAMES, o.style);
      if (sh) opt.shape = sh;
      if (o.location != null) opt.location = LOCATION_NAMES[o.location];
      return opt;
    }
    return opt;
  }

  function entryAt(plan, i, timeMs) {
    var o = plan.out;
    if (plan.type === 'hline') {
      return { time: timeMs, value: o.value, options: {} };
    }
    if (plan.type === 'bgcolor') {
      var col = cssColor(bufGet(o.colors, i));
      return { time: timeMs, value: col ? true : null, options: col ? { color: col } : {} };
    }
    if (plan.type === 'fill') {
      // No series value: the fill is a band between two plots. PineTS emitted
      // a null value per bar plus the band colour, which is what this keeps.
      var fcol = cssColor(bufGet(o.colors, i));
      return { time: timeMs, value: null, options: fcol ? { color: fcol } : {} };
    }
    // series (plot / plotshape / plotchar)
    var raw = bufGet(o.values, i);
    var opt = seriesOptions(o);
    var barColor = cssColor(bufGet(o.colors, i));
    if (barColor) opt.color = barColor;
    if (o.kind === 'plot') {
      return { title: o.title, time: timeMs, value: num(raw), options: opt };
    }
    return { title: o.title, time: timeMs, value: isFinite(raw) ? true : false, options: opt };
  }

  // ---------------------------------------------------------------- drawings
  function labelObj(L) {
    return {
      id: L.id, x: L.x, y: L.y,
      xloc: pick(XLOC_NAMES, L.xloc) || 'bi',
      yloc: pick(YLOC_NAMES, L.yloc) || 'pr',
      text: L.text == null ? '' : String(L.text),
      style: pick(LABEL_STYLE, L.style) || 'style_label_up',
      size: pick(SIZE_NAMES, L.size) || 'normal',
      color: cssColor(L.color), textcolor: cssColor(L.textcolor),
      textalign: L.textalign || 'center',
      tooltip: L.tooltip || '',
      text_font_family: L.text_font_family,
      text_formatting: L.text_formatting,
      force_overlay: !!L.force_overlay,
      _deleted: L._deleted || false,
    };
  }
  function lineObj(L) {
    return {
      id: L.id, x1: L.x1, y1: L.y1, x2: L.x2, y2: L.y2,
      xloc: pick(XLOC_NAMES, L.xloc) || 'bi',
      extend: pick(EXTEND_NAMES, L.extend) || 'none',
      style: pick(LINE_STYLES, L.style) || 'style_solid',
      width: typeof L.width === 'number' ? L.width : 1,
      color: cssColor(L.color),
      force_overlay: !!L.force_overlay,
      _deleted: L._deleted || false,
    };
  }
  function boxObj(B) {
    return {
      id: B.id, left: B.left, top: B.top, right: B.right, bottom: B.bottom,
      xloc: pick(XLOC_NAMES, B.xloc) || 'bi',
      extend: pick(EXTEND_NAMES, B.extend) || 'none',
      border_color: cssColor(B.border_color), bgcolor: cssColor(B.bgcolor),
      border_width: typeof B.border_width === 'number' ? B.border_width : 1,
      border_style: pick(LINE_STYLES, B.border_style) || 'style_solid',
      text: B.text == null ? '' : String(B.text), text_wrap: !!B.text_wrap,
      text_halign: B.text_halign, text_valign: B.text_valign,
      text_size: pick(SIZE_NAMES, B.text_size) || 'normal',
      text_color: cssColor(B.text_color),
      text_font_family: B.text_font_family, text_formatting: B.text_formatting,
      force_overlay: !!B.force_overlay,
      _deleted: B._deleted || false,
    };
  }
  function tableObj(T) {
    var rows = T.rows || 0, cols = T.columns || 0;
    var grid = [];
    for (var r = 0; r < rows; r++) {
      var row = [];
      for (var c = 0; c < cols; c++) row.push(null);
      grid.push(row);
    }
    var cells = T.cells || [];
    for (var k = 0; k < cells.length; k++) {
      var cell = cells[k];
      if (!cell) continue;
      var rr = cell.row | 0, cc = cell.col | 0;
      if (!grid[rr] || cc < 0 || cc >= cols) continue;
      grid[rr][cc] = {
        text: cell.text == null ? '' : String(cell.text),
        width: cell.width, height: cell.height,
        bgcolor: cssColor(cell.bgcolor), text_color: cssColor(cell.text_color),
        text_halign: cell.text_halign, text_valign: cell.text_valign,
        text_size: pick(SIZE_NAMES, cell.text_size) || 'normal',
        text_font_family: cell.text_font_family, text_formatting: cell.text_formatting,
        tooltip: cell.tooltip || '',
      };
    }
    return {
      id: T.id, position: pick(POSITION_NAMES, T.position) || T.position,
      rows: rows, columns: cols, cells: grid,
      bgcolor: cssColor(T.bgcolor), frame_color: cssColor(T.frame_color),
      frame_width: typeof T.frame_width === 'number' ? T.frame_width : 0,
      border_color: cssColor(T.border_color),
      border_width: typeof T.border_width === 'number' ? T.border_width : 0,
      force_overlay: !!T.force_overlay,
      _deleted: T._deleted || false,
    };
  }
  function linefillObj(F) {
    var l1 = F.line1 && typeof F.line1 === 'object' ? F.line1.id : F.line1;
    var l2 = F.line2 && typeof F.line2 === 'object' ? F.line2.id : F.line2;
    return { id: F.id, line1: l1, line2: l2, color: cssColor(F.color), _deleted: F._deleted || false };
  }
  function polylineObj(P) {
    return {
      id: P.id, points: P.points || [],
      xloc: pick(XLOC_NAMES, P.xloc) || 'bi',
      width: typeof P.width === 'number' ? P.width : 1,
      curved: !!P.curved, closed: !!P.closed,
      color: cssColor(P.color), fill_color: cssColor(P.fill_color),
      style: pick(LINE_STYLES, P.style) || 'style_solid',
      force_overlay: !!P.force_overlay,
      _deleted: P._deleted || false,
    };
  }
  var DRAW_MAP = {
    label: labelObj, line: lineObj, box: boxObj, table: tableObj,
    linefill: linefillObj, polyline: polylineObj,
  };

  // One channel entry carries the whole live drawing list. The worker keeps an
  // id -> drawing map, so a drawing deleted in v8 (gone from the live list) has
  // to be reported as `_deleted`, exactly like PineTS did.
  function drawingsEntry(plan, timeMs, seen) {
    var list = [];
    var live = plan.out.drawings || [];
    var liveIds = Object.create(null);
    var map = DRAW_MAP[plan.out.drawing];
    for (var i = 0; i < live.length; i++) {
      var d = live[i];
      if (!d) continue;
      liveIds[String(d.id)] = 1;
      list.push(map ? map(d) : d);
    }
    var prev = seen[plan.key];
    if (prev) {
      // `seen` holds an id -> 1 lookup (Object.create(null)) written on the
      // previous sweep, so iterate its keys. Arrays are still accepted for any
      // caller that stored a plain id list.
      var prevIds = (typeof prev.forEach === 'function') ? prev : Object.keys(prev);
      for (var pi = 0; pi < prevIds.length; pi++) {
        var pid = prevIds[pi];
        if (!liveIds[pid]) list.push({ id: pid, _deleted: true });
      }
    }
    var next = Object.create(null);
    for (var j = 0; j < live.length; j++) if (live[j] && live[j].id != null) next[String(live[j].id)] = 1;
    seen[plan.key] = next;
    return { time: timeMs, value: list, options: { style: plan.out.drawing } };
  }

  // ---------------------------------------------------------------- runner glue
  function runnerConfig(P, extra) {
    var cfg = {
      tickerid: P.ticker || 'LOCAL',
      symbol: P.ticker || 'LOCAL',
      resolution: P.resolution || '1',
    };
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) cfg[k] = extra[k];
    return cfg;
  }

  function inputsOf(ind) {
    var out = {};
    var src = (ind && ind.input) || {};
    for (var k in src) if (Object.prototype.hasOwnProperty.call(src, k)) out[k] = src[k];
    return out;
  }

  // ---------------------------------------------------------------- PineTS
  function PineTS(bars, ticker, resolution, length) {
    this.ticker = ticker || 'LOCAL';
    this.resolution = resolution || '1';
    this.length = length || 0;
    this.importResolver = null;
    this._provider = (bars && typeof bars.getMarketData === 'function') ? bars : null;
    this._candles = this._provider ? null : (bars || []);
    this._compiled = null;
    this._compiledSrc = null;
    this._compiledLibs = null;
  }

  PineTS.prototype.setImportResolver = function (fn) {
    if (typeof fn === 'function') this.importResolver = fn;
    return this;
  };

  PineTS.prototype._pullInitial = function () {
    var self = this;
    if (!self._provider) return Promise.resolve(self._candles.slice());
    return Promise.resolve()
      .then(function () { return self._provider.getMarketData(self.ticker, self.resolution, null, null); })
      .then(function (cs) { return (cs || []).slice(); });
  };

  PineTS.prototype._compile = function (ind) {
    var self = this;
    var src = (ind && ind.source) || '';
    if (self._compiled && self._compiledSrc === src) return Promise.resolve(self._compiled);
    return resolveLibraries(src, ind && ind._resolver ? ind._resolver : self.importResolver)
      .then(function (libs) {
        self._compiled = compile(src, { libraries: libs });
        self._compiledSrc = src;
        self._compiledLibs = libs;
        return self._compiled;
      });
  };

  PineTS.prototype._runner = function (compiled, ind, candles, extraConfig) {
    return new ScriptRunner(compiled, {
      bars: new BarSeries(barsOf(candles)),
      inputs: inputsOf(ind),
      config: runnerConfig(this, extraConfig),
    });
  };

  // One-shot compute. `res.plots` is the PineTS channel map.
  PineTS.prototype.run = function (ind) {
    var self = this;
    return self._pullInitial()
      .then(function (candles) {
        return self._compile(ind).then(function (compiled) {
          var runner = self._runner(compiled, ind, candles);
          var err = runner.error && runner.error();
          if (err) throw err;
          return { plots: snapshotPlots(runner.outputs(), candles) };
        });
      });
  };

  function snapshotPlots(outputs, candles) {
    var plots = {};
    var plan = channelPlan(outputs);
    var times = [];
    for (var i = 0; i < candles.length; i++) times.push(toMs(candleOf(candles[i]).time));
    var seen = Object.create(null);
    for (var p = 0; p < plan.length; p++) {
      var ch = plan[p];
      var data = [];
      if (ch.type === 'drawing') {
        data.push(drawingsEntry(ch, times.length ? times[times.length - 1] : 0, seen));
      } else {
        for (var b = 0; b < times.length; b++) data.push(entryAt(ch, b, times[b]));
      }
      plots[ch.key] = { data: data };
    }
    return plots;
  }

  // Optional streaming entry point. Emits one `data` event with the finished
  // sweep, then one event per batch of live bars. `plots[key].data` only ever
  // grows, and each event appends the entries for the bars that changed, which
  // is what the worker's monotonic consumer expects.
  PineTS.prototype.stream = function (ind, opts) {
    var self = this;
    opts = opts || {};
    var listeners = { data: [], error: [] };
    var stopped = false;
    var timer = null;
    var state = {
      runner: null, candles: [], plots: {}, plan: null, drawn: Object.create(null), seq: 0,
    };

    function fire(ev, arg) {
      var list = listeners[ev] || [];
      for (var i = 0; i < list.length; i++) { try { list[i](arg); } catch (e) { /* listener's problem */ } }
    }

    function ensureChannels(plan) {
      for (var i = 0; i < plan.length; i++) {
        if (!state.plots[plan[i].key]) state.plots[plan[i].key] = { data: [] };
      }
      return plan;
    }

    function appendBar(plan, idx, timeMs) {
      for (var i = 0; i < plan.length; i++) {
        var ch = plan[i];
        if (ch.type === 'drawing') continue;
        state.plots[ch.key].data.push(entryAt(ch, idx, timeMs));
      }
    }

    // A tick changes the forming bar in place. Pushing a second entry for the
    // same bar would make the series longer than the candle list, which is
    // exactly how study values end up on the wrong candles downstream.
    function updateBar(plan, idx, timeMs) {
      for (var i = 0; i < plan.length; i++) {
        var ch = plan[i];
        if (ch.type === 'drawing') continue;
        var arr = state.plots[ch.key].data;
        var entry = entryAt(ch, idx, timeMs);
        if (idx < arr.length) arr[idx] = entry; else arr.push(entry);
      }
    }

    function appendDrawings(plan, timeMs) {
      for (var i = 0; i < plan.length; i++) {
        var ch = plan[i];
        if (ch.type !== 'drawing') continue;
        var entry = drawingsEntry(ch, timeMs, state.drawn);
        if (entry.value.length) state.plots[ch.key].data.push(entry);
        else if (!state.plots[ch.key].data.length) state.plots[ch.key].data.push(entry);
        else state.plots[ch.key].data.push({ time: timeMs, value: [], options: entry.options });
      }
    }

    function lastTimeMs() {
      if (!state.candles.length) return 0;
      return toMs(candleOf(state.candles[state.candles.length - 1]).time);
    }

    function emitSweep() {
      state.plan = ensureChannels(channelPlan(state.runner.outputs()));
      for (var i = 0; i < state.candles.length; i++) {
        appendBar(state.plan, i, toMs(candleOf(state.candles[i]).time));
      }
      appendDrawings(state.plan, lastTimeMs());
      fire('data', { plots: state.plots, idx: state.candles.length - 1 });
    }

    function poll() {
      if (stopped || !self._provider) return;
      Promise.resolve()
        .then(function () { return self._provider.getMarketData(self.ticker, self.resolution, 1, Date.now()); })
        .then(function (fresh) {
          if (stopped || !fresh || !fresh.length) return;
          // Collapse a burst of updates for the same bar into one write: the
          // provider can hand back several ticks at once, and each of them
          // targets the same candle.
          var kindByIdx = Object.create(null), order = [];
          for (var i = 0; i < fresh.length; i++) {
            var c = fresh[i];
            var bar = candleOf(c);
            var last = state.candles.length ? state.candles[state.candles.length - 1] : null;
            var lastSec = last ? candleOf(last).time : null;
            var idx, kind;
            if (lastSec === null || bar.time > lastSec) {
              state.runner.onBar(bar);
              state.candles.push(c);
              idx = state.candles.length - 1;
              kind = 'append';
            } else if (bar.time === lastSec) {
              state.runner.onTick(bar);
              state.candles[state.candles.length - 1] = c;
              idx = state.candles.length - 1;
              kind = 'update';
            } else {
              continue; // older than the tail: not a live update
            }
            if (kindByIdx[idx] === undefined) { kindByIdx[idx] = kind; order.push(idx); }
            else if (kind === 'append') kindByIdx[idx] = 'append';
          }
          if (!order.length) return;
          state.plan = ensureChannels(channelPlan(state.runner.outputs()));
          for (var d = 0; d < order.length; d++) {
            var at = order[d];
            var tMs = toMs(candleOf(state.candles[at]).time);
            if (kindByIdx[at] === 'append') appendBar(state.plan, at, tMs);
            else updateBar(state.plan, at, tMs);
          }
          appendDrawings(state.plan, lastTimeMs());
          fire('data', { plots: state.plots, idx: state.candles.length - 1 });
        })
        .catch(function (e) { fire('error', e); });
    }

    function sweep() {
      return self._pullInitial()
        .then(function (candles) {
          return self._compile(ind).then(function (compiled) {
            if (stopped) return;
            state.candles = candles;
            state.runner = self._runner(compiled, ind, candles);
            var err = state.runner.error && state.runner.error();
            if (err) { fire('error', err); return; }
            emitSweep();
            if (stopped || !self._provider) return;
            timer = setInterval(poll, Math.max(4, opts.interval || 16));
          });
        })
        .catch(function (e) { fire('error', e); });
    }

    var handle = {
      on: function (ev, fn) {
        if (!listeners[ev]) listeners[ev] = [];
        listeners[ev].push(fn);
        return handle;
      },
      stop: function () {
        stopped = true;
        if (timer) { clearInterval(timer); timer = null; }
      },
      get stopped() { return stopped; },
    };

    sweep();
    return handle;
  };

  return {
    PineTS: PineTS,
    Indicator: Indicator,
    // exposed for tests / debugging
    _internal: {
      cssColor: cssColor, scanImports: scanImports, channelPlan: channelPlan,
      snapshotPlots: snapshotPlots, toSec: toSec, toMs: toMs, candleOf: candleOf,
    },
    version: VERSION,
  };
});