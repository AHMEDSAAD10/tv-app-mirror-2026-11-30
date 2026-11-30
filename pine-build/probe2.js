'use strict';
const fs = require('fs');
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');
const src = fs.readFileSync('./scripts/my-buy-signals.pine', 'utf8');

// 1) standalone factory module: export shape
const sa = transpiler.transpileToStandaloneFactory(src, 'my-buy-signals', 'My Buy Signals');
const code = sa.factoryCode;
console.log('=== standalone module length:', code.length);
console.log('--- first 500 ---');
console.log(code.slice(0, 500));
console.log('--- last 700 (exports) ---');
console.log(code.slice(-700));
console.log('--- export lines ---');
for (const line of code.split('\n')) if (/^\s*export\b/.test(line)) console.log('EXPORT>', line.slice(0, 160));

// 2) how the PineJS constructor passes Std into the compiled body
const res = transpiler.transpileToPineJS(src, 'my-buy-signals', 'My Buy Signals');
const cs = String(res.indicatorFactory({ Std: {} }).constructor);
const iCall = cs.indexOf('compiledScript(');
console.log('\n=== compiledScript call site ===');
console.log(cs.slice(iCall - 200, iCall + 500));
