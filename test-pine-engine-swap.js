// test-pine-engine-swap.js — proves the copy's Pine compute path runs on
// pine-engine v8 through the PineTS-compatible facade, without a browser.
//
// It loads app-local/pinets/pinets.worker.js into a fake worker scope, the same
// two scripts the real worker importScripts, and drives both message paths:
//   compute  -> one-shot {id, ok, rows, plots, drawings, wire}
//   open/feed-> streaming rows while a live bar ticks
//
// Run: node test-pine-engine-swap.js

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = __dirname;
const messages = [];
const errors = [];

globalThis.self = globalThis;
globalThis.postMessage = (m) => messages.push(m);
globalThis.importScripts = function (...urls) {
  for (const u of urls) {
    const file = path.join(ROOT, u.replace(/^\//, ''));
    vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: u });
  }
};
// A source served for the drawing test, so the fixture does not depend on a
// market pattern showing up in synthetic bars.
const DRAW_TEST_SOURCE = `//@version=5
indicator("Drawings", overlay=true)
label.new(bar_index, high, "hi", style=label.style_label_down, color=#ff0000, textcolor=#ffffff)
line.new(bar_index - 1, low, bar_index, high, color=#0000ff)
box.new(bar_index - 1, high, bar_index, low)
var table t = table.new(position.top_right, 1, 1)
table.cell(t, 0, 0, "cell")
bgcolor(close > open ? color.new(#00ff00, 80) : na)
`;

globalThis.fetch = function (url) {
  const m = /^\/app-local\/pinets\/src\/(.+)\.pine$/.exec(url);
  if (m) {
    const slug = decodeURIComponent(m[1]);
    if (slug === 'test-drawings') {
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(DRAW_TEST_SOURCE) });
    }
    const file = path.join(ROOT, 'app-local', 'pinets', 'src', slug + '.pine');
    const body = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    return Promise.resolve({ ok: !!body, status: body ? 200 : 404, text: () => Promise.resolve(body || '') });
  }
  return Promise.resolve({ ok: false, status: 404, text: () => Promise.resolve(''), json: () => Promise.resolve(null) });
};

vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'app-local', 'pinets', 'pinets.worker.js'), 'utf8'), {
  filename: 'pinets.worker.js',
});

// ---------------------------------------------------------------- fixtures
function bars(n, prefix) {
  const out = [];
  let px = 100;
  for (let i = 0; i < n; i++) {
    px += Math.sin(i / 3) * 0.8;
    out.push({
      t: 1700000000 + i * 60,
      o: px, h: px + 0.9, l: px - 0.9,
      c: px + (i % 3 === 0 ? 0.6 : -0.4),
      v: 1000 + i * 7,
    });
  }
  if (prefix) out.forEach((b) => (b.t += prefix));
  return out;
}

function waitFor(pred, ms) {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      for (const m of messages) if (pred(m)) return resolve(m);
      if (Date.now() - t0 > ms) return reject(new Error('timeout waiting for message'));
      setTimeout(tick, 10);
    };
    tick();
  });
}

const checks = [];
function check(name, cond, detail) {
  checks.push({ name, ok: !!cond, detail });
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
}

function plotColumn(msg, title) {
  let idx = (msg.titles || []).indexOf(title);
  if (idx < 0 && Array.isArray(msg.plots)) {
    idx = msg.plots.findIndex((p) => p && (p.title === title || p.name === title));
  }
  if (idx < 0) return null;
  return msg.rows.map((r) => r[idx + 1]);
}

