// Local alert engine (P1).
//
// The real TradingView fires alerts in its backend: the server watches the tick
// feed and, when a condition becomes true, writes a "fire" record and pushes an
// `alert_fired` message on the `pricealerts` channel. This mirror has no
// backend, so this module is the evaluator. It is deliberately pure: it holds
// last prices and the active alert set, and calls back with every fire it
// derives. Whoever embeds it (serve.js) persists the fire and pushes it.
//
// Contract for `onFire({ alert, fire })`, with the fire object shaped exactly
// like the real `list_fires` row:
//   { fire_id, alert_id, symbol, pro_symbol, resolution, sound_file,
//     sound_duration, popup, cross_interval, message, fire_time, bar_time,
//     name, kinds }
//
// Supported condition types (the primitive price ones the chart can evaluate
// locally): cross, cross_up, cross_down, greater, greater_or_equal, less,
// less_or_equal, moving_up, moving_down. Anything else (study/pine/drawing
// series, channels, strategy conditions) is reported as unsupported so callers
// can log it once instead of silently pretending the alert works.
'use strict';

const SUPPORTED = new Set([
  'cross', 'cross_up', 'cross_down',
  'greater', 'greater_or_equal', 'less', 'less_or_equal',
  'moving_up', 'moving_down',
]);

// Series kinds the local engine can read from a barset. A price alert compares
// the main series against a constant, so only `barset` + `value` is evaluable.
function evaluableConditions(alert) {
  const conds = alert && Array.isArray(alert.conditions) ? alert.conditions : [];
  const blockers = [];
  for (const c of conds) {
    if (!c || !SUPPORTED.has(c.type)) { blockers.push('condition:' + (c && c.type)); continue; }
    const series = Array.isArray(c.series) ? c.series : [];
    const left = series[0] || {};
    const right = series[1] || {};
    if (left.type !== 'barset') blockers.push('lhs:' + left.type);
    if (right.type !== 'value' || typeof right.value !== 'number') blockers.push('rhs:' + right.type);
  }
  return blockers;
}

function alertValue(alert) {
  const c = alert && Array.isArray(alert.conditions) ? alert.conditions[0] : null;
  const right = c && Array.isArray(c.series) ? c.series[1] : null;
  return right && typeof right.value === 'number' ? right.value : null;
}

// Map a `pro_symbol`/`symbol` API descriptor to the canonical symbol key used
// for prices. Mirrors what the client does: a leading '=' means a JSON
// descriptor, otherwise it is already a plain symbol.
function normalizeSymbol(raw) {
  if (typeof raw !== 'string') return null;
  if (raw.charAt(0) !== '=') return raw;
  try {
    const parsed = JSON.parse(raw.slice(1));
    return parsed.symbol || null;
  } catch {
    return null;
  }
}

function fireKey(alert, barTimeMs) {
  // on_first_fire / once per bar: the same alert cannot fire twice inside the
  // same bar time. Real backend dedupes per bar; mirror the behaviour.
  return String(alert.alert_id) + '|' + String(barTimeMs);
}

