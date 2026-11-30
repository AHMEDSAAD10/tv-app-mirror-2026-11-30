// Non-ta stdlib: math.*, str.*, array.*, color.*, input.*, na/nz, and the
// plot family (plot/plotshape/plotchar/hline/fill/bgcolor/barcolor/
// alertcondition). Merged with ta.js into the single IMPLS registry the
// runtime dispatches through.
//
// Impl signatures:
//   stateless: step(rt, args, siteId) -> value          (site: false)
//   site:      init?(args) -> st, step(rt, site, args)  (default)

import { TA_IMPLS } from './ta.js';
import { NumBuf, ValBuf, NA, isNa, tokNum } from './numbuf.js';
import { namedColor, NAMED_COLORS, colorNew, colorRgb, colorFromGradient, packColor, unpackColor } from './colors.js';
import { MATRIX_IMPLS, isMatrixLike } from './matrix.js';

const nan = v => typeof v === 'number' && Number.isNaN(v);
const num = v => typeof v === 'number' && !Number.isNaN(v) ? v : NaN;

function arg(args, i, dflt) { return i < args.length && args[i] !== undefined ? args[i] : dflt; }

// ---------------------------------------------------------------------------
export const IMPLS = Object.assign(Object.create(null), TA_IMPLS, {

  // ---- math ----
  'math.abs': { site: false, step: (rt, a) => Math.abs(num(a[0])) },
  'math.max': { site: false, step: (rt, a) => { let r = -Infinity; for (const v of a) { if (nan(v)) return NaN; r = Math.max(r, v); } return r; } },
  'math.min': { site: false, step: (rt, a) => { let r = Infinity; for (const v of a) { if (nan(v)) return NaN; r = Math.min(r, v); } return r; } },
  'math.round': {
    site: false,
    step: (rt, a) => {
      const v = num(a[0]);
      if (nan(v)) return NaN;
      const p = arg(a, 1, 0);
      if (p === undefined || p === 0) return Math.round(v);
      const m = Math.pow(10, p);
      return Math.round(v * m) / m;
    },
  },
  'math.round_to_mintick': { site: false, step: (rt, a) => { const v = num(a[0]); const t = rt.config.mintick || 0.01; return nan(v) ? NaN : Math.round(v / t) * t; } },
  'math.floor': { site: false, step: (rt, a) => nan(a[0]) ? NaN : Math.floor(a[0]) },
  'math.ceil': { site: false, step: (rt, a) => nan(a[0]) ? NaN : Math.ceil(a[0]) },
  'math.sqrt': { site: false, step: (rt, a) => num(a[0]) < 0 ? NaN : Math.sqrt(num(a[0])) },
  'math.pow': { site: false, step: (rt, a) => Math.pow(num(a[0]), num(a[1])) },
  'math.exp': { site: false, step: (rt, a) => Math.exp(num(a[0])) },
  'math.log': { site: false, step: (rt, a) => num(a[0]) <= 0 ? NaN : Math.log(num(a[0])) },
  'math.log10': { site: false, step: (rt, a) => num(a[0]) <= 0 ? NaN : Math.log10(num(a[0])) },
  'math.sign': { site: false, step: (rt, a) => { const v = num(a[0]); return v === 0 || nan(v) ? v : v < 0 ? -1 : 1; } },
  'math.avg': { site: false, step: (rt, a) => { let s = 0, n = 0; for (const v of a) { if (nan(v)) return NaN; s += v; n++; } return n ? s / n : NaN; } },
  'math.todegrees': { site: false, step: (rt, a) => (num(a[0]) * 180) / Math.PI },
  'math.toradians': { site: false, step: (rt, a) => (num(a[0]) * Math.PI) / 180 },
  'math.sin': { site: false, step: (rt, a) => Math.sin(num(a[0])) },
  'math.cos': { site: false, step: (rt, a) => Math.cos(num(a[0])) },
  'math.tan': { site: false, step: (rt, a) => Math.tan(num(a[0])) },
  'math.asin': { site: false, step: (rt, a) => Math.asin(num(a[0])) },
  'math.acos': { site: false, step: (rt, a) => Math.acos(num(a[0])) },
  'math.atan': { site: false, step: (rt, a) => Math.atan(num(a[0])) },
  // math.sum(source, length) is the rolling window sum, identical to ta.sum:
  // it needs the per-site window state, so it cannot be a stateless stub.
  'math.sum': TA_IMPLS['ta.sum'],

  // ---- input.* (routed to the runtime's input machinery in call()) ----
  'input.int': { site: true, step: (rt, a, id) => rt.inputValue('input.int', id, a) },
  'input.float': { site: true, step: (rt, a, id) => rt.inputValue('input.float', id, a) },
  'input.bool': { site: true, step: (rt, a, id) => rt.inputValue('input.bool', id, a) },
  'input.string': { site: true, step: (rt, a, id) => rt.inputValue('input.string', id, a) },
  'input.color': { site: true, step: (rt, a, id) => rt.inputValue('input.color', id, a) },
  'input.source': { site: true, step: (rt, a, id) => rt.inputValue('input.source', id, a) },
  'input.timeframe': { site: true, step: (rt, a, id) => rt.inputValue('input.timeframe', id, a) },
  'input.symbol': { site: true, step: (rt, a, id) => rt.inputValue('input.string', id, a) },
  'input.session': { site: true, step: (rt, a, id) => rt.inputValue('input.string', id, a) },
  'input.price': { site: true, step: (rt, a, id) => rt.inputValue('input.float', id, a) },
  'input.time': { site: true, step: (rt, a, id) => rt.inputValue('input.int', id, a) },
  // R10: alias of input.string that records multiline: true in the spec
  'input.text_area': { site: true, step: (rt, a, id) => rt.inputValue('input.text_area', id, a) },
  // round 8 (R1): input.enum(defval, title) — a string input whose default is
  // an enum member; the host overrides it with a member's title
  'input.enum': { site: true, step: (rt, a, id) => rt.inputValue('input.enum', id, a) },

  // ---- ticker.* (R8): pure string transforms on ticker ids ----
  // TradingView's internal qualifier format is not public, so this build
  // uses a documented deterministic one: non-standard chart types carry a
  // "H_A:"/"R_A:" prefix that ticker.standard() strips. Session/adjustment
  // arguments are accepted but not encoded (no alternative-session data
  // model in this engine).
  'ticker.new': { site: false, step: (rt, a) => tickerJoin(a[0], a[1]) },
  'ticker.modify': { site: false, step: (rt, a) => tickerStandard(a[0]) },
  'ticker.standard': { site: false, step: (rt, a) => tickerStandard(a[0]) },
  'ticker.heikinashi': { site: false, step: (rt, a) => 'H_A:' + tickerStandard(a[0]) },
  'ticker.renko': { site: false, step: (rt, a) => 'R_A:' + tickerStandard(a[0]) },
  'ticker.inherit': { site: false, step: (rt, a) => tickerStandard(a[0]) },
  'ticker.tostring': { site: false, step: (rt, a) => tickerStandard(a[0]) },

  // ---- D3.1: drawings (data only; state in the runtime's journals) ----
  'label.new': {
    site: false,
    step: (rt, a) => rt.drawingCreate('label', {
      x: a[0], y: a[1], text: a[2] === undefined ? '' : String(a[2]),
      xloc: a[3] !== undefined ? a[3] : CONSTS['xloc.bar_index'],
      yloc: a[4] !== undefined ? a[4] : CONSTS['yloc.price'],
      color: a[5] !== undefined ? a[5] : CONSTS['color.blue'],
      style: a[6] !== undefined ? a[6] : CONSTS['label.style_label_down'],
      textcolor: a[7] !== undefined ? a[7] : CONSTS['color.white'],
      size: a[8] !== undefined ? a[8] : CONSTS['label.size_normal'],
      tooltip: a[9] === undefined ? '' : String(a[9]),
      textalign: a[10],
    }),
  },
  'label.set_xy': { site: false, step: (rt, a) => { rt.drawingSet('label', a[0], { x: a[1], y: a[2] }); } },
  'label.set_x': { site: false, step: (rt, a) => { rt.drawingSet('label', a[0], { x: a[1] }); } },
  'label.set_y': { site: false, step: (rt, a) => { rt.drawingSet('label', a[0], { y: a[1] }); } },
  'label.set_text': { site: false, step: (rt, a) => { rt.drawingSet('label', a[0], { text: a[1] === undefined ? '' : String(a[1]) }); } },
  'label.set_color': { site: false, step: (rt, a) => { rt.drawingSet('label', a[0], { color: a[1] }); } },
  'label.set_textcolor': { site: false, step: (rt, a) => { rt.drawingSet('label', a[0], { textcolor: a[1] }); } },
  'label.set_style': { site: false, step: (rt, a) => { rt.drawingSet('label', a[0], { style: a[1] }); } },
  'label.set_size': { site: false, step: (rt, a) => { rt.drawingSet('label', a[0], { size: a[1] }); } },
  'label.set_tooltip': { site: false, step: (rt, a) => { rt.drawingSet('label', a[0], { tooltip: a[1] === undefined ? '' : String(a[1]) }); } },
  'label.set_xloc': { site: false, step: (rt, a) => { rt.drawingSet('label', a[0], { xloc: a[1] }); } },
  'label.set_yloc': { site: false, step: (rt, a) => { rt.drawingSet('label', a[0], { yloc: a[1] }); } },
  'label.delete': { site: false, step: (rt, a) => { rt.drawingDelete('label', a[0]); } },
  'label.get_text': { site: false, step: (rt, a) => { const o = rt.drawingGet('label', a[0]); return o ? o.text : undefined; } },
  'label.get_x': { site: false, step: (rt, a) => { const o = rt.drawingGet('label', a[0]); return o ? o.x : undefined; } },
  'label.get_y': { site: false, step: (rt, a) => { const o = rt.drawingGet('label', a[0]); return o ? o.y : undefined; } },

  'line.new': {
    site: false,
    step: (rt, a) => rt.drawingCreate('line', {
      // chart.point arguments: (p1, p2) -> (p1.time, p1.price, p2.time, p2.price)
      x1: a[0] && a[0].__t === 'chart.point' ? a[0].time : a[0],
      y1: a[0] && a[0].__t === 'chart.point' ? a[0].price : a[1],
      x2: a[1] && a[1].__t === 'chart.point' ? a[1].time : a[2],
      y2: a[1] && a[1].__t === 'chart.point' ? a[1].price : a[3],
      xloc: a[4] !== undefined ? a[4] : CONSTS['xloc.bar_index'],
      extend: a[5] !== undefined ? a[5] : CONSTS['extend.none'],
      color: a[6] !== undefined ? a[6] : CONSTS['color.blue'],
      style: a[7] !== undefined ? a[7] : CONSTS['line.style_solid'],
      width: a[8] !== undefined ? a[8] : 1,
    }),
  },
  'line.set_xy': { site: false, step: (rt, a) => { rt.drawingSet('line', a[0], { x1: a[1], y1: a[2], x2: a[3], y2: a[4] }); } },
  // chart.point-aware: set_first_point(id, point) or (id, x, y) (D2.6)
  'line.set_first_point': {
    site: false,
    step: (rt, a) => {
      const p = a[1] !== null && typeof a[1] === 'object' && a[1].__t === 'chart.point'
        ? { x1: a[1].time, y1: a[1].price } : { x1: a[1], y1: a[2] };
      rt.drawingSet('line', a[0], p);
    },
  },
  'line.set_second_point': {
    site: false,
    step: (rt, a) => {
      const p = a[1] !== null && typeof a[1] === 'object' && a[1].__t === 'chart.point'
        ? { x2: a[1].time, y2: a[1].price } : { x2: a[1], y2: a[2] };
      rt.drawingSet('line', a[0], p);
    },
  },
  // v4-style aliases still used by real scripts
  'line.set_xy1': { site: false, step: (rt, a) => { rt.drawingSet('line', a[0], { x1: a[1], y1: a[2] }); } },
  'line.set_xy2': { site: false, step: (rt, a) => { rt.drawingSet('line', a[0], { x2: a[1], y2: a[2] }); } },
  'line.set_color': { site: false, step: (rt, a) => { rt.drawingSet('line', a[0], { color: a[1] }); } },
  'line.set_style': { site: false, step: (rt, a) => { rt.drawingSet('line', a[0], { style: a[1] }); } },
  'line.set_width': { site: false, step: (rt, a) => { rt.drawingSet('line', a[0], { width: a[1] }); } },
  'line.set_extend': { site: false, step: (rt, a) => { rt.drawingSet('line', a[0], { extend: a[1] }); } },
  'line.delete': { site: false, step: (rt, a) => { rt.drawingDelete('line', a[0]); } },
  'line.get_x': {
    site: false,
    step: (rt, a) => { const o = rt.drawingGet('line', a[0]); if (!o) return undefined; return (a[1] === 1) ? o.x2 : o.x1; },
  },
  'line.get_y': {
    site: false,
    step: (rt, a) => { const o = rt.drawingGet('line', a[0]); if (!o) return undefined; return (a[1] === 1) ? o.y2 : o.y1; },
  },
  // price on the line at x, by linear interpolation between the anchors
  'line.get_price': {
    site: false,
    step: (rt, a) => {
      const o = rt.drawingGet('line', a[0]);
      if (!o) return undefined;
      const x = a[1];
      if (o.x1 === o.x2) return o.y1;
      return o.y1 + (o.y2 - o.y1) * (x - o.x1) / (o.x2 - o.x1);
    },
  },

  'box.new': {
    site: false,
    step: (rt, a) => rt.drawingCreate('box', {
      left: a[0], top: a[1], right: a[2], bottom: a[3],
      border_color: a[4] !== undefined ? a[4] : CONSTS['color.blue'],
      border_width: a[5] !== undefined ? a[5] : 1,
      border_style: a[6] !== undefined ? a[6] : CONSTS['line.style_solid'],
      extend: a[7] !== undefined ? a[7] : CONSTS['extend.none'],
      xloc: a[8] !== undefined ? a[8] : CONSTS['xloc.bar_index'],
      bgcolor: a[9], text: a[10] === undefined ? undefined : String(a[10]), text_color: a[11], text_size: a[12],
    }),
  },
  'box.set_lefttop': { site: false, step: (rt, a) => { rt.drawingSet('box', a[0], { left: a[1], top: a[2] }); } },
  'box.set_rightbottom': { site: false, step: (rt, a) => { rt.drawingSet('box', a[0], { right: a[1], bottom: a[2] }); } },
  'box.set_left': { site: false, step: (rt, a) => { rt.drawingSet('box', a[0], { left: a[1] }); } },
  'box.set_top': { site: false, step: (rt, a) => { rt.drawingSet('box', a[0], { top: a[1] }); } },
  'box.set_right': { site: false, step: (rt, a) => { rt.drawingSet('box', a[0], { right: a[1] }); } },
  'box.set_bottom': { site: false, step: (rt, a) => { rt.drawingSet('box', a[0], { bottom: a[1] }); } },
  'box.set_border_color': { site: false, step: (rt, a) => { rt.drawingSet('box', a[0], { border_color: a[1] }); } },
  'box.set_bgcolor': { site: false, step: (rt, a) => { rt.drawingSet('box', a[0], { bgcolor: a[1] }); } },
  'box.delete': { site: false, step: (rt, a) => { rt.drawingDelete('box', a[0]); } },

  'linefill.new': {
    site: false,
    step: (rt, a) => {
      const l1 = a[0], l2 = a[1];
      // na line handles (not yet created) are tolerated like TradingView:
      // nothing is filled, na comes back — never an invented drawing
      if (!l1 || l1.__kind !== 'line' || !l2 || l2.__kind !== 'line') return NaN;
      return rt.drawingCreate('linefill', { line1: l1.id, line2: l2.id, color: a[2] });
    },
  },
  'linefill.set_color': { site: false, step: (rt, a) => { rt.drawingSet('linefill', a[0], { color: a[1] }); } },
  'linefill.delete': { site: false, step: (rt, a) => { rt.drawingDelete('linefill', a[0]); } },

  'table.new': {
    site: false,
    step: (rt, a) => rt.drawingCreate('table', {
      position: a[0], columns: a[1], rows: a[2],
      bgcolor: a[3], frame_color: a[4], frame_width: a[5], border_color: a[6], border_width: a[7],
      cells: [],
    }),
  },
  'table.cell': {
    site: false,
    step: (rt, a) => {
      const t = a[0];
      // na table handles: tolerated no-op like other drawing functions
      if (!t || t.__kind !== 'table') return NaN;
      const col = Math.trunc(num(a[1])), row = Math.trunc(num(a[2]));
      const cell = {
        col, row,
        text: a[3] === undefined ? '' : String(a[3]),
        width: a[4], height: a[5], text_color: a[6], text_halign: a[7], text_valign: a[8],
        text_size: a[9] !== undefined ? a[9] : CONSTS['label.size_normal'], bgcolor: a[10],
        tooltip: a[11] === undefined ? '' : String(a[11]),
      };
      // replace the cells ARRAY (immutably) so the mutation journal can
      // restore the pre-bar reference. The cells are read off the live
      // record, never off the handle: the handle is an indirection that
      // carries no data (round 7).
      const live = rt.drawingGet('table', t);
      if (!live) return NaN;
      rt.drawingSet('table', t, { cells: live.cells.filter(c => !(c.col === col && c.row === row)).concat([cell]) });
    },
  },
  'table.delete': { site: false, step: (rt, a) => { rt.drawingDelete('table', a[0]); } },

  // ---- D3.1 round 4: polyline — the last drawing kind, same journal ----
  'polyline.new': {
    site: false,
    step: (rt, a) => {
      const points = a[0];
      if (!Array.isArray(points)) return NaN; // na/invalid points: no drawing
      return rt.drawingCreate('polyline', {
        points: points.slice(),
        curved: a[1] !== undefined ? a[1] : false,
        closed: a[2] !== undefined ? a[2] : false,
        xloc: a[3] !== undefined ? a[3] : CONSTS['xloc.bar_index'],
        color: a[4] !== undefined ? a[4] : CONSTS['color.blue'],
        style: a[5] !== undefined ? a[5] : CONSTS['line.style_solid'],
        linewidth: a[6] !== undefined ? a[6] : 1,
      });
    },
  },
  'polyline.delete': { site: false, step: (rt, a) => { rt.drawingDelete('polyline', a[0]); } },
  'polyline.set_color': { site: false, step: (rt, a) => { rt.drawingSet('polyline', a[0], { color: a[1] }); } },
  'polyline.set_style': { site: false, step: (rt, a) => { rt.drawingSet('polyline', a[0], { style: a[1] }); } },
  'polyline.set_linewidth': { site: false, step: (rt, a) => { rt.drawingSet('polyline', a[0], { linewidth: a[1] }); } },
  'polyline.set_xloc': { site: false, step: (rt, a) => { rt.drawingSet('polyline', a[0], { xloc: a[1] }); } },

  // ---- D2.6: chart.point — the built-in point type ----
  'chart.point.new': {
    site: false,
    step: (rt, a) => ({ __t: 'chart.point', time: num(a[0]), price: num(a[1]), index: num(a[2]) }),
  },
  'chart.point.from_index': {
    site: false,
    step: (rt, a) => ({ __t: 'chart.point', time: NaN, price: num(a[1]), index: num(a[0]) }),
  },
  'chart.point.from_time': {
    site: false,
    step: (rt, a) => ({ __t: 'chart.point', time: num(a[0]), price: num(a[1]), index: NaN }),
  },

  // ---- box getters (gaps.pine reads the forming box's bounds) ----
  'box.get_left': { site: false, step: (rt, a) => { const o = rt.drawingGet('box', a[0]); return o ? o.left : undefined; } },
  'box.get_right': { site: false, step: (rt, a) => { const o = rt.drawingGet('box', a[0]); return o ? o.right : undefined; } },
  'box.get_top': { site: false, step: (rt, a) => { const o = rt.drawingGet('box', a[0]); return o ? o.top : undefined; } },
  'box.get_bottom': { site: false, step: (rt, a) => { const o = rt.drawingGet('box', a[0]); return o ? o.bottom : undefined; } },
  'line.get_x2': { site: false, step: (rt, a) => { const o = rt.drawingGet('line', a[0]); return o ? o.x2 : undefined; } },
  'line.get_y2': { site: false, step: (rt, a) => { const o = rt.drawingGet('line', a[0]); return o ? o.y2 : undefined; } },
  'line.get_x1': { site: false, step: (rt, a) => { const o = rt.drawingGet('line', a[0]); return o ? o.x1 : undefined; } },
  'line.get_y1': { site: false, step: (rt, a) => { const o = rt.drawingGet('line', a[0]); return o ? o.y1 : undefined; } },

  // ---- D2.4 / round 6: matrix.* lives in matrix.js (registered below) ----

  // max_bars_back(variable, num) — a hint for TV's history buffer sizing;
  // this engine keeps full history, so it is accepted and has no effect
  'max_bars_back': { site: false, step: () => NaN },

  // ---- na helpers ----
  // (tokNum, round 9 R4.2: a fundamentals field token coerces to its number,
  // so na/nz/fixnan see the configured value — na when the field is unset)
  'na': { site: false, step: (rt, a) => isNa(tokNum(a[0])) },
  'nz': { site: false, step: (rt, a) => { const x = tokNum(a[0]); return isNa(x) ? arg(a, 1, 0) : x; } },
  'fixnan': { site: false, step: (rt, a) => { const x = tokNum(a[0]); return isNa(x) ? arg(a, 1, NaN) : x; } },
  // type-cast builtins: color(na), int(x), float(x) — identity on values,
  // na passes through as na (never a coercion error)
  'color': { site: false, step: (rt, a) => (isNa(a[0]) ? NaN : a[0]) },
  'float': { site: false, step: (rt, a) => (isNa(a[0]) ? NaN : num(a[0])) },
  'int': { site: false, step: (rt, a) => (isNa(a[0]) ? NaN : Math.trunc(num(a[0]))) },
  'string': { site: false, step: (rt, a) => (a[0] === undefined || isNa(a[0]) ? (isNa(a[0]) ? 'NaN' : '') : String(a[0])) },
  'bool': { site: false, step: (rt, a) => rt.truthy(a[0]) },
  // drawing casts: line(na) / label(na) / box(na) initialize a handle-typed
  // variable to na (the value is na; the real handle comes later)
  'line': { site: false, step: (rt, a) => (a[0] === undefined || a[0] === null || isNa(a[0]) ? NaN : a[0]) },
  'label': { site: false, step: (rt, a) => (a[0] === undefined || a[0] === null || isNa(a[0]) ? NaN : a[0]) },
  'box': { site: false, step: (rt, a) => (a[0] === undefined || a[0] === null || isNa(a[0]) ? NaN : a[0]) },

  // request.currency_rate(from, to): 1.0 for equal currencies; na when the
  // pair has no feed (missing data is na, never a guess)
  'request.currency_rate': {
    site: false,
    step: (rt, a) => (String(a[0]) === String(a[1]) ? 1.0 : NaN),
  },

  // D2.6: chart.point.copy(from [, x, y]) — a copy with optional overrides
  'chart.point.copy': {
    site: false,
    step: (rt, a) => {
      const p = a[0];
      if (p === null || p === undefined || typeof p !== 'object' || p.__t !== 'chart.point') return NaN;
      return {
        __t: 'chart.point',
        time: a[1] !== undefined && !isNa(a[1]) ? num(a[1]) : p.time,
        price: a[2] !== undefined && !isNa(a[2]) ? num(a[2]) : p.price,
        index: p.index,
      };
    },
  },

  // ---- color ----
  'color.new': { site: false, step: (rt, a) => colorNew(a[0], num(a[1])) },
  'color.rgb': { site: false, step: (rt, a) => colorRgb(num(a[0]), num(a[1]), num(a[2]), arg(a, 3, 0)) },
  'color.from_gradient': { site: false, step: (rt, a) => colorFromGradient(num(a[0]), num(a[1]), a[2], num(a[3]), a[4]) },
  'color.r': { site: false, step: (rt, a) => (unpackColor(a[0]).r) },
  'color.g': { site: false, step: (rt, a) => (unpackColor(a[0]).g) },
  'color.b': { site: false, step: (rt, a) => (unpackColor(a[0]).b) },
  'color.t': { site: false, step: (rt, a) => 100 - Math.round(unpackColor(a[0]).a * 100 / 255) },

  // ---- str ----
  'str.tostring': {
    site: false,
    step: (rt, a) => {
      const v = a[0];
      const f = arg(a, 1, null);
      if (typeof v === 'boolean') return v ? 'true' : 'false';
      if (typeof v === 'number') {
        if (Number.isNaN(v)) return 'NaN';
        if (f && typeof f === 'string' && f.includes('.')) {
          const p = f.length - f.indexOf('.') - 1;
          return v.toFixed(p);
        }
        return String(v);
      }
      return isNa(v) ? 'NaN' : String(v);
    },
  },
  'str.tonumber': {
    site: false,
    step: (rt, a) => {
      const v = parseFloat(a[0]);
      return Number.isFinite(v) ? v : NaN;
    },
  },
  'str.length': { site: false, step: (rt, a) => (a[0] || '').length },
  'str.contains': { site: false, step: (rt, a) => String(a[0]).includes(String(a[1])) },
  'str.pos': { site: false, step: (rt, a) => String(a[0]).indexOf(String(a[1])) },
  'str.substring': { site: false, step: (rt, a) => { const s = String(a[0]); const st = Math.max(0, Math.trunc(num(a[1]))); const e = arg(a, 2, s.length); return s.substring(st, Math.trunc(num(e))); } },
  // S2: Pine replaces literal text — first occurrence only for str.replace,
  // every occurrence for str.replace_all. The needle is never treated as a
  // regex and the replacement never expands $ patterns (function replacer
  // / split-join). An empty needle returns the input unchanged.
  'str.replace': {
    site: false,
    step: (rt, a) => {
      const s = String(a[0]), needle = String(a[1]), rep = String(arg(a, 2, ''));
      if (needle === '') return s;
      return s.replace(needle, () => rep);
    },
  },
  'str.replace_all': {
    site: false,
    step: (rt, a) => {
      const s = String(a[0]), needle = String(a[1]), rep = String(arg(a, 2, ''));
      if (needle === '') return s;
      return s.split(needle).join(rep);
    },
  },
  'str.upper': { site: false, step: (rt, a) => String(a[0]).toUpperCase() },
  'str.lower': { site: false, step: (rt, a) => String(a[0]).toLowerCase() },
  'str.split': { site: false, step: (rt, a) => String(a[0]).split(String(a[1])) },
  'str.startswith': { site: false, step: (rt, a) => (isNa(a[0]) || isNa(a[1]) ? false : String(a[0]).startsWith(String(a[1]))) },
  'str.endswith': { site: false, step: (rt, a) => (isNa(a[0]) || isNa(a[1]) ? false : String(a[0]).endsWith(String(a[1]))) },
  'str.repeat': { site: false, step: (rt, a) => String(a[0]).repeat(Math.max(0, Math.trunc(num(a[1])))) },
  'str.repeat': { site: false, step: (rt, a) => String(a[0]).repeat(Math.max(0, Math.trunc(num(a[1])))) },
  'str.format': {
    site: false,
    step: (rt, a) => {
      const f = String(a[0]);
      return f.replace(/\{(\d+)(?::(\d+))?\}/g, (m, i, prec) => {
        const v = a[+i + 1];
        if (typeof v === 'number' && prec !== undefined) return v.toFixed(+prec);
        return strOf(v);
      });
    },
  },
  'str.compare': { site: false, step: (rt, a) => (String(a[0]) < String(a[1]) ? -1 : String(a[0]) > String(a[1]) ? 1 : 0) },

  // ---- type casts ----
  'int': { site: false, step: (rt, a) => { const v = num(a[0]); return nan(v) ? NaN : Math.trunc(v); } },
  'float': { site: false, step: (rt, a) => num(a[0]) },
  'bool': { site: false, step: (rt, a) => { const v = a[0]; return typeof v === 'boolean' ? v : nan(v) ? false : !!v; } },
});

