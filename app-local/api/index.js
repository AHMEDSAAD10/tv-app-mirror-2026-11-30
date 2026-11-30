// app-local/api — the owner-scoped resource API (P0).
//
// Mounted at /api/cloud/v1 inside the existing server. It is additive: nothing
// here is used by the mirrored UI yet, so the mirror keeps working exactly as
// it did. P1 wires the UI onto these endpoints.
//
// Security shape (already true now, so it stays true in the cloud):
//   * the owner is derived from the request (session/stub), never from the body
//   * every query is filtered by that owner_id in the repository layer
//   * nothing returns another owner's row, even if an id is guessed
'use strict';

const { createDb } = require('../db');
const { createAuth, parseCookies } = require('../auth');

const BASE = '/api/cloud/v1';
const MAX_BODY = 16 * 1024 * 1024; // 16 MB of JSON is far above a layout blob

function sendJson(res, status, body, headers) {
  const text = JSON.stringify(body === undefined ? null : body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (headers) for (const k of Object.keys(headers)) res.setHeader(k, headers[k]);
  res.setHeader('Content-Length', Buffer.byteLength(text));
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > MAX_BODY) { reject(Object.assign(new Error('body too large'), { status: 413 })); return; }
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const text = await readBody(req);
  if (!text.trim()) return {};
  try { return JSON.parse(text); }
  catch { throw Object.assign(new Error('invalid JSON body'), { status: 400 }); }
}

function bad(message) {
  return Object.assign(new Error(message), { status: 400 });
}
function notFound(message) {
  return Object.assign(new Error(message || 'not found'), { status: 404 });
}

const ROUTES = [
  'POST   /api/cloud/v1/auth/signup          {username,password,email?} -> 201 + cookie',
  'POST   /api/cloud/v1/auth/login           {username,password}        -> 200 + cookie',
  'POST   /api/cloud/v1/auth/logout                                     -> 200, clears cookie',
  'GET    /api/cloud/v1/auth/me                                         -> {user,auth}',
  'GET    /api/cloud/v1/health',
  'GET    /api/cloud/v1/me',
  'GET    /api/cloud/v1/stats',
  'GET    /api/cloud/v1/routes',
  'GET    /api/cloud/v1/resources?type=&includeDeleted=',
  'POST   /api/cloud/v1/resources            {type,name,data,externalId}',
  'GET    /api/cloud/v1/resources/:id',
  'PATCH  /api/cloud/v1/resources/:id        {name?,data?,merge?}',
  'DELETE /api/cloud/v1/resources/:id',
  'POST   /api/cloud/v1/resources/:id/restore',
  'GET    /api/cloud/v1/scripts',
  'POST   /api/cloud/v1/scripts              {scriptIdPart,name,version,source,metainfo}',
  'GET    /api/cloud/v1/scripts/:id',
  'DELETE /api/cloud/v1/scripts/:id',
  'GET    /api/cloud/v1/scripts/:id/source',
  'GET    /api/cloud/v1/scripts/:id/versions',
  'POST   /api/cloud/v1/scripts/:id/versions {version,source,metainfo}',
  'GET    /api/cloud/v1/scripts/:id/versions/:version',
  'GET    /api/cloud/v1/drawings?layoutId=|storageKey=',
  'PUT    /api/cloud/v1/drawings             {layoutId,storageKey,symbol,data}',
];

