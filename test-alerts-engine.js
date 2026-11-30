// Local alert engine unit tests: node test-alerts-engine.js
'use strict';
const assert = require('assert');
const { createAlertsEngine, normalizeSymbol, evaluableConditions } = require('./app-local/alerts-engine');

const SYM = '={"currency-id":"JPY","session":"regular","symbol":"OANDA:CHFJPY"}';

function makeAlert(over = {}) {
  return Object.assign({
    alert_id: 1,
    active: true,
    symbol: SYM,
    pro_symbol: SYM,
    resolution: '1',
    message: 'test',
    kinds: ['regular'],
    conditions: [{ type: 'cross_up', series: [{ type: 'barset' }, { type: 'value', value: 100 }] }],
  }, over);
}

function collector() {
  const fires = [];
  const unsupported = [];
  return { fires, unsupported, engine: null };
}

let passed = 0;
function ok(name, fn) {
  try { fn(); passed++; console.log('ok  - ' + name); }
  catch (e) { console.error('FAIL- ' + name + ': ' + e.message); process.exitCode = 1; }
}

ok('normalizeSymbol unwraps descriptor and passes plain symbols', () => {
  assert.strictEqual(normalizeSymbol(SYM), 'OANDA:CHFJPY');
  assert.strictEqual(normalizeSymbol('NASDAQ:AAPL'), 'NASDAQ:AAPL');
  assert.strictEqual(normalizeSymbol(null), null);
});

ok('cross_up fires only when price crosses the level upward', () => {
  const c = collector();
  c.engine = createAlertsEngine({ onFire: (e) => c.fires.push(e.fire) });
  c.engine.setAlerts([makeAlert()]);
  c.engine.onPrice(SYM, 99, 1000);
  c.engine.onPrice(SYM, 101, 2000);
  assert.strictEqual(c.fires.length, 1);
  assert.strictEqual(c.fires[0].alert_id, 1);
  assert.strictEqual(c.fires[0].fire_time.length, 20); // ISO seconds, no millis
  assert.strictEqual(c.fires[0].bar_time, new Date(2000).toISOString().replace(/\.\d{3}Z$/, 'Z'));
});

ok('cross_up does not fire while the price stays on one side', () => {
  const c = collector();
  c.engine = createAlertsEngine({ onFire: (e) => c.fires.push(e.fire) });
  c.engine.setAlerts([makeAlert()]);
  c.engine.onPrice(SYM, 101, 1000);
  c.engine.onPrice(SYM, 99, 2000);
  c.engine.onPrice(SYM, 99, 2000);
  assert.strictEqual(c.fires.length, 0);
});

ok('the same bar cannot fire the same alert twice', () => {
  const c = collector();
  c.engine = createAlertsEngine({ onFire: (e) => c.fires.push(e.fire) });
  c.engine.setAlerts([makeAlert()]);
  c.engine.onPrice(SYM, 99, 2000);
  c.engine.onPrice(SYM, 101, 2000); // cross inside bar 2000
  c.engine.onPrice(SYM, 99, 2000);
  c.engine.onPrice(SYM, 101, 2000); // same bar again: deduped
  assert.strictEqual(c.fires.length, 1);
});

ok('cross_down fires downward only', () => {
  const c = collector();
  c.engine = createAlertsEngine({ onFire: (e) => c.fires.push(e.fire) });
  c.engine.setAlerts([makeAlert({ conditions: [{ type: 'cross_down', series: [{ type: 'barset' }, { type: 'value', value: 100 }] }] })]);
  c.engine.onPrice(SYM, 99, 1000);
  c.engine.onPrice(SYM, 101, 2000);
  assert.strictEqual(c.fires.length, 0);
  c.engine.onPrice(SYM, 99, 3000);
  assert.strictEqual(c.fires.length, 1);
});

ok('greater fires on the first tick when already true', () => {
  const c = collector();
  c.engine = createAlertsEngine({ onFire: (e) => c.fires.push(e.fire) });
  c.engine.setAlerts([makeAlert({ conditions: [{ type: 'greater', series: [{ type: 'barset' }, { type: 'value', value: 0.5 }] }] })]);
  c.engine.onPrice(SYM, 190.9, 1000);
  assert.strictEqual(c.fires.length, 1);
});

