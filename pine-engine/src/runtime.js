// ScriptRuntime: TradingView's per-bar execution model.
//
//   execBar(i):
//     * i == lastBar        -> rollback (restore committed state), re-execute
//     * i == lastBar + 1    -> commit the previous bar, execute the new one
//     * i > lastBar         -> forward step (truncate(n) past the live bar):
//                              from the nearest checkpoint, else straight on
//     * i < lastBar         -> back (truncate(n) behind the live bar): restore
//                              the nearest checkpoint below i-1 and replay
//                              i's bars; from bar 0 when there is none
//
//  Rollback restores: global variables to their committed values (`var`
//  reverts, plain variables re-initialize on re-execution, `varip` keeps
//  the intrabar value), ta.* site states, plot/shape/color outputs for the
//  forming bar, array contents (first-mutation snapshot), and local `var`
//  storage. This makes a tick on the forming bar equivalent to a clean
//  replay of the whole history — the property the tests verify.
//
//  Checkpoints (S8, round 7) make both directions exact: after truncate(n)
//  the engine holds what a from-scratch run over bars 0..n holds — values,
//  the list and order of the outputs, drawings and their identities,
//  request.security state, strategy state. See the S8 section below.

import { IMPLS, METHODS } from './stdlib.js';
import { Site, Buf, copyState } from './site.js';
import { NumBuf, ValBuf, NA, isNa, tokNum } from './numbuf.js';
import { BarSeries } from './bars.js';
import { copyTags, matrixMethod } from './matrix.js';
import { StrategyState, STRATEGY_IMPLS } from './strategy.js';

// strategy.* functions live in strategy.js (they need the broker emulator)
Object.assign(IMPLS, STRATEGY_IMPLS);

// checkpoint buffer keys (S8): per-bar NumBuf/ValBuf fields on output slots
const CKPT_NUM_KEYS = ['values', 'colors', 'topColors', 'bottomColors',
  'open', 'high', 'low', 'close', 'wickcolors', 'bordercolors', 'equity', 'drawdown'];
const CKPT_VAL_KEYS = ['texts', 'messages'];

// prefix copy of a per-bar buffer's storage (putBuf, detachBufs), keeping
// the 8 elements the typed buffers start with: their growth doubles
// a.length, so a copy of an empty one must not have length 0
function prefixCopy(a, n) {
  return a.slice(0, Math.max(n, 8));
}

// deep copy for var-local values: arrays, Maps and user objects (D2.6) are
// copied recursively (a Map instance would be mangled by copyState's
// prototype clone; a UDT instance keeps its __t tag and field values)
function deepCopyVal(v) {
  if (v === null || typeof v !== 'object' || v instanceof Buf) return v;
  if (v.__kind !== undefined) return v;
  if (Array.isArray(v)) return copyTags(v, v.map(deepCopyVal));
  if (v instanceof Map) {
    const m = new Map();
    for (const [k, x] of v) m.set(k, deepCopyVal(x));
    return m;
  }
  if (v.__t !== undefined) {
    const c = { __t: v.__t };
    for (const k in v) c[k] = deepCopyVal(v[k]);
    return c;
  }
  return copyState(v);
}

// a value whose contents can change after it was stored: copied, with one
// copy per object per snapshot. Buf instances are shared (never copied, only
// truncated); {__kind, id} is a drawing handle — an immutable indirection
// into the drawing state, shared as is: it must keep its identity across a
// restore (a == b on two handles to one drawing stays true) while its data
// record is never reachable from here (round 7).
function isGraphObj(v) {
  return v !== null && typeof v === 'object' && !(v instanceof Buf) && v.__kind === undefined;
}

// memoised deep copy that preserves REFERENCE SHARING between the copied
// values (two globals pointing at one object stay one object after the
// copy) — used by checkpoint snapshot/restore of object-holding state.
// The memo belongs to the caller, so every part of one snapshot (globals,
// local vars, request.security values, the sub-runtime) is copied with it
// and an object reachable from several parts stays ONE object in the copy.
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
      const c = new Map();
      memo.set(v, c);
      for (const [k, x] of v) c.set(k, copy(x));
      return c;
    }
    if (v.__t !== undefined) {
      const c = { __t: v.__t };
      memo.set(v, c);
      for (const k in v) c[k] = copy(v[k]);
      return c;
    }
    return copyState(v);
  };
  return copy;
}

const nan = v => typeof v === 'number' && Number.isNaN(v);

// a drawing journal entry for a snapshot or a restore: the record of a
// deletion is the record itself (re-inserted by rollbackDrawings), so it
// gets its own copy like the listed records; the pre-bar field values of a
// mutation are scalars and handles — a shallow copy
function copyJournalEntry(e) {
  if (e.t === 'd') return { ...e, obj: { ...e.obj } };
  if (e.fields) return { ...e, fields: { ...e.fields } };
  return { ...e };
}

// Canonical parameter order for functions commonly called with named args.
export const PARAMS = Object.assign(Object.create(null), {
  'plot': ['series', 'title', 'color', 'linewidth', 'style', 'offset', 'join', 'editable', 'show_last', 'display', 'precision', 'format', 'histbase'],
  'plotshape': ['series', 'title', 'style', 'location', 'color', 'offset', 'text', 'textcolor', 'editable', 'size', 'show_last', 'display'],
  'plotchar': ['series', 'title', 'char', 'location', 'color', 'offset', 'text', 'textcolor', 'editable', 'size', 'show_last', 'display'],
  'plotcandle': ['open', 'high', 'low', 'close', 'title', 'color', 'wickcolor', 'editable', 'show_last', 'bordercolor', 'display', 'borderwidth'],
  'plotbar': ['open', 'high', 'low', 'close', 'title', 'color', 'editable', 'show_last', 'display'],
  'plotarrow': ['series', 'title', 'color', 'offset', 'editable', 'show_last', 'display'],
  'hline': ['price', 'title', 'color', 'linestyle', 'linewidth', 'editable', 'display'],
  'fill': ['plot1', 'plot2', 'color', 'title', 'editable', 'show_last', 'fillgaps', 'display', 'top_color', 'bottom_color', 'visible'],
  'bgcolor': ['color', 'offset', 'editable', 'show_last', 'title', 'display'],
  'barcolor': ['color', 'offset', 'editable', 'show_last', 'title', 'display'],
  'alertcondition': ['condition', 'title', 'message'],
  'alert': ['message', 'freq'],
  'indicator': ['title', 'shorttitle', 'overlay', 'format', 'precision', 'linewidth', 'max_bars_back', 'calc_bars_count'],
  'study': ['title', 'shorttitle', 'overlay', 'format', 'precision', 'linewidth', 'max_bars_back', 'calc_bars_count'],
  'strategy': ['title', 'shorttitle', 'overlay', 'format', 'precision', 'max_bars_back', 'initial_capital',
    'currency', 'default_qty_type', 'default_qty_value', 'commission_type', 'commission_value', 'slippage',
    'pyramiding', 'process_orders_on_close', 'calc_on_order_fills', 'calc_on_every_tick', 'close_entries_rule',
    'margin_long', 'margin_short', 'risk_free_rate', 'use_bar_magnifier', 'fill_orders_on_standard_ohlc'],
  'strategy.entry': ['id', 'direction', 'qty', 'limit', 'stop', 'oca_name', 'oca_type', 'comment', 'alert_message', 'disable_alert'],
  'strategy.order': ['id', 'direction', 'qty', 'limit', 'stop', 'oca_name', 'oca_type', 'comment', 'alert_message', 'disable_alert'],
  'strategy.exit': ['id', 'from_entry', 'qty', 'qty_percent', 'profit', 'limit', 'loss', 'stop', 'trail_price',
    'trail_points', 'trail_offset', 'oca_name', 'comment', 'alert_message', 'disable_alert'],
  'strategy.close': ['id', 'when', 'comment', 'alert_message', 'immediately', 'disable_alert'],
  'strategy.close_all': ['when', 'comment', 'alert_message', 'disable_alert'],
  'strategy.cancel': ['id', 'when', 'comment', 'disable_alert'],
  'strategy.cancel_all': ['when', 'comment', 'disable_alert'],
  'strategy.risk.allow_entry_in': ['direction'],
  'strategy.risk.max_intraday_loss': ['value', 'type', 'alert_message'],
  'strategy.risk.max_intraday_filled_orders': ['count', 'alert_message'],
  'strategy.risk.max_intraday_time_period': ['session'],
  'strategy.risk.max_position_size': ['contracts'],
  'input.int': ['defval', 'title', 'minval', 'maxval', 'step', 'options', 'inline', 'group', 'tooltip'],
  'input.float': ['defval', 'title', 'minval', 'maxval', 'step', 'options', 'inline', 'group', 'tooltip'],
  'input.bool': ['defval', 'title', 'tooltip', 'inline', 'group'],
  'input.string': ['defval', 'title', 'options', 'tooltip', 'inline', 'group'],
  'input.color': ['defval', 'title', 'tooltip', 'inline', 'group'],
  'input.source': ['defval', 'title', 'tooltip', 'inline', 'group'],
  'input.timeframe': ['defval', 'title', 'options', 'tooltip', 'inline', 'group'],
  'input.symbol': ['defval', 'title', 'tooltip', 'inline', 'group', 'confirm', 'display'],
  'input.session': ['defval', 'title', 'tooltip', 'inline', 'group'],
  'input.text_area': ['defval', 'title', 'tooltip', 'inline', 'group'],
  'input.enum': ['defval', 'title', 'tooltip', 'inline', 'group'],
  'request.security': ['symbol', 'timeframe', 'expression', 'gaps', 'lookahead', 'ignore_invalid_symbol', 'currency'],
  // round 9 (R2): the intrabar request — one array of values per chart bar
  'request.security_lower_tf': ['symbol', 'timeframe', 'expression'],
  // round 9 (R4/R5): the fundamentals / economics call forms. gaps and
  // lookahead are accepted and ignored (the values are what the host fed);
  // ignore_invalid_symbol keeps the corpus call sites compiling.
  'request.earnings': ['tickerid', 'field', 'gaps', 'lookahead', 'ignore_invalid_symbol'],
  'request.dividends': ['tickerid', 'field', 'gaps', 'lookahead', 'ignore_invalid_symbol'],
  'request.splits': ['tickerid', 'field', 'gaps', 'lookahead', 'ignore_invalid_symbol'],
  'request.financial': ['symbol', 'financial_id', 'period', 'gaps', 'lookahead', 'ignore_invalid_symbol'],
  'request.economic': ['country_code', 'field', 'gaps', 'lookahead', 'ignore_invalid_symbol'],
  'ticker.new': ['prefix', 'ticker', 'session', 'adjustment'],
  'ticker.modify': ['tickerid', 'session', 'adjustment', 'settlement_as_close'],
  'ticker.renko': ['tickerid', 'style', 'size'],
  // D3.1 drawing signatures (positional + named)
  'label.new': ['x', 'y', 'text', 'xloc', 'yloc', 'color', 'style', 'textcolor', 'size', 'tooltip', 'textalign', 'text_font_family'],
  'label.set_xy': ['id', 'x', 'y'],
  'label.set_x': ['id', 'x'],
  'label.set_y': ['id', 'y'],
  'label.set_text': ['id', 'text'],
  'label.set_color': ['id', 'color'],
  'label.set_textcolor': ['id', 'color'],
  'label.set_style': ['id', 'style'],
  'label.set_size': ['id', 'size'],
  'label.set_tooltip': ['id', 'tooltip'],
  'label.set_xloc': ['id', 'xloc'],
  'label.set_yloc': ['id', 'yloc'],
  'line.new': ['x1', 'y1', 'x2', 'y2', 'xloc', 'extend', 'color', 'style', 'width'],
  'line.set_xy': ['id', 'x1', 'y1', 'x2', 'y2'],
  'line.set_first_point': ['id', 'x', 'y'],
  'line.set_second_point': ['id', 'x', 'y'],
  'line.set_color': ['id', 'color'],
  'line.set_style': ['id', 'style'],
  'line.set_width': ['id', 'width'],
  'line.set_extend': ['id', 'extend'],
  'box.new': ['left', 'top', 'right', 'bottom', 'border_color', 'border_width', 'border_style', 'extend', 'xloc', 'bgcolor', 'text', 'text_color', 'text_size'],
  'box.set_lefttop': ['id', 'left', 'top'],
  'box.set_rightbottom': ['id', 'right', 'bottom'],
  'box.set_left': ['id', 'left'],
  'box.set_top': ['id', 'top'],
  'box.set_right': ['id', 'right'],
  'box.set_bottom': ['id', 'bottom'],
  'box.set_border_color': ['id', 'color'],
  'box.set_bgcolor': ['id', 'bgcolor'],
  'linefill.new': ['line1', 'line2', 'color'],
  'polyline.new': ['points', 'curved', 'closed', 'xloc', 'color', 'style', 'linewidth'],
  'chart.point.new': ['time', 'price', 'index'],
  'chart.point.from_index': ['index', 'price'],
  'chart.point.from_time': ['time', 'price'],
  'chart.point.copy': ['from', 'x', 'y'],
  'matrix.new': ['rows', 'columns', 'init'],
  'matrix.get': ['id', 'row', 'column'],
  'matrix.set': ['id', 'row', 'column', 'value'],
  'matrix.row': ['id', 'row'],
  'matrix.col': ['id', 'column'],
  'matrix.add_row': ['id', 'index', 'array_id'],
  'matrix.add_col': ['id', 'index', 'array_id'],
  'matrix.remove_row': ['id', 'index'],
  'matrix.remove_col': ['id', 'index'],
  // round 6: the complete matrix.* set (canonical names per the reference)
  'matrix.fill': ['id', 'value', 'from_row', 'to_row', 'from_column', 'to_column'],
  'matrix.reshape': ['id', 'rows', 'columns'],
  'matrix.sort': ['id', 'column', 'order'],
  'matrix.submatrix': ['id', 'from_row', 'to_row', 'from_column', 'to_column'],
  'matrix.mult': ['id1', 'id2', 'elementwise'],
  'matrix.pow': ['id', 'exponent'],
  'matrix.kron': ['id1', 'id2'],
  'matrix.concat': ['id1', 'id2'],
  'matrix.diff': ['id1', 'id2'],
  'matrix.diag': ['id', 'index'],
  'matrix.stdev': ['id', 'biased'],
  'matrix.is_symmetric': ['id'],
  'matrix.transpose': ['id'],
  'matrix.reverse': ['id'],
  'ta.pivot_point_levels': ['type', 'anchor', 'developing'],
  'request.currency_rate': ['from', 'to'],
  'table.merge_cells': ['table_id', 'start_column', 'start_row', 'end_column', 'end_row'],
  'time': ['timeframe', 'session', 'bars_back', 'timeframe_bars_back'],
  'time_close': ['timeframe', 'session', 'bars_back', 'timeframe_bars_back'],
  'linefill.set_color': ['id', 'color'],
  'table.new': ['position', 'columns', 'rows', 'bgcolor', 'frame_color', 'frame_width', 'border_color', 'border_width'],
  'table.cell': ['table_id', 'column', 'row', 'text', 'width', 'height', 'text_color', 'text_halign', 'text_valign', 'text_size', 'bgcolor', 'tooltip'],
  // round 8 (R2): the runtime.* channels take exactly one argument
  'runtime.log': ['message'],
  'runtime.warning': ['message'],
});

