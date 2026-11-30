'use strict';
const t = require('./node_modules/pine-transpiler/dist/index.cjs');
const fs = require('fs');
const src = fs.readFileSync('./scripts/my-buy-signals.pine', 'utf8');
const sa = t.transpileToStandaloneFactory(src, 'my-buy-signals', 'My Buy Signals');
const code = sa.factoryCode;
const exports_ = [];
const stripped = code.replace(/^[ \t]*export[ \t]*\{([^}]*)\}[ \t]*;?[ \t]*$/gm, function (_, inner) {
  for (let part of inner.split(',')) {
    part = part.trim(); if (!part) continue;
    const mm = part.match(/^([\w$]+)(?:\s+as\s+([\w$]+))?$/);
    if (mm) exports_.push(mm[2] || mm[1]);
  }
  return '';
});
console.log('exports:', exports_.join(','));
const ds = '(function(){\nvar __mod = { exports: {} };\n' + stripped + '\nvar __f = __mod.exports[' + JSON.stringify(exports_[0]) + '];\nif (typeof __f !== "function") throw new Error("pine module factory missing");\nvar __pine = { Std: {} };\nvar __ci = __f(__pine);\nreturn __ci.constructor;\n})()';
const holder = {};
new Function('self', 'self.__customIndicatorValue = ' + ds + ';')(holder);
console.log('ctor type:', typeof holder.__customIndicatorValue);
const inst = new holder.__customIndicatorValue();
console.log('inst own keys:', Object.getOwnPropertyNames(inst).slice(0, 12).join(','));
console.log('main type:', typeof inst.main);
