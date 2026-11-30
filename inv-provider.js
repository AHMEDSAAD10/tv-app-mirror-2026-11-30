'use strict';
// Investing.com second data provider — Phase 1 (standalone, no mirror wiring).
//
// Transport intentionally sends NO `User-Agent` header: a browser-like UA makes
// Cloudflare answer 403 ("Just a moment..."); a UA-less request passes (200).
// Verified live 2026-11-22. Node's https.get adds no User-Agent by default, so
// we must simply never set one.
//
// Symbols are namespaced `INV:<id>` so the mirror's routing can tell an
// investing symbol from a TradingView one.

const https = require('https');
const { execFile } = require('child_process');

const BASE = 'https://endpoints.investing.com/pd-instruments/v1';

// Cloudflare fingerprints the client. Measured 2026-11-22 on this machine:
//   - Node https / fetch (any headers)   -> 403
//   - curl.exe, no User-Agent             -> 403
//   - curl.exe + Chrome User-Agent        -> 200 (search, meta, candles, quotes)
// So the default transport shells out to curl.exe with a Chrome UA.
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function parseJson(url, body) {
  try { return JSON.parse(body); } catch (e) { throw new Error('bad JSON ' + url + ': ' + e.message); }
}

// Default transport: curl.exe + Chrome UA (the config Cloudflare accepts here).
// One retry: a deep page is a multi-second fetch and a single transient curl
// failure (timeout, reset) would otherwise blank the chart.
function curlGetJson(url, tries) {
  const attempts = tries || 2;
  return new Promise((resolve, reject) => {
    const go = (n, lastErr) => {
      execFile('curl.exe', ['-s', '--max-time', '25', '-A', CHROME_UA, url],
        { maxBuffer: 32 * 1024 * 1024, windowsHide: true },
        (err, stdout) => {
          if (err) {
            if (n > 1) { go(n - 1, err); return; }
            reject(new Error('curl failed ' + url + ': ' + err.message));
            return;
          }
          try { resolve(parseJson(url, String(stdout))); } catch (e) { reject(e); }
        });
    };
    go(attempts, null);
  });
}

// Fallback transport (no dependency on curl.exe). Returns 403 on this host today.
function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { Accept: 'application/json' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode !== 200) {
          reject(new Error('HTTP ' + res.statusCode + ' ' + url + ' :: ' + body.slice(0, 160)));
          return;
        }
        try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('bad JSON: ' + e.message)); }
      });
    });
    req.on('error', reject);
  });
}

let transport = curlGetJson;
function setTransport(fn) { transport = fn || curlGetJson; }
function get(url) { return transport(url); }

// --- interval mapping ------------------------------------------------------
// Investing tokens: minutes/hours `pt<N>m|h`, days/weeks/months `p<N>d|w|m`.
const RES_TO_TOKEN = {
  '1': 'pt1m', '2': 'pt2m', '3': 'pt3m', '4': 'pt4m', '5': 'pt5m', '6': 'pt6m',
  '8': 'pt8m', '10': 'pt10m', '12': 'pt12m', '15': 'pt15m', '20': 'pt20m',
  '30': 'pt30m', '40': 'pt40m', '45': 'pt45m',
  '60': 'pt1h', '120': 'pt2h', '180': 'pt3h', '240': 'pt4h', '360': 'pt6h', '720': 'pt12h',
  '1D': 'p1d', '2D': 'p2d', '1W': 'p1w', '1M': 'p1m',
};

function toInvestingInterval(res) {
  if (res == null) return null;
  const s = String(res).trim();
  if (RES_TO_TOKEN[s]) return RES_TO_TOKEN[s];
  if (/^pt\d+[mh]$/i.test(s) || /^p\d+[dwm]$/i.test(s)) return s.toLowerCase();
  if (/^\d+D$/i.test(s)) return 'p' + s.slice(0, -1) + 'd';
  if (/^\d+W$/i.test(s)) return 'p' + s.slice(0, -1) + 'w';
  if (/^\d+M$/i.test(s)) return 'p' + s.slice(0, -1) + 'm';
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n < 60) return 'pt' + n + 'm';
  if (n % 60 === 0) return 'pt' + (n / 60) + 'h';
  return null;
}

// --- asset class -----------------------------------------------------------
const CLASS_MAP = {
  Stock: 'stock', Currency: 'forex', Crypto: 'crypto', Index: 'index',
  Commodity: 'commodity', Fund: 'fund', ETF: 'fund', Bond: 'bond', Economic: 'economic',
};
function assetClass(clientType) {
  if (!clientType) return 'unknown';
  return CLASS_MAP[clientType] || String(clientType).toLowerCase();
}

// --- symbol namespace ------------------------------------------------------
function formatInvSymbol(id) { return 'INV:' + id; }
function parseInvSymbol(sym) {
  if (typeof sym !== 'string') return null;
  const m = /^INV:(\d+)$/i.exec(sym.trim());
  return m ? m[1] : null;
}

// --- search ----------------------------------------------------------------
function toSearchRow(x) {
  return {
    symbol: formatInvSymbol(x.id),
    id: x.id,
    description: x.long_name || x.display_symbol || x.symbol || '',
    name: x.display_symbol || x.symbol || '',
    exchange: 'INVESTING',
    provider: x.exchange_short_name || 'investing.com',
    type: assetClass(x.client_type),
    clientType: x.client_type || '',
    country: x.country || '',
    currency: x.currency_code || '',
  };
}

async function search(query) {
  const d = await get(BASE + '/instruments/search?query=' + encodeURIComponent(query || ''));
  const list = (d && d.instruments) || [];
  return list.map(toSearchRow);
}

// --- meta ------------------------------------------------------------------
async function meta(id) { return get(BASE + '/instruments/' + id); }

// --- candles ---------------------------------------------------------------
async function candles(id, interval, opts) {
  opts = opts || {};
  const limit = opts.limit || 5000;
  let u = BASE + '/instruments/' + id + '/charts/candles/' + interval + '?limit=' + limit;
  if (opts.cursor) u += '&cursor=' + encodeURIComponent(opts.cursor);
  const d = await get(u);
  return { candles: (d && d.candles) || [], next: (d && d.next_page_cursor) || null };
}

async function candlesDeep(id, interval, want, opts) {
  want = want || 5000;
  opts = opts || {};
  const out = [];
  const seen = new Set();
  let cursor = opts.cursor || null;
  let guard = 0;
  while (out.length < want && guard < 50) {
    guard++;
    const page = await candles(id, interval, { limit: 5000, cursor });
    if (!page.candles.length) break;
    for (const c of page.candles) { if (!seen.has(c.t)) { seen.add(c.t); out.push(c); } }
    if (!page.next) break;
    cursor = page.next;
  }
  out.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  return out.length > want ? out.slice(out.length - want) : out;
}

// --- quotes ----------------------------------------------------------------
async function quotes(ids) {
  const arr = Array.isArray(ids) ? ids : [ids];
  if (!arr.length) return [];
  const q = arr.map((i) => 'instrument_ids=' + encodeURIComponent(i)).join('&');
  return get(BASE + '/instruments?' + q);
}

module.exports = {
  BASE,
  CHROME_UA,
  curlGetJson,
  httpGetJson,
  _setTransport: setTransport,
  toInvestingInterval,
  assetClass,
  formatInvSymbol,
  parseInvSymbol,
  toSearchRow,
  search,
  meta,
  candles,
  candlesDeep,
  quotes,
};