function createAlertsEngine(options) {
  const onFire = (options && options.onFire) || (() => {});
  const onUnsupported = (options && options.onUnsupported) || (() => {});
  const logger = (options && options.log) || (() => {});
  const now = (options && options.now) || (() => Date.now());

  const prices = new Map();      // symbol -> { price, barTimeMs, prevPrice }
  const alerts = new Map();      // alert_id -> alert
  const firedKeys = new Map();   // fireKey -> last fire ms (bounded)
  const reportedUnsupported = new Set();
  const MAX_FIRE_KEYS = 5000;

  function pruneFired(nowMs) {
    if (firedKeys.size <= MAX_FIRE_KEYS) return;
    const cutoff = nowMs - 24 * 3600 * 1000;
    for (const [k, t] of firedKeys) if (t < cutoff) firedKeys.delete(k);
  }

  // Replace the whole active set (called after every alert CRUD, so a stop or
  // delete can never leave a stale evaluable alert behind).
  function setAlerts(list) {
    alerts.clear();
    for (const a of Array.isArray(list) ? list : []) {
      if (!a || a.alert_id === undefined) continue;
      if (a.active === false) continue;
      alerts.set(String(a.alert_id), a);
    }
    logger('alerts set: ' + alerts.size + ' active');
    for (const a of alerts.values()) {
      const blockers = evaluableConditions(a);
      if (blockers.length) {
        const key = String(a.alert_id) + ':' + blockers.join(',');
        if (!reportedUnsupported.has(key)) {
          reportedUnsupported.add(key);
          onUnsupported({ alert: a, blockers });
        }
      }
    }
  }

  function evaluate(alert, prev, price, barTimeMs, nowMs) {
    const c = alert.conditions[0];
    const level = alertValue(alert);
    if (level === null) return false;
    const type = c.type;
    // Greater/Less are level conditions, not crossings: a price already beyond
    // the level fires at once. The real backend proves this — a `greater 0.5`
    // alert created while the market trades near 190 fires on the next tick.
    // A crossing condition needs a previous side, so it cannot fire without one.
    if (type === 'greater') return price > level;
    if (type === 'greater_or_equal') return price >= level;
    if (type === 'less') return price < level;
    if (type === 'less_or_equal') return price <= level;
    if (prev === null || prev === undefined) return false;
    switch (type) {
      case 'cross':
        return (prev < level && price >= level) || (prev > level && price <= level);
      case 'cross_up':
        return prev < level && price >= level;
      case 'cross_down':
        return prev > level && price <= level;
      case 'moving_up':
        return price > level && prev <= level;
      case 'moving_down':
        return price < level && prev >= level;
      default:
        return false;
    }
  }

  // Feed one price observation. `barTimeMs` is the open time of the bar the
  // price belongs to, so fire dedupe lines up with a real `bar_time`.
  function onPrice(symbol, price, barTimeMs) {
    if (typeof symbol !== 'string' || typeof price !== 'number' || !isFinite(price)) return;
    const key = normalizeSymbol(symbol) || symbol;
    const prevEntry = prices.get(key);
    const bar = typeof barTimeMs === 'number' && isFinite(barTimeMs) ? barTimeMs : Math.floor(now() / 1000) * 1000;
    const prev = prevEntry ? prevEntry.price : null;
    prices.set(key, { price, barTimeMs: bar, prevPrice: prev });
    runEvaluation(key, prev, price, bar, now());
  }

  // Re-evaluate the stored last price with its stored previous price, so an
  // already-true condition fires against the price cache instead of waiting for
  // the next tick (used right after an alert is created or modified).
  function recheck(symbol) {
    const key = normalizeSymbol(symbol) || symbol;
    const entry = prices.get(key);
    if (!entry) return 0;
    return runEvaluation(key, entry.prevPrice, entry.price, entry.barTimeMs, now());
  }

  function runEvaluation(key, prev, price, bar, nowMs) {
    if (alerts.size === 0) return 0;
    let fired = 0;
    for (const alert of alerts.values()) {
      if (evaluableConditions(alert).length) continue; // unsupported: skip quietly (already reported)
      const alertSym = normalizeSymbol(alert.symbol) || normalizeSymbol(alert.pro_symbol);
      if (alertSym !== key) continue;
      const dedupe = fireKey(alert, bar);
      if (firedKeys.has(dedupe)) continue;
      if (!evaluate(alert, prev, price, bar, nowMs)) continue;
      firedKeys.set(dedupe, nowMs);
      pruneFired(nowMs);
      const iso = new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
      const barIso = new Date(bar).toISOString().replace(/\.\d{3}Z$/, 'Z');
      fired++;
      onFire({
        alert,
        fire: {
          alert_id: alert.alert_id,
          symbol: alert.symbol,
          pro_symbol: alert.pro_symbol || alert.symbol,
          resolution: alert.resolution,
          sound_file: alert.sound_file === undefined ? null : alert.sound_file,
          sound_duration: alert.sound_duration || 0,
          popup: alert.popup !== false,
          cross_interval: alert.cross_interval === true,
          message: alert.message,
          fire_time: iso,
          bar_time: barIso,
          name: alert.name || null,
          kinds: Array.isArray(alert.kinds) ? alert.kinds : ['regular'],
        },
      });
    }
    return fired;
  }

  function getPrice(symbol) {
    const e = prices.get(normalizeSymbol(symbol) || symbol);
    return e ? e.price : null;
  }

  function size() { return { alerts: alerts.size, prices: prices.size }; }

  return { setAlerts, onPrice, recheck, getPrice, size, normalizeSymbol };
}

module.exports = { createAlertsEngine, normalizeSymbol, evaluableConditions };