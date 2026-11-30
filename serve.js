// Local static server for the mirrored TradingView app build.
// Serves the extracted mirror and rewrites absolute tradingview URLs to local paths.
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const https = require('https');
const zlib = require('zlib');
const { scriptKeyOf, hashOfInputs } = require('./app-local/data/study-cache.js');
const { aggregateFromStore } = require('./app-local/data/aggregate.js');
const { applyJsPatches, applyHtmlPatches } = require('./patches');
const symbolsApi = require('./symbols-api');
const { createStore } = require('./store');
// Colour normaliser shared with the Pine metainfo compiler: PineTS emits
// `#RRGGBBAA`, which the chart's colour parser rejects; strip to rgba().
let deepColorFix = (v) => v;
try { deepColorFix = require('./pine-local').deepColorFix || deepColorFix; } catch (e) {}
// Local alert evaluator (P1). Pure module: it holds the price cache and the
// active alert set and reports fires; serve.js persists and pushes them.
const { createAlertsEngine } = require('./app-local/alerts-engine');
// P0 cloud backend (app-local/): owner-scoped resources, scripts, drawings.
// Loaded defensively and routed under /api/cloud/*, which the mirrored UI does
// not call yet — so a broken/missing database can never take the mirror down.
let cloudApi = null;
try {
  cloudApi = require('./app-local/api');
} catch (e) {
  console.error('[cloud] API disabled:', e.message);
}

// Lazy handle to the cloud database for handlers that now read/write through
// it (P1 wiring). Returns null — and keeps the mirror serving from its legacy
// stores — whenever the backend is missing or broken.
function cloudDb() {
  if (!cloudApi) return null;
  try { return cloudApi.getCloudDb(); } catch { return null; }
}

const ROOT = __dirname;
// One persistence layer for the whole mirror (see store.js): layouts, chart
// storage / drawings, terminal storage / templates and app settings all live
// behind this single API. The backend is pluggable (local files today,
// Supabase later) and no feature writes its own bespoke file.
const dataStore = createStore(ROOT);
// Local Pine editor persistence: save/list/get/translate/rename/delete for the
// user's own scripts, answered from data/pineScripts.json and compiled by
// PineTS. Loaded defensively so a broken store can never take the mirror down.
let pineLocal = null;
try {
  pineLocal = require('./pine-local').createPineLocal({ store: dataStore, root: ROOT });
} catch (e) {
  console.error('[pine-local] disabled:', e.message);
}
// Public/community Pine scripts (published scripts): fetched on demand from
// pine-facade, normalized v4->v5 (pine-v4.js) and compiled to metaInfo by
// PineTS, so Trending/Top/Editors'-picks scripts render on the chart.
let pinePub = null;
try {
  pinePub = require('./pine-pub').createPinePub({ root: ROOT });
} catch (e) {
  console.error('[pine-pub] disabled:', e.message);
}
// Allow running this copy alongside the original app (which owns 8088/8090)
// by overriding the HTTP port and the WS proxy the page is pointed at.
const PORT = Number(process.env.PORT) || 8088;
const WS_PROXY = process.env.WS_PROXY || '127.0.0.1:8090';
// Bind address. Loopback by default (the local mirror). In a container or
// behind a cloud reverse proxy set HOST=0.0.0.0 so the published port is
// reachable from outside the process.
const HOST = process.env.HOST || '127.0.0.1';
// No token, no account, no signin anywhere in our code: the page carries no
// credential of any kind (patches.js removes the identity from the HTML), and
// the data feed session simply works as TradingView's own anonymous protocol.

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

const hosts = new Set(
  fs.readdirSync(ROOT).filter(n => {
    try { return fs.statSync(path.join(ROOT, n)).isDirectory(); } catch { return false; }
  })
);

// Log each file's applied patches once, so the console isn't spammed.
const servedPatches = new Set();

function rewrite(text) {
  // https://host/path  or  //host/path  ->  /host/path  (only for mirrored hosts)
  text = text.replace(/(?:https?:)?\/\/([a-z0-9.-]+)\//gi, (m, host) => {
    if (hosts.has(host)) return '/' + host + '/';
    return m;
  });
  // Route the live feed through the local WS proxy (re-originates as tradingview.com).
  text = text
    .split('window.WEBSOCKET_HOST = "data.tradingview.com"')
    .join('window.WEBSOCKET_HOST = "' + WS_PROXY + '"')
    // The stubbed account is top-tier, so the client picks the "pro" data host
    // (`WEBSOCKET_PRO_HOST`) for the chart socket. It was never rewritten, so
    // the page opened a real socket to prodata.tradingview.com, which fails and
    // the client reconnects in a tight loop — that storm is what made symbol /
    // timeframe changes stall. Route it (and the deep-backtest host) through the
    // same local proxy as the normal data host.
    .split('window.WEBSOCKET_PRO_HOST = "prodata.tradingview.com"')
    .join('window.WEBSOCKET_PRO_HOST = "' + WS_PROXY + '"')
    .split('window.WEBSOCKET_HOST_FOR_DEEP_BACKTESTING = "history-data.tradingview.com"')
    .join('window.WEBSOCKET_HOST_FOR_DEEP_BACKTESTING = "' + WS_PROXY + '"')
    .split('window.PUSHSTREAM_URL = "wss://pushstream.tradingview.com"')
    .join('window.PUSHSTREAM_URL = "ws://' + WS_PROXY + '"')
    .split('e.pathname+="socket.io/websocket",e.protocol="wss:"')
    .join('e.pathname+="socket.io/websocket",e.protocol="ws:"')
    .split('new URL("wss://"+e)')
    .join('new URL("ws://"+e)')
    .split('"wss:"!==t.protocol&&"https:"!==t.protocol')
    .join('"ws:"!==t.protocol&&"wss:"!==t.protocol&&"https:"!==t.protocol');
  return text;
}

function send(res, code, body, type) {
  res.writeHead(code, {
    'Content-Type': type || 'text/plain; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

// Re-originate an HTTP API to TradingView, preserving the query string and body.
// Used for symbol search and the public community/script-library endpoints that
// the capture omitted (the dialog's "Editors' picks / Top / Trending" tabs).
function proxyUpstream(hostname, req, res, upstreamPath, label) {
  const target = url.parse(req.url);
  const opts = {
    protocol: 'https:',
    hostname: hostname,
    port: 443,
    method: req.method,
    path: upstreamPath + (target.search || ''),
    headers: {
      'Accept': req.headers['accept'] || 'application/json',
      'Accept-Language': req.headers['accept-language'] || 'en-US,en;q=0.9',
      'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0',
      'Origin': 'https://www.tradingview.com',
      'Referer': 'https://www.tradingview.com/',
    },
  };
  if (req.headers['content-type']) opts.headers['Content-Type'] = req.headers['content-type'];
  // No cookies are ever forwarded upstream: requests carry no account state.

  const up = https.request(opts, (ur) => {
    res.writeHead(ur.statusCode || 502, {
      'Content-Type': ur.headers['content-type'] || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    ur.pipe(res);
  });
  up.on('error', (e) => {
    console.error((label || hostname) + ' proxy error:', e.message);
    if (!res.headersSent) send(res, 502, JSON.stringify({ error: 'upstream unavailable' }), 'application/json; charset=utf-8');
    else res.end();
  });
  req.pipe(up);
}

// Re-originate symbol search to TradingView. The response is buffered so that
// investing.com rows can be appended to the same list: one search lists both
// providers' matches, and each row's source label says which one it is.
let invProvider = null;
try {
  invProvider = require('./inv-provider.js');
} catch (e) {
  console.error('[inv] provider disabled:', e.message);
}

// TradingView search tab (`search_type`) -> investing asset classes to include.
// Tabs not listed here (the default "All" and the empty-query case) are unfiltered.
const INV_TAB_TYPES = {
  stocks: ['stock'],
  funds: ['fund'],
  futures: ['futures'],
  forex: ['forex'],
  crypto: ['crypto'],
  indices: ['index'],
};

// One investing search row -> a TradingView symbol-search row. `symbol` is the
// ticker the client turns into the proName's name part; `prefix` (`INV<id>`)
// becomes the namespace the chart-data proxy routes by; `exchange` is the
// source label the user sees, so the investing row reads "Investing.com".
function invRowToSearchRow(r) {
  const ticker = String(r.name || '').trim();
  if (!ticker || r.id == null) return null;
  return {
    symbol: ticker,
    description: r.description || ticker,
    type: r.type || 'stock',
    exchange: 'Investing.com',
    prefix: 'INV' + r.id,
    currency_code: r.currency || '',
    logoid: '',
    source2: { id: 'INVESTING', name: 'Investing.com', description: 'Investing.com' },
    source_id: 'INVESTING',
  };
}

// The dialog debounces then fires a short burst of queries (GO, GOL, GOLD...),
// and the investing endpoint throttles concurrent calls: the last — and only
// displayed — query used to queue behind the others and miss the wait cap.
// Coalesce instead: only the newest query in a burst is searched; identical
// queries are cached and share one in-flight request.
let invSeq = 0;
const invCache = new Map();      // text -> { at, rows }
const invInflight = new Map();   // text -> Promise<rows>
const INV_CACHE_MS = 120000;
const INV_DEBOUNCE_MS = 120;
const INV_WAIT_MS = 5000;
// Where the investing rows land in the merged list, and how many. The user
// wants them visible without scrolling (slots ~10-20), not appended at the
// bottom: keep the first TradingView rows, then the investing block, then the
// rest of the TradingView rows.
const INV_INSERT_AT = 10;
const INV_MAX_ROWS = 10;

function invSearchFor(text) {
  const hit = invCache.get(text);
  if (hit && Date.now() - hit.at < INV_CACHE_MS) return Promise.resolve(hit.rows);
  if (invInflight.has(text)) return invInflight.get(text);
  const mySeq = ++invSeq;
  return new Promise((resolve) => setTimeout(resolve, INV_DEBOUNCE_MS)).then(() => {
    // A newer query arrived while we waited, so it supersedes this one.
    if (mySeq !== invSeq) return null;
    const p = Promise.resolve()
      .then(() => invProvider.search(text))
      .then((rows) => {
        const safe = Array.isArray(rows) ? rows : [];
        invCache.set(text, { at: Date.now(), rows: safe });
        invInflight.delete(text);
        return safe;
      })
      .catch(() => { invInflight.delete(text); return []; });
    invInflight.set(text, p);
    return p;
  });
}

function proxySymbolSearch(req, res, upstreamPath) {
  const q = url.parse(req.url, true).query || {};
  const text = typeof q.text === 'string' ? q.text.trim() : '';
  // Only the v3 symbol-search list, and only when the user typed something.
  // Everything else (recommendations, ISIN/CUSIP, other symbol-search paths) is
  // passed straight through, unchanged.
  if (!invProvider || !text || upstreamPath.indexOf('/symbol_search/') !== 0) {
    return proxyUpstream('symbol-search.tradingview.com', req, res, upstreamPath, 'symbol-search');
  }

  const target = url.parse(req.url);
  const opts = {
    protocol: 'https:',
    hostname: 'symbol-search.tradingview.com',
    port: 443,
    method: req.method,
    path: upstreamPath + (target.search || ''),
    headers: {
      'Accept': req.headers['accept'] || 'application/json',
      'Accept-Language': req.headers['accept-language'] || 'en-US,en;q=0.9',
      'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0',
      'Origin': 'https://www.tradingview.com',
      'Referer': 'https://www.tradingview.com/',
    },
  };

  // investing rows are a nicety: if the second provider is slow, send
  // TradingView's answer without holding the dialog.
  const invRows = invProvider
    ? Promise.race([
      invSearchFor(text),
      new Promise((resolve) => setTimeout(() => resolve(null), INV_WAIT_MS)),
    ])
    : Promise.resolve(null);

  const up = https.request(opts, (ur) => {
    const chunks = [];
    ur.on('data', (c) => chunks.push(c));
    ur.on('end', () => {
      const ctype = ur.headers['content-type'] || '';
      const body = Buffer.concat(chunks);
      let parsed = null;
      try { parsed = JSON.parse(body.toString('utf8')); } catch { parsed = null; }
      if (!parsed || !Array.isArray(parsed.symbols)) {
        return send(res, ur.statusCode || 502, body, ctype || 'application/json; charset=utf-8');
      }
      const allow = INV_TAB_TYPES[String(q.search_type || '').toLowerCase()];
      invRows.then((rows) => {
        const extra = (rows || []).map(invRowToSearchRow)
          .filter((r) => r && (!allow || allow.indexOf(r.type) >= 0))
          .slice(0, INV_MAX_ROWS);
        // Splice the investing block in after the first TradingView rows so it
        // is visible without scrolling, instead of at the bottom of the list.
        const tv = parsed.symbols;
        const at = Math.min(INV_INSERT_AT, tv.length);
        parsed.symbols = tv.slice(0, at).concat(extra, tv.slice(at));
        send(res, ur.statusCode || 200, JSON.stringify(parsed), 'application/json; charset=utf-8');
      });
    });
  });
  up.on('error', (e) => {
    console.error('symbol-search proxy error:', e.message);
    if (!res.headersSent) send(res, 502, JSON.stringify({ error: 'upstream unavailable' }), 'application/json; charset=utf-8');
    else res.end();
  });
  req.pipe(up);
}

// Symbol logo: local capture first, upstream second, letter placeholder last.
// The capture only holds the logos of the symbols the capture session saw, so
// rare or newer symbols (e.g. permian-resources) miss it; s3 serves those live.
function serveSymbolLogo(req, res, rawBase) {
  let base = rawBase;
  try { base = decodeURIComponent(base); } catch { /* keep raw */ }
  const LOGO_ROOT = path.join(ROOT, 's3-symbol-logo.tradingview.com');

  const placeholder = () => {
    if (res.headersSent) { try { res.end(); } catch { /* ignore */ } return; }
    const name = (base || '').split('/').pop() || '';
    const letter = (name.replace(/\.svg$/i, '').charAt(0) || '?').toUpperCase();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40">' +
      '<circle cx="20" cy="20" r="19" fill="#2a2e39"/>' +
      '<text x="20" y="26" text-anchor="middle" font-family="Arial" font-size="18" fill="#b2b5be">' +
      letter + '</text></svg>';
    send(res, 200, svg, 'image/svg+xml');
  };

  // Only a plain .svg path is a logo; anything else gets the placeholder.
  if (!base || base.indexOf('..') !== -1 || !/\.svg$/i.test(base)) return placeholder();

  // 1) Captured file.
  const file = path.resolve(LOGO_ROOT, base);
  if (file.indexOf(LOGO_ROOT + path.sep) === 0) {
    try {
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        return send(res, 200, fs.readFileSync(file, 'utf8'), 'image/svg+xml');
      }
    } catch { /* fall through to upstream */ }
  }

  // 2) Upstream (brand slugs resolve there). 3) Placeholder on any failure.
  const opts = {
    protocol: 'https:',
    hostname: 's3-symbol-logo.tradingview.com',
    port: 443,
    method: 'GET',
    path: '/' + base,
    headers: {
      'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0',
      'Origin': 'https://www.tradingview.com',
      'Referer': 'https://www.tradingview.com/',
    },
  };
  const up = https.request(opts, (ur) => {
    const ct = String(ur.headers['content-type'] || '');
    if (ur.statusCode >= 200 && ur.statusCode < 300 && ct.indexOf('svg') !== -1) {
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml',
        'Cache-Control': 'public, max-age=86400',
        'Access-Control-Allow-Origin': '*',
      });
      ur.pipe(res);
    } else {
      ur.resume();
      placeholder();
    }
  });
  up.on('error', placeholder);
  up.setTimeout(4000, () => up.destroy());
  up.end();
}

// Pasted chart images. Object states carry a page-relative URL
// `/chart-images/<uid>/<file>.png`; the bytes belong to the account, so the
// import stores them as owner-scoped `blobs` rows in cloud.db. Serving order:
// database (the app's own copy) → the capture folder → live CDN → 404.
function serveChartImage(req, res, pathname) {
  let rel = pathname.replace(/^\/+/, '');
  try { rel = decodeURIComponent(rel); } catch { /* keep raw */ }
  const ext = path.extname(rel).toLowerCase();
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
    : ext === '.webp' ? 'image/webp'
      : ext === '.gif' ? 'image/gif' : 'image/png';

  if (rel.indexOf('..') === -1 && cloudApi) {
    try {
      const db = cloudDb();
      const owner = db ? cloudApi.auth.resolve(req) : null;
      if (owner) {
        const blob = db.blobs.get(owner.id, rel);
        if (blob && blob.bytes && blob.bytes.length) {
          return send(res, 200, blob.bytes, blob.mime || mime);
        }
      }
    } catch (e) {
      console.error('chart image blob read failed:', e.message);
    }
  }

  const IMAGE_ROOT = path.join(ROOT, 'tradingview-user-uploads.b-cdn.net');
  const file = path.resolve(IMAGE_ROOT, rel);
  if (file.indexOf(IMAGE_ROOT + path.sep) === 0) {
    try {
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        return send(res, 200, fs.readFileSync(file), mime);
      }
    } catch { /* fall through */ }
  }

  // Last resort: the uploads CDN still holds the original bytes.
  const up = https.request({
    protocol: 'https:',
    hostname: 'tradingview-user-uploads.b-cdn.net',
    port: 443,
    method: 'GET',
    path: '/' + rel,
    headers: {
      'Accept': 'image/*,*/*;q=0.8',
      'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0',
    },
  }, (ur) => {
    if (ur.statusCode === 200) {
      res.writeHead(200, {
        'Content-Type': ur.headers['content-type'] || mime,
        'Cache-Control': 'public, max-age=86400',
        'Access-Control-Allow-Origin': '*',
      });
      ur.pipe(res);
    } else {
      ur.resume();
      send(res, 404, 'not found', 'text/plain; charset=utf-8');
    }
  });
  up.on('error', () => {
    if (!res.headersSent) send(res, 404, 'not found', 'text/plain; charset=utf-8');
    else res.end();
  });
  up.setTimeout(8000, () => up.destroy());
  up.end();
}

// ------------------------------------------------ pasted image upload (P1)
// The chart client uploads a pasted image in two steps: ask for a link
// (`/charts/uploads/generate-link/`), then POST the file to that link. Both
// land here and the bytes become an owner-scoped `blobs` row in cloud.db — the
// same store that serves the migrated images. A new paste and an imported one
// therefore live in exactly the same place and are edited/removed the same way.
function uploadOwner(req) {
  try { return cloudApi ? cloudApi.auth.resolve(req) : null; } catch { return null; }
}

function handleUploadGenerateLink(req, res) {
  const chunks = [];
  let size = 0;
  req.on('data', (c) => { chunks.push(c); size += c.length; if (size > 64 * 1024) req.destroy(); });
  req.on('end', () => {
    let contentType = 'image/png';
    try {
      const ct = req.headers['content-type'] || '';
      const bm = /boundary=([^;]+)/.exec(ct);
      if (bm) {
        const fields = parseMultipart(Buffer.concat(chunks), bm[1].replace(/^"|"$/g, ''));
        if (fields.content_type) contentType = decodeField(fields.content_type) || contentType;
      }
    } catch { /* defaults are enough */ }
    const ext = /jpe?g/i.test(contentType) ? '.jpg'
      : /webp/i.test(contentType) ? '.webp' : '.png';
    const key = 'local/' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) + ext;
    const origin = '//' + (req.headers.host || ('127.0.0.1:' + (process.env.PORT || 8288)));
    return send(res, 200, JSON.stringify({
      data: {
        url: origin + '/chart-images/upload/',
        fields: { key },
      },
      // The client builds the final image URL as `data.url + filepath`, so
      // `filepath` must be a top-level field, not part of `data`.
      filepath: key,
    }), 'application/json; charset=utf-8');
  });
}