ok('a stop (active:false) removes the alert from evaluation', () => {
  const c = collector();
  c.engine = createAlertsEngine({ onFire: (e) => c.fires.push(e.fire) });
  c.engine.setAlerts([makeAlert({ active: false })]);
  c.engine.onPrice(SYM, 99, 1000);
  c.engine.onPrice(SYM, 101, 2000);
  assert.strictEqual(c.fires.length, 0);
  assert.strictEqual(c.engine.size().alerts, 0);
});

ok('alerts on other symbols never fire', () => {
  const c = collector();
  c.engine = createAlertsEngine({ onFire: (e) => c.fires.push(e.fire) });
  c.engine.setAlerts([makeAlert()]);
  c.engine.onPrice('NASDAQ:AAPL', 99, 1000);
  c.engine.onPrice('NASDAQ:AAPL', 101, 2000);
  assert.strictEqual(c.fires.length, 0);
});

ok('unsupported (study) conditions are reported once, not fired', () => {
  const c = collector();
  c.engine = createAlertsEngine({
    onFire: (e) => c.fires.push(e.fire),
    onUnsupported: (u) => c.unsupported.push(u),
  });
  const study = makeAlert({ alert_id: 7, conditions: [{ type: 'cross', series: [{ type: 'study', study: 'X@tv' }, { type: 'value', value: 1 }] }] });
  c.engine.setAlerts([study]);
  c.engine.setAlerts([study]);
  c.engine.onPrice(SYM, 1, 1000);
  assert.strictEqual(c.unsupported.length, 1);
  assert.deepStrictEqual(c.unsupported[0].blockers, ['lhs:study']);
  assert.strictEqual(c.fires.length, 0);
  assert.strictEqual(evaluableConditions(study).length, 1);
});

ok('fires carry the list_fires row shape', () => {
  const c = collector();
  c.engine = createAlertsEngine({ onFire: (e) => c.fires.push(e.fire) });
  c.engine.setAlerts([makeAlert({ sound_file: null, popup: true, cross_interval: false })]);
  c.engine.onPrice(SYM, 99, 1000);
  c.engine.onPrice(SYM, 101, 2000);
  const f = c.fires[0];
  for (const k of ['alert_id', 'symbol', 'pro_symbol', 'resolution', 'sound_file', 'sound_duration', 'popup', 'cross_interval', 'message', 'fire_time', 'bar_time', 'name', 'kinds']) {
    assert.ok(k in f, 'missing ' + k);
  }
});

ok('same alert can fire again on a later bar', () => {
  const c = collector();
  c.engine = createAlertsEngine({ onFire: (e) => c.fires.push(e.fire) });
  c.engine.setAlerts([makeAlert({ active: true })]);
  c.engine.onPrice(SYM, 99, 1000);
  c.engine.onPrice(SYM, 101, 2000);
  c.engine.onPrice(SYM, 99, 3000);
  c.engine.onPrice(SYM, 101, 4000);
  assert.strictEqual(c.fires.length, 2);
});

ok('recheck fires an already-true condition from the price cache', () => {
  const c = collector();
  c.engine = createAlertsEngine({ onFire: (e) => c.fires.push(e.fire) });
  c.engine.onPrice(SYM, 190.9, 1000);
  assert.strictEqual(c.fires.length, 0);
  c.engine.setAlerts([makeAlert({ conditions: [{ type: 'greater', series: [{ type: 'barset' }, { type: 'value', value: 0.5 }] }] })]);
  assert.strictEqual(c.engine.recheck(SYM), 1);
  assert.strictEqual(c.fires.length, 1);
});

ok('recheck fires a crossing alert when the cached prev/current straddle the level', () => {
  const c = collector();
  c.engine = createAlertsEngine({ onFire: (e) => c.fires.push(e.fire) });
  c.engine.onPrice(SYM, 99, 1000);
  c.engine.setAlerts([makeAlert()]);
  c.engine.onPrice(SYM, 101, 2000);
  assert.strictEqual(c.fires.length, 1);
});

console.log('\n' + passed + ' checks passed' + (process.exitCode ? ', with failures' : ''));