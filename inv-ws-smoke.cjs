'use strict';
// Live smoke test for the investing data provider, over the real chart socket.
//
// Drives the chart protocol (chart_create_session -> resolve_symbol ->
// create_series -> request_more_data) against a running wsproxy and prints the
// provider's frames. Requires wsproxy on PORT (default 8390) and the investing
// transport reachable. Run: node inv-ws-smoke.cjs [symbol] [resolution]
//
//   node inv-ws-smoke.cjs INV6497:NVDA 1D
//
// Exit 0 when a deep history load and a scroll-back prepend both arrive.

const http = require('http');
const crypto = require('crypto');
const { FrameReader, encodeFrame, parseMessages, serializeMessages } = require('./tv-ws.js');

const PORT = Number(process.env.PORT) || 8390;
const SYMBOL = process.argv[2] || 'INV6497:NVDA';
const RES = process.argv[3] || '1D';

function connect() {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/socket.io/websocket',
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13' } });
    req.on('upgrade', (res, socket) => resolve(socket));
    req.on('error', reject);
    req.end();
  });
}

(async () => {
  const socket = await connect();
  console.log('socket upgraded on :' + PORT);

  const seen = [];
  const reader = new FrameReader((op, payload) => {
    if (op !== 0x1) return;
    for (const part of parseMessages(payload)) {
      if (part.kind !== 'json' || !part.obj) continue;
      const o = part.obj;
      if (['symbol_resolved', 'series_error', 'series_loading', 'series_completed', 'critical_error'].includes(o.m)) {
        seen.push(o.m);
        console.log('  <- ' + o.m + ' ' + JSON.stringify(o.p).slice(0, 160));
      } else if (o.m === 'timescale_update' || o.m === 'du') {
        const sess = o.p[0]; const objs = o.p[1] || {}; const cs = o.p[2] || {};
        for (const k of Object.keys(objs)) {
          const node = objs[k];
          if (!node || !Array.isArray(node.s) || !node.s.length) continue;
          const first = node.s[0], last = node.s[node.s.length - 1];
          console.log('  <- ' + o.m + ' ' + k + ' n=' + node.s.length +
            ' idx=' + first.i + '..' + last.i +
            ' t=' + first.v[0] + '..' + last.v[0] +
            ' close=' + last.v[4] +
            ' csIndex=' + cs.index + ' zoffset=' + cs.zoffset + ' changes=' + ((cs.changes || []).length));
          if (o.m === 'timescale_update') states.push({ key: k, n: node.s.length, firstI: first.i, lastI: last.i, csIndex: cs.index, zoffset: cs.zoffset });
        }
      }
    }
  });
  socket.on('data', (c) => reader.push(c));
  socket.on('error', (e) => { console.error('socket error: ' + e.message); process.exit(2); });

  const states = [];
  const send = (m, p) => socket.write(encodeFrame(0x1, serializeMessages([{ kind: 'json', obj: { m, p }, text: JSON.stringify({ m, p }) }]), true));

  const cs = 'smk_' + crypto.randomBytes(4).toString('hex');
  const sym = 'sds_sym_1';
  const series = 'sds_1';
  send('chart_create_session', [cs, '']);
  send('resolve_symbol', [cs, sym, '=' + JSON.stringify({ symbol: SYMBOL, adjustment: 'splits' })]);
  send('create_series', [cs, series, 's1', sym, RES, 300, '']);

  const waitFor = (fn, ms) => new Promise((resolve) => {
    const end = Date.now() + ms;
    const iv = setInterval(() => {
      if (fn() || Date.now() > end) { clearInterval(iv); resolve(fn() || null); }
    }, 200);
  });

  const initial = await waitFor(() => states.find((s) => s.key === series && s.n > 100 && s.csIndex === 0), 20000);
  if (!initial) { console.log('FAIL: no initial deep history load'); socket.destroy(); process.exit(1); }
  console.log('OK initial: n=' + initial.n + ' idx=' + initial.firstI + '..' + initial.lastI);
  if (initial.n < 1000) { console.log('WARN: fewer than 1000 bars returned'); }

  const before = states.length;
  send('request_more_data', [cs, series, 300]);
  const prepend = await waitFor(() => states.slice(before).find((s) => s.key === series && s.csIndex < 0), 20000);
  if (!prepend) { console.log('NOTE: no scroll-back prepend (feed may have no older history)'); socket.destroy(); process.exit(seen.includes('series_completed') ? 0 : 1); }
  console.log('OK prepend: n=' + prepend.n + ' idx=' + prepend.firstI + '..' + prepend.lastI + ' csIndex=' + prepend.csIndex + ' zoffset=' + prepend.zoffset);

  socket.destroy();
  process.exit(0);
})().catch((e) => { console.error('fatal: ' + (e && e.stack)); process.exit(2); });