function handleImageUpload(req, res) {
  const chunks = [];
  let size = 0;
  req.on('data', (c) => { chunks.push(c); size += c.length; if (size > 24 * 1024 * 1024) req.destroy(); });
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const ct = req.headers['content-type'] || '';
    const bm = /boundary=([^;]+)/.exec(ct);
    if (!bm) return send(res, 400, '{"error":"no boundary"}', 'application/json; charset=utf-8');
    let key = null;
    let bytes = null;
    try {
      const fields = parseMultipart(body, bm[1].replace(/^"|"$/g, ''));
      key = fields.key ? (decodeField(fields.key) || '').trim() : null;
      if (fields.file && fields.file.body && fields.file.body.length) bytes = fields.file.body;
    } catch (e) {
      return send(res, 400, JSON.stringify({ error: e.message }), 'application/json; charset=utf-8');
    }
    if (!key || !bytes) {
      return send(res, 400, '{"error":"missing key or file"}', 'application/json; charset=utf-8');
    }
    if (key.indexOf('..') !== -1) {
      return send(res, 400, '{"error":"bad key"}', 'application/json; charset=utf-8');
    }
    const owner = uploadOwner(req);
    if (!owner) return send(res, 401, '{"error":"no owner"}', 'application/json; charset=utf-8');
    const mime = bytes[0] === 0x89 && bytes[1] === 0x50 ? 'image/png'
      : bytes[0] === 0xFF && bytes[1] === 0xD8 ? 'image/jpeg'
        : bytes.slice(0, 4).toString('latin1') === 'RIFF' ? 'image/webp' : 'application/octet-stream';
    try {
      const db = cloudDb();
      db.blobs.put(owner.id, { storageKey: 'chart-images/upload/' + key, mime, bytes });
      console.log('chart image uploaded: chart-images/upload/' + key + ' ' + bytes.length + ' B');
      return send(res, 200, '{"ok":true}', 'application/json; charset=utf-8');
    } catch (e) {
      console.error('chart image upload failed:', e.message);
      return send(res, 500, JSON.stringify({ error: e.message }), 'application/json; charset=utf-8');
    }
  });
}

// The Screeners panel POSTs its query to /scanner.tradingview.com/<market>/scan.
// The capture holds a single frozen scan; proxy it live so the rows reflect the
// current filters/sort, and fall back to the captured scan when upstream is
// unreachable (offline still renders).
function serveCapturedScan(res, marketPath) {
  let file = path.join(ROOT, 'scanner.tradingview.com', marketPath);
  if (!fs.existsSync(file) && fs.existsSync(file + '.html')) file += '.html';
  try {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(fs.readFileSync(file));
  } catch (e) {
    if (!res.headersSent) send(res, 502, JSON.stringify({ error: 'scan unavailable' }), 'application/json; charset=utf-8');
    else res.end();
  }
}

function proxyScannerScan(req, res, pathname) {
  const marketPath = pathname.slice('/scanner.tradingview.com'.length); // e.g. /america/scan
  const target = url.parse(req.url);
  const opts = {
    protocol: 'https:',
    hostname: 'scanner.tradingview.com',
    port: 443,
    method: req.method,
    path: marketPath + (target.search || ''),
    headers: {
      'Accept': req.headers['accept'] || 'application/json',
      'Accept-Language': req.headers['accept-language'] || 'en-US,en;q=0.9',
      'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0',
      'Origin': 'https://www.tradingview.com',
      'Referer': 'https://www.tradingview.com/',
    },
  };
  if (req.headers['content-type']) opts.headers['Content-Type'] = req.headers['content-type'];
  const up = https.request(opts, (ur) => {
    if (ur.statusCode >= 200 && ur.statusCode < 300) {
      res.writeHead(200, {
        'Content-Type': ur.headers['content-type'] || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      ur.pipe(res);
      return;
    }
    ur.resume();
    serveCapturedScan(res, marketPath);
  });
  up.on('error', (e) => {
    console.error('scanner-scan proxy error:', e.message);
    serveCapturedScan(res, marketPath);
  });
  req.pipe(up);
}

// ---- Charts Library storage API (local + persistent) ----------------------
// The standalone terminal (terminal/) speaks the TradingView charts-storage
// protocol to save/load charts and indicator templates:
//   GET/POST   /<ver>/charts?client=&user=
//   GET/DELETE /<ver>/charts/<id>?client=&user=
//   GET/POST   /<ver>/study_templates?client=&user=
//   GET/DELETE /<ver>/study_templates/<id>?client=&user=
// We back it with the shared data store (collection `tvStorage`) so saved
// charts and templates survive restarts, with no plan limits.
function readTvStorage() {
  return dataStore.all('tvStorage');
}
// The PineTS build (app-local/pinets) is the registry the engine computes from;
// prefer it so the saved-script list and translate metainfo stay in lockstep
// with what actually runs. Fall back to the older transpiler registry.
function readPineRegistry() {
  for (const rel of [['app-local', 'pinets', 'registry.json'], ['app-local', 'pine', 'registry.json']]) {
    try { return JSON.parse(fs.readFileSync(path.join(ROOT, ...rel), 'utf8')); } catch {}
  }
  return { scripts: [] };
}
function writeTvStorage(obj) {
  for (const kind of Object.keys(obj || {})) dataStore.set('tvStorage', kind, obj[kind]);
}
function readRequestBody(req) {
  return new Promise(resolve => {
    let b = '';
    req.on('data', c => { b += c; });
    req.on('end', () => resolve(b));
    req.on('error', () => resolve(b));
  });
}

// Multipart field reader for the pine-facade POSTs. The real client sends a
// FormData body (fields source / inputs) — never JSON — so a tiny boundary
// scan is enough; the values are plain UTF-8 text.
function multipartField(body, name) {
  if (!body) return '';
  const first = body.split('\r\n')[0] || '';
  const bnd = first.replace(/^--/, '');
  if (!bnd) return '';
  const parts = body.split('--' + bnd);
  for (const part of parts) {
    const hm = /name="([^"]+)"/.exec(part);
    if (!hm || hm[1] !== name) continue;
    const idx = part.indexOf('\r\n\r\n');
    if (idx < 0) continue;
    return part.slice(idx + 4).replace(/\r\n$/, '');
  }
  return '';
}

// --- chart snapshots -------------------------------------------------------
// The snapshot menu uploads the prepared PNG to the snapshot host
// (POST /snapshot/, multipart field "preparedImage") and expects the snapshot
// id back as plain text. It then builds the share url as <origin>/x/<id>/ and
// the preview as <origin>/x/<id>/s/. That host is not reachable offline, so
// keep the image locally and serve the share page here. Without this the
// "Copy link" row copies nothing and "Open in new tab" opens a blank popup.
const SNAPSHOT_DIR = path.join(ROOT, 'data', 'snapshots');
const SNAPSHOT_ID_RE = /^[0-9a-zA-Z]{8,32}$/;

function readRequestBuffer(req) {
  return new Promise(resolve => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => resolve(Buffer.concat(chunks)));
  });
}

// Binary sibling of multipartField(): the snapshot body carries a PNG, so the
// value has to stay a Buffer. Boundary comes from the request header.
function multipartBufferField(body, contentType, name) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!m || !body || !body.length) return null;
  const delim = Buffer.from('--' + (m[1] || m[2]).trim());
  const at = body.indexOf(Buffer.from('name="' + name + '"'));
  if (at < 0) return null;
  const headEnd = body.indexOf(Buffer.from('\r\n\r\n'), at);
  if (headEnd < 0) return null;
  const start = headEnd + 4;
  let end = body.indexOf(delim, start);
  if (end < 0) end = body.length;
  if (end - 2 >= start && body[end - 2] === 13 && body[end - 1] === 10) end -= 2;
  return body.subarray(start, end);
}

function handleSnapshotUpload(req, res) {
  const ct = req.headers['content-type'] || '';
  return readRequestBuffer(req).then(function (raw) {
    const png = multipartBufferField(raw, ct, 'preparedImage');
    if (!png || png.length < 100) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end('no_image');
    }
    // 12 alphanumeric chars: the page validates ids with /[0-9a-zA-Z]{8}/.
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    try {
      fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
      fs.writeFileSync(path.join(SNAPSHOT_DIR, id + '.png'), png);
    } catch (e) {
      console.error('snapshot store error:', e.message);
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end('store_failed');
    }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(id);
  });
}

function handleSnapshotShare(req, res, pathname) {
  const m = /^\/x\/([0-9a-zA-Z]{1,32})\/?(?:s\/?)?$/.exec(pathname);
  if (!m || !SNAPSHOT_ID_RE.test(m[1])) return send(res, 404, 'not found');
  const id = m[1];
  let png;
  try { png = fs.readFileSync(path.join(SNAPSHOT_DIR, id + '.png')); }
  catch { return send(res, 404, 'not found'); }

  // /x/<id>/s/ is the preview image; /x/<id>/ is the share page.
  if (/\/s\/?$/.test(pathname)) {
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': png.length,
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    return res.end(png);
  }
  const page = '<!doctype html><html><head><meta charset="utf-8">'
    + '<title>TradingView chart snapshot</title>'
    + '<style>html,body{margin:0;height:100%;background:#131722;color:#d1d4dc;'
    + 'font:14px/1.4 -apple-system,Segoe UI,Roboto,Arial,sans-serif}'
    + 'body{display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}'
    + '.wrap{max-width:100%;max-height:100%;text-align:center}'
    + 'img{max-width:100%;max-height:calc(100vh - 96px);box-shadow:0 8px 32px rgba(0,0,0,.5)}'
    + '.cap{margin-top:12px;color:#787b86;font-size:12px}</style></head><body>'
    + '<div class="wrap"><img src="/x/' + id + '/s/" alt="Chart snapshot">'
    + '<div class="cap">Local snapshot ' + id + '</div></div></body></html>';
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(page);
}

// Build the metaInfo the real /pine-facade/translate returns for one script
// (wire id Script$<ns>;<rid>@tv-scripting-101). Shared by the GET translate
// handler, the save endpoints and translate_source, so a saved script, the
// list row and the chart study all agree on inputs/plots/styles.
function buildPineMetaInfo(wireNs, rid, ver, entry) {
  const meta = (entry && entry.metainfo) || {};
  const defaultsIn = { __fast_calc: false, __profile: false, pineId: wireNs + ';' + rid, pineVersion: ver || '1.0', text: '' };
  const stylesOut = {};
  const plots = [];
  if (meta.defaults && meta.defaults.styles) {
    for (const k in meta.defaults.styles) {
      const st = Object.assign({}, meta.defaults.styles[k]);
      // TV's compiled metainfo carries display 15 on plot style defaults; the
      // 32-bit "all flags" value makes the style dialog render empty swatches.
      if (st.display === undefined) st.display = 15;
      stylesOut[k] = st;
    }
  }
  (meta.plots || []).forEach((p) => plots.push({ id: p.id, type: p.type }));
  // `styles` is the study's per-plot state (title + render switches), not a
  // copy of the defaults. Marker plots (plotshape/plotchar/plotarrow) render
  // only when the state carries a marker size; lines carry histogramBase.
  const styleState = {};
  (meta.plots || []).forEach((p) => {
    const src = (meta.styles && meta.styles[p.id]) || {};
    const def = (meta.defaults && meta.defaults.styles && meta.defaults.styles[p.id]) || {};
    const st = { title: src.title || p.id, isHidden: src.isHidden === true };
    if (p.type === 'shapes' || p.type === 'chars' || p.type === 'arrows') {
      st.size = src.size || def.size || 'small';
      st.location = src.location || def.location || 'AboveBar';
      if (p.type === 'chars') {
        st.char = src.char || def.char || '•';
        st.textColor = src.textColor || def.textColor || def.color || null;
      }
    } else {
      st.histogramBase = src.histogramBase || 0;
      st.joinPoints = src.joinPoints === true;
    }
    styleState[p.id] = st;
  });
  // A Pine script that produces no plot() output (drawings only) compiles to a
  // metaInfo with zero plots, and the chart model then skips create_study.
  // Declare one carrier plot so the study is created.
  if (!plots.length) {
    plots.push({ id: 'plot_0', type: 'line' });
    stylesOut.plot_0 = { title: '', histogramBase: 0 };
    styleState.plot_0 = { title: '', isHidden: false, histogramBase: 0 };
  }
  const hiddenInputs = [
    { defval: '', id: 'text', isHidden: true, name: 'ILScript', type: 'text' },
    { defval: '', id: 'pineId', isHidden: true, name: 'pineId', type: 'text' },
    { defval: '', id: 'pineVersion', isHidden: true, name: 'pineVersion', type: 'text' },
    { defval: '{}', id: 'pineFeatures', isFake: true, isHidden: true, name: 'pineFeatures', type: 'text' },
  ];
  // Every declared input needs a default. The chart client builds one input
  // property per default, and Study#_prepareInputValue does
  // `properties().childs().inputs.childs()[id].value()` with no null check. A
  // declaration without a default therefore throws, the whole alert input state
  // is dropped, and Chart.Study logs "Cannot patch source input, its type is not
  // source: undefined" once per Source input. pineFeatures was the missing one.
  hiddenInputs.forEach((i) => { if (defaultsIn[i.id] === undefined) defaultsIn[i.id] = i.defval; });
  const visibleInputs = (meta.inputs || []).map((i) => {
    const o = {
      active: true, defval: i.defval, display: 4294967295, id: i.id, isFake: true,
      name: i.name, type: i.type,
    };
    if (i.options && i.options.length) o.options = i.options;
    if (i.group) o.group = i.group;
    return o;
  });
  visibleInputs.forEach((i) => { defaultsIn[i.id] = i.defval; });
  const hasGraphics = !!(meta.graphics && Object.keys(meta.graphics).length);
  const defaultsOut = { inputs: defaultsIn, styles: stylesOut };
  if (hasGraphics) defaultsOut.graphics = (meta.defaults && meta.defaults.graphics) || {};
  const metaInfo = {
    _metainfoVersion: 55,
    id: 'Script$' + wireNs + ';' + rid + '@tv-scripting-101',
    scriptIdPart: wireNs + ';' + rid,
    behind_chart: true,
    description: entry.name,
    shortDescription: entry.shortDescription || entry.name,
    is_price_study: !!meta.is_price_study,
    is_hidden_study: false,
    isTVScript: true,
    isTVScriptStub: false,
    usesPrivateLib: false,
    format: meta.format || { type: 'inherit' },
    docs: '',
    warnings: [],
    plots,
    styles: styleState,
    inputs: hiddenInputs.concat(visibleInputs),
    defaults: defaultsOut,
    pine: { digest: 'local:' + rid, version: ver || '1.0' },
  };
  if (hasGraphics) {
    metaInfo.graphics = meta.graphics;
    // isRGB intentionally not passed through: see pine-local.js note. TV's own
    // metainfo has no isRGB and the style dialog renders empty swatches with it.
    metaInfo.palettes = meta.palettes || { palette_common: { colors: {}, valToIndex: {} } };
  }
  return deepColorFix(metaInfo);
}
async function handleTvStorage(req, res, pathname) {
  const m = /^\/[0-9.]+\/(charts|study_templates|chart_templates|drawing_templates)(?:\/([^/?]+))?/.exec(pathname);
  if (!m) return false;
  const kind = m[1];
  const id = m[2] ? decodeURIComponent(m[2]) : null;
  const store = readTvStorage();
  if (!Array.isArray(store[kind])) store[kind] = [];
  const list = store[kind];
  const json = body => send(res, 200, JSON.stringify(body), 'application/json; charset=utf-8');

  if (req.method === 'GET' || req.method === 'HEAD') {
    if (id) {
      const item = list.find(x => String(x.id) === id);
      return item ? json(item) : send(res, 404, 'not found');
    }
    return json(list); // full items (library tolerates extra fields)
  }
  if (req.method === 'POST' || req.method === 'PUT') {
    let payload = {};
    try { payload = JSON.parse((await readRequestBody(req)) || '{}'); } catch {}
    const newId = payload.id
      || ('st_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36));
    let item = list.find(x => String(x.id) === newId);
    const merged = Object.assign({}, item || {}, payload, {
      id: newId,
      name: payload.name || (item && item.name) || (kind + ' ' + (list.length + 1)),
      timestamp: new Date().toISOString().replace('Z', '000Z'),
    });
    if (item) Object.assign(item, merged); else list.push(merged);
    writeTvStorage(store);
    return json({ id: newId, status: 'ok' });
  }
  if (req.method === 'DELETE') {
    const idx = list.findIndex(x => String(x.id) === id);
    if (idx >= 0) { list.splice(idx, 1); writeTvStorage(store); }
    return json({ status: 'ok' });
  }
  return send(res, 405, 'method not allowed');
}

// Seconds/ticks resolutions cannot be served by the free feed (it refuses even
// the 1S base with `seconds_not_entitled`). If one is ever persisted the app
// retries it on every reload, so fold any such interval back to a safe 1 minute
// before storing. The client also falls back on its own, but this keeps the
// stored state clean.
const UNSERVABLE_RESOLUTION_RE = /^\d*(?:[SsTt]|[Tt]icks?)$/;
function sanitizeResolution(v) {
  if (typeof v === 'string' && UNSERVABLE_RESOLUTION_RE.test(v.trim())) return '1';
  return v;
}
function sanitizeStoredIntervals(store) {
  for (const key of ['editchart.model.interval', 'chart.lastUsedTimeBasedResolution']) {
    if (key in store) store[key] = sanitizeResolution(store[key]);
  }
  const mspKey = 'chartproperties.mainSeriesProperties';
  if (typeof store[mspKey] === 'string') {
    try {
      const msp = JSON.parse(store[mspKey]);
      if (msp && typeof msp === 'object' && 'interval' in msp) {
        msp.interval = sanitizeResolution(msp.interval);
        store[mspKey] = JSON.stringify(msp);
      }
    } catch { /* leave malformed value untouched */ }
  }
  return store;
}

// Persist UI/chart preference deltas locally instead of 404ing (the app posts
// multipart/form-data with a single `delta` JSON field).
function handleSaveSettings(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 16 * 1024 * 1024) req.destroy(); });
  req.on('end', () => {
    try {
      const m = raw.match(/name="delta"\r?\n\r?\n([\s\S]*?)\r?\n--/);
      if (m) {
        const delta = JSON.parse(m[1]);
        const settings = dataStore.all('settings');
        Object.assign(settings, delta);
        sanitizeStoredIntervals(settings);
        dataStore.setAll('settings', settings);
      }
    } catch (e) {
      console.error('savesettings parse error:', e.message);
    }
    send(res, 200, '{}', 'application/json; charset=utf-8');
  });
}

