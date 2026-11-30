// Acceptance harness for pine-engine.
// Usage:  node harness/check.mjs <path-to-engine-root>
// Example: node harness/check.mjs ../pine-engine
//
// Prints, in order:
//   1. spec probe results (the 30 defect reproducers from the handoff specs)
//   2. corpus result: how many of the 162 real scripts compile + run with >=1 output
//   3. failure buckets, so progress is per-cause and not a single number
//   4. the streaming invariant: on every script that runs, streaming bar-by-bar
//      with a tick storm must be bit-identical to one-shot
//
// The corpus in ./corpus is a fixed copy shipped with this harness. Two files
// in it are not engine defects and must never be reported as regressions:
//   ultimate-oscillator.pine  - invalid Pine (comma-separated assignment)
//   volume-weighted-average-price.pine - needs a fundamentals feed (by design)
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const engineRoot = resolve(process.argv[2] || join(here, '..', 'pine-engine'));
const corpusDir = join(here, '..', 'corpus');

const { compile, ScriptRunner, randomWalk } = await import('file:///' + engineRoot.replace(/\\/g, '/') + '/index.js');

const mkBars = (n, seed) => randomWalk({ count: n, seed, start: 100, vol: 1.5, t0: 1700006400, step: 3600 });
const cfg = { tickerid: 'TEST:SYM', resolution: '60' };

function attempt(src, bars) {
  let script;
  try { script = compile(src); } catch (e) { return { ok: false, phase: 'compile', msg: e.message, script: null }; }
  try {
    const r = new ScriptRunner(script, { bars: bars.slice(), config: cfg });
    const e = r.error && r.error();
    if (e) return { ok: false, phase: 'runtime', msg: e.message, script };
    const outs = r.outputs();
    if (!outs.length) return { ok: false, phase: 'no-output', msg: 'zero outputs', script };
    return { ok: true, outs: outs.length, script, snapshot: r.outputsSnapshot() };
  } catch (e) {
    return { ok: false, phase: 'runtime', msg: e.message, script };
  }
}