// Known-but-ignored named arguments (D1.2/D1.6): accepted so real-world
// declarations compile, but NOT passed through — a genuinely misspelled
// argument still errors, so typos stay visible.
export const IGNORED_PARAMS = Object.assign(Object.create(null), {
  'indicator': ['timeframe', 'timeframe_gaps', 'max_labels_count', 'max_lines_count', 'max_boxes_count',
    'max_polylines_count', 'max_tables_count', 'explicit_plot_zorder', 'dynamic_requests', 'behind_chart',
    'fitmethods', 'scale', 'hide_overlay', 'linked_to'],
  'study': ['timeframe', 'timeframe_gaps', 'max_labels_count', 'max_lines_count', 'max_boxes_count',
    'max_polylines_count', 'max_tables_count', 'explicit_plot_zorder', 'dynamic_requests', 'behind_chart',
    'fitmethods', 'scale', 'hide_overlay', 'linked_to'],
  'strategy': ['timeframe', 'timeframe_gaps', 'max_labels_count', 'max_lines_count', 'max_boxes_count',
    'max_polylines_count', 'max_tables_count', 'explicit_plot_zorder', 'dynamic_requests', 'behind_chart',
    'scale', 'default_qty_value_limit', 'max_charts_count'],
  'plot': ['explicit_plot_zorder', 'force_overlay', 'trackprice'],
  'plotshape': ['explicit_plot_zorder', 'force_overlay', 'trackprice'],
  'plotchar': ['explicit_plot_zorder', 'force_overlay', 'trackprice'],
  'plotcandle': ['force_overlay', 'trackprice'],
  'plotbar': ['force_overlay', 'trackprice'],
  'plotarrow': ['force_overlay', 'trackprice'],
  'hline': ['force_overlay'],
  'fill': ['force_overlay'],
  'bgcolor': ['force_overlay'],
  'barcolor': ['force_overlay'],
  'alertcondition': ['force_overlay'],
  'request.security': ['currency_adjust', 'calc_bars_count'],
});
for (const k of ['label.new', 'line.new', 'box.new', 'table.new', 'polyline.new', 'linefill.new']) {
  // force_overlay is a chart-placement hint: accepted, not passed through
  IGNORED_PARAMS[k] = ['force_overlay'];
}
for (const k of ['input.int', 'input.float', 'input.bool', 'input.string', 'input.color',
  'input.source', 'input.timeframe', 'input.symbol', 'input.session', 'input.text_area', 'input.enum']) {
  IGNORED_PARAMS[k] = ['display', 'active', 'confirm', 'multiline', 'extended_tooltip'];
}

// ---------------------------------------------------------------------------
// Plot-family site impls (need the runtime's output-slot machinery).
//
function registerSlot(rt, s, make) {
  // Slot identity lives on the RUNTIME (keyed by site id), not in the site
  // state: one-time registration must survive per-tick rollbacks.
  const key = 's' + s.id;
  let slot = rt.outputSlots[key];
  if (slot === undefined) {
    slot = make();
    slotKey(slot, key);
    rt.outputSlots[key] = slot;
    rt.outputs.push(slot);
  } else if (slot.__hidden) {
    // registered after the bar the state was last restored to: a from-scratch
    // run over the current history creates it here, at the end of the list
    rt.listSlot(slot);
  }
  return slot;
}

// Every output slot carries a non-enumerable key (site id, drawing kind or
// 'strategy'): checkpoints save and restore slots by key, so the list can be
// re-ordered to the order a from-scratch run would have produced.
function slotKey(slot, key) {
  Object.defineProperty(slot, '__key', { value: key, enumerable: false, writable: false, configurable: true });
  Object.defineProperty(slot, '__hidden', { value: false, enumerable: false, writable: true, configurable: true });
  return slot;
}

// round 9 (R4.2): a fundamentals field token is its number wherever a number
// is expected (Symbol.toPrimitive; na when the field is unset). pnum is the
// plot family's coercion: token -> the fed number, everything else unchanged
// (NaN for non-numbers, exactly as before round 9).
const pnum = (v) => { const x = tokNum(v); return typeof x === 'number' ? x : NaN; };

IMPLS['plot'] = {
  site: true, argc: 1,
  step(rt, s, a) {
    const slot = registerSlot(rt, s, () => ({
      kind: 'plot', id: s.id, title: a[1] !== undefined ? String(a[1]) : '',
      style: a[4] !== undefined ? a[4] : 0, linewidth: a[3] !== undefined ? a[3] : 1,
      offset: a[5] !== undefined ? Math.trunc(a[5]) : 0, join: a[6] !== undefined ? a[6] : false,
      editable: a[7] !== undefined ? a[7] : true, show_last: a[8] !== undefined ? Math.trunc(a[8]) : 0,
      display: a[9] !== undefined ? a[9] : 5, precision: a[10], format: a[11], histbase: a[12],
      values: new NumBuf(), colors: new NumBuf(),
      truncate(i) { this.values.truncate(i); this.colors.truncate(i); },
    }));
    const i = rt.i;
    // pnum: a fundamentals field token is its number where a number is
    // expected (round 9, R4.2) — plot(request.earnings.morning) plots the
    // fed value, na without a feed, exactly as before round 9
    slot.values.setPad(i, pnum(a[0]));
    slot.colors.setPad(i, typeof a[1] === 'object' ? NaN : (a[2] !== undefined && typeof a[2] === 'number' ? a[2] : NaN));
    return slot;
  },
};
IMPLS['plotshape'] = {
  site: true, argc: 1,
  step(rt, s, a) {
    const slot = registerSlot(rt, s, () => ({
      kind: 'shape', id: s.id, title: a[1] !== undefined ? String(a[1]) : '',
      style: a[2] !== undefined ? a[2] : 6 /* arrowup? default shape */, location: a[3] !== undefined ? a[3] : 0,
      color: a[4], offset: a[5] !== undefined ? Math.trunc(a[5]) : 0, text: a[6],
      textcolor: a[7], editable: a[8] !== undefined ? a[8] : true, size: a[9] !== undefined ? a[9] : 0,
      show_last: a[10] !== undefined ? Math.trunc(a[10]) : 0, display: a[11] !== undefined ? a[11] : 5,
      values: new NumBuf(), colors: new NumBuf(), texts: new ValBuf(),
      truncate(i) { this.values.truncate(i); this.colors.truncate(i); this.texts.truncate(i); },
    }));
    const i = rt.i;
    const cond = rt.truthy(a[0]);
    const v0 = pnum(a[0]);
    slot.values.setPad(i, cond && !Number.isNaN(v0) ? v0 : (cond ? 1 : NaN));
    slot.colors.setPad(i, a[4] !== undefined && typeof a[4] === 'number' ? a[4] : NaN);
    slot.texts.set(i, a[6] !== undefined && typeof a[6] === 'string' ? a[6] : NA);
    return slot;
  },
};
IMPLS['plotchar'] = {
  site: true, argc: 1,
  step(rt, s, a) {
    const slot = registerSlot(rt, s, () => ({
      kind: 'char', id: s.id, title: a[1] !== undefined ? String(a[1]) : '',
      char: a[2] !== undefined ? String(a[2]).slice(0, 1) : '', location: a[3] !== undefined ? a[3] : 0,
      color: a[4], offset: a[5] !== undefined ? Math.trunc(a[5]) : 0, text: a[6],
      textcolor: a[7], editable: a[8] !== undefined ? a[8] : true, size: a[9] !== undefined ? a[9] : 0,
      show_last: a[10] !== undefined ? Math.trunc(a[10]) : 0, display: a[11] !== undefined ? a[11] : 5,
      values: new NumBuf(), colors: new NumBuf(), texts: new ValBuf(),
      truncate(i) { this.values.truncate(i); this.colors.truncate(i); this.texts.truncate(i); },
    }));
    const i = rt.i;
    const cond = rt.truthy(a[0]);
    const v0 = pnum(a[0]);
    slot.values.setPad(i, cond && !Number.isNaN(v0) ? v0 : (cond ? 1 : NaN));
    slot.colors.setPad(i, a[4] !== undefined && typeof a[4] === 'number' ? a[4] : NaN);
    slot.texts.set(i, a[6] !== undefined && typeof a[6] === 'string' ? a[6] : NA);
    return slot;
  },
};
IMPLS['hline'] = {
  site: true, argc: 1,
  step(rt, s, a) {
    const slot = registerSlot(rt, s, () => ({
      kind: 'hline', id: s.id, title: a[1] !== undefined ? String(a[1]) : '',
      value: a[0], color: a[2] !== undefined ? a[2] : 0xFF363A45, linestyle: a[3] !== undefined ? a[3] : 2,
      linewidth: a[4] !== undefined ? a[4] : 1, editable: a[5] !== undefined ? a[5] : true,
      display: a[6] !== undefined ? a[6] : 5,
      truncate() { },
    }));
    return slot;
  },
};
// S3: plotcandle / plotbar — OHLC bars as per-bar series (kind 'candle').
// na in any of O/H/L/C suppresses the whole bar. Colors are per-bar
// (0xAARRGGBB ints, NaN = unset — the host falls back); plotbar omits the
// wick/border colour arrays (host draws OHLC bars, form: 'bar').
IMPLS['plotcandle'] = {
  site: true, argc: 4,
  step(rt, s, a) {
    const slot = registerSlot(rt, s, () => ({
      kind: 'candle', form: 'candle', id: s.id, title: a[4] !== undefined ? String(a[4]) : '',
      editable: a[7] !== undefined ? a[7] : true, show_last: a[8] !== undefined ? Math.trunc(a[8]) : 0,
      display: a[10] !== undefined ? a[10] : 5, borderWidth: a[11] !== undefined ? a[11] : NaN,
      open: new NumBuf(), high: new NumBuf(), low: new NumBuf(), close: new NumBuf(),
      colors: new NumBuf(), wickcolors: new NumBuf(), bordercolors: new NumBuf(),
      truncate(i) {
        this.open.truncate(i); this.high.truncate(i); this.low.truncate(i); this.close.truncate(i);
        this.colors.truncate(i); this.wickcolors.truncate(i); this.bordercolors.truncate(i);
      },
    }));
    const i = rt.i;
    const vals = [pnum(a[0]), pnum(a[1]), pnum(a[2]), pnum(a[3])];
    const bad = vals.some(v => Number.isNaN(v));
    const bufs = [slot.open, slot.high, slot.low, slot.close];
    for (let k = 0; k < 4; k++) bufs[k].setPad(i, bad ? NaN : vals[k]);
    slot.colors.setPad(i, typeof a[5] === 'number' ? a[5] : NaN);
    slot.wickcolors.setPad(i, typeof a[6] === 'number' ? a[6] : NaN);
    slot.bordercolors.setPad(i, typeof a[9] === 'number' ? a[9] : NaN);
    return slot;
  },
};
IMPLS['plotbar'] = {
  site: true, argc: 4,
  step(rt, s, a) {
    const slot = registerSlot(rt, s, () => ({
      kind: 'candle', form: 'bar', id: s.id, title: a[4] !== undefined ? String(a[4]) : '',
      editable: a[6] !== undefined ? a[6] : true, show_last: a[7] !== undefined ? Math.trunc(a[7]) : 0,
      display: a[8] !== undefined ? a[8] : 5,
      open: new NumBuf(), high: new NumBuf(), low: new NumBuf(), close: new NumBuf(),
      colors: new NumBuf(),
      truncate(i) {
        this.open.truncate(i); this.high.truncate(i); this.low.truncate(i); this.close.truncate(i);
        this.colors.truncate(i);
      },
    }));
    const i = rt.i;
    const vals = [pnum(a[0]), pnum(a[1]), pnum(a[2]), pnum(a[3])];
    const bad = vals.some(v => Number.isNaN(v));
    const bufs = [slot.open, slot.high, slot.low, slot.close];
    for (let k = 0; k < 4; k++) bufs[k].setPad(i, bad ? NaN : vals[k]);
    slot.colors.setPad(i, typeof a[4] === 'number' ? a[4] : NaN);
    return slot;
  },
};
// S3: plotarrow — a signed height series (positive = up, negative = down,
// na = no arrow) with per-bar colors; kind 'arrow'.
IMPLS['plotarrow'] = {
  site: true, argc: 1,
  step(rt, s, a) {
    const slot = registerSlot(rt, s, () => ({
      kind: 'arrow', id: s.id, title: a[1] !== undefined ? String(a[1]) : '',
      offset: a[3] !== undefined ? Math.trunc(a[3]) : 0,
      editable: a[4] !== undefined ? a[4] : true, show_last: a[5] !== undefined ? Math.trunc(a[5]) : 0,
      display: a[6] !== undefined ? a[6] : 5,
      values: new NumBuf(), colors: new NumBuf(),
      truncate(i) { this.values.truncate(i); this.colors.truncate(i); },
    }));
    const i = rt.i;
    slot.values.setPad(i, pnum(a[0]));
    slot.colors.setPad(i, typeof a[2] === 'number' ? a[2] : NaN);
    return slot;
  },
};
IMPLS['fill'] = {
  site: true, argc: 2,
  step(rt, s, a) {
    const pa = a[0], pb = a[1];
    if (!pa || !pb || (pa.kind !== 'plot' && pa.kind !== 'hline') || (pb.kind !== 'plot' && pb.kind !== 'hline')) {
      throw new Error('fill() expects two plot/hline handles');
    }
    const slot = registerSlot(rt, s, () => ({
      kind: 'fill', id: s.id, a: pa.id, b: pb.id,
      title: a[3] !== undefined ? String(a[3]) : '',
      editable: a[4] !== undefined ? a[4] : true, show_last: a[5] !== undefined ? Math.trunc(a[5]) : 0,
      fillgaps: a[6] !== undefined ? a[6] : false, display: a[7] !== undefined ? a[7] : 5,
      visible: a[10] !== undefined ? a[10] : true,
      colors: new NumBuf(),       // single band: `color`, or top_color as its alias
      topColors: new NumBuf(),    // gradient form (R4)
      bottomColors: new NumBuf(),
      truncate(i) { this.colors.truncate(i); this.topColors.truncate(i); this.bottomColors.truncate(i); },
    }));
    const i = rt.i;
    const band = a[2] !== undefined && typeof a[2] === 'number'
      ? a[2]
      : (a[8] !== undefined && typeof a[8] === 'number' ? a[8] : NaN); // top_color alias of color
    slot.colors.setPad(i, band);
    slot.topColors.setPad(i, a[8] !== undefined && typeof a[8] === 'number' ? a[8] : NaN);
    slot.bottomColors.setPad(i, a[9] !== undefined && typeof a[9] === 'number' ? a[9] : NaN);
    return slot;
  },
};
IMPLS['bgcolor'] = {
  site: true, argc: 1,
  step(rt, s, a) {
    const slot = registerSlot(rt, s, () => ({
      kind: 'bgcolor', id: s.id, offset: a[1] !== undefined ? Math.trunc(a[1]) : 0,
      title: a[5] !== undefined ? String(a[5]) : '', colors: new NumBuf(),
      truncate(i) { this.colors.truncate(i); },
    }));
    slot.colors.setPad(rt.i, typeof a[0] === 'number' ? a[0] : NaN);
    return slot;
  },
};
IMPLS['barcolor'] = {
  site: true, argc: 1,
  step(rt, s, a) {
    const slot = registerSlot(rt, s, () => ({
      kind: 'barcolor', id: s.id, offset: a[1] !== undefined ? Math.trunc(a[1]) : 0,
      title: a[5] !== undefined ? String(a[5]) : '', colors: new NumBuf(),
      truncate(i) { this.colors.truncate(i); },
    }));
    slot.colors.setPad(rt.i, typeof a[0] === 'number' ? a[0] : NaN);
    return slot;
  },
};
IMPLS['alertcondition'] = {
  site: true, argc: 1,
  step(rt, s, a) {
    const slot = registerSlot(rt, s, () => ({
      kind: 'alert', id: s.id, title: a[1] !== undefined ? String(a[1]) : '',
      message: a[2] !== undefined ? String(a[2]) : '', values: new NumBuf(),
      truncate(i) { this.values.truncate(i); },
    }));
    slot.values.setPad(rt.i, rt.truthy(a[0]) ? 1 : NaN);
    return slot;
  },
};

