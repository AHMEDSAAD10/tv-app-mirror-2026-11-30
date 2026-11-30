// inspect: dump the main() signature + first bar-iteration lines of a compiled descriptor
const fs = require('fs');
const file = process.argv[2] || '../app-local/pine/chandelier-exit.js';
const src = fs.readFileSync(file, 'utf8');
const j = JSON.parse(src.slice(src.indexOf('{')));
const cs = j.constructorSource;
console.log('descriptor bytes:', cs.length);
// find 'main(' occurrences
let i = -1;
const idxs = [];
while ((i = cs.indexOf('main(', i + 1)) >= 0) idxs.push(i);
console.log('main( at offsets:', idxs.slice(0, 10).join(','));
// dump the first occurrence context (the instance method)
const k = idxs[0];
console.log('--- around first main( ---');
console.log(cs.slice(Math.max(0, k - 400), k + 1600));
