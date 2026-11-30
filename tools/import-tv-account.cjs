'use strict';
// Import a TradingView-account capture into this app's own stores.
//
// The capture is produced read-only from the logged-in original page:
//   watchlists      GET  /api/v1/symbols_list/all/
//   pine scripts    GET  pine-facade/list?filter=saved + pine-facade/get/<id>/last
//   drawing tools   GET  /drawing-templates/<tool>/ + /drawing-template/<tool>/?templateName=
//   study templates GET  /api/v1/study-templates (+ /<id>)
//   favorites       the settings blob embedded in the page
//
// Everything lands where the UI itself writes when the user creates the same
// thing by hand:
//   data/drawingTemplates.json   tool -> { name -> content }        (per-tool line-tool templates)
//   data/settings.json           setting key -> value               (favorites bar / indicator favorites)
//   data/pineScripts.json        id -> saved script                 (Pine editor "My scripts")
//   data/watchlists.json + cloud.db resources('watchlist','all')    (watchlist panel)
//   cloud.db resources('study_template')                            (chart templates / indicator templates)
//
// Idempotent: re-running merges, never duplicates by name.
// Usage: node tools/import-tv-account.cjs [capture.json] [study-template.json]

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TMP = process.env.TEMP || process.env.TMP || '.';
const CAPTURE = process.argv[2] || path.join(TMP, 'opencode', 'tv-account-capture.json');
const STUDY_ONE = process.argv[3] || path.join(TMP, 'opencode', 'tv-account-study-template.json');
const DELETED_FILE = process.argv[4] || path.join(TMP, 'opencode', 'tv-deleted-symbols.json');

const log = (s) => console.log('[import] ' + s);

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

function backup() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(ROOT, 'data', 'backup-import-' + stamp);
  fs.mkdirSync(dir, { recursive: true });
  const files = ['drawingTemplates.json', 'settings.json', 'pineScripts.json', 'watchlists.json', 'cloud.db'];
  for (const f of files) {
    const src = path.join(ROOT, 'data', f);
    try { if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, f)); } catch (e) { log('backup skip ' + f + ': ' + e.message); }
  }
  log('backup -> ' + dir);
  return dir;
}