// ---------------------------------------------------------------------------
// request.security — same-symbol higher-timeframe evaluation (round 3) and
// cross-symbol evaluation over an injectable feed (D3.2, round 4).
// The expression runs in a sub-runtime over an aggregated HTF series with
// the same per-bar rollback model: a tick on a forming main bar rolls the
// forming HTF bar back too. State is kept in rt.securitySites (siteId-keyed,
// like output slots) so it survives the site st-copy machinery.
//
// Cross-symbol: the host injects config.symbolBars(symbol, timeframe) — a
// function returning the symbol's bars at that timeframe as an array of
// {time, open, high, low, close, volume}. Bars become visible on the main
// timeline only once they close at/before the main bar's close (no lookahead
// by default). Without a feed the request degrades to na — the honest
// missing-data answer, like the fundamentals feed (R11) — never a guess.
//
// values/returns are ValBufs (D3.2 tuples): a security expression may
// evaluate to a tuple ([a, b, c] = request.security(...)) or to arrays and
// matrices, which NumBufs cannot hold.
const EMPTY_L = Object.create(null);

// read a security buffer slot: the NA sentinel (unset slot) reads as NaN,
// real values (numbers, tuples, objects) pass through
function secVal(buf, i) {
  if (i < 0 || i >= buf.n) return NaN;
  const v = buf.a[i];
  return v === NA || v === undefined ? NaN : v;
}

function parseResSec(r) {
  const s = String(r == null ? '' : r).trim();
  let m = /^(\d+)S$/i.exec(s);
  if (m) return { kind: 'second', period: +m[1], periodSec: +m[1] };
  m = /^(\d+)m$/.exec(s);
  if (m) return { kind: 'minute', period: +m[1], periodSec: +m[1] * 60 };
  m = /^(\d+)$/.exec(s);
  if (m) return { kind: 'minute', period: +m[1], periodSec: +m[1] * 60 };
  m = /^(\d+)[Hh]$/.exec(s);
  if (m) return { kind: 'minute', period: +m[1] * 60, periodSec: +m[1] * 3600 };
  m = /^(\d*)[Dd]$/.exec(s);
  if (m) return { kind: 'day', period: m[1] ? +m[1] : 1, periodSec: (m[1] ? +m[1] : 1) * 86400 };
  m = /^(\d*)[Ww]$/.exec(s);
  if (m) return { kind: 'week', period: m[1] ? +m[1] : 1, periodSec: (m[1] ? +m[1] : 1) * 604800 };
  m = /^(\d*)M$/.exec(s);
  if (m) return { kind: 'month', period: m[1] ? +m[1] : 1, periodSec: (m[1] ? +m[1] : 1) * 2592000 };
  return null;
}

function bucketOf(res, t) {
  if (res.kind === 'minute' || res.kind === 'second') return Math.floor(t / res.periodSec);
  if (res.kind === 'day') return Math.floor(t / 86400);
  if (res.kind === 'week') return Math.floor((t + 345600) / 604800); // Monday-aligned
  const d = new Date(t * 1000);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
}

// round 9 (R1.2): the one feed for another symbol or another timeframe —
// config.symbolBars(symbol, timeframe) returning the bars at that timeframe
// as {time, open, high, low, close, volume} with time in seconds. Absent, or
// a null/undefined result, is missing data (na / an empty array, per caller);
// a malformed result throws with the exact wording the cross-symbol path has
// always used, prefixed by the requesting call's name.
function resolveSymbolFeed(rt, symStr, tf, prefix) {
  const provider = rt.config && typeof rt.config.symbolBars === 'function' ? rt.config.symbolBars : null;
  if (!provider) return null;
  const feed = provider(symStr, tf);
  if (feed === null || feed === undefined) return null;
  if (!Array.isArray(feed)) {
    throw new Error(`${prefix}: config.symbolBars('${symStr}', '${tf}') must return an array of {time, open, high, low, close, volume} bars`);
  }
  let lastT = -Infinity;
  for (const b of feed) {
    if (!b || typeof b.time !== 'number') {
      throw new Error(`${prefix}: config.symbolBars('${symStr}', '${tf}') returned a bar without a numeric time`);
    }
    if (b.time < lastT) {
      throw new Error(`${prefix}: config.symbolBars('${symStr}', '${tf}') returned unsorted bars`);
    }
    lastT = b.time;
  }
  return feed;
}

// the stub program a security sub-runtime runs: the bars drive the sites of
// the expression, whose closures are evaluated on the sub-runtime directly
function newSecurityStubRt(rt, sec) {
  const sub = new ScriptRuntime({
    decl: { title: 'security' }, body: [], globals: [], nGlobals: 0, fns: [], nSites: 0, source: '',
  }, { bars: sec.series, inputs: rt.inputs, config: Object.assign({}, rt.config, { resolution: sec.tf }) });
  sub.parentRt = rt; // globals referenced in the expression read the main context
  return sub;
}

function newSecurityState(rt, s, a) {
  const tf = String(a[1] == null ? '' : a[1]).trim();
  const res = parseResSec(tf);
  if (!res) throw new Error(`request.security: invalid timeframe '${tf}'`);
  const chartRes = parseRes(rt.config.resolution);
  const same = res.kind === chartRes.kind && res.period === chartRes.period;
  // round 9 (R1.1): a request at a timeframe LOWER than the chart's is legal
  // — it resolves through the intrabar feed (R1.2), na without one
  const lower = !same && res.periodSec < chartRes.periodSec;
  // symbol: "" / na means the chart symbol (Pine), anything else is a
  // cross-symbol request (D3.2)
  let symbol = a[0];
  if (symbol === undefined || symbol === null) symbol = rt.config.tickerid;
  const symStr = String(symbol);
  const isChart = symStr === '' || symStr === String(rt.config.tickerid);
  const sec = {
    res, tf, symbol: symStr, chart: isChart, cross: null, lower,
    series: new BarSeries(),
    lastBucket: null,
    subRt: null,
    exprC: a[2],
    values: new ValBuf(),   // expression value per revealed bar index (tuples allowed)
    returns: new ValBuf(),  // result per main bar index (tuples allowed)
    pending: [],            // main-bar indices in the forming bucket (lookahead_on)
    lastMain: -1,
    savedLen: -1, savedLast: null, savedBucket: null, savedAppend: false,
  };
  // R1.2: the feed is consulted for a cross symbol, and now for a lower
  // timeframe too (chart symbol or not)
  if (lower || !isChart) {
    const feed = resolveSymbolFeed(rt, symStr, tf, 'request.security');
    if (feed) sec.cross = { feed, applied: 0, savedApplied: 0 };
    // no provider: values stay na (missing data is na, never invented)
  }
  sec.subRt = newSecurityStubRt(rt, sec);
  return sec;
}

// round 9 (R2): request.security_lower_tf state — the same intrabar
// machinery, an array of the expression's values as the result
function newLowerTfState(rt, s, a) {
  const tf = String(a[1] == null ? '' : a[1]).trim();
  const res = parseResSec(tf);
  if (!res) throw new Error(`request.security_lower_tf: invalid timeframe '${tf}'`);
  const chartRes = parseRes(rt.config.resolution);
  const same = res.kind === chartRes.kind && res.period === chartRes.period;
  if (same || res.periodSec >= chartRes.periodSec) {
    throw new Error(`request.security_lower_tf: timeframe '${tf}' must be lower than the chart timeframe '${rt.config.resolution}'`);
  }
  let symbol = a[0];
  if (symbol === undefined || symbol === null) symbol = rt.config.tickerid;
  const symStr = String(symbol);
  const sec = {
    res, tf, symbol: symStr, chart: false, cross: null, lower: true,
    series: new BarSeries(),
    lastBucket: null,
    subRt: null,
    exprC: a[2],
    values: new ValBuf(),   // the expression's value per intrabar
    returns: new ValBuf(),  // the last array returned per main bar (rollback)
    pending: [],
    lastMain: -1,
    savedLen: -1, savedLast: null, savedBucket: null, savedAppend: false,
  };
  const feed = resolveSymbolFeed(rt, symStr, tf, 'request.security_lower_tf');
  if (feed) sec.cross = { feed, applied: 0, savedApplied: 0 };
  // no provider, or nothing visible: an empty array, never na, never a throw
  sec.subRt = newSecurityStubRt(rt, sec);
  return sec;
}