function createApi({ db, auth }) {
  async function handle(req, res) {
    const u = new URL(req.url, 'http://localhost');
    const rawPath = u.pathname.replace(/\/+$/, '') || '/';
    if (!rawPath.startsWith(BASE)) return false;

    const route = rawPath.slice(BASE.length) || '/';
    const method = (req.method || 'GET').toUpperCase();
    const query = u.searchParams;

    if (method === 'OPTIONS') {
      sendJson(res, 204, null);
      return true;
    }

    // --------------------------------------------------------------- auth
    // These routes create or resolve an identity, so they must run before the
    // owner lookup below — signup/login have no owner yet, and /auth/me is
    // what tells a client whether its cookie still works.
    if (route.indexOf('/auth/') === 0) {
      try {
        if (route === '/auth/signup' && method === 'POST') {
          const body = await readJson(req);
          const out = auth.signup(body);
          sendJson(res, 201, { user: out.user }, { 'Set-Cookie': auth.cookieHeader(out.session) });
          return true;
        }
        if (route === '/auth/login' && method === 'POST') {
          const body = await readJson(req);
          const out = auth.login(body.username, body.password);
          if (!out) { sendJson(res, 401, { error: 'invalid credentials' }); return true; }
          sendJson(res, 200, { user: out.user }, { 'Set-Cookie': auth.cookieHeader(out.session) });
          return true;
        }
        if (route === '/auth/logout' && method === 'POST') {
          const token = parseCookies(req.headers && req.headers.cookie)[auth.cookieName];
          auth.logout(token);
          sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookieHeader() });
          return true;
        }
        if (route === '/auth/me' && method === 'GET') {
          const who = auth.resolve(req);
          if (!who) { sendJson(res, 401, { error: 'unauthenticated' }); return true; }
          sendJson(res, 200, {
            user: { id: who.id, username: who.username, email: who.email || null, createdAt: who.createdAt },
            auth: auth.mode,
          });
          return true;
        }
        throw notFound('unknown auth route');
      } catch (e) {
        sendJson(res, e.status || 400, { error: e.message });
      }
      return true;
    }

    // The one place identity enters the system.
    const owner = auth.resolve(req);
    if (!owner) {
      sendJson(res, 401, { error: 'unauthenticated' });
      return true;
    }
    const ownerId = owner.id;

    try {
      // ------------------------------------------------------------- meta
      if (route === '/health' && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          api: 'p0',
          auth: auth.mode,
          user: { id: owner.id, username: owner.username },
          db: { file: db.file },
          counts: {
            resources: db.resources.count(ownerId),
            scripts: db.scripts.list(ownerId).length,
            drawings: db.drawings.count(ownerId),
          },
          time: Date.now(),
        });
        return true;
      }

      if (route === '/routes' && method === 'GET') {
        sendJson(res, 200, { base: BASE, routes: ROUTES });
        return true;
      }

      if (route === '/me' && method === 'GET') {
        sendJson(res, 200, {
          user: { id: owner.id, username: owner.username, createdAt: owner.createdAt },
          auth: auth.mode,
        });
        return true;
      }

      if (route === '/stats' && method === 'GET') {
        sendJson(res, 200, db.stats(ownerId));
        return true;
      }

      // -------------------------------------------------------- resources
      if (route === '/resources' && method === 'GET') {
        const type = query.get('type') || undefined;
        const includeDeleted = query.get('includeDeleted') === '1';
        const limit = Math.min(Number(query.get('limit')) || 500, 2000);
        const offset = Number(query.get('offset')) || 0;
        const items = db.resources.list(ownerId, type, { includeDeleted, limit, offset });
        sendJson(res, 200, { items, total: items.length, type: type || null });
        return true;
      }

      if (route === '/resources' && method === 'POST') {
        const body = await readJson(req);
        if (!body.type) throw bad('type is required');
        const resource = db.resources.create(ownerId, {
          type: String(body.type),
          externalId: body.externalId == null ? null : String(body.externalId),
          name: body.name == null ? null : String(body.name),
          data: body.data === undefined ? {} : body.data,
        });
        sendJson(res, 201, resource);
        return true;
      }

      let m = /^\/resources\/([^/]+)(\/restore)?$/.exec(route);
      if (m) {
        const id = decodeURIComponent(m[1]);
        const restore = !!m[2];

        if (restore && method === 'POST') {
          if (!db.resources.restore(ownerId, id)) throw notFound();
          sendJson(res, 200, { ok: true, id });
          return true;
        }
        if (method === 'GET') {
          const resource = db.resources.get(ownerId, id, { includeDeleted: query.get('includeDeleted') === '1' });
          if (!resource) throw notFound();
          sendJson(res, 200, resource);
          return true;
        }
        if (method === 'PATCH') {
          const body = await readJson(req);
          const current = db.resources.get(ownerId, id);
          if (!current) throw notFound();
          let data;
          if (body.data !== undefined) {
            data = body.merge && current.data && typeof current.data === 'object' && !Array.isArray(current.data)
              ? Object.assign({}, current.data, body.data)
              : body.data;
          }
          const updated = db.resources.update(ownerId, id, {
            name: body.name === undefined ? undefined : String(body.name),
            data,
          });
          if (!updated) throw notFound();
          sendJson(res, 200, updated);
          return true;
        }
        if (method === 'DELETE') {
          const hard = query.get('hard') === '1';
          const ok = hard ? db.resources.hardDelete(ownerId, id) : db.resources.remove(ownerId, id);
          if (!ok) throw notFound();
          sendJson(res, 200, { ok: true, id, hard });
          return true;
        }
      }

      // ---------------------------------------------------------- scripts
      if (route === '/scripts' && method === 'GET') {
        const items = db.scripts.listWithLatest(ownerId);
        sendJson(res, 200, { items, total: items.length });
        return true;
      }

      if (route === '/scripts' && method === 'POST') {
        const body = await readJson(req);
        if (!body.scriptIdPart) throw bad('scriptIdPart is required');
        if (!body.name) throw bad('name is required');
        const script = db.scripts.upsert(ownerId, {
          scriptIdPart: String(body.scriptIdPart),
          name: String(body.name),
          title: body.title == null ? null : String(body.title),
          kind: body.kind == null ? null : String(body.kind),
        });
        let version = null;
        if (body.version) {
          version = db.scripts.addVersion(script.id, {
            version: String(body.version),
            source: body.source == null ? '' : String(body.source),
            metainfo: body.metainfo === undefined ? null : body.metainfo,
          });
        }
        sendJson(res, 201, { script, version });
        return true;
      }

      m = /^\/scripts\/([^/]+)(?:\/(source|versions)(?:\/([^/]+))?)?$/.exec(route);
      if (m) {
        const id = decodeURIComponent(m[1]);
        const sub = m[2] || '';
        const subArg = m[3] ? decodeURIComponent(m[3]) : null;
        const script = db.scripts.get(ownerId, id);
        if (!script) throw notFound('script not found');

        if (!sub && method === 'GET') {
          sendJson(res, 200, { script, versions: db.scripts.versions(script.id) });
          return true;
        }
        if (!sub && method === 'DELETE') {
          db.scripts.remove(ownerId, id);
          sendJson(res, 200, { ok: true, id });
          return true;
        }
        if (sub === 'source' && method === 'GET') {
          const wanted = query.get('version');
          const version = wanted
            ? db.scripts.getVersion(script.id, wanted)
            : db.scripts.latestVersion(script.id);
          if (!version) throw notFound('no version');
          sendJson(res, 200, version);
          return true;
        }
        if (sub === 'versions' && !subArg && method === 'GET') {
          sendJson(res, 200, { items: db.scripts.versions(script.id), total: db.scripts.versions(script.id).length });
          return true;
        }
        if (sub === 'versions' && !subArg && method === 'POST') {
          const body = await readJson(req);
          if (!body.version) throw bad('version is required');
          const version = db.scripts.addVersion(script.id, {
            version: String(body.version),
            source: body.source == null ? '' : String(body.source),
            metainfo: body.metainfo === undefined ? null : body.metainfo,
          });
          sendJson(res, 201, version);
          return true;
        }
        if (sub === 'versions' && subArg && method === 'GET') {
          const version = db.scripts.getVersion(script.id, subArg);
          if (!version) throw notFound('version not found');
          sendJson(res, 200, version);
          return true;
        }
      }

      // --------------------------------------------------------- drawings
      if (route === '/drawings' && method === 'GET') {
        const storageKey = query.get('storageKey');
        if (storageKey) {
          const drawing = db.drawings.get(ownerId, storageKey);
          if (!drawing) throw notFound();
          sendJson(res, 200, drawing);
          return true;
        }
        const layoutId = query.get('layoutId') || undefined;
        const items = db.drawings.list(ownerId, layoutId);
        sendJson(res, 200, { items, total: items.length });
        return true;
      }

      if (route === '/drawings' && method === 'PUT') {
        const body = await readJson(req);
        if (!body.storageKey) throw bad('storageKey is required');
        const drawing = db.drawings.upsert(ownerId, {
          layoutId: body.layoutId == null ? null : String(body.layoutId),
          storageKey: String(body.storageKey),
          symbol: body.symbol == null ? null : String(body.symbol),
          data: body.data === undefined ? {} : body.data,
        });
        sendJson(res, 200, drawing);
        return true;
      }

      sendJson(res, 404, { error: 'unknown route', method, route });
      return true;
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error('[cloud-api]', method, route, e);
      sendJson(res, status, { error: e.message || 'internal error' });
      return true;
    }
  }

  return { handle, db, auth, base: BASE };
}

// ---------------------------------------------------------------- singleton
// Nothing is opened at require time, so a missing/broken database can never
// stop the mirror from booting. The first /api/cloud request initialises it.
const singleton = { db: null, auth: null, api: null };

function getApi() {
  if (!singleton.api) {
    singleton.db = createDb({ file: process.env.CLOUD_DB || undefined });
    singleton.auth = createAuth(singleton.db);
    singleton.api = createApi(singleton);
  }
  return singleton.api;
}

function handle(req, res) {
  let api;
  try {
    api = getApi();
  } catch (e) {
    console.error('[cloud-api] init failed:', e.message);
    sendJson(res, 503, { error: 'backend unavailable', detail: e.message });
    return Promise.resolve(true);
  }
  return api.handle(req, res);
}

// Lazily open (once) and return the database for mirror handlers that now read
// and write through it (drawings, watchlists). Throws on failure so callers can
// fall back to their legacy stores — the mirror must never hard-depend on it.
function getCloudDb() {
  const api = getApi();
  return api.db;
}

module.exports = {
  createApi,
  handle,
  getCloudDb,
  get db() { return singleton.db; },
  get auth() { return singleton.auth; },
  BASE,
};