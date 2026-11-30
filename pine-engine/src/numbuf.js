// Growable Float64Array-backed series buffer.
// Index space = bar index. Reading an index beyond the written length
// returns NaN, which is the engine's representation of Pine's `na`.
export class NumBuf {
  constructor(cap = 256) {
    this.a = new Float64Array(Math.max(8, cap));
    this.n = 0;
  }
  get length() { return this.n; }
  _ensure(m) {
    if (m <= this.a.length) return;
    // never below the starting size: a prefix copy of an empty buffer has
    // length 0, and doubling 0 never reaches m
    let c = Math.max(8, this.a.length * 2);
    while (c < m) c *= 2;
    const b = new Float64Array(c);
    b.set(this.a);
    this.a = b;
  }
  push(v) { this._ensure(this.n + 1); this.a[this.n++] = v; return v; }
  // Write at an exact index; extends the length past `i` (holes become 0,
  // so always write sequentially).
  set(i, v) {
    if (i < 0) throw new Error('NumBuf.set: negative index');
    this._ensure(i + 1);
    this.a[i] = v !== null && typeof v === 'object' ? tokNum(v) : v;
    if (i >= this.n) this.n = i + 1;
  }
  get(i) { return i >= 0 && i < this.n ? this.a[i] : NaN; }
  last() { return this.n ? this.a[this.n - 1] : NaN; }
  truncate(n) { if (n < this.n) this.n = n; }
  // Write at index i, padding any skipped indices with NaN ("this bar was
  // never written"). Used by the expression/local history buffers and the
  // plot-family slots. The common sequential case (i <= n) is inlined —
  // this runs once per plot per bar (R15).
  setPad(i, v) {
    if (i < 0) throw new Error('NumBuf.setPad: negative index');
    if (i > this.n) {
      this._ensure(i + 1);
      for (let k = this.n; k < i; k++) this.a[k] = NaN;
      this.n = i;
    } else if (i >= this.a.length) {
      this._ensure(i + 1);
    }
    this.a[i] = v !== null && typeof v === 'object' ? tokNum(v) : v;
    if (i >= this.n) this.n = i + 1;
  }
  toArray() { return Array.from(this.a.subarray(0, this.n)); }
  subarray(from, to) { return this.a.subarray(from, Math.min(to === undefined ? this.n : to, this.n)); }
}

// History buffer for arbitrary values (numbers, strings, booleans, colors,
// arrays, na). Used for global-variable history where values are not
// guaranteed to be numbers. `get` returns NA_VALUE (undefined) for slots
// that were never committed.
export class ValBuf {
  constructor() { this.a = []; this.n = 0; }
  get length() { return this.n; }
  push(v) { this.a[this.n++] = v; return v; }
  set(i, v) {
    if (i < 0) throw new Error('ValBuf.set: negative index');
    this.a[i] = v;
    if (i >= this.n) this.n = i + 1;
  }
  get(i) { return i >= 0 && i < this.n ? this.a[i] : NA; }
  truncate(n) { if (n < this.n) this.n = n; }
  toArray() { return this.a.slice(0, this.n); }
}

// Sentinel for Pine `na`. Distinct from NaN so that `na` can be stored in
// ValBuf slots and recognized; numeric contexts treat it as NaN.
export const NA = Symbol('na');
export function isNa(v) { return v === NA || (typeof v === 'number' && Number.isNaN(v)); }
export function nz(v, repl = 0) { return isNa(v) ? repl : v; }

// Round 9 (R4.2): a fundamentals field token carries its value through
// Symbol.toPrimitive. Where a number is required — na/nz, the plot buffers —
// the token coerces to that number (na when the field is unset). The check is
// deliberately narrow: only an object that defines Symbol.toPrimitive (the
// tokens do; tuples, arrays, drawings, UDTs never do) is coerced, so no other
// value changes meaning on its way into a numeric buffer.
export function tokNum(v) {
  return v !== null && typeof v === 'object' && typeof v[Symbol.toPrimitive] === 'function' ? Number(v) : v;
}