// Local persistence for chart drawings (line tools). The app saves them with
// PUT .../charts-storage/layout/<id>/sources and loads them back with
// GET .../charts-storage/get/layout/<id>/sources, expecting
// {success:true,payload:...}. Store the payloads on disk so drawings survive
// reloads; the captured mirror only had empty canned responses.
const CHART_STORAGE_PREFIX = '/charts-storage.tradingview.com/charts-storage/';

function readChartStorage() {
  return dataStore.all('chartStorage');
}
function writeChartStorage(store) {
  dataStore.setAll('chartStorage', store || {});
}
function chartStorageKey(pathname, query) {
  return pathname + '|' + (query.chart_id || '');
}
// The chart client loads drawings per symbol: it sends `?symbol=<SYM>` and
// expects only that symbol's objects back (TradingView's own API does exactly
// this — `symbol=CRYPTO:BNBUSD` returns 56 objects, the empty symbol returns
// none). All of a layout's objects live in one stored payload here, so the same
// filter has to run on read, otherwise the whole multi-symbol set (13k+ objects)
// is shipped and held on every chart the user opens.
function filterChartStorageBySymbol(payload, symbol) {
  if (!payload || typeof payload !== 'object') return {};
  const want = symbol == null ? '' : String(symbol);
  const sourceMap = payload.sources;
  // No symbol (or a layer with no sources): TradingView returns an empty
  // payload. Match that instead of dumping the whole layer.
  if (!want || !sourceMap || typeof sourceMap !== 'object') return want ? payload : {};
  const out = Object.assign({}, payload);
  const kept = {};
  for (const id of Object.keys(sourceMap)) {
    const obj = sourceMap[id];
    if (obj && typeof obj === 'object' && String(obj.symbol || '') === want) kept[id] = obj;
  }
  out.sources = kept;
  const groups = payload.drawing_groups;
  if (groups && typeof groups === 'object') {
    const keptGroups = {};
    for (const gid of Object.keys(groups)) {
      const g = groups[gid];
      const members = g && (Array.isArray(g.objects) ? g.objects
        : (Array.isArray(g.sources) ? g.sources : (Array.isArray(g) ? g : null)));
      if (!members) { keptGroups[gid] = g; continue; }
      if (members.some(m => kept[m] || (m && kept[m.id]))) keptGroups[gid] = g;
    }
    out.drawing_groups = keptGroups;
  }
  return out;
}
// Storage writes are deltas, not snapshots: `sources[id] = null` deletes one
// object, an object value upserts one, and ids not mentioned stay untouched.
// Replacing the whole payload would delete every object the client did not
// load (other symbols, other charts) — that is how the import got wiped on the
// first page load. Merge instead.
function mergeChartStorage(existing, incoming) {
  const base = existing && typeof existing === 'object' ? existing : {};
  const out = Object.assign({}, base);
  if (!incoming || typeof incoming !== 'object') return out;
  const incomingSources = incoming.sources && typeof incoming.sources === 'object' ? incoming.sources : null;
  if (incomingSources) {
    const sources = Object.assign({}, base.sources && typeof base.sources === 'object' ? base.sources : {});
    for (const id of Object.keys(incomingSources)) {
      const obj = incomingSources[id];
      if (obj === null) delete sources[id];
      else if (obj && typeof obj === 'object') sources[id] = obj;
    }
    out.sources = sources;
  }
  for (const k of Object.keys(incoming)) {
    if (k === 'sources') continue;
    out[k] = incoming[k];
  }
  return out;
}
function jsonReply(res, payload) {
  return send(res, 200, JSON.stringify({ success: true, payload }), 'application/json; charset=utf-8');
}
// ------------------------------------------------------- local alert engine
// serve.js is the only process that writes cloud.db, so it owns the evaluator.
// wsproxy.js taps the chart bar stream and POSTs prices to /api/local/tick;
// this engine decides when an alert fires, stores the fire row (type
// 'alert_fire'), answers the real `list_fires` contract, and pushes
// `alert_fired` / `alerts_created|updated|deleted` back through wsproxy.js so
// the alert row, log counter and toast react live instead of on panel reload.
const ALERT_FIRE_TYPE = 'alert_fire';
const ownerAlertCache = new Map(); // ownerId -> [alert payload, ...]
// Latest chart interval reported by the wsproxy price tap. The chart draws an
// alert's price line only when `alert.resolution === chart.resolution`, and the
// alerts editor posts new alerts at resolution "1" (not the chart interval), so
// a UI-created alert never gets a line. Stamping the live interval onto every
// written alert makes the line appear exactly like a chart-placed alert.
let chartResolution = null;

const alertEngine = createAlertsEngine({
  onFire: function (ev) { onAlertFire(ev.alert, ev.fire); },
  onUnsupported: function (u) {
    console.log('[alerts-engine] alert ' + u.alert.alert_id + ' is not locally evaluable: ' + u.blockers.join(','));
  },
  log: function (line) { if (process.env.ALERTS_ENGINE_DEBUG === '1') console.log('[alerts-engine] ' + line); },
});

// Upstream answers create/clone with a *server-completed* alert object: the
// client payload plus kinds/pro_symbol/create_time/type/complexity/active...
// The client's AlertsCollection.convertApiAlert asserts on `kinds` and maps
// every one of these on the response, so a reply carrying only the echoed
// payload makes the editor fail with "Alert saving failed" even though the row
// was written. Synthesize the missing server fields for every reply and push.
function completeAlert(data) {
  const conds = Array.isArray(data.conditions) ? data.conditions : [];
  const seriesType = function (c) {
    const s = c && Array.isArray(c.series) ? c.series : [];
    return s.map(function (x) { return x && x.type; }).filter(Boolean);
  };
  const isDrawing = conds.some(function (c) {
    return /shape|line/.test(String(c.type || '')) || seriesType(c).some(function (t) { return t === 'line' || t === 'shape'; });
  });
  const isStudy = conds.some(function (c) {
    return seriesType(c).some(function (t) { return t === 'study'; }) || /pine|indicator/.test(String(c.type || ''));
  });
  const out = Object.assign({}, data);
  if (!Array.isArray(out.kinds)) out.kinds = conds.length > 1 ? ['multicondition'] : ['regular'];
  if (!out.pro_symbol) out.pro_symbol = out.symbol;
  if (!out.create_time) out.create_time = new Date().toISOString();
  if (!out.type) out.type = isDrawing ? 'drawing' : isStudy ? 'indicator' : 'price';
  if (!out.complexity) out.complexity = 'primitive';
  if (out.active === undefined) out.active = true;
  // Real TradingView price alerts are cross-interval: the chart draws their
  // price line on every timeframe. Without the flag, the client's
  // ChartAlertsCollection._hasAlertPassedFilters (and AlertLabel.canDrawLabelForAlert)
  // hide the line on any interval but the alert's own.
  // Real alerts always carry a sound; the reference account stores
  // "alert/3_notes_reverb" with sound_duration 30. A null sound_file makes the
  // client's Alerts.SoundFiresNotifier stay silent on fire.
  if (!out.sound_file) out.sound_file = 'alert/3_notes_reverb';
  if (!out.sound_duration) out.sound_duration = 30;
  out.cross_interval = true;
  if (out.last_stop_reason === undefined) out.last_stop_reason = null;
  if (out.last_error === undefined) out.last_error = null;
  if (out.last_fire_time === undefined) out.last_fire_time = null;
  if (out.last_fire_bar_time === undefined) out.last_fire_bar_time = null;
  if (!out.name && out.message) out.name = out.message;
  // The client's convertApiAlert rejects a condition without `frequency`
  // ("Unsupported field 'frequency' with value: 'undefined'"). The editor always
  // sends it; synthesize the default for rows that arrived without one.
  if (Array.isArray(out.conditions)) {
    out.conditions = out.conditions.map(function (c) {
      if (!c) return c;
      // The client reads crossInterval from the condition too (fields diff +
      // canDrawLabelForAlert), so stamp it on every condition, not just the alert.
      const next = Object.assign({}, c, { cross_interval: true });
      if (!next.frequency) next.frequency = 'on_first_fire';
      return next;
    });
  }
  return out;
}

// Force an alert onto the chart's live interval. The chart renders an alert's
// price line only when the alert's resolution equals the chart's, and the alerts
// editor posts new alerts at resolution "1"; stamping the interval the tap
// observed makes UI-created alerts draw their line like chart-placed ones.
function stampChartResolution(data, res) {
  if (!data || !res) return data;
  const out = Object.assign({}, data, { resolution: res });
  if (Array.isArray(out.conditions)) {
    out.conditions = out.conditions.map(function (c) {
      return c ? Object.assign({}, c, { resolution: res }) : c;
    });
  }
  return out;
}

// Dragging an alert line posts modify_restart_alert with the new condition value
// but the *old* message/name, because the editor builds that text only when it
// saves. The chart label and the alerts list both render `message`, so the number
// on screen stayed at the old price after a drag. Rewrite every old price string
// in the auto-generated text to the new one; custom text is untouched unless it
// really contains the old price.
function conditionPrices(data) {
  const out = [];
  const conds = data && Array.isArray(data.conditions) ? data.conditions : [];
  for (const c of conds) {
    const series = c && Array.isArray(c.series) ? c.series : [];
    for (const s of series) {
      if (s && s.type === 'value' && typeof s.value === 'number' && isFinite(s.value)) out.push(s.value);
    }
  }
  return out;
}

function syncAlertText(prev, next) {
  if (!prev || !next) return next;
  const before = conditionPrices(prev);
  const after = conditionPrices(next);
  if (!before.length || before.length !== after.length) return next;
  const pairs = [];
  for (let i = 0; i < before.length; i++) {
    if (before[i] !== after[i]) pairs.push([String(before[i]), String(after[i])]);
  }
  if (!pairs.length) return next;
  const out = Object.assign({}, next);
  for (const key of ['name', 'message']) {
    if (typeof out[key] !== 'string' || !out[key]) continue;
    let text = out[key];
    for (const [from, to] of pairs) text = text.split(from).join(to);
    out[key] = text;
  }
  return out;
}

function dbAlertsFor(ownerId) {
  const db = cloudDb();
  if (!db) return [];
  try { return db.resources.list(ownerId, 'alert', {}); } catch (e) { return []; }
}

// --------------------------------------------------------- study templates
// "Templates" in the toolbar and "Save as default" inside an indicator's
// settings both run through this API. Contract read from bundle 59942:
//   GET    /api/v1/study-templates              -> {custom,standard,fundamentals}
//   POST   /api/v1/study-templates              -> create {name,content,meta_info}
//   GET    /api/v1/study-templates/<id>         -> one
//   PUT    /api/v1/study-templates/<id>         -> update {name,content,meta_info}
//   DELETE /api/v1/study-templates/<id>
//   POST   /api/v1/study-templates/<id>/rename/ {name}
//   POST|DELETE /api/v1/study-templates/<id>/favorite
//   GET    /api/v1/study-templates/standard/<id>
//   POST|DELETE /api/v1/study-templates/standard/<id>/favorite
// Rows are cloud-db resources(type=study_template); the capture imported one.
// No built-in "standard" templates ship with the mirror, so that list stays
// empty and the standard endpoints answer instead of hanging the dialog.
const TEMPLATE_TYPE = 'study_template';

function templateOwner(db) {
  try {
    const local = db.users.byUsername('local');
    if (local) return local.id;
  } catch (e) { /* fall through */ }
  try {
    const first = db.users.list()[0];
    if (first) return first.id;
  } catch (e) { /* fall through */ }
  return 'local';
}

function templateView(row) {
  const data = (row && row.data) || {};
  return {
    id: row.id,
    name: row.name || '',
    content: data.content || {},
    meta_info: data.meta_info || { indicators: [] },
    favorite_date: typeof data.favorite_date === 'number' ? data.favorite_date : null,
  };
}

function templateData(body, previous) {
  const prev = previous || {};
  const data = {
    content: body && body.content !== undefined ? body.content : (prev.content || {}),
    meta_info: body && body.meta_info !== undefined ? body.meta_info : (prev.meta_info || { indicators: [] }),
    favorite_date: prev.favorite_date === undefined ? null : prev.favorite_date,
  };
  return data;
}

function handleStudyTemplates(req, res, pathname) {
  const json = 'application/json; charset=utf-8';
  const reply = function (obj, code) { return send(res, code || 200, JSON.stringify(obj), json); };

  const db = cloudDb();
  if (!db) return reply({ error: 'cloud_db_unavailable' }, 503);
  const owner = templateOwner(db);
  const rel = pathname.replace(/^\/api\/v1\/study-templates\/?/, '');
  const method = req.method;
  const withBody = function (fn) {
    return readRequestBody(req).then(function (raw) {
      let body = {};
      try { body = JSON.parse(raw) || {}; } catch (e) { return reply({ error: 'invalid_json' }, 422); }
      return fn(body);
    });
  };

  // List
  if ((method === 'GET' || method === 'HEAD') && rel === '') {
    let rows = [];
    try { rows = db.resources.list(owner, TEMPLATE_TYPE, {}); } catch (e) { rows = []; }
    return reply({ custom: rows.map(templateView), standard: [], fundamentals: [] });
  }

  // Create
  if (method === 'POST' && rel === '') {
    return withBody(function (body) {
      const name = String(body.name == null ? '' : body.name).trim();
      if (!name) return reply({ error: 'invalid_template_name' }, 422);
      let row;
      try {
        row = db.resources.create(owner, {
          type: TEMPLATE_TYPE,
          name: name,
          data: templateData(body, null),
        });
      } catch (e) {
        return reply({ error: 'create_failed', message: e.message }, 500);
      }
      if (!row) return reply({ error: 'create_failed' }, 500);
      return reply(templateView(row));
    });
  }

  // Built-in templates: nothing ships locally. Answer, never hang.
  const sm = /^standard\/([^/]+?)\/?(?:(favorite)\/?)?$/.exec(rel);
  if (sm) {
    if (method === 'GET') return reply({ error: 'not_found' }, 404);
    return reply({ favorite_date: null });
  }

  // <id>/rename/
  const rm = /^([^/]+?)\/rename\/?$/.exec(rel);
  if (rm) {
    if (method !== 'POST') return reply({ error: 'method_not_allowed' }, 405);
    const id = rm[1];
    return withBody(function (body) {
      const name = String(body.name == null ? '' : body.name).trim();
      if (!name) return reply({ error: 'invalid_template_name' }, 422);
      const existing = db.resources.get(owner, id);
      if (!existing) return reply({ error: 'not_found' }, 404);
      const row = db.resources.update(owner, id, { name: name });
      return reply(templateView(row || existing));
    });
  }

  // <id>/favorite
  const fm = /^([^/]+?)\/favorite\/?$/.exec(rel);
  if (fm) {
    if (method !== 'POST' && method !== 'DELETE') return reply({ error: 'method_not_allowed' }, 405);
    const id = fm[1];
    const existing = db.resources.get(owner, id);
    if (!existing) return reply({ error: 'not_found' }, 404);
    const data = templateData({}, existing.data);
    data.favorite_date = method === 'POST' ? Date.now() : null;
    const row = db.resources.update(owner, id, { data: data, bumpVersion: false });
    return reply(templateView(row || existing));
  }

  // <id> : read / update / delete
  const im = /^([^/]+?)\/?$/.exec(rel);
  if (im) {
    const id = im[1];
    const existing = db.resources.get(owner, id);
    if (method === 'GET' || method === 'HEAD') {
      if (!existing) return reply({ error: 'not_found' }, 404);
      return reply(templateView(existing));
    }
    if (method === 'PUT') {
      if (!existing) return reply({ error: 'not_found' }, 404);
      return withBody(function (body) {
        const name = body.name === undefined ? existing.name : String(body.name).trim();
        if (!name) return reply({ error: 'invalid_template_name' }, 422);
        const row = db.resources.update(owner, id, { name: name, data: templateData(body, existing.data) });
        return reply(templateView(row || existing));
      });
    }
    if (method === 'DELETE') {
      if (!existing) return reply({ error: 'not_found' }, 404);
      db.resources.remove(owner, id);
      return reply({ ok: true, id: id });
    }
    return reply({ error: 'method_not_allowed' }, 405);
  }

  return reply({ error: 'not_found' }, 404);
}

function rebuildEngineAlerts() {
  const all = [];
  ownerAlertCache.forEach(function (list) {
    for (const a of list) all.push(a);
  });
  alertEngine.setAlerts(all);
}

function refreshOwnerAlerts(ownerId) {
  const rows = dbAlertsFor(ownerId);
  ownerAlertCache.set(String(ownerId), rows.map(function (r) { return completeAlert(r.data); }));
  rebuildEngineAlerts();
  return rows;
}

// Load every owner's alerts once at boot so alerts can fire before any page
// opens (the alert editor needed to warm the cache otherwise).
function warmAlertEngine() {
  const db = cloudDb();
  if (!db) return;
  try {
    for (const user of db.users.list()) refreshOwnerAlerts(user.id);
  } catch (e) { /* db not initialised yet */ }
}

function ownerOfAlert(alertId) {
  let found = null;
  ownerAlertCache.forEach(function (list, ownerId) {
    if (found === null && list.some(function (a) { return String(a.alert_id) === String(alertId); })) found = ownerId;
  });
  return found;
}

