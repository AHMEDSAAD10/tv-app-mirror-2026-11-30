// Study templates: the chart's indicator-template UI asks
//   GET/POST /api/v1/study-templates
//   GET/PUT/DELETE /api/v1/study-templates/<id>
//   POST /api/v1/study-templates/<id>/rename/
//   POST|DELETE /api/v1/study-templates/<id>/favorite
// plus the read-only /standard/<id> variants.
// This checks the whole round-trip against a running serve.js instead of the
// old frozen `{"custom":[],"standard":[],"fundamentals":[]}` stub.
//
// Run:  node test-study-templates.js        (PORT env, default 8288)
const http = require('http');

const PORT = Number(process.env.PORT || 8288);
let pass = 0;
let fail = 0;

function check(name, ok, extra) {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' :: ' + extra : ''));
  if (ok) pass++; else fail++;
}

function req(method, path, body) {
  return new Promise(function (resolve, reject) {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const r = http.request({
      host: '127.0.0.1',
      port: PORT,
      path: path,
      method: method,
      headers: data
        ? { 'content-type': 'application/json', 'content-length': data.length }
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

function custom(list, name) {
  const arr = (list && list.custom) || [];
  return arr.filter(function (t) { return t && t.name === name; })[0] || null;
}

(async function main() {
  const name = 'tv-mirror-probe-' + Date.now();
  const content = { 'pane-0': { studies: [{ id: 'MASimple@tv-basicstudies', inputs: { in_0: 21 } }] } };
  const meta = { indicators: [{ id: 'MASimple@tv-basicstudies', inputs: { in_0: 21 } }] };
  let id = null;

  // 0) list must be the real envelope, not an HTML page
  const l0 = await req('GET', '/api/v1/study-templates');
  check('GET list 200', l0.status === 200, 'status ' + l0.status);
  check('GET list is json envelope',
    !!(l0.json && Array.isArray(l0.json.custom) && Array.isArray(l0.json.standard) && Array.isArray(l0.json.fundamentals)),
    l0.text.slice(0, 80));
  const before = ((l0.json && l0.json.custom) || []).length;

  // 1) create
  const c = await req('POST', '/api/v1/study-templates', { name: name, content: content, meta_info: meta });
  check('POST create 200', c.status === 200, 'status ' + c.status + ' ' + c.text.slice(0, 80));
  const created = (c.json && (c.json.result || c.json)) || null;
  id = created && (created.id || created.template_id || created.name);
  check('create returned an id', !!id, String(id));

  // 2) appears in the list with its content echoed
  const l1 = await req('GET', '/api/v1/study-templates');
  const row = custom(l1.json, name);
  check('created template listed', !!row, 'custom=' + (((l1.json && l1.json.custom) || []).length));
  check('list grew by one', ((l1.json && l1.json.custom) || []).length === before + 1);
  check('content round-trips',
    JSON.stringify((row && row.content) || null) === JSON.stringify(content),
    JSON.stringify((row && row.content) || null).slice(0, 90));
  check('favorite_date key present', !!row && Object.prototype.hasOwnProperty.call(row, 'favorite_date'));

  // 3) read one
  const g = await req('GET', '/api/v1/study-templates/' + encodeURIComponent(id));
  check('GET one 200', g.status === 200, 'status ' + g.status);
  check('GET one echoes name', !!(g.json && g.json.name === name), String(g.json && g.json.name).slice(0, 40));

  // 4) update content (PUT = "save changes to template")
  const content2 = { 'pane-0': { studies: [{ id: 'MASimple@tv-basicstudies', inputs: { in_0: 55 } }] } };
  const u = await req('PUT', '/api/v1/study-templates/' + encodeURIComponent(id),
    { name: name, content: content2, meta_info: meta });
  check('PUT update 200', u.status === 200, 'status ' + u.status);
  const l2 = await req('GET', '/api/v1/study-templates');
  const row2 = custom(l2.json, name);
  check('updated content persisted',
    JSON.stringify((row2 && row2.content) || null) === JSON.stringify(content2),
    JSON.stringify((row2 && row2.content) || null).slice(0, 90));

  // 5) rename
  const name2 = name + '-renamed';
  const rn = await req('POST', '/api/v1/study-templates/' + encodeURIComponent(id) + '/rename/', { name: name2 });
  check('rename 200', rn.status === 200, 'status ' + rn.status);
  const l3 = await req('GET', '/api/v1/study-templates');
  check('renamed in list', !!custom(l3.json, name2), 'old=' + !!custom(l3.json, name));

  // 6) favorite on / off
  const f1 = await req('POST', '/api/v1/study-templates/' + encodeURIComponent(id) + '/favorite');
  check('favorite POST 200', f1.status === 200, 'status ' + f1.status);
  const l4 = await req('GET', '/api/v1/study-templates');
  const row4 = custom(l4.json, name2);
  check('favorite_date set', !!(row4 && typeof row4.favorite_date === 'number'), String(row4 && row4.favorite_date));
  const f2 = await req('DELETE', '/api/v1/study-templates/' + encodeURIComponent(id) + '/favorite');
  check('favorite DELETE 200', f2.status === 200, 'status ' + f2.status);
  const l5 = await req('GET', '/api/v1/study-templates');
  const row5 = custom(l5.json, name2);
  check('favorite_date cleared', !!row5 && row5.favorite_date === null, String(row5 && row5.favorite_date));

  // 7) standard (built-in) variants must answer, never hang
  const st = await req('GET', '/api/v1/study-templates/standard/does-not-exist');
  check('standard GET answers', st.status === 404 || st.status === 200, 'status ' + st.status);

  // 8) delete
  const d = await req('DELETE', '/api/v1/study-templates/' + encodeURIComponent(id));
  check('DELETE 200', d.status === 200, 'status ' + d.status);
  const l6 = await req('GET', '/api/v1/study-templates');
  check('deleted gone from list', !custom(l6.json, name2), 'custom=' + (((l6.json && l6.json.custom) || []).length));
  const g2 = await req('GET', '/api/v1/study-templates/' + encodeURIComponent(id));
  check('deleted GET 404', g2.status === 404, 'status ' + g2.status);

  console.log('---');
  console.log('pass ' + pass + ' fail ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(function (e) {
  console.log('FATAL ' + e.message);
  process.exit(1);
});