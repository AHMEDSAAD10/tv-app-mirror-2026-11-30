// Throwaway context printer: find a regex in files and print surrounding chars.
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
const re = new RegExp(process.argv[3], 'g');
const before = Number(process.argv[4] || 300);
const after = Number(process.argv[5] || 300);
const maxHits = Number(process.argv[6] || 20);

function walk(dir, out, filter) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out, filter);
    else if (filter(e.name)) out.push(p);
  }
}

const files = [];
walk(root, files, (n) => n.endsWith('.js') && !n.endsWith('.map'));
let hits = 0;
for (const f of files) {
  const txt = fs.readFileSync(f, 'utf8');
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(txt))) {
    const start = Math.max(0, m.index - before);
    const end = Math.min(txt.length, m.index + m[0].length + after);
    console.log('\n=== ' + path.relative(root, f) + ' @' + m.index + ' ===');
    console.log(txt.slice(start, end).replace(/\n/g, '\\n'));
    if (++hits >= maxHits) { console.log('\n[hit cap reached]'); process.exit(0); }
    if (m.index === re.lastIndex) re.lastIndex++;
  }
}
console.log('\n' + hits + ' hits');
