#!/usr/bin/env node
// tools/p0-check.mjs — proves P0 works, end to end, on a throwaway database.
//
// It does not touch the real data/cloud.db and does not start the mirror. It:
//   1. imports the capture into a temp database
//   2. checks the imported payloads against the source files
//   3. checks re-import is idempotent
//   4. checks one owner cannot read another owner's rows
//   5. boots the API on a random port and exercises every route over HTTP
//
// Exit code 0 = all checks passed.
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { runImport, DEFAULT_ROOT } from './import-tv-capture.mjs';

const require = createRequire(import.meta.url);
const { createDb } = require('../app-local/db/index.js');
const { createAuth } = require('../app-local/auth.js');
const { createApi } = require('../app-local/api/index.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DB_FILE = path.join(ROOT, 'data', 'p0-check.db');

const results = [];
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then((detail) => { results.push({ ok: true, name, detail: detail === undefined ? '' : String(detail) }); })
    .catch((e) => { results.push({ ok: false, name, detail: e && e.message ? e.message : String(e) }); });
}
function assert(cond, message) {
  if (!cond) throw new Error(message);
}
function freshDbFile() {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_FILE + suffix); } catch { /* not there */ }
  }
}

async function getJson(url, options) {
  const res = await fetch(url, options);
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* leave null */ }
  return { status: res.status, body, text };
}

