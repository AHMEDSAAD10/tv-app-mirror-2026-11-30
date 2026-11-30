// Pine editor save round-trip: the editor talks to the pine-facade write
// endpoints, which serve.js answers from the local `pineScripts` store
// (pine-local.js) because the mirror has no account/upstream:
//   POST /pine-facade.tradingview.com/pine-facade/save/new?name=     (multipart source)
//   POST /pine-facade.tradingview.com/pine-facade/save/next/USER;<id> (multipart source)
//   POST /pine-facade.tradingview.com/pine-facade/parse_title        (multipart source)
//   POST /pine-facade.tradingview.com/pine-facade/rename/USER;<id>?name=
//   POST /pine-facade.tradingview.com/pine-facade/delete/USER;<id>
//   GET  /pine-facade.tradingview.com/pine-facade/versions/USER;<id>
//   GET  /pine-facade.tradingview.com/pine-facade/list?filter=saved
// The save must persist (survive reload) and show up in the "My scripts" list.
// This checks the whole round-trip against a running serve.js.
//
// Run:  node test-pine-save.js        (PORT env, default 8288)
const http = require('http');

const PORT = Number(process.env.PORT || 8288);
const BASE = '/pine-facade.tradingview.com/pine-facade';
let pass = 0;
let fail = 0;

function check(name, ok, extra) {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' :: ' + extra : ''));
  if (ok) pass++; else fail++;
}

function form(fields) {
  const bnd = '----tv-mirror-' + Math.random().toString(16).slice(2);
  const parts = Object.keys(fields).map(function (k) {
    return '--' + bnd + '\r\n' +
      'Content-Disposition: form-data; name="' + k + '"\r\n\r\n' +
      fields[k] + '\r\n';
  });
  const body = parts.join('') + '--' + bnd + '--\r\n';
  return { body: Buffer.from(body), type: 'multipart/form-data; boundary=' + bnd };
}

function req(method, path, multipart) {
  return new Promise(function (resolve, reject) {
    const data = multipart ? multipart.body : null;
    const r = http.request({
      host: '127.0.0.1', port: PORT, path: path, method: method,
      headers: data
        ? { 'content-type': multipart.type, 'content-length': data.length }
        : {},
    }, function (res) {
      const chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () {
        const text = Buffer.concat(chunks).toString();
        let json = null;
        try { json = JSON.parse(text); } catch (e) { /* not json */ }
        resolve({ status: res.statusCode, text: text, json: json });
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

(async function main() {
  const stamp = Date.now();
  const name = 'tv-mirror-pine-probe-' + stamp;
  const src = '//@version=5\nindicator("tv mirror pine probe", overlay=true)\nplot(close)\n';
  const src2 = '//@version=5\nindicator("tv mirror pine probe", overlay=true)\nplot(open)\n';

  // 1) save new -> scriptIdPart
  const s = await req('POST', BASE + '/save/new?name=' + encodeURIComponent(name), form({ source: src }));
  check('save/new 200', s.status === 200, 'status ' + s.status);
  check('save/new success', !!(s.json && s.json.success === true), s.text.slice(0, 80));
  const id = s.json && s.json.result && s.json.result.metaInfo && s.json.result.metaInfo.scriptIdPart;
  check('save/new returns USER;<id>', typeof id === 'string' && id.indexOf('USER;') === 0, String(id));
  if (!id) { console.log('---'); console.log('pass ' + pass + ' fail ' + fail); process.exit(1); }

  // 2) version history starts at 1.0
  const v1 = await req('GET', BASE + '/versions/' + id);
  check('versions has 1 row', Array.isArray(v1.json) && v1.json.length === 1, JSON.stringify(v1.json).slice(0, 80));
  check('first version 1.0', !!(v1.json && v1.json[0] && v1.json[0].version === '1.0'), String(v1.json && v1.json[0] && v1.json[0].version));

  // 3) the saved script shows in the "My scripts" list (reload path)
  const list = await req('GET', BASE + '/list?filter=saved');
  check('list is array', Array.isArray(list.json), list.text.slice(0, 60));
  check('saved script listed', Array.isArray(list.json) && list.json.some(function (r) { return r.scriptName === name; }), 'looking for ' + name);

  // 4) save next -> a second version
  const s2 = await req('POST', BASE + '/save/next/' + id, form({ source: src2 }));
  check('save/next success', !!(s2.json && s2.json.success === true), s2.text.slice(0, 80));
  const v2 = await req('GET', BASE + '/versions/' + id);
  check('versions now 2 rows', Array.isArray(v2.json) && v2.json.length === 2, JSON.stringify((v2.json || []).map(function (x) { return x.version; })));

  // 5) parse_title reads the indicator() name
  const pt = await req('POST', BASE + '/parse_title', form({ source: src }));
  check('parse_title returns title', !!(pt.json && pt.json.result === 'tv mirror pine probe'), String(pt.json && pt.json.result));

  // 6) rename
  const renamed = name + '-renamed';
  const rn = await req('POST', BASE + '/rename/' + id + '?name=' + encodeURIComponent(renamed), form({}));
  check('rename 200', rn.status === 200, 'status ' + rn.status);
  const list2 = await req('GET', BASE + '/list?filter=saved');
  check('renamed shows in list', Array.isArray(list2.json) && list2.json.some(function (r) { return r.scriptName === renamed; }), 'looking for ' + renamed);

  // 7) delete -> gone from history and list
  const del = await req('POST', BASE + '/delete/' + id, form({}));
  check('delete 200', del.status === 200, 'status ' + del.status);
  const v3 = await req('GET', BASE + '/versions/' + id);
  const list3 = await req('GET', BASE + '/list?filter=saved');
  check('history empty after delete', Array.isArray(v3.json) && v3.json.length === 0, JSON.stringify(v3.json).slice(0, 60));
  check('not in list after delete', Array.isArray(list3.json) && !list3.json.some(function (r) { return r.scriptName === renamed || r.scriptName === name; }));

  console.log('---');
  console.log('pass ' + pass + ' fail ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(function (e) {
  console.log('FATAL ' + e.message);
  process.exit(1);
});
