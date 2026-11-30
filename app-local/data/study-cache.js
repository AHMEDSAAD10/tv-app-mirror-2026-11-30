// app-local/data/study-cache.js — cached study results.
//
// Key is exactly (script_key, symbol, tf, inputs_hash) where script_key =
// slug + '@' + sha1(source). The value is the PineTS channel map
// {"Key": {"data":[...]}} the worker already produces, plus the last
// committed bar time (Unix seconds) the run covered: a hit is only a hit when
// the chart asks for the same bar set again (reload, symbol switch back).
// state_json stays empty for now — resume-from-state is a later optimisation
// and must never block a draw.
//
// The key helpers (scriptKeyOf, hashOfInputs) are shared by serve.js's
// /api/local/study-cache endpoint and the tests, so the browser worker, the
// server and the suite all compute identical keys from (slug, source, inputs).
'use strict';

const crypto = require('crypto');

const now = () => Date.now();

// Canonical JSON: object keys sorted, so an inputs object that arrives with a
// different key order still hashes to the same row.
function stableStringify(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v !== 'object') return JSON.stringify(v) === undefined ? 'null' : JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
}

function scriptKeyOf(slug, source) {
  return String(slug) + '@' + crypto.createHash('sha1').update(String(source), 'utf8').digest('hex');
}

function hashOfInputs(inputs) {
  return crypto.createHash('sha1').update(stableStringify(inputs || {}), 'utf8').digest('hex');
}

function createStudyCache(db) {
  const raw = db.raw;
  // Prepared lazily, like the bars store: a readonly database that predates
  // the data-engine tables must still open.
  const cache = new Map();
  function p(sql) {
    let s = cache.get(sql);
    if (!s) { s = raw.prepare(sql); cache.set(sql, s); }
    return s;
  }

  const GET = `SELECT plots_json, last_bar_t, state_json FROM study_cache
    WHERE script_key = ? AND symbol = ? AND tf = ? AND inputs_hash = ?`;
  const PUT = `INSERT INTO study_cache(script_key, symbol, tf, inputs_hash, last_bar_t, plots_json, state_json, updated_at)
    VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(script_key, symbol, tf, inputs_hash) DO UPDATE SET
      last_bar_t = excluded.last_bar_t, plots_json = excluded.plots_json,
      state_json = excluded.state_json, updated_at = excluded.updated_at`;
  const DROP = `DELETE FROM study_cache WHERE script_key = ?`;
  // Rows of the same slug under a different source hash — the script was
  // edited, so every older version's rows are stale at once.
  const DROP_STALE = `DELETE FROM study_cache WHERE script_key LIKE ? ESCAPE '\\' AND script_key <> ?`;
  const TRIM = `DELETE FROM study_cache WHERE updated_at < ?`;

  function get(scriptKey, symbol, tf, inputsHash) {
    const row = p(GET).get(String(scriptKey), String(symbol), String(tf), String(inputsHash));
    if (!row) return null;
    let plots = null;
    try { plots = JSON.parse(row.plots_json); } catch { return null; }
    if (!plots || typeof plots !== 'object' || Array.isArray(plots)) return null;
    return { plots: plots, lastBarT: Number(row.last_bar_t) };
  }

  function put(scriptKey, symbol, tf, inputsHash, plots, lastBarT) {
    const t = Math.round(Number(lastBarT));
    if (!Number.isFinite(t)) throw new Error('studyCache.put: lastBarT must be finite Unix seconds');
    p(PUT).run(
      String(scriptKey), String(symbol), String(tf), String(inputsHash), t,
      typeof plots === 'string' ? plots : JSON.stringify(plots || {}),
      null, now()
    );
  }

  function drop(scriptKey) {
    return p(DROP).run(String(scriptKey)).changes;
  }

  function dropStaleVersions(slug, currentScriptKey) {
    const prefix = String(slug).replace(/[\\%_]/g, (m) => '\\' + m) + '@';
    return p(DROP_STALE).run(prefix + '%', String(currentScriptKey)).changes;
  }

  function trim(maxAgeMs) {
    if (!(Number(maxAgeMs) > 0)) return 0;
    return p(TRIM).run(now() - Math.round(Number(maxAgeMs))).changes;
  }

  return { get, put, drop, dropStaleVersions, trim };
}

module.exports = { createStudyCache, scriptKeyOf, hashOfInputs, stableStringify };