// POST one push message to wsproxy, which writes it to every page socket that
// subscribed to that channel. Best-effort: a closed page is not an error.
function pushToPage(channel, text) {
  const target = WS_PROXY;
  const host = target.split(':')[0];
  const port = Number(target.split(':')[1] || 8290);
  const body = JSON.stringify({ channel: channel, text: text });
  const req = http.request({
    host: host, port: port, path: '/_push', method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
  }, function (res) { res.resume(); });
  req.on('error', function () { /* proxy down or page closing */ });
  req.end(body);
}

function newFireId() {
  return Number(String(Date.now()).slice(-9) + String(Math.floor(Math.random() * 90) + 10));
}

// An alert fired: persist the fire row (the Log tab reads these), flip the
// alert to its fired state exactly like the backend does, then push.
function onAlertFire(alert, fire) {
  const db = cloudDb();
  const ownerId = ownerOfAlert(alert.alert_id);
  if (!db || !ownerId) {
    console.log('[alerts-engine] fire for alert ' + alert.alert_id + ' has no owner; not stored');
    return;
  }
  const data = Object.assign({}, fire, { fire_id: fire.fire_id || newFireId() });
  let stored = data;
  try {
    const row = db.resources.create(ownerId, {
      type: ALERT_FIRE_TYPE,
      externalId: String(data.fire_id),
      name: null,
      data: data,
    });
    stored = row.data;
  } catch (e) {
    console.log('[alerts-engine] could not store fire: ' + e.message);
    return;
  }

  // auto_deactivate alerts stop themselves after firing (that is why the real
  // create reply comes back active:false for an already-true condition).
  let updatedAlert = null;
  try {
    const alertRow = db.resources.findByExternal(ownerId, 'alert', String(alert.alert_id), {});
    if (alertRow) {
      const prev = alertRow.data;
      const deactivate = prev.auto_deactivate !== false;
      const next = Object.assign({}, prev, {
        last_fire_time: stored.fire_time,
        last_fire_bar_time: stored.bar_time,
      });
      if (deactivate) { next.active = false; next.last_stop_reason = 'auto'; }
      db.resources.update(ownerId, alertRow.id, { data: next });
      updatedAlert = completeAlert(next);
    }
  } catch (e) { /* keep the fire even if the alert row could not be updated */ }

  console.log('[alerts-engine] fired alert ' + alert.alert_id + ' at ' + stored.fire_time + ' bar ' + stored.bar_time);
  // The client's unread-fires buffer decodes `pro_symbol ?? symbol` off the push
  // payload (59942 `g(e){return "="===e[0]}`). A fire without a symbol throws
  // inside the emitter, which aborts the emit before the toast/log listeners
  // run — so push the whole stored fire row, exactly like a `list_fires` row.
  pushToPage('pricealerts', { m: 'alert_fired', p: stored });
  if (updatedAlert) pushToPage('pricealerts', { m: 'alerts_updated', p: [updatedAlert] });
  refreshOwnerAlerts(ownerId);
}

// Alerts (P1): the alerts facade is backed by owner-scoped cloud.db rows.
// GET reads answer synchronously; POST writes drain the body first, then
// answer from the db. Replies use the raw facade contract `{s,id,r}` — NOT
// the serve.js `{success,payload}` envelope: the captured list_alerts.html
// shows upstream answering raw, and the alerts-rest-api client parses that
// shape directly (a wrapper makes the alerts log widget fail with "Something
// went wrong"). Returning null falls through to the captured static files
// (get_offline_fires etc. stay static captures).
function alertFacade(req, res, pathname) {
  const rawReply = function (payload) {
    send(res, 200, JSON.stringify(payload), 'application/json; charset=utf-8');
  };
  const ep = pathname.slice('/pricealerts.tradingview.com/'.length).split(/[/?]/)[0];
  const READ = { list_alerts: 1, get_alerts: 1 };
  const WRITE = {
    create_alert: 1, clone_alerts: 1, modify_restart_alert: 1,
    delete_alerts: 1, stop_alerts: 1, restart_alerts: 1,
  };
  // Fires (the Log tab): the engine writes one row per fire. The client POSTs
  // list_fires / delete_fires; the shapes match the real pricealerts endpoints.
  const FIRES = {
    list_fires: 1, get_fires: 1,
    delete_fires: 1, delete_all_fires: 1, delete_fires_by_filter: 1,
    // The alerts log asks these after loading the offline queue. Without them
    // the client gets a 404 text body and dies with a JSON SyntaxError.
    clear_offline_fires: 1, clear_offline_fire_controls: 1,
  };
  if (!READ[ep] && !WRITE[ep] && !FIRES[ep]) return null;
  const db = cloudDb();
  if (!db || !cloudApi) return null;
  const owner = cloudApi.auth.resolve(req);
  if (!owner) return null;

  const list = function () { return db.resources.list(owner.id, 'alert', {}); };
  // Every reply and push goes through the module-scope completeAlert so the
  // client's convertApiAlert never sees a partly-synthesized object.
  const replyList = function (rows) {
    rawReply({ s:'ok', id: 'loc-' + rows.length, r: rows.map(function (a) { return completeAlert(a.data); }) });
  };
  const idList = function (p) {
    const v = p.alert_ids || p.alert_id;
    return (Array.isArray(v) ? v : String(v || '').split(',')).map(String).filter(Boolean);
  };
  const symName = function (s) {
    if (typeof s !== 'string') return null;
    if (s.charAt(0) === '=') {
      try { return (JSON.parse(s.slice(1)) || {}).symbol || s; } catch (e) { return s; }
    }
    return s;
  };
  const newExternalId = function () { return String(1e9 + Math.floor(Math.random() * 9e9)); };
  // Push one alerts message to every open page (shape the mirror bundle reads:
  // `{m,p}`). alerts_created/alerts_updated carry an array of full server
  // objects; alerts_deleted uses the client's new format `{ids, client_id}`
  // (the merge step reads `.ids`, and a bare array makes the delete a no-op).
  const pushAlerts = function (m, p) {
    // The delete consumer matches numeric ids: a string id silently no-ops.
    const payload = (m === 'alerts_deleted' && Array.isArray(p))
      ? { ids: p.map(function (v) { return /^\d+$/.test(String(v)) ? Number(v) : v; }), client_id: 'local' }
      : p;
    pushToPage('pricealerts', { m: m, p: payload });
  };
  // After any CRUD, rebuild the engine's active set and push. recheck() then
  // re-evaluates the cached price so an already-true condition fires at once
  // instead of waiting for the next tick (the real backend behaves the same:
  // the create reply for an already-true alert comes back active:false).
  const afterChange = function (m, p, recheckSymbols) {
    refreshOwnerAlerts(owner.id);
    pushAlerts(m, p);
    const syms = Array.isArray(recheckSymbols) ? recheckSymbols : (recheckSymbols ? [recheckSymbols] : []);
    for (const s of syms) alertEngine.recheck(alertEngine.normalizeSymbol(s) || s);
  };

  if (ep === 'list_alerts') {
    req.resume();
    replyList(list());
    return true;
  }
  if (ep === 'get_alerts' && req.method === 'GET') {
    const q = new URL(req.url, 'http://local').searchParams.get('alert_ids') || '';
    const ids = q.split(',').filter(Boolean);
    replyList(list().filter(function (a) { return ids.indexOf(String(a.externalId)) !== -1; }));
    return true;
  }
  if (FIRES[ep]) {
    return readRequestBody(req).then(function (raw) {
      let body = {};
      try { body = JSON.parse(raw) || {}; } catch (e) {}
      const p = body.payload || body;
      const fireRows = function () {
        try { return db.resources.list(owner.id, ALERT_FIRE_TYPE, {}); } catch (e) { return []; }
      };
      if (ep === 'list_fires' || ep === 'get_fires') {
        const ids = idList(p);
        let rows = fireRows();
        if (ids.length) rows = rows.filter(function (r) { return ids.indexOf(String(r.data.alert_id)) !== -1; });
        rows = rows.slice().sort(function (a, b) { return String(a.data.fire_time).localeCompare(String(b.data.fire_time)); });
        rawReply({ s:'ok', id: 'loc-' + rows.length, r: rows.map(function (r) { return r.data; }) });
        return true;
      }
      // Offline-queue acknowledgements: the client only needs a valid JSON reply
      // with the raw `{s,id,r}` envelope (a 404 makes it throw on parse).
      if (ep === 'clear_offline_fires' || ep === 'clear_offline_fire_controls') {
        rawReply({ s: 'ok', id: 'loc', r: [] });
        return true;
      }
      // Deletes: delete_all_fires clears every row, delete_fires_by_filter drops
      // by alert_id, delete_fires drops by fire_id.
      let rows;
      if (ep === 'delete_all_fires') {
        rows = fireRows();
      } else if (ep === 'delete_fires_by_filter') {
        const ids = idList(p);
        rows = fireRows().filter(function (r) { return ids.indexOf(String(r.data.alert_id)) !== -1; });
      } else {
        const fireIds = (Array.isArray(p.fire_ids) ? p.fire_ids : String(p.fire_ids || '').split(',')).map(String).filter(Boolean);
        rows = fireRows().filter(function (r) { return fireIds.indexOf(String(r.data.fire_id)) !== -1; });
      }
      const deleted = rows.map(function (r) { return r.data.fire_id; });
      rows.forEach(function (r) { db.resources.remove(owner.id, r.id); });
      rawReply({ s:'ok', id: 'loc' });
      if (deleted.length) pushAlerts('fires_deleted', deleted);
      return true;
    });
  }
  if (!WRITE[ep]) return null; // non-POST hit on a write endpoint: fall through

  readRequestBody(req).then(function (raw) {
    let body = {};
    try { body = JSON.parse(raw) || {}; } catch (e) {}
    const p = body.payload || body;
    const rows = list();
    const findRow = function (id) {
      return rows.find(function (a) { return String(a.externalId) === String(id); }) || null;
    };
    const n = function () { return list().length; };

    if (ep === 'create_alert' || ep === 'clone_alerts') {
      const src = ep === 'clone_alerts' ? findRow(p.alert_id) : null;
      if (ep === 'clone_alerts' && !src) { rawReply({ s: 'error', id: 'loc' }); return; }
      const data = src ? Object.assign({}, src.data) : Object.assign({}, p);
      const ext = newExternalId();
      data.alert_id = Number(ext);
      const stored = completeAlert(stampChartResolution(data, chartResolution));
      const row = db.resources.create(owner.id, {
        type: 'alert',
        externalId: ext,
        name: symName(stored.symbol),
        data: stored,
      });
      rawReply({ s: 'ok', id: 'loc-' + n(), r: row.data });
      afterChange('alerts_created', [row.data], stored.symbol);
      return;
    }

    const row = findRow(p.alert_id);
    if (ep === 'modify_restart_alert') {
      if (!row) { rawReply({ s: 'error', id: 'loc' }); return; }
      const data = completeAlert(stampChartResolution(syncAlertText(row.data, Object.assign({}, row.data, p)), chartResolution));
      const name = p.symbol ? symName(p.symbol) : row.name;
      db.resources.update(owner.id, row.id, { data: data, name: name });
      rawReply({ s:'ok', id: 'loc-' + n(), r: data });
      afterChange('alerts_updated', [data], data.symbol);
      return;
    }
    // stop_alerts / restart_alerts / delete_alerts work on a list of ids.
    const ids = idList(p);
    if (ep === 'delete_alerts') {
      ids.forEach(function (id) {
        const r = findRow(id);
        if (r) db.resources.remove(owner.id, r.id);
      });
      rawReply({ s:'ok', id: 'loc-' + n() });
      afterChange('alerts_deleted', ids, null);
      return;
    }
    if (ep === 'stop_alerts' || ep === 'restart_alerts') {
      const active = ep === 'restart_alerts';
      const changed = [];
      ids.forEach(function (id) {
        const r = findRow(id);
        if (r) {
          const data = completeAlert(Object.assign({}, r.data, { active: active }));
          db.resources.update(owner.id, r.id, { data: data });
          changed.push(data);
        }
      });
      rawReply({ s:'ok', id: 'loc-' + n() });
      // Restart rechecks each symbol so an already-true condition fires at once.
      afterChange('alerts_updated', changed, active ? changed.map(function (a) { return a.symbol; }) : null);
      return;
    }
    rawReply({ s:'error', id: 'loc' });
  });
  return true;
}

function handleChartStorage(req, res, pathname, query) {
  const rest = pathname.slice(CHART_STORAGE_PREFIX.length);
  const sizes = rest === 'user/sizes' || /^layout\/[^/]+\/sizes$/.test(rest);
  if (sizes) {
    return jsonReply(res, { charts: {}, countSourcesTotal: 0, limitBytesTotal: 0, sizeBytesTotal: 0 });
  }
  // Normalize the storage path: the app loads via `get/...` and saves via
  // `set/...`; both must map to the same key or a save is invisible to the
  // next load (saves used to land under `set/...|chart_id` while loads read
  // `...|chart_id`).
  const storePath = rest.replace(/^(?:get|set)\//, '');
  const key = chartStorageKey(storePath, query);
  const layoutMatch = /^layout\/([^/]+)\//.exec(storePath);

  if (req.method === 'GET') {
    const store = readChartStorage();
    let payload = store[key];
    // Diagnostic switch (never set in normal runs): serve an empty shared layer
    // to measure how much of the page's memory the imported set accounts for.
    if (process.env.TV_EMPTY_SHARED && query.chart_id === '_shared') payload = {};

    // Cloud fallback (P1): the imported drawings live in data/cloud.db under
    // the storage path the capture used (`layout/<uid>/sources`, no chart_id),
    // while the app asks per chart (`?chart_id=1`, `_shared`). Bind the
    // imported set to the main chart only — the capture proves it belongs to
    // chart 1 (its clientId is `<layout>/1/<client>`), and serving it to every
    // chart or to the shared layer would paint the same drawings 8 times.
    if (payload === undefined && cloudApi) {
      try {
        const db = cloudDb();
        if (db) {
          const owner = cloudApi.auth.resolve(req);
          if (owner) {
            const exact = db.drawings.get(owner.id, key);
            if (exact) {
              payload = exact.data;
            } else if (query.chart_id === '1') {
              const imported = db.drawings.get(owner.id, storePath);
              if (imported) {
                payload = imported.data;
                store[key] = payload;
                writeChartStorage(store);
              }
            }
          }
        }
      } catch (e) {
        console.error('chart storage db fallback failed:', e.message);
      }
    }
    // Symbol-scoped read, exactly like TradingView: hand back only the objects
    // for the symbol the chart asked for, never the whole multi-symbol layer.
    return jsonReply(res, filterChartStorageBySymbol(payload, query.symbol));
  }
  if (req.method === 'PUT' || req.method === 'POST') {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 32 * 1024 * 1024) req.destroy(); });
    req.on('end', () => {
      let parsed = {};
      try {
        parsed = raw ? JSON.parse(raw) : {};
        const store = readChartStorage();
        // The in-memory store is the fast path; the db row is the durable base
        // when the key was never cached in this process (or was just imported).
        let previous = store[key];
        if (previous === undefined && cloudApi) {
          try {
            const db = cloudDb();
            const owner = cloudApi.auth.resolve(req);
            if (db && owner) {
              const row = db.drawings.get(owner.id, key);
              if (row) previous = row.data;
            }
          } catch (e) {
            console.error('chart storage base read failed:', e.message);
          }
        }
        const merged = mergeChartStorage(previous, parsed);
        store[key] = merged;
        writeChartStorage(store);
        // Write-through (P1): every drawing edit becomes an owner-scoped row
        // in the cloud db, keyed exactly as the app asked for it.
        if (cloudApi) {
          try {
            const db = cloudDb();
            const owner = cloudApi.auth.resolve(req);
            if (db && owner) {
              db.drawings.upsert(owner.id, {
                layoutId: layoutMatch ? layoutMatch[1] : null,
                storageKey: key,
                symbol: query.symbol || null,
                data: merged,
              });
            }
          } catch (e) {
            console.error('chart storage db write-through failed:', e.message);
          }
        }
      } catch (e) {
        console.error('chart storage save error:', e.message);
      }
      jsonReply(res, { serverUpdateTime: Math.floor(Date.now() / 1000) });
    });
    return true;
  }
  if (req.method === 'DELETE') {
    const store = readChartStorage();
    delete store[key];
    writeChartStorage(store);
    // Keep the cloud row in step (soft delete) so a later db fallback read
    // cannot resurrect drawings the client just cleared.
    if (cloudApi) {
      try {
        const db = cloudDb();
        const owner = cloudApi.auth.resolve(req);
        if (db && owner) db.drawings.remove(owner.id, key);
      } catch (e) {
        console.error('chart storage db delete failed:', e.message);
      }
    }
    return jsonReply(res, {});
  }
  jsonReply(res, {});
  return true;
}

// ---------------------------------------------------------------------------
// Saved layouts. The real app saves a layout with POST /api/v1/charts/save/
// (multipart, content gzip-compressed), lists them with GET /my-charts/,
// counts them with GET /api/v1/charts/count/ and loads one with
// GET /chart/<uid>/json/. The capture only had the layout list as a static
// file, so saving 404'd and changes never survived a reload. We store saved
// layouts on disk and splice the saved content into the chart page's
// `initData` when it is served, so symbol/interval/studies persist.
function readLayouts() {
  return dataStore.all('layouts');
}
function writeLayouts(store) {
  dataStore.setAll('layouts', store || {});
}

// Minimal multipart/form-data parser (browser FormData, boundary-delimited).
function parseMultipart(buf, boundary) {
  const fields = {};
  const b = Buffer.from('--' + boundary);
  let pos = buf.indexOf(b);
  while (pos !== -1) {
    const after = pos + b.length;
    if (buf[after] === 45 && buf[after + 1] === 45) break; // closing "--"
    const next = buf.indexOf(b, after);
    if (next === -1) break;
    let seg = buf.slice(after + 2, next - 2); // strip CRLF after/before boundary
    const he = seg.indexOf('\r\n\r\n');
    if (he !== -1) {
      const header = seg.slice(0, he).toString('utf8');
      const body = seg.slice(he + 4);
      const m = /name="([^"]+)"/.exec(header);
      if (m) fields[m[1]] = { body, filename: (/filename="([^"]*)"/.exec(header) || [])[1] || null };
    }
    pos = next;
  }
  return fields;
}

function decodeField(field) {
  if (!field) return null;
  // content/study_meta_info_map arrive gzipped (blob.gz).
  if (field.filename && /\.gz$/.test(field.filename)) {
    try { return zlib.gunzipSync(field.body).toString('utf8'); } catch { /* fall through */ }
  }
  return field.body.toString('utf8');
}

function readCapturedMyCharts() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'www.tradingview.com', 'my-charts', 'index.html'), 'utf8')) || [];
  } catch { return []; }
}