function securityApply(rt, sec, bar) {
  // snapshot for rollback
  sec.savedLen = sec.series.length;
  sec.savedLast = sec.savedLen > 0 ? sec.series.barAt(sec.savedLen - 1) : null;
  sec.savedBucket = sec.lastBucket;
  const b = bucketOf(sec.res, bar.time);
  let applied;
  if (sec.lastBucket === null || b > sec.lastBucket) {
    sec.lastBucket = b;
    sec.savedAppend = true;
    sec.series.appendBar({ time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume });
    applied = 'append';
  } else {
    sec.savedAppend = false;
    const i = sec.series.length - 1;
    const cur = sec.series.barAt(i);
    const vol = (Number.isNaN(cur.volume) ? 0 : cur.volume) + (Number.isNaN(bar.volume) ? 0 : bar.volume);
    sec.series.updateBar({
      time: cur.time, open: cur.open,
      high: Math.max(cur.high, bar.high), low: Math.min(cur.low, bar.low),
      close: bar.close, volume: vol,
    });
    applied = 'update';
  }
  return applied;
}

// cross-symbol apply: reveal feed bars once they are closed at or before
// the current main bar's close time (D3.2)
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
  return j > cross.savedApplied ? 'append' : 'update';
}

// round 9 (R1.3, R2.2): the intrabar reveal — an intrabar is visible on chart
// bar i iff intrabar.time + requestedPeriodSec <= mainClose (the chart bar's
// close), in feed order, once. The expression is evaluated on each newly
// revealed intrabar: the sub-runtime advances one intrabar per call, so
// close[1] inside the expression is the previous intrabar's close and every
// stateful call (ta.*, var, arrays) advances once per intrabar, not once per
// chart bar.
//
// reentry (a tick on the forming chart bar, or the calc_on_order_fills
// recalculation): the reveal cannot change — the feed is fixed at state
// creation and the forming chart bar's close time does not move — so nothing
// is re-revealed and only the live intrabar, the one the sub-runtime still
// holds uncommitted, is re-evaluated. Its rollback restores the pre-bar
// baselines, so K re-entries equal one execution bit-for-bit (a re-run of the
// whole range from a checkpoint would reorder the rolling sums' operations
// and drift by an ulp).
function securityApplyIntrabar(rt, sec, i, reentry) {
  const cross = sec.cross;
  if (!cross) return 'update'; // no feed: nothing is revealed, nothing runs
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
      sec.values.set(k, typeof sec.exprC === 'function' ? sec.exprC(sec.subRt, EMPTY_L) : NaN);
    }
  } else if (j > cross.savedApplied) {
    const h = j - 1;
    sec.subRt.bars = sec.series;
    sec.subRt.execBar(h);
    sec.values.set(h, typeof sec.exprC === 'function' ? sec.exprC(sec.subRt, EMPTY_L) : NaN);
  }
  return j > cross.savedApplied ? 'append' : 'update';
}

