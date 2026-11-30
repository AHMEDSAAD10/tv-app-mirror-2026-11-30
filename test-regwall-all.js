const p = require('./patches.js');
const fs = require('fs');
const B = 'static.tradingview.com/static/bundles/';

// every bundle that contains the opener shape must be rewritten
const files = fs.readdirSync(B).filter(f => f.endsWith('.js'));
let openerFiles = 0, popupFiles = 0, scannerFiles = 0, leftovers = 0;
for (const f of files) {
  let t; try { t = fs.readFileSync(B + f, 'utf8'); } catch (e) { continue; }
  const r = p.applyJsPatches(t);
  const openerHits = (t.match(/async function [A-Za-z_$][\w$]*\([A-Za-z_$][\w$]*,[A-Za-z_$][\w$]*,[A-Za-z_$][\w$]*,[A-Za-z_$][\w$]*=\{\}\)\{const\{skipOnWidget/g) || []).length;
  if (openerHits) {
    openerFiles++;
    const fixed = r.text.match(/async function [A-Za-z_$][\w$]*\([A-Za-z_$][\w$]*,[A-Za-z_$][\w$]*,[A-Za-z_$][\w$]*,[A-Za-z_$][\w$]*=\{\}\)\{return [A-Za-z_$][\w$]*\(\),\{shown:!1\}\}/g) || [];
    if (!fixed.length) { console.log('MISS opener in ' + f); leftovers++; }
  }
  if (t.includes('enable_sign_in_popup_with_evercookie')) {
    popupFiles++;
    const gone = !r.text.includes('enable_sign_in_popup_with_evercookie') && !r.text.includes('forbidConnection');
    if (!gone) { console.log('MISS abpopup in ' + f); leftovers++; }
    else console.log('abpopup killed in ' + f + ' -> ' + r.applied.filter(a => a.startsWith('ab-signup')).join(','));
  }
  if (t.includes('"https://scanner.tradingview.com"')) {
    scannerFiles++;
    if (r.text.includes('"https://scanner.tradingview.com"')) { console.log('MISS scanner in ' + f); leftovers++; }
  }
}
console.log('opener bundles: ' + openerFiles + ' | abpopup bundles: ' + popupFiles + ' | scanner bundles: ' + scannerFiles + ' | leftovers: ' + leftovers);

// regex must produce syntactically valid js on a sample
const sample = fs.readFileSync(B + 'script-updater.ac97f47b4a259b589081.js', 'utf8');
const rs = p.applyJsPatches(sample);
const m = rs.text.match(/async function [A-Za-z_$][\w$]*\([A-Za-z_$][\w$]*,[A-Za-z_$][\w$]*,[A-Za-z_$][\w$]*,[A-Za-z_$][\w$]*=\{\}\)\{return [A-Za-z_$][\w$]*\(\),\{shown:!1\}\}/);
console.log('sample replaced body: ' + (m ? m[0] : 'NONE'));

// HTML rules
const h = fs.readFileSync('www.tradingview.com/chart/j3mUKCaZ/index.html', 'utf8');
const hr = p.applyHtmlPatches(h);
const port = Number(process.env.PORT) || 8288;
console.log('HTML screener absolute local: ' + hr.text.includes('window.SCREENER_HOST = "http://127.0.0.1:' + port + '/scanner.tradingview.com"'));
console.log('HTML earnings absolute local: ' + hr.text.includes('window.EARNINGS_CALENDAR_URL = "http://127.0.0.1:' + port + '/scanner.tradingview.com"'));
console.log('HTML news channel local: ' + hr.text.includes('window.NEWS_STREAMING_URL = "http://127.0.0.1:' + port + '/notifications.tradingview.com/news/channel"'));
// the absolute URL must be accepted by the one-arg URL ctor
console.log('one-arg URL valid: ' + (() => { try { return typeof new URL('http://127.0.0.1:' + port + '/scanner.tradingview.com/symbol?s=X').searchParams !== 'undefined'; } catch (e) { return 'THROW: ' + e.message; } })());
