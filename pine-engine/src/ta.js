// ta.* function implementations (TradingView-compatible formulas).
//
// Each impl: { argc, init?(args)->st, step(rt, site, args) -> value }
//   rt   : { i (bar index), bars (BarSeries), truthy(v) }
//   site : { st, buf(i) -> Buf } — state machinery in site.js
//   args : evaluated argument values for THIS call
//
// Conventions (matching TradingView):
//   * na is NaN; a window containing na yields na until it slides out.
//   * EMA/RMA seed with the SMA of the first `length` non-na values;
//     an na input freezes the recursion (na out, state kept).
//   * RSI/ATR/DMI use Wilder smoothing (RMA, alpha = 1/len).
//   * stdev/variance use the population formula by default (biased=true).

import { RunWin } from './site.js';

function intArg(v) {
  const n = typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n)) return NaN;
  return Math.trunc(n);
}

// ---- shared averaging machines (plain objects; copyState-safe) ----
// Recursive machines count only non-na values for the SMA seed.
function newAvg() { return { len: NaN, fcnt: 0, sum: 0, prev: NaN }; }
function recCalc(m, v, len, alpha) {
  if (len !== m.len) { m.len = len; m.fcnt = 0; m.sum = 0; m.prev = NaN; }
  if (Number.isNaN(v)) return NaN;
  m.fcnt++; m.sum += v;
  if (m.fcnt < len) return NaN;
  if (m.fcnt === len) { m.prev = m.sum / len; return m.prev; }
  m.prev = alpha * v + (1 - alpha) * m.prev;
  return m.prev;
}
const emaCalc = (m, v, len) => recCalc(m, v, len, 2 / (len + 1));
const rmaCalc = (m, v, len) => recCalc(m, v, len, 1 / len);

// RunWin-based window with dynamic length support. The window's Buf must
// be a SITE-managed buffer (site.buf(i)) so the rollback machinery
// truncates it with the rest of the state.
function winOf(site, i) {
  const key = 'w' + i;
  if (site.st[key] === undefined) site.st[key] = new RunWin(site.buf(i));
  return site.st[key];
}
function winPushAt(site, i, v, len) { return winStep(site, i, i, v, len); }

// Generalized window step: window `wi` over buffer `bi` (several windows can
// share one buffer — used by ta.ao/ta.uo). Semantics:
//   * v !== undefined: the value is NOT yet in the buffer — push it (pattern A)
//   * v === undefined: the caller already pushed the value into the buffer —
//     account for it without re-pushing (pattern B, shared buffer)
// On a length change the window is rebuilt from the buffer, which already
// reflects every value accounted so far.
function winStep(site, bi, wi, v, len) {
  const key = 'w' + wi;
  if (site.st[key] === undefined) site.st[key] = new RunWin(site.buf(bi));
  const w = site.st[key];
  const lenKey = 'len' + wi;
  if (site.st[lenKey] !== len) {
    site.st[lenKey] = len;
    w.sum = 0; w.nan = 0;
    const n = w.buf.n;
    for (let j = Math.max(0, n - len); j < n; j++) {
      const x = w.buf.get(j);
      if (Number.isNaN(x)) w.nan++; else w.sum += x;
    }
    if (v !== undefined) w.push(v);
  } else if (v !== undefined) {
    w.push(v);
  } else {
    w.add(w.buf.get(w.buf.n - 1));
  }
  w.advance(len);
  return w;
}

// Welford running mean/M2 over site buffer 0 with window removal — the
// stdev core shared by ta.bb/ta.bbw. State fields live in site.st.
function welford(s, v, len) {
  const b = s.buf(0);
  if (Number.isNaN(v)) s.st.nan = (s.st.nan || 0) + 1;
  else {
    s.st.n = (s.st.n || 0) + 1;
    const d = v - (s.st.mean || 0);
    s.st.mean = (s.st.mean || 0) + d / s.st.n;
    s.st.m2 = (s.st.m2 || 0) + d * (v - s.st.mean);
  }
  if (b.n > len) {
    const w = b.get(b.n - len - 1);
    if (Number.isNaN(w)) s.st.nan = Math.max(0, (s.st.nan || 0) - 1);
    else {
      const d = w - (s.st.mean || 0);
      s.st.n = Math.max(0, s.st.n - 1);
      s.st.mean = (s.st.mean || 0) - d / (s.st.n || 1);
      s.st.m2 = Math.max(0, (s.st.m2 || 0) - d * (w - (s.st.mean || 0)));
    }
  }
}
function welfordValue(s, len) {
  if ((s.st.nan || 0) > 0 || s.buf(0).n < len) return NaN;
  const variance = (s.st.m2 || 0) / len;
  return variance < 0 ? NaN : Math.sqrt(variance);
}

// Aroon component: 100 * (len - offsetOfExtreme) / len over the last
// len+1 values (the extreme includes the current bar)
function aroonOf(buf, len, wantMax) {
  const n = buf.n;
  const count = len + 1;
  if (n < count) return NaN;
  let best = NaN, bestOffset = 0, seen = false;
  for (let j = 0; j < count; j++) {
    const v = buf.get(n - 1 - j);
    if (Number.isNaN(v)) return NaN;
    if (!seen || (wantMax ? v > best : v < best)) { best = v; bestOffset = j; seen = true; }
  }
  return 100 * (len - bestOffset) / len;
}

// UTC bucket key for a pivot-point anchor period
function anchorBucket(anchor, t) {
  const a = String(anchor).toUpperCase();
  if (a === 'D' || a === '1D') return Math.floor(t / 86400);
  if (a === 'W' || a === '1W') return Math.floor((t + 345600) / 604800);
  const d = new Date(t * 1000);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
}

// true range of bar rt.i (handle_na: bar 0 uses high-low instead of na)
function trOf(rt, handleNa) {
  const b = rt.bars, i = rt.i;
  if (i === 0) return handleNa ? b.high[0] - b.low[0] : NaN;
  const pc = b.close[i - 1];
  return Math.max(b.high[i] - b.low[i], Math.abs(b.high[i] - pc), Math.abs(b.low[i] - pc));
}

// weighted MA over the last `len` values of buf (newest weight = len)
function wmaOf(buf, len) {
  const n = buf.n;
  if (n < len) return NaN;
  let num = 0;
  for (let j = 0; j < len; j++) {
    const v = buf.get(n - 1 - j); // j = bars back
    if (Number.isNaN(v)) return NaN;
    num += (len - j) * v;
  }
  return num / (len * (len + 1) / 2);
}

function extremeOf(buf, len, wantMax) {
  const n = buf.n;
  if (n < len) return NaN;
  let best = NaN, seen = false;
  for (let j = 0; j < len; j++) {
    const v = buf.get(n - 1 - j);
    if (Number.isNaN(v)) return NaN;
    if (!seen || (wantMax ? v > best : v < best)) { best = v; seen = true; }
  }
  return best;
}