async function main() {
  freshDbFile();
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

  const db = createDb({ file: DB_FILE });
  const auth = createAuth(db);
  const ownerId = auth.localUser.id;

  let server = null;
  try {
    // ---------------------------------------------------------- 1. import
    const first = runImport({ db, ownerId }).report;

    await check('import: all resource types present', () => {
      const c = first.counts;
      assert(c.layout >= 1, 'no layouts');
      assert(c.watchlist >= 1, 'no watchlists');
      assert(c.settings >= 1, 'no settings');
      assert(c.alert >= 1, 'no alerts');
      assert(c.study_template >= 1, 'no templates');
      assert(c.screener >= 1, 'no screens');
      assert(c.drawings >= 1, 'no drawings');
      return JSON.stringify(c);
    });

    // --------------------------------------------------- 2. payload fidelity
    await check('layout: blob, panes and study settings preserved', () => {
      const list = db.resources.list(ownerId, 'layout');
      assert(list.length >= 1, 'no layout rows');
      const layout = list[0];
      assert(layout.name === 'us30 copy', 'unexpected layout name: ' + layout.name);
      assert(typeof layout.data.content === 'string', 'content is not the original JSON string');
      assert(layout.data.content.length > 10000, 'content looks truncated');
      const parsed = JSON.parse(layout.data.content);
      assert(Array.isArray(parsed.charts) && parsed.charts.length === 8, 'expected 8 charts, got ' + (parsed.charts ? parsed.charts.length : 'none'));
      assert(typeof layout.data.study_meta_info_map === 'string', 'study_meta_info_map missing');
      assert(layout.data.study_meta_info_map.length > 100, 'study_meta_info_map looks empty');
      return 'content=' + layout.data.content.length + 'B chars=' + parsed.charts.length + ' studyMap=' + layout.data.study_meta_info_map.length + 'B';
    });

    await check('watchlists: every list and symbol preserved', () => {
      const wl = db.resources.list(ownerId, 'watchlist')[0];
      assert(wl, 'no watchlist row');
      assert(Array.isArray(wl.data.lists), 'lists[] missing');
      const symbols = wl.data.lists.reduce((n, l) => n + (Array.isArray(l.symbols) ? l.symbols.length : 0), 0);
      assert(wl.data.lists.length >= 5, 'expected several lists, got ' + wl.data.lists.length);
      assert(symbols >= 50, 'expected many symbols, got ' + symbols);
      return wl.data.lists.length + ' lists, ' + symbols + ' symbols';
    });

    await check('alerts: condition definitions preserved', () => {
      const alerts = db.resources.list(ownerId, 'alert');
      assert(alerts.length >= 1, 'no alerts');
      const withCondition = alerts.filter((a) => a.data && a.data.condition && a.data.condition.type);
      assert(withCondition.length === alerts.length, 'some alerts lost their condition');
      return alerts.length + ' alerts, all with conditions';
    });

    await check('drawings: big sources payload preserved', () => {
      const d = db.drawings.get(ownerId, 'layout/j3mUKCaZ/sources');
      assert(d, 'drawing row missing');
      const n = Object.keys(d.data.sources || {}).length;
      assert(n >= 20, 'expected the captured sources, got ' + n);
      return n + ' drawing sources at ' + d.storageKey;
    });

    await check('scripts: sources and metadata-only entries separated', () => {
      const scripts = db.scripts.list(ownerId);
      const withSource = scripts.filter((s) => {
        const v = db.scripts.latestVersion(s.id);
        return v && v.source && v.source.length > 50;
      });
      const withoutSource = scripts.filter((s) => !db.scripts.latestVersion(s.id));
      assert(withSource.length >= 5, 'expected compiled script sources, got ' + withSource.length);
      assert(scripts.length >= withSource.length + 10, 'metadata-only account scripts missing');
      const pitchfork = db.scripts.byPart(ownerId, 'USER;auto-pitchfork');
      assert(pitchfork, 'auto-pitchfork not imported');
      const v = db.scripts.latestVersion(pitchfork.id);
      assert(v && /indicator|strategy|study/.test(v.source), 'script source looks wrong');
      return withSource.length + ' with source, ' + withoutSource.length + ' metadata-only';
    });

    // ------------------------------------------------------- 3. idempotency
    await check('import twice: no duplicates', () => {
      const before = JSON.stringify(first.counts);
      const second = runImport({ db, ownerId }).report;
      assert(JSON.stringify(second.counts) === before, 'counts changed on re-import: ' + before + ' -> ' + JSON.stringify(second.counts));
      return 'counts stable';
    });

    // ---------------------------------------------------- 4. owner isolation
    await check('owner isolation: another user sees nothing', () => {
      const other = db.users.create({ username: 'p0-other-' + Date.now() });
      assert(db.resources.list(other.id, 'layout').length === 0, 'other owner saw layouts');
      assert(db.scripts.list(other.id).length === 0, 'other owner saw scripts');
      const mine = db.resources.list(ownerId, 'layout')[0];
      assert(db.resources.get(other.id, mine.id) === null, 'other owner read a foreign resource by id');
      assert(db.resources.update(other.id, mine.id, { name: 'hijack' }) === null, 'other owner updated a foreign resource');
      assert(db.resources.remove(other.id, mine.id) === false, 'other owner deleted a foreign resource');
      return 'read/update/delete all refused across owners';
    });

    // ------------------------------------------------------- 5. HTTP layer
    const api = createApi({ db, auth });
    server = http.createServer((req, res) => { api.handle(req, res); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;

    let layoutId = null;
    let scriptId = null;

    await check('GET /health', async () => {
      const r = await getJson(base + '/api/cloud/v1/health');
      assert(r.status === 200, 'status ' + r.status);
      assert(r.body && r.body.ok === true, 'not ok');
      assert(r.body.counts.resources >= 5, 'unexpected counts');
      return 'auth=' + r.body.auth + ' resources=' + r.body.counts.resources;
    });

    await check('GET /me', async () => {
      const r = await getJson(base + '/api/cloud/v1/me');
      assert(r.status === 200 && r.body.user && r.body.user.id, 'no user');
      assert(r.body.user.id === ownerId, 'wrong owner');
      return r.body.user.username;
    });

    await check('GET /resources?type=layout', async () => {
      const r = await getJson(base + '/api/cloud/v1/resources?type=layout');
      assert(r.status === 200, 'status ' + r.status);
      assert(r.body.items.length >= 1, 'empty');
      layoutId = r.body.items[0].id;
      return r.body.items.length + ' layout(s)';
    });

    await check('GET /resources/:id', async () => {
      const r = await getJson(base + '/api/cloud/v1/resources/' + layoutId);
      assert(r.status === 200, 'status ' + r.status);
      assert(r.body.id === layoutId, 'wrong row');
      assert(r.body.data && r.body.data.content, 'payload missing');
      return r.body.name;
    });

    await check('GET /scripts + source', async () => {
      const list = await getJson(base + '/api/cloud/v1/scripts');
      assert(list.status === 200 && list.body.items.length >= 10, 'script list empty');
      const entry = list.body.items.find((s) => s.latestVersion);
      assert(entry, 'no script with a version');
      scriptId = entry.id;
      const src = await getJson(base + '/api/cloud/v1/scripts/' + entry.id + '/source');
      assert(src.status === 200, 'source status ' + src.status);
      assert(typeof src.body.source === 'string' && src.body.source.length > 50, 'source empty');
      assert(src.body.metainfo && src.body.metainfo.id, 'metainfo missing');
      return entry.name + ' v' + src.body.version + ' (' + src.body.source.length + 'B)';
    });

    await check('POST new script version is immutable', async () => {
      const first = await getJson(base + '/api/cloud/v1/scripts/' + scriptId + '/versions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version: '9.9', source: '//@version=6\nindicator("one")' }),
      });
      assert(first.status === 201, 'create status ' + first.status);
      const again = await getJson(base + '/api/cloud/v1/scripts/' + scriptId + '/versions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version: '9.9', source: '//@version=6\nindicator("two")' }),
      });
      assert(again.status === 201, 'second status ' + again.status);
      assert(again.body.id === first.body.id, 'version row was replaced');
      assert(again.body.source === '//@version=6\nindicator("one")', 'immutable source was rewritten');
      return 'same version id reused, original text kept';
    });

    await check('GET /drawings (by storage key)', async () => {
      const r = await getJson(base + '/api/cloud/v1/drawings?storageKey=' + encodeURIComponent('layout/j3mUKCaZ/sources'));
      assert(r.status === 200, 'status ' + r.status);
      assert(Object.keys(r.body.data.sources || {}).length >= 20, 'sources missing');
      return Object.keys(r.body.data.sources).length + ' sources';
    });

    await check('resources CRUD + soft delete + restore', async () => {
      const created = await getJson(base + '/api/cloud/v1/resources', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'scratch', name: 'probe', data: { a: 1 } }),
      });
      assert(created.status === 201, 'create status ' + created.status);
      const id = created.body.id;

      const patched = await getJson(base + '/api/cloud/v1/resources/' + id, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ data: { b: 2 }, merge: true }),
      });
      assert(patched.status === 200, 'patch status ' + patched.status);
      assert(patched.body.data.a === 1 && patched.body.data.b === 2, 'merge lost data: ' + JSON.stringify(patched.body.data));
      assert(patched.body.version === 2, 'version did not bump: ' + patched.body.version);

      const removed = await getJson(base + '/api/cloud/v1/resources/' + id, { method: 'DELETE' });
      assert(removed.status === 200 && removed.body.ok, 'delete failed');

      const gone = await getJson(base + '/api/cloud/v1/resources/' + id);
      assert(gone.status === 404, 'soft-deleted row still readable: ' + gone.status);

      const hidden = await getJson(base + '/api/cloud/v1/resources?type=scratch');
      assert(hidden.body.items.length === 0, 'soft-deleted row listed');

      const restore = await getJson(base + '/api/cloud/v1/resources/' + id + '/restore', { method: 'POST' });
      assert(restore.status === 200, 'restore failed');

      const back = await getJson(base + '/api/cloud/v1/resources/' + id);
      assert(back.status === 200 && back.body.data.b === 2, 'restore did not bring the row back');
      return 'create -> patch -> delete -> restore all correct';
    });

    await check('bad input is rejected, unknown route is 404', async () => {
      const noType = await getJson(base + '/api/cloud/v1/resources', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'x' }),
      });
      assert(noType.status === 400, 'expected 400, got ' + noType.status);
      const badJson = await getJson(base + '/api/cloud/v1/resources', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{not json',
      });
      assert(badJson.status === 400, 'expected 400 for bad JSON, got ' + badJson.status);
      const unknown = await getJson(base + '/api/cloud/v1/nope');
      assert(unknown.status === 404, 'expected 404, got ' + unknown.status);
      return '400 / 400 / 404 as expected';
    });
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    try { db.close(); } catch { /* already closed */ }
  }

  // ------------------------------------------------------------- summary
  const width = results.reduce((n, r) => Math.max(n, r.name.length), 10);
  console.log('');
  for (const r of results) {
    console.log((r.ok ? '  PASS  ' : '  FAIL  ') + r.name.padEnd(width + 2) + (r.detail ? '— ' + r.detail : ''));
  }
  const failed = results.filter((r) => !r.ok);
  console.log('');
  console.log(results.length - failed.length + '/' + results.length + ' checks passed');
  console.log(failed.length ? 'FAILED' : 'P0 OK');
  console.log('');
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((e) => {
  console.error('p0-check crashed:', e && e.stack ? e.stack : e);
  process.exitCode = 1;
});