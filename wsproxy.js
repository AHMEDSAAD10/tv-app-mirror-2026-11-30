// Local WebSocket reverse proxy for the mirrored TradingView app.
//
// The app runs on http://127.0.0.1:8088, so it is cross-site to tradingview.com:
// its cookies are withheld and the Origin is rejected. This proxy re-originates
// the socket as https://www.tradingview.com and relays frames.
//
// Unlike a raw byte pipe it speaks the WebSocket framing and the TradingView
// `~m~` message codec, so tv-agg.js can serve custom intervals by fetching a
// base resolution and folding the bars locally.
'use strict';

const http = require('http');
const tls = require('tls');
const crypto = require('crypto');
const { FrameReader, encodeFrame, parseMessages, serializeMessages } = require('./tv-ws');
const { TvAggregator } = require('./tv-agg');
const { InvFeed } = require('./inv-feed');
const { createDb } = require('./app-local/db/index.js');
const { createFeedHub } = require('./app-local/feeds/index.js');
const { createTvFeed } = require('./app-local/feeds/tv.js');
const { createInvFeedAdapter } = require('./app-local/feeds/inv.js');
const { createOiFeedAdapter } = require('./app-local/feeds/oi.js');

const PORT = Number(process.env.PORT) || 8090;
// Bind address. Loopback by default (local mirror, next to serve.js). Set
// HOST=0.0.0.0 only when wsproxy runs as its own container.
const HOST = process.env.HOST || '127.0.0.1';
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// --- Bar store + feed registry (data engine) --------------------------------
// One cloud.db serves both processes (WAL); this one is the data-socket side.
// tv-agg and the investing feed write every accepted bar through it, and the
// hub exposes both sources as adapters. A store failure must never take the
// proxy down — the feeds keep serving without persistence.
let barStore = null;
try {
  barStore = createDb().bars;
} catch (e) {
  console.error('[wsproxy] bar store unavailable: ' + (e && e.message));
}
const feedHub = createFeedHub({ store: barStore });
feedHub.registerFeed('tv', createTvFeed({ store: barStore }));
feedHub.registerFeed('inv', createInvFeedAdapter({
  log: function (s) { try { console.log('[inv-feed] ' + s); } catch (e) { /* ignore */ } },
}));
// Open interest: the store's `<ticker>_OI` series, so the open-interest
// script (the one corpus script that cannot run without it) has data.
feedHub.registerFeed('oi', createOiFeedAdapter({ store: barStore }));

const aggregator = new TvAggregator({
  debug: process.env.TV_PROXY_DEBUG === '1',
  trace: process.env.TV_AGG_TRACE === '1',
  barsetRenko: process.env.TV_BARSET_RENKO !== '0',
  logPath: require('path').join(__dirname, 'proxy-debug.log'),
  store: barStore,
  onBars: function (symbol, tf, bars) { feedHub.notify(symbol, tf, bars); },
});

// Second data provider (investing.com). The symbol-search response (serve.js)
// lists investing rows alongside the TradingView ones, namespaced `INV<id>`.
// When the user picks one, the chart asks for that symbol and this adapter
// answers its series messages from investing candles instead of the upstream
// feed. Every other symbol is routed upstream unchanged.
const invFeed = new InvFeed({
  log: process.env.TV_INV_TRACE === '1' ? function (s) { try { console.log('[inv] ' + s); } catch (e) { /* ignore */ } } : function () {},
  store: barStore,
  onBars: function (symbol, tf, bars) { feedHub.notify(symbol, tf, bars); },
});