function strOf(v) {
  if (typeof v === 'number') return Number.isNaN(v) ? 'NaN' : String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return String(v);
}

// ticker id helpers (R8) — see the ticker.* comment in IMPLS
function tickerJoin(prefix, ticker) {
  const p = String(prefix == null ? '' : prefix).trim();
  const t = String(ticker == null ? '' : ticker).trim();
  return p ? p + ':' + t : t;
}
function tickerStandard(id) {
  return String(id == null ? '' : id).replace(/^(?:H_A|R_A):/, '');
}

// ---------------------------------------------------------------------------
// array.* — arrays are plain JS arrays; every mutating op routes through the
// runtime so first-mutation-per-bar snapshots can be taken (collection
// rollback, matching Pine v6 semantics). The runtime passes itself as rt.
export const ARRAY_IMPLS = {
  'array.new_float': (rt, a) => newArr(rt, a[0], arg(a, 1, NaN)),
  'array.new_int': (rt, a) => newArr(rt, a[0], arg(a, 1, NaN)),
  'array.new_bool': (rt, a) => newArr(rt, a[0], arg(a, 1, NA)),
  'array.new_string': (rt, a) => newArr(rt, a[0], arg(a, 1, NA)),
  'array.new_color': (rt, a) => newArr(rt, a[0], arg(a, 1, NaN)),
  'array.new': (rt, a) => newArr(rt, a[0], arg(a, 1, NaN)), // generic array.new<T>() — T is discarded
  'array.from': (rt, a) => { const arr = a.slice(); track(arr, rt); return arr; },

  'array.size': (rt, a) => (Array.isArray(a[0]) ? a[0].length : NaN),
  'array.get': (rt, a) => {
    if (!Array.isArray(a[0])) throw new Error('array.get() expects an array');
    const i = Math.trunc(num(a[1]));
    // R1: coerce the NA sentinel / holes to NaN at the read boundary so the
    // symbol never reaches user arithmetic (JS would throw on ToNumber).
    if (i >= 0 && i < a[0].length) { const v = a[0][i]; return v === undefined || v === NA ? NaN : v; }
    return NaN;
  },
  'array.set': (rt, a) => { mut(rt, a[0]); a[0][Math.trunc(num(a[1]))] = a[2]; return NA; },
  'array.push': (rt, a) => { mut(rt, a[0]); a[0].push(a[1]); return NA; },
  'array.pop': (rt, a) => { mut(rt, a[0]); const v = a[0].pop(); return v === undefined || v === NA ? NaN : v; },
  'array.unshift': (rt, a) => { mut(rt, a[0]); return a[0].unshift(a[1]); },
  'array.shift': (rt, a) => { mut(rt, a[0]); const v = a[0].shift(); return v === undefined || v === NA ? NaN : v; },
  'array.insert': (rt, a) => { mut(rt, a[0]); a[0].splice(Math.trunc(num(a[1])), 0, a[2]); return NA; },
  'array.remove': (rt, a) => { mut(rt, a[0]); const v = a[0].splice(Math.trunc(num(a[1])), 1)[0]; return v === undefined || v === NA ? NaN : v; },
  'array.clear': (rt, a) => { mut(rt, a[0]); a[0].length = 0; return NA; },
  'array.includes': (rt, a) => a[0].includes(a[1]),
  'array.indexof': (rt, a) => a[0].indexOf(a[1]),
  'array.lastindexof': (rt, a) => a[0].lastIndexOf(a[1]),
  'array.last': (rt, a) => { const v = a[0].length ? a[0][a[0].length - 1] : NA; return v === undefined || v === NA ? NaN : v; },
  'array.first': (rt, a) => { const v = a[0].length ? a[0][0] : NA; return v === undefined || v === NA ? NaN : v; },
  'array.sum': (rt, a) => { let s = 0; for (const v of a[0]) { if (nan(v)) return NaN; s += v; } return s; },
  'array.avg': (rt, a) => { const w = a[0]; let s = 0; for (const v of w) { if (nan(v)) return NaN; s += v; } return w.length ? s / w.length : NaN; },
  'array.average': (rt, a) => { let s = 0, n = 0; for (const v of a[0]) { if (nan(v)) return NaN; s += v; n++; } return n ? s / n : NaN; },
  'array.min': (rt, a) => Math.min(...a[0]),
  'array.max': (rt, a) => Math.max(...a[0]),
  'array.reverse': (rt, a) => { mut(rt, a[0]); a[0].reverse(); return NA; },
  'array.sort': (rt, a) => {
    mut(rt, a[0]);
    const desc = a[1] === 1; // sort.descending
    a[0].sort((x, y) => (typeof x === 'number' && typeof y === 'number' ? (desc ? y - x : x - y) : (desc ? String(y) > String(x) : String(x) > String(y))));
    return NA;
  },
  'array.join': (rt, a) => a[0].map(v => (typeof v === 'number' && Number.isNaN(v) ? 'NaN' : String(v))).join(a[1] === undefined ? ' ' : String(a[1])),
  'array.sort_indices': (rt, a) => a[0].map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]).map(p => p[1]),
  'array.slice': (rt, a) => a[0].slice(Math.trunc(num(a[1])), a.length > 2 ? Math.trunc(num(a[2])) : undefined),
  'array.copy': (rt, a) => { const c = a[0].slice(); track(c, rt); return c; },
  'array.concat': (rt, a) => { const c = a[0].concat(a[1]); track(c, rt); return c; },
  'array.fill': (rt, a) => { mut(rt, a[0]); const arr = a[0]; const v = a[1]; for (let i = arg(a, 2, 0); i < arg(a, 3, arr.length); i++) arr[i] = v; return NA; },
  'array.range': (rt, a) => (a[0].length ? Math.max(...a[0]) - Math.min(...a[0]) : NaN),
  'array.median': (rt, a) => { const w = a[0].slice().sort((x, y) => x - y); const n = w.length; return n === 0 ? NaN : n % 2 ? w[(n - 1) / 2] : (w[n / 2 - 1] + w[n / 2]) / 2; },
  'array.stdev': (rt, a) => { const w = a[0]; const n = w.length; if (n < 1) return NaN; let m = 0; for (const v of w) m += v; m /= n; let s = 0; for (const v of w) s += (v - m) * (v - m); return Math.sqrt(s / (a[1] === false ? n : Math.max(1, n - 1))); },
};

