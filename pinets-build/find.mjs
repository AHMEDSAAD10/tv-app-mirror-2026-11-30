import fs from 'node:fs';
const dir = process.argv[2];
const needle = process.argv[3];
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
  const t = fs.readFileSync(dir + '/' + f, 'utf8');
  let i = t.indexOf(needle);
  if (i < 0) continue;
  console.log('=== ' + f + ' @' + i);
  console.log(t.slice(Math.max(0, i - 60), i + 160).replace(/\n/g, ' '));
}