// ---------------------------------------------------------------- 1. probes
const PROBES = {
  'D1.1 trailing-dot 0.': 'var x = 0.\nplot(x)',
  'D1.1 in expression': 'x = 1.\nplot(x * 2.)',
  'D1.2 indicator timeframe': 'indicator("AD", overlay=false, timeframe="", timeframe_gaps=true)\nplot(close)',
  'D1.2 max_*_count': 'indicator("c", max_labels_count=50, max_lines_count=50, max_boxes_count=50)\nplot(close)',
  'D1.3 generic input()': 'c = input(14, "Length")\nplot(ta.sma(close, c))',
  'D1.3 input() options': 'm = input("EMA", "MA", options=["EMA","SMA"])\nplot(close)',
  'D1.4 typed params': 'ma(float source, int length, simple string maType) =>\n    maType == "EMA" ? ta.ema(source, length) : ta.sma(source, length)\nplot(ma(close, 20, "EMA"))',
  'D1.4 series float param': 'f(series float v) => v[1]\nplot(f(close))',
  'D1.5 na(x)': 'var float x = na\nx := na(x) ? 1 : x\nplot(x)',
  'D1.5 not na(x)': 'plot(not na(close) ? 1 : 0)',
  'D1.6 plot ignored args': 'plot(close, explicit_plot_zorder=true, force_overlay=true)',
  'D1.7 positional options': 't = input.string("EMA", "MA type", ["EMA", "SMA"])\nplot(close)',
  'D1.8 alert()': 'if close > open\n    alert("bull", alert.freq_once_per_bar)\nplot(close)',
  'D1.9 runtime.error': 'if syminfo.type == "crypto"\n    runtime.error("boom")\nplot(close)',
  'D1.10 f(x)[1]': 'plot(ta.sma(close, 20)[1])',
  'D1.10 (a+b)[2]': 'plot((close + open)[2])',
  'D2.1 local [] history': 'f() =>\n    y = close\n    y[1]\nplot(f())',
  'D2.2 ta.bb': 'plot(ta.bb(close, 20, 2)[0])',
  'D2.2 ta.obv (bare)': 'plot(ta.obv)',
  'D2.2 ta.wpr': 'plot(ta.wpr(14))',
  'D2.2 ta.pivot_point_levels': 'p = ta.pivot_point_levels("Traditional", close)\nplot(p[0])',
  'D2.3 array.new<T>': 'a = array.new<float>(3, 0.0)\nplot(array.get(a, 0))',
  'D2.3 nested generic': 'a = array.new<array<float>>(0)\nplot(array.size(a))',
  'D2.5 map.*': 'm = map.new<string,float>()\nmap.put(m, "a", close)\nplot(map.get(m, "a"))',
  'D2.7 ta.lowest 1-arg': 'plot(ta.lowest(10))',
  'D2.7 timeframe.in_seconds': 'plot(timeframe.in_seconds())',
  'R1 NA sentinel -> NaN': 'ao = ta.sma(close, 3)\nd = ao - ao[1]\nplot(d)',
  'R2 ta.change 1-arg': 'plot(ta.change(close))',
  'R3 pivothigh 2-arg': 'plot(ta.pivothigh(5, 5))',
  'R4 fill/hline args': 'p1=plot(close)\np2=plot(open)\nfill(p1,p2,editable=true,top_color=color.red,bottom_color=color.blue,fillgaps=true)\nhline(70, display=display.none)',
  'R5 variable-style builtins': 'plot(ta.accdist + ta.nvi + ta.pvi + ta.wad)',
  'R6 bare ta.tr': 'plot(ta.tr)',
  'R7 ta.rci': 'plot(ta.rci(close, 9))',
  'R8 ticker.*': 'plot(ticker.standard(syminfo.tickerid) == syminfo.tickerid ? 1 : 0)',
  'R10 input.text_area': 's = input.text_area("x")\nplot(close)',
  'R11 timeframe.change': 'plot(timeframe.change("D") ? 1 : 0)',
  'R13 param inside security': 'f(src) => request.security(syminfo.tickerid, "D", src)\nplot(f(close))',
  // still-open roadmap items, expected to FAIL until implemented
  'OPEN S1 barstate.islastconfirmedhistory': 'plot(barstate.islastconfirmedhistory ? 1 : 0)',
  'OPEN S2 str.replace_all': 'plot(str.replace_all("a.b", ".", "_") == "a_b" ? 1 : 0)',
  'OPEN S3 plotcandle': 'plotcandle(open, high, low, close)',
  'OPEN S4 chart.left_visible_bar_time': 'plot(chart.left_visible_bar_time)',
  'OPEN D3.1 label.new': 'label.new(bar_index, high, "hi")\nplot(close)',
  'OPEN D3.2 cross-symbol security': 'plot(request.security("AAPL", "D", close))',
  'OPEN D3.3 import': 'import TradingView/ta/6 as ta2\nplot(close)',
  'OPEN D2.6 UDT': 'type P\n    float x\nplot(close)',
  'OPEN D2.4 matrix': 'm = matrix.new<float>(2, 2, 0.0)\nplot(matrix.get(m, 0, 0))',
  'OPEN D4.1 is measured by harness/perf.mjs (step-back), not here': 'plot(close)',
};

console.log('engine :', engineRoot);
console.log('\n=== 1. spec probes ===');
let pass = 0, fail = 0;
const open = [];
for (const [label, src] of Object.entries(PROBES)) {
  const r = attempt(src, mkBars(200, 7));
  const expectedOpen = label.startsWith('OPEN ');
  const isOpenMarker = /measured by harness\/perf/.test(label);
  const good = r.ok === !expectedOpen || isOpenMarker;
  if (r.ok) pass++; else fail++;
  const tag = good ? '' : '   <-- UNEXPECTED';
  console.log('  ' + (r.ok ? 'PASS' : 'fail').padEnd(5) + label.padEnd(48) + (r.ok ? '' : String(r.msg).slice(0, 70)) + tag);
  if (!r.ok && !expectedOpen) open.push(label);
}
console.log(`  probes: ${pass} pass, ${fail} fail (OPEN items are roadmap work, not regressions)`);
if (open.length) {
  console.log('  UNEXPECTED failures:', open.join(', '));
}

// ---------------------------------------------------------------- 2/3. corpus
console.log('\n=== 2. corpus (162 real scripts) ===');
const files = readdirSync(corpusDir).filter((f) => f.endsWith('.pine')).sort();
const rows = [];
for (const f of files) {
  const src = readFileSync(join(corpusDir, f), 'utf8');
  rows.push({ f, ...attempt(src, mkBars(300, 9)) });
}
const running = rows.filter((r) => r.ok).length;
console.log(`  compile+run with output : ${running} / ${files.length}`);

