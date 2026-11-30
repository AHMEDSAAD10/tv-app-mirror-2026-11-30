// MetaInfo ↔ input-state invariant.
//
// The chart client builds one property per input from `metainfo.defaults.inputs`
// (plus the non-fake declarations). When a declared input has no default, the
// property tree has no child for it, so Study#_prepareInputValue throws
// `Cannot read properties of undefined (reading 'value')`, the whole alert input
// state is dropped, and Chart.Study then logs
//   `Cannot patch source input, its type is not source: undefined`
// once per Source input of that study.
//
// This checks the metainfo the server actually ships in `initData.study_meta_info_map`
// of the chart page, so a stale saved layout fails the test too.
//
// Run:  node test-metainfo-inputs.js        (PORT env, default 8288)
const http = require('http');

const PORT = Number(process.env.PORT || 8288);
const PAGE = process.env.CHART_PAGE || '/chart/j3mUKCaZ/';
let pass = 0;
let fail = 0;

function check(name, ok, extra) {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' :: ' + extra : ''));
  if (ok) pass++; else fail++;
}

function get(path) {
  return new Promise(function (resolve, reject) {
    const r = http.get({ host: '127.0.0.1', port: PORT, path: path }, function (res) {
      const chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () { resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString() }); });
    });
    r.on('error', reject);
  });
}

// The map is a JSON object literal on one line; script ids contain ';' so the
// end has to come from brace matching, not from the next semicolon.
function studyMapFromHtml(html) {
  const key = 'initData.study_meta_info_map = ';
  const i = html.indexOf(key);
  if (i < 0) return null;
  const start = i + key.length;
  if (html[start] !== '{') return { __parseError: 'map is not an object literal', __raw: html.slice(start, start + 40) };
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let p = start; p < html.length; p++) {
    const ch = html[p];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const raw = html.slice(start, p + 1);
        try { return JSON.parse(raw); } catch (e) { return { __parseError: e.message, __raw: raw.slice(0, 120) }; }
      }
    }
  }
  return { __parseError: 'unterminated object literal' };
}

(async function main() {
  const page = await get(PAGE);
  check('chart page 200', page.status === 200, 'status ' + page.status);

  const map = studyMapFromHtml(page.text);
  check('initData.study_meta_info_map present', !!map, map ? Object.keys(map).length + ' entries' : 'missing');
  if (!map) return finish();

  const pineIds = Object.keys(map).filter(function (id) { return id.indexOf('tv-scripting-101') !== -1; });
  check('at least one Pine study in the served map', pineIds.length > 0, pineIds.join(', ') || 'none');

  for (const id of pineIds) {
    const mi = map[id] || {};
    const inputs = Array.isArray(mi.inputs) ? mi.inputs : [];
    const defaults = (mi.defaults && mi.defaults.inputs) || {};
    const label = id.slice(0, 58);

    const missing = inputs.filter(function (x) { return defaults[x.id] === undefined; }).map(function (x) { return x.id; });
    check('every declared input has a default [' + label + ']', missing.length === 0, missing.join(',') || 'ok');

    check('pineFeatures default present [' + label + ']',
      Object.prototype.hasOwnProperty.call(defaults, 'pineFeatures'), JSON.stringify(defaults.pineFeatures));

    const srcs = inputs.filter(function (x) { return x && x.type === 'source'; }).map(function (x) { return x.id; });
    const srcDefaults = srcs.filter(function (k) { return defaults[k] === undefined; });
    check('every Source input has a default [' + label + ']', srcDefaults.length === 0, srcDefaults.join(',') || 'ok');
  }

  finish();

  function finish() {
    console.log('---');
    console.log('pass ' + pass + ' fail ' + fail);
    process.exit(fail ? 1 : 0);
  }
})().catch(function (e) {
  console.log('FATAL ' + e.message);
  process.exit(1);
});