#!/usr/bin/env node
// tools/import-tv-capture.mjs — move the captured account data into the P0 database.
//
// This is a data copy, not a replay: layouts, watchlists, alerts, templates,
// screens, drawings and script sources are read from the capture files and
// written as owner-scoped rows. Re-running it updates rows instead of
// duplicating them (upsert by the original external id).
//
// What it cannot move: the source of the 20 saved account scripts. TradingView's
// list endpoint returned names/versions only (`scriptSource:""`) and the capture
// never performed the per-script `/get/...` call, so there is nothing to copy.
// Those scripts are still imported as named entries, flagged, and reported.
//
// Usage:
//   node tools/import-tv-capture.mjs [--db <file>] [--owner <name>] [--dry-run] [--json]
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createDb } = require('../app-local/db/index.js');
const { createAuth } = require('../app-local/auth.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(HERE, '..');

// ------------------------------------------------------------------ helpers
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
function exists(file) {
  try { return fs.statSync(file).isFile(); } catch { return false; }
}
function toMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  const t = Date.parse(String(value));
  return Number.isFinite(t) ? t : null;
}
function shortHash(value) {
  return crypto.createHash('sha1').update(String(value)).digest('hex').slice(0, 12);
}
function walk(dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// --------------------------------------------------------------- collectors
function collectLayouts(root) {
  const byUid = new Map();
  for (const rel of ['layout-store.json', path.join('data', 'layouts.json')]) {
    const doc = readJson(path.join(root, rel));
    if (!doc || typeof doc !== 'object') continue;
    for (const [uid, layout] of Object.entries(doc)) {
      if (!layout || typeof layout !== 'object') continue;
      const at = toMs(layout.modified_iso || layout.modified);
      const prev = byUid.get(uid);
      if (!prev || (at || 0) >= (prev.at || 0)) byUid.set(uid, { uid, layout, at, from: rel });
    }
  }
  return Array.from(byUid.values());
}

function collectWatchlists(root) {
  const doc = readJson(path.join(root, 'watchlists.json'));
  if (!doc || !Array.isArray(doc.lists)) return null;
  return doc;
}

function collectSettings(root) {
  for (const rel of [path.join('data', 'settings.json'), 'settings-store.json']) {
    const doc = readJson(path.join(root, rel));
    if (doc && typeof doc === 'object') return { data: doc, from: rel };
  }
  return null;
}

function collectAlerts(root) {
  const doc = readJson(path.join(root, 'pricealerts.tradingview.com', 'list_alerts.html'));
  if (!doc) return [];
  const list = Array.isArray(doc) ? doc : (Array.isArray(doc.r) ? doc.r : []);
  return list.filter((a) => a && typeof a === 'object').map((alert) => {
    const externalId = alert.alert_id != null
      ? String(alert.alert_id)
      : shortHash((alert.name || '') + '|' + (alert.symbol || '') + '|' + (alert.create_time || ''));
    let symbol = alert.symbol;
    if (typeof symbol === 'string' && symbol.startsWith('=')) {
      try { symbol = JSON.parse(symbol.slice(1)).symbol || symbol; } catch { /* keep raw */ }
    }
    return {
      externalId,
      name: alert.name || symbol || 'Alert',
      symbol: typeof symbol === 'string' ? symbol : null,
      data: alert,
    };
  });
}

function collectTemplates(root) {
  const doc = readJson(path.join(root, 'www.tradingview.com', 'api', 'v1', 'study-templates.html'));
  if (!doc || !Array.isArray(doc.custom)) return [];
  return doc.custom.filter((t) => t && t.id != null).map((t) => ({
    externalId: String(t.id),
    name: t.name || 'Template',
    data: t,
  }));
}

function collectScreens(root) {
  const file = path.join(root, 'screener-storage.tradingview.com', 'screener-storage', 'api', 'v2', 'screens', 'index.html');
  const doc = readJson(file);
  const list = Array.isArray(doc) ? doc : (doc && Array.isArray(doc.screens) ? doc.screens : []);
  return list.filter((s) => s && typeof s === 'object').map((s) => ({
    externalId: s.id ? String(s.id) : shortHash(JSON.stringify(s).slice(0, 500)),
    name: s.title || s.name || 'Screen',
    data: s,
  }));
}

// Drawings are keyed by storage path: "layout/<uid>/sources", "user/sources".
// The capture holds both a small "store" document and the big responses; the
// response with the most sources wins, and drawing_groups/clientId are merged.
function collectDrawings(root) {
  const buckets = new Map(); // storageKey -> { data, layoutId }

  const store = readJson(path.join(root, 'chart-storage-store.json'));
  if (store && typeof store === 'object') {
    for (const [key, value] of Object.entries(store)) {
      if (!value || typeof value !== 'object') continue;
      const storageKey = key.split('|')[0];
      const bucket = buckets.get(storageKey) || { data: {}, layoutId: null };
      bucket.data = Object.assign({}, bucket.data, value);
      buckets.set(storageKey, bucket);
    }
  }

  const base = path.join(root, 'charts-storage.tradingview.com', 'charts-storage', 'get');
  for (const file of walk(base)) {
    const rel = path.relative(base, file).split(path.sep).join('/');
    if (!/^((layout\/[^/]+)|user)\/sources/.test(rel)) continue;
    const storageKey = rel.replace(/\/sources(-[0-9a-f]+)?(\.html)?$/, '/sources');
    const payload = readJson(file);
    if (!payload || !payload.payload || typeof payload.payload !== 'object') continue;
    const incoming = payload.payload;
    const incomingCount = Object.keys(incoming.sources || {}).length;
    const bucket = buckets.get(storageKey) || { data: {}, layoutId: null };
    const currentCount = Object.keys(bucket.data.sources || {}).length;
    if (incomingCount >= currentCount) {
      bucket.data = Object.assign({}, bucket.data, {
        sources: Object.assign({}, bucket.data.sources || {}, incoming.sources || {}),
        drawing_groups: Object.assign({}, bucket.data.drawing_groups || {}, incoming.drawing_groups || {}),
      });
      if (bucket.data.clientId === undefined && incoming.clientId !== undefined) bucket.data.clientId = incoming.clientId;
    }
    buckets.set(storageKey, bucket);
  }

  return Array.from(buckets.entries())
    .filter(([, b]) => Object.keys((b.data && b.data.sources) || {}).length > 0 || (b.data && b.data.clientId))
    .map(([storageKey, b]) => {
      const m = /^layout\/([^/]+)\//.exec(storageKey);
      return { storageKey, layoutId: m ? m[1] : null, data: b.data };
    });
}

// Scripts come from two places, and both are honest about what they contain:
//   * compiled local scripts  -> identity + source + metainfo
//   * captured account list   -> identity only (TradingView never sent source)
function collectScripts(root) {
  const withSource = [];
  const metadataOnly = [];
  const skipped = [];

  const registry = readJson(path.join(root, 'app-local', 'pinets', 'registry.json'));
  const entries = registry && Array.isArray(registry.scripts) ? registry.scripts : [];
  for (const entry of entries) {
    if (!entry || entry.stdName) continue; // built-in catalog: not the user's data
    const srcRel = entry.src ? String(entry.src) : null;
    const candidates = srcRel
      ? [
          path.join(root, 'app-local', 'pinets', 'src', srcRel + '.pine'),
          path.join(root, 'pine-build', 'raw', srcRel + '.pine'),
        ]
      : [];
    const srcFile = candidates.find(exists);
    if (!srcFile) {
      skipped.push({ id: entry.id, name: entry.name, reason: 'no source in build' });
      continue;
    }
    withSource.push({
      scriptIdPart: 'USER;' + entry.id,
      name: entry.name || entry.id,
      title: entry.name || entry.id,
      kind: 'study',
      version: '1.0',
      source: fs.readFileSync(srcFile, 'utf8'),
      metainfo: entry.metainfo || null,
      createdAt: toMs(registry.build),
    });
  }

  const savedFile = path.join(root, 'pine-facade.tradingview.com', 'pine-facade', 'list-62e800277dda18.html');
  const saved = readJson(savedFile);
  if (Array.isArray(saved)) {
    for (const entry of saved) {
      if (!entry || !entry.scriptIdPart) continue;
      metadataOnly.push({
        scriptIdPart: String(entry.scriptIdPart),
        name: entry.scriptName || entry.scriptTitle || entry.scriptIdPart,
        title: entry.scriptTitle || entry.scriptName || null,
        kind: (entry.extra && entry.extra.kind) || 'study',
        version: entry.version ? String(entry.version) : null,
        source: typeof entry.scriptSource === 'string' ? entry.scriptSource : '',
        metainfo: null,
        createdAt: toMs(entry.modified),
      });
    }
  }

  return { withSource, metadataOnly, skipped };
}

// ------------------------------------------------------------------- import
export function runImport(options) {
  const opts = options || {};
  const root = opts.root || DEFAULT_ROOT;
  const dryRun = !!opts.dryRun;
  const log = opts.log || (() => {});
  const db = opts.db || createDb({ file: dryRun ? ':memory:' : (opts.file || undefined) });
  const auth = createAuth(db);
  const ownerId = (opts.ownerId || auth.localUser.id);

  const warnings = [];
  const counts = {};
  const layoutReport = [];

  // One transaction: a half-imported database is never left behind.
  db.tx(() => {
    // layouts ------------------------------------------------------------
    const layouts = collectLayouts(root);
    for (const { uid, layout, at } of layouts) {
      db.resources.upsert(ownerId, {
        type: 'layout',
        externalId: uid,
        name: layout.name || uid,
        data: layout,
        updatedAt: at || undefined,
      });
      layoutReport.push({ uid, name: layout.name || uid, symbol: layout.symbol || null, updatedAt: at });
    }

    // watchlists (one document, the same unit the app fetches) -------------
    const watchlists = collectWatchlists(root);
    if (watchlists) {
      db.resources.upsert(ownerId, {
        type: 'watchlist',
        externalId: 'all',
        name: 'Watchlists',
        data: watchlists,
      });
    } else {
      warnings.push('watchlists.json not found — no watchlists imported');
    }

    // settings -----------------------------------------------------------
    const settings = collectSettings(root);
    if (settings) {
      db.resources.upsert(ownerId, {
        type: 'settings',
        externalId: 'app',
        name: 'App settings',
        data: settings.data,
      });
    } else {
      warnings.push('settings not found — no app settings imported');
    }

    // alerts -------------------------------------------------------------
    const alerts = collectAlerts(root);
    for (const alert of alerts) {
      db.resources.upsert(ownerId, {
        type: 'alert',
        externalId: alert.externalId,
        name: alert.name,
        data: Object.assign({ symbol: alert.symbol }, alert.data),
      });
    }

    // study templates (custom only — standard ones are TradingView's) -----
    const templates = collectTemplates(root);
    for (const t of templates) {
      db.resources.upsert(ownerId, {
        type: 'study_template',
        externalId: t.externalId,
        name: t.name,
        data: t.data,
      });
    }

    // screener screens ---------------------------------------------------
    const screens = collectScreens(root);
    for (const s of screens) {
      db.resources.upsert(ownerId, {
        type: 'screener',
        externalId: s.externalId,
        name: s.name,
        data: s.data,
      });
    }

    // drawings -----------------------------------------------------------
    const drawings = collectDrawings(root);
    for (const d of drawings) {
      db.drawings.upsert(ownerId, {
        layoutId: d.layoutId,
        storageKey: d.storageKey,
        symbol: null,
        data: d.data,
      });
    }

    // scripts ------------------------------------------------------------
    const scripts = collectScripts(root);
    for (const s of scripts.withSource) {
      const script = db.scripts.upsert(ownerId, {
        scriptIdPart: s.scriptIdPart,
        name: s.name,
        title: s.title,
        kind: s.kind,
      });
      db.scripts.addVersion(script.id, {
        version: s.version,
        source: s.source,
        metainfo: s.metainfo,
        createdAt: s.createdAt || undefined,
      });
    }
    for (const s of scripts.metadataOnly) {
      const script = db.scripts.upsert(ownerId, {
        scriptIdPart: s.scriptIdPart,
        name: s.name,
        title: s.title,
        kind: s.kind,
      });
      if (s.source) {
        db.scripts.addVersion(script.id, {
          version: s.version || '1.0',
          source: s.source,
          metainfo: s.metainfo,
          createdAt: s.createdAt || undefined,
        });
      }
    }
    if (scripts.metadataOnly.length) {
      const missing = scripts.metadataOnly.filter((s) => !s.source).length;
      if (missing) {
        warnings.push(missing + ' saved account scripts were captured as names only (source was never returned by TradingView), so they exist as entries with no code');
      }
    }
    for (const s of scripts.skipped) warnings.push('script skipped (' + s.reason + '): ' + (s.name || s.id));

    // report -------------------------------------------------------------
    for (const type of ['layout', 'watchlist', 'settings', 'alert', 'study_template', 'screener']) {
      counts[type] = db.resources.count(ownerId, type);
    }
    counts.scripts = db.scripts.list(ownerId).length;
    counts.scriptVersions = db.scripts.list(ownerId).reduce((n, s) => n + db.scripts.versions(s.id).length, 0);
    counts.drawings = db.drawings.count(ownerId);
  });

  const report = {
    root,
    db: db.file,
    ownerId,
    dryRun,
    counts,
    layouts: layoutReport,
    warnings,
  };
  log('[import] ' + JSON.stringify(counts));
  return { report, db };
}

// --------------------------------------------------------------------- CLI
function main() {
  const args = process.argv.slice(2);
  const has = (name) => args.includes(name);
  const valueOf = (name) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : undefined;
  };

  const dryRun = has('--dry-run');
  const file = valueOf('--db');
  const ownerName = valueOf('--owner') || process.env.CLOUD_LOCAL_USER || 'local';

  let db = null;
  let result;
  try {
    const bootDb = createDb({ file: dryRun ? ':memory:' : (file || undefined) });
    db = bootDb;
    const auth = createAuth(bootDb);
    if (ownerName !== auth.localUser.username) {
      const owner = bootDb.users.ensure({ username: ownerName });
      result = runImport({ db: bootDb, ownerId: owner.id, dryRun });
    } else {
      result = runImport({ db: bootDb, ownerId: auth.localUser.id, dryRun });
    }
    const r = result.report;

    if (has('--json')) {
      console.log(JSON.stringify(r, null, 2));
    } else {
      const pad = (s, n) => String(s).padEnd(n);
      console.log('');
      console.log('Imported into ' + (r.dryRun ? '(dry run, discarded)' : r.db));
      console.log('Owner: ' + r.ownerId + (r.dryRun ? '   [dry run]' : ''));
      console.log('');
      console.log(pad('resource', 18) + 'rows');
      console.log(pad('--------', 18) + '----');
      for (const [k, v] of Object.entries(r.counts)) console.log(pad(k, 18) + v);
      console.log('');
      for (const l of r.layouts) {
        console.log('layout: ' + l.name + '  (' + l.uid + ', ' + (l.symbol || 'no symbol') + ')');
      }
      if (r.warnings.length) {
        console.log('');
        console.log('Warnings:');
        for (const w of r.warnings) console.log('  - ' + w);
      }
      console.log('');
    }
  } catch (e) {
    console.error('[import] failed:', e && e.stack ? e.stack : e);
    process.exitCode = 1;
  } finally {
    if (db) db.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();