// Merge saved layouts into the captured list (saved wins on the same uid).
function listLayouts() {
  const saved = readLayouts();
  const list = readCapturedMyCharts();
  const seen = new Set(list.map(c => c.url));
  for (const uid of Object.keys(saved)) {
    const s = saved[uid];
    const idx = list.findIndex(c => c.url === uid);
    const patch = {
      symbol: s.symbol || undefined,
      resolution: s.resolution || undefined,
      modified: s.modified || undefined,
      modified_iso: s.modified_iso || undefined,
    };
    if (idx >= 0) {
      Object.assign(list[idx], { ...patch, name: s.name || list[idx].name });
    } else if (!seen.has(uid)) {
      list.unshift({
        id: s.id, image_url: uid, url: uid,
        symbol: s.symbol || '', short_name: s.short_name || s.name || uid,
        name: s.name || uid, created: s.created || '', modified: s.modified || '',
        resolution: s.resolution || '1D', pro_symbol: s.symbol || '',
        expression: s.symbol || '', created_time: '', created_timestamp: s.created_timestamp || 0,
        modified_iso: s.modified_iso || 0, short_symbol: s.short_name || '', interval: s.resolution || '1D',
        favorite: !!s.favorite,
      });
      seen.add(uid);
    }
  }
  // The captured list carries real-TV plan gating: `over_limit` marks layouts
  // beyond the free tier's 1-layout limit at capture time, and the Open Layout
  // dialog turns it into "Upgrade plan to open this layout" + an unopenable
  // row. The local backend has no plan limits — strip the flag at the source
  // so every layout is openable for anyone, permanently.
  for (const entry of list) delete entry.over_limit;
  return list;
}

function handleChartSave(req, res) {
  const ct = req.headers['content-type'] || '';
  const bm = /boundary=([^;]+)/.exec(ct);
  if (!bm) { req.resume(); return send(res, 400, '{"error":"no boundary"}', 'application/json; charset=utf-8'); }
  const boundary = bm[1].replace(/^"|"$/g, '');
  const chunks = [];
  let size = 0;
  req.on('data', c => { chunks.push(c); size += c.length; if (size > 64 * 1024 * 1024) req.destroy(); });
  req.on('end', () => {
    let uid = null, id = null, lastModified = Math.floor(Date.now() / 1000);
    try {
      const fields = parseMultipart(Buffer.concat(chunks), boundary);
      uid = decodeField(fields.image_url) || null;
      const name = decodeField(fields.name) || 'Unnamed';
      const symbol = decodeField(fields.symbol) || '';
      const shortName = decodeField(fields.short_name) || '';
      const resolution = decodeField(fields.resolution) || '1D';
      const content = decodeField(fields.content);
      const studyMap = decodeField(fields.study_meta_info_map);

      const store = readLayouts();
      if (!uid) uid = 'local' + Math.random().toString(36).slice(2, 9);
      const prev = store[uid] || {};
      id = prev.id || (60000000 + Math.floor(Math.random() * 8000000));
      store[uid] = {
        id, name, symbol, short_name: shortName, resolution,
        content, study_meta_info_map: studyMap,
        modified: new Date().toISOString().slice(0, 10),
        modified_iso: lastModified,
        created: prev.created || new Date().toISOString().slice(0, 10),
        created_timestamp: prev.created_timestamp || lastModified,
        favorite: !!prev.favorite,
      };
      writeLayouts(store);
      console.log('layout saved: ' + uid + ' (' + name + ', ' + symbol + ' ' + resolution + ')'
        + ' fields=[' + Object.keys(fields).join(',') + ']'
        + ' map=' + (studyMap ? studyMap.length : 'null')
        + ' content=' + (content ? content.length : 'null'));
    } catch (e) {
      console.error('layout save error:', e.message);
    }
    return send(res, 200, JSON.stringify({ id, image_url: uid, last_modified: lastModified }), 'application/json; charset=utf-8');
  });
}

function handleChartCount(res) {
  const n = listLayouts().length;
  return send(res, 200, String(n), 'application/json; charset=utf-8');
}

function handleChartDelete(req, res) {
  let raw = '';
  req.on('data', c => raw += c);
  req.on('end', () => {
    try {
      const { uid } = JSON.parse(raw || '{}');
      const store = readLayouts();
      for (const u of (uid || [])) delete store[u];
      writeLayouts(store);
    } catch { /* ignore */ }
    send(res, 200, '{}', 'application/json; charset=utf-8');
  });
}

// "Make a copy..." in the layouts menu. Contract read from bundle 29098:
//   POST /charts/<uid>/clone/   JSON {name, symbol, resolution}
// and the client requires a 2xx plus a Location header whose last path segment
// is the new uid; it then writes the current chart state into that uid through
// /api/v1/charts/save/. Without this route the request 404'd and the menu
// raised "Error creating the chart layout copy". The source layout's content is
// copied as a starting point so the copy opens even before that save lands.
function handleChartClone(req, res, uid) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1024 * 1024) req.destroy(); });
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw || '{}') || {}; } catch { /* keep default */ }
    try {
      const store = readLayouts();
      const src = store[uid];
      const now = Math.floor(Date.now() / 1000);
      let newUid = 'local' + Math.random().toString(36).slice(2, 9);
      while (store[newUid]) newUid = 'local' + Math.random().toString(36).slice(2, 9);
      const name = (typeof body.name === 'string' && body.name.trim())
        ? body.name.trim()
        : ((src && src.name) || uid) + ' copy';
      store[newUid] = {
        id: 60000000 + Math.floor(Math.random() * 8000000),
        name,
        symbol: body.symbol || (src && src.symbol) || '',
        short_name: (src && src.short_name) || body.symbol || '',
        resolution: body.resolution || (src && src.resolution) || '1D',
        content: src ? src.content : undefined,
        study_meta_info_map: src ? src.study_meta_info_map : undefined,
        modified: new Date().toISOString().slice(0, 10),
        modified_iso: now,
        created: new Date().toISOString().slice(0, 10),
        created_timestamp: now,
        favorite: false,
      };
      writeLayouts(store);
      console.log('layout cloned: ' + uid + ' -> ' + newUid + ' (' + name + ')');
      res.setHeader('Location', '/chart/' + newUid + '/');
    } catch (e) {
      console.error('layout clone error:', e.message);
    }
    // The body is unused by the client; it reads the Location header only.
    return send(res, 200, '{}', 'application/json; charset=utf-8');
  });
}

// Custom chart themes — the "Chart template" entries in the chart context
// menu. Contract read from bundle 97554 (createThemesProvider):
//   GET  /themes/                -> ["name", ...]
//   GET  /theme/?themeName=<n>   -> {content: "<json string>"}, {} when absent
//   POST /save-theme/            multipart name, content
//   POST /remove-theme/          multipart name
// These routes used to answer with an empty list and discarding the save, so
// "Chart template -> Save as..." closed and the template never appeared (or
// survived a reload). Rows live in the on-disk data store now.
function readThemes() {
  const s = dataStore.all('chartThemes');
  return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
}
function writeThemes(store) {
  dataStore.setAll('chartThemes', store || {});
}

function handleThemeSave(req, res) {
  const ct = req.headers['content-type'] || '';
  const bm = /boundary=([^;]+)/.exec(ct);
  if (!bm) { req.resume(); return send(res, 400, '{}', 'application/json; charset=utf-8'); }
  const boundary = bm[1].replace(/^"|"$/g, '');
  const chunks = [];
  let size = 0;
  req.on('data', c => { chunks.push(c); size += c.length; if (size > 64 * 1024 * 1024) req.destroy(); });
  req.on('end', () => {
    try {
      const fields = parseMultipart(Buffer.concat(chunks), boundary);
      const name = (decodeField(fields.name) || '').trim();
      const content = decodeField(fields.content);
      if (name && content) {
        const themes = readThemes();
        themes[name] = content;
        writeThemes(themes);
        console.log('chart template saved: ' + name + ' (' + content.length + ' bytes)');
      }
    } catch (e) {
      console.error('chart template save error:', e.message);
    }
    return send(res, 200, '{}', 'application/json; charset=utf-8');
  });
}

function handleThemeRemove(req, res) {
  const ct = req.headers['content-type'] || '';
  const bm = /boundary=([^;]+)/.exec(ct);
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    try {
      const name = bm
        ? (decodeField(parseMultipart(Buffer.concat(chunks), bm[1].replace(/^"|"$/g, '')).name) || '').trim()
        : '';
      if (name) {
        const themes = readThemes();
        if (themes[name] !== undefined) { delete themes[name]; writeThemes(themes); }
        console.log('chart template removed: ' + name);
      }
    } catch (e) {
      console.error('chart template remove error:', e.message);
    }
    return send(res, 200, '{}', 'application/json; charset=utf-8');
  });
}

// Drawing-tool templates — the "Template" submenu on a line tool's toolbar
// ("Save drawing template as...", load, delete). Contract read from bundles
// line-tool-templates-list and 59942 (the backend module):
//   GET    /drawing-templates/<tool>/                 -> ["name", ...]  (names only)
//   GET    /drawing-template/<tool>/?templateName=<n> -> {content:"<json string>"}
//   POST   /save-drawing-template/                    multipart name, tool, content
//   POST   /remove-drawing-template/                  multipart name, tool
// Templates are PER TOOL: a style saved for the long-position tool never shows
// under the text tool. The old routes answered [] / {} and discarded the save,
// so every saved template vanished on the next reload. Rows live in the on-disk
// store: collection `drawingTemplates` = tool -> { name -> content }.
function readDrawingTemplates() {
  const s = dataStore.all('drawingTemplates');
  return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
}
function writeDrawingTemplates(store) {
  dataStore.setAll('drawingTemplates', store || {});
}
function drawingTemplateNames(tool) {
  const per = readDrawingTemplates()[tool];
  return per && typeof per === 'object' ? Object.keys(per) : [];
}
function readMultipartFields(req) {
  // Shared by the template save/remove handlers: collect the body, parse it,
  // and hand back the decoded (string) fields.
  return new Promise(resolve => {
    const ct = req.headers['content-type'] || '';
    const bm = /boundary=([^;]+)/.exec(ct);
    if (!bm) { req.resume(); resolve({}); return; }
    const boundary = bm[1].replace(/^"|"$/g, '');
    const chunks = [];
    let size = 0;
    req.on('data', c => { chunks.push(c); size += c.length; if (size > 64 * 1024 * 1024) req.destroy(); });
    req.on('end', () => {
      const out = {};
      try {
        const fields = parseMultipart(Buffer.concat(chunks), boundary);
        for (const k of Object.keys(fields)) out[k] = decodeField(fields[k]);
      } catch (e) { console.error('multipart parse error:', e.message); }
      resolve(out);
    });
  });
}
function handleDrawingTemplateSave(req, res) {
  readMultipartFields(req).then(f => {
    const name = (f.name || '').trim();
    const tool = (f.tool || '').trim();
    const content = f.content;
    if (name && tool && content != null) {
      const all = readDrawingTemplates();
      if (!all[tool] || typeof all[tool] !== 'object') all[tool] = {};
      all[tool][name] = content;
      writeDrawingTemplates(all);
      console.log('drawing template saved: ' + tool + ' / ' + name + ' (' + content.length + ' bytes)');
    }
    send(res, 200, '{}', 'application/json; charset=utf-8');
  });
}
function handleDrawingTemplateRemove(req, res) {
  readMultipartFields(req).then(f => {
    const name = (f.name || '').trim();
    const tool = (f.tool || '').trim();
    if (name && tool) {
      const all = readDrawingTemplates();
      if (all[tool] && all[tool][name] !== undefined) {
        delete all[tool][name];
        writeDrawingTemplates(all);
        console.log('drawing template removed: ' + tool + ' / ' + name);
      }
    }
    send(res, 200, '{}', 'application/json; charset=utf-8');
  });
}

// GET /chart/<uid>/json/ -> the saved layout's chart state. Unknown layouts
// (e.g. the captured list entries that were never captured as a chart page)
// fall back to the base page's initial state so switching layouts never errors.
function baseInitData() {
  try {
    const html = fs.readFileSync(path.join(ROOT, 'www.tradingview.com', 'chart', 'j3mUKCaZ', 'index.html'), 'utf8');
    const cKey = 'initData.content = ';
    const sKey = 'initData.study_meta_info_map = ';
    const cStart = html.indexOf(cKey);
    if (cStart === -1) return null;
    const sIdx = html.indexOf(sKey, cStart);
    if (sIdx === -1) return null;
    const content = html.slice(cStart + cKey.length, html.lastIndexOf(';', sIdx)).trim();
    const sFrom = sIdx + sKey.length;
    const dIdx = html.indexOf('initData.defSymbol', sFrom);
    const studyMap = dIdx === -1 ? '{}' : html.slice(sFrom, html.lastIndexOf(';', dIdx)).trim();
    return { content, study_meta_info_map: studyMap };
  } catch { return null; }
}

function handleChartJson(res, uid) {
  const store = readLayouts();
  const s = store[uid];
  const base = baseInitData();
  if (s && s.content) {
    // Merge the saved study metadata over the page's own map, mirroring
    // spliceInitData, so switching layouts keeps custom studies restorable.
    const baseObj = base ? (parseJsonObject(base.study_meta_info_map) || {}) : {};
    const savedObj = parseJsonObject(s.study_meta_info_map) || {};
    const merged = normalizeStudyMetaInfoMap(Object.assign(baseObj, savedObj));
    return send(res, 200, JSON.stringify({
      content: s.content,
      study_meta_info_map: Object.keys(merged).length ? JSON.stringify(merged) : '{}',
      name: s.name, symbol: s.symbol, resolution: s.resolution,
    }), 'application/json; charset=utf-8');
  }
  if (base) return send(res, 200, JSON.stringify(base), 'application/json; charset=utf-8');
  return send(res, 404, 'not found: /chart/' + uid + '/json/');
}

// Parse a JSON object literal, returning null for anything else.
function parseJsonObject(str) {
  try {
    const o = JSON.parse(str);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
  } catch { return null; }
}

// Layouts saved before the hidden-input defaults were complete carry a Pine
// metainfo whose `defaults.inputs` misses `pineFeatures` (and possibly another
// declared input). The client then has no property for it, `_prepareInputValue`
// throws, every input is dropped from the alert state, and Chart.Study logs one
// "Cannot patch source input, its type is not source: undefined" per Source
// input. Fill the gaps when the map is served so old saves heal on reload.
function normalizeStudyMetaInfoMap(map) {
  if (!map || typeof map !== 'object') return map;
  const fallback = function (inp) {
    if (inp.id === 'pineFeatures') return '{}';
    switch (inp.type) {
      case 'source': return 'close';
      case 'bool': return false;
      case 'integer':
      case 'float': return 0;
      default: return '';
    }
  };
  for (const id in map) {
    const mi = map[id];
    if (!mi || !Array.isArray(mi.inputs)) continue;
    if (!mi.defaults || typeof mi.defaults !== 'object') mi.defaults = {};
    if (!mi.defaults.inputs || typeof mi.defaults.inputs !== 'object') mi.defaults.inputs = {};
    for (const inp of mi.inputs) {
      if (!inp || !inp.id) continue;
      if (mi.defaults.inputs[inp.id] === undefined) {
        mi.defaults.inputs[inp.id] = inp.defval === undefined ? fallback(inp) : inp.defval;
      }
    }
  }
  return map;
}

// Replace the `initData.content` object literal, and merge the saved
// `study_meta_info_map` over the page's own map. The page ships full metadata
// for its custom Pine studies; an incoming save may omit or only partially
// include that map, so merging (rather than overwriting) keeps studies
// restorable.
function spliceInitData(html, layout) {
  if (!layout || !layout.content) return html;
  const cKey = 'initData.content = ';
  const sKey = 'initData.study_meta_info_map = ';
  const cStart = html.indexOf(cKey);
  if (cStart === -1) return html;
  const cFrom = cStart + cKey.length;
  const sIdx = html.indexOf(sKey, cFrom);
  if (sIdx === -1) return html;

  const cSemi = html.lastIndexOf(';', sIdx);
  if (cSemi > cFrom) html = html.slice(0, cFrom) + layout.content + html.slice(cSemi);

  const sFrom = html.indexOf(sKey) + sKey.length;
  const dIdx = html.indexOf('initData.defSymbol', sFrom);
  if (dIdx !== -1) {
    const sSemi = html.lastIndexOf(';', dIdx);
    if (sSemi > sFrom) {
      const savedObj = parseJsonObject(layout.study_meta_info_map);
      if (savedObj && Object.keys(savedObj).length) {
        const baseObj = parseJsonObject(html.slice(sFrom, sSemi)) || {};
        const merged = normalizeStudyMetaInfoMap(Object.assign(baseObj, savedObj));
        html = html.slice(0, sFrom) + JSON.stringify(merged) + html.slice(sSemi);
      }
      // No usable saved map: keep the page's original metadata untouched.
    }
  }
  return html;
}

// The watchlist document the watchlist panel is seeded from. The cloud db row
// (`watchlist/all`) is the source of truth; `watchlists.json` remains as a
// fallback so the page still renders when the backend is down.
function readWatchlistDocument() {
  if (cloudApi) {
    try {
      const db = cloudDb();
      if (db) {
        // Page rendering is a mirror-level concern; the stub owner is the
        // local user (P2 swaps resolve() for real sessions).
        const owner = cloudApi.auth.localUser;
        const row = db.resources.findByExternal(owner.id, 'watchlist', 'all');
        if (row && Array.isArray(row.data.lists)) return row.data.lists;
      }
    } catch { /* fall through to the file */ }
  }
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'watchlists.json'), 'utf8'));
    if (doc && Array.isArray(doc.lists)) return doc.lists;
  } catch { /* none */ }
  return null;
}

