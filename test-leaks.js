const p = require('./patches.js');
const fs = require('fs');
// verify the new rules land on the exact bundles
const tests = [
  ['static.tradingview.com/static/bundles/symbol-search-dialog.a538cb7b56c92aba2411.js', r => console.log('  applied: ' + JSON.stringify(r.applied.filter(a => /regwall|ab-signup/.test(a))))],
  ['static.tradingview.com/static/bundles/go-register-dialog.5ed125445d10956e47f7.js', r => console.log('  applied: ' + JSON.stringify(r.applied.filter(a => /ab-signup/.test(a))))],
];
for (const [file, check] of tests) {
  const src = fs.readFileSync(file, 'utf8');
  const r = p.applyJsPatches(src);
  console.log(file.split('/').pop());
  check(r);
}
// count scanner + gsi hits over all bundles to see coverage
const B = 'static.tradingview.com/static/bundles/';
const files = fs.readdirSync(B).filter(f => f.endsWith('.js'));
let scanner = 0, gsi = 0, regwall = 0, ab = 0;
for (const f of files) {
  let t; try { t = fs.readFileSync(B + f, 'utf8'); } catch (e) { continue; }
  scanner += t.includes('"https://scanner.tradingview.com"') ? 1 : 0;
  gsi += t.includes('https://accounts.google.com/gsi/client') ? 1 : 0;
  regwall += t.includes('async function l(e,t,n,l={}){const{skipOnWidget:c=!1,...u}=l') ? 1 : 0;
  ab += t.includes('"enable_sign_in_popup_with_evercookie"') ? 1 : 0;
}
console.log('bundles with scanner-literal: ' + scanner);
console.log('bundles with gsi-literal: ' + gsi);
console.log('bundles with regwall-opener: ' + regwall);
console.log('bundles with ab-evercookie: ' + ab);
// HTML rule
const h = fs.readFileSync('www.tradingview.com/chart/j3mUKCaZ/index.html', 'utf8');
const r = p.applyHtmlPatches(h);
console.log('HTML screener-host local now: ' + r.text.includes('window.SCREENER_HOST = "/scanner.tradingview.com"'));