function newArr(rt, size, init) {
  const n = Math.max(0, Math.trunc(num(size)) || 0);
  const arr = new Array(n).fill(init);
  track(arr, rt);
  return arr;
}
function track(arr, rt) {
  if (Array.isArray(arr)) rt.markArray(arr);
  return arr;
}
function mut(rt, arr) {
  if (!Array.isArray(arr)) throw new Error('array.* function called on a non-array value');
  rt.markArrayMut(arr);
}

// Register array functions and the complete matrix.* set as stateless impls.
for (const [k, fn] of Object.entries(ARRAY_IMPLS)) {
  IMPLS[k] = { site: false, step: (rt, a) => fn(rt, a) };
}
for (const [k, fn] of Object.entries(MATRIX_IMPLS)) {
  IMPLS[k] = { site: false, step: fn };
}

// Method-call dispatch: obj.method(args). obj runtime type -> namespace.
const mx = (name) => (rt, o, a) => MATRIX_IMPLS['matrix.' + name](rt, [o, ...a]);
export const METHODS = {
  'push': (rt, o, a) => ARRAY_IMPLS['array.push'](rt, [o, ...a]),
  'pop': (rt, o, a) => ARRAY_IMPLS['array.pop'](rt, [o, ...a]),
  'unshift': (rt, o, a) => ARRAY_IMPLS['array.unshift'](rt, [o, ...a]),
  'shift': (rt, o, a) => ARRAY_IMPLS['array.shift'](rt, [o, ...a]),
  // matrix-aware get/set: two indices (r, c) on a matrix; one index on an
  // array (array.get/set never receives a second numeric argument). A
  // tagged matrix/vector (matrix.new / matrix.row result) is routed to the
  // matrix functions by the runtime's callMethod before reaching here.
  'set': (rt, o, a) => (isMatrixLike(o) && a.length >= 2 && typeof a[1] === 'number'
    ? MATRIX_IMPLS['matrix.set'](rt, [o, a[0], a[1], a[2]])
    : ARRAY_IMPLS['array.set'](rt, [o, ...a])),
  'get': (rt, o, a) => (isMatrixLike(o) && a.length >= 2 && typeof a[1] === 'number'
    ? MATRIX_IMPLS['matrix.get'](rt, [o, a[0], a[1]])
    : ARRAY_IMPLS['array.get'](rt, [o, ...a])),
  // D2.4 / round 6: matrix methods on untagged arrays-of-arrays
  'rows': (rt, o) => (isMatrixLike(o) ? MATRIX_IMPLS['matrix.rows'](rt, [o]) : NaN),
  'cols': (rt, o) => (isMatrixLike(o) ? MATRIX_IMPLS['matrix.columns'](rt, [o]) : 0),
  'row': mx('row'),
  'col': mx('col'),
  'add_row': mx('add_row'),
  'add_col': mx('add_col'),
  'remove_row': mx('remove_row'),
  'remove_col': mx('remove_col'),
  'elements_count': (rt, o) => (isMatrixLike(o) ? MATRIX_IMPLS['matrix.elements_count'](rt, [o]) : 0),
  'insert': (rt, o, a) => ARRAY_IMPLS['array.insert'](rt, [o, ...a]),
  'remove': (rt, o, a) => ARRAY_IMPLS['array.remove'](rt, [o, ...a]),
  'clear': (rt, o, a) => ARRAY_IMPLS['array.clear'](rt, [o, ...a]),
  'size': (rt, o, a) => ARRAY_IMPLS['array.size'](rt, [o]),
  'includes': (rt, o, a) => ARRAY_IMPLS['array.includes'](rt, [o, ...a]),
  'indexof': (rt, o, a) => ARRAY_IMPLS['array.indexof'](rt, [o, ...a]),
  'lastindexof': (rt, o, a) => ARRAY_IMPLS['array.lastindexof'](rt, [o, ...a]),
  'last': (rt, o, a) => ARRAY_IMPLS['array.last'](rt, [o]),
  'first': (rt, o, a) => ARRAY_IMPLS['array.first'](rt, [o]),
  'sum': (rt, o, a) => ARRAY_IMPLS['array.sum'](rt, [o]),
  'average': (rt, o, a) => ARRAY_IMPLS['array.average'](rt, [o]),
  'avg': (rt, o, a) => ARRAY_IMPLS['array.avg'](rt, [o]),
  'min': (rt, o, a) => ARRAY_IMPLS['array.min'](rt, [o]),
  'max': (rt, o, a) => ARRAY_IMPLS['array.max'](rt, [o]),
  'reverse': (rt, o, a) => ARRAY_IMPLS['array.reverse'](rt, [o]),
  'sort': (rt, o, a) => ARRAY_IMPLS['array.sort'](rt, [o]),
  'join': (rt, o, a) => ARRAY_IMPLS['array.join'](rt, [o, ...a]),
  'slice': (rt, o, a) => ARRAY_IMPLS['array.slice'](rt, [o, ...a]),
  'copy': (rt, o, a) => ARRAY_IMPLS['array.copy'](rt, [o]),
  'concat': (rt, o, a) => ARRAY_IMPLS['array.concat'](rt, [o, ...a]),
  'fill': (rt, o, a) => ARRAY_IMPLS['array.fill'](rt, [o, ...a]),
  'range': (rt, o, a) => ARRAY_IMPLS['array.range'](rt, [o]),
  'median': (rt, o, a) => ARRAY_IMPLS['array.median'](rt, [o]),
  'stdev': (rt, o, a) => ARRAY_IMPLS['array.stdev'](rt, [o]),
  // str methods
  'contains': (rt, o, a) => String(o).includes(String(a[0])),
  'split': (rt, o, a) => String(o).split(String(a[0])),
  'replace': (rt, o, a) => String(o).split(String(a[0])).join(String(a[1])),
  'pos': (rt, o, a) => String(o).indexOf(String(a[0])),
  'length': (rt, o) => String(o).length,
  'upper': (rt, o) => String(o).toUpperCase(),
  'lower': (rt, o) => String(o).toLowerCase(),
  'tostring': (rt, o, a) => strOf(o),
  'tonumber': (rt, o) => { const v = parseFloat(o); return Number.isFinite(v) ? v : NaN; },
  // map methods
  'put': (rt, o, a) => MAP_IMPLS['map.put'](rt, [o, ...a]),
  // D3.1 drawing methods — dispatch by the handle's __kind; all go through
  // the runtime's mutation journal so ticks roll them back
  'delete': (rt, o) => { if (o && o.__kind) rt.drawingDelete(o.__kind, o); },
  'set_xy': (rt, o, a) => {
    if (o && o.__kind === 'line') rt.drawingSet('line', o, { x1: a[0], y1: a[1], x2: a[2], y2: a[3] });
    else if (o && o.__kind) rt.drawingSet(o.__kind, o, { x: a[0], y: a[1] });
  },
  'set_x': (rt, o, a) => { if (o && o.__kind === 'label') rt.drawingSet('label', o, { x: a[0] }); },
  'set_y': (rt, o, a) => { if (o && o.__kind === 'label') rt.drawingSet('label', o, { y: a[0] }); },
  'set_first_point': (rt, o, a) => { if (o && o.__kind === 'line') rt.drawingSet('line', o, { x1: a[0], y1: a[1] }); },
  'set_second_point': (rt, o, a) => { if (o && o.__kind === 'line') rt.drawingSet('line', o, { x2: a[0], y2: a[1] }); },
  'set_xy1': (rt, o, a) => { if (o && o.__kind === 'line') rt.drawingSet('line', o, { x1: a[0], y1: a[1] }); },
  'set_xy2': (rt, o, a) => { if (o && o.__kind === 'line') rt.drawingSet('line', o, { x2: a[0], y2: a[1] }); },
  'set_left': (rt, o, a) => { if (o && o.__kind === 'box') rt.drawingSet('box', o, { left: a[0] }); },
  'set_right': (rt, o, a) => { if (o && o.__kind === 'box') rt.drawingSet('box', o, { right: a[0] }); },
  'set_top': (rt, o, a) => { if (o && o.__kind === 'box') rt.drawingSet('box', o, { top: a[0] }); },
  'set_bottom': (rt, o, a) => { if (o && o.__kind === 'box') rt.drawingSet('box', o, { bottom: a[0] }); },
  'set_text': (rt, o, a) => { if (o && (o.__kind === 'label' || o.__kind === 'table')) rt.drawingSet(o.__kind, o, { text: a[0] === undefined ? '' : String(a[0]) }); },
  'set_color': (rt, o, a) => { if (o && o.__kind) rt.drawingSet(o.__kind, o, { color: a[0] }); },
  'set_textcolor': (rt, o, a) => { if (o && o.__kind === 'label') rt.drawingSet('label', o, { textcolor: a[0] }); },
  'set_style': (rt, o, a) => { if (o && o.__kind) rt.drawingSet(o.__kind, o, { style: a[0] }); },
  'set_size': (rt, o, a) => { if (o && o.__kind === 'label') rt.drawingSet('label', o, { size: a[0] }); },
  'set_tooltip': (rt, o, a) => { if (o && o.__kind) rt.drawingSet(o.__kind, o, { tooltip: a[0] === undefined ? '' : String(a[0]) }); },
  'set_width': (rt, o, a) => { if (o && o.__kind === 'line') rt.drawingSet('line', o, { width: a[0] }); },
  'set_extend': (rt, o, a) => { if (o && o.__kind) rt.drawingSet(o.__kind, o, { extend: a[0] }); },
  'set_bgcolor': (rt, o, a) => { if (o && (o.__kind === 'box' || o.__kind === 'table')) rt.drawingSet(o.__kind, o, { bgcolor: a[0] }); },
  'set_border_color': (rt, o, a) => { if (o && o.__kind === 'box') rt.drawingSet('box', o, { border_color: a[0] }); },
  'get_x': (rt, o, a) => (o && o.__kind === 'line' ? (a[0] === 1 ? o.x2 : o.x1) : o && o.__kind === 'label' ? o.x : undefined),
  'get_y': (rt, o, a) => (o && o.__kind === 'line' ? (a[0] === 1 ? o.y2 : o.y1) : o && o.__kind === 'label' ? o.y : undefined),
  'get_price': (rt, o, a) => {
    if (!o || o.__kind !== 'line') return undefined;
    if (o.x1 === o.x2) return o.y1;
    return o.y1 + (o.y2 - o.y1) * (a[0] - o.x1) / (o.x2 - o.x1);
  },
  'get_text': (rt, o) => (o && o.__kind === 'label' ? o.text : undefined),
  // method form of table.cell(tbl, col, row, ...) — params enable the
  // named-argument form t.cell(0, 0, "x", text_color=...)
  'cell': (rt, o, a) => IMPLS['table.cell'].step(rt, [o, ...a]),
};
METHODS['cell'].params = ['column', 'row', 'text', 'width', 'height', 'text_color', 'text_halign', 'text_valign', 'text_size', 'bgcolor', 'tooltip'];
// D2.4: matrix add_row/add_col take (index, array_id) named arguments
METHODS['add_row'].params = ['index', 'array_id'];
METHODS['add_col'].params = ['index', 'array_id'];
METHODS['remove_row'].params = ['index'];
METHODS['remove_col'].params = ['index'];
METHODS['row'].params = ['row'];
METHODS['col'].params = ['column'];
// D2.4: matrix.columns() — the v6 name (cols is the v5 alias)
METHODS['columns'] = (rt, o) => (isMatrixLike(o) ? MATRIX_IMPLS['matrix.columns'](rt, [o]) : 0);
// array.sort(id, order) — sort.descending reverses the comparison
METHODS['sort'].params = ['order'];
// D3.1: line endpoint setters (pivot-points moves the second anchor)
METHODS['set_x2'] = (rt, o, a) => { if (o && o.__kind === 'line') rt.drawingSet('line', o, { x2: a[0] }); };
METHODS['set_y2'] = (rt, o, a) => { if (o && o.__kind === 'line') rt.drawingSet('line', o, { y2: a[0] }); };
METHODS['set_x1'] = (rt, o, a) => { if (o && o.__kind === 'line') rt.drawingSet('line', o, { x1: a[0] }); };
METHODS['set_y1'] = (rt, o, a) => { if (o && o.__kind === 'line') rt.drawingSet('line', o, { y1: a[0] }); };
// D3.1: table.merge_cells(startCol, startRow, endCol, endRow) — recorded as
// data on the table drawing (a host bridge renders merged ranges)
METHODS['merge_cells'] = (rt, o, a) => {
  if (o && o.__kind === 'table') {
    const t = rt.drawingGet('table', o);
    if (!t) return NA;
    const range = {
      startCol: Math.trunc(num(a[0])), startRow: Math.trunc(num(a[1])),
      endCol: Math.trunc(num(a[2])), endRow: Math.trunc(num(a[3])),
    };
    rt.drawingSet('table', o, { merges: (t.merges || []).concat([range]) });
  }
  return NA;
};
METHODS['add_col'].params = ['index', 'array_id'];
// D2.6: box/line getters as methods (activeBox.get_top(), pivotLine.get_x2())
METHODS['get_top'] = (rt, o) => (o && o.__kind === 'box' ? rt.drawingGet('box', o).top : undefined);
METHODS['get_bottom'] = (rt, o) => (o && o.__kind === 'box' ? rt.drawingGet('box', o).bottom : undefined);
METHODS['get_left'] = (rt, o) => (o && o.__kind === 'box' ? rt.drawingGet('box', o).left : undefined);
METHODS['get_right'] = (rt, o) => (o && o.__kind === 'box' ? rt.drawingGet('box', o).right : undefined);
METHODS['get_x2'] = (rt, o) => (o && o.__kind === 'line' ? rt.drawingGet('line', o).x2 : undefined);
METHODS['get_y2'] = (rt, o) => (o && o.__kind === 'line' ? rt.drawingGet('line', o).y2 : undefined);
METHODS['get_x'] = (rt, o) => {
  if (o && o.__kind === 'line') { const l = rt.drawingGet('line', o); return l ? l.x1 : undefined; }
  if (o && o.__kind === 'label') { const b = rt.drawingGet('label', o); return b ? b.x : undefined; }
  return undefined;
};
METHODS['get_y'] = (rt, o) => {
  if (o && o.__kind === 'line') { const l = rt.drawingGet('line', o); return l ? l.y1 : undefined; }
  if (o && o.__kind === 'label') { const b = rt.drawingGet('label', o); return b ? b.y : undefined; }
  return undefined;
};
// chart.point-aware point setters: set_first_point(id, point) /
// set_second_point(id, point) accept a chart.point for x/y
const pointXY = (v, xKey, yKey) => {
  if (v !== null && typeof v === 'object' && v.__t === 'chart.point') return { [xKey]: v.time, [yKey]: v.price };
  return null;
};
METHODS['set_first_point'] = (rt, o, a) => {
  if (o && o.__kind === 'line') {
    const p = pointXY(a[0], 'x1', 'y1');
    rt.drawingSet('line', o, p || { x1: a[0], y1: a[1] });
  }
};
METHODS['set_second_point'] = (rt, o, a) => {
  if (o && o.__kind === 'line') {
    const p = pointXY(a[0], 'x2', 'y2');
    rt.drawingSet('line', o, p || { x2: a[0], y2: a[1] });
  }
};

