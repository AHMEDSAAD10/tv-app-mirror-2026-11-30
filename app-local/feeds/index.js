// app-local/feeds/index.js — the feed registry.
//
// Every data source (tv, inv, oi, ...) registers one adapter here:
//
//   search(query) -> [{symbol, description, exchange, pricescale, type}]
//   meta(symbol)  -> {pricescale, minmov, session, timezone}
//   candles(symbol, tf, fromT, toT) -> rows [{t,o,h,l,c,v}]
//   subscribe(symbol, tf, onBar)     -> handle   // onBar({t,o,h,l,c,v})
//   unsubscribe(handle)
//
// The hub wraps every adapter so nothing bypasses the bar store: a candles
// page is written through (with the feed's name as `src`) before the caller
// sees it, and every bar pushed through a raw adapter's subscribe is written
// through too. A feed never owns history — the store is the source of truth,
// and every later reader (chart, replay, aggregation, request.security) goes
// to the store first.
//
// Live tails: adapters without their own push source (tv) subscribe through
// the hub's registry, which the ingest paths feed — tv-agg's ingest for
// upstream bars, the investing pollers for inv bars — via hub.notify().
//
// Two store-backed rules every feed shares (§8 Task 2):
//   * requestWindow — an open asks only for the tail when anything is stored;
//     the last stored bar is re-asked for because it may still be forming.
//   * reconnectGap / filledGap — a reconnect notes the hole between the
//     stored tail and the feed's first bar, and the backfill clears it.
//
// FEED_WRITETHROUGH=0 disables the write-through (Task 2 rollback).

'use strict';

const envOn = (name) => String(process.env[name] || '').toLowerCase() !== '0';

// One store row out of a feed bar. Anything without a finite bar time is
// dropped here rather than poisoning the store.
function storeRow(symbol, tf, bar, src) {
  if (!bar || typeof bar !== 'object') return null;
  const t = Number(bar.t);
  if (!Number.isFinite(t)) return null;
  return {
    symbol: String(symbol),
    tf: String(tf),
    t: Math.round(t),
    o: Number(bar.o),
    h: Number(bar.h),
    l: Number(bar.l),
    c: Number(bar.c),
    v: bar.v == null ? 0 : Number(bar.v),
    src: String(src),
  };
}

