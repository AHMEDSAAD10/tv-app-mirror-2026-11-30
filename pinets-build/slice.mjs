import fs from 'node:fs';
const [file, start, end] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4])];
const txt = fs.readFileSync(file, 'utf8');
const slice = txt.slice(start, end);
fs.writeFileSync(process.argv[5] || 'slice.txt', slice);
console.log('wrote', slice.length, 'chars to', process.argv[5]);
