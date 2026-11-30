const fs = require('fs');
const patches = fs.readFileSync('patches.js', 'utf8');
const body = fs.readFileSync('C:/Users/Trading/AppData/Local/Temp/opencode/v-body.txt', 'utf8');
const m = patches.match(/const ERR_V_FIND =[\s\S]*?^const ERR_V_REPL/m);
const line = m[0].split('\n').filter(x => x.trim().startsWith("'")).join('');
const sm = line.match(/'([\s\S]*)'/);
const lit = sm[1].replace(/\\'/g, "'"); // runtime value of the single-quoted literal
console.log('typed len=' + lit.length + '  true len=' + body.length);
let diff = -1;
for (let i = 0; i < Math.max(lit.length, body.length); i++) {
  if (lit[i] !== body[i]) { diff = i; break; }
}
console.log('first diff at ' + diff);
if (diff >= 0) {
  console.log('typed : [' + JSON.stringify(lit.slice(Math.max(0, diff - 40), diff + 50)) + ']');
  console.log('true  : [' + JSON.stringify(body.slice(Math.max(0, diff - 40), diff + 50)) + ']');
}