function createFeedHub(opts) {
  const o = opts || {};
  const store = o.store || null;
  const writethrough = o.writethrough === undefined
    ? (envOn('FEED_WRITETHROUGH') && !!store)
    : (!!o.writethrough && !!store);
  const log = o.log || function () {};
  const adapters = new Map();
  // "symbol\0tf" -> Set({onBar}) : the hub's live-tail registry.
  const subscribers = new Map();

  // ---------------------------------------------------------- write-through
  function writeThrough(symbol, tf, bars, src) {
    if (!writethrough || !Array.isArray(bars) || !bars.length) return;
    const rows = [];
    for (const b of bars) {
      const r = storeRow(symbol, tf, b, src);
      if (r) rows.push(r);
    }
    if (!rows.length) return;
    try {
      store.upsert(rows);
    } catch (e) {
      // The store is a cache of truth, never a gate: a failed write must not
      // break the feed path that produced the bars.
      log('feed write-through failed: ' + (e && e.message));
    }
  }

  // --------------------------------------------------------------- registry
  function subscriberKey(symbol, tf) { return String(symbol) + '\u0000' + String(tf); }

  function addSubscriber(symbol, tf, onBar) {
    if (typeof onBar !== 'function') throw new Error('feed subscribe: onBar must be a function');
    const key = subscriberKey(symbol, tf);
    let set = subscribers.get(key);
    if (!set) { set = new Set(); subscribers.set(key, set); }
    const sub = { __hub: true, key: key, onBar: onBar };
    set.add(sub);
    return sub;
  }

  function removeSubscriber(handle) {
    if (!handle || !handle.__hub || !handle.key) return;
    const set = subscribers.get(handle.key);
    if (!set) return;
    set.delete(handle);
    if (!set.size) subscribers.delete(handle.key);
  }

  // The ingest paths (tv-agg, inv pollers) call this after the bars are
  // stored; every subscriber of that (symbol, tf) sees each bar.
  function notify(symbol, tf, bars) {
    if (!Array.isArray(bars) || !bars.length) return;
    const set = subscribers.get(subscriberKey(symbol, tf));
    if (!set) return;
    for (const sub of Array.from(set)) {
      for (const b of bars) {
        try { sub.onBar(b); } catch (e) { log('feed subscriber failed: ' + (e && e.message)); }
      }
    }
  }

  // The wrapper every registered adapter goes through: same contract, but
  // candles pages and pushed bars are written through first, and subscribe
  // falls back to the hub's registry when the adapter has no own push source.
  function wrap(name, adapter) {
    const wrapped = {};
    for (const k of Object.keys(adapter)) wrapped[k] = adapter[k];

    if (typeof adapter.candles === 'function') {
      wrapped.candles = function (symbol, tf, fromT, toT) {
        const bars = adapter.candles(symbol, tf, fromT, toT);
        if (Array.isArray(bars)) writeThrough(symbol, tf, bars, name);
        return bars;
      };
    }

    if (typeof adapter.subscribe === 'function') {
      wrapped.subscribe = function (symbol, tf, onBar) {
        return adapter.subscribe(symbol, tf, function (bar) {
          if (bar && typeof bar === 'object') writeThrough(symbol, tf, [bar], name);
          try { onBar(bar); } catch (e) { log('feed subscriber failed: ' + (e && e.message)); }
        });
      };
      wrapped.unsubscribe = function (handle) {
        if (handle && handle.__hub) removeSubscriber(handle);
        else if (typeof adapter.unsubscribe === 'function') adapter.unsubscribe(handle);
      };
    } else {
      // No own push source: the live tail is the hub registry, fed by notify().
      wrapped.subscribe = function (symbol, tf, onBar) { return addSubscriber(symbol, tf, onBar); };
      wrapped.unsubscribe = removeSubscriber;
    }

    return wrapped;
  }

  function registerFeed(name, adapter) {
    if (typeof name !== 'string' || !name) throw new Error('registerFeed: name required');
    if (!adapter || typeof adapter !== 'object') throw new Error('registerFeed: adapter object required');
    adapters.set(name, wrap(name, adapter));
    return getFeed(name);
  }

  function getFeed(name) { return adapters.get(String(name)) || null; }
  function names() { return Array.from(adapters.keys()); }

  // ------------------------------------------------- tail-aware open (§8 T2)
  // What to ask the feed for when a chart opens `symbol` at `tf` and wants
  // history back to wantedFrom. With anything stored, only the tail is
  // requested — from the last stored bar time (inclusive: that bar may still
  // be forming, so re-asking catches its final value). An empty store asks
  // for the normal window; a fully covered window asks for nothing.
  function requestWindow(symbol, tf, wantedFrom, wantedTo) {
    const last = store ? store.last(String(symbol), String(tf)) : null;
    if (!last) return { from: wantedFrom, to: wantedTo, tail: null, covered: false };
    const lastT = Number(last.t);
    if (Number.isFinite(wantedTo) && wantedTo <= lastT) {
      return { from: null, to: wantedTo, tail: last, covered: true };
    }
    return { from: lastT, to: wantedTo, tail: last, covered: false };
  }

  // ------------------------------------------------- reconnect gaps (§8 T2)
  // The socket reconnected and its first bar is at socketFirstT. Anything
  // between the stored tail and that bar is a hole: note it so a backfill can
  // ask for exactly the missing span, then clear it once the rows have landed
  // (the write-through puts them in the store).
  function reconnectGap(symbol, tf, socketFirstT) {
    if (!store) return null;
    const last = store.last(String(symbol), String(tf));
    const first = Number(socketFirstT);
    if (!last || !Number.isFinite(first)) return null;
    const lastT = Math.round(Number(last.t));
    if (Math.round(first) <= lastT + 1) return null;
    const hole = [lastT + 1, Math.round(first) - 1];
    try { store.noteGap(String(symbol), String(tf), hole[0], hole[1]); } catch (e) { log('noteGap failed: ' + (e && e.message)); }
    return hole;
  }

  function filledGap(symbol, tf, fromT, toT) {
    if (!store) return;
    try { store.clearGap(String(symbol), String(tf), Math.round(Number(fromT)), Math.round(Number(toT))); } catch (e) { log('clearGap failed: ' + (e && e.message)); }
  }

  return {
    registerFeed,
    getFeed,
    names,
    notify,
    requestWindow,
    reconnectGap,
    filledGap,
    // diagnostics
    writethrough: writethrough,
    subscriberCount: () => subscribers.size,
  };
}

module.exports = { createFeedHub };
