import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { compile, ScriptRunner, randomWalk } from '../index.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'examples');
const examples = readdirSync(dir).filter(f => f.endsWith('.pine'));
const bars = randomWalk({ count: 800, seed: 9, start: 100, vol: 1.5, t0: 1700006400, step: 3600 });

test('all example scripts compile and run', () => {
  assert.ok(examples.length >= 7, `expected the example scripts, found ${examples.length}`);
  for (const f of examples) {
    const src = readFileSync(join(dir, f), 'utf8');
    const script = compile(src);
    const runner = new ScriptRunner(script, { bars, config: { tickerid: 'TEST:SYM', resolution: '60' } });
    assert.ok(!runner.error(), `${f}: runtime error ${runner.error() && runner.error().message}`);
    const plots = runner.outputs().filter(o => o.kind === 'plot');
    assert.ok(plots.length >= 1, `${f}: no plots`);
    // some non-na values after warmup
    const vals = plots[0].values.toArray();
    assert.ok(vals.slice(50).some(v => !Number.isNaN(v)), `${f}: plot all na`);
    // a tick still works and stays consistent
    const last = bars[bars.length - 1];
    runner.onTick({ ...last, close: last.close + 0.4 });
    assert.ok(!runner.error(), `${f}: tick error`);
  }
});

test('all example scripts survive a tick storm', () => {
  for (const f of examples) {
    const src = readFileSync(join(dir, f), 'utf8');
    const script = compile(src);
    const runner = new ScriptRunner(script, { bars, config: { tickerid: 'TEST:SYM', resolution: '60' } });
    const last = bars[bars.length - 1];
    for (let k = 0; k < 50; k++) {
      runner.onTick({ ...last, close: last.close + Math.sin(k) * 0.5, high: last.high + 0.3, low: last.low - 0.3 });
    }
    runner.onTick({ ...last });
    assert.ok(!runner.error(), `${f}: storm error`);
  }
});