// ---------------------------------------------------------------------------
export const TA_IMPLS = {
  'ta.sma': {
    argc: 2, init: () => ({}),
    step(rt, s, a) { const len = intArg(a[1]); if (!(len >= 1)) return NaN; return winPushAt(s, 0, a[0], len).value(len); },
  },
  'ta.ema': {
    argc: 2, init: () => newAvg(),
    step(rt, s, a) { const len = intArg(a[1]); if (!(len >= 1)) return NaN; return emaCalc(s.st, a[0], len); },
  },
  'ta.rma': {
    argc: 2, init: () => newAvg(),
    step(rt, s, a) { const len = intArg(a[1]); if (!(len >= 1)) return NaN; return rmaCalc(s.st, a[0], len); },
  },
  'ta.wma': {
    argc: 2,
    step(rt, s, a) { const len = intArg(a[1]); if (!(len >= 1)) return NaN; s.buf(0).push(a[0]); return wmaOf(s.buf(0), len); },
  },
  'ta.hma': {
    argc: 2,
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      s.buf(0).push(a[0]);
      const half = Math.max(1, Math.round(len / 2));
      const sqrtLen = Math.max(1, Math.round(Math.sqrt(len)));
      const wHalf = wmaOf(s.buf(0), half);
      const wFull = wmaOf(s.buf(0), len);
      const diff = Number.isNaN(wHalf) || Number.isNaN(wFull) ? NaN : 2 * wHalf - wFull;
      s.buf(1).push(diff);
      return wmaOf(s.buf(1), sqrtLen);
    },
  },
  'ta.vwma': {
    argc: 2, init: () => ({}),
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      const v = a[0], vol = rt.bars.volume[rt.i];
      winPushAt(s, 0, Number.isNaN(v) ? NaN : v * vol, len);
      winPushAt(s, 1, vol, len);
      const sv = winOf(s, 1).value(len);
      return Number.isNaN(sv) || sv === 0 ? NaN : winOf(s, 0).value(len) / sv;
    },
  },
  // Symmetrically weighted MA over 4 bars. "Symmetric" is literal: the
  // weights are 1,2,2,1 over /6, not a ramp of 1,2,3,4.
  'ta.swma': {
    argc: 1,
    step(rt, s, a) {
      s.buf(0).push(a[0]);
      const b = s.buf(0);
      if (b.n < 4) return NaN;
      const v3 = b.get(b.n - 4), v2 = b.get(b.n - 3), v1 = b.get(b.n - 2), v0 = b.get(b.n - 1);
      if (Number.isNaN(v3 + v2 + v1 + v0)) return NaN;
      return (v3 + 2 * v2 + 2 * v1 + v0) / 6;
    },
  },
  'ta.alma': {
    argc: 2, init: () => ({ key: '', w: null, denom: 1 }),
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      const offset = a.length > 2 && a[2] !== undefined ? a[2] : 0.85;
      const sigma = a.length > 3 && a[3] !== undefined ? a[3] : 6;
      const key = len + '|' + offset + '|' + sigma;
      if (s.st.key !== key) {
        const w = new Float64Array(len);
        const m = offset * (len - 1), sd = len / sigma;
        let denom = 0;
        for (let i = 0; i < len; i++) { w[i] = Math.exp(-((i - m) * (i - m)) / (2 * sd * sd)); denom += w[i]; }
        s.st.key = key; s.st.w = w; s.st.denom = denom || 1;
      }
      s.buf(0).push(a[0]);
      const b = s.buf(0);
      if (b.n < len) return NaN;
      let num = 0;
      for (let j = 0; j < len; j++) {
        const v = b.get(b.n - 1 - j); // j = bars back; weight i = len-1-j (newest = len-1)
        if (Number.isNaN(v)) return NaN;
        num += s.st.w[len - 1 - j] * v;
      }
      return num / s.st.denom;
    },
  },
  'ta.linreg': {
    argc: 2,
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      const off = a.length > 2 && a[2] !== undefined ? intArg(a[2]) : 0;
      s.buf(0).push(a[0]);
      const b = s.buf(0);
      if (b.n < len) return NaN;
      let sy = 0, sxy = 0, sx = 0, sxx = 0;
      for (let k = 0; k < len; k++) {
        const v = b.get(b.n - len + k);
        if (Number.isNaN(v)) return NaN;
        sy += v; sx += k; sxx += k * k; sxy += k * v;
      }
      const d = len * sxx - sx * sx;
      if (d === 0) return NaN;
      const slope = (len * sxy - sx * sy) / d;
      const intercept = (sy - slope * sx) / len;
      return intercept + slope * (len - 1 - off);
    },
  },
  'ta.rsi': {
    argc: 2, init: () => ({ sumG: 0, sumL: 0, cnt: 0, avgG: NaN, avgL: NaN }),
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      const b = s.buf(0);
      b.push(a[0]);
      const n = b.n;
      if (n < 2) return NaN;
      const prev = b.get(n - 2), v = b.get(n - 1);
      if (Number.isNaN(prev) || Number.isNaN(v)) return NaN;
      const ch = v - prev;
      const gain = Math.max(ch, 0), loss = Math.max(-ch, 0);
      if (s.st.cnt < len - 1) { s.st.sumG += gain; s.st.sumL += loss; s.st.cnt++; return NaN; }
      if (s.st.cnt === len - 1) {
        s.st.sumG += gain; s.st.sumL += loss; s.st.cnt++;
        s.st.avgG = s.st.sumG / len; s.st.avgL = s.st.sumL / len;
      } else {
        s.st.avgG = (s.st.avgG * (len - 1) + gain) / len;
        s.st.avgL = (s.st.avgL * (len - 1) + loss) / len;
      }
      if (s.st.avgL === 0) return 100;
      if (s.st.avgG === 0) return 0;
      return 100 - 100 / (1 + s.st.avgG / s.st.avgL);
    },
  },
  'ta.stoch': {
    argc: 4,
    step(rt, s, a) {
      const len = intArg(a[3]); if (!(len >= 1)) return NaN;
      s.buf(0).push(a[0]); s.buf(1).push(a[1]); s.buf(2).push(a[2]);
      const hh = extremeOf(s.buf(1), len, true);
      const ll = extremeOf(s.buf(2), len, false);
      if (Number.isNaN(hh) || Number.isNaN(ll) || Number.isNaN(a[0])) return NaN;
      return 100 * (a[0] - ll) / (hh - ll);
    },
  },
  // Classic definition: signal = EMA of the MACD line. (TradingView's
  // built-in MACD indicator defaults its signal smoothing to SMA — see
  // examples/macd.pine which exposes both.)
  'ta.macd': {
    argc: 4, init: () => ({ fast: newAvg(), slow: newAvg(), sig: newAvg() }),
    step(rt, s, a) {
      const fast = intArg(a[1]), slow = intArg(a[2]), sigLen = intArg(a[3]);
      if (!(fast >= 1 && slow >= 1 && sigLen >= 1)) return [NaN, NaN, NaN];
      const f = emaCalc(s.st.fast, a[0], fast);
      const m = emaCalc(s.st.slow, a[0], slow);
      const macd = Number.isNaN(m) || Number.isNaN(f) ? NaN : f - m;
      const signal = emaCalc(s.st.sig, macd, sigLen);
      return [macd, signal, Number.isNaN(macd) || Number.isNaN(signal) ? NaN : macd - signal];
    },
  },
  'ta.cci': {
    argc: 2, init: () => ({}),
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      const run = winPushAt(s, 0, a[0], len);
      const mean = run.value(len);
      if (Number.isNaN(mean)) return NaN;
      const b = run.buf;
      let dev = 0;
      for (let j = 0; j < len; j++) dev += Math.abs(b.get(b.n - 1 - j) - mean);
      dev /= len;
      return dev === 0 ? NaN : (a[0] - mean) / (0.015 * dev);
    },
  },
  'ta.mfi': {
    argc: 1, init: () => ({}),
    step(rt, s, a) {
      const len = intArg(a[0]); if (!(len >= 1)) return NaN;
      const bars = rt.bars, i = rt.i;
      const tp = (bars.high[i] + bars.low[i] + bars.close[i]) / 3;
      const b0 = s.buf(0);
      b0.push(tp);
      const n = b0.n;
      const vol = Number.isNaN(bars.volume[i]) ? 0 : bars.volume[i];
      const mf = tp * vol;
      let posF = 0, negF = 0;
      if (n >= 2) {
        const prev = b0.get(n - 2);
        if (!Number.isNaN(prev) && !Number.isNaN(tp)) {
          if (tp > prev) posF = mf; else if (tp < prev) negF = mf;
        }
      }
      const pos = winPushAt(s, 1, posF, len);
      const neg = winPushAt(s, 2, negF, len);
      if (pos.buf.n < len) return NaN;
      const p = pos.sum, q = neg.sum;
      if (q === 0) return p === 0 ? NaN : 100;
      return 100 - 100 / (1 + p / q);
    },
  },
  'ta.atr': {
    argc: 1, init: () => newAvg(),
    step(rt, s, a) {
      const len = intArg(a[0]); if (!(len >= 1)) return NaN;
      return rmaCalc(s.st, trOf(rt, true), len);
    },
  },
  // handle_na optional: the bare/zero-arg form (ta.tr used as a variable,
  // R6) uses the previous close on bar 0 — high - low — like TradingView's
  // `ta.tr` variable. Registered in VAR_STYLE_FNS so `ta.tr` without
  // parentheses works; `ta.tr(true/false)` keeps the explicit form.
  'ta.tr': {
    argc: 0,
    step(rt, s, a) {
      const handleNa = a.length > 0 && a[0] !== undefined ? a[0] !== false : true;
      return trOf(rt, handleNa);
    },
  },
  'ta.stdev': stdevImpl(false),
  'ta.variance': stdevImpl(true),
  'ta.dev': {
    argc: 2, init: () => ({}),
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      const run = winPushAt(s, 0, a[0], len);
      const mean = run.value(len);
      if (Number.isNaN(mean)) return NaN;
      const b = run.buf;
      let dev = 0;
      for (let j = 0; j < len; j++) dev += Math.abs(b.get(b.n - 1 - j) - mean);
      return dev / len;
    },
  },
  'ta.correlation': {
    argc: 3, init: () => ({ sx: 0, sy: 0, sxy: 0, sxx: 0, syy: 0, nanX: 0, nanY: 0 }),
    step(rt, s, a) {
      const len = intArg(a[2]); if (!(len >= 1)) return NaN;
      const x = a[0], y = a[1];
      s.buf(0).push(x); s.buf(1).push(y);
      const nx = s.buf(0).n;
      if (Number.isNaN(x)) s.st.nanX++;
      else {
        s.st.sx += x; s.st.sxx += x * x;
        if (!Number.isNaN(y)) { s.st.sy += y; s.st.syy += y * y; s.st.sxy += x * y; }
      }
      if (Number.isNaN(y)) s.st.nanY++;
      if (nx > len) {
        const wx = s.buf(0).get(nx - len - 1), wy = s.buf(1).get(nx - len - 1);
        if (Number.isNaN(wx)) s.st.nanX--; else { s.st.sx -= wx; s.st.sxx -= wx * wx; }
        if (Number.isNaN(wy)) s.st.nanY--; else { s.st.sy -= wy; s.st.syy -= wy * wy; }
        if (!Number.isNaN(wx) && !Number.isNaN(wy)) s.st.sxy -= wx * wy;
      }
      if (nx < len || s.st.nanX > 0 || s.st.nanY > 0) return NaN;
      const d = len * s.st.sxx - s.st.sx * s.st.sx;
      const e = len * s.st.syy - s.st.sy * s.st.sy;
      if (d <= 0 || e <= 0) return NaN;
      const c = len * s.st.sxy - s.st.sx * s.st.sy;
      return c / Math.sqrt(d * e);
    },
  },
  'ta.sar': {
    argc: 0, init: () => ({ trend: 0, sar: NaN, ep: NaN, af: NaN }),
    step(rt, s, a) {
      const start = +a[0] || 0.02, inc = +a[1] || 0.02, max = +a[2] || 0.2;
      const bars = rt.bars, i = rt.i;
      const h = bars.high[i], l = bars.low[i], c = bars.close[i];
      const st = s.st;
      if (st.trend === 0) {
        st.trend = c >= bars.open[i] ? 1 : -1;
        st.sar = st.trend === 1 ? l : h;
        st.ep = st.trend === 1 ? h : l;
        st.af = start;
        return st.sar;
      }
      let sar = st.sar + st.af * (st.ep - st.sar);
      if (st.trend === 1) {
        if (i >= 2) sar = Math.max(sar, Math.min(bars.low[i - 1], bars.low[i - 2]));
        else if (i === 1) sar = Math.max(sar, bars.low[0]);
        if (l < sar) { // flip to downtrend; dot stays outside the bar
          st.trend = -1; st.sar = Math.max(st.ep, h); st.ep = l; st.af = start;
          return st.sar;
        }
        st.sar = sar;
        if (h > st.ep) { st.ep = h; st.af = Math.min(st.af + inc, max); }
      } else {
        if (i >= 2) sar = Math.min(sar, Math.max(bars.high[i - 1], bars.high[i - 2]));
        else if (i === 1) sar = Math.min(sar, bars.high[0]);
        if (h > sar) { // flip to uptrend; dot stays outside the bar
          st.trend = 1; st.sar = Math.min(st.ep, l); st.ep = h; st.af = start;
          return st.sar;
        }
        st.sar = sar;
        if (l < st.ep) { st.ep = l; st.af = Math.min(st.af + inc, max); }
      }
      return st.sar;
    },
  },
  // TradingView built-in formula (public source): bands ratchet while the
  // trend holds; trend flips when close crosses the opposite previous band.
  'ta.supertrend': {
    argc: 0, init: () => ({ atr: newAvg(), up: [], dn: [], trend: 1 }),
    step(rt, s, a) {
      const factor = +a[0] || 3, atrLen = intArg(a[1]) || 10;
      const bars = rt.bars, i = rt.i;
      const atr = rmaCalc(s.st.atr, trOf(rt, true), atrLen);
      const src = (bars.high[i] + bars.low[i]) / 2;
      if (Number.isNaN(atr)) {
        s.st.up.push(NaN); s.st.dn.push(NaN);
        return [NaN, s.st.trend];
      }
      const up = src - factor * atr, dn = src + factor * atr;
      const n = s.st.up.length + 1;
      const upPrev = n >= 2 ? s.st.up[n - 2] : NaN;
      const dnPrev = n >= 2 ? s.st.dn[n - 2] : NaN;
      const up1 = Number.isNaN(upPrev) ? up : upPrev;
      const dn1 = Number.isNaN(dnPrev) ? dn : dnPrev;
      const prevClose = i >= 1 ? bars.close[i - 1] : NaN;
      const upNew = !Number.isNaN(prevClose) && prevClose > up1 ? Math.max(up, up1) : up;
      const dnNew = !Number.isNaN(prevClose) && prevClose < dn1 ? Math.min(dn, dn1) : dn;
      let trend = s.st.trend;
      if (trend === -1 && bars.close[i] > dn1) trend = 1;
      else if (trend === 1 && bars.close[i] < up1) trend = -1;
      s.st.trend = trend;
      s.st.up.push(upNew); s.st.dn.push(dnNew);
      return [trend === 1 ? upNew : dnNew, trend];
    },
  },
  // Wilder DMI: DI+/DI- smoothed with RMA; ADX = RMA of DX.
  'ta.dmi': {
    argc: 2, init: () => ({ tr: newAvg(), pdm: newAvg(), ndm: newAvg(), adx: newAvg() }),
    step(rt, s, a) {
      const diLen = intArg(a[0]), adxLen = intArg(a[1]);
      if (!(diLen >= 1 && adxLen >= 1)) return [NaN, NaN, NaN];
      const bars = rt.bars, i = rt.i;
      let tr, pdm, ndm;
      if (i === 0) { tr = bars.high[0] - bars.low[0]; pdm = 0; ndm = 0; }
      else {
        const th = bars.high[i] - bars.high[i - 1];
        const tl = bars.low[i - 1] - bars.low[i];
        pdm = th > tl && th > 0 ? th : 0;
        ndm = tl > th && tl > 0 ? tl : 0;
        tr = trOf(rt, true);
      }
      const trS = rmaCalc(s.st.tr, tr, diLen);
      const pS = rmaCalc(s.st.pdm, pdm, diLen);
      const nS = rmaCalc(s.st.ndm, ndm, diLen);
      if (Number.isNaN(trS) || Number.isNaN(pS) || Number.isNaN(nS) || trS === 0) return [NaN, NaN, NaN];
      const dip = 100 * pS / trS, dim = 100 * nS / trS;
      const sum = dip + dim;
      const dx = sum === 0 ? 0 : 100 * Math.abs(dip - dim) / sum;
      const adx = rmaCalc(s.st.adx, dx, adxLen);
      return [dip, dim, adx];
    },
  },
  'ta.crossover': crossImpl(true),
  'ta.crossunder': crossImpl(false),
  'ta.cross': {
    argc: 2,
    step(rt, s, a) {
      s.buf(0).push(a[0]); s.buf(1).push(a[1]);
      const n = s.buf(0).n;
      if (n < 2) return false;
      return crossUp(s.buf(0), s.buf(1)) || crossDown(s.buf(0), s.buf(1));
    },
  },
  'ta.change': {
    // length is optional (defaults 1) — the 1-arg form is the common one (R2)
    argc: 1,
    step(rt, s, a) {
      const len = a.length > 1 && a[1] !== undefined ? intArg(a[1]) : 1;
      if (!(len >= 1)) return NaN;
      s.buf(0).push(a[0]);
      const n = s.buf(0).n;
      const prev = s.buf(0).get(n - 1 - len);
      return Number.isNaN(a[0]) || Number.isNaN(prev) ? NaN : a[0] - prev;
    },
  },
  'ta.mom': {
    argc: 1,
    step(rt, s, a) { return TA_IMPLS['ta.change'].step(rt, s, a); },
  },
  'ta.roc': {
    argc: 2,
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      s.buf(0).push(a[0]);
      const n = s.buf(0).n;
      const prev = s.buf(0).get(n - 1 - len);
      if (Number.isNaN(a[0]) || Number.isNaN(prev) || prev === 0) return NaN;
      return 100 * (a[0] - prev) / prev;
    },
  },
  'ta.highest': extremeImpl(true, false),
  'ta.lowest': extremeImpl(false, false),
  'ta.highestbars': extremeImpl(true, true),
  'ta.lowestbars': extremeImpl(false, true),
  'ta.range': {
    argc: 2,
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      s.buf(0).push(a[0]);
      const hi = extremeOf(s.buf(0), len, true);
      const lo = extremeOf(s.buf(0), len, false);
      return Number.isNaN(hi) || Number.isNaN(lo) ? NaN : hi - lo;
    },
  },
  'ta.median': {
    argc: 2,
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 2)) return NaN;
      s.buf(0).push(a[0]);
      const b = s.buf(0);
      if (b.n < len) return NaN;
      const w = [];
      for (let j = 0; j < len; j++) {
        const v = b.get(b.n - 1 - j);
        if (Number.isNaN(v)) return NaN;
        w.push(v);
      }
      w.sort((x, y) => x - y);
      return len % 2 ? w[(len - 1) / 2] : (w[len / 2 - 1] + w[len / 2]) / 2;
    },
  },
  'ta.barssince': {
    argc: 1, init: () => ({ last: -1 }),
    step(rt, s, a) {
      if (rt.truthy(a[0])) { s.st.last = rt.i; return 0; }
      return s.st.last < 0 ? NaN : rt.i - s.st.last;
    },
  },
  'ta.valuewhen': {
    argc: 2, init: () => ({ count: 0 }),
    step(rt, s, a) {
      const occ = a.length > 2 && a[2] !== undefined ? intArg(a[2]) : 0;
      if (rt.truthy(a[0])) { s.buf(0).push(a[1]); s.st.count++; }
      if (occ < 0) return NaN;
      const idx = s.st.count - 1 - occ;
      return idx >= 0 && idx < s.buf(0).n ? s.buf(0).get(idx) : NaN;
    },
  },
  'ta.cum': {
    argc: 1, init: () => ({ total: 0 }),
    step(rt, s, a) { if (typeof a[0] === 'number' && !Number.isNaN(a[0])) s.st.total += a[0]; return s.st.total; },
  },
  'ta.vwap': {
    argc: 1, init: () => ({ pv: 0, vol: 0 }),
    step(rt, s, a) {
      const vol = rt.bars.volume[rt.i];
      if (typeof a[0] === 'number' && !Number.isNaN(a[0]) && !Number.isNaN(vol)) { s.st.pv += a[0] * vol; s.st.vol += vol; }
      return s.st.vol > 0 ? s.st.pv / s.st.vol : NaN;
    },
  },
  'ta.rising': risingFallingImpl(true),
  'ta.falling': risingFallingImpl(false),
  'ta.pivothigh': pivotImpl(true),
  'ta.pivotlow': pivotImpl(false),
  'ta.percentrank': {
    argc: 2,
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      s.buf(0).push(a[0]);
      const b = s.buf(0);
      if (b.n <= len || Number.isNaN(a[0])) return NaN;
      let cnt = 0;
      for (let j = 1; j <= len; j++) {
        const v = b.get(b.n - 1 - j);
        if (Number.isNaN(v)) return NaN;
        if (v <= a[0]) cnt++;
      }
      return 100 * cnt / len;
    },
  },
  'ta.fixnan': {
    argc: 1, init: () => ({ has: false, last: NaN }),
    step(rt, s, a) {
      if (typeof a[0] === 'number' && !Number.isNaN(a[0])) { s.st.has = true; s.st.last = a[0]; return a[0]; }
      return s.st.has ? s.st.last : NaN;
    },
  },

  // ---- D2.2 additions ----
  // Bollinger Bands: [middle, upper, lower] = sma ± mult * stdev (population)
  'ta.bb': {
    argc: 2, init: () => ({ m2: 0, mean: 0, nan: 0, n: 0 }),
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return [NaN, NaN, NaN];
      const mult = a.length > 2 && a[2] !== undefined ? +a[2] : 2;
      const w = winPushAt(s, 0, a[0], len);
      welford(s, a[0], len);
      const mid = w.value(len);
      const dev = welfordValue(s, len);
      if (Number.isNaN(mid) || Number.isNaN(dev)) return [NaN, NaN, NaN];
      return [mid, mid + mult * dev, mid - mult * dev];
    },
  },
  'ta.bbw': {
    argc: 2, init: () => ({ m2: 0, mean: 0, nan: 0, n: 0 }),
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      const mult = a.length > 2 && a[2] !== undefined ? +a[2] : 2;
      const w = winPushAt(s, 0, a[0], len);
      welford(s, a[0], len);
      const mid = w.value(len);
      const dev = welfordValue(s, len);
      if (Number.isNaN(mid) || Number.isNaN(dev) || mid === 0) return NaN;
      return (2 * mult * dev) / mid;
    },
  },
  // Keltner Channels (TradingView built-in structure):
  // [basis, upper, lower] = ema(hlc3) ± mult * ema(tr)
  'ta.kc': {
    argc: 1, init: () => ({ basis: newAvg(), range: newAvg() }),
    step(rt, s, a) {
      const len = intArg(a[0]); if (!(len >= 1)) return [NaN, NaN, NaN];
      const mult = a.length > 1 && a[1] !== undefined ? +a[1] : 2;
      const b = rt.bars, i = rt.i;
      const hlc3 = (b.high[i] + b.low[i] + b.close[i]) / 3;
      const basis = emaCalc(s.st.basis, hlc3, len);
      const range = emaCalc(s.st.range, trOf(rt, true), len);
      if (Number.isNaN(basis) || Number.isNaN(range)) return [NaN, NaN, NaN];
      return [basis, basis + mult * range, basis - mult * range];
    },
  },
  'ta.kcw': {
    argc: 1, init: () => ({ basis: newAvg(), range: newAvg() }),
    step(rt, s, a) {
      const len = intArg(a[0]); if (!(len >= 1)) return NaN;
      const mult = a.length > 1 && a[1] !== undefined ? +a[1] : 2;
      const b = rt.bars, i = rt.i;
      const hlc3 = (b.high[i] + b.low[i] + b.close[i]) / 3;
      const basis = emaCalc(s.st.basis, hlc3, len);
      const range = emaCalc(s.st.range, trOf(rt, true), len);
      if (Number.isNaN(basis) || Number.isNaN(range) || basis === 0) return NaN;
      return (2 * mult * range) / basis;
    },
  },
  // Donchian Channels: [upper, lower, middle] over high/low windows
  'ta.dc': {
    argc: 1,
    step(rt, s, a) {
      const len = intArg(a[0]); if (!(len >= 1)) return [NaN, NaN, NaN];
      const b = rt.bars, i = rt.i;
      s.buf(0).push(b.high[i]);
      s.buf(1).push(b.low[i]);
      const up = extremeOf(s.buf(0), len, true);
      const lo = extremeOf(s.buf(1), len, false);
      if (Number.isNaN(up) || Number.isNaN(lo)) return [NaN, NaN, NaN];
      return [up, lo, (up + lo) / 2];
    },
  },
  // On-Balance Volume: cumulative signed volume
  'ta.obv': {
    argc: 1, init: () => ({ total: 0, prevClose: NaN }),
    step(rt, s, a) {
      const b = rt.bars, i = rt.i;
      const vol = Number.isNaN(b.volume[i]) ? 0 : b.volume[i];
      if (i === 0 || Number.isNaN(s.st.prevClose)) { s.st.total += 0; }
      else if (b.close[i] > s.st.prevClose) s.st.total += vol;
      else if (b.close[i] < s.st.prevClose) s.st.total -= vol;
      s.st.prevClose = b.close[i];
      return s.st.total;
    },
  },
  // Price Volume Trend: cumulative (close/close[1] - 1) * volume
  'ta.pvt': {
    argc: 1, init: () => ({ total: 0, prevClose: NaN }),
    step(rt, s, a) {
      const b = rt.bars, i = rt.i;
      const vol = Number.isNaN(b.volume[i]) ? 0 : b.volume[i];
      if (i > 0 && !Number.isNaN(s.st.prevClose) && s.st.prevClose !== 0) {
        s.st.total += ((b.close[i] - s.st.prevClose) / s.st.prevClose) * vol;
      }
      s.st.prevClose = b.close[i];
      return s.st.total;
    },
  },
  // Williams %R: -100 * (hh - close) / (hh - ll)
  'ta.wpr': {
    argc: 1,
    step(rt, s, a) {
      const len = intArg(a[0]); if (!(len >= 1)) return NaN;
      const b = rt.bars, i = rt.i;
      s.buf(0).push(b.high[i]);
      s.buf(1).push(b.low[i]);
      const hh = extremeOf(s.buf(0), len, true);
      const ll = extremeOf(s.buf(1), len, false);
      if (Number.isNaN(hh) || Number.isNaN(ll) || hh === ll) return NaN;
      return -100 * (hh - b.close[i]) / (hh - ll);
    },
  },
  // Awesome Oscillator: sma(hl2, fast) - sma(hl2, slow)
  'ta.ao': {
    argc: 0,
    step(rt, s, a) {
      const fast = a.length > 0 && a[0] !== undefined ? intArg(a[0]) : 5;
      const slow = a.length > 1 && a[1] !== undefined ? intArg(a[1]) : 34;
      if (!(fast >= 1 && slow >= 1)) return NaN;
      const b = rt.bars, i = rt.i;
      const hl2 = (b.high[i] + b.low[i]) / 2;
      s.buf(0).push(hl2);
      const wf = winStep(s, 0, 1, undefined, fast);
      const ws = winStep(s, 0, 2, undefined, slow);
      const f = wf.value(fast), sl = ws.value(slow);
      return Number.isNaN(f) || Number.isNaN(sl) ? NaN : f - sl;
    },
  },
  // Chande Momentum Oscillator: 100 * (upSum - downSum) / (upSum + downSum)
  'ta.cmo': {
    argc: 1, init: () => ({ prev: NaN }),
    step(rt, s, a) {
      const len = intArg(a[0]); if (!(len >= 1)) return NaN;
      const c = rt.bars.close[rt.i];
      let up = NaN, dn = NaN;
      if (!Number.isNaN(s.st.prev)) {
        const ch = c - s.st.prev;
        up = Math.max(ch, 0);
        dn = Math.max(-ch, 0);
      }
      s.st.prev = c;
      const wu = winStep(s, 0, 1, Number.isNaN(up) ? 0 : up, len);
      const wd = winStep(s, 1, 2, Number.isNaN(dn) ? 0 : dn, len);
      if (wu.buf.n < len) return NaN;
      const u = wu.sum, d = wd.sum;
      return u + d === 0 ? 0 : 100 * (u - d) / (u + d);
    },
  },
  // True Strength Index. Pine's signature is ta.tsi(source, shortlen, longlen)
  // and the formula smooths with the LONG EMA first, then the short one:
  //   100 * ema(ema(mom, long), short) / ema(ema(|mom|, long), short)
  // The engine's older positional form ta.tsi(long, short) — no source — keeps
  // its short-then-long nesting so existing scripts and tests are unchanged.
  'ta.tsi': {
    argc: 0, init: () => ({ prev: NaN, m1: newAvg(), m2: newAvg(), a1: newAvg(), a2: newAvg() }),
    step(rt, s, a) {
      const pine = a.length >= 3;
      const src = pine ? a[0] : rt.bars.close[rt.i];
      const short = pine ? intArg(a[1]) : (a.length >= 2 ? intArg(a[1]) : 13);
      const long = pine ? intArg(a[2]) : (a.length >= 1 ? intArg(a[0]) : 25);
      if (!(long >= 1 && short >= 1)) return NaN;
      let mom = NaN;
      if (!Number.isNaN(s.st.prev) && !Number.isNaN(src)) mom = src - s.st.prev;
      s.st.prev = src;
      const mAbs = Number.isNaN(mom) ? NaN : Math.abs(mom);
      let n, d;
      if (pine) {
        const e1 = emaCalc(s.st.m1, mom, long);
        const e2 = emaCalc(s.st.a1, mAbs, long);
        n = emaCalc(s.st.m2, e1, short);
        d = emaCalc(s.st.a2, e2, short);
      } else {
        const e1 = emaCalc(s.st.m1, mom, short);
        const e2 = emaCalc(s.st.a1, mAbs, short);
        n = emaCalc(s.st.m2, e1, long);
        d = emaCalc(s.st.a2, e2, long);
      }
      return Number.isNaN(n) || Number.isNaN(d) || d === 0 ? NaN : 100 * n / d;
    },
  },
  // Ultimate Oscillator: 100 * (4*avg7 + 2*avg14 + avg28) / 7 over buy-pressure
  'ta.uo': {
    argc: 0,
    step(rt, s, a) {
      const l1 = a.length > 0 && a[0] !== undefined ? intArg(a[0]) : 7;
      const l2 = a.length > 1 && a[1] !== undefined ? intArg(a[1]) : 14;
      const l3 = a.length > 2 && a[2] !== undefined ? intArg(a[2]) : 28;
      if (!(l1 >= 1 && l2 >= 1 && l3 >= 1)) return NaN;
      const b = rt.bars, i = rt.i;
      const pc = i > 0 ? b.close[i - 1] : b.close[i];
      const bp = b.close[i] - Math.min(b.low[i], pc);
      const tr = Math.max(b.high[i] - b.low[i], Math.abs(b.high[i] - pc), Math.abs(b.low[i] - pc));
      s.buf(0).push(bp);
      s.buf(1).push(tr);
      const w1 = winStep(s, 0, 1, undefined, l1);
      const w2 = winStep(s, 0, 2, undefined, l2);
      const w3 = winStep(s, 0, 3, undefined, l3);
      const t1 = winStep(s, 1, 4, undefined, l1);
      const t2 = winStep(s, 1, 5, undefined, l2);
      const t3 = winStep(s, 1, 6, undefined, l3);
      if (t3.buf.n < l3) return NaN;
      const d1 = t1.sum, d2 = t2.sum, d3 = t3.sum;
      if (d1 === 0 || d2 === 0 || d3 === 0) return 50;
      return 100 * (4 * (w1.sum / d1) + 2 * (w2.sum / d2) + (w3.sum / d3)) / 7;
    },
  },
  // Center of Gravity: -sum(src * (i+1)) / sum(src), i counted oldest→newest
  'ta.cog': {
    argc: 2,
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      s.buf(0).push(a[0]);
      const b = s.buf(0);
      if (b.n < len) return NaN;
      let num = 0, den = 0;
      for (let j = 0; j < len; j++) {
        const v = b.get(b.n - len + j);
        if (Number.isNaN(v)) return NaN;
        num += v * (j + 1);
        den += v;
      }
      return den === 0 ? NaN : -num / den;
    },
  },
  // Most frequent value in the window (exact counting; TV bins values —
  // a documented deviation, deterministic here)
  'ta.mode': {
    argc: 2,
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 2)) return NaN;
      s.buf(0).push(a[0]);
      const b = s.buf(0);
      if (b.n < len) return NaN;
      const w = [];
      for (let j = 0; j < len; j++) {
        const v = b.get(b.n - 1 - j);
        if (Number.isNaN(v)) return NaN;
        w.push(v);
      }
      w.sort((x, y) => x - y);
      let best = NaN, bestCount = 0, cur = w[0], curCount = 0;
      for (const v of w) {
        if (v === cur) curCount++;
        else { cur = v; curCount = 1; }
        if (curCount > bestCount) { bestCount = curCount; best = cur; }
      }
      return best;
    },
  },
  'ta.percentile_linear_interpolation': {
    argc: 3,
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      const pct = +a[2];
      if (!(pct >= 0 && pct <= 100)) return NaN;
      s.buf(0).push(a[0]);
      const b = s.buf(0);
      if (b.n < len) return NaN;
      const w = [];
      for (let j = 0; j < len; j++) {
        const v = b.get(b.n - 1 - j);
        if (Number.isNaN(v)) return NaN;
        w.push(v);
      }
      w.sort((x, y) => x - y);
      const rank = (pct / 100) * (len - 1);
      const lo = Math.floor(rank), hi = Math.ceil(rank);
      return w[lo] + (w[hi] - w[lo]) * (rank - lo);
    },
  },
  'ta.percentile_nearest_rank': {
    argc: 3,
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      const pct = +a[2];
      if (!(pct >= 0 && pct <= 100)) return NaN;
      s.buf(0).push(a[0]);
      const b = s.buf(0);
      if (b.n < len) return NaN;
      const w = [];
      for (let j = 0; j < len; j++) {
        const v = b.get(b.n - 1 - j);
        if (Number.isNaN(v)) return NaN;
        w.push(v);
      }
      w.sort((x, y) => x - y);
      const idx = Math.min(len - 1, Math.max(0, Math.ceil((pct / 100) * len) - 1));
      return w[idx];
    },
  },
  'ta.min': extremeImpl(false, false),
  'ta.max': extremeImpl(true, false),
  'ta.sum': {
    argc: 2,
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      const w = winPushAt(s, 0, a[0], len);
      return w.nan > 0 || w.buf.n < len ? NaN : w.sum; // the raw window SUM
    },
  },
  // Aroon: [up, down] = 100 * (len - barsSinceExtreme) / len
  'ta.aroon': {
    argc: 1,
    step(rt, s, a) {
      const len = intArg(a[0]); if (!(len >= 1)) return [NaN, NaN];
      const b = rt.bars, i = rt.i;
      s.buf(0).push(b.high[i]);
      s.buf(1).push(b.low[i]);
      const up = aroonOf(s.buf(0), len, true);
      const dn = aroonOf(s.buf(1), len, false);
      return [up, dn];
    },
  },
  // Pivot point levels from the PREVIOUS anchor period's H/L/C:
  // [pp, r1, s1, r2, s2, r3, s3]. Anchor: "D"/"W"/"M" (UTC buckets).
  'ta.pivot_point_levels': {
    argc: 0, init: () => ({ bucket: null, h: NaN, l: NaN, c: NaN, pH: NaN, pL: NaN, pC: NaN, prev: null }),
    step(rt, s, a) {
      const type = a.length > 0 && a[0] !== undefined ? String(a[0]) : 'traditional';
      // v6 form: anchor is a bool (true = anchored to completed periods);
      // the bucket length comes from the current series' resolution.
      // v5 form: anchor is a timeframe string ("D"/"W"/"M").
      let anchor = a.length > 1 && a[1] !== undefined ? a[1] : 'D';
      const developing = a.length > 2 && (a[2] === true || a[2] === 'true');
      if (typeof anchor === 'boolean' || anchor === 'true' || anchor === 'false') {
        anchor = rt.config.resolution;
      }
      const b = rt.bars, i = rt.i;
      const bucket = anchorBucket(anchor, b.time[i]);
      if (s.st.bucket === null) {
        s.st.bucket = bucket;
        s.st.h = b.high[i]; s.st.l = b.low[i]; s.st.c = b.close[i];
        return [NaN, NaN, NaN, NaN, NaN, NaN, NaN];
      }
      if (bucket !== s.st.bucket) {
        s.st.pH = s.st.h; s.st.pL = s.st.l; s.st.pC = s.st.c;
        s.st.bucket = bucket;
        s.st.h = b.high[i]; s.st.l = b.low[i]; s.st.c = b.close[i];
      } else {
        s.st.h = Math.max(s.st.h, b.high[i]);
        s.st.l = Math.min(s.st.l, b.low[i]);
        s.st.c = b.close[i];
      }
      // developing=true: levels of the CURRENT (forming) period so far
      const useDev = developing && !Number.isNaN(s.st.h);
      if (!useDev && (Number.isNaN(s.st.pH) || Number.isNaN(s.st.pL) || Number.isNaN(s.st.pC))) {
        return [NaN, NaN, NaN, NaN, NaN, NaN, NaN];
      }
      const h = useDev ? s.st.h : s.st.pH, l = useDev ? s.st.l : s.st.pL, c = useDev ? s.st.c : s.st.pC;
      if (type === 'fibonacci') {
        const pp = (h + l + c) / 3;
        return [pp, pp + 0.382 * (h - l), pp - 0.382 * (h - l), pp + 0.618 * (h - l), pp - 0.618 * (h - l), pp + (h - l), pp - (h - l)];
      }
      if (type === 'camarilla') {
        const r = h - l;
        return [(h + l + c) / 3, c + r * 1.1 / 12, c - r * 1.1 / 12, c + r * 1.1 / 6, c - r * 1.1 / 6, c + r * 1.1 / 4, c - r * 1.1 / 4];
      }
      if (type === 'woodie') {
        const pp = (h + l + 2 * c) / 4;
        return [pp, 2 * pp - l, 2 * pp - h, pp + (h - l), pp - (h - l), h + 2 * (pp - l), l - 2 * (h - pp)];
      }
      if (type === 'demark') {
        const x = c > (h + l) / 2 ? h + 2 * l + 2 * c : c < (h + l) / 2 ? 2 * h + l + 2 * c : 2 * h + 2 * l + c;
        const pp = x / 4;
        return [pp, x / 2 - l, x / 2 - h, h, l, NaN, NaN];
      }
      // traditional / classic
      const pp = (h + l + c) / 3;
      return [pp, 2 * pp - l, 2 * pp - h, pp + (h - l), pp - (h - l), h + 2 * (pp - l), l - 2 * (h - pp)];
    },
  },
  // ---- R7: ta.rci — Rank Correlation Index ----
