// Public API: compile a Pine script and run it over a BarSeries with live
// bar updates. This is the surface your app integrates with.

import { compile } from './compile.js';
import { ScriptRuntime } from './runtime.js';
import { BarSeries, randomWalk } from './bars.js';

export { compile } from './compile.js';
export { ScriptRuntime, parseRes } from './runtime.js';
export { BarSeries, randomWalk, sourceValueOf } from './bars.js';
export { IMPLS, CONSTS, METHODS } from './stdlib.js';
export { TA_IMPLS } from './ta.js';
export { lex } from './lexer.js';
export { parse } from './parser.js';
export { fromCssSafe } from './engine-helpers.js';
export { colorFromGradient, toCss as colorToCss, namedColor } from './colors.js';

// Run a compiled script against a bar series.
//
// const script = compile(source);
// const bars = new BarSeries(history);
// const runner = new ScriptRunner(script, { bars, inputs: { 'Length': 21 } });
// runner.applyBar(liveBar);          // append or update — incremental
// runner.outputs();                  // plots, shapes, hlines, fills, ...
//
export class ScriptRunner {
  constructor(compiled, opts = {}) {
    this.compiled = compiled;
    this.bars = opts.bars instanceof BarSeries ? opts.bars : new BarSeries(opts.bars || []);
    this.rt = new ScriptRuntime(compiled, {
      bars: this.bars,
      inputs: opts.inputs,
      config: opts.config,
      realtime: !!opts.realtime,
    });
    this.onChange = opts.onChange || null;
    this.lastProcessed = -1;
    this._initialRun();
  }

  _initialRun() {
    if (this.bars.length > 0) this._process(this.bars.length - 1, 'history');
  }

  setInputs(inputs) {
    this.rt.inputs = Object.assign(Object.create(null), inputs || {});
    this.rt.reset();
    this.lastProcessed = -1;
    if (this.bars.length > 0) this._process(this.bars.length - 1, 'inputs');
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
    if (this.bars.length > 0) this._process(this.bars.length - 1, 'history');
  }

  // Live update of the forming bar (a "tick"): recomputes ONE bar.
  onTick(bar) { this.bars.updateBar(bar); this._process(this.bars.length - 1, 'tick'); }

  // New bar arrives: appends and computes it (commits the previous).
  onBar(bar) { this.bars.appendBar(bar); this._process(this.bars.length - 1, 'bar'); }

  // Feed-style entry point: append or update by bar time.
  applyBar(bar) {
    const kind = this.bars.applyBar(bar);
    if (kind === 'stale') return 'stale';
    this._process(this.bars.length - 1, kind === 'append' ? 'bar' : 'tick');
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
      const held = `the series holds ${bs.length} bar(s)${bs.length ? ` (indexes 0..${bs.length - 1})` : ''}`;
      const why = bs.tailBlocked()
        ? ', and the bars cut away after it are no longer usable because the forming bar changed since the cut'
        : bs.forwardLimit() >= bs.length
          ? `, and bars up to index ${bs.forwardLimit()} can still be re-advanced with truncate(${bs.length}..${bs.forwardLimit()})`
          : '; nothing cut away is left to re-advance to';
      throw new Error(`truncate(${n}): cannot re-advance — ${held}${why}. `
        + 'truncate(n) cuts history after index n; to move forward over new bars use onBar()/applyBar(), or load a longer history with setHistory().');
    }
    if (n >= bs.length) {
      bs.reveal(n + 1);
      this._process(n, 'truncate');
      return;
    }
    bs.truncate(n + 1);
    if (bs.length === 0) {
      // in place while checkpoints further on must survive (see ScriptRuntime.rewind)
      if (this.rt.ckpts.length) this.rt.rewind(); else this.rt.reset();
      this.lastProcessed = -1;
      return;
    }
    this._process(bs.length - 1, 'truncate');
  }

  recalcAll() {
    this.rt.reset();
    this.lastProcessed = -1;
    if (this.bars.length > 0) this._process(this.bars.length - 1, 'recalc');
  }

  _process(i, mode) {
    if (this.rt.error) return;
    try {
      this.rt.execBar(i, mode === 'truncate');
    } catch (e) {
      // runtime error: the study stops, like TradingView does
      if (this.onChange) this.onChange(this, { mode: 'error', error: this.rt.error });
      return;
    }
    this.lastProcessed = i;
    const ev = {
      mode,
      index: i,
      from: mode === 'tick' || mode === 'bar' ? i : 0,
      realtime: mode === 'tick',
      confirmed: i < this.bars.length - 1,
    };
    if (this.onChange) this.onChange(this, ev);
  }

  // Live output objects (NumBuf-backed; call .toArray() to copy).
  outputs() { return this.rt.outputs; }
  outputsSnapshot() { return this.rt.outputsSnapshot(); }
  inputSpecs() { return this.rt.inputSpecList(); }
  error() { return this.rt.error; }
  runtime() { return this.rt; }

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
    if (typeof titleOrIndex === 'number') {
      const plots = this.rt.outputs.filter(o => o.kind === 'plot');
      return plots[titleOrIndex] ? plots[titleOrIndex].values : null;
    }
    for (const o of this.rt.outputs) {
      if (o.kind === 'plot' && (o.title === titleOrIndex || o.id === titleOrIndex)) return o.values;
    }
    return null;
  }
}
