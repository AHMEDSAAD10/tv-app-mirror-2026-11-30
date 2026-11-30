// Drawing-tool templates: the line-tool "Template" submenu asks
//   GET    /drawing-templates/<tool>/                 -> ["name", ...]  (names only)
//   GET    /drawing-template/<tool>/?templateName=<n> -> {content:"<json string>"}
//   POST   /save-drawing-template/                    multipart name, tool, content
//   POST   /remove-drawing-template/                  multipart name, tool
// Templates are per tool. This checks the whole round-trip against a running
// serve.js instead of the old stub that answered [] and discarded the save
// (which made every saved template vanish on reload, and leaked one tool's
// templates into another tool's menu).
//
// Run:  node test-drawing-templates.js        (PORT env, default 8288)
const http = require('http');

const PORT = Number(process.env.PORT || 8288);
let pass = 0;
let fail = 0;

function check(name, ok, extra) {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' :: ' + extra : ''));
  if (ok) pass++; else fail++;
}

// multipart/form-data body: the app posts template saves as FormData fields.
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
      host: '127.0.0.1',
      port: PORT,
      path: path,
      method: method,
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
  const tool = 'LineToolRiskRewardLong';
  const other = 'LineToolText';
  const name = 'tv-mirror-probe-' + Date.now();
  const content = JSON.stringify({ linecolor: '#123456', linewidth: 3 });

  // 0) list is a JSON array, never an HTML page
  const l0 = await req('GET', '/drawing-templates/' + tool + '/');
  check('GET list 200', l0.status === 200, 'status ' + l0.status);
  check('GET list is array', Array.isArray(l0.json), l0.text.slice(0, 60));
  const before = (l0.json || []).length;

  // 1) save
  const s = await req('POST', '/save-drawing-template/', form({ name: name, tool: tool, content: content }));
  check('POST save 200', s.status === 200, 'status ' + s.status);

  // 2) listed for its own tool, content round-trips
  const l1 = await req('GET', '/drawing-templates/' + tool + '/');
  check('saved name listed', (l1.json || []).indexOf(name) !== -1, JSON.stringify(l1.json));
  check('list grew by one', (l1.json || []).length === before + 1);
  const g = await req('GET', '/drawing-template/' + tool + '/?templateName=' + encodeURIComponent(name));
  check('GET one 200', g.status === 200, 'status ' + g.status);
  check('content round-trips', !!(g.json && g.json.content === content), String(g.json && g.json.content).slice(0, 60));

  // 3) per-tool isolation: another tool's menu must not show it
  const lo = await req('GET', '/drawing-templates/' + other + '/');
  check('not listed under other tool', Array.isArray(lo.json) && lo.json.indexOf(name) === -1, JSON.stringify(lo.json));

  // 4) missing template answers {}, never hangs
  const miss = await req('GET', '/drawing-template/' + tool + '/?templateName=does-not-exist-' + Date.now());
  check('missing GET answers {}', miss.status === 200 && !(miss.json && miss.json.content), miss.text.slice(0, 60));

  // 5) remove
  const r = await req('POST', '/remove-drawing-template/', form({ name: name, tool: tool }));
  check('POST remove 200', r.status === 200, 'status ' + r.status);
  const l2 = await req('GET', '/drawing-templates/' + tool + '/');
  check('removed from list', (l2.json || []).indexOf(name) === -1, JSON.stringify(l2.json));
  const g2 = await req('GET', '/drawing-template/' + tool + '/?templateName=' + encodeURIComponent(name));
  check('removed GET one empty', g2.status === 200 && !(g2.json && g2.json.content), g2.text.slice(0, 60));

  console.log('---');
  console.log('pass ' + pass + ' fail ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(function (e) {
  console.log('FATAL ' + e.message);
  process.exit(1);
});