// ---------------------------------------------------------------------------
// map.* — key/value collections with the same rollback discipline as arrays
// (snapshot on first mutation per bar, restore on rollback). Maps are JS
// Map instances; keys may be numbers, strings, or booleans.
export const MAP_IMPLS = {
  'map.new': (rt, a) => {
    const m = new Map();
    rt.markMap(m);
    return m;
  },
  'map.put': (rt, a) => { mapMut(rt, a[0]); a[0].set(a[1], a[2]); return NA; },
  // R1: missing key -> NaN (not the NA sentinel) so arithmetic never sees it
  'map.get': (rt, a) => { if (a[0].has(a[1])) { const v = a[0].get(a[1]); return v === undefined || v === NA ? NaN : v; } return NaN; },
  'map.remove': (rt, a) => { mapMut(rt, a[0]); return a[0].delete(a[1]) ? a[1] : NaN; },
  'map.contains': (rt, a) => a[0].has(a[1]),
  'map.keys': (rt, a) => { const arr = Array.from(a[0].keys()); track(arr, rt); return arr; },
  'map.values': (rt, a) => { const arr = Array.from(a[0].values()); track(arr, rt); return arr; },
  'map.size': (rt, a) => a[0].size,
  'map.clear': (rt, a) => { mapMut(rt, a[0]); a[0].clear(); return NA; },
  'map.copy': (rt, a) => { const m = new Map(a[0]); rt.markMap(m); return m; },
};
function mapMut(rt, m) {
  if (!(m instanceof Map)) throw new Error('map.* function called on a non-map value');
  rt.markMapMut(m);
}
for (const [k, fn] of Object.entries(MAP_IMPLS)) {
  IMPLS[k] = { site: false, step: (rt, a) => fn(rt, a) };
}

