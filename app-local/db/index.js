// app-local/db — the one place that talks SQL.
//
// Every query in the platform goes through this module. That is deliberate:
// it is what makes "SQLite now, Postgres later" a migration instead of a
// rewrite. Callers never see SQL, never see a connection, never build a
// WHERE clause. They call owner-scoped methods.
//
// Cloud shape enforced here, not by convention:
//   * every read of owned data requires an ownerId
//   * ids are UUIDs
//   * payloads are JSON, stored as text
//   * deletes are soft (deleted_at) unless explicitly purged
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { createBarsStore } = require('../data/bars-store.js');
const { createStudyCache } = require('../data/study-cache.js');

const SCHEMA_FILE = path.join(__dirname, 'schema.sql');
const DEFAULT_FILE = path.join(__dirname, '..', '..', 'data', 'cloud.db');

const now = () => Date.now();
const uuid = () => crypto.randomUUID();

function parseJson(text, fallback) {
  if (text === null || text === undefined || text === '') return fallback;
  if (typeof text === 'object') return text;
  try { return JSON.parse(text); } catch { return fallback; }
}
function toJson(value) {
  if (value === undefined) return '{}';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}
function sameJson(a, b) {
  if (a === b) return true;
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

function mapUser(r) {
  if (!r) return null;
  return {
    id: r.id,
    username: r.username,
    email: r.email || null,
    createdAt: r.created_at,
    deletedAt: r.deleted_at || null,
  };
}
function mapResource(r) {
  if (!r) return null;
  return {
    id: r.id,
    ownerId: r.owner_id,
    type: r.type,
    externalId: r.external_id || null,
    name: r.name || null,
    data: parseJson(r.data, {}),
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    deletedAt: r.deleted_at || null,
  };
}
function mapScript(r) {
  if (!r) return null;
  return {
    id: r.id,
    ownerId: r.owner_id,
    scriptIdPart: r.script_id_part,
    name: r.name,
    title: r.title || null,
    kind: r.kind || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    deletedAt: r.deleted_at || null,
  };
}
function mapVersion(r) {
  if (!r) return null;
  return {
    id: r.id,
    scriptId: r.script_id,
    version: r.version,
    source: r.source,
    metainfo: parseJson(r.metainfo, null),
    createdAt: r.created_at,
  };
}
function mapDrawing(r) {
  if (!r) return null;
  return {
    id: r.id,
    ownerId: r.owner_id,
    layoutId: r.layout_id || null,
    storageKey: r.storage_key || null,
    symbol: r.symbol || null,
    data: parseJson(r.data, {}),
    updatedAt: r.updated_at,
    deletedAt: r.deleted_at || null,
  };
}

function createDb(options) {
  const opts = options || {};
  const file = opts.file || DEFAULT_FILE;
  const readonly = !!opts.readOnly;

  if (!readonly) fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file, { readOnly: readonly });
  raw.exec('PRAGMA foreign_keys = ON;');
  if (!readonly) raw.exec(fs.readFileSync(SCHEMA_FILE, 'utf8'));

  // Small prepared-statement cache: statements are rebuilt only for new SQL.
  const cache = new Map();
  function stmt(sql) {
    let s = cache.get(sql);
    if (!s) { s = raw.prepare(sql); cache.set(sql, s); }
    return s;
  }
  const all = (sql, ...p) => stmt(sql).all(...p);
  const get = (sql, ...p) => stmt(sql).get(...p);
  const run = (sql, ...p) => stmt(sql).run(...p);

  function tx(fn) {
    raw.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      raw.exec('COMMIT');
      return out;
    } catch (e) {
      try { raw.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw e;
    }
  }

  // ---------------------------------------------------------------- users
  const users = {
    create({ username, email = null, passwordHash = null, id = uuid(), createdAt = now() }) {
      run(
        'INSERT INTO users(id, username, email, password_hash, created_at) VALUES (?,?,?,?,?)',
        id, username, email, passwordHash, createdAt
      );
      return users.get(id);
    },
    get(id) { return mapUser(get('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL', id)); },
    byUsername(username) {
      return mapUser(get('SELECT * FROM users WHERE username = ? AND deleted_at IS NULL', username));
    },
    // The stored hash never leaves this module through a mapped user: auth
    // reads it only to verify a login. Kept separate so it can't be serialized
    // into an API response by accident.
    passwordHash(id) {
      const row = get('SELECT password_hash FROM users WHERE id = ? AND deleted_at IS NULL', id);
      return row ? row.password_hash : null;
    },
    ensure({ username, email = null, passwordHash = null }) {
      return users.byUsername(username) || users.create({ username, email, passwordHash });
    },
    list() { return all('SELECT * FROM users WHERE deleted_at IS NULL ORDER BY created_at').map(mapUser); },
  };

  // ------------------------------------------------------------- sessions
  const sessions = {
    create(userId, { ttlMs = 30 * 24 * 3600 * 1000 } = {}) {
      const token = crypto.randomBytes(32).toString('base64url');
      const created = now();
      run('INSERT INTO sessions(token, user_id, created_at, expires_at) VALUES (?,?,?,?)',
        token, userId, created, created + ttlMs);
      return { token, userId, createdAt: created, expiresAt: created + ttlMs };
    },
    resolve(token) {
      if (!token) return null;
      const row = get('SELECT * FROM sessions WHERE token = ?', token);
      if (!row) return null;
      if (row.expires_at <= now()) {
        run('DELETE FROM sessions WHERE token = ?', token);
        return null;
      }
      return users.get(row.user_id);
    },
    destroy(token) { run('DELETE FROM sessions WHERE token = ?', token); },
  };

  // ------------------------------------------------------------ resources
  const resources = {
    create(ownerId, { type, externalId = null, name = null, data = {}, id = uuid(), createdAt = now(), updatedAt = createdAt }) {
      run(
        `INSERT INTO resources(id, owner_id, type, external_id, name, data, version, created_at, updated_at)
         VALUES (?,?,?,?,?,?,1,?,?)`,
        id, ownerId, type, externalId, name, toJson(data), createdAt, updatedAt
      );
      return resources.get(ownerId, id);
    },
    get(ownerId, id, { includeDeleted = false } = {}) {
      const row = get('SELECT * FROM resources WHERE id = ? AND owner_id = ?', id, ownerId);
      if (!row) return null;
      if (row.deleted_at && !includeDeleted) return null;
      return mapResource(row);
    },
    findByExternal(ownerId, type, externalId, { includeDeleted = false } = {}) {
      const row = get(
        'SELECT * FROM resources WHERE owner_id = ? AND type = ? AND external_id = ?',
        ownerId, type, externalId
      );
      if (!row || (row.deleted_at && !includeDeleted)) return null;
      return mapResource(row);
    },
    // Newest first. Metadata only; `data` is included because resource
    // payloads are the document the client actually needs.
    list(ownerId, type, { includeDeleted = false, limit = 500, offset = 0 } = {}) {
      const rows = type
        ? all(
            `SELECT * FROM resources WHERE owner_id = ? AND type = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}
             ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
            ownerId, type, limit, offset)
        : all(
            `SELECT * FROM resources WHERE owner_id = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}
             ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
            ownerId, limit, offset);
      return rows.map(mapResource);
    },
    update(ownerId, id, { name, data, bumpVersion = true } = {}) {
      const existing = resources.get(ownerId, id, { includeDeleted: true });
      if (!existing) return null;
      const nextData = data === undefined ? existing.data : data;
      const nextName = name === undefined ? existing.name : name;
      const changed = !sameJson(existing.data, nextData) || existing.name !== nextName;
      if (!changed) return existing;
      run(
        `UPDATE resources SET name = ?, data = ?, version = version + ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`,
        nextName, toJson(nextData), bumpVersion ? 1 : 0, now(), id, ownerId
      );
      return resources.get(ownerId, id, { includeDeleted: true });
    },
    // Import-friendly: create once, then only write when the payload differs.
    upsert(ownerId, { type, externalId = null, name = null, data = {}, id, createdAt, updatedAt }) {
      const existing = externalId ? resources.findByExternal(ownerId, type, externalId, { includeDeleted: true }) : null;
      if (!existing) return resources.create(ownerId, { type, externalId, name, data, id, createdAt, updatedAt });
      if (sameJson(existing.data, data) && existing.name === name) return existing;
      const patch = { name, data };
      const updated = resources.update(ownerId, existing.id, patch);
      if (updatedAt) run('UPDATE resources SET updated_at = ? WHERE id = ? AND owner_id = ?', updatedAt, existing.id, ownerId);
      return resources.get(ownerId, existing.id, { includeDeleted: true });
    },
    // Soft delete keeps history (and lets a mistaken delete be undone).
    remove(ownerId, id) {
      const existing = resources.get(ownerId, id, { includeDeleted: true });
      if (!existing) return false;
      if (existing.deletedAt) return false;
      run('UPDATE resources SET deleted_at = ?, updated_at = ? WHERE id = ? AND owner_id = ?', now(), now(), id, ownerId);
      return true;
    },
    restore(ownerId, id) {
      const existing = resources.get(ownerId, id, { includeDeleted: true });
      if (!existing) return false;
      run('UPDATE resources SET deleted_at = NULL, updated_at = ? WHERE id = ? AND owner_id = ?', now(), id, ownerId);
      return true;
    },
    hardDelete(ownerId, id) {
      return run('DELETE FROM resources WHERE id = ? AND owner_id = ?', id, ownerId).changes > 0;
    },
    count(ownerId, type) {
      const row = type
        ? get('SELECT COUNT(*) AS n FROM resources WHERE owner_id = ? AND type = ? AND deleted_at IS NULL', ownerId, type)
        : get('SELECT COUNT(*) AS n FROM resources WHERE owner_id = ? AND deleted_at IS NULL', ownerId);
      return row ? Number(row.n) : 0;
    },
    types(ownerId) {
      return all(
        `SELECT type, COUNT(*) AS n FROM resources
         WHERE owner_id = ? AND deleted_at IS NULL GROUP BY type ORDER BY n DESC`,
        ownerId
      ).map((r) => ({ type: r.type, count: Number(r.n) }));
    },
  };

  // -------------------------------------------------------------- scripts
  const scripts = {
    upsert(ownerId, { scriptIdPart, name, title = null, kind = null }) {
      const existing = get(
        'SELECT * FROM scripts WHERE owner_id = ? AND script_id_part = ?',
        ownerId, scriptIdPart
      );
      if (existing) {
        if (existing.name !== name || existing.title !== title || existing.kind !== kind
          || existing.deleted_at) {
          run('UPDATE scripts SET name = ?, title = ?, kind = ?, deleted_at = NULL, updated_at = ? WHERE id = ?',
            name, title, kind, now(), existing.id);
        }
        return mapScript(get('SELECT * FROM scripts WHERE id = ?', existing.id));
      }
      const id = uuid();
      run(
        'INSERT INTO scripts(id, owner_id, script_id_part, name, title, kind, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
        id, ownerId, scriptIdPart, name, title, kind, now(), now()
      );
      return mapScript(get('SELECT * FROM scripts WHERE id = ?', id));
    },
    get(ownerId, id) {
      return mapScript(get('SELECT * FROM scripts WHERE id = ? AND owner_id = ? AND deleted_at IS NULL', id, ownerId));
    },
    byPart(ownerId, scriptIdPart) {
      return mapScript(get(
        'SELECT * FROM scripts WHERE owner_id = ? AND script_id_part = ? AND deleted_at IS NULL',
        ownerId, scriptIdPart
      ));
    },
    list(ownerId) {
      return all(
        'SELECT * FROM scripts WHERE owner_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC',
        ownerId
      ).map(mapScript);
    },
    remove(ownerId, id) {
      return run('UPDATE scripts SET deleted_at = ?, updated_at = ? WHERE id = ? AND owner_id = ?',
        now(), now(), id, ownerId).changes > 0;
    },

    // Versions are immutable: an existing (script, version) is never rewritten.
    addVersion(scriptId, { version, source = '', metainfo = null, id = uuid(), createdAt = now() }) {
      const existing = get('SELECT * FROM script_versions WHERE script_id = ? AND version = ?', scriptId, version);
      if (existing) return mapVersion(existing);
      run(
        'INSERT INTO script_versions(id, script_id, version, source, metainfo, created_at) VALUES (?,?,?,?,?,?)',
        id, scriptId, version, source, metainfo ? toJson(metainfo) : null, createdAt
      );
      run('UPDATE scripts SET updated_at = ? WHERE id = ?', now(), scriptId);
      return mapVersion(get('SELECT * FROM script_versions WHERE script_id = ? AND version = ?', scriptId, version));
    },
    getVersion(scriptId, version) {
      return mapVersion(get('SELECT * FROM script_versions WHERE script_id = ? AND version = ?', scriptId, version));
    },
    latestVersion(scriptId) {
      return mapVersion(get(
        'SELECT * FROM script_versions WHERE script_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
        scriptId
      ));
    },
    versions(scriptId) {
      return all('SELECT * FROM script_versions WHERE script_id = ? ORDER BY created_at DESC', scriptId).map(mapVersion);
    },
    // List view: identity + latest version label, no source text (thin response).
    listWithLatest(ownerId) {
      return all(
        `SELECT s.*, v.version AS latest_version, v.created_at AS latest_at
         FROM scripts s
         LEFT JOIN script_versions v ON v.id = (
           SELECT id FROM script_versions WHERE script_id = s.id ORDER BY created_at DESC, rowid DESC LIMIT 1
         )
         WHERE s.owner_id = ? AND s.deleted_at IS NULL
         ORDER BY s.updated_at DESC`,
        ownerId
      ).map((r) => Object.assign(mapScript(r), {
        latestVersion: r.latest_version || null,
        latestAt: r.latest_at || null,
      }));
    },
  };

  // ------------------------------------------------------------- drawings
  const drawings = {
    upsert(ownerId, { layoutId = null, storageKey = null, symbol = null, data = {} }) {
      const existing = storageKey
        ? get('SELECT * FROM drawings WHERE owner_id = ? AND storage_key = ?', ownerId, storageKey)
        : null;
      if (existing) {
        if (sameJson(parseJson(existing.data, {}), data)) return mapDrawing(existing);
        run(
          'UPDATE drawings SET layout_id = ?, symbol = ?, data = ?, updated_at = ?, deleted_at = NULL WHERE id = ?',
          layoutId, symbol, toJson(data), now(), existing.id
        );
        return mapDrawing(get('SELECT * FROM drawings WHERE id = ?', existing.id));
      }
      const id = uuid();
      run(
        'INSERT INTO drawings(id, owner_id, layout_id, storage_key, symbol, data, updated_at) VALUES (?,?,?,?,?,?,?)',
        id, ownerId, layoutId, storageKey, symbol, toJson(data), now()
      );
      return mapDrawing(get('SELECT * FROM drawings WHERE id = ?', id));
    },
    get(ownerId, storageKey) {
      return mapDrawing(get(
        'SELECT * FROM drawings WHERE owner_id = ? AND storage_key = ? AND deleted_at IS NULL',
        ownerId, storageKey
      ));
    },
    list(ownerId, layoutId) {
      const rows = layoutId
        ? all('SELECT * FROM drawings WHERE owner_id = ? AND layout_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC', ownerId, layoutId)
        : all('SELECT * FROM drawings WHERE owner_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC', ownerId);
      return rows.map(mapDrawing);
    },
    count(ownerId) {
      const row = get('SELECT COUNT(*) AS n FROM drawings WHERE owner_id = ? AND deleted_at IS NULL', ownerId);
      return row ? Number(row.n) : 0;
    },
    // Soft delete by storage key: the client cleared a whole sources set.
    remove(ownerId, storageKey) {
      return run(
        'UPDATE drawings SET deleted_at = ?, updated_at = ? WHERE owner_id = ? AND storage_key = ? AND deleted_at IS NULL',
        now(), now(), ownerId, storageKey
      ).changes > 0;
    },
  };

  // ---------------------------------------------------------------- blobs
  // Owner-scoped binary assets (pasted chart images, exports). Stored in the
  // database so the app carries its own data: no side folder to copy or lose.
  const blobs = {
    put(ownerId, { storageKey, mime = null, bytes }) {
      if (!storageKey) throw new Error('blobs.put: storageKey required');
      const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
      const existing = get('SELECT id FROM blobs WHERE owner_id = ? AND storage_key = ?', ownerId, storageKey);
      if (existing) {
        run('UPDATE blobs SET mime = ?, bytes = ? WHERE id = ?', mime, buf, existing.id);
        return { id: existing.id, storageKey, mime, size: buf.length, updated: true };
      }
      const id = uuid();
      run(
        'INSERT INTO blobs(id, owner_id, mime, bytes, storage_key, created_at) VALUES (?,?,?,?,?,?)',
        id, ownerId, mime, buf, storageKey, now()
      );
      return { id, storageKey, mime, size: buf.length, updated: false };
    },
    get(ownerId, storageKey) {
      const r = get('SELECT * FROM blobs WHERE owner_id = ? AND storage_key = ?', ownerId, storageKey);
      if (!r) return null;
      return {
        id: r.id,
        ownerId: r.owner_id,
        mime: r.mime || 'application/octet-stream',
        bytes: r.bytes,
        storageKey: r.storage_key,
        createdAt: r.created_at,
      };
    },
    has(ownerId, storageKey) {
      return !!get('SELECT 1 AS ok FROM blobs WHERE owner_id = ? AND storage_key = ?', ownerId, storageKey);
    },
    count(ownerId) {
      const row = get('SELECT COUNT(*) AS n FROM blobs WHERE owner_id = ?', ownerId);
      return row ? Number(row.n) : 0;
    },
    remove(ownerId, storageKey) {
      return run('DELETE FROM blobs WHERE owner_id = ? AND storage_key = ?', ownerId, storageKey).changes > 0;
    },
  };

  // ----------------------------------------------------------------- misc
  const meta = {
    get(key, fallback = null) {
      const row = get('SELECT value FROM schema_meta WHERE key = ?', key);
      return row ? parseJson(row.value, row.value) : fallback;
    },
    set(key, value) {
      run(
        'INSERT INTO schema_meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        key, toJson(value)
      );
    },
  };

  function stats(ownerId) {
    return {
      ownerId,
      resources: resources.types(ownerId),
      resourceTotal: resources.count(ownerId),
      scripts: scripts.list(ownerId).length,
      drawings: drawings.count(ownerId),
    };
  }

  // The data-engine bar store lives in app-local/data/bars-store.js but
  // shares this connection, statement style and transaction helper, so the
  // whole app still talks SQL through exactly one module.
  const api = {
    file,
    raw,
    close() { try { raw.close(); } catch { /* already closed */ } },
    tx,
    users,
    sessions,
    resources,
    scripts,
    drawings,
    blobs,
    meta,
    stats,
  };
  api.bars = createBarsStore(api);
  // Study result cache: the Pine worker's channel maps, keyed by
  // (script, symbol, tf, inputs) + last bar time (see data/study-cache.js).
  api.studyCache = createStudyCache(api);
  return api;
}

module.exports = { createDb, DEFAULT_FILE, uuid, now };