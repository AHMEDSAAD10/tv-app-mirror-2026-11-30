// Site machinery: per-call-site state for functions like ta.sma/ta.rsi that
// must remember values across bars.
//
// A "site" is one syntactic call location in the script (e.g. each
// `ta.sma(close, 20)` has its own site). The runtime guarantees:
//   * first call on a new bar: checkpoint state (saved = copy), remember
//     buffer lengths (savedLen);
//   * re-entry on the same bar (loop iteration, or a rolled-back realtime
//     tick): restore state from the checkpoint and truncate buffers;
//   * rollback (new tick on the forming bar): restore every site that
//     advanced during the discarded execution.
// This reproduces TradingView's per-bar commit/rollback execution model.

import { copyTags } from './matrix.js';

export class Buf {
  constructor(cap = 64) {
    this.a = new Float64Array(Math.max(8, cap));
    this.n = 0;
    this.savedLen = 0;
  }
  _ensure(m) {
    if (m <= this.a.length) return;
    let c = Math.max(8, this.a.length * 2); // see NumBuf._ensure
    while (c < m) c *= 2;
    const b = new Float64Array(c);
    b.set(this.a);
    this.a = b;
  }
  push(v) { this._ensure(this.n + 1); this.a[this.n++] = v; return v; }
  get(i) { return i >= 0 && i < this.n ? this.a[i] : NaN; }
  last(k = 0) { const j = this.n - 1 - k; return j >= 0 ? this.a[j] : NaN; }
  get length() { return this.n; }
  truncate(n) { if (n < this.n) this.n = n; }
}

// Deep-copy small state trees. Plain objects and class instances (RunWin
// etc.) are recreated with their prototype; Buf instances are shared (they
// are never copied, only truncated). Numbers/strings/bools as-is. A matrix
// or matrix.row()/col() vector keeps its non-enumerable shape tag.
export function copyState(v) {
  if (v === null || typeof v !== 'object' || v instanceof Buf) return v;
  if (Array.isArray(v)) return copyTags(v, v.slice());
  const o = Object.create(Object.getPrototypeOf(v));
  for (const k in v) o[k] = copyState(v[k]);
  return o;
}

export class Site {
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
}

// Running window with sum and NaN count: the workhorse behind
// sma/stdev/variance-style functions. push(v) then advance(len) then
// value(len) — advance drops the element that left a window of `len`
// elements (call after push). add(v) accounts for a value that the CALLER
// already pushed into the shared buffer (multi-window pattern).
export class RunWin {
  constructor(buf) { this.buf = buf || new Buf(); this.sum = 0; this.nan = 0; }
  push(v) {
    this.buf.push(v);
    if (Number.isNaN(v)) this.nan++; else this.sum += v;
  }
  add(v) {
    if (Number.isNaN(v)) this.nan++; else this.sum += v;
  }
  advance(len) {
    const n = this.buf.n;
    if (n > len) {
      const w = this.buf.get(n - len - 1);
      if (Number.isNaN(w)) this.nan--; else this.sum -= w;
    }
  }
  // mean of the last `len` values; NaN if the window is incomplete or
  // contains na.
  value(len) {
    const n = this.buf.n;
    if (n < len || this.nan > 0) return NaN;
    return this.sum / len;
  }
  hasFull(len) { return this.buf.n >= len && this.nan === 0; }
}
