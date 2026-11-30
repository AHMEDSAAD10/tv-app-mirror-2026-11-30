const p = require('./patches.js');
const fs = require('fs');
let t = fs.readFileSync('static.tradingview.com/static/bundles/19553.5fdf7d5f625875bbd025.js', 'utf8');
t = p.applyJsPatches(t).text;
let idx = 0, n = 0;
while (n < 8) {
  idx = t.indexOf('Upgrade', idx); if (idx < 0) break;
  console.log('@' + idx + ': [' + t.slice(Math.max(0, idx - 160), idx + 160).replace(/\r?\n/g, ' ') + ']');
  idx += 7; n++;
}
if (n === 0) console.log('none');
console.log('--- also count  plan-vocab hits ---');
for (const k of ['pro_plan', 'study_limit_exceeded', 'study_not_auth', 'isMaxPlan']) {
  const m = t.match(new RegExp(k, 'g')) || [];
  console.log(k + ': ' + m.length);
}