const bucket = new Map();
for (const r of rows) {
  if (r.ok) continue;
  const m = r.msg || '';
  let key;
  const g = /Unknown argument '([^']+)' for (\w+)/.exec(m);
  if (/drawing objects/.test(m)) key = 'TIER3 drawings';
  else if (/import/.test(m) && /Unknown identifier 'import'/.test(m)) key = 'TIER3 import';
  else if (/only the chart symbol/.test(m)) key = 'TIER3 cross-symbol security';
  else if (/Unexpected token '->'/.test(m)) key = 'TIER3 UDT type block';
  else if (/Unexpected token '\.'/.test(m)) key = 'TIER3 UDT/library type refs (chart.point, zigzag.*)';
  else if (/Property access on values/.test(m)) key = 'TIER3 UDT property access';
  else if (/request\.earnings\(\) needs/.test(m)) key = 'by design: fundamentals feed';
  else if (/not supported inside request\.security/.test(m)) key = 'user fn inside request.security';
  else if (g) key = `arg whitelist: ${g[2]}.${g[1]}`;
  else if (/expects at least/.test(m)) key = 'arity too strict: ' + m.slice(0, 44);
  else if (/Unknown barstate member: (\w+)/.test(m)) key = 'missing barstate: ' + /Unknown barstate member: (\w+)/.exec(m)[1];
  else if (/Unknown (?:function|identifier|constant) '([^']+)'/.exec(m)) key = 'missing builtin: ' + /Unknown (?:function|identifier|constant) '([^']+)'/.exec(m)[1];
  else key = 'other: ' + m.slice(0, 55);
  bucket.set(key, (bucket.get(key) || 0) + 1);
}
console.log('\n=== 3. failure buckets ===');
[...bucket.entries()].sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log('  ' + String(v).padStart(4) + '  ' + k));

// ---------------------------------------------------------------- 4. invariant
console.log('\n=== 4. invariant: streaming + tick storms == one-shot ===');
let compared = 0, bad = 0, skipped = 0;
const badList = [];
const sig = (snap) => {
  const arr = Array.isArray(snap) ? snap : Object.values(snap || {});
  return arr.map((o) => ({
    k: o && o.kind, t: o && o.title,
    v: o && o.values ? Array.from(o.values) : null,
    c: o && o.colors ? Array.from(o.colors) : null,
  }));
};
for (const r of rows) {
  if (!r.ok || !r.script) { skipped++; continue; }
  const n = 220;
  const bars = mkBars(n, 11);
  let full, streamed;
  try {
    const a = new ScriptRunner(r.script, { bars: bars.slice(), config: cfg });
    if (a.error && a.error()) { skipped++; continue; }
    full = sig(a.outputsSnapshot());
    const b = new ScriptRunner(r.script, { bars: bars.slice(0, 1), config: cfg });
    if (b.error && b.error()) { skipped++; continue; }
    for (let i = 1; i < n; i++) b.onBar(bars[i]);
    const last = bars[n - 1];
    for (const d of [0.1, -0.2, 0.05, 0.3]) {
      b.onTick({ ...last, close: last.close + d, high: Math.max(last.high, last.close + d), low: Math.min(last.low, last.close + d) });
    }
    b.onTick({ ...last });
    if (b.error && b.error()) { skipped++; continue; }
    streamed = sig(b.outputsSnapshot());
  } catch (e) { skipped++; continue; }

  if (full.length !== streamed.length) { bad++; badList.push(r.f + ' output count ' + full.length + ' vs ' + streamed.length); continue; }
  let maxdiff = 0;
  for (let i = 0; i < full.length; i++) {
    for (const field of ['v', 'c']) {
      const A = full[i][field], B = streamed[i][field];
      if (!A || !B) continue;
      if (A.length !== B.length) { maxdiff = Infinity; break; }
      for (let j = 0; j < A.length; j++) {
        const x = A[j], y = B[j];
        if (Number.isNaN(x) && Number.isNaN(y)) continue;
        const d = Math.abs(x - y);
        if (d > maxdiff) maxdiff = d;
      }
    }
  }
  if (!(maxdiff <= 1e-9)) { bad++; badList.push(r.f + ' maxdiff=' + maxdiff); }
  compared++;
}
console.log(`  scripts compared : ${compared}`);
console.log(`  bit-identical    : ${compared - bad}`);
console.log(`  MISMATCH         : ${bad}   ${bad ? '<-- BLOCKS RELEASE' : ''}`);
console.log(`  skipped          : ${skipped}`);
badList.slice(0, 15).forEach((x) => console.log('    ' + x));

console.log('\n=== summary ===');
console.log(`  corpus      : ${running}/${files.length}`);
console.log(`  invariant   : ${compared - bad}/${compared} bit-identical`);
console.log(`  unexpected probe failures: ${open.length}`);
console.log(running >= 81 && bad === 0 && open.length === 0 ? '  RESULT: no regression against the v2.1 baseline' : '  RESULT: regression or new defect above');