// ------------------------------------------------------- raw replay capture
// Reference capture for the feed's own replay protocol. REPLAY_CAPTURE=1 writes
// every JSON message, both directions, to a JSONL file once a replay starts;
// REPLAY_CAPTURE_ONLY=1 also bypasses the aggregator entirely, so the capture is
// the untouched feed conversation (no store windows, no rewriting).
const captureOn = process.env.REPLAY_CAPTURE === '1';
const captureOnly = captureOn && process.env.REPLAY_CAPTURE_ONLY === '1';
let captureArmed = captureOnly;
let captureStream = null;
if (captureOn) {
  const file = process.env.REPLAY_CAPTURE_FILE ||
    require('path').join(__dirname, 'replay-capture.log');
  captureStream = require('fs').createWriteStream(file, { flags: 'a' });
  console.log('[wsproxy] replay capture -> ' + file + (captureOnly ? ' (aggregator bypassed)' : ''));
}
// Keep scalars, collapse every array to its length + edges, and recurse one
// level into objects. A 300-bar changeset becomes a readable shape, never 40 KB.
function captureShape(v, depth) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    const out = { __arr: v.length };
    if (v.length) out.first = captureShape(v[0], depth + 1);
    if (v.length > 1) out.last = captureShape(v[v.length - 1], depth + 1);
    return out;
  }
  if (depth >= 2) return { __keys: Object.keys(v) };
  const out = {};
  for (const k of Object.keys(v)) out[k] = captureShape(v[k], depth + 1);
  return out;
}
function captureMessage(part, dir) {
  if (!captureStream || !part || part.kind !== 'json' || !part.obj) return;
  const obj = part.obj;
  const m = obj && typeof obj.m === 'string' ? obj.m : '';
  if (!captureArmed) {
    if (/^replay_/.test(m)) captureArmed = true;
    else return;
  }
  const text = JSON.stringify(obj);
  let json;
  if (text.length <= 8000) json = obj;
  else json = { m: obj.m, p: captureShape(obj.p, 0), __bytes: text.length };
  const p = Array.isArray(obj.p) ? obj.p : [];
  const line = JSON.stringify({
    at: new Date().toISOString(),
    dir: dir,
    m: obj.m,
    p0: typeof p[0] === 'string' ? p[0] : null,
    p1: typeof p[1] === 'string' ? p[1] : null,
    bytes: text.length,
    json: json,
  });
  try { captureStream.write(line + '\n'); } catch (e) { /* ignore */ }
}

// -------------------------------------------------------------- push registry
// The mirror's pushstream client subscribes to the `pricealerts` channel over
// `/message-pipe`. serve.js (the single writer) owns the alert engine but cannot
// see the chart feed or those sockets; it POSTs finished messages to `/_push`
// and this proxy fans them out here.
const pushSockets = new Set(); // raw client sockets that subscribed to /message-pipe
let pushFrameId = 0;

function broadcastPush(channel, text) {
  if (!pushSockets.size) return;
  // The client multiplexer dispatches on `text.channel` and hands `text.content`
  // to the channel handlers, so the payload must be nested inside that envelope.
  const obj = { id: ++pushFrameId, channel: channel, text: { channel: channel, content: text } };
  const payload = serializeMessages([{ kind: 'json', obj: obj, text: JSON.stringify(obj) }]);
  for (const sock of pushSockets) {
    try { sock.write(encodeFrame(0x1, payload, false)); } catch { /* closed */ }
  }
}

// ------------------------------------------------------------- alert price tap
// serve.js owns the alert engine and cannot see the chart feed; this proxy can.
// It posts the latest close of every resolved series to /api/local/tick, which
// is what makes a mirror alert fire. Batched to at most one request per 250 ms.
const SERVE_PORT = Number(process.env.SERVE_PORT) || 8288;
const TICK_URL = 'http://127.0.0.1:' + SERVE_PORT + '/api/local/tick';
// The protocol resolves a symbol key (`sds_sym_1`) to a symbol descriptor, then
// binds a data series key (`sds_1`) to that symbol key in create_series. Both
// hops are needed to turn a bar update into a symbol.
const symbolResolves = new Map();   // "<session>|<symbolKey>" -> symbol descriptor
const seriesSymbolKeys = new Map(); // "<session>|<seriesKey>" -> "<session>|<symbolKey>"
const pendingTicks = new Map();  // symbol descriptor -> { price, barTimeMs, resolution }
// create_series / modify_series carry the chart interval at p[4]. serve.js needs
// it to stamp new alerts onto the chart's interval, because the alerts editor
// posts resolution "1" and the chart only draws an alert line whose resolution
// matches its own.
const sessionResolutions = new Map(); // "<session>" -> resolution string
let tickTimer = null;