function securityRollback(rt, sec) {
  const i = rt.lastBar;
  if (sec.lastMain !== i) return;
  if (sec.lower) {
    // round 9 (R1.6, R2.4): the intrabar series and the per-intrabar values
    // survive a re-entry untouched — the first execution left a committed
    // prefix plus one live intrabar, exactly the state a re-run needs (see
    // securityApplyIntrabar). Only the per-main-bar result is cut, like
    // every other output.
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

IMPLS['request.security'] = {
  site: true, argc: 3,
  step(rt, s, a) {
    let sec = rt.securitySites[s.id];
    if (sec === undefined) sec = rt.securitySites[s.id] = newSecurityState(rt, s, a);
    const i = rt.i;
    if (i === sec.lastMain) {
      securityRollback(rt, sec); // re-entry (tick): undo the aborted application
    } else if (sec.lastMain !== -1 && i !== sec.lastMain + 1) {
      // main-bar gap: rebuild from scratch (the driver normally prevents this)
      sec = rt.securitySites[s.id] = newSecurityState(rt, s, a);
    }
    // same-symbol at the chart timeframe or above: aggregate the chart bars;
    // with a feed (a cross symbol, or a lower timeframe since round 9): reveal
    // the feed's bars; otherwise no aggregation, no evaluation — the request
    // is na every bar (never invented)
    let applied = 'update';
    if (sec.chart && !sec.lower) {
      applied = securityApply(rt, sec, rt.bars.barAt(i));
    } else if (sec.cross) {
      applied = sec.lower ? securityApplyIntrabar(rt, sec, i, i === sec.lastMain) : securityApplyCross(rt, sec, i);
    }
    const h = sec.series.length - 1;
    let v = NaN;
    if (sec.lower) {
      // R1.4: the value of the last visible intrabar (na if none is yet)
      v = h >= 0 ? secVal(sec.values, h) : NaN;
    } else if (h >= 0) {
      sec.subRt.bars = sec.series;
      sec.subRt.execBar(h);
      v = typeof sec.exprC === 'function' ? sec.exprC(sec.subRt, EMPTY_L) : NaN;
      sec.values.set(h, v);
    }

    const lookaheadOn = a[4] === 2; // barmerge.lookahead_on
    const gapsOn = a[3] === 0;      // barmerge.gaps_on
    let result;
    if (sec.lower) {
      // R1.5: lookahead has no effect on a lower timeframe — the intrabars of
      // a historical chart bar are always known
      result = v;
    } else if (lookaheadOn) {
      result = v; // developing HTF value; patched to the final value on bucket close
      if (sec.pending[sec.pending.length - 1] !== i) sec.pending.push(i);
    } else {
      const j = h - 1; // last CLOSED HTF bar (non-repainting default)
      result = j >= 0 ? secVal(sec.values, j) : NaN;
    }
    if (gapsOn && applied !== 'append') result = NaN;
    sec.returns.set(i, result);
    sec.lastMain = i;

    // a new bucket starting means the previous bucket closed: patch pending
    // main bars with its final value (lookahead_on historical semantics)
    if (!sec.lower && applied === 'append' && h > 0 && sec.pending.length && sec.pending[sec.pending.length - 1] !== i) {
      const finalV = secVal(sec.values, h - 1);
      for (const idx of sec.pending) sec.returns.set(idx, finalV);
      sec.pending = [];
    }
    const out = secVal(sec.returns, i);
    return out === undefined ? NaN : out;
  },
};

// round 9 (R2): request.security_lower_tf(symbol, timeframe, expression) —
// an array of the expression's values on every intrabar that became visible
// on the current chart bar, oldest first. A fresh array per call (nothing the
// script stores can alias the engine's buffers, and nothing of a later bar
// can grow it); empty when there is no feed or no visible intrabar — never
// na, never a throw. The reveal rule, the per-intrabar evaluation and the
// rollback/truncate discipline are the intrabar path of request.security.
IMPLS['request.security_lower_tf'] = {
  site: true, argc: 3,
  step(rt, s, a) {
    let sec = rt.securitySites[s.id];
    if (sec === undefined) sec = rt.securitySites[s.id] = newLowerTfState(rt, s, a);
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
  },
};

// round 9 (R4/R5): the fundamentals and economics call forms. Every one of
// them reads a host-fed value — config.fundamentals for
// request.earnings/dividends/splits/financial, config.economics for
// request.economic — and missing data is na, never a throw and never an
// invented value. gaps/lookahead/ignore_invalid_symbol are accepted and
// ignored (the values are what the host fed). A field argument that is a
// field token names the field itself (R4.2); a string names it within the
// call's own group.
function fundFieldArg(a) {
  const f = a[1];
  return f !== null && typeof f === 'object' && typeof f.__fundField === 'string' ? f : null;
}
function fundGroupCall(group) {
  return {
    site: false, argc: 2,
    step: (rt, a) => {
      const tok = fundFieldArg(a);
      if (tok) return rt.fundValue(tok.__fundField, String(tok.key));
      return rt.fundValue(group, a[1] == null ? '' : String(a[1]));
    },
  };
}
IMPLS['request.earnings'] = fundGroupCall('earnings');
IMPLS['request.dividends'] = fundGroupCall('dividends');
IMPLS['request.splits'] = fundGroupCall('splits');
IMPLS['request.financial'] = {
  // financial_id is a string; period is "FQ" | "FY" | "TTM" — anything else
  // (an unrecognised period, a missing one) is na, not a throw
  site: false, argc: 2,
  step: (rt, a) => {
    const per = a[2] == null ? '' : String(a[2]);
    if (per !== 'FQ' && per !== 'FY' && per !== 'TTM') return NaN;
    return rt.fundValue('financial', a[1] == null ? '' : String(a[1]));
  },
};
IMPLS['request.economic'] = {
  site: false, argc: 2,
  step: (rt, a) => {
    const eco = rt.config && rt.config.economics;
    const c = eco ? eco[a[0] == null ? '' : String(a[0])] : undefined;
    const v = c ? c[a[1] == null ? '' : String(a[1])] : undefined;
    return typeof v === 'number' ? v : NaN;
  },
};

// ---------------------------------------------------------------------------
// alert(message, freq) — immediate alert events (D1.8). Recorded per bar in
// an output slot (values 1/NaN + message per bar, so rollback is the same
// truncate discipline as plots) plus an ordered event list for the host.
// freq 0 (once_per_bar): fires on the first call per bar execution only —
// the site state is rolled back with the bar, so a tick re-run re-fires and
// the net event count stays one. freq 1/2: every execution records (last
// call wins in the buffer); hosts treat freq-1 events as pending until the
// bar is confirmed.
IMPLS['alert'] = {
  site: true, argc: 1,
  init: () => ({ firedBar: -1 }),
  step(rt, s, a) {
    const freq = a.length > 1 && a[1] !== undefined ? a[1] : 0;
    const msg = a[0] === undefined || a[0] === null ? '' : (typeof a[0] === 'number' && Number.isNaN(a[0]) ? 'NaN' : String(a[0]));
    if (freq === 0 && s.st.firedBar === rt.i) return NaN;
    s.st.firedBar = rt.i;
    const slot = registerSlot(rt, s, () => ({
      kind: 'alertcall', id: s.id, title: '', freq,
      values: new NumBuf(), messages: new ValBuf(),
      truncate(i) { this.values.truncate(i); this.messages.truncate(i); },
    }));
    const i = rt.i;
    slot.values.setPad(i, 1);
    slot.messages.set(i, msg);
    rt.alertEvents.push({ id: s.id, message: msg, freq, barIndex: i });
    return NaN; // void builtin: na as NaN, never the sentinel (R1)
  },
};

// runtime.error(msg) — abort the study like TradingView does (D1.9)
IMPLS['runtime.error'] = {
  site: false,
  step(rt, a) { throw new Error(a[0] === undefined || a[0] === null ? 'runtime.error' : String(a[0])); },
};

// runtime.log(message) / runtime.warning(message) — round 8 (R2). Exactly one
// argument, coerced to a string exactly like str.tostring(value) does. Both are
// non-fatal: the study runs on and every output is the one it has without the
// call. The record goes to the main runtime's log (never to the outputs), in
// bar order, oldest first, at most LOG_LIMIT of them.
IMPLS['runtime.log'] = {
  site: false, argc: 1,
  step: (rt, a) => rt.addLog('log', IMPLS['str.tostring'].step(rt, [a[0]])),
};
IMPLS['runtime.warning'] = {
  site: false, argc: 1,
  step: (rt, a) => rt.addLog('warning', IMPLS['str.tostring'].step(rt, [a[0]])),
};

// at most this many runtime.log / runtime.warning records are kept per runner
// (the most recent ones; the oldest are dropped)
export const LOG_LIMIT = 1000;

// timeframe.in_seconds(timeframe?) — seconds per bar of a resolution string
IMPLS['timeframe.in_seconds'] = {
  site: false,
  step(rt, a) {
    const r = parseRes(a[0] !== undefined && a[0] !== null ? String(a[0]) : rt.config.resolution);
    return r.periodSec;
  },
};

// timeframe.change(resolution) — true on the first bar of a new period of
// `resolution` (R11). Pure time-bucket comparison: the state stores the
// previous bar's bucket, so ticks on the forming bar compare against the
// same committed boundary (rollback restores it). The very first bar counts
// as a period start (true) — scripts rely on that to initialize per-period
// state on bar 0.
IMPLS['timeframe.change'] = {
  site: true, argc: 1,
  init: () => ({ lastBucket: null }),
  step(rt, s, a) {
    const tf = String(a[0] == null ? '' : a[0]).trim();
    const res = parseResSec(tf);
    if (!res) throw new Error(`timeframe.change: invalid timeframe '${tf}'`);
    const bucket = bucketOf(res, rt.bars.time[rt.i]);
    const changed = s.st.lastBucket === null || bucket !== s.st.lastBucket;
    s.st.lastBucket = bucket;
    return changed;
  },
};

// ---------------------------------------------------------------------------
export class ScriptRuntime {
  constructor(prog, opts = {}) {
    this.prog = prog;
    this.bars = opts.bars;
    this.inputs = Object.assign(Object.create(null), opts.inputs || {});
    this.config = Object.assign({
      symbol: 'SYMBOL', tickerid: 'SYMBOL', description: '', type: '',
      currency: 'USD', mintick: 0.01, timezone: 'UTC', resolution: '60',
      session: '0000-0000', volumePrecision: 0,
    }, opts.config || {});
    this.realtime = !!opts.realtime;
    this.parentRt = null; // set on request.security sub-runtimes

    const n = prog.nGlobals;
    this.gvals = new Array(n).fill(undefined);
    this.ginit = new Array(n).fill(false);
    this.gCommInit = new Array(n).fill(false);
    // R15: a global only needs a ValBuf when something actually reads it
    // with [] (histNames), when it is a `var` (rollback restores the last
    // committed value), or when it is assigned inside a nested block (the
    // re-execution may not reassign it). Everything else re-initializes on
    // every execution, so commit() can skip the per-bar ValBuf write.
    this.ghist = new Array(n);
    for (let k = 0; k < n; k++) {
      const g = prog.globals[k];
      this.ghist[k] = g && g.hist ? new ValBuf() : null;
    }

    this.sites = [];
    this.siteIds = [];
    // Call path of the user functions currently executing, and the map that
    // hands each (path, site) pair its own slot in `sites`. Without this a
    // ta.* call inside a function body is shared by every call site of that
    // function, so f(x) and f(y) would return the same series.
    this.fnPath = '';
    this.siteKeys = new Map();
    // Extra state slots for ta.* calls made inside user functions start past
    // every compiled site id, so a lazily created slot can never collide with
    // a numeric site that is created later in the run.
    this.nextPseudoSite = (prog.nSites || 0) + 1;
    this.outputs = [];
    this.outputSlots = Object.create(null);
    this.securitySites = Object.create(null);
    this.histBufs = [];            // per-site series history (D1.10/D2.1)
    this.alertEvents = [];         // ordered alert() events (D1.8)
    this.logRecords = [];          // runtime.log / runtime.warning records, oldest first (R2)
    this.logStart = 0;             // first live record (the slots before it are dropped-oldest, see addLog)
    this.logMark = 0;              // records from this index on belong to the execution in progress
    this.logStartMark = 0;         // logStart when the execution in progress began (its drops roll back)
    this.inputSpecs = [];
    this.drawings = Object.create(null); // per-kind drawing state (D3.1)
    this.varStore = new Map();       // local `var` storage
    this.touchedArrays = new Map();  // array -> snapshot
    this.touchedMaps = new Map();    // map -> snapshot
    this.touchedVars = new Map();    // local var key -> saved value
    this.touchedObjs = new Map();    // UDT instance -> pre-mutation copy (D2.6)
    this.lastBar = -1;
    this.i = -1;
    this.barRuns = 0;
    this.isNewBar = false;
    this.confirmed = false;
    // last-bar dependence (round 7): set once the script has read
    // barstate.islast / isconfirmed / islastconfirmedhistory; ranAsLast says
    // whether the bar just executed ran as the last bar of the series
    this.usesLastBarstate = false;
    this.ranAsLast = false;
    this.copyBufs = false; // set per restore (putBuf)
    // highest bar a clean checkpoint was taken at, and the highest one whose
    // buffers are still the live arrays (-1 = none; see detachBufs)
    this.cleanTop = -1;
    this.aliasTop = -1;
    this.error = null;
    this.execCount = 0;
    this._tzCache = new Map();
    this._partsCache = new Map();
    // S8: periodic state checkpoints make truncate() O(K) instead of O(N).
    // K = config.checkpointEvery (default 32 — dense enough that a step
    // replays at most 31 bars, keeping every cut under the 2 ms goal). Up to
    // config.checkpointMax (default 2048) are retained on a ladder whose
    // coarse rungs every 8K bars cover the whole history, so a cut anywhere
    // stays O(K). config.checkpointKeep is accepted for older hosts and
    // has no effect (see maybeCkpt for the retention rules).
    this.ckptEvery = Number(this.config.checkpointEvery) > 0 ? Number(this.config.checkpointEvery) : 32;
    this.ckptKeep = Number(this.config.checkpointKeep) > 0 ? Number(this.config.checkpointKeep) : 8;
    this.ckptMax = Number(this.config.checkpointMax) > 0 ? Number(this.config.checkpointMax) : 2048;
    this.ckpts = [];
    this.strat = null;
    this.initStrategy();
    // the state before bar 0: rewind() restores it in place
    this.zeroSnap = this.snapRuntime();
  }

  // strategy() scripts carry one StrategyState (broker emulator + order
  // book); its output slot is the first slot of the script
  initStrategy() {
    this.strat = null;
    const d = this.prog.decl;
    if (d && d.strategy) {
      this.strat = new StrategyState(this, d.strategy);
      slotKey(this.strat.slot, 'strategy');
      this.outputSlots['strategy'] = this.strat.slot;
      this.outputs.push(this.strat.slot);
    }
  }

  // (re-)enter a slot at the end of the output list: the order a from-scratch
  // run over the current history produces
  listSlot(slot) {
    slot.__hidden = false;
    this.outputs.push(slot);
  }

  stratVar(name) { return this.strat ? this.strat.var(name) : NaN; }

  // ---------------- driver ----------------
  // exact: the call is a truncate(n) forward step, whose result must equal
  // a from-scratch run over bars 0..i (not the continuation of a live feed)
  execBar(i, exact = false) {
    if (this.error || i < 0) return;
    this.execCount++;
    try {
      this.applyBarRevisions();
      // truncate(n) one bar past the live bar is a forward step too (round
      // 7): for a script that reads the last-bar barstate flags the live
      // state comes from a bar that ran as the last bar and must not simply
      // continue — it takes the forward-step path below
      const stepOn = exact && this.usesLastBarstate && i === this.lastBar + 1;
      if (i === this.lastBar) {
        this.rollback();
      } else if (i === this.lastBar + 1 && !stepOn) {
        if (this.lastBar >= 0) {
          this.commit(this.lastBar);
          this.maybeCkpt(this.lastBar); // S8
        }
        this.barRuns = 0;
      } else if (i > this.lastBar || stepOn) {
        // forward jump (truncate(n) past the live bar, round 7). The bars
        // are already in the series (BarSeries.reveal). From the nearest
        // clean checkpoint at or before bar i-1 — O(K) whatever the
        // distance when the ladder holds one at or after the live bar. A
        // checkpoint below the live bar serves a script that reads the
        // last-bar barstate flags: its live state comes from a bar that ran
        // as the last bar. Otherwise straight on from the live bar,
        // committing it exactly as the next onBar() would; with last-bar
        // dependence and no clean checkpoint at all, the replay starts from
        // bar 0, where every bar but the last runs as a historical one.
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
          if (this.ckpts.length) this.rewind(); else this.reset();
          this.replayRange(0, i);
        }
        this.barRuns = 0;
      } else {
        // gap / jump backward: restore the nearest checkpoint at or below
        // bar i-1 and replay from there (S8). Checkpoints at or after i stay
        // in the ladder (a later truncate(n) with n > i restores them); they
        // are dropped by applyBarRevisions() as soon as a bar is revised.
        // Without a usable checkpoint, replay from bar 0 — in place while
        // checkpoints further on depend on the site and slot objects, the
        // historical full replay otherwise.
        const cp = this.findCkpt(i - 1);
        if (cp) {
          this.restoreCkpt(cp);
          this.replayRange(cp.bar + 1, i);
        } else {
          if (this.ckpts.length) this.rewind(); else this.reset();
          this.replayRange(0, i);
        }
        this.barRuns = 0;
      }
      this.lastBar = i;
      this.i = i;
      this.barRuns++;
      this.isNewBar = this.barRuns === 1;
      this.confirmed = i < this.bars.length - 1;
      // A bar that runs as the last one writes other values for a script
      // that reads the last-bar barstate flags. When the position got here
      // without a restore (replay from bar 0 after rewind(), straight on
      // from the rewound state), the live buffers are still the arrays that
      // clean checkpoints at or above this bar reference: give them private
      // copies first, or restoring one of those later replays a stale prefix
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
    if (!bars || typeof bars.takeRevision !== 'function') return;
    const rev = bars.takeRevision();
    if (rev >= 0 && this.ckpts.length && this.ckpts[this.ckpts.length - 1].bar >= rev) {
      this.ckpts = this.ckpts.filter(c => c.bar < rev);
    }
  }

  // Back to the state before bar 0, in place: sites, output slots and the
  // security states keep their objects, so checkpoints further on (which
  // reference them) stay restorable. reset() rebuilds those objects instead,
  // which is why it has to drop the checkpoints.
  rewind() {
    // the security states are not in the zero snapshot (none exists before
    // bar 0) and restoreRuntime() drops what its snapshot lacks: keep them
    // out of the way, then reset them in place below
    const secs = this.securitySites;
    this.securitySites = Object.create(null);
    this.restoreRuntime(this.zeroSnap);
    this.securitySites = secs;
    for (const id in secs) this.resetSec(secs[id]);
    // inputSpecs stays: a forward step from here restores a checkpoint
    // without running bar 0 again, and re-running bar 0 re-registers the
    // same site ids anyway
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
    if (sec.cross) { sec.cross.applied = 0; sec.cross.savedApplied = 0; }
    sec.subRt.rewind();
  }

  // replay bars [from, to) as committed history, taking checkpoints on the
  // way so the cadence survives truncation
  replayRange(from, to) {
    for (let k = from; k < to; k++) {
      this.lastBar = k; this.i = k; this.barRuns = 1; this.isNewBar = true;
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
    return NaN; // void builtin: na as NaN, never the sentinel (R1)
  }

  runProgram() {
    this.ranAsLast = this.i >= this.bars.length - 1;
    // R2: the records of this execution start here; a rollback of it (a tick,
    // the calc_on_order_fills recalculation) drops exactly what comes after
    // and undoes the oldest-record drops it made
    if (this.logStartMark >= LOG_LIMIT / 2) {
      this.logRecords = this.logRecords.slice(this.logStartMark);
      this.logStart -= this.logStartMark;
      this.logStartMark = 0;
    }
    this.logMark = this.logRecords.length;
    this.logStartMark = this.logStart;
    const strat = this.strat;
    if (strat) strat.begin(this); // broker emulator: fill the orders waiting for this bar
    this.runBody();
    if (strat && strat.recalcAfterFills()) {
      // calc_on_order_fills: the execution above was the recalculation at
      // the fill; its orders are live from the open. The regular close
      // calculation runs on a clean Pine state (strategy state is kept).
      strat.takeIntradayOrders();
      this.rollback(false);
      this.runBody();
    }
    if (strat) strat.end(this);
  }

  runBody() {
    const L = Object.create(null);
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
        this.gvals[k] = i > 0 && this.ghist[k] ? this.ghist[k].get(i - 1) : undefined;
        this.ginit[k] = true;
      } else {
        this.gvals[k] = undefined;
        this.ginit[k] = false;
      }
    }
    for (const s of this.sites) if (s && s.bar === i) s.softRollback();
    for (const o of this.outputs) o.truncate(i);
    for (let k = 0; k < this.histBufs.length; k++) if (this.histBufs[k]) this.histBufs[k].truncate(i);
    if (this.alertEvents.length) {
      this.alertEvents = this.alertEvents.filter(e => e.barIndex < i);
    }
    // R2: the rolled-back execution's log records go with it — and so do the
    // oldest-record drops it made
    if (this.logRecords.length > this.logMark) this.logRecords.length = this.logMark;
    this.logStart = this.logStartMark;
    this.rollbackDrawings(); // D3.1: undo this bar's drawing mutations
    for (const key in this.securitySites) securityRollback(this, this.securitySites[key]);
    // Restore collections AND reset their "already snapshotted this bar"
    // tracker: the re-execution must re-snapshot at the restored state, or
    // a later tick on the same bar would have nothing to restore to.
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
      if (saved === undefined) this.varStore.delete(key);
      else this.varStore.set(key, saved);
    }
    this.touchedVars.clear();
    // D2.6: undo in-place mutations of user objects (obj.field := …) — the
    // pre-mutation copy is a content snapshot, so the same object identity
    // survives the rollback (references held elsewhere stay valid). The
    // per-bar mutation marker resets, so the re-execution re-snapshots at
    // the restored state (same discipline as touched arrays).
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
      if (h) h.set(j, this.gvals[k]); // skipped for globals that never need history (R15)
      this.gCommInit[k] = this.ginit[k];
    }
    this.touchedArrays.clear();
    this.touchedMaps.clear();
    this.touchedVars.clear();
    this.touchedObjs.clear();
    this.commitDrawings(); // D3.1: this bar's drawing mutations are now final
    if (this.strat) this.strat.commit(); // broker emulator: this bar's work is final
    this.isNewBar = false;
  }

  reset() {
    this.gvals.fill(undefined);
    this.ginit.fill(false);
    this.gCommInit.fill(false);
    for (const h of this.ghist) if (h) h.truncate(0);
    this.sites = [];
    this.fnPath = '';
    this.siteKeys.clear();
    this.nextPseudoSite = (this.prog.nSites || 0) + 1;
    this.outputs = [];
    this.outputSlots = Object.create(null);
    this.securitySites = Object.create(null);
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
    this.drawings = Object.create(null);
    this.lastBar = -1;
    this.i = -1;
    this.barRuns = 0;
    this._partsCache.clear();
    this.ckpts.length = 0; // stale after a reset (S8)
    this.cleanTop = -1;
    this.aliasTop = -1;
    this.initStrategy(); // fresh broker emulator + its output slot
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
    // Retention ladder (D4.1): fine checkpoints stay within the cap, so a
    // truncate anywhere lands within `every` bars of one and replays O(K)
    // — every cut under the 2 ms goal, not just recent ones. "Sticky"
    // coarse checkpoints every 8K extend the ladder to the whole history;
    // beyond the cap the oldest fine checkpoints retire first, so distant
    // cuts degrade gradually (coarse grid) instead of falling to a full
    // replay.
    const coarse = (k + 1) % (this.ckptEvery * 8) === 0;
    // A checkpoint taken at a bar that ran as the LAST bar holds that bar's
    // last-bar effects — a table created under `if barstate.islast`, a plot
    // value computed from barstate.isconfirmed. A from-scratch run over a
    // longer history executes the bar as a historical one, so for a script
    // that reads those flags such a checkpoint is marked and never used for
    // a replay: the nearest clean one is taken instead, or bar 0 is.
    const last = this.ranAsLast && this.usesLastBarstate;
    if (!last) {
      // a clean entry is (or stays) a snapshot of the live buffers
      if (k > this.cleanTop) this.cleanTop = k;
      if (k > this.aliasTop) this.aliasTop = k;
    }
    // one entry per bar: a replay over bars the ladder already holds (after
    // rewind()) refreshes the entry in place, keeping the ladder sorted. A
    // clean entry replaces a marked one — the bars ran as history this time;
    // a marked one never replaces a clean entry
    const at = this.ckpts.findIndex(c => c.bar === k);
    if (at >= 0) {
      if (last || !this.ckpts[at].last) return;
      this.ckpts[at] = { bar: k, snap: this.snapRuntime(), coarse, last };
      return;
    }
    this.ckpts.push({ bar: k, snap: this.snapRuntime(), coarse, last });
    const n = this.ckpts.length;
    if (n > 1 && this.ckpts[n - 2].bar > k) this.ckpts.sort((a, b) => a.bar - b.bar);
    while (this.ckpts.length > this.ckptMax) {
      const idx = this.ckpts.findIndex(c => !c.coarse);
      if (idx < 0) { this.ckpts.shift(); continue; } // only coarse left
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
    // one memo for the whole snapshot (see graphCopier)
    const copy = graphCopier(new Map());
    const ghist = new Array(n);
    for (let k = 0; k < n; k++) {
      const h = this.ghist[k];
      if (!h) { ghist[k] = null; continue; }
      // a global holding an object stores that object (mutated in place)
      // under every bar: the entries go through the memo, so the restored
      // history points at the restored object. Numbers keep the zero-copy
      // {a, n} form.
      if (isGraphObj(this.gvals[k])) ghist[k] = { a: h.a.slice(0, h.n).map(copy), n: h.n, obj: true };
      else ghist[k] = { a: h.a, n: h.n };
    }
    // D2.6: globals holding objects/arrays (var gaps = array.new<Gap>() …)
    // need a content snapshot: reference sharing INSIDE the value graph is
    // preserved (graphCopier memo), scalars stay zero-copy
    let objG = false;
    for (let k = 0; k < n; k++) {
      const v = this.gvals[k];
      if (v !== null && typeof v === 'object') { objG = true; break; }
    }
    const sites = this.sites.map(s => s ? {
      st: copyState(s.st),
      saved: s.saved === null ? null : copyState(s.saved),
      bar: s.bar,
      bufs: s.bufs.map(b => ({ a: b.a, n: b.n, savedLen: b.savedLen })),
    } : null);
    const histBufs = this.histBufs.map(b => b ? { a: b.a, n: b.n } : null);
    const outputs = this.snapOutputs();
    const varStore = new Map();
    for (const [key, v] of this.varStore) varStore.set(key, copy(v));
    const securitySites = Object.create(null);
    for (const id in this.securitySites) securitySites[id] = this.snapSec(this.securitySites[id], copy);
    return {
      objG,
      gvals: objG ? this.gvals.map(copy) : this.gvals.slice(),
      ginit: this.ginit.slice(), gCommInit: this.gCommInit.slice(),
      ghist, sites, histBufs, outputs, varStore, securitySites,
      alertEvents: this.alertEvents.slice(),
      // R2: the log as of the committed bar — a view of the live array (the
      // records before `n` are never rewritten: see addLog), so a replay from
      // here reproduces the records of the bars after it exactly. None before
      // bar 0 (zeroSnap).
      logs: this.logRecords.length > this.logStart ? { a: this.logRecords, start: this.logStart, n: this.logRecords.length } : null,
      drawings: this.snapDrawings(),
      strategy: this.strat ? this.strat.snap() : null,
    };
  }

  restoreRuntime(snap) {
    // fresh copy on every restore (the snapshot itself stays pristine, so a
    // second restore from the same checkpoint sees the same state)
    const copy = graphCopier(new Map());
    this.copyBufs = this.usesLastBarstate; // see putBuf
    // copied buffers belong to the runtime alone; shared ones (no last-bar
    // dependence, or the zero snapshot rewind() restores — it lists no plot
    // slot, so those keep their arrays) may still be what clean checkpoints
    // reference: assume every clean checkpoint does
    this.aliasTop = this.copyBufs && snap !== this.zeroSnap ? -1 : this.cleanTop;
    this.gvals = snap.objG ? snap.gvals.map(copy) : snap.gvals.slice();
    this.ginit = snap.ginit.slice();
    this.gCommInit = snap.gCommInit.slice();
    for (let k = 0; k < this.ghist.length; k++) {
      const s = snap.ghist[k], h = this.ghist[k];
      if (s && h) {
        // object entries were mutated after the snapshot: copy them back
        // (the same copies the globals got); numbers are immutable
        if (s.obj) { h.a = s.a.map(copy); h.n = s.n; }
        else this.putBuf(h, s);
      }
    }
    // site objects persist across truncation; restore their contents in place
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
    // sites created AFTER the checkpoint (conditional code paths) did
    // not exist at bar k: reset them so the replay re-creates their state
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
    this.varStore = new Map();
    for (const [key, v] of snap.varStore) this.varStore.set(key, copy(v));
    this.alertEvents = snap.alertEvents.slice();
    // private copy: the replay appends to it while newer checkpoints still
    // reference the array they were taken on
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
    // every slot, listed or hidden: a hidden one keeps its array until its
    // call site lists it again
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
    return this.outputs.map(o => ({ key: o.__key, snap: this.snapSlot(o) }));
  }

  // Puts the output list back to what a from-scratch run over bars 0..k
  // holds: the checkpoint's slots, in its order. Slots registered after the
  // checkpoint's bar (conditional code paths, a drawing kind first used
  // later) do not exist for that run: they leave the list and their buffers
  // are reset; the replay lists them again when their call site runs.
  restoreOutputs(snap) {
    const listed = new Set();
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
    // rebuilt in place: hosts keep their reference to the live list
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
      lastBucket: sec.lastBucket, lastMain: sec.lastMain,
      savedLen: sec.savedLen, savedBucket: sec.savedBucket, savedAppend: sec.savedAppend,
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
      subRt: this.snapSubRt(sec.subRt, copy),
    };
  }

  snapSecValues(sec, copy) {
    const n = sec.values.n;
    const a = sec.values.a.slice(0, n);
    let obj = false;
    for (let idx = n - 2; idx < n; idx++) {
      if (isGraphObj(a[idx])) { a[idx] = copy(a[idx]); obj = true; }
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
    sec.values.a = s.values.a.slice(); sec.values.n = s.values.n;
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
      time: bs.time.slice(), open: bs.open.slice(), high: bs.high.slice(),
      low: bs.low.slice(), close: bs.close.slice(), volume: bs.volume.slice(),
      n: bs.n,
    };
  }

  restoreBarSeries(bs, s) {
    bs.time = s.time.slice(); bs.open = s.open.slice(); bs.high = s.high.slice();
    bs.low = s.low.slice(); bs.close = s.close.slice(); bs.volume = s.volume.slice();
    bs.n = s.n;
    // the retained-tail bookkeeping belongs to the data it was kept for
    bs._retained = s.n;
    bs._base = null;
    bs._revFrom = -1;
  }

  // the security sub-runtime: sites/histBufs/varStore replay the
  // main snapshot logic; its globals are the empty stub program's
  snapSubRt(rt, copy) {
    const snap = {
      i: rt.i, lastBar: rt.lastBar, barRuns: rt.barRuns,
      isNewBar: rt.isNewBar, confirmed: rt.confirmed,
      sites: rt.sites.map(s => s ? {
        st: copyState(s.st),
        saved: s.saved === null ? null : copyState(s.saved),
        bar: s.bar,
        bufs: s.bufs.map(b => ({ a: b.a, n: b.n, savedLen: b.savedLen })),
      } : null),
      histBufs: rt.histBufs.map(b => b ? { a: b.a, n: b.n } : null),
      outputs: rt.snapOutputs(),
      varStore: new Map(),
      alertEvents: rt.alertEvents.slice(),
      drawings: this.snapDrawingsOf(rt),
      // mid-bar: the sub-runtime is checkpointed while its HTF bar is still
      // forming, and the next main bar starts with rollback() on it
      rollback: this.snapRollback(rt, copy),
      securitySites: Object.create(null),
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
    for (const [key, saved] of rt.touchedVars) snap.vars.push([key, saved === undefined ? undefined : copy(saved)]);
    for (const [arr, saved] of rt.touchedArrays) snap.arrays.push([copy(arr), saved.map(copy)]);
    for (const [m, saved] of rt.touchedMaps) snap.maps.push([copy(m), [...saved].map(([k, v]) => [copy(k), copy(v)])]);
    for (const [o, saved] of rt.touchedObjs) snap.objs.push([copy(o), copy(saved)]);
    return snap;
  }

  restoreRollback(rt, snap, copy) {
    rt.touchedVars.clear();
    for (const [key, saved] of snap.vars) rt.touchedVars.set(key, saved === undefined ? undefined : copy(saved));
    rt.touchedArrays.clear();
    for (const [arr, saved] of snap.arrays) rt.touchedArrays.set(copy(arr), saved.map(copy));
    rt.touchedMaps.clear();
    for (const [m, saved] of snap.maps) rt.touchedMaps.set(copy(m), new Map(saved.map(([k, v]) => [copy(k), copy(v)])));
    rt.touchedObjs.clear();
    for (const [o, saved] of snap.objs) rt.touchedObjs.set(copy(o), copy(saved));
  }

  restoreSubRt(rt, snap, copy) {
    rt.i = snap.i; rt.lastBar = snap.lastBar; rt.barRuns = snap.barRuns;
    rt.isNewBar = snap.isNewBar; rt.confirmed = snap.confirmed;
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
    rt.varStore = new Map();
    for (const [key, v] of snap.varStore) rt.varStore.set(key, copy(v));
    rt.alertEvents = snap.alertEvents.slice();
    if (snap.drawings) rt.restoreDrawings(snap.drawings);
    this.restoreRollback(rt, snap.rollback, copy);
    for (const id in snap.securitySites) this.restoreSec(rt.securitySites[id], snap.securitySites[id], copy);
  }

  // ---------------- globals ----------------
  gv(k) { return this.gvals[k]; }
  // global read from a request.security sub-runtime: resolves against the
  // parent (main) context, where input-derived globals hold their values
  secGV(k) { return this.parentRt ? this.parentRt.gvals[k] : this.gvals[k]; }
  gisInit(k) { return this.ginit[k]; }
  gset(k, v) { this.gvals[k] = v; this.ginit[k] = true; }
  gsetInit(k, v) { if (!this.ginit[k]) { this.gvals[k] = v; this.ginit[k] = true; } }
  gget(k, off) {
    if (off === 0) return this.gvals[k];
    // R1: ValBuf.get returns the NA sentinel for never-committed slots —
    // coerce it to NaN here or the Symbol reaches user arithmetic and JS
    // throws "Cannot convert a Symbol value to a number".
    const h = this.ghist[k];
    if (!h) return NaN;
    const v = h.get(this.i - off);
    return v === undefined || v === NA ? NaN : v;
  }
  // ---------------- series history on expressions/locals (D1.10/D2.1) ------
  // Buffers are keyed by compile-assigned site ids and indexed by bar index;
  // setPad fills skipped bars with NaN. Rollback truncates to the forming
  // bar so a re-run overwrites deterministically.
  histWrite(id, v) {
    let b = this.histBufs[id];
    if (b === undefined) b = this.histBufs[id] = new NumBuf();
    b.setPad(this.i, typeof v === 'number' ? v : NaN);
  }
  histRead(id, off) {
    const b = this.histBufs[id];
    return b === undefined ? NaN : b.get(this.i - off);
  }
  histRecord(id, v, off) {
    // fused write+read (R15): one buffer lookup instead of histWrite +
    // histRead, and the read hits the Float64Array directly
    let b = this.histBufs[id];
    if (b === undefined) b = this.histBufs[id] = new NumBuf();
    const i = this.i;
    b.setPad(i, typeof v === 'number' ? v : NaN);
    const j = i - off;
    return j >= 0 && j < b.n ? b.a[j] : NaN;
  }
  // local `var` storage with rollback snapshots
  vvGet(key) {
    // R1: NA sentinel (e.g. a value produced by a void builtin) reads as NaN
    const v = this.varStore.get(key);
    return v === undefined || v === NA ? NaN : v;
  }
  vvHas(key) { return this.varStore.has(key); }
  vvSet(key, v, isVarip) {
    if (!isVarip && !this.touchedVars.has(key)) {
      this.touchedVars.set(key, this.varStore.has(key) ? this.varStore.get(key) : undefined);
    }
    this.varStore.set(key, v);
  }

  // ---------------- dispatch ----------------
  call(name, siteId, args) {
    if (name.charCodeAt(0) === 105 && name.startsWith('input.')) return this.inputValue(name, siteId, args);
    const impl = IMPLS[name];
    if (impl === undefined) throw new Error(`Unknown function: '${name}'`);
    if (impl.site === false) return impl.step(this, args, siteId);
    // Inside a user function the same compiled site is reached from several
    // call sites, so the state slot is keyed by the call path as well.
    let slot = siteId;
    if (this.fnPath !== '') {
      const key = this.fnPath + '#' + siteId;
      const mapped = this.siteKeys.get(key);
      if (mapped === undefined) {
        slot = this.nextPseudoSite++;
        this.siteKeys.set(key, slot);
      } else {
        slot = mapped;
      }
    }
    let s = this.sites[slot];
    if (s === undefined) s = this.sites[slot] = new Site(impl, args);
    s.id = slot;
    s.enter(this.i);
    return impl.step(this, s, args);
  }

  callUser(fnIdx, args, callSite) {
    // The call path is what separates two invocations of one function body;
    // it is restored on exit so sibling calls stay independent.
    const prev = this.fnPath;
    const tag = callSite === undefined ? 'm' + fnIdx : String(callSite);
    this.fnPath = prev === '' ? 'f' + tag : prev + '.' + tag;
    try {
      return this.prog.fns[fnIdx].invoke(this, args);
    } finally {
      this.fnPath = prev;
    }
  }

  callMethod(obj, name, args) {
    // D2.6 user methods first: UDT instances dispatch by __t, drawing
    // handles by __kind, arrays by element type (arrayMethods)
    if (obj !== null && obj !== undefined && typeof obj === 'object' && !Array.isArray(obj)) {
      const tag = obj.__t !== undefined ? obj.__t : obj.__kind;
      if (tag !== undefined) {
        const key = tag + '.' + name;
        const meth = this.prog.methods ? this.prog.methods.get(key) : undefined;
        if (meth) return this.callUser(meth.fnIdx, [obj].concat(args));
        // security sub-runtimes carry the stub program — resolve on the parent
        let prt = this.parentRt;
        while (prt) {
          const m2 = prt.prog.methods ? prt.prog.methods.get(key) : undefined;
          if (m2) return prt.callUser(m2.fnIdx, [obj].concat(args));
          prt = prt.parentRt;
        }
      }
    } else if (Array.isArray(obj)) {
      const list = this.prog.arrayMethods ? this.prog.arrayMethods.get(name) : undefined;
      if (list && list.length) {
        const elem = obj.length ? arrayElemTag(obj[0]) : null;
        let hit = null;
        for (const e of list) {
          if (e.elem === '*') { if (!hit) hit = e; }
          else if (e.elem === elem) { hit = e; break; }
        }
        if (hit) return this.callUser(hit.fnIdx, [obj].concat(args));
        let prt = this.parentRt;
        while (prt) {
          const l2 = prt.prog.arrayMethods ? prt.prog.arrayMethods.get(name) : undefined;
          if (l2) {
            for (const e of l2) {
              if (e.elem === elem || e.elem === '*') return prt.callUser(e.fnIdx, [obj].concat(args));
            }
          }
          prt = prt.parentRt;
        }
      }
    }
    // round 6: a tagged matrix (matrix.new, algebra results) or a
    // matrix.row()/col() vector dispatches matrix.* methods first
    if (Array.isArray(obj)) {
      const mm = matrixMethod(obj, name, args);
      if (mm) return mm[0](this, obj, mm[1]);
    }
    // round 8: a map takes the map.* functions in method form first. Only
    // `.put()` had an alias; `m.get(k)` reached array.get and threw, and
    // `m.size()` answered array.size's na
    if (obj instanceof Map && IMPLS['map.' + name] !== undefined) {
      return this.call('map.' + name, -1, [obj].concat(args));
    }
    const m = METHODS[name];
    if (m === undefined) {
      throw new Error(`Unknown method '.${name}()' for value of type ${typeName(obj)}`);
    }
    return m(this, obj, args);
  }

  // ---------------- inputs ----------------
  inputValue(name, siteId, args) {
    let spec = this.inputSpecs[siteId];
    if (spec === undefined) {
      const kind = name.slice(6);
      // input.string puts `options` in positional slot 2; int/float in slot 5
      const isStringKind = kind === 'string' || kind === 'timeframe' || kind === 'symbol' || kind === 'session' || kind === 'text_area'
        || kind === 'enum';
      spec = {
        id: siteId, kind,
        defval: args[0],
        title: args[1] !== undefined && args[1] !== '' ? String(args[1]) : null,
        minval: isStringKind ? undefined : args[2],
        maxval: isStringKind ? undefined : args[3],
        step: isStringKind ? undefined : args[4],
        options: isStringKind ? args[2] : args[5],
        multiline: kind === 'text_area' ? true : undefined, // R10
      };
      spec.key = spec.title || '__input_' + siteId;
      this.inputSpecs[siteId] = spec;
    }
    const provided = this.inputs[spec.key];
    if (name === 'input.source') {
      const src = typeof provided === 'string' ? provided : (typeof spec.defval === 'string' ? spec.defval : 'close');
      return this.src(src, 0);
    }
    if (provided === undefined) return spec.defval;
    switch (spec.kind) {
      case 'int': return typeof provided === 'number' ? Math.trunc(provided) : spec.defval;
      case 'float': return typeof provided === 'number' ? provided : spec.defval;
      case 'bool': return typeof provided === 'boolean' ? provided : !!provided;
      default: return provided;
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
    if (name === 'open_interest') {
      const oi = this.config && this.config.openInterest;
      const v = Array.isArray(oi) ? oi[this.i - offset] : undefined;
      return typeof v === 'number' ? v : NaN;
    }
    return this.bars.src(name, this.i, offset);
  }

  barstate(k) {
    switch (k) {
      case 'isfirst': return this.i === 0;
      // the three last-bar flags: their value at a bar that ran as the last
      // bar differs from a from-scratch run over a longer history, which
      // executes that bar as a historical one. Checkpoints taken there are
      // marked (maybeCkpt) once the script has read one of them.
      case 'islast': this.usesLastBarstate = true; return this.i >= this.bars.length - 1;
      // S1: true only on the final historical bar — the last bar of the
      // loaded history when the engine runs without a live feed; false on
      // every earlier bar and on every bar while realtime. Moves by itself
      // when a new bar is appended (i === length - 1 is recomputed).
      case 'islastconfirmedhistory': this.usesLastBarstate = true; return !this.realtime && this.i === this.bars.length - 1;
      case 'isnew': return this.isNewBar;
      case 'isrealtime': return this.realtime;
      case 'ishistory': return !this.realtime;
      case 'isconfirmed': this.usesLastBarstate = true; return this.confirmed;
      case 'isbarstate': return true;
      default: throw new Error('Unknown barstate member: ' + k);
    }
  }

  // S4 + round 8 (R3): chart.* viewport values. The host feeds
  // config.chart = { leftVisibleBarTime, rightVisibleBarTime } (unix
  // milliseconds); config.visibleRange = {from, to} (bar.time units) is the
  // older feed. Unset means na — nothing is invented. The config is read on
  // every execution, so a changed range plus a tick re-runs the bar on it.
  chartValue(key) {
    switch (key) {
      case 'left_visible_bar_time': {
        const c = this.config.chart;
        if (c && typeof c.leftVisibleBarTime === 'number') return c.leftVisibleBarTime;
        const r = this.config.visibleRange;
        return r && r.from !== undefined ? r.from : NaN;
      }
      case 'right_visible_bar_time': {
        const c = this.config.chart;
        if (c && typeof c.rightVisibleBarTime === 'number') return c.rightVisibleBarTime;
        const r = this.config.visibleRange;
        return r && r.to !== undefined ? r.to : NaN;
      }
      case 'bg_color': {
        const v = this.config.backgroundColor;
        return v === undefined ? NaN : v;
      }
      case 'fg_color': {
        const v = this.config.foregroundColor;
        return v === undefined ? NaN : v;
      }
      default: throw new Error('Unknown chart member: ' + key);
    }
  }

  configValue(key) {
    if (key in this.config) return this.config[key];
    switch (key) {
      case 'ticker': {
        const t = String(this.config.tickerid || '');
        const idx = t.lastIndexOf(':');
        return idx >= 0 ? t.slice(idx + 1) : t;
      }
      case 'prefix': {
        const t = String(this.config.tickerid || '');
        const idx = t.lastIndexOf(':');
        return idx >= 0 ? t.slice(0, idx) : '';
      }
      // volume classification the data vendor reports — na unless the host
      // injects it (never guessed)
      case 'volumetype': {
        const v = this.config.volumetype;
        return v === undefined ? NaN : v;
      }
      // analyst price-target fields (price bounds + date, unix seconds) —
      // host-injected via config.targetPriceHigh/Low/Date, na when unset;
      // never invented
      case 'target_price_date': {
        const v = this.config.targetPriceDate;
        return v === undefined ? NaN : v;
      }
      case 'target_price_high': {
        const v = this.config.targetPriceHigh;
        return v === undefined ? NaN : v;
      }
      case 'target_price_low': {
        const v = this.config.targetPriceLow;
        return v === undefined ? NaN : v;
      }
      case 'target_price_average': {
        const v = this.config.targetPriceAverage;
        return v === undefined ? NaN : v;
      }
      default: throw new Error('Unknown syminfo member: ' + key);
    }
  }

  // Fundamentals injection point (R11): request.earnings.* and friends have
  // no feed in this engine. The host can supply values via
  // config.fundamentals = { earnings: { morning: 1.2, ... } }; anything not
  // provided is na (NaN), never a made-up 0.
  fundValue(group, field) {
    const f = this.config && this.config.fundamentals;
    const g = f ? f[group] : undefined;
    if (g && g[field] !== undefined) return g[field];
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
      [Symbol.toPrimitive]() { return rt.fundValue(group, field); },
    };
  }

  timeframeValue(key) {
    const tf = parseRes(this.config.resolution);
    switch (key) {
      case 'period': return tf.period;
      case 'multiplier': return tf.kind === 'minute' || tf.kind === 'second' ? tf.period : tf.kind === 'day' ? 1440 : tf.kind === 'week' ? 10080 : 43200;
      case 'seconds': return tf.kind === 'second' ? tf.period : 0;
      case 'minutes': return tf.kind === 'minute' ? tf.period : 0;
      case 'isintraday': return tf.kind === 'minute' || tf.kind === 'second';
      case 'isdwm': return tf.kind === 'day' || tf.kind === 'week' || tf.kind === 'month';
      case 'isdaily': return tf.kind === 'day';
      case 'isweekly': return tf.kind === 'week';
      case 'ismonthly': return tf.kind === 'month';
      case 'isseconds': return tf.kind === 'second';
      case 'isminutes': return tf.kind === 'minute';
      default: throw new Error('Unknown timeframe member: ' + key);
    }
  }

  // ---------------- time ----------------
  timeParts(time, tz) {
    const key = tz + '|' + time;
    let p = this._partsCache.get(key);
    if (p) return p;
    if (this._partsCache.size > 20000) this._partsCache.clear();
    const off = tzOffsetSeconds(tz);
    if (off !== null) {
      const d = new Date((time + off) * 1000);
      p = { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(), dow: d.getUTCDay() };
    } else {
      const f = getFormatter(tz);
      const parts = f.formatToParts(new Date(time * 1000));
      const m = {};
      for (const q of parts) if (q.type !== 'literal') m[q.type] = q.value;
      p = {
        year: +m.year, month: +m.month, day: +m.day,
        hour: +(m.hour % 12) + (m.dayPeriod === 'PM' ? 12 : 0) || (m.hour === '12' ? 12 : 0),
        minute: +m.minute, second: +m.second, dow: +m.weekday % 7,
      };
      if (m.hour === '12' && m.dayPeriod === 'AM') p.hour = 0;
      p.dow = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 }[(m.weekday || 'sun').toLowerCase()] ?? 0;
    }
    this._partsCache.set(key, p);
    return p;
  }
  timePart(part, args) {
    let time = args.length > 0 && typeof args[0] === 'number' && !Number.isNaN(args[0]) ? args[0] : this.bars.time[this.i];
    const tz = args.length > 1 && typeof args[1] === 'string' ? args[1] : (args.length > 0 && typeof args[0] === 'string' && args.length === 1 ? args[0] : this.config.timezone);
    const p = this.timeParts(time, tz);
    switch (part) {
      case 'year': return p.year;
      case 'month': return p.month;
      case 'dayofmonth': return p.day;
      case 'dayofweek': return p.dow === 0 ? 7 : p.dow;
      case 'hour': return p.hour;
      case 'minute': return p.minute;
      case 'second': return p.second;
      default: return NaN;
    }
  }
  barTime() { return this.bars.time[this.i]; }
  barTimeClose() {
    const tf = parseRes(this.config.resolution);
    return this.bars.time[this.i] + tf.periodSec;
  }
  barTradingDay() {
    // simplified: the UTC calendar day of the bar's session open
    return Math.floor(this.bars.time[this.i] / 86400) * 86400;
  }

  // ---------------- helpers ----------------
  truthy(v) { return v === true || (typeof v === 'number' && v !== 0 && !Number.isNaN(v)); }
  add(a, b) {
    if (typeof a === 'string' || typeof b === 'string') {
      if (typeof a === 'string' && typeof b === 'string') return a + b;
      throw new Error('Cannot add string and number — use str.tostring()');
    }
    return (typeof a === 'number' ? a : NaN) + (typeof b === 'number' ? b : NaN);
  }
  idiv(a, b) {
    if (nan(a) || nan(b) || b === 0) return NaN;
    return Math.trunc(a / b);
  }
  markArray(arr) {
    if (!Array.isArray(arr)) return arr;
    if (arr.__tv === undefined) {
      Object.defineProperty(arr, '__tv', { value: { bar: -1 }, writable: true, enumerable: false, configurable: true });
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
    if (m.__tv === undefined) {
      Object.defineProperty(m, '__tv', { value: { bar: -1 }, writable: true, enumerable: false, configurable: true });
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
    if (o.__tv === undefined) {
      Object.defineProperty(o, '__tv', { value: { bar: -1 }, writable: true, enumerable: false, configurable: true });
    }
    const t = o.__tv;
    if (t.bar !== this.i) {
      t.bar = this.i;
      const snap = { __t: o.__t };
      for (const k in o) if (k !== '__tv') snap[k] = o[k];
      this.touchedObjs.set(o, snap);
    }
  }
  objSet(o, name, v) {
    this.markObjMut(o);
    o[name] = v;
  }

  // Host-facing output snapshot.
  outputsSnapshot() {
    return this.outputs.map(o => ({
      ...o,
      values: o.values ? o.values.toArray() : undefined,
      colors: o.colors ? o.colors.toArray() : undefined,
      topColors: o.topColors ? o.topColors.toArray() : undefined,
      bottomColors: o.bottomColors ? o.bottomColors.toArray() : undefined,
      open: o.open ? o.open.toArray() : undefined,
      high: o.high ? o.high.toArray() : undefined,
      low: o.low ? o.low.toArray() : undefined,
      close: o.close ? o.close.toArray() : undefined,
      wickcolors: o.wickcolors ? o.wickcolors.toArray() : undefined,
      bordercolors: o.bordercolors ? o.bordercolors.toArray() : undefined,
      texts: o.texts ? o.texts.toArray() : undefined,
      messages: o.messages ? o.messages.toArray() : undefined,
      equity: o.equity && o.equity.toArray ? o.equity.toArray() : o.equity,
      drawdown: o.drawdown && o.drawdown.toArray ? o.drawdown.toArray() : o.drawdown,
      drawings: o.drawings ? o.drawings.map(d => ({ ...d })) : undefined, // D3.1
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
    if (st === undefined) {
      const caps = (this.prog.decl && this.prog.decl.drawingCaps) || {};
      const DEFAULT_CAPS = { label: 50, line: 50, box: 50, polyline: 50, linefill: 50, table: 5 };
      st = this.drawings[kind] = {
        cap: caps[kind] !== undefined ? caps[kind] : DEFAULT_CAPS[kind],
        nextId: 1, list: [], byId: new Map(), journal: [],
        handles: new Map(), // id -> the handle the script holds (drawingHandle)
        slot: null,
      };
      const slot = st.slot = slotKey({
        kind: 'drawing', drawing: kind, cap: st.cap, drawings: st.list,
        truncate() { }, // per-bar rollback is journal-based; nothing to truncate
      }, 'd:' + kind);
      this.outputSlots['d:' + kind] = slot;
      this.outputs.push(slot);
    } else if (st.slot.__hidden) {
      // first drawing of the kind since the state was restored to a bar
      // before the slot existed: a from-scratch run lists the slot here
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
    st.journal.push({ t: 'c', id: o.id });
    this.drawingEvict(st);
    return this.drawingHandle(st, o.id);
  }

  drawingHandle(st, id) {
    let h = st.handles.get(id);
    if (h === undefined) {
      h = { __kind: st.slot.drawing, id };
      st.handles.set(id, h);
    }
    return h;
  }

  drawingEvict(st) {
    while (st.list.length > st.cap) {
      const old = st.list.shift();
      st.byId.delete(old.id);
      // the evicted drawing predates this bar: rollback must restore it
      st.journal.push({ t: 'd', id: old.id, idx: 0, obj: old });
    }
  }

  drawingDelete(kind, h) {
    const st = this.drawings[kind];
    if (!st || !h || h.__kind !== kind) return;
    const obj = st.byId.get(h.id);
    if (!obj) return; // already deleted (or evicted): no-op like Pine
    const idx = st.list.indexOf(obj);
    st.list.splice(idx, 1);
    st.byId.delete(obj.id);
    st.journal.push({ t: 'd', id: obj.id, idx, obj });
  }

  // fields: {prop: newValue}; journal keeps the pre-bar values
  drawingSet(kind, h, fields) {
    const st = this.drawings[kind];
    if (!st || !h || h.__kind !== kind) return;
    const obj = st.byId.get(h.id);
    if (!obj) return;
    const before = {};
    for (const k in fields) { before[k] = obj[k]; obj[k] = fields[k]; }
    st.journal.push({ t: 'm', id: obj.id, fields: before });
  }

  // live handles for label.all / line.all — a slice, so deleting during a
  // for-in iteration does not skip entries (handles are id-keyed)
  drawingAll(kind) {
    const st = this.drawings[kind];
    return st ? st.list.map(o => this.drawingHandle(st, o.id)) : [];
  }

  drawingGet(kind, h) {
    const st = this.drawings[kind];
    return st && h && h.__kind === kind ? st.byId.get(h.id) : undefined;
  }

  rollbackDrawings() {
    for (const kind in this.drawings) {
      const st = this.drawings[kind];
      const j = st.journal;
      for (let k = j.length - 1; k >= 0; k--) {
        const e = j[k];
        if (e.t === 'c') {
          const obj = st.byId.get(e.id);
          if (obj) {
            const idx = st.list.indexOf(obj);
            if (idx >= 0) st.list.splice(idx, 1);
            st.byId.delete(e.id);
          }
          // keep ids deterministic: un-creating the newest id rewinds the
          // counter so a re-run allocates the same id (bit-identical replay)
          if (e.id === st.nextId - 1) st.nextId--;
        } else if (e.t === 'd') {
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
  snapDrawings() { return this.snapDrawingsOf(this); }

  snapDrawingsOf(rt) {
    const out = Object.create(null);
    for (const kind in rt.drawings) {
      const st = rt.drawings[kind];
      out[kind] = { cap: st.cap, nextId: st.nextId, list: st.list.map(o => ({ ...o })), journal: st.journal.map(copyJournalEntry) };
    }
    return out;
  }

  restoreDrawings(snap) {
    for (const kind in snap) {
      const s = snap[kind];
      const st = this.drawingState(kind); // reuses (or creates) the slot too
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
    // kinds first used AFTER the checkpoint bar: reset their content
    for (const kind in this.drawings) {
      if (snap[kind] !== undefined) continue;
      const st = this.drawings[kind];
      st.list.length = 0;
      st.byId.clear();
      st.journal.length = 0;
      st.nextId = 1;
    }
  }
}

function typeName(v) {
  if (Array.isArray(v)) return 'array';
  if (v !== null && v !== undefined && typeof v === 'object') {
    if (v.__t !== undefined) return String(v.__t);
    if (v.__kind !== undefined) return String(v.__kind);
  }
  if (v === null || v === undefined) return 'na';
  return typeof v;
}

// element-type tag of an array element for user-method dispatch (D2.6)
function arrayElemTag(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return 'float';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'string') return 'string';
  if (typeof v === 'object') return v.__t !== undefined ? String(v.__t) : '*';
  return null;
}

// ---------------- resolution / timezone helpers ----------------
export function parseRes(r) {
  const s = String(r == null ? '60' : r).trim();
  let m = /^(\d+)S$/i.exec(s);
  if (m) return { kind: 'second', period: +m[1], periodSec: +m[1] };
  m = /^(\d+)m$/.exec(s);
  if (m) return { kind: 'minute', period: +m[1], periodSec: +m[1] * 60 };
  m = /^(\d+)$/.exec(s);
  if (m) return { kind: 'minute', period: +m[1], periodSec: +m[1] * 60 };
  m = /^(\d+)[Hh]$/.exec(s);
  if (m) return { kind: 'minute', period: +m[1] * 60, periodSec: +m[1] * 3600 };
  m = /^(\d*)[Dd]$/.exec(s);
  if (m) return { kind: 'day', period: m[1] ? +m[1] : 1, periodSec: (m[1] ? +m[1] : 1) * 86400 };
  m = /^(\d*)[Ww]$/.exec(s);
  if (m) return { kind: 'week', period: m[1] ? +m[1] : 1, periodSec: (m[1] ? +m[1] : 1) * 604800 };
  m = /^(\d*)M$/.exec(s);
  if (m) return { kind: 'month', period: m[1] ? +m[1] : 1, periodSec: (m[1] ? +m[1] : 1) * 2592000 };
  return { kind: 'minute', period: 60, periodSec: 3600 };
}

function tzOffsetSeconds(tz) {
  if (tz === undefined || tz === null) return 0;
  const s = String(tz).trim();
  if (s === '' || s === 'UTC' || s === 'GMT' || s === 'Etc/UTC') return 0;
  let m = /^(?:GMT|UTC)?([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(s);
  if (m) {
    const sign = m[1] === '-' ? -1 : 1;
    return sign * (+m[2] * 3600 + (m[3] ? +m[3] * 60 : 0));
  }
  return null; // IANA zone
}

const FORMATTERS = new Map();
function getFormatter(tz) {
  let f = FORMATTERS.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
    });
    FORMATTERS.set(tz, f);
  }
  return f;
}

// time()/time_close()/year()... builtins exposed as stateless impls
const TIME_FN_PARTS = ['year', 'month', 'dayofmonth', 'dayofweek', 'hour', 'minute', 'second'];
for (const p of TIME_FN_PARTS) {
  IMPLS[p] = { site: false, step: (rt, a) => rt.timePart(p, a) };
}
// period boundaries of a resolution bucket containing t: [start, nextStart)
function periodBounds(res, t) {
  const b = bucketOf(res, t);
  if (res.kind === 'month') {
    const y = Math.floor(b / 12), m = b % 12;
    return [Date.UTC(y, m, 1) / 1000, Date.UTC(y, m + 1, 1) / 1000];
  }
  if (res.kind === 'week') {
    const start = b * 604800 - 345600; // Monday-aligned
    return [start, start + 604800];
  }
  const start = b * res.periodSec;
  return [start, start + res.periodSec];
}
// time()/time_close(res) — the period of `res` containing the current bar;
// same convention as barTimeClose(): a close time is the next period's open
// resolve a time()/time_close() timeframe argument: '' means the chart
// timeframe; bars_back shifts whole periods (-1 = the next period's open)
function resArg(rt, a) {
  const tf = String(a[0] == null ? '' : a[0]).trim();
  if (tf === '') return parseRes(rt.config.resolution);
  const res = parseResSec(tf);
  if (!res) throw new Error(`time(): invalid timeframe '${tf}'`);
  return res;
}
function barsBackArg(a) {
  const bb = a[2] !== undefined && a[2] !== null ? a[2] : a[3];
  return bb === undefined || bb === null || Number.isNaN(bb) ? 0 : Math.trunc(bb);
}
// session spec: "HHMM-HHMM" (with optional ":..." extra ranges) — true when
// the bar's time-of-day (in `tz`) falls inside one of the ranges
function inSession(rt, t, session, tz) {
  const s = String(session == null ? '' : session).trim();
  if (!s) return true; // no session filter: every bar qualifies
  const p = rt.timeParts(t, tz);
  const mod = p.hour * 60 + p.minute;
  for (const part of s.split(':')) {
    const m = /^(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(part);
    if (!m) continue;
    const a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4];
    if (a <= b ? mod >= a && mod < b : mod >= a || mod < b) return true;
  }
  return false;
}
IMPLS['time'] = {
  site: false,
  step: (rt, a) => {
    if (a.length && typeof a[0] === 'string') {
      const res = resArg(rt, a);
      const bb = barsBackArg(a);
      const t = rt.bars.time[rt.i];
      // session form: time(tf, "HHMM-HHMM", tz) — bar time when the bar is
      // inside the session, na otherwise
      if (a[1] !== undefined && a[1] !== null && typeof a[1] === 'string' && String(a[1]).includes('-')) {
        const tz = a[2] !== undefined && typeof a[2] === 'string' ? a[2] : rt.config.timezone;
        return inSession(rt, t, a[1], tz) ? t : NaN;
      }
      // bars_back counts whole periods BACK: 1 = previous period, -1 = next
      return periodBounds(res, t)[0] - bb * res.periodSec;
    }
    return rt.barTime();
  },
};
IMPLS['time_close'] = {
  site: false,
  step: (rt, a) => {
    if (a.length && typeof a[0] === 'string') {
      const res = resArg(rt, a);
      const bb = barsBackArg(a);
      return periodBounds(res, rt.bars.time[rt.i])[1] - bb * res.periodSec;
    }
    return rt.barTimeClose();
  },
};
IMPLS['time_tradingday'] = { site: false, step: (rt) => rt.barTradingDay() };
IMPLS['timestamp'] = { site: false, step: (rt, a) => Math.round(Date.UTC(...a.map(v => Math.trunc(v))) / 1000) };
