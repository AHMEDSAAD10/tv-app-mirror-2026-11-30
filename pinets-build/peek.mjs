import fs from 'node:fs';
const f = process.argv[2];
const needle = process.argv[3];
const before = Number(process.argv[4] || 200);
const after = Number(process.argv[5] || 2000);
const s = fs.readFileSync(f, 'utf8');
let from = 0, n = 0;
while (true) {
  const i = s.indexOf(needle, from);
  if (i < 0) break;
  n++;
  console.log('--- match', n, 'at', i);
  console.log(s.slice(Math.max(0, i - before), i + after));
  from = i + needle.length;
  if (n >= 6) break;
}
console.log('total matches', n);
