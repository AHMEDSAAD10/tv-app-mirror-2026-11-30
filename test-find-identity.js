const fs = require('fs');
const h = fs.readFileSync('www.tradingview.com/chart/j3mUKCaZ/index.html', 'utf8');
for (const needle of ['27507748', 'Ahmed_3', 'userpics', 'auth_token']) {
  let idx = 0, n = 0;
  console.log('==== ' + needle + ' ====');
  while (n < 10) {
    idx = h.indexOf(needle, idx); if (idx < 0) break;
    console.log('   @' + idx + ': [' + h.slice(Math.max(0, idx - 110), idx + needle.length + 110).replace(/\r?\n/g, ' ') + ']');
    idx += needle.length; n++;
  }
  if (n === 0) console.log('   none');
}
// exact v body for byte comparison
const s = fs.readFileSync('static.tradingview.com/static/bundles/19553.5fdf7d5f625875bbd025.js', 'utf8');
const vi = s.indexOf('function v(e,t){return"string"!=typeof e?');
let depth = 0, e = vi + 'function v(e,t){'.length - 1;
for (; e < s.length; e++) {
  if (s[e] === '{') depth++;
  else if (s[e] === '}') { depth--; if (depth === 0) break; }
}
console.log('==== v body [' + vi + '..' + e + '] len=' + (e - vi + 1));
fs.writeFileSync('C:/Users/Trading/AppData/Local/Temp/opencode/v-body.txt', s.slice(vi, e + 1));
console.log('wrote v-body (' + (e - vi + 1) + ' chars)');