// ---------------------------------------------------------------------------
// Compile-time constants (namespaces usable as values).
export const CONSTS = Object.assign(Object.create(null), {
  // math
  'math.pi': Math.PI, 'math.e': Math.E, 'math.phi': (1 + Math.sqrt(5)) / 2,
  'math.rphi': 1 / ((1 + Math.sqrt(5)) / 2),
  // colors
  ...Object.fromEntries(Object.entries(NAMED_COLORS).map(([k, v]) => ['color.' + k, v])),
  // plot styles
  'plot.style_line': 0, 'plot.style_linebr': 1, 'plot.style_stepline': 2, 'plot.style_stepline_diamond': 3,
  'plot.style_histogram': 4, 'plot.style_cross': 5, 'plot.style_area': 6, 'plot.style_columns': 7,
  'plot.style_circles': 8, 'plot.style_line_with_markers': 9, 'plot.style_area_with_markers': 10,
  // shape/location/size/text
  'shape.xcross': 0, 'shape.cross': 1, 'shape.triangleup': 2, 'shape.triangledown': 3, 'shape.flag': 4,
  'shape.circle': 5, 'shape.arrowup': 6, 'shape.arrowdown': 7, 'shape.labelup': 8, 'shape.labeldown': 9,
  'shape.diamond': 10, 'shape.square': 11, 'shape.triangleleft': 12, 'shape.triangleright': 13,
  'shape.arrowupleft': 14, 'shape.arrowupright': 15, 'shape.arrowleft': 16, 'shape.arrowright': 17,
  'shape.arrowdownleft': 18, 'shape.arrowdownright': 19,
  'location.abovebar': 0, 'location.belowbar': 1, 'location.top': 2, 'location.bottom': 3,
  'location.absolute': 4, 'location.overlay': 5,
  'size.auto': 0, 'size.tiny': 1, 'size.small': 2, 'size.normal': 3, 'size.large': 4, 'size.huge': 5,
  'text.align_left': 0, 'text.align_center': 1, 'text.align_right': 2,
  // hline styles
  'hline.style_solid': 0, 'hline.style_dotted': 1, 'hline.style_dashed': 2,
  // format/display
  'format.price': 0, 'format.volume': 1, 'format.percent': 2, 'format.inherit': 3,
  'display.none': 0, 'display.pane': 1, 'display.data_window': 2, 'display.price_scale': 3,
  'display.status_line': 4, 'display.all': 5,
  // barmerge / lookahead
  'barmerge.gaps_on': 0, 'barmerge.gaps_off': 1, 'barmerge.lookahead_on': 2, 'barmerge.lookahead_off': 3,
  'settlement_as_close.off': 0, 'settlement_as_close.on': 1,
  // sort order (array.sort / matrix.sort). The TradingView matrix guide
  // writes `order.ascending`; both spellings resolve.
  'sort.ascending': 0, 'sort.descending': 1,
  'order.ascending': 0, 'order.descending': 1,
  // alert frequencies
  'alert.freq_once_per_bar': 0, 'alert.freq_once_per_bar_close': 1, 'alert.freq_all': 2,
  // session
  'session.ismarket': 1, 'session.ispremarket': 2, 'session.ispostmarket': 3,
  'dayofweek.sunday': 1, 'dayofweek.monday': 2, 'dayofweek.tuesday': 3, 'dayofweek.wednesday': 4,
  'dayofweek.thursday': 5, 'dayofweek.friday': 6, 'dayofweek.saturday': 7,
  // D3.1 drawing enums (opaque ids; the host bridge maps them)
  'label.style_label_up': 0, 'label.style_label_down': 1, 'label.style_label_left': 2, 'label.style_label_right': 3,
  'label.style_label_center': 4, 'label.style_label_upper_left': 5, 'label.style_label_upper_right': 6,
  'label.style_label_lower_left': 7, 'label.style_label_lower_right': 8, 'label.style_none': 9,
  'label.style_text_outline': 10,
  'label.size_auto': 0, 'label.size_tiny': 1, 'label.size_small': 2, 'label.size_normal': 3,
  'label.size_large': 4, 'label.size_huge': 5,
  'line.style_solid': 0, 'line.style_dotted': 1, 'line.style_dashed': 2,
  'extend.none': 0, 'extend.left': 1, 'extend.right': 2, 'extend.both': 3,
  'xloc.bar_index': 0, 'xloc.bar_time': 1,
  'yloc.price': 0, 'yloc.abovebar': 1, 'yloc.belowbar': 2,
  'position.top_left': 0, 'position.top_center': 1, 'position.top_right': 2,
  'position.middle_left': 3, 'position.middle_center': 4, 'position.middle_right': 5,
  'position.bottom_left': 6, 'position.bottom_center': 7, 'position.bottom_right': 8,
  'linefill.gradient_none': 0, 'linefill.gradient_accurate': 1, 'linefill.gradient_early': 2,
  // strategy.* enums (values mirror strategy.js; direction: 1 = long, -1 = short)
  'strategy.long': 1, 'strategy.short': -1, 'strategy.both': 0,
  'strategy.direction.long': 1, 'strategy.direction.short': -1, 'strategy.direction.all': 0,
  'strategy.fixed': 0, 'strategy.cash': 1, 'strategy.percent_of_equity': 2, 'strategy.percent_of_equity_leverage': 3,
  'strategy.commission.percent': 0, 'strategy.commission.cash_per_contract': 1, 'strategy.commission.cash_per_order': 2,
  'strategy.oca.none': 0, 'strategy.oca.cancel': 1, 'strategy.oca.reduce': 2,
  'strategy.alert.freq_all': 2, 'strategy.alert.freq_once_per_bar': 0, 'strategy.alert.freq_once_per_bar_close': 1,
  // currency.* (ISO 4217 codes used by currency= and request.currency_rate)
  'currency.NONE': '', 'currency.USD': 'USD', 'currency.EUR': 'EUR', 'currency.GBP': 'GBP', 'currency.JPY': 'JPY',
  'currency.CHF': 'CHF', 'currency.CAD': 'CAD', 'currency.AUD': 'AUD', 'currency.NZD': 'NZD', 'currency.CNY': 'CNY',
  'currency.HKD': 'HKD', 'currency.SGD': 'SGD', 'currency.INR': 'INR', 'currency.KRW': 'KRW', 'currency.RUB': 'RUB',
  'currency.BRL': 'BRL', 'currency.TRY': 'TRY', 'currency.ZAR': 'ZAR', 'currency.SEK': 'SEK', 'currency.NOK': 'NOK',
  'currency.DKK': 'DKK', 'currency.PLN': 'PLN', 'currency.MXN': 'MXN', 'currency.TWD': 'TWD', 'currency.IDR': 'IDR',
  'currency.THB': 'THB', 'currency.VND': 'VND', 'currency.MYR': 'MYR', 'currency.PHP': 'PHP', 'currency.ILS': 'ILS',
  'currency.AED': 'AED', 'currency.SAR': 'SAR', 'currency.ARS': 'ARS', 'currency.CLP': 'CLP', 'currency.COP': 'COP',
  'currency.CZK': 'CZK', 'currency.HUF': 'HUF', 'currency.ISK': 'ISK', 'currency.RON': 'RON', 'currency.BGN': 'BGN',
  'currency.HRK': 'HRK', 'currency.RSD': 'RSD', 'currency.UAH': 'UAH', 'currency.EGP': 'EGP', 'currency.NGN': 'NGN',
  'currency.KES': 'KES', 'currency.PKR': 'PKR', 'currency.BDT': 'BDT', 'currency.LKR': 'LKR', 'currency.NPR': 'NPR',
  'currency.KWD': 'KWD', 'currency.QAR': 'QAR', 'currency.BHD': 'BHD', 'currency.OMR': 'OMR', 'currency.JOD': 'JOD',
  'currency.LBP': 'LBP', 'currency.IQD': 'IQD', 'currency.MAD': 'MAD', 'currency.TND': 'TND', 'currency.DZD': 'DZD',
  'currency.XAU': 'XAU', 'currency.XAG': 'XAG', 'currency.BTC': 'BTC', 'currency.ETH': 'ETH',
});

// ---------------------------------------------------------------------------
// Plot family — registered as site impls; the runtime stores slot outputs.
// These impls live in runtime.js (they need the output-slot machinery).

export { NumBuf, ValBuf, NA };