async function main() {
  const cap = readJson(CAPTURE, null);
  if (!cap) { console.error('capture not found: ' + CAPTURE); process.exit(1); }
  backup();

  const { createStore } = require(path.join(ROOT, 'store.js'));
  const store = createStore(ROOT);
  const stats = {};

  // 1) Drawing-tool templates: tool -> { name -> content-string }
  {
    const all = store.all('drawingTemplates') || {};
    let n = 0;
    const src = cap.drawingTemplates || {};
    for (const tool of Object.keys(src)) {
      if (!all[tool] || typeof all[tool] !== 'object') all[tool] = {};
      for (const name of Object.keys(src[tool])) {
        const v = src[tool][name];
        const content = v && typeof v === 'object' && v.content !== undefined ? v.content : v;
        if (typeof content !== 'string') continue;
        all[tool][name] = content;
        n++;
      }
    }
    store.setAll('drawingTemplates', all);
    stats.drawingTemplates = n;
    stats.drawingTools = Object.keys(src).length;
  }

  // 2) Favorites (and any other account-global settings captured).
  {
    const all = store.all('settings') || {};
    let n = 0;
    const src = cap.settings || {};
    for (const k of Object.keys(src)) {
      const v = src[k];
      all[k] = typeof v === 'string' ? v : JSON.stringify(v);
      n++;
    }
    store.setAll('settings', all);
    stats.settings = n;
  }

  // 3) Watchlists: file seed + cloud db row (the db is the source of truth).
  // Lists are stored in the canonical shape `/api/v1/symbols_list/*` serves:
  // colored ("flagged") lists use `type: "color"` with the COLOUR as id, custom
  // lists keep their numeric id, and the special "Deleted symbols" list keeps
  // its string id. Runtime/export shapes (`type: "colored"`, numeric color ids)
  // are converted here so the panel renders them.
  {
    const canonical = (l) => {
      const isColor = l.type === 'color' || l.type === 'colored';
      const rawId = l.id;
      const keepString = typeof rawId === 'string' && !/^\d+$/.test(rawId);
      return {
        type: isColor ? 'color' : 'custom',
        id: isColor ? String(l.color || rawId) : (keepString ? rawId : Number(rawId)),
        color: isColor ? (l.color || String(rawId)) : null,
        name: l.name == null ? '' : String(l.name),
        symbols: Array.isArray(l.symbols) ? l.symbols.slice() : [],
        active: Boolean(l.active),
        shared: Boolean(l.shared),
        description: l.description || '',
        created: l.created || null,
        modified: l.modified || null,
      };
    };

    // Keep whatever the mirror already had (server truth it fetched earlier),
    // then merge the capture on top by id.
    const prior = readJson(path.join(ROOT, 'watchlists.json'), null);
    const byId = new Map();
    for (const l of ((prior && prior.lists) || [])) {
      const c = canonical(l);
      byId.set(String(c.id), c);
    }
    for (const l of (cap.watchlists || [])) {
      const c = canonical(l);
      byId.set(String(c.id), c);
    }

    // The Deleted symbols list is client-side in TradingView (it lives in the
    // page's `symbollist.recents`), so it is not part of `/symbols_list/all/`.
    const deleted = readJson(DELETED_FILE, null);
    if (deleted && Array.isArray(deleted.symbols) && deleted.symbols.length) {
      byId.set(String(deleted.id || 'deleted_symbols_list_id'), canonical({
        type: 'custom',
        id: deleted.id || 'deleted_symbols_list_id',
        name: deleted.name || 'Deleted symbols',
        symbols: deleted.symbols,
      }));
    }

    const lists = Array.from(byId.values());
    const ids = lists.map((l) => Number(l.id)).filter((x) => isFinite(x));
    const active = lists.find((l) => l.active) || lists[0] || null;
    const doc = {
      nextId: Math.max(10000001, ...(ids.length ? ids : [10000000])) + 1,
      activeId: active ? active.id : null,
      lists,
    };
    fs.writeFileSync(path.join(ROOT, 'watchlists.json'), JSON.stringify(doc, null, 2));
    let dbSaved = false;
    try {
      const cloud = require(path.join(ROOT, 'app-local', 'api'));
      const db = cloud.getCloudDb();
      if (db) {
        const owner = cloud.auth.localUser;
        db.resources.upsert(owner.id, {
          type: 'watchlist',
          externalId: 'all',
          name: 'Watchlists',
          data: { nextId: doc.nextId, activeId: doc.activeId, lists: doc.lists },
        });
        dbSaved = true;
      }
    } catch (e) { log('watchlist db save failed: ' + e.message); }
    stats.watchlists = lists.length;
    stats.watchlistSymbols = lists.reduce((s, l) => s + l.symbols.length, 0);
    stats.deletedSymbols = (byId.get('deleted_symbols_list_id') || { symbols: [] }).symbols.length;
    stats.watchlistDb = dbSaved;
  }

  // 4) Study (chart/indicator) templates: one row per template in cloud.db.
  {
    let n = 0;
    const cloud = require(path.join(ROOT, 'app-local', 'api'));
    const db = cloud.getCloudDb();
    if (!db) { log('study templates skipped: cloud db unavailable'); }
    else {
      let owner = null;
      try { const local = db.users.byUsername('local'); if (local) owner = local.id; } catch (e) { /* ignore */ }
      if (!owner) { try { const first = db.users.list()[0]; if (first) owner = first.id; } catch (e) { /* ignore */ } }
      if (!owner) owner = 'local';

      const one = readJson(STUDY_ONE, null);
      const rows = [];
      if (one && one.content) rows.push(one);
      for (const t of ((cap.studyTemplates || {}).custom || [])) rows.push(t);

      const seen = new Set();
      for (const t of rows) {
        const name = String(t.name == null ? '' : t.name).trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        const existing = db.resources.list(owner, 'study_template', {}).find((r) => r.name === name);
        const data = {
          content: t.content !== undefined ? t.content : (existing && existing.data && existing.data.content) || {},
          meta_info: t.meta_info !== undefined ? t.meta_info : (existing && existing.data && existing.data.meta_info) || { indicators: [] },
          favorite_date: typeof t.favorite_date === 'number' ? t.favorite_date : (existing && existing.data ? existing.data.favorite_date : null),
        };
        const byId = t.id != null ? db.resources.get(owner, String(t.id), { includeDeleted: true }) : null;
        if (existing) db.resources.update(owner, existing.id, { name, data });
        else if (byId) db.resources.update(owner, byId.id, { name, data });
        else db.resources.create(owner, { type: 'study_template', name, data, id: t.id != null ? String(t.id) : undefined });
        n++;
      }
    }
    stats.studyTemplates = n;
  }

  // 5) Pine scripts: saved locally, keeping the account's USER;<hash> id so
  // layouts and study templates that reference them still resolve.
  {
    let n = 0, skipped = 0, failed = 0;
    let pineLocal = null;
    try { pineLocal = require(path.join(ROOT, 'pine-local')).createPineLocal({ store, root: ROOT }); }
    catch (e) { log('pine-local unavailable: ' + e.message); }
    if (pineLocal) {
      const existing = Object.values(store.all('pineScripts') || {});
      const names = new Set(existing.map((e) => e && e.name));
      for (const s of (cap.pine || [])) {
        if (!s || !s.source) { failed++; continue; }
        const name = String(s.savedName || s.name || '').trim() || 'Untitled script';
        if (names.has(name)) { skipped++; continue; }
        const hash = String(s.id || '').replace(/^USER;/, '');
        try {
          const entry = await pineLocal.saveNew(s.source, name, true);
          if (hash && entry && entry.id !== hash) {
            const moved = Object.assign({}, entry, { id: hash });
            if (moved.metainfo && typeof moved.metainfo === 'object') moved.metainfo.id = hash;
            store.set('pineScripts', hash, moved);
            store.del('pineScripts', entry.id);
          }
          if (s.created) {
            const e2 = store.get('pineScripts', hash || (entry && entry.id));
            if (e2) { const d = Date.parse(s.created); if (isFinite(d)) { e2.created = d; e2.modified = d; store.set('pineScripts', e2.id, e2); } }
          }
          names.add(name);
          n++;
        } catch (e) { failed++; log('pine failed: ' + name + ' :: ' + e.message); }
      }
    }
    stats.pine = n; stats.pineSkipped = skipped; stats.pineFailed = failed;
  }

  log('done: ' + JSON.stringify(stats));
}

main().catch((e) => { console.error('[import] fatal:', e && e.stack || e); process.exit(1); });