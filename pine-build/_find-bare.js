// find bare `length` identifiers in a compiled descriptor (free variable bug)
const fs = require('fs');
const files = process.argv.slice(2);
const re = /(?<![.\w'"\\])length(?![\w'"\\])/g;
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  let m, hits = 0, shown = 0;
  while ((m = re.exec(src))) {
    hits++;
    if (shown < 6) {
      shown++;
      const line = src.slice(0, m.index).split('\n').length;
      const ctx = src.slice(Math.max(0, m.index - 90), m.index + 50).replace(/\n/g, ' ');
      console.log(f, 'L' + line + ':', ctx);
    }
  }
  console.log(f, '=> bare length count:', hits);
}