// TradingView's definition (support/solutions/43000765570): rank prices in
// the window ascending (lowest = 0, ties get the average of their ordered
// positions), take the Pearson correlation of price ranks vs bar index,
// multiply by 100. Strictly rising window -> +100, strictly falling -> -100.
// All-equal prices make the rank variance zero: the coefficient is
// undefined and the function returns na.
'ta.rci': {
  argc: 2,
  step(rt, s, a) {
    const len = intArg(a[1]); if (!(len >= 2)) return NaN;
    s.buf(0).push(a[0]);
    const b = s.buf(0);
    const n = b.n;
    if (n < len) return NaN;
    const w = new Array(len);
    for (let j = 0; j < len; j++) {
      const v = b.get(n - len + j);
      if (Number.isNaN(v)) return NaN;
      w[j] = v;
    }
    // ascending ranks, average ties (ordinal positions 0..len-1)
    const idx = w.map((_, k) => k).sort((p, q) => w[p] - w[q]);
    const rank = new Array(len);
    for (let i = 0; i < len; ) {
      let j = i;
      while (j + 1 < len && w[idx[j + 1]] === w[idx[i]]) j++;
      const avg = (i + j) / 2;
      for (let k = i; k <= j; k++) rank[idx[k]] = avg;
      i = j + 1;
    }
    // Pearson over (rank[k], k); the k-sequence sums are closed forms
    let sx = 0, sxx = 0, sxy = 0;
    for (let k = 0; k < len; k++) { sx += rank[k]; sxx += rank[k] * rank[k]; sxy += rank[k] * k; }
    const sy = len * (len - 1) / 2;
    const syy = len * (len - 1) * (2 * len - 1) / 6;
    const d = len * sxx - sx * sx;
    const e = len * syy - sy * sy;
    if (d <= 0 || e <= 0) return NaN;
    return 100 * (len * sxy - sx * sy) / Math.sqrt(d * e);
  },
},
};

