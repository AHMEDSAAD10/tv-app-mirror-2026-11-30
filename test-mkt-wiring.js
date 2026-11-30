const p = require('./patches.js');
const fs = require('fs');

// 19492 must get all four marketing labels; no pixel literal may survive.
const mkt = fs.readFileSync('static.tradingview.com/static/bundles/19492.8214540a146138816355.js', 'utf8');
const mr = p.applyJsPatches(mkt);
console.log('19492 -> ' + JSON.stringify(mr.applied));
console.log('  gates surviving: ' + ['"marketing-analytics"', '"adwords-analytics"', '"cm360-analytics"'].filter(s => mr.text.includes('isFeatureEnabled)(' + s + ')')).length);
console.log('  createElement img seeder left: ' + mr.text.includes('const t=document.createElement("img");return t.src=e,t'));

// HTML env rules
const h = fs.readFileSync('www.tradingview.com/chart/j3mUKCaZ/index.html', 'utf8');
const hr = p.applyHtmlPatches(h);
console.log('HTML -> ' + JSON.stringify(hr.applied));
console.log('  NEWS_STREAMING_URL local: ' + hr.text.includes('window.NEWS_STREAMING_URL = "ws://127.0.0.1:8290/news/channel"'));
console.log('  EARNINGS_CALENDAR_URL local: ' + hr.text.includes('window.EARNINGS_CALENDAR_URL = "/scanner.tradingview.com"'));
console.log('  SCREENER_HOST local: ' + hr.text.includes('window.SCREENER_HOST = "/scanner.tradingview.com"'));
console.log('  notifications host left in HTML: ' + /notifications\.tradingview\.com/.test(hr.text));
console.log('  fb tag id left: ' + hr.text.includes('1508275579478794'));

// regression: other bundles still get their labels
for (const b of ['69484.110f852d001a66c58730.js', '66286.3c6705775eb66579737c.js', '19553.5fdf7d5f625875bbd025.js', 'symbol-search-dialog.a538cb7b56c92aba2411.js', 'go-register-dialog.5ed125445d10956e47f7.js']) {
  const r = p.applyJsPatches(fs.readFileSync('static.tradingview.com/static/bundles/' + b, 'utf8'));
  console.log(b.split('.').slice(0, 2).join('.') + ' -> ' + r.applied.join(', '));
}
