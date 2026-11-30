import fs from 'node:fs';
const s = fs.readFileSync('tmp-content.json', 'utf8');
const re = /\{"type":"([A-Za-z]+)","id":"([^"]+)"([^}]{0,120})/g;
let m, n = 0;
while ((m = re.exec(s)) && n < 120) {
  console.log(m[1], m[2], (m[3] || '').slice(0, 90));
  n++;
}
console.log('total', n);