function flushTicks() {
  tickTimer = null;
  if (!pendingTicks.size) return;
  const ticks = [];
  for (const [symbol, t] of pendingTicks) ticks.push({ symbol: symbol, price: t.price, barTimeMs: t.barTimeMs, resolution: t.resolution });
  pendingTicks.clear();
  if (process.env.TV_ALERT_TAP_DEBUG === '1') console.log('[alert-tap] POST ' + ticks.length + ' ticks -> ' + TICK_URL + ' ' + JSON.stringify(ticks).slice(0, 200));
  const body = JSON.stringify({ ticks: ticks });
  const req = http.request(TICK_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
  }, (r) => r.resume());
  req.on('error', () => { /* serve not up yet; next tick retries */ });
  req.end(body);
}

function queueTick(symbol, price, barTimeMs, resolution) {
  if (typeof symbol !== 'string' || !symbol || typeof price !== 'number' || !isFinite(price)) return;
  pendingTicks.set(symbol, { price: price, barTimeMs: barTimeMs, resolution: resolution || null });
  if (!tickTimer) tickTimer = setTimeout(flushTicks, 250);
}

// Learn which symbol each series carries from the chart's own resolve_symbol,
// then read the last close out of every bar update. Both timescale_update and
// du carry their series map at p[1]: { seriesKey: { s: [{ i, v:[t,o,h,l,c,v] }] } }.
function tapPriceMessage(obj, fromClient) {
  const m = obj && obj.m;
  if (!m) return;
  const p = obj.p;
  const dbg = process.env.TV_ALERT_TAP_DEBUG === '1';
  if (fromClient) {
    if (m === 'resolve_symbol' && Array.isArray(p) && p.length >= 3 && typeof p[1] === 'string') {
      symbolResolves.set(String(p[0]) + '|' + String(p[1]), p[2]);
      if (dbg) console.log('[alert-tap] resolve ' + String(p[0]) + '|' + String(p[1]) + ' = ' + typeof p[2] + ':' + String(p[2]).slice(0, 90));
    } else if (m === 'create_series' && Array.isArray(p) && p.length >= 4 &&
        typeof p[1] === 'string' && typeof p[3] === 'string') {
      seriesSymbolKeys.set(String(p[0]) + '|' + String(p[1]), String(p[0]) + '|' + String(p[3]));
      if (typeof p[4] === 'string' && p[4]) sessionResolutions.set(String(p[0]), p[4]);
      if (dbg) console.log('[alert-tap] series ' + String(p[0]) + '|' + String(p[1]) + ' -> ' + String(p[0]) + '|' + String(p[3]) + ' res=' + String(p[4]));
    } else if (m === 'modify_series' && Array.isArray(p) && p.length >= 5 &&
        typeof p[0] === 'string' && typeof p[4] === 'string' && p[4]) {
      sessionResolutions.set(String(p[0]), p[4]);
      if (dbg) console.log('[alert-tap] interval ' + String(p[0]) + ' = ' + p[4]);
    } else if (m === 'remove_series' && Array.isArray(p) && p.length >= 2 && typeof p[1] === 'string') {
      seriesSymbolKeys.delete(String(p[0]) + '|' + String(p[1]));
    }
    return;
  }
  if ((m === 'timescale_update' || m === 'du') && Array.isArray(p) && p.length >= 2 &&
      p[1] && typeof p[1] === 'object') {
    const session = String(p[0]);
    const objects = p[1];
    if (dbg) {
      console.log('[alert-tap] ' + m + ' session=' + session + ' keys=' + Object.keys(objects).slice(0, 4).join(',') + ' symbol=' + symbolFor(session, Object.keys(objects)[0]) + ' n=' + (objects[Object.keys(objects)[0]] && objects[Object.keys(objects)[0]].s ? objects[Object.keys(objects)[0]].s.length : '?'));
    }
    for (const key of Object.keys(objects)) {
      const node = objects[key];
      if (!node || !Array.isArray(node.s) || !node.s.length) continue;
      const last = node.s[node.s.length - 1];
      if (!last || !Array.isArray(last.v) || typeof last.v[4] !== 'number') continue;
      const symbol = symbolFor(session, key);
      if (symbol) queueTick(symbol, last.v[4], typeof last.v[0] === 'number' ? last.v[0] * 1000 : undefined, sessionResolutions.get(session));
    }
  }
}