// Replace the page's `var user` object with a clean, minimal one carrying the
// current watchlist document. The identity patch (`identity:user-stubbed` in
// patches.js) stubs the captured account object to `var user = {};` — removing
// JWT/username/avatar and, as collateral, the embedded `symbollist.recents`
// snapshot the watchlist panel is seeded from at boot (the panel makes no
// symbols_list API call until the user interacts). This rebuilds exactly one
// non-identity setting from our own local store. The written object is
// constructed fresh, so no captured identity field can pass through even if
// the stub patch is ever absent.
function spliceWatchlist(html) {
  const marker = 'var user = ';
  const start = html.indexOf(marker);
  if (start === -1) return html;
  const from = start + marker.length;

  // Brace-scan the object literal, skipping strings, to find its end.
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { end = i; break; } }
  }
  if (end === -1) return html;

  const lists = readWatchlistDocument();
  if (!lists || !lists.length) return html;

  // Only non-identity entries survive from whatever the page carried (in
  // practice the identity patch has already reduced it to `{}`).
  let old = [];
  try {
    const prior = JSON.parse(html.slice(from, end + 1));
    const raw = prior && prior.settings && prior.settings['symbollist.recents'];
    old = JSON.parse(raw || '[]');
  } catch { old = []; }
  if (!Array.isArray(old)) old = [];
  const present = new Set(lists.map((l) => String(l.id)));
  const merged = lists.slice();
  for (const entry of old) {
    if (entry && entry.id != null && !present.has(String(entry.id))) merged.push(entry);
  }

  // Plan flags ride along with the settings: same values the identity stub
  // sets, so every served page reports the same local plan and no page can
  // regress to a paywalled/guest state. Top tier (pro_premium_expert) means
  // no upgrade offer exists anywhere — no toolbar upgrade pills, no upsells.
  // id is a fake local token ("local"), required because the alerts session
  // hard-checks window.user.id (alerts-session: `if (!window.is_authenticated
  // || !window.user.id) return null`) — without it the alerts log never
  // fetches list_alerts and the alert editor aborts silently. It is never an
  // upstream identity; the local backend derives the resource owner from the
  // request, not from the page.
  const clean = {
    is_pro: true,
    pro_plan: 'pro_premium_expert',
    declared_status: 'non_pro',
    // Neutral display name only — the local session's own label (matches the
    // local DB owner). Never the captured TradingView username, and no avatar.
    // Keeps "Logged in as <name>" from reading "undefined".
    id: 'local',
    username: 'local',
    // The push-stream client derives the private channel name from this and
    // throws "No user channel" when it is absent, even though the local mirror
    // already accepts the socket (wsproxy holds /message-pipe open). A local
    // label, not captured identity: nothing upstream is contacted with it.
    private_channel: 'local',
    settings: { 'symbollist.recents': JSON.stringify(merged) },
  };
  return html.slice(0, from) + JSON.stringify(clean) + html.slice(end + 1);
}

// Hand the persisted local-setting state to the page before any bundle runs.
// The chart page never requests these settings from the server, and its own
// boot only restores a small localStorage whitelist, so without this a value
// saved to /savesettings/ is invisible on the next load. patches.js makes the
// settings getter fall back to this map.
//
// Two families of keys ride here:
//   * hint/coach-mark dismissals, so onboarding marks stay dismissed;
//   * the panel/tab open-state the original keeps in the same user settings
//     map (widgetbar side rail, bottom bar, chart grid, symbol lists, trading
//     panel, chart toolbars) so a layout reopens with the same panels. These
//     are user-global in the original (POST /savesettings/ carries no layout
//     id), so one shared set is served to every layout.
// Chart/series preferences are NOT exposed here — they keep coming from the
// layout, exactly as before.
const LOCAL_SETTING_RE = /^(?:hint\.|warning\.noSubsc_|widgetbar\.|widget\.watchlist\.|chart\.bottom-widgetbar$|chartPageGrid\.|symbol-lists\.activeList$|trading\.(?:tradingPanelVisible|panelWidth|tradingPanelActivePage|active_broker)$|ChartDrawingToolbarWidget\.visible$|ChartFavoriteDrawingToolbarWidget\.visible$|ChartSideToolbarWidget\.visible$|chart\.favoriteDrawings|chart\.favoriteLibraryIndicators$|loadChartDialog\.favorites$|IntervalWidget\.|studyMarket\.favorites$|RightToolbarProducts\.|linetool|drawings$)/;
function spliceLocalSettings(html) {
  let all = {};
  try { all = dataStore.all('settings') || {}; } catch { all = {}; }
  const snap = {};
  for (const key of Object.keys(all)) {
    if (LOCAL_SETTING_RE.test(key)) snap[key] = all[key];
  }
  if (html.indexOf('window.__LOCAL_SETTINGS__') !== -1) return html;
  const json = JSON.stringify(snap).replace(/</g, '\\u003c');
  const tag = '<script>window.__LOCAL_SETTINGS__=' + json + ';</script>';
  const head = /<head[^>]*>/i.exec(html);
  if (head) {
    const at = head.index + head[0].length;
    return html.slice(0, at) + tag + html.slice(at);
  }
  return tag + html;
}

// Economic calendar: the capture holds a one-time snapshot of
// /economic-calendar.tradingview.com/events (stale within days). Proxy the
// events API to the real host so the panel shows current events, and fall back
// to the captured snapshot (then an empty result) if upstream is unreachable.
function proxyEconomicCalendar(req, res, pathname) {
  const PREFIX = '/economic-calendar.tradingview.com/';
  const rest = pathname.slice(PREFIX.length);
  const q = req.url.indexOf('?');
  const search = q === -1 ? '' : req.url.slice(q);
  const target = 'https://economic-calendar.tradingview.com/' + rest + search;
  let done = false;

  function finish(status, ctype, buf) {
    if (done) return;
    done = true;
    res.writeHead(status, {
      'Content-Type': ctype || 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
      'Content-Length': buf.length,
    });
    res.end(buf);
  }

  function fallback() {
    if (done) return;
    try {
      const file = path.join(ROOT, 'economic-calendar.tradingview.com', rest);
      finish(200, 'application/json; charset=utf-8', fs.readFileSync(file));
    } catch (e) {
      finish(200, 'application/json; charset=utf-8',
        Buffer.from(JSON.stringify({ status: 'ok', result: [], total: 0 })));
    }
  }

  let upstream;
  try {
    upstream = https.request(target, {
      method: 'GET',
      timeout: 12000,
      headers: {
        'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0',
        'Accept': 'application/json',
        'Accept-Language': req.headers['accept-language'] || 'en-US,en;q=0.9',
        'Origin': 'https://www.tradingview.com',
        'Referer': 'https://www.tradingview.com/',
        'x-language': req.headers['x-language'] || 'en',
        'x-requested-with': 'XMLHttpRequest',
      },
    }, (up) => {
      const chunks = [];
      up.on('data', (c) => chunks.push(c));
      up.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (up.statusCode !== 200 || !buf.length) return fallback();
        finish(200, up.headers['content-type'], buf);
      });
      up.on('error', fallback);
    });
  } catch (e) {
    return fallback();
  }
  upstream.on('error', fallback);
  upstream.on('timeout', () => { upstream.destroy(); fallback(); });
  upstream.end();
}

