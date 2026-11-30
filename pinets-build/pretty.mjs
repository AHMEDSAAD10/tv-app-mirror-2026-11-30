import fs from 'node:fs';
const inp = process.argv[2];
const outp = process.argv[3] || 'pretty.txt';
let txt = fs.readFileSync(inp, 'utf8');
txt = txt.replace(/([;{}])/g, '$1\n');
fs.writeFileSync(outp, txt);
console.log('lines:', txt.split('\n').length);