// ---- helpers used by table entries above ----
function stdevImpl(wantVariance) {
  return {
    argc: 2, init: () => ({ mean: 0, m2: 0, nan: 0, n: 0 }),
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      const biasedArg = a.length > 2 && a[2] !== undefined ? a[2] !== false : true;
      const v = a[0];
      const b = s.buf(0);
      b.push(v);
      if (Number.isNaN(v)) s.st.nan++;
      else {
        s.st.n++;
        const d = v - s.st.mean;
        s.st.mean += d / s.st.n;
        s.st.m2 += d * (v - s.st.mean);
      }
      if (b.n > len) {
        const w = b.get(b.n - len - 1);
        if (Number.isNaN(w)) s.st.nan--;
        else {
          const d = w - s.st.mean;
          s.st.n--;
          s.st.mean -= d / (s.st.n || 1);
          s.st.m2 -= d * (w - s.st.mean);
        }
      }
      if (s.st.nan > 0 || b.n < len) return NaN;
      const denom = biasedArg ? len : len - 1;
      if (denom < 1) return NaN;
      const variance = s.st.m2 / denom;
      if (variance < 0) return NaN; // fp drift guard
      return wantVariance ? variance : Math.sqrt(variance);
    },
  };
}

function crossImpl(isUp) {
  return {
    argc: 2,
    step(rt, s, a) {
      s.buf(0).push(a[0]); s.buf(1).push(a[1]);
      return isUp ? crossUp(s.buf(0), s.buf(1)) : crossDown(s.buf(0), s.buf(1));
    },
  };
}
function crossUp(ba, bb) {
  const n = ba.n;
  if (n < 2) return false;
  const a0 = ba.get(n - 1), a1 = ba.get(n - 2), b0 = bb.get(n - 1), b1 = bb.get(n - 2);
  if (Number.isNaN(a0) || Number.isNaN(b0) || Number.isNaN(a1) || Number.isNaN(b1)) return false;
  return a0 > b0 && a1 <= b1;
}
function crossDown(ba, bb) {
  const n = ba.n;
  if (n < 2) return false;
  const a0 = ba.get(n - 1), a1 = ba.get(n - 2), b0 = bb.get(n - 1), b1 = bb.get(n - 2);
  if (Number.isNaN(a0) || Number.isNaN(b0) || Number.isNaN(a1) || Number.isNaN(b1)) return false;
  return a0 < b0 && a1 >= b1;
}

