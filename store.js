// store.js — the single persistence API for the whole mirror.
//
// Every piece of state that must survive a reload goes through this one module:
// saved chart layouts (including multi-chart 2/4/6/8 grids), chart storage /
// drawings, terminal storage (chart templates, study templates, drawing
// templates), app settings, and — as they are wired up — watchlists, favorite
// indicators and saved Pine scripts. Nothing writes its own bespoke file any
// more.
//
// The backend is pluggable. The default `FileBackend` keeps one JSON file per
// collection under `data/`; a Supabase backend can drop in later behind the
// same `load`/`write` surface without touching a single caller. Handlers stay
// synchronous: the store keeps each collection in memory and write-behind
// persists it, so a remote backend never blocks a request.
'use strict';

const fs = require('fs');
const path = require('path');

// Logical collections. Keys within each are stable identifiers (layout uid,
// storage path, template kind, setting name, watchlist id, ...).
const COLLECTIONS = [
  'layouts',        // uid -> saved chart layout (content + study_meta_info_map + meta)
  'chartStorage',   // "<path>|<chart_id>" -> charts-storage payload (drawings/sources)
  'tvStorage',      // kind (charts|study_templates|chart_templates|drawing_templates) -> items[]
  'settings',       // setting key -> value (savesettings deltas)
  'drawingTemplates', // tool -> { templateName -> content }     (per-tool line-tool templates)
  'watchlists',     // id -> watchlist                          (reserved)
  'pineScripts',    // id -> saved Pine source                  (reserved)
  'favorites',      // id -> favorite indicator                 (reserved)
];

// Legacy single-file stores, imported on first run so no existing state is
// lost when a collection has not yet been written under data/.
const LEGACY_FILES = {
  layouts: 'layout-store.json',
  chartStorage: 'chart-storage-store.json',
  tvStorage: 'terminal-storage.json',
  settings: 'settings-store.json',
};

// ---------------------------------------------------------------------------
// FileBackend: one JSON object file per collection under <root>/data.
function FileBackend(dir) {
  this.dir = dir;
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* already exists */ }
}
FileBackend.prototype.file = function (collection) {
  return path.join(this.dir, collection + '.json');
};
FileBackend.prototype.load = function (collection) {
  const file = this.file(collection);
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')) || {};
  } catch (e) { console.error('[store] read ' + collection + ':', e.message); }
  const legacy = LEGACY_FILES[collection];
  if (legacy) {
    try {
      const legacyPath = path.join(this.dir, '..', legacy);
      if (fs.existsSync(legacyPath)) {
        const data = JSON.parse(fs.readFileSync(legacyPath, 'utf8')) || {};
        if (data && typeof data === 'object' && !Array.isArray(data)) return data;
      }
    } catch (e2) { console.error('[store] legacy ' + legacy + ':', e2.message); }
  }
  return {};
};
FileBackend.prototype.write = function (collection, obj) {
  try { fs.writeFileSync(this.file(collection), JSON.stringify(obj, null, 2)); }
  catch (e) { console.error('[store] write ' + collection + ':', e.message); }
};

// ---------------------------------------------------------------------------
// Store: in-memory collection cache over a backend.
function Store(backend) {
  this.backend = backend;
  this.data = new Map();
}
Store.prototype.init = function () {
  for (const c of COLLECTIONS) {
    const obj = this.backend.load(c) || {};
    this.data.set(c, new Map(Object.entries(obj)));
  }
  return this;
};
Store.prototype._map = function (ns) {
  let m = this.data.get(ns);
  if (!m) { m = new Map(); this.data.set(ns, m); }
  return m;
};
Store.prototype._flush = function (ns) {
  this.backend.write(ns, Object.fromEntries(this._map(ns)));
};
Store.prototype.get = function (ns, key) { return this._map(ns).get(key); };
Store.prototype.has = function (ns, key) { return this._map(ns).has(key); };
Store.prototype.set = function (ns, key, value) {
  this._map(ns).set(key, value);
  this._flush(ns);
  return value;
};
Store.prototype.del = function (ns, key) {
  const had = this._map(ns).delete(key);
  if (had) this._flush(ns);
  return had;
};
Store.prototype.keys = function (ns) { return Array.from(this._map(ns).keys()); };
Store.prototype.entries = function (ns) { return Array.from(this._map(ns).entries()); };
Store.prototype.all = function (ns) { return Object.fromEntries(this._map(ns)); };
// Replace a whole collection in one write (bulk imports / legacy-shaped blobs).
Store.prototype.setAll = function (ns, obj) {
  this.data.set(ns, new Map(Object.entries(obj || {})));
  this.backend.write(ns, obj || {});
};

// Open the store. File backend today; a Supabase backend can be selected here
// later (e.g. STORE_BACKEND=supabase) without changing any caller.
function createStore(root, options) {
  const opts = options || {};
  let backend;
  if (opts.backend) backend = opts.backend;
  else backend = new FileBackend(path.join(root, 'data'));
  return new Store(backend).init();
}

module.exports = { createStore, Store, FileBackend, COLLECTIONS };