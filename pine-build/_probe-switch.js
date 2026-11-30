// `var x = switch` and `[tuple] = if cond` probes.
'use strict';
const transpiler = require('./node_modules/pine-transpiler/dist/index.cjs');
function fnNames(code) { const s = new Set(); const re = /function\s+([A-Za-z_$][\w$]*)\s*\(/g; let m; while ((m = re.exec(code))) s.add(m[1]); return s; }
function check(label, pine) {
  let res;
  try { res = transpiler.transpileToStandaloneFactory(pine, 'sv_' + label.replace(/\W/g, '_'), 'probe'); }
  catch (e) { console.log(label.padEnd(34), 'THROW:', e.message.slice(0, 70)); return; }
  if (!res.success) { console.log(label.padEnd(34), 'FAIL:', String(res.error).slice(0, 80)); return; }
  const code = res.factoryCode;
  console.log(label.padEnd(34), 'decl=' + /lowerTimeframe/.test(code.slice(0, code.indexOf('compiledScript('))) + ' freecheck=' + code.includes('lowerTimeframe'));
}
const H = ['//@version=6', 'indicator("m", "m", true)'];
check('var x = switch', [...H,
  'useTicks = false',
  'var lowerTimeframe = switch',
  '    useTicks        => "1T"',
  '    timeframe.isdaily => "5"',
  '    => "60"',
  'plot(close)',
].join('\n'));
check('x = switch (no var)', [...H,
  'useTicks = false',
  'lowerTimeframe = switch',
  '    useTicks        => "1T"',
  '    timeframe.isdaily => "5"',
  '    => "60"',
  'plot(close)',
].join('\n'));
check('tuple = if cond', [...H,
  'useIntra = timeframe.isintraday',
  '[oiO, oiC] = if useIntra',
  '    [1.0, 2.0]',
  'if useIntra',
  '    [oiO, oiC] = [3.0, 4.0]',
  'plot(oiC)',
].join('\n'));