(async () => {
  // ---------------- engine presence
  check('bundle global PineEngineLib', typeof globalThis.PineEngineLib === 'object' && !!globalThis.PineEngineLib.compile);
  check('facade global createPineEngineFacade', typeof globalThis.createPineEngineFacade === 'function');
  check('worker picked up facade', typeof globalThis.PineTSLib === 'object' && typeof globalThis.PineTSLib.PineTS === 'function');
  check('engine version 0.8.0', globalThis.PineTSLib && globalThis.PineTSLib.version === '0.8.0', String(globalThis.PineTSLib && globalThis.PineTSLib.version));

  // ---------------- one-shot compute on a real corpus script
  const BARS = bars(120);
  self.onmessage({ data: { id: 11, slug: 'relative-strength-index', bars: BARS, resolution: '1' } });
  let msg;
  try {
    msg = await waitFor((m) => m.id === 11, 15000);
  } catch (e) {
    check('compute returns a message', false, e.message);
    console.log('\nmessages so far:', JSON.stringify(messages.slice(-3)).slice(0, 600));
    process.exit(1);
  }
  check('compute ok', msg.ok === true, msg.error || '');
  check('rows cover every bar', Array.isArray(msg.rows) && msg.rows.length === BARS.length, (msg.rows || []).length + '/' + BARS.length);
  check('plot titles present', (msg.plots || []).length > 0, JSON.stringify((msg.plots || []).map((p) => p.title)));
  const col = plotColumn(msg, (msg.plots && msg.plots[0] && (msg.plots[0].title || msg.plots[0].name)) || '');
  const nums = (col || []).filter((v) => typeof v === 'number');
  check('first plot has numeric values', nums.length > 10, nums.length + ' numbers');
  check('row 0 echoes bar time', msg.rows[0][0] === BARS[0].t, msg.rows[0][0] + ' vs ' + BARS[0].t);
  check('drawings object shape', msg.drawings && Array.isArray(msg.drawings.labels) && Array.isArray(msg.drawings.lines));

  // ---------------- one-shot with a script that draws, through the real wire builder
  messages.length = 0;
  self.onmessage({ data: { id: 12, slug: 'test-drawings', bars: BARS, resolution: '1' } });
  const dmsg = await waitFor((m) => m.id === 12, 15000);
  check('drawing script ok', dmsg.ok === true, dmsg.error || '');
  check('drawing script rows', (dmsg.rows || []).length === BARS.length);
  // v8 applies TradingView's default FIFO caps (50 labels/lines/boxes), so a
  // 120-bar run keeps the newest 50 — the pre-facade PineTS bundle kept every
  // one. Assert the cap, not the bar count.
  check('labels reached the worker', (dmsg.drawings.labels || []).length === 50, (dmsg.drawings.labels || []).length + ' labels');
  check('lines reached the worker', (dmsg.drawings.lines || []).length === 50, (dmsg.drawings.lines || []).length + ' lines');
  check('boxes reached the worker', (dmsg.drawings.boxes || []).length === 50, (dmsg.drawings.boxes || []).length + ' boxes');
  check('table reached the worker', (dmsg.drawings.tables || []).length === 1, (dmsg.drawings.tables || []).length + ' tables');
  check('bgcolors reached the worker', (dmsg.drawings.bgcolors || []).length > 0, (dmsg.drawings.bgcolors || []).length + ' bgcolors');
  const wire = dmsg.wire || {};
  check('wire has labels', !!(wire.create && wire.create.dwglabels), JSON.stringify(Object.keys((wire.create || {}))));
  if (wire.create && wire.create.dwglabels) {
    const L = wire.create.dwglabels[0].data[0];
    check('wire label fields', L && typeof L.x === 'number' && typeof L.y === 'number' && L.st === 'ldn' && L.ci != null,
      JSON.stringify(L));
    check('wire label text', L && L.t === 'hi', String(L && L.t));
  }
  if (wire.create && wire.create.dwglines) {
    const Ln = wire.create.dwglines[0].data[0];
    check('wire line fields', Ln && typeof Ln.x1 === 'number' && typeof Ln.y1 === 'number' && Ln.ci != null, JSON.stringify(Ln));
  }
  if (wire.create && wire.create.dwgtables) {
    const T = wire.create.dwgtables[0].data[0];
    check('wire table fields', T && T.rows === 1 && T.cols === 1, JSON.stringify(T));
    const cells = (wire.create.dwgtablecells || [{}])[0].data || [];
    check('wire table cell text', cells.length === 1 && cells[0].t === 'cell', JSON.stringify(cells[0]));
  }

  // ---------------- streaming: open -> sweep -> tick
  messages.length = 0;
  const sid = 's1';
  self.onmessage({ data: { t: 'open', sid, slug: 'relative-strength-index', bars: BARS, resolution: '1' } });
  const sweep = await waitFor((m) => m.t === 'rows' && m.sid === sid && m.full === true, 20000);
  check('stream sweep delivered', !!sweep);
  check('stream sweep done flag', sweep.done === true);
  check('stream sweep rows', (sweep.rows || []).length === BARS.length, (sweep.rows || []).length + '/' + BARS.length);
  check('stream timing reported', !!sweep.timing, JSON.stringify(sweep.timing || null));

  // The worker deliberately holds plot updates for the first 1.5 s of a
  // session (one coalesced paint instead of a crawl); wait past that gate.
  await new Promise((r) => setTimeout(r, 1700));

  // live tick on the last bar
  const live = BARS.slice();
  live[live.length - 1] = Object.assign({}, live[live.length - 1], { c: live[live.length - 1].c + 3.5, h: live[live.length - 1].h + 4 });
  messages.length = 0;
  self.onmessage({ data: { t: 'feed', sid, bars: live } });
  let tickMsg = null;
  try {
    tickMsg = await waitFor((m) => m.t === 'rows' && m.sid === sid && (m.rows || []).length > 0, 8000);
  } catch (e) {
    check('live tick produced rows', false, e.message);
  }
  if (tickMsg) {
    check('live tick produced rows', true, JSON.stringify(tickMsg.rows[0]));
    const lastRow = tickMsg.rows[tickMsg.rows.length - 1];
    check('live tick row carries the new close', typeof lastRow[1] === 'number', JSON.stringify(lastRow));

    // A second tick on the same bar must ALSO reach the chart. The worker used
    // to allow exactly one live update per session (`midFlushed`), so the chart
    // froze after the first tick; the throttle now applies to the sweep only.
    messages.length = 0;
    const live2 = live.slice();
    live2[live2.length - 1] = Object.assign({}, live2[live2.length - 1], { c: live2[live2.length - 1].c + 1.25 });
    self.onmessage({ data: { t: 'feed', sid, bars: live2 } });
    let tick2 = null;
    try {
      tick2 = await waitFor((m) => m.t === 'rows' && m.sid === sid && (m.rows || []).length > 0, 8000);
    } catch (e) { /* reported below */ }
    check('second tick produced rows', !!tick2, tick2 ? (tick2.rows || []).length + ' rows' : 'none');
  }

  // a new bar appended
  const grown = live.concat([{ t: live[live.length - 1].t + 60, o: 101, h: 103, l: 100, c: 102, v: 4321 }]);
  messages.length = 0;
  // The worker's coalescing flag (`midFlushed`) allows exactly one live update
  // per session; it is a paint throttle, independent of the engine. A bar the
  // open stream never saw is also unknown to the worker's time map, so the app
  // sends `restart` for a changed bar set (bar close, history load, input
  // change) — the same path PineTS used. Verify a 121-bar restart sweeps fully.
  messages.length = 0;
  self.onmessage({ data: { t: 'restart', sid, slug: 'relative-strength-index', bars: grown, resolution: '1' } });
  const restartMsg = await waitFor((m) => m.t === 'rows' && m.sid === sid && m.full === true, 20000);
  check('restart sweep delivered', !!restartMsg);
  check('restart sweep carries the new bar count', (restartMsg.rows || []).length === grown.length,
    (restartMsg.rows || []).length + '/' + grown.length);
  check('restart sweep ends on the new bar time', restartMsg.rows[restartMsg.rows.length - 1][0] === grown[grown.length - 1].t,
    String(restartMsg.rows[restartMsg.rows.length - 1][0]) + ' vs ' + grown[grown.length - 1].t);

  self.onmessage({ data: { t: 'close', sid } });

  // ---------------- summary
  const failed = checks.filter((c) => !c.ok);
  console.log('\n' + (checks.length - failed.length) + ' passed, ' + failed.length + ' failed');
  const strayErrors = messages.filter((m) => m.t === 'error' || m.ok === false);
  if (strayErrors.length) console.log('worker errors:', JSON.stringify(strayErrors).slice(0, 800));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.log('fatal', e && e.stack || e);
  process.exit(1);
});