// pine-pub.js — register public / community Pine scripts (published scripts).
//
// The community tabs (Trending / Top / Editors' picks) and the search dialog
// list scripts by their public id `PUB;<hash>`. Adding one runs the real flow:
//   is_auth_to_get/PUB;<hash>/<ver>   -> true
//   translate/PUB;<hash>/<ver>        -> metaInfo (the study descriptor)
//   get/PUB;<hash>/<ver>              -> { scriptName, source, ... }
//   create_study(...)                 -> the chart asks us to compute it
//
// The source lives upstream (public, no auth for open scripts). We fetch it
// once, normalize legacy Pine (v1–v4) to v5 with pine-v4.js, compile the
// metaInfo with PineTS (pine-local.buildMetainfo) so plot/input order matches
// exactly what the chart-side PineTS worker computes, and cache both. The engine
// registers the study on demand from this cache; the worker reads the v5 source
// from /app-local/pinets/src/PUB;<hash>.pine. Protected scripts (upstream 401)
// have no source and simply cannot be rendered.
'use strict';

const https = require('https');
const v4 = require('./pine-v4');
const { buildMetainfo } = require('./pine-local');

function upstreamGet(path) {
  return new Promise((resolve) => {
    const req = https.get({
      host: 'pine-facade.tradingview.com', path: path,
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      timeout: 25000,
    }, (r) => {
      let b = '';
      r.on('data', (c) => { b += c; });
      r.on('end', () => resolve({ status: r.statusCode || 0, body: b }));
    });
    req.on('error', () => resolve({ status: 0, body: '' }));
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve({ status: 0, body: '' }); });
  });
}

function hashOf(id) {
  const m = /^PUB;(.+)$/.exec(String(id || ''));
  return m ? m[1] : null;
}

function createPinePub(opts) {
  const root = opts && opts.root;
  // Keyed by hash AND version: one library has one hash across all its
  // versions, but the source differs completely between them (`TradingView/ta`
  // v2 is a 1.7 KB file with 3 exports; v11 is 62 KB with 57). Keying on the
  // hash alone served v2's source for every later version request.
  const cache = new Map();      // '<hash>@<ver>' -> entry
  const pending = new Map();    // '<hash>@<ver>' -> Promise<entry>
  const byHash = new Map();     // '<hash>'      -> latest resolved entry (peek)

  // Fetch + normalize + compile one public script. Idempotent and de-duplicated.
  async function ensure(id, ver) {
    const hash = hashOf(id) || String(id || '');
    if (!hash) return { ok: false, id: String(id) };
    const want = ver && ver !== 'last' ? ver : 'last';
    const key = hash + '@' + want;
    if (cache.has(key)) return cache.get(key);
    if (pending.has(key)) return pending.get(key);
    const p = (async () => {
      let r = await upstreamGet('/pine-facade/get/PUB%3B' + encodeURIComponent(hash) + '/' + encodeURIComponent(want));
      if ((r.status !== 200 || !r.body) && want !== 'last') {
        r = await upstreamGet('/pine-facade/get/PUB%3B' + encodeURIComponent(hash) + '/last');
      }
      let j = null;
      try { j = JSON.parse(r.body); } catch (e) {}
      if (r.status !== 200 || !j || typeof j.source !== 'string') {
        const bad = { ok: false, id: 'PUB;' + hash, hash, status: r.status, protected: r.status === 401 || r.status === 403 };
        cache.set(key, bad);
        return bad;
      }
      const raw = j.source;
      const source = v4.qualifyRemovedBuiltins(v4.needsNormalize(raw) ? v4.toV5(raw) : v4.coerceIntLiterals(raw));
      const name = j.scriptName || ('PUB ' + hash.slice(0, 8));
      let metainfo = null, compileOk = false;
      try {
        const meta = await buildMetainfo(source, name, 'pub_' + hash, root);
        metainfo = meta.metainfo;
        compileOk = meta.compileOk !== false;
      } catch (e) { /* leave metainfo null; caller falls back to a carrier plot */ }
      const entry = {
        ok: true, id: 'PUB;' + hash, hash, name,
        shortDescription: name,
        source: source, raw: raw,
        version: j.lastVersionMaj || ver || '1.0',
        legacy: v4.needsNormalize(raw),
        metainfo: metainfo, compileOk: compileOk,
      };
      cache.set(key, entry);
      byHash.set(hash, entry);
      return entry;
    })();
    pending.set(key, p);
    try { return await p; } finally { pending.delete(key); }
  }

  function peek(id) { const h = hashOf(id); return h ? (byHash.get(h) || null) : null; }

  return { ensure: ensure, peek: peek };
}

module.exports = { createPinePub, hashOf };
