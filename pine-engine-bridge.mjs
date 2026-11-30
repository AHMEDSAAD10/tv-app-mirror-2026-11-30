// pine-engine-bridge.mjs — first integration step of pine-engine v8 into this build.
//
// Runs a Pine source file through the v8 engine over synthetic bars, so the
// project's own .pine corpus can be scored against the new engine before any
// page/worker wiring is touched.
//
// Usage:
//   node pine-engine-bridge.mjs <file.pine> [bars=500]
//   node pine-engine-bridge.mjs --dir app-local/pinets/src [bars=500]
//
// Exit code 0 when every script compiled and ran, 1 otherwise.

import fs from 'node:fs';
import path from 'node:path';
import { compile, ScriptRunner, BarSeries, randomWalk } from './pine-engine/index.js';

export function makeBars(n) {
  const walk = randomWalk(n);
  return new BarSeries(walk);
}

export function runSource(source, { bars = 500, inputs = {} } = {}) {
  const compiled = compile(source);
  const series = makeBars(bars);
  const runner = new ScriptRunner(compiled, { series });
  if (Object.keys(inputs).length) runner.setInputs(inputs);
  runner.run();
  return { runner, outputs: runner.outputs ? runner.outputs() : null, compiled };
}

function score(file, bars) {
  const src = fs.readFileSync(file, 'utf8');
  const t0 = Date.now();
  try {
    const { outputs } = runSource(src, { bars });
    const ms = Date.now() - t0;
    const plots = outputs && outputs.plots ? Object.keys(outputs.plots).length : 0;
    const shapes = outputs && outputs.shapes ? outputs.shapes.length : 0;
    return { file, ok: true, ms, plots, shapes };
  } catch (e) {
    return { file, ok: false, ms: Date.now() - t0, error: String(e && e.message || e).slice(0, 160) };
  }
}

const args = process.argv.slice(2);
const barsArg = args.find((a) => /^\d+$/.test(a));
const bars = barsArg ? Number(barsArg) : 500;
const rest = args.filter((a) => a !== barsArg);

if (!rest.length) {
  console.error('usage: node pine-engine-bridge.mjs <file.pine> [bars] | --dir <dir> [bars]');
  process.exit(2);
}

let files = [];
if (rest[0] === '--dir') {
  const dir = rest[1];
  files = fs.readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.pine'))
    .map((f) => path.join(dir, f));
} else {
  files = rest;
}

let pass = 0;
const failures = [];
for (const f of files) {
  const r = score(f, bars);
  if (r.ok) {
    pass += 1;
    if (files.length <= 3) console.log('ok  ', path.basename(f), `${r.ms}ms`, 'plots=' + r.plots, 'shapes=' + r.shapes);
  } else {
    failures.push(r);
    if (files.length <= 3) console.log('FAIL', path.basename(f), '-', r.error);
  }
}

console.log(`\n${pass}/${files.length} ran through pine-engine v0.8.0 (${bars} bars)`);
if (failures.length) {
  console.log('\nfailures:');
  for (const f of failures.slice(0, 40)) console.log(' ', path.basename(f.file), '-', f.error);
  if (failures.length > 40) console.log(`  ... ${failures.length - 40} more`);
}
process.exit(failures.length ? 1 : 0);