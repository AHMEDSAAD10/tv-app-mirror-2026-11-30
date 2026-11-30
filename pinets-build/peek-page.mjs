import fs from 'node:fs';
const url = process.argv[2] || 'http://127.0.0.1:8288/chart/j3mUKCaZ/';
const html = await (await fetch(url)).text();
const key = 'initData.content = ';
const i = html.indexOf(key);
const s = html.indexOf('{', i);
let depth = 0, inStr = false, q = '', esc = false, end = -1;
for (let j = s; j < html.length; j++) {
  const c = html[j];
  if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === q) inStr = false; continue; }
  if (c === '"' || c === "'") { inStr = true; q = c; continue; }
  if (c === '{' || c === '[') depth++;
  else if (c === '}' || c === ']') { depth--; if (depth === 0) { end = j + 1; break; } }
}
const raw = html.slice(s, end);
fs.writeFileSync('tmp-content.json', raw);
console.log('wrote', raw.length);
const si = raw.indexOf('"sources"');
console.log(si >= 0 ? raw.slice(si, si + 1400) : '(no "sources")');
