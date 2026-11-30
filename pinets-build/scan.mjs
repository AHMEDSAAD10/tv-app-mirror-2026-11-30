import fs from 'node:fs';
import path from 'node:path';
const dir = process.argv[2];
const needle = process.argv[3];
const exts = /\.(js|html)$/i;
function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (exts.test(e.name)) {
      const s = fs.readFileSync(p, 'utf8');
      const i = s.indexOf(needle);
      if (i >= 0) console.log(p.replace(dir, ''), 'at', i);
    }
  }
}
walk(dir);