// seriesKey -> symbol descriptor, via the create_series binding and the symbol
// resolve it points at.
function symbolFor(session, seriesKey) {
  const symKey = seriesSymbolKeys.get(session + '|' + seriesKey);
  return symKey ? symbolResolves.get(symKey) : null;
}

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  // Browser health probes: the pushstream client pings `/ping` in a loop. The
  // old blanket 426 made every probe a failed, CORS-blocked request, so the
  // console filled with errors. Answer it normally instead.
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': '*',
    });
    res.end();
    return;
  }
  if (url === '/ping') {
    res.writeHead(200, {
      'Content-Type': 'text/plain',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    });
    res.end('ok');
    return;
  }
  // serve.js posts every alert push message here; fan it out to the pages that
  // subscribed to /message-pipe. Answering 204 keeps serve.js's request cheap.
  if (url === '/_push' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1 << 20) req.destroy(); });
    req.on('end', () => {
      let msg = null;
      try { msg = JSON.parse(body); } catch { /* ignore malformed */ }
      if (msg && msg.channel) broadcastPush(msg.channel, msg.text);
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
      res.end();
    });
    return;
  }
  res.writeHead(426, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
  res.end('websocket upgrade required');
});

server.on('upgrade', (req, clientSocket, head) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { clientSocket.destroy(); return; }
  const path = req.url || '/';

  // Pushstream (`/message-pipe...`) is not needed by this client: it computes
  // studies locally and pulls bars over the chart data socket. Upstream refuses
  // the handshake, which made the browser reconnect in a tight loop and flood
  // the console. Accept the connection here and never send anything, so the
  // client sees a healthy, idle socket.
  if (path.startsWith('/message-pipe')) {
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    try {
      clientSocket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
      );
    } catch { /* ignore */ }
    clientSocket.on('data', () => { /* discard frames */ });
    // Keep the socket so serve.js's push messages can reach this page.
    pushSockets.add(clientSocket);
    const drop = () => pushSockets.delete(clientSocket);
    clientSocket.on('close', drop);
    clientSocket.on('error', () => { drop(); try { clientSocket.destroy(); } catch { /* ignore */ } });
    return;
  }

  const host = 'data.tradingview.com';

  clientSocket.pause();

  const upstream = tls.connect({ host, port: 443, servername: host }, () => {
    const lines = [
      `GET ${path} HTTP/1.1`,
      `Host: ${host}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${key}`,
      'Sec-WebSocket-Version: 13',
      'Origin: https://www.tradingview.com',
      `User-Agent: ${req.headers['user-agent'] || 'Mozilla/5.0'}`,
      'Accept-Language: en-US,en;q=0.9',
    ];
    upstream.write(lines.join('\r\n') + '\r\n\r\n');
  });

  let handshakeBuf = Buffer.alloc(0);
  let handshook = false;

  const toClient = (opcode, payload) => {
    try { clientSocket.write(encodeFrame(opcode, payload, false)); } catch { /* closed */ }
  };
  const toUpstream = (opcode, payload) => {
    try { upstream.write(encodeFrame(opcode, payload, true)); } catch { /* closed */ }
  };

  const sendClientJson = (obj) =>
    toClient(0x1, serializeMessages([{ kind: 'json', obj, text: JSON.stringify(obj) }]));
  const sendUpstreamJson = (obj) =>
    toUpstream(0x1, serializeMessages([{ kind: 'json', obj, text: JSON.stringify(obj) }]));

  // Bar Replay autoplay for intraday resolutions. The free feed refuses
  // `replay_start` on intraday, so drive autoplay from the prefetched cache
  // with the same local one-bar advance used by Forward.
  const replayTimers = new Map();
  const localStep = process.env.TV_REPLAY_LOCAL_STEP !== '0';
  const rawStep = process.env.TV_REPLAY_RAW_STEP === '1';
  const prefetchOn = process.env.TV_REPLAY_PREFETCH !== '0';
  let autoSeq = 0;
  const stopAuto = (session) => {
    const t = replayTimers.get(session);
    if (t) { clearInterval(t); replayTimers.delete(session); }
  };

  // Advance one bar from the prefetched cache and hand the chart a one-bar
  // `du` delta — the same message shape the feed sends natively for daily
  // replay, so the chart appends instantly instead of reloading 300 bars.
  const localAdvance = (session, turn) => {
    const info = aggregator.replayInfo(session);
    if (!info || !info.resSec || !info.seriesKey) return false;
    // Store-driven replay (data engine, Task 5): the next bar comes straight
    // from the stored series — one bar of the chosen timeframe, no feed
    // round-trip, no prefetch. The feed's own reload is swallowed and its
    // live deltas are dropped for replay series, so the store is the only
    // source while the replay runs.
    if (aggregator.replayFromStore && aggregator.replayStore) {
      const stepped = aggregator.replayStore.step(session);
      if (stepped) {
        const bar = stepped.bar;
        sendClientJson({ m: 'replay_ok', p: [session, turn] });
        sendClientJson({ m: 'replay_point', p: [session, stepped.nextPoint] });
        // Same node shape the feed sends on a daily step: version stamp (`t`),
        // nonseries descriptor, and the next bar close so the price axis
        // countdown and the bar append both land.
        const ver = info.version || 's1';
        const idx = aggregator.nextClientIndex(session);
        sendClientJson({
          m: 'du',
          p: [info.dataSession, {
            [info.seriesKey]: {
              s: [{ i: idx, v: [bar.t, bar.o, bar.h, bar.l, bar.c, bar.v] }],
              ns: { d: '', indexes: 'nochange' },
              t: ver,
              lbs: { bar_close_time: bar.t + info.resSec },
            },
          }],
        });
        return true;
      }
      // End of the stored data: resolve the turn, signal end-of-data once,
      // then every further step only resolves the turn (a no-op).
      sendClientJson({ m: 'replay_ok', p: [session, turn] });
      if (!info.storeEnded) {
        info.storeEnded = true;
        sendClientJson({ m: 'replay_data_end', p: [session] });
        stopAuto(session);
      }
      return true;
    }
    const now = Math.floor(Date.now() / 1000);
    const maxTime = now - info.resSec; // last completed bar
    const entry = aggregator.takeNextBar(session, maxTime);
    if (!entry) {
      if (prefetchOn) aggregator.beginPrefetch(session);
      return false;
    }
    const nextPoint = entry.v[0] + info.resSec - 1;
    if (nextPoint > now) return false;
    aggregator.setReplayPoint(session, nextPoint);
    sendClientJson({ m: 'replay_ok', p: [session, turn] });
    sendClientJson({ m: 'replay_point', p: [session, nextPoint] });
    const ver2 = info.version || 's1';
    sendClientJson({
      m: 'du',
      p: [info.dataSession, {
        [info.seriesKey]: {
          s: [{ i: aggregator.nextClientIndex(session), v: entry.v }],
          ns: { d: '', indexes: 'nochange' },
          t: ver2,
          lbs: { bar_close_time: entry.v[0] + info.resSec },
        },
      }],
    });
    aggregator.consumeBar(session, entry.v[0]);
    // Refill with margin only when the run of ready bars gets short. History
    // normally covers the run up to the live edge, so this rarely fires.
    if (prefetchOn && aggregator.availableAhead(session, maxTime) < 50) aggregator.beginPrefetch(session);
    return true;
  };

  // Prefetch the next block in the background; the reply is swallowed by the
  // aggregator so the chart never sees a reload.
  const kickPrefetch = (session) => {
    const msg = aggregator.beginPrefetch(session);
    if (msg) sendUpstreamJson(msg);
  };

  const startAuto = (session, speed) => {
    stopAuto(session);
    let delay = Number(speed);
    if (!isFinite(delay) || delay < 150) delay = 150;
    if (delay > 5000) delay = 5000;
    if (prefetchOn) aggregator.log('AGG autoplay start session=' + session + ' requested=' + speed + ' delay=' + delay);
    const timer = setInterval(() => {
      const info = aggregator.replayInfo(session);
      if (!info || !info.resSec) { stopAuto(session); return; }
      if (!localAdvance(session, 'aggauto' + (autoSeq++))) {
        const now = Math.floor(Date.now() / 1000);
        if (typeof info.point === 'number' && info.point + info.resSec > now) {
          // Reached the live edge: stop autoplay and end replay, as native
          // replay does at the end of data.
          aggregator.log('AGG autoplay end-of-data session=' + session);
          stopAuto(session);
          sendClientJson({ m: 'replay_ok', p: [session, 'aggauto' + (autoSeq++)] });
          sendClientJson({ m: 'replay_data_end', p: [session] });
          return;
        }
        // Cache empty: keep the prefetch warm and skip this tick.
        kickPrefetch(session);
      }
    }, delay);
    replayTimers.set(session, timer);
  };

  // Watchdog: keeps the replay state machine from deadlocking (a reset held on a
  // prefetch that never finishes, or a prefetch that never completes).
  const sweeper = setInterval(() => {
    const acts = aggregator.sweep(Date.now());
    for (const act of acts) {
      if (act.up) sendUpstreamJson(act.up);
      if (act.client) sendClientJson(act.client);
    }
  }, 300);

  let loggedSession = false;
  // Chart sessions seen on this socket: investing pollers are per session, so
  // closing the tab must stop them.
  const connSessions = new Set();
  const handleText = (raw, fromClient) => {
    const parts = parseMessages(raw);
    if (captureOn) {
      for (const part of parts) captureMessage(part, fromClient ? 'C2S' : 'S2C');
      if (captureOnly) {
        const payload = serializeMessages(parts);
        if (fromClient) toUpstream(0x1, payload);
        else toClient(0x1, payload);
        return;
      }
    }
    if (fromClient) {
      for (const tp of parts) {
        const o = tp.obj;
        if (o && Array.isArray(o.p) && typeof o.p[0] === 'string') connSessions.add(o.p[0]);
      }
    }
    // Alert price tap: learn symbols from resolve_symbol and feed the last close
    // of every bar update to serve.js. Runs on the raw feed objects, before the
    // aggregator rewrites them.
    for (const tp of parts) {
      if (tp.kind === 'json' && tp.obj) tapPriceMessage(tp.obj, fromClient);
    }
    const outParts = [];
    if (process.env.TV_AGG_TRACE === '1') {
      for (const p of parts) {
        if (!p.obj) continue;
        if (!fromClient && !loggedSession && /session|protocol|hello/i.test(p.obj.m || '')) {
          loggedSession = true;
          aggregator.log('[SESSION] ' + p.obj.m + ' ' + JSON.stringify(p.obj.p).slice(0, 600));
        }
      }
    }
    for (const part of parts) {
      if (part.kind !== 'json' || !part.obj) { outParts.push(part); continue; }
      if (fromClient) {
        // Investing symbols (`INV<id>`) are answered here from investing candles
        // (deeper history) instead of the upstream feed; every other message,
        // including TradingView and INTERNAL: series, is forwarded unchanged.
        if (invFeed.route(part.obj, sendClientJson)) continue;
        const m = part.obj.m;
        if (m === 'replay_start') {
          const info = aggregator.replayInfo(part.obj.p[0]);
          if (info && info.resSec > 0 && info.resSec < 86400) {
            sendClientJson({ m: 'replay_ok', p: [part.obj.p[0], part.obj.p[1]] });
            startAuto(part.obj.p[0], part.obj.p[2]);
            continue;
          }
        } else if (m === 'replay_stop') {
          // Stop autoplay here, then let the aggregator end the replay session
          // and answer: an exit must also clear the store cursor and the
          // swallow entries, otherwise the chart stays frozen at the point.
          stopAuto(part.obj.p[0]);
        } else if (m === 'replay_delete_session') {
          stopAuto(part.obj.p[0]);
        } else if (m === 'replay_step' && rawStep) {
          // Diagnostic: let the feed answer an intraday step directly.
          outParts.push(part);
          continue;
        } else if (m === 'replay_step' && localStep) {
          // Intraday: the feed refuses to step a replay series it never
          // registered, and `replay_reset` reloads the whole series (300 bars)
          // on every step. Serve the next bar from the prefetched cache as a
          // one-bar `du` delta instead.
          const session = part.obj.p[0];
          const turn = part.obj.p[1];
          const count = Number(part.obj.p[2]) || 1;
          const info = aggregator.replayInfo(session);
          if (info && info.resSec > 0 && info.resSec < 86400) {
            if (localAdvance(session, turn)) continue;
            const now = Math.floor(Date.now() / 1000);
            if (count === 1 && typeof info.point === 'number' &&
                info.point + info.resSec > now) {
              // The point already sits at the live edge: there is no next bar.
              // Resolve the step and signal end-of-data so autoplay stops
              // instead of spinning forever.
              aggregator.log('AGG step at live edge session=' + session + ' point=' + info.point);
              sendClientJson({ m: 'replay_ok', p: [session, turn] });
              sendClientJson({ m: 'replay_data_end', p: [session] });
              continue;
            }
            if (prefetchOn) kickPrefetch(session);
            if (aggregator.isPrefetching(session)) {
              // A refill is in flight; acknowledge so the click resolves and
              // let the next attempt use the freshly cached bars.
              sendClientJson({ m: 'replay_ok', p: [session, turn] });
              continue;
            }
            // No prefetch running and no cached bar. Fall back to the feed's own
            // reset so Forward still moves (slower, but never frozen).
            const nextPoint = typeof info.point === 'number'
              ? info.point + count * info.resSec : null;
            if (nextPoint !== null && nextPoint <= now) {
              aggregator.setReplayPoint(session, nextPoint);
              sendUpstreamJson({ m: 'replay_reset', p: [session, turn, nextPoint] });
              continue;
            }
          }
        }
        const res = aggregator.onClientMessage(part.obj, sendClientJson);
        if (res == null) continue;
        const list = Array.isArray(res) ? res : [res];
        for (const one of list) outParts.push({ kind: 'json', obj: one, text: JSON.stringify(one) });
      } else {
        const res = aggregator.onServerMessage(part.obj);
        if (res == null) continue;
        if (part.obj.m === 'series_completed') {
          const sid = aggregator.activeReplaySession();
          if (res.length) {
            // The chart just got its own series; prefetch the next block in the
            // background so Forward/Play can step without a reload.
            if (prefetchOn && sid && part.obj.p[2] === 'replay') kickPrefetch(sid);
          } else if (sid) {
            // A background prefetch reload just finished; release any reset the
            // chart asked for while it was in flight.
            const pr = aggregator.takePendingReset(sid);
            if (pr) sendUpstreamJson(pr);
          }
        }
        for (const msg of res) outParts.push({ kind: 'json', obj: msg, text: JSON.stringify(msg) });
      }
    }
    if (!outParts.length) return;
    const payload = serializeMessages(outParts);
    if (fromClient) toUpstream(0x1, payload);
    else toClient(0x1, payload);
  };

  const handleFrame = (opcode, payload, fromClient) => {
    if (opcode === 0x1) { handleText(payload, fromClient); return; }
    // Binary frames: pass through untouched.
    if (fromClient) toUpstream(opcode, payload);
    else toClient(opcode, payload);
  };

  const clientReader = new FrameReader((opcode, payload) => handleFrame(opcode, payload, true));
  const upstreamReader = new FrameReader((opcode, payload) => handleFrame(opcode, payload, false));

  upstream.on('data', (chunk) => {
    if (handshook) { upstreamReader.push(chunk); return; }
    handshakeBuf = Buffer.concat([handshakeBuf, chunk]);
    const idx = handshakeBuf.indexOf('\r\n\r\n');
    if (idx < 0) return;
    handshook = true;
    const statusLine = handshakeBuf.slice(0, handshakeBuf.indexOf('\r\n')).toString('latin1');
    if (!/ 101 /.test(statusLine)) {
      clientSocket.write(handshakeBuf);
      clientSocket.end();
      upstream.destroy();
      return;
    }
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    clientSocket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    const rest = handshakeBuf.slice(idx + 4);
    clientSocket.on('data', (c) => clientReader.push(c));
    if (head && head.length) clientReader.push(head);
    if (rest.length) upstreamReader.push(rest);
    clientSocket.resume();
  });

  upstream.on('error', () => { try { clientSocket.destroy(); } catch { /* ignore */ } });
  clientSocket.on('error', () => { try { upstream.destroy(); } catch { /* ignore */ } });
  const clearTimers = () => {
    replayTimers.forEach((t) => clearInterval(t));
    replayTimers.clear();
    clearInterval(sweeper);
    for (const s of connSessions) invFeed.dropSession(s);
    connSessions.clear();
  };
  clientSocket.on('close', () => { clearTimers(); try { upstream.destroy(); } catch { /* ignore */ } });
  upstream.on('close', () => { clearTimers(); try { clientSocket.destroy(); } catch { /* ignore */ } });
});

server.listen(PORT, HOST, () => {
  console.log('ws proxy on ws://' + HOST + ':' + PORT + (process.env.TV_PROXY_DEBUG === '1' ? ' [debug]' : ''));
});