const server = http.createServer(async (req, res) => {
  let pathname;
  let query = {};
  try {
    const parsed = url.parse(req.url, true);
    pathname = decodeURIComponent(parsed.pathname);
    query = parsed.query || {};
  }
  catch { return send(res, 400, 'bad request'); }

  // P0 cloud backend. Additive: only /api/cloud/* is handled here, everything
  // below is untouched. The first request opens data/cloud.db lazily.
  if (cloudApi && pathname.startsWith('/api/cloud/')) {
    const handled = await cloudApi.handle(req, res);
    // The API only claims /api/cloud/v1/*; anything else (e.g. a missing
    // version segment) used to fall through to the static pipeline and hang
    // the connection open. Answer 404 instead.
    if (handled) return;
    return send(res, 404, '{"error":"unknown cloud route"}', 'application/json; charset=utf-8');
  }

  // Local alert engine (P1). wsproxy.js taps the chart's bar stream and POSTs
  // {symbol, price, barTimeMs} here; serve.js is the single writer, so it owns
  // the evaluator. Loopback only — the listener already binds 127.0.0.1; this is
  // belt-and-braces.
  if (pathname === '/api/local/tick' && req.method === 'POST') {
    const ra = req.socket.remoteAddress || '';
    if (ra !== '127.0.0.1' && ra !== '::1' && ra !== '::ffff:127.0.0.1') {
      return send(res, 403, 'forbidden');
    }
    return readRequestBody(req).then(function (raw) {
      let body = {};
      try { body = JSON.parse(raw) || {}; } catch (e) {}
      const ticks = Array.isArray(body.ticks) ? body.ticks : [body];
      let applied = 0;
      for (const t of ticks) {
        if (!t || typeof t.price !== 'number' || !isFinite(t.price)) continue;
        if (t.resolution !== undefined && t.resolution !== null && String(t.resolution) !== '') {
          chartResolution = String(t.resolution);
        }
        alertEngine.onPrice(t.symbol, t.price, t.barTimeMs);
        applied++;
      }
      send(res, 200, JSON.stringify({ ok: true, applied: applied, engine: alertEngine.size() }), 'application/json; charset=utf-8');
    });
  }
  if (pathname === '/api/local/engine' && req.method === 'GET') {
    return send(res, 200, JSON.stringify({ engine: alertEngine.size(), owners: ownerAlertCache.size }), 'application/json; charset=utf-8');
  }

  // ------------------------------------------------------------ bars (data engine)
  // Store-first bar reads for store-side consumers: the Pine worker's
  // request.security routing (Task 6) and any diagnostics. Rows are the
  // store's {t,o,h,l,c,v} shape (seconds), aggregated from base-'1' rows when
  // the exact timeframe has no native rows. Whatever the store holds is what
  // is served — an unknown symbol answers empty rows, never a fetch.
  if (pathname === '/api/local/bars' && req.method === 'GET') {
    const db = cloudDb();
    const q = url.parse(req.url, true).query || {};
    if (!db || !db.bars) {
      req.resume();
      return send(res, 503, JSON.stringify({ ok: false, error: 'cloud_db_unavailable' }), 'application/json; charset=utf-8');
    }
    if (!q.symbol || !q.tf) {
      req.resume();
      return send(res, 400, JSON.stringify({ ok: false, error: 'symbol, tf required' }), 'application/json; charset=utf-8');
    }
    const from = Math.round(Number(q.from));
    const to = Math.round(Number(q.to));
    let rows = [];
    try {
      rows = Number.isFinite(from) && Number.isFinite(to)
        ? aggregateFromStore(db.bars, String(q.symbol), String(q.tf), from, to)
        : aggregateFromStore(db.bars, String(q.symbol), String(q.tf), 0, 2 ** 31);
    } catch (e) {
      rows = [];
    }
    req.resume();
    return send(res, 200, JSON.stringify({ ok: true, symbol: String(q.symbol), tf: String(q.tf), rows: rows }), 'application/json; charset=utf-8');
  }

  // -------------------------------------------------- study cache (data engine)
  // The Pine worker caches every completed study run. GET answers the cached
  // channel map for an exact (script, symbol, tf, inputs, last bar) so a
  // revisit (reload, symbol switch back) draws without recomputing; POST
  // stores it. script_key embeds the source hash, so an edited script simply
  // misses — and storing also drops the older source versions of that slug.
  // STUDY_CACHE=0 disables both sides (GET 404s, POST no-ops): Task 3 rollback.
  if (pathname === '/api/local/study-cache' && (req.method === 'GET' || req.method === 'POST')) {
    const off = String(process.env.STUDY_CACHE || '').toLowerCase() === '0';
    const db = cloudDb();
    if (process.env.STUDY_CACHE_TRACE) {
      try { console.log('[study-cache] ' + req.method + ' ' + String(req.url).slice(0, 220)); } catch (e0) {}
    }
    if (off || !db || !db.studyCache) {
      if (req.method === 'GET') { req.resume(); return send(res, 404, JSON.stringify({ ok: false, disabled: true }), 'application/json; charset=utf-8'); }
      req.resume();
      return readRequestBody(req).then(() => send(res, 200, JSON.stringify({ ok: false, disabled: true }), 'application/json; charset=utf-8'));
    }
    const slugSource = function (slug) {
      // The slug names a file under app-local/pinets/src; keep it to a plain
      // file name so a crafted slug can never walk the tree.
      if (typeof slug !== 'string' || !/^[A-Za-z0-9_.\-]+$/.test(slug)) return null;
      try {
        const src = fs.readFileSync(path.join(ROOT, 'app-local', 'pinets', 'src', slug + '.pine'), 'utf8');
        if (src) return src;
      } catch (e) { /* not a registry script: fall through to the user store */ }
      // User-authored scripts are rows in the local Pine store (data/
      // pineScripts.json via pine-local.js), not files under src/. Without this
      // fallback every user script answered 400 and never got a cache row.
      try {
        const entry = pineLocal && pineLocal.get(slug);
        if (entry && typeof entry.source === 'string' && entry.source) return entry.source;
      } catch (e) { /* store down: treat as unknown */ }
      return null;
    };
    if (req.method === 'GET') {
      const q = url.parse(req.url, true).query || {};
      let inputs = {};
      if (q.inputs != null && q.inputs !== '') {
        try { inputs = JSON.parse(q.inputs); } catch (e) { inputs = null; }
      }
      const source = q.slug != null ? slugSource(String(q.slug)) : null;
      if (source == null || !q.symbol || !q.tf || inputs === null) {
        req.resume();
        return send(res, 404, JSON.stringify({ ok: false }), 'application/json; charset=utf-8');
      }
      const scriptKey = scriptKeyOf(String(q.slug), source);
      const hit = db.studyCache.get(scriptKey, String(q.symbol), String(q.tf), hashOfInputs(inputs));
      req.resume();
      if (!hit) return send(res, 404, JSON.stringify({ ok: false }), 'application/json; charset=utf-8');
      return send(res, 200, JSON.stringify({ ok: true, scriptKey: scriptKey, lastBarT: hit.lastBarT, plots: hit.plots }), 'application/json; charset=utf-8');
    }
    return readRequestBody(req).then(function (raw) {
      let body = {};
      try { body = JSON.parse(raw) || {}; } catch (e) { return send(res, 400, JSON.stringify({ ok: false, error: 'bad json' }), 'application/json; charset=utf-8'); }
      const source = body.slug != null ? slugSource(String(body.slug)) : null;
      const lastBarT = Math.round(Number(body.lastBarT));
      if (source == null || !body.symbol || !body.tf || !Number.isFinite(lastBarT) || !body.plots || typeof body.plots !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'slug, symbol, tf, lastBarT, plots required' }), 'application/json; charset=utf-8');
      }
      const scriptKey = scriptKeyOf(String(body.slug), source);
      try {
        db.studyCache.put(scriptKey, String(body.symbol), String(body.tf), hashOfInputs(body.inputs), body.plots, lastBarT);
        db.studyCache.dropStaleVersions(String(body.slug), scriptKey);
      } catch (e) {
        return send(res, 200, JSON.stringify({ ok: false, error: String(e && e.message) }), 'application/json; charset=utf-8');
      }
      return send(res, 200, JSON.stringify({ ok: true, scriptKey: scriptKey }), 'application/json; charset=utf-8');
    });
  }

  if (pathname === '/savesettings/' && req.method === 'POST') {
    return handleSaveSettings(req, res);
  }

  // Chart snapshots: the menu uploads the PNG here and shares it as /x/<id>/.
  // patches.js rewrites the tradingview.com host to a root-relative path, so the
  // share url the page builds is /www.tradingview.com/x/<id>/; accept both.
  if (pathname === '/snapshot/' && req.method === 'POST') {
    return handleSnapshotUpload(req, res);
  }
  if (pathname.startsWith('/x/')) {
    return handleSnapshotShare(req, res, pathname);
  }
  if (pathname.startsWith('/www.tradingview.com/x/')) {
    return handleSnapshotShare(req, res, pathname.slice('/www.tradingview.com'.length));
  }

  // Telemetry is fire-and-forget; answer locally so it doesn't log a 404.
  if (pathname.startsWith('/telemetry.tradingview.com/')) {
    req.resume();
    return send(res, 200, '{}', 'application/json; charset=utf-8');
  }

  // The page long-polls the news realtime channel (window.NEWS_STREAMING_URL
  // points here). The client opens it as an EventSource, so the answer must be
  // `text/event-stream`: a JSON body aborts the connection and the browser logs a
  // MIME error on every retry. Answer a real (silent) event stream instead; a
  // plain XHR caller still gets the empty JSON object.
  if (pathname.startsWith('/notifications.tradingview.com/news/channel')) {
    req.resume();
    if (String(req.headers.accept || '').indexOf('text/event-stream') !== -1) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      // Comment frames keep the stream open without inventing news events.
      res.write('retry: 15000\n: local mirror, no news channel\n\n');
      const ping = setInterval(function () {
        try { res.write(': ping\n\n'); } catch (e) { /* client gone */ }
      }, 20000);
      let closed = false;
      const done = function () {
        if (closed) return;
        closed = true;
        clearInterval(ping);
        try { res.end(); } catch (e) { /* already ended */ }
      };
      // `req` 'close' fires once the request body is consumed, which is
      // immediate for this GET and would end the stream at once (the client then
      // reconnects in a loop). Only the response's own close matters here.
      res.on('close', done);
      // Bound the lifetime so abandoned sockets cannot accumulate.
      setTimeout(done, 300000);
      return;
    }
    setTimeout(function () {
      try { send(res, 200, '{}', 'application/json; charset=utf-8'); } catch (e) { /* client gone */ }
    }, 5000);
    return;
  }

  // Paper-contest popup: asks its API for visible competitions at load and retries
  // on failure. No contest backend exists offline, and the contract is a list, so
  // answer empty; the popup then finds nothing to show and closes.
  if (/^\/papertrading(?:-free)?\.tradingview\.com\/competitions$/.test(pathname)) {
    req.resume();
    return send(res, 200, '[]', 'application/json; charset=utf-8');
  }

  // Alert/order presets live in TradingView's crud-storage. The page points
  // CRUD_STORAGE_URL at this server (see patches.js), so a list read answers with
  // an empty set. Writes are refused explicitly: a silent 200 would drop the
  // user's preset while the UI reported success.
  if (pathname.startsWith('/crud-storage.tradingview.com/')) {
    req.resume();
    if (req.method === 'GET') {
      return send(res, 200, JSON.stringify({ results: [] }), 'application/json; charset=utf-8');
    }
    return send(res, 501, JSON.stringify({ detail: 'crud-storage is read-only on the local mirror' }), 'application/json; charset=utf-8');
  }

  // TV Coins / referral panel in the user menu. The bundle reads `.fiat` as a
  // number (`.toString()`), so the shape must match even though every amount is
  // zero with no account backend.
  if (pathname === '/tvcoins/details/' || pathname === '/tvcoins/details') {
    req.resume();
    return send(res, 200, JSON.stringify({
      fiat: 0, coins: 0, earned: 0, referrals: 0, referred_users: 0,
      referral: { link: '', code: '' },
    }), 'application/json; charset=utf-8');
  }

  // Options analytics (symbol-details options widgets). The three hosts are
  // pointed here by patches.js; nothing is captured and no offline options
  // backend exists. The widgets read specific fields, so the in-time IV request
  // gets the exact shape its consumer needs (`symbol`, `standard-ivs`,
  // `real-ivs`) with every list empty: the block then renders its own empty
  // state instead of throwing. Everything else gets an empty object.
  if (pathname.startsWith('/options-charting.tradingview.com/')
      || pathname.startsWith('/options-storage.tradingview.com/')
      || pathname.startsWith('/options-spread-explorer.tradingview.com/')) {
    req.resume();
    if (pathname.indexOf('/v1/in-time-iv/') !== -1) {
      const symbol = decodeURIComponent(pathname.slice(pathname.indexOf('/v1/in-time-iv/') + '/v1/in-time-iv/'.length));
      return send(res, 200, JSON.stringify({ symbol: symbol, 'standard-ivs': [], 'real-ivs': [] }), 'application/json; charset=utf-8');
    }
    if (pathname.indexOf('/v1/volatility-chart') !== -1) {
      return send(res, 200, JSON.stringify({ 'x-axis': { x: [] }, plots: [] }), 'application/json; charset=utf-8');
    }
    return send(res, 200, '{}', 'application/json; charset=utf-8');
  }

  // Language switcher: the client POSTs a `language` form field here and expects
  // the server to persist it and redirect back to the page. There is no capture
  // for it, so answer it locally: set the cookie the page reads on reload and
  // redirect to the referring page (or the base chart).
  if (pathname === '/change_language/' || pathname === '/change_language') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 4096) { req.destroy(); }
    });
    req.on('end', () => {
      const m = /(?:^|&)language=([^&]*)/.exec(body);
      const lang = m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : '';
      const back = req.headers.referer || '/chart/j3mUKCaZ/';
      const headers = {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Location': back,
      };
      if (lang) headers['Set-Cookie'] = 'language=' + encodeURIComponent(lang) + '; Path=/; Max-Age=31536000';
      res.writeHead(302, headers);
      res.end();
    });
    return;
  }

  // Non-data channels never reach TradingView: if anything still asks, the
  // answer is a local no-op (nothing upstream is contacted).
  if (pathname.startsWith('/notifications.tradingview.com/')) {
    req.resume();
    return send(res, 200, '{}', 'application/json; charset=utf-8');
  }
  if (pathname.startsWith('/snowplow-pixel.tradingview.com/')) {
    req.resume();
    return send(res, 204, '', 'text/plain; charset=utf-8');
  }

  // Economic calendar events API: proxy live (the capture is a stale snapshot).
  if (pathname.startsWith('/economic-calendar.tradingview.com/')) {
    return proxyEconomicCalendar(req, res, pathname);
  }

  // Calendar Earnings / Dividends / IPO tabs query the scanner with
  // label-product=calendar-*. The capture has no /global/scan, so proxy those
  // scans live; the rest of the scanner stays on the capture.
  if (pathname === '/scanner.tradingview.com/global/scan'
      && /label-product=calendar-/.test(req.url || '')) {
    return proxyUpstream('scanner.tradingview.com', req, res, '/global/scan', 'scanner-calendar');
  }

  // Screeners panel scans (any market): proxy live so the rows reflect the
  // current filters/sort. Falls back to the captured scan when offline.
  if (/^\/scanner\.tradingview\.com\/[^/]+\/scan$/.test(pathname)) {
    return proxyScannerScan(req, res, pathname);
  }

  // Screeners saved-screen dropdown asks for the "recently used" screens. The
  // client expects an array (it maps over the result), and the capture kept the
  // saved-screen array under /screens/index.html. Serve that.
  if (pathname.startsWith('/screener-storage.tradingview.com/screener-storage/api/v2/screens/recently_used')) {
    const file = path.join(ROOT, 'screener-storage.tradingview.com', 'screener-storage', 'api', 'v2', 'screens', 'index.html');
    if (fs.existsSync(file)) {
      return send(res, 200, fs.readFileSync(file, 'utf8'), 'application/json; charset=utf-8');
    }
  }

  // Text notes client (bundle 92858) talks /textnotes/* with FormData. The
  // capture kept no textnote payloads; answer the contract-shaped empty set
  // ({notes:[],data:{}} per _handleResponse usage) and fail write thunks
  // cleanly instead of 404-ing into the widget.
  if (pathname === '/textnotes/getall/' || pathname === '/textnotes/getall') {
    return send(res, 200, '{"notes":[],"data":{}}', 'application/json; charset=utf-8');
  }
  if (pathname.startsWith('/textnotes/add') || pathname.startsWith('/textnotes/edit')) {
    req.resume();
    return send(res, 500, 'textnotes: no captured write support', 'text/plain; charset=utf-8');
  }
  if (pathname.startsWith('/textnotes/remove')) {
    req.resume();
    return send(res, 200, 'ok', 'text/plain; charset=utf-8');
  }

  // News mediator public reads (news widget / earnings events): never captured.
  // Contract-shaped empty envelopes keep the widgets quiet instead of 404-ing.
  if (pathname.startsWith('/news-mediator.tradingview.com/public/view/v1/')) {
    return send(res, 200, '{"items":[],"total":0,"hasMore":false}', 'application/json; charset=utf-8');
  }
  if (pathname.startsWith('/news-mediator.tradingview.com/public/news-flow/v1/meta')) {
    return send(res, 200, '{"counts":{},"publishers":[],"topics":[]}', 'application/json; charset=utf-8');
  }
  // Symbol-filtered news feed (news-flow/v2/news). Never captured; an empty
  // envelope keeps the widget quiet for every symbol, including investing ones
  // that TradingView has no feed for.
  if (pathname.startsWith('/news-mediator.tradingview.com/public/news-flow/')) {
    return send(res, 200, '{"items":[],"total":0,"hasMore":false}', 'application/json; charset=utf-8');
  }

  // Pasted chart images (drawing LineToolImage objects). Bytes live in
  // cloud.db `blobs`; the URL shape is `/chart-images/<uid>/<file>.png`.
  if (pathname.startsWith('/chart-images/')) {
    if (req.method === 'POST') return handleImageUpload(req, res);
    return serveChartImage(req, res, pathname);
  }
  if (pathname === '/charts/uploads/generate-link/' && req.method === 'POST') {
    return handleUploadGenerateLink(req, res);
  }

  // Symbol logos (watchlist/screener avatars). The capture holds the real brand
  // SVGs for the symbols it saw, under a directory named after this host
  // (apple.svg, tesla.svg, country/, indices/, ...). Serve capture first, then
  // fetch upstream for a symbol the capture missed, then a letter placeholder.
  if (pathname.startsWith('/s3-symbol-logo.tradingview.com/')) {
    return serveSymbolLogo(req, res, pathname.slice('/s3-symbol-logo.tradingview.com/'.length));
  }

  // Calendar Earnings tab then resolves live earnings calls via the news
  // mediator's doc-screener API, which was never captured. Proxy it live.
  if (pathname.startsWith('/news-mediator.tradingview.com/public/doc-screener/')) {
    const rest = pathname.slice('/news-mediator.tradingview.com'.length);
    return proxyUpstream('news-mediator.tradingview.com', req, res, rest, 'news-mediator-doc-screener');
  }

  // ---------------------------------------------------------------- alerts (P1)
  // The alerts facade URL is rewritten to the local host (patches.js), so all
  // alerts traffic lands here. The list is owner-scoped cloud.db rows — not
  // the static capture — so the panel shows the user's own alerts and edits
  // persist. Other captured pricealerts files (offline fires) fall through to
  // the static capture untouched.
  if (pathname.startsWith('/pricealerts.tradingview.com/')) {
    const alertReply = alertFacade(req, res, pathname);
    if (alertReply) return alertReply;
  }

  // Chart drawings persistence (line tools / groups).
  if (pathname.startsWith(CHART_STORAGE_PREFIX)) {
    return handleChartStorage(req, res, pathname, query);
  }

  // Drawing-tool templates (per tool): list names, load one, save, remove.
  // See readDrawingTemplates() for the contract and storage layout.
  const dtList = /^\/drawing-templates\/([^/]+)\/?$/.exec(pathname);
  if (dtList && (req.method === 'GET' || req.method === 'HEAD')) {
    const names = drawingTemplateNames(decodeURIComponent(dtList[1]));
    return send(res, 200, JSON.stringify(names), 'application/json; charset=utf-8');
  }
  const dtGet = /^\/drawing-template\/([^/]+)\/?$/.exec(pathname);
  if (dtGet && (req.method === 'GET' || req.method === 'HEAD')) {
    const tool = decodeURIComponent(dtGet[1]);
    let tplName = '';
    try { tplName = new URL(req.url, 'http://127.0.0.1').searchParams.get('templateName') || ''; } catch { /* ignore */ }
    const per = readDrawingTemplates()[tool];
    const content = per && per[tplName] !== undefined ? per[tplName] : null;
    return send(res, 200, JSON.stringify(content == null ? {} : { content }), 'application/json; charset=utf-8');
  }
  if (pathname === '/save-drawing-template/' && req.method === 'POST') {
    return handleDrawingTemplateSave(req, res);
  }
  if (pathname === '/remove-drawing-template/' && req.method === 'POST') {
    return handleDrawingTemplateRemove(req, res);
  }

  // Custom chart themes. The app fetches the saved-theme list here and .json()s
  // it, and stores a "Chart template" through /save-theme/. Without a JSON
  // response the global-search dialog rejects and never opens; answering with
  // an empty list while discarding the save made template saving a no-op.
  if (pathname === '/themes/' || pathname === '/themes') {
    return send(res, 200, JSON.stringify(Object.keys(readThemes())), 'application/json; charset=utf-8');
  }
  if (pathname === '/theme/' || pathname === '/theme') {
    let themeName = '';
    try { themeName = new URL(req.url, 'http://127.0.0.1').searchParams.get('themeName') || ''; } catch { /* ignore */ }
    const themes = readThemes();
    const body = themeName && themes[themeName] !== undefined
      ? { content: themes[themeName] }
      : {};
    return send(res, 200, JSON.stringify(body), 'application/json; charset=utf-8');
  }
  if (pathname === '/save-theme/' && req.method === 'POST') {
    return handleThemeSave(req, res);
  }
  if (pathname === '/remove-theme/' && req.method === 'POST') {
    return handleThemeRemove(req, res);
  }

  // Saved study templates / broker plans are JSON APIs on the real site. The
  // capture did not include them, so answer with empty collections instead of
  // plain-text 404s (which break the app's .json() calls).
  if (pathname === '/api/v1/study-templates' || pathname.startsWith('/api/v1/study-templates/')) {
    return handleStudyTemplates(req, res, pathname);
  }
  if (pathname === '/api/v1/brokers/trading_panel') {
    return send(res, 200, '[]', 'application/json; charset=utf-8');
  }

  // pine-facade/list is filtered by ?filter=standard|candlestick|fundamental|
  // saved. The capture stored each filter's response under a content-hashed
  // name, and the plain list.html is the fundamental set. Without this dispatch
  // every tab (Technicals, Fundamentals, Patterns, My scripts) got the same
  // fundamental list, which is why the built-in list was wrong and duplicated.
  {
    const m = /\/pine-facade\/list\/?$/.exec(pathname);
    if (m) {
      const PINE_LIST = {
        standard: 'list-7c2c823b94c56.html',
        candlestick: 'list-0ceda9546bd118.html',
        saved: 'list-62e800277dda18.html',
        fundamental: 'list.html',
      };
      const filter = String(query.filter || '').toLowerCase();
      let body;
      try {
        body = fs.readFileSync(path.join(ROOT, 'pine-facade.tradingview.com', 'pine-facade', PINE_LIST[filter] || 'list.html'), 'utf8');
      } catch {
        body = '[]';
      }
      // "My scripts" = the local custom scripts that pine-build actually
      // compiled (app-local/pinets/registry.json). The capture also carried the
      // account's private saved-script list (list-62e800277dda18.html); those
      // are names without a local implementation and belong to an account, so
      // they are deliberately NOT merged in. Only real user scripts (no
      // stdName, compiles OK) appear here; compiled built-in stand-ins
      // (stdName) stay in the Technicals tab where they belong.
      if (filter === 'saved') {
        const rows = [];
        try {
          const reg = readPineRegistry();
          const ours = (reg.scripts || []).filter((s) => s && s.ok && !s.stdName).map((s) => ({
            scriptIdPart: 'USER;' + s.id,
            version: '1.0',
            scriptName: s.name,
            scriptTitle: s.name,
            modified: Math.floor(Date.parse(reg.build || 0) / 1000),
            scriptSource: '',
            isTVScriptBuiltIn: false,
            extra: { kind: 'study', sourceInputsCount: 0, shortDescription: s.shortDescription, is_price_study: !!s.overlay },
          }));
          rows.push(...ours);
        } catch (e) {
          console.error('pine list build failed:', e.message);
        }
        // Locally saved scripts (Pine editor saves) come from the shared store.
        if (pineLocal) {
          try { rows.push(...pineLocal.listForFacade()); } catch (e) { console.error('pine saved list failed:', e.message); }
        }
        body = JSON.stringify(rows);
      }
      return send(res, 200, body, 'application/json; charset=utf-8');
    }
  }

  // Merged Pine registry + saved-script sources. The engine boots from
  // /app-local/pinets/registry.json (build-time compiled scripts) and fetches a
  // script's Pine source from /app-local/pinets/src/<slug>.pine. Locally saved
  // scripts are merged into both, so a layout that restored one still computes
  // after a reload, exactly like the build-time rows.
  if (pathname === '/app-local/pinets/registry.json') {
    let reg = { scripts: [] };
    try { reg = readPineRegistry(); } catch {}
    const scripts = (reg.scripts || []).slice();
    if (pineLocal) {
      for (const e of Object.values(pineLocal.all() || {})) {
        const row = pineLocal.asRegistryEntry(e && e.id);
        if (row) scripts.push(row);
      }
    }
    return send(res, 200, JSON.stringify({ build: reg.build || null, scripts }), 'application/json; charset=utf-8');
  }
  {
    const sm = /^\/app-local\/pinets\/src\/([^/]+)\.pine$/.exec(pathname);
    if (sm && pineLocal) {
      const rid = (() => { try { return decodeURIComponent(sm[1]); } catch { return sm[1]; } })();
      const entry = pineLocal.get(rid);
      if (entry && typeof entry.source === 'string') {
        // The PineTS worker only accepts v5. Legacy v1–v4 scripts are stored in
        // their original form (the editor keeps showing exactly what was saved),
        // and normalized on the way out, using the same rewriter pine-local
        // compiles their metainfo with.
        let src = entry.source;
        try {
          const V4 = require('./pine-v4');
          if (V4.needsNormalize(src)) src = V4.toV5(src);
          else if (typeof V4.coerceIntLiterals === 'function') src = V4.coerceIntLiterals(src);
          if (typeof V4.qualifyRemovedBuiltins === 'function') src = V4.qualifyRemovedBuiltins(src);
        } catch (e) { /* normalization is best-effort */ }
        return send(res, 200, src, 'text/plain; charset=utf-8');
      }
      // Public/community script: the engine and worker fetch the (normalized)
      // source by its PUB;<hash> slug. Register/fetch it on first request.
      if (pinePub && /^PUB;/.test(rid)) {
        try {
          const pub = await pinePub.ensure(rid);
          if (pub && pub.ok && typeof pub.source === 'string') {
            return send(res, 200, pub.source, 'text/plain; charset=utf-8');
          }
          return send(res, 404, 'no source for ' + rid, 'text/plain; charset=utf-8');
        } catch (e) { return send(res, 500, 'pub source error', 'text/plain; charset=utf-8'); }
      }
    }
  }

  // Saved-layout API (save / list / count / delete / load).
  if (pathname === '/api/v1/charts/save/' && req.method === 'POST') {
    return handleChartSave(req, res);
  }
  if (pathname === '/api/v1/charts/count/') {
    return handleChartCount(res);
  }
  if (pathname === '/api/v1/charts/delete/' && req.method === 'POST') {
    return handleChartDelete(req, res);
  }
  // POST /charts/<uid>/clone/ - "Make a copy..." from the layouts menu.
  {
    const cloneMatch = /^\/charts\/([^/]+)\/clone\/?$/.exec(pathname);
    if (cloneMatch && req.method === 'POST') {
      return handleChartClone(req, res, decodeURIComponent(cloneMatch[1]));
    }
  }
  if (pathname === '/my-charts/' || pathname === '/my-charts') {
    return send(res, 200, JSON.stringify(listLayouts()), 'application/json; charset=utf-8');
  }
  // User-sync profile endpoint. The app's syncUserData fetches it and sets
  // window.is_authenticated / window.user.pro_plan from the response, keeping
  // the signed-in local plan consistent app-wide (it would otherwise log an
  // unexpected-response error). Reports a top-tier plan: no plan limits.
  if (pathname === '/pro-plans/profile/' || pathname === '/pro-plans/profile') {
    return send(res, 200, JSON.stringify({ pro_plan: 'pro_premium_expert' }), 'application/json; charset=utf-8');
  }
  // Upgrade-offer endpoint (getOfferButtonInfo -> /pro-plans/offers/button/).
  // The header toolbar refetches this on every login-state change and turns a
  // non-empty offer into blinking "Upgrade" pills. There is no paid tier to
  // upsell to here, so it always answers "no offer" — the pills never exist.
  if (pathname === '/pro-plans/offers/button/' || pathname === '/pro-plans/offers/button') {
    return send(res, 200, JSON.stringify({ response: {} }), 'application/json; charset=utf-8');
  }
  // Desktop-shell entitlement flags (EntitlementService -> /pro-plans/features/).
  // The shell validates the shape strictly: {response:{features:{<plan>:{...}}}}
  // where every plan value is an object. It probes this on startup and retries
  // three times, 30s apart, on any failure; a 404 therefore produced a permanent
  // warn loop and left the desktop-only features switched off. Flags are read by
  // EntitlementService.isFeatureAllowed: tab linking and crosshair sync between
  // windows. Every tier is granted here, so no plan gate ever hides them.
  if (pathname === '/pro-plans/features/' || pathname === '/pro-plans/features') {
    const desktopFlags = { DESKTOP_TAB_LINKING: true, DESKTOP_CROSSHAIR_SYNC: true };
    return send(res, 200, JSON.stringify({
      response: {
        features: {
          free: { ...desktopFlags },
          basic: { ...desktopFlags },
          pro: { ...desktopFlags },
        },
      },
    }), 'application/json; charset=utf-8');
  }
  // Chart-api quote token. The data feed's AuthToken helper POSTs here to obtain
  // a JWT it forwards to the socket. This mirror runs an anonymous session (no
  // account and no token of ours), so answer with an empty token rather than a
  // 404: the client then behaves exactly like a logged-out viewer — it loads the
  // anonymous/delayed feed without the ChartApi.AuthToken fetch error.
  if (pathname === '/quote_token/' || pathname === '/quote_token') {
    return send(res, 200, '""', 'application/json; charset=utf-8');
  }
  {
    const m = /^\/(?:www\.tradingview\.com\/)?chart\/([^/]+)\/json\/$/.exec(pathname);
    if (m) return handleChartJson(res, m[1]);
  }

  // Charts Library storage API for the local-study terminal (charts + templates).
  try {
    if (await handleTvStorage(req, res, pathname)) return;
  } catch (e) {
    console.error('tv-storage error:', e);
    return send(res, 500, 'storage error');
  }

  // Local watchlist backend (create/copy/append/remove/rename, unlimited + persistent).
  try {
    if (await symbolsApi.handle(req, res, pathname)) return;
  } catch (e) {
    console.error('symbols-api error:', e);
    return send(res, 500, 'symbols api error');
  }

  // Symbol-search proxy: the app calls symbol-search.tradingview.com, which is
  // cross-origin and was not captured. /__ss/* is re-originated server-side.
  if (pathname.startsWith('/__ss/')) {
    return proxySymbolSearch(req, res, pathname.slice('/__ss'.length));
  }

  // Community / script-library endpoints were not captured. Re-originate the
  // public ones so the dialog's Editors' picks / Top / Trending tabs fill in
  // (they use ?offset&count&sort paging). personal-access requires a login and
  // just returns the upstream status. The captured POST /pubscripts-get/ (exact)
  // is left to the static handler below.
  if (pathname.startsWith('/pubscripts-library/')
      || pathname.startsWith('/pubscripts-suggest-json/')
      || pathname === '/pubscripts-get/personal-access/'
      || pathname === '/api/v1/script_packages/store/') {
    return proxyUpstream('www.tradingview.com', req, res, pathname, 'pubscripts');
  }

  // pine-facade write endpoints: the Pine editor's save/rename/delete/version
  // history, answered from the local `pineScripts` store (pine-local.js). The
  // real editor keeps scripts on TradingView's pine-facade; here they are local
  // rows, so Save / Save as / Rename / Delete / Versions all work with no
  // account. Unknown/non-USER ids fall through to the read/proxy handlers below.
  if (pineLocal && pathname.startsWith('/pine-facade.tradingview.com/pine-facade/')) {
    const dec = (() => { try { return decodeURIComponent(pathname); } catch { return pathname; } })();
    const rel = dec.slice('/pine-facade.tradingview.com/pine-facade/'.length);
    const method = req.method || 'GET';
    const okJson = (obj) => send(res, 200, JSON.stringify(obj), 'application/json; charset=utf-8');
    const txt = (s) => send(res, 200, s, 'text/plain; charset=utf-8');
    const saveResult = (entry) => okJson({ success: true, result: { metaInfo: buildPineMetaInfo('USER', entry.id, entry.version, entry) } });
    // The chart/editor address a script as `USER;<rid>`; the local store keys
    // rows by the bare `<rid>`. Every write endpoint must strip the namespace
    // prefix, otherwise save-next would miss the row and mint `USER;USER;<rid>`.
    const nlid = (x) => { try { return decodeURIComponent(x).replace(/^USER;/, ''); } catch { return String(x).replace(/^USER;/, ''); } };

    // POST save/new and save/new_draft (multipart field `source`).
    if (method === 'POST' && (rel === 'save/new' || rel === 'save/new_draft')) {
      const body = await readRequestBody(req);
      const src = multipartField(body, 'source');
      const name = query.name ? String(query.name) : '';
      const allowOverwrite = String(query.allow_overwrite) === 'true' || String(query.allow_overwrite) === '1';
      return saveResult(await pineLocal.saveNew(src, name, allowOverwrite));
    }
    // POST save/next/<id> and save/next_draft/<id> — save an existing script.
    let snm = /^save\/next(?:_draft)?\/([^/]+?)\/?$/.exec(rel);
    if (method === 'POST' && snm) {
      const body = await readRequestBody(req);
      const src = multipartField(body, 'source');
      const name = query.name ? String(query.name) : '';
      return saveResult(await pineLocal.saveNext(nlid(snm[1]), src, name));
    }
    // POST parse_title — the editor asks for the script's display title.
    if (method === 'POST' && rel === 'parse_title') {
      const body = await readRequestBody(req);
      return okJson({ success: true, result: pineLocal.titleOf(multipartField(body, 'source')) });
    }
    // POST translate_source/<id> — compile the editor's current source. Used by
    // "Add to chart" from the editor before the script is saved.
    if (method === 'POST' && /^translate_source\//.test(rel)) {
      const id = decodeURIComponent(rel.slice('translate_source/'.length)).replace(/\/.*$/, '');
      const rid = id.replace(/^USER;/, '');
      const body = await readRequestBody(req);
      const src = multipartField(body, 'source');
      const name = pineLocal.titleOf(src);
      const meta = await pineLocal.buildMetainfo(src, name, rid);
      const entry = { id: rid, name, shortDescription: name, metainfo: meta.metainfo };
      return okJson({ success: true, result: { metaInfo: buildPineMetaInfo('USER', rid, '1.0', entry) } });
    }
    // Event name (POST, no body) and version name (PUT name/<id>/<ver>).
    let rnm = /^rename\/([^/]+?)\/?$/.exec(rel);
    if (method === 'POST' && rnm) {
      pineLocal.rename(nlid(rnm[1]), query.name);
      return okJson({});
    }
    let unm = /^name\/([^/]+?)\/([^/]+?)\/?$/.exec(rel);
    if (method === 'PUT' && unm) {
      pineLocal.rename(nlid(unm[1]), query.name);
      return okJson({});
    }
    // POST delete/<id> (raw body — no handleResult on the client).
    let delm = /^delete\/([^/]+?)\/?$/.exec(rel);
    if (method === 'POST' && delm) {
      pineLocal.del(nlid(delm[1]));
      return okJson({});
    }
    // GET versions/<id> and versions/<id>/last (array; last reads [0].version).
    let vm = /^versions\/([^/]+?)(?:\/(last))?\/?$/.exec(rel);
    if (method === 'GET' && vm) {
      // Always answer here, even for an unknown/deleted id: falling through
      // would hit the unauthenticated upstream and return a 401 JSON body, so
      // the editor's version panel would error instead of showing "no versions".
      return okJson(pineLocal.versionList(nlid(vm[1])) || []);
    }
    // GET is_auth_to_write/<id> — locally saved scripts are always writable.
    // Answer false (not fall through) for an unknown/deleted id for the same
    // reason: the upstream would 401.
    let awm = /^is_auth_to_write\/([^/]+?)\/?$/.exec(rel);
    if (method === 'GET' && awm) {
      return txt(pineLocal.get(nlid(awm[1])) ? 'true' : 'false');
    }
  }

  // Public / community Pine scripts (Trending, Top, Editors' picks): registered
  // on demand from the upstream pine-facade (public, no auth) and compiled here
  // so the chart-side PineTS worker and this metaInfo agree. Legacy v4 scripts
  // are normalized to v5 first (pine-v4.js). Protected scripts have no source.
  if (pinePub && pathname.startsWith('/pine-facade.tradingview.com/pine-facade/')) {
    const dec = (() => { try { return decodeURIComponent(pathname); } catch { return pathname; } })();
    const pm = /^\/pine-facade\.tradingview\.com\/pine-facade\/(is_auth_to_get|is_auth_to_write|get|translate)\/PUB;([^/]+)\/([^/?]+)\/?$/.exec(dec);
    if (pm) {
      const [, kind, hash, ver] = pm;
      try {
        const entry = await pinePub.ensure('PUB;' + hash, ver);
        if (kind === 'is_auth_to_get') {
          return send(res, 200, entry && entry.ok ? 'true' : 'false', 'text/plain; charset=utf-8');
        }
        if (kind === 'is_auth_to_write') {
          return send(res, 200, 'false', 'text/plain; charset=utf-8');
        }
        if (!entry || !entry.ok) {
          // Protected/private script: no source to compute from. Answer quietly
          // so the client does not hang waiting on an unauthenticated upstream.
          return send(res, 200, kind === 'translate'
            ? '{"success":false,"message":"script source not public"}'
            : 'false', 'text/plain; charset=utf-8');
        }
        if (kind === 'get') {
          return send(res, 200, JSON.stringify({
            scriptName: entry.name, source: entry.source, scriptTitle: entry.name,
            version: entry.version, versionName: null,
            created: new Date(0).toISOString(), lastVersionMaj: entry.version,
          }), 'application/json; charset=utf-8');
        }
        // translate -> the same envelope the USER/STD block returns; the
        // client's pineFacadeFetch reads result.metaInfo from it.
        const metaInfo = buildPineMetaInfo('PUB', hash, ver, entry);
        return send(res, 200, JSON.stringify({ success: true, result: { metaInfo } }), 'application/json; charset=utf-8');
      } catch (e) {
        return send(res, 200, kind === 'translate' ? '{"success":false}' : 'false', 'text/plain; charset=utf-8');
      }
    }
  }

  // Our compiled Pine scripts are served facade-locally: the real app stores
  // them server-side (saved list -> translate on add -> source on open), we
  // store them in app-local/pine (registry.json + .pine sources). Same
  // response shapes as the captured real flow, just sourced from the build.
  if (pathname.startsWith('/pine-facade.tradingview.com/pine-facade/')) {
    const dec = (() => { try { return decodeURIComponent(pathname); } catch { return pathname; } })();
    const mm = /^\/pine-facade\.tradingview\.com\/pine-facade\/(is_auth_to_get|get|translate)\/(USER|STD);([^/]+)\/([^/?]+)\/?$/.exec(dec);
    if (mm) {
      const [, kind, ns, rid, ver] = mm;
      let entry = null;
      if (ns === 'USER') {
        // The registry only stands in for true user scripts (My scripts).
        // Built-in STD identities are served by TV itself (real translate /
        // get source are open_no_auth) — intercepting them with our compiled
        // metaInfo would desync inputs/styles from the native twins.
        try {
          const reg = readPineRegistry();
          entry = (reg.scripts || []).find((s) => s && s.ok && s.id === rid) || null;
        } catch {}
        // Locally saved scripts (Pine editor) live in the store instead.
        if (!entry && pineLocal) {
          try { entry = pineLocal.asRegistryEntry(rid); } catch {}
        }
      }
      if (!entry && ns === 'STD') {
        // Built-in: fall through to the disk/proxy handler below.
      } else if (!entry) {
        // A saved real-account script without a local build: fail fast and
        // quietly instead of hanging on an unauthenticated upstream call.
        return send(res, 200, kind === 'translate' ? '{"success":false,"message":"not compiled in this mirror"}' : 'false', 'text/plain; charset=utf-8');
      } else {
      if (kind === 'is_auth_to_get') return send(res, 200, 'true', 'text/plain; charset=utf-8');
      if (kind === 'get') {
        // getPineSourceCode expects JSON ({scriptName, source, scriptTitle,
        // version, versionName, created, lastVersionMaj}); the editor reads it
        // verbatim. Saved scripts carry their source inline; build-time rows
        // read it from app-local/pinets/src.
        let src = '';
        if (entry.saved) {
          src = entry.source || '';
        } else {
          for (const p of [
            path.join(ROOT, 'app-local', 'pinets', 'src', (entry.src || rid) + '.pine'),
            path.join(ROOT, 'pine-build', 'scripts', entry.source || (rid + '.pine')),
          ]) {
            try { src = fs.readFileSync(p, 'utf8'); break; } catch {}
          }
        }
        const createdIso = entry.created ? new Date(entry.created).toISOString() : new Date(0).toISOString();
        return send(res, 200, JSON.stringify({
          scriptName: entry.name,
          source: src,
          scriptTitle: entry.name,
          version: entry.version || ver,
          versionName: null,
          created: createdIso,
          lastVersionMaj: entry.version || ver,
        }), 'application/json; charset=utf-8');
      }
      // translate -> full metaInfo, exactly the shape the real translate
      // returns (captured in tmp-net-translate-121-resp): id Script$USER;...,
      // hidden inputs text/pineId/pineVersion/pineFeatures, plots/styles.
      //
      // A compiled stand-in for a built-in carries the built-in's own wire
      // identity (STD;<Name>), not a USER; id — the chart model keys studies by
      // the exact `Script$STD;<Name>@tv-scripting-*` string it received when the
      // row was clicked, and resolveStdStudy looks that up on the engine side.
      const wireNs = (ns === 'STD') ? 'STD' : 'USER';
      const metaInfo = buildPineMetaInfo(wireNs, rid, ver, entry);
      return send(res, 200, JSON.stringify({ success: true, result: { metaInfo } }), 'application/json; charset=utf-8');
      } // end else (registry hit)
    }
  }

  // pine-facade serves the study metadata / compiled script used when adding a
  // built-in indicator or restoring a saved one (is_auth_to_get, versions/.../last,
  // translate). Only a couple of responses were captured, so serve those from
  // disk and re-originate everything else to the live host; otherwise adding any
  // indicator 404s and silently does nothing.
  if (pathname.startsWith('/pine-facade.tradingview.com/pine-facade/')) {
    const rel = pathname.slice('/pine-facade.tradingview.com/'.length);
    let local = path.join(ROOT, 'pine-facade.tradingview.com', rel);
    if (rel.endsWith('/') || rel.endsWith('\\')) local = path.join(local, 'index.html');
    if (!fs.existsSync(local) && fs.existsSync(local + '.html')) local += '.html';
    if (fs.existsSync(local) && fs.statSync(local).isFile()) {
      return send(res, 200, fs.readFileSync(local, 'utf8'), 'text/plain; charset=utf-8');
    }
    const rawPath = req.url.split('?')[0];
    return proxyUpstream('pine-facade.tradingview.com', req, res,
      rawPath.replace('/pine-facade.tradingview.com', ''), 'pine-facade');
  }

  if (pathname === '/' || pathname === '') {
    res.writeHead(302, { Location: '/www.tradingview.com/chart/j3mUKCaZ/' });
    return res.end();
  }

  if (pathname.endsWith('/')) pathname += 'index.html';

  // map to file
  let file = path.join(ROOT, pathname);
  if (!file.startsWith(ROOT)) return send(res, 403, 'forbidden');

  // the page lives under /www.tradingview.com/... ; also accept /chart/... and /api/...
  if (!fs.existsSync(file)) {
    const alt = path.join(ROOT, 'www.tradingview.com', pathname);
    if (fs.existsSync(alt)) file = alt;
  }

  // allow extensionless -> .html. The capture sometimes stores a JSON API both
  // as a directory (e.g. .../api/v1/columns/ containing filters/params) and as
  // its .html payload (.../columns.html). Treat a directory as "not a file" so
  // the sibling .html wins instead of falling through to a 404.
  if ((!fs.existsSync(file) || !fs.statSync(file).isFile()) && fs.existsSync(file + '.html')) file += '.html';

  // Layout switching: /chart/<uid>/ for a locally-saved layout serves the base
  // chart page with that layout's initData spliced in.
  const chartMatch = /^(?:\/www\.tradingview\.com)?\/chart\/([^/]+)\/index\.html$/.exec(pathname);
  const chartUid = chartMatch ? chartMatch[1] : null;
  const savedLayouts = readLayouts();
  if ((!fs.existsSync(file) || !fs.statSync(file).isFile()) && chartUid) {
    const base = path.join(ROOT, 'www.tradingview.com', 'chart', 'j3mUKCaZ', 'index.html');
    if (fs.existsSync(base)) file = base;
  }

  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    // Missing bundle SVG (promo/interstitial art whose hashed name comes from a
    // server manifest the capture does not contain). A transparent SVG keeps the
    // layout identical and stops a 404 per missing asset; nothing is drawn.
    if (/\.svg$/i.test(pathname)) {
      return send(res, 200, '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"></svg>', 'image/svg+xml; charset=utf-8');
    }
    try { fs.appendFileSync(path.join(ROOT, 'serve-404.log'), new Date().toISOString() + ' ' + req.method + ' ' + pathname + '\n'); } catch {}
    return send(res, 404, 'not found: ' + pathname);
  }

  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';

  // The local-study terminal is our own page + the standalone Charting Library
  // (which computes indicators locally). Serve it byte-for-byte: no URL rewrite
  // and no site patches.
  if (pathname.startsWith('/terminal/')) {
    const buf = fs.readFileSync(file);
    res.writeHead(200, {
      'Content-Type': type,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
      'Content-Length': buf.length,
    });
    return res.end(buf);
  }

  // Rewrite HTML / CSS / JS so absolute tradingview URLs resolve locally.
  if (ext === '.html' || ext === '.css' || ext === '.js' || ext === '.svg') {
    let body = fs.readFileSync(file, 'utf8');
    body = rewrite(body);
    // Apply our local override patches (limits, features, UI tweaks).
    if (ext === '.js') {
      const res = applyJsPatches(body);
      body = res.text;
      if (res.applied.length && !servedPatches.has(pathname)) {
        servedPatches.add(pathname);
        console.log('patched ' + pathname + ' -> ' + res.applied.join(', '));
      }
    } else if (ext === '.html') {
      body = applyHtmlPatches(body).text;
      // Restore the saved layout state (symbol/interval/studies/settings) for
      // this chart page so reopening the app shows the last-saved layout.
      if (chartUid && savedLayouts[chartUid]) {
        body = spliceInitData(body, savedLayouts[chartUid]);
      }
      // Show the user's real watchlists: the panel renders the page-embedded
      // snapshot at boot, so it must carry the current document.
      if (chartUid) {
        body = spliceWatchlist(body);
        // Persisted coach-mark dismissals, injected before any bundle runs.
        body = spliceLocalSettings(body);
      }
    }
    return send(res, 200, body, type);
  }

  const buf = fs.readFileSync(file);
  res.writeHead(200, {
    'Content-Type': type,
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
    'Content-Length': buf.length,
  });
  res.end(buf);
});

server.listen(PORT, HOST, () => {
  console.log('serving ' + ROOT);
  console.log('http://' + HOST + ':' + PORT + '/chart/j3mUKCaZ/');
  // Load every owner's alerts so alerts can fire before any page opens. The db
  // opens lazily on first request, so the first warm can silently no-op; retry
  // on a short timer until at least one owner's alerts are in memory.
  warmAlertEngine();
  let warmTries = 10;
  const warmTimer = setInterval(function () {
    if (ownerAlertCache.size > 0 || warmTries-- <= 0) {
      clearInterval(warmTimer);
      if (ownerAlertCache.size === 0) console.log('[alerts-engine] warm retry gave up: no alerts loaded');
      return;
    }
    warmAlertEngine();
  }, 3000);
});