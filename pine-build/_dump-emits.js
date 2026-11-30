// Dump emitted factoryCode fragments for the probe cases.
'use strict';
const fs = require('fs');
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');

const CASES = {
  typed: ['//@version=6', 'indicator("m", "m", true)', 'f(series int length) =>', '    length * 2', 'plot(f(21))'].join('\n'),
  libann: ['//@version=6', 'indicator("m", "m", true)', 'library("MyLib", overlay = true)', 'f() =>', '    5.0', 'plot(f())'].join('\n'),
  locals: ['//@version=6', 'indicator("m", "m", true)', 'a(float s) =>', '    float result = na', '    result := s + nz(result[1], 0.0) + 1.0', '    result', 'b(float s) =>', '    float result = na', '    result := s + 2.0', '    result', 'plot(a(1.0))', 'plot(b(1.0))'].join('\n'),
};

for (const [name, pine] of Object.entries(CASES)) {
  const res = transpiler.transpileToStandaloneFactory(pine, 'dump_' + name, 'probe');
  fs.writeFileSync('_emit-' + name + '.js', res.factoryCode, 'utf8');
  console.log('=== ' + name + ' (' + res.factoryCode.length + ' B) ===');
  if (name === 'typed') {
    // show the function f def and the plot call
    let i = res.factoryCode.indexOf('function f');
    console.log(res.factoryCode.slice(i - 100, i + 400));
    i = res.factoryCode.indexOf('plot(');
    console.log('--- around plot: ' + res.factoryCode.slice(Math.max(0, i - 150), i + 200));
  }
  if (name === 'libann') {
    const i = res.factoryCode.indexOf('library(');
    console.log('--- around library(: ' + res.factoryCode.slice(Math.max(0, i - 120), i + 200));
  }
  if (name === 'locals') {
    // show both _series_result declarations and their scope context
    let idx = -1, n = 0;
    while ((idx = res.factoryCode.indexOf('_series_result', idx + 1)) >= 0 && n < 6) {
      n++;
      console.log('--- occurrence ' + n + ': ' + res.factoryCode.slice(Math.max(0, idx - 260), idx + 120).replace(/\n+/g, ' | '));
    }
  }
}