function extremeImpl(wantMax, wantOffset) {
  return {
    argc: 1,
    step(rt, s, a) {
      // 1-arg overload: ta.highest(len)/ta.lowest(len) use high/low (D2.7);
      // 2-arg: explicit source
      const v = a[1] !== undefined ? a[0] : (wantMax ? rt.bars.high[rt.i] : rt.bars.low[rt.i]);
      const len = a[1] !== undefined ? intArg(a[1]) : intArg(a[0]);
      if (!(len >= 1)) return NaN;
      s.buf(0).push(v);
      const b = s.buf(0);
      if (b.n < len) return NaN;
      let best = NaN, bestJ = 0, seen = false;
      for (let j = 0; j < len; j++) {
        const w = b.get(b.n - 1 - j);
        if (Number.isNaN(w)) return NaN;
        if (!seen || (wantMax ? w > best : w < best)) { best = w; bestJ = j; seen = true; }
      }
      return wantOffset ? (bestJ === 0 ? 0 : -bestJ) : best;
    },
  };
}

function risingFallingImpl(rising) {
  return {
    argc: 2,
    step(rt, s, a) {
      const len = intArg(a[1]); if (!(len >= 1)) return NaN;
      s.buf(0).push(a[0]);
      const b = s.buf(0);
      if (b.n < len + 1) return false;
      for (let j = 0; j < len; j++) {
        const v = b.get(b.n - 1 - j), p = b.get(b.n - 2 - j);
        if (Number.isNaN(v) || Number.isNaN(p)) return false;
        if (rising ? v <= p : v >= p) return false;
      }
      return true;
    },
  };
}

