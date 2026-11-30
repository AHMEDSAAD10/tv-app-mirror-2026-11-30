'use strict';
// Import the account's chart templates ("themes") into the mirror store.
//
// Contract read from bundle 97554 (createThemesProvider):
//   GET  /themes/                -> ["name", ...]
//   GET  /theme/?themeName=<n>   -> {content:"<json string>"}
//   POST /save-theme/            multipart name, content
// The original app answers those on www.tradingview.com with the logged-in
// session cookie; the mirror answers them from data/chartThemes.json. This tool
// reads both sides and replays each template through the mirror's own save
// route, so the rows are written exactly like a template saved in the UI.
//
// Usage: node tools/import-chart-themes.cjs <cookie-file> [mirror-base]
// The cookie file holds the raw Cookie header value from a www.tradingview.com
// request (Chrome DevTools -> Network -> Request Headers -> cookie).

const fs = require('fs');

const cookieFile = process.argv[2];
const mirrorBase = (process.argv[3] || 'http://127.0.0.1:8288').replace(/\/+$/, '');
if (!cookieFile) {
  console.error('usage: node tools/import-chart-themes.cjs <cookie-file> [mirror-base]');
  process.exit(2);
}
const cookie = fs.readFileSync(cookieFile, 'utf8').trim();
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36';

async function upstream(pathname) {
  const r = await fetch('https://www.tradingview.com' + pathname, {
    headers: { cookie, 'user-agent': UA, accept: '*/*', 'accept-language': 'en-US,en;q=0.9' },
    redirect: 'follow',
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* not json */ }
  return { status: r.status, json, text };
}

async function saveToMirror(name, content) {
  const fd = new FormData();
  fd.append('content', content);
  fd.append('name', name);
  const r = await fetch(mirrorBase + '/save-theme/', { method: 'POST', body: fd });
  return r.status;
}

(async () => {
  const listRes = await upstream('/themes/');
  if (!Array.isArray(listRes.json)) {
    console.error('themes list failed: HTTP ' + listRes.status + ' ' + listRes.text.slice(0, 200));
    process.exit(1);
  }
  const names = listRes.json;
  console.log('upstream templates: ' + names.length);

  const before = await (await fetch(mirrorBase + '/themes/')).json();
  console.log('mirror before: ' + JSON.stringify(before));

  const added = [], skipped = [], failed = [];
  for (const name of names) {
    const one = await upstream('/theme/?themeName=' + encodeURIComponent(name));
    const content = one.json && typeof one.json.content === 'string' ? one.json.content : '';
    if (!content) { failed.push(name + ' (empty, HTTP ' + one.status + ')'); continue; }
    try { JSON.parse(content); } catch (e) { failed.push(name + ' (bad json)'); continue; }
    const status = await saveToMirror(name, content);
    if (status === 200) added.push(name + ' (' + content.length + 'B)');
    else failed.push(name + ' (save HTTP ' + status + ')');
  }

  const after = await (await fetch(mirrorBase + '/themes/')).json();
  console.log('\nsaved ' + added.length + '/' + names.length);
  for (const a of added) console.log('  + ' + a);
  if (skipped.length) console.log('skipped:', skipped.join(', '));
  if (failed.length) { console.log('FAILED:'); for (const f of failed) console.log('  ! ' + f); }
  console.log('\nmirror after: ' + JSON.stringify(after));
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error('fatal: ' + (e && e.message)); process.exit(1); });