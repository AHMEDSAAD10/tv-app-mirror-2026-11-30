// Bar series: the engine's view of market data. Time is Unix seconds (UTC).
// Bars are appended in strictly increasing time order; the last bar may be
// freely updated (a "tick" on the forming bar).
//
// Truncation only lowers the visible length: the bars cut away stay in the
// backing arrays as a "retained tail" (BarSeries.retained counts them), so
// ScriptRunner.truncate can re-advance over them.
//
// The tail is the continuation of the visible bars as they stood when each of
// them became final. Only the forming bar can still change, so the series
// keeps a copy of it (_base) and the tail stays usable while the forming bar
// still has those values: a tick storm that ends on the original bar keeps
// it, checkpoints included. The tail ends at a bar that is final and
// differs from that copy — a changed bar followed by the next one, a re-sent
// bar that differs from the retained one, or a changed forming bar cut below
// by a further truncate. Every such revision is reported to the runtime
// through takeRevision(), which drops the checkpoints taken over the old
// data. forwardLimit() is the last index a forward step can reach.
const SOURCE_FIELDS = {
  open: 'open', high: 'high', low: 'low', close: 'close',
  hl2: 'hl2', hlc3: 'hlc3', ohlc4: 'ohlc4', hlcc4: 'hlcc4', volume: 'volume',
};

export function sourceValueOf(name, bar) {
  switch (name) {
    case 'open': return bar.open;
    case 'high': return bar.high;
    case 'low': return bar.low;
    case 'close': return bar.close;
    case 'hl2': return (bar.high + bar.low) / 2;
    case 'hlc3': return (bar.high + bar.low + bar.close) / 3;
    case 'ohlc4': return (bar.open + bar.high + bar.low + bar.close) / 4;
    case 'hlcc4': return (bar.high + bar.low + 2 * bar.close) / 4;
    case 'volume': return bar.volume;
    default: throw new Error('Unknown source: ' + name);
  }
}
export const SOURCE_NAMES = Object.keys(SOURCE_FIELDS);

export class BarSeries {
  constructor(bars) {
    this.time = new Float64Array(0);
    this.open = new Float64Array(0);
    this.high = new Float64Array(0);
    this.low = new Float64Array(0);
    this.close = new Float64Array(0);
    this.volume = new Float64Array(0);
    this.n = 0;
    this._retained = 0;   // bars whose data in the backing arrays is trusted (>= n)
    this._base = null;    // the forming bar as it was when the tail behind it was valid
    this._revFrom = -1;   // lowest bar index revised since the runtime last looked
    if (bars) this.load(bars);
  }
  get length() { return this.n; }
  // number of bars the series still holds behind the visible ones
  get retained() { return this._retained; }

  load(bars) {
    const m = bars.length;
    this._alloc(m);
    for (let i = 0; i < m; i++) {
      const b = bars[i];
      this.time[i] = b.time; this.open[i] = b.open; this.high[i] = b.high;
      this.low[i] = b.low; this.close[i] = b.close;
      this.volume[i] = b.volume === undefined ? NaN : b.volume;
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
      const grow = old => {
        const b = new Float64Array(cap);
        if (old.length) b.set(old);
        return b;
      };
      this.time = grow(this.time); this.open = grow(this.open);
      this.high = grow(this.high); this.low = grow(this.low);
      this.close = grow(this.close); this.volume = grow(this.volume);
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
    // the bar that now becomes final: if it changed since it was the forming
    // bar, what was retained after it is not its continuation
    if (this._base && !sameStored(this, i - 1, this._base)) {
      if (i < this._retained) this._retained = i;
      this._noteRevision(i - 1);
    }
    // a re-sent bar that differs from the retained one ends the tail: what
    // followed the old bar is no longer this series' continuation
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
    if (this.n === 0) throw new Error('updateBar: series is empty');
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
    if (this.n === 0) { this.appendBar(b); return 'append'; }
    const t = b.time, last = this.time[this.n - 1];
    if (t > last) { this.appendBar(b); return 'append'; }
    if (t === last) { this.updateBar(b); return 'update'; }
    return 'stale'; // older than the last bar: ignore
  }

  _write(i, b) {
    this.time[i] = b.time; this.open[i] = b.open; this.high[i] = b.high;
    this.low[i] = b.low; this.close[i] = b.close;
    this.volume[i] = b.volume === undefined ? NaN : b.volume;
  }

  barAt(i) {
    if (i < 0 || i >= this.n) return null;
    return {
      time: this.time[i], open: this.open[i], high: this.high[i],
      low: this.low[i], close: this.close[i], volume: this.volume[i],
    };
  }
  lastBar() { return this.barAt(this.n - 1); }

  // Source accessor: `src('close', i, k)` = close of bar (i-k), NaN-safe.
  src(name, i, offset = 0) {
    const j = i - offset;
    if (j < 0 || j >= this.n) return NaN;
    const b = j;
    switch (name) {
      case 'open': return this.open[b];
      case 'high': return this.high[b];
      case 'low': return this.low[b];
      case 'close': return this.close[b];
      case 'volume': return this.volume[b];
      case 'hl2': return (this.high[b] + this.low[b]) / 2;
      case 'hlc3': return (this.high[b] + this.low[b] + this.close[b]) / 3;
      case 'ohlc4': return (this.open[b] + this.high[b] + this.low[b] + this.close[b]) / 4;
      case 'hlcc4': return (this.high[b] + this.low[b] + 2 * this.close[b]) / 4;
      default: throw new Error('Unknown source: ' + name);
    }
  }

  truncate(n) {
    if (n >= this.n) return;
    const i = this.n - 1;
    // a forming bar that leaves the series changed is final as it stands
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
}

// field-wise equality of bar `b` with the bar stored at index i (volume is
// NaN in storage for "none"; an undefined field on `b` also stores as NaN)
function sameStored(bs, i, b) {
  return bs.time[i] === b.time && eq(bs.open[i], b.open) && eq(bs.high[i], b.high)
    && eq(bs.low[i], b.low) && eq(bs.close[i], b.close) && eq(bs.volume[i], b.volume);
}
function eq(x, y) {
  if (y === undefined) y = NaN;
  return x === y || (Number.isNaN(x) && Number.isNaN(y));
}

// Deterministic pseudo-random walk generator for tests and offline demos
// (same seed -> same bars, so results are reproducible everywhere).
export function randomWalk({ count = 500, seed = 42, start = 100, drift = 0, vol = 1, t0 = 1700000000, step = 3600 } = {}) {
  let s = seed >>> 0;
  const rand = () => { // xorshift32
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 0x100000000;
  };
  const bars = [];
  let price = start;
  for (let i = 0; i < count; i++) {
    const o = price;
    const h = o + vol * (0.3 + rand());
    const l = o - vol * (0.3 + rand());
    const c = l + (h - l) * rand();
    price = c + drift;
    bars.push({ time: t0 + i * step, open: o, high: Math.max(h, o, c), low: Math.min(l, o, c), close: c, volume: Math.round(1000 + 9000 * rand()) });
  }
  return bars;
}
