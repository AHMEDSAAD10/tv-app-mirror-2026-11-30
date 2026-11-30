import fs from 'node:fs';
const f = process.argv[2];
const needle = (process.argv[3] || '').toLowerCase();
const before = Number(process.argv[4] || 200);
const after = Number(process.argv[5] || 400);
const max = Number(process.argv[6] || 6);
const s = fs.readFileSync(f, 'utf8').toLowerCase();
let from = 0, n = 0;
const orig = fs.readFileSync(f, 'utf8');
while (true) {
  const i = s.indexOf(needle, from);
  if (i < 0) break;
  n++;
  console.log('--- match', n, 'at', i);
  console.log(orig.slice(Math.max(0, i - before), i + after));
  from = i + needle.length;
  if (n >= max) break;
}
console.log('total matches', n);