function pivotImpl(isHigh) {
  return {
    // 3-arg form: (source, leftbars, rightbars). 2-arg form (R3):
    // (leftbars, rightbars) with the source defaulting to high for
    // pivothigh / low for pivotlow, like TradingView's overload.
    argc: 2,
    step(rt, s, a) {
      let src, left, right;
      if (a.length >= 3 && a[2] !== undefined) {
        src = a[0]; left = intArg(a[1]); right = intArg(a[2]);
      } else {
        src = isHigh ? rt.bars.high[rt.i] : rt.bars.low[rt.i];
        left = intArg(a[0]); right = intArg(a[1]);
      }
      if (!(left >= 1 && right >= 1)) return NaN;
      s.buf(0).push(src);
      const b = s.buf(0);
      const n = b.n;
      if (n < left + right + 1) return NaN;
      const cand = b.get(n - 1 - right);
      if (Number.isNaN(cand)) return NaN;
      for (let j = 0; j < left + right + 1; j++) {
        if (j === right) continue;
        const v = b.get(n - 1 - j);
        if (Number.isNaN(v)) return NaN;
        if (isHigh ? v >= cand : v <= cand) return NaN;
      }
      return cand;
    },
  };
}

// ---- R5: variable-style builtins (used bare, without parentheses) ----
// Registered in compile.js VAR_STYLE_FNS; classic cumulative formulas
// (community conventions — TradingView has no bare-variable ta.accdist/
// nvi/pvi/wad/pvol built-ins, but the corpus scripts reference them this
// way). All are zero-argument stateful sites over the chart's own bars.
function volOf(b, i) { return Number.isNaN(b.volume[i]) ? 0 : b.volume[i]; }
function prevCloseStep(st, b, i) { const pc = st.prevClose; st.prevClose = b.close[i]; return pc; }
function indexStep(scaleWhen) {
  // NVI/PVI: start at 1000; scale by the bar's % price change when the
  // volume condition holds (NVI: lighter volume; PVI: heavier volume).
  // The index is 1-based, not 1000-based: TradingView's own "Positive/Negative
  // volume index" scripts plot `ta.pvi * 1000.0`, which only makes sense when
  // the primitive returns a ratio that starts at 1.
  return {
    argc: 0, init: () => ({ v: 1, prevClose: NaN, prevVol: NaN }),
    step(rt, s) {
      const b = rt.bars, i = rt.i, st = s.st;
      const pc = prevCloseStep(st, b, i);
      const pv = st.prevVol;
      st.prevVol = b.volume[i];
      if (i > 0 && !Number.isNaN(pv) && !Number.isNaN(pc) && pc !== 0 && scaleWhen(b.volume[i], pv)) {
        st.v *= 1 + (b.close[i] - pc) / pc;
      }
      return st.v;
    },
  };
}
export const VAR_STYLE_IMPLS = {
  // Accumulation/Distribution Line: sum of CLV * volume
  'ta.accdist': {
    argc: 0, init: () => ({ total: 0 }),
    step(rt, s) {
      const b = rt.bars, i = rt.i;
      const h = b.high[i], l = b.low[i], c = b.close[i];
      if (!Number.isNaN(h) && !Number.isNaN(l) && h !== l) {
        s.st.total += ((c - l) - (h - c)) / (h - l) * volOf(b, i);
      }
      return s.st.total;
    },
  },
  'ta.nvi': indexStep((v, pv) => v < pv),
  'ta.pvi': indexStep((v, pv) => v > pv),
  // Williams Accumulation/Distribution: sum of true-range-anchored moves
  'ta.wad': {
    argc: 0, init: () => ({ total: 0, prevClose: NaN }),
    step(rt, s) {
      const b = rt.bars, i = rt.i, st = s.st;
      const pc = prevCloseStep(st, b, i);
      const c = b.close[i];
      if (i > 0 && !Number.isNaN(pc)) {
        if (c > pc) st.total += c - Math.min(b.low[i], pc);
        else if (c < pc) st.total += c - Math.max(b.high[i], pc);
      }
      return st.total;
    },
  },
  // Price Volume: volume * (close - close[1]) / close[1]; na on bar 0
  'ta.pvol': {
    argc: 0, init: () => ({ prevClose: NaN }),
    step(rt, s) {
      const b = rt.bars, i = rt.i, st = s.st;
      const pc = prevCloseStep(st, b, i);
      if (i === 0 || Number.isNaN(pc) || pc === 0) return NaN;
      return (b.close[i] - pc) / pc * volOf(b, i);
    },
  },
};
// variable-style builtins (R5) join the dispatch table
Object.assign(TA_IMPLS, VAR_STYLE_IMPLS);
