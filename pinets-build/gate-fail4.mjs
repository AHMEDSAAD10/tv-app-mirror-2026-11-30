// Regression gate for the PineTS rebuild.
//
// Runs the four target scripts against BOTH the published `pinets` package and
// the rebuilt bundle, then checks each against its recorded expectation. The
// rebuild is only trusted while every script matches what we last proved:
//
//   same      published and rebuilt fail with the same message (untouched gap)
//   ok        published fails, rebuilt passes (fix landed)
//   advanced  both fail, but the rebuilt failure is the known NEXT defect
//             behind the fix (asserted by message token, so it cannot drift)
//
//   node gate-fail4.mjs
//
// When a fix lands, move its slug from `same`/`advanced` to `ok`.
import { spawnSync } from 'node:child_process';

const EXPECT = {
  // All four were PineTS gaps in the published bundle and now pass on the
  // rebuilt one. Kept as a named set because these are the scripts the rebuild
  // was made for: a regression here means the engine lost a fix.
  'multi-time-period-charts': { state: 'ok' },
  performance: { state: 'ok' },
  'technical-ratings': { state: 'ok' },
  seasonality: { state: 'ok' },
};

function run(entry) {
  const res = spawnSync(process.execPath, ['probe-fail4.mjs'], {
    cwd: import.meta.dirname,
    env: { ...process.env, PINETS_ENTRY: entry },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const out = (res.stdout || '') + (res.stderr || '');
  const map = new Map();
  let current = null;
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^(OK|FAIL)\s+(\S+)(?:\s*\||\s*$)/);
    if (m) {
      current = m[2];
      map.set(current, { ok: m[1] === 'OK', msg: '' });
      continue;
    }
    const t = line.trim();
    if (current && t && !map.get(current).msg) map.set(current, { ...map.get(current), msg: t });
  }
  return map;
}

const published = run('pinets');
const rebuilt = run('./pinets-local/pinets.min.es.js');

let bad = 0;
for (const [slug, exp] of Object.entries(EXPECT)) {
  const a = published.get(slug);
  const b = rebuilt.get(slug);
  if (!a || !b) {
    console.log(`MISSING  ${slug}  published=${!!a} rebuilt=${!!b}`);
    bad++;
    continue;
  }
  let ok = false;
  let detail = '';
  if (exp.state === 'same') {
    ok = a.ok === b.ok && a.msg === b.msg;
    detail = `published=${a.ok ? 'OK' : 'FAIL'} rebuilt=${b.ok ? 'OK' : 'FAIL'}`;
    if (!ok) detail += `\n           published: ${a.msg}\n           rebuilt  : ${b.msg}`;
  } else if (exp.state === 'ok') {
    ok = !a.ok && b.ok;
    detail = `published=${a.ok ? 'OK' : 'FAIL'} rebuilt=${b.ok ? 'OK' : 'FAIL'}`;
  } else if (exp.state === 'advanced') {
    ok = !a.ok && !b.ok && b.msg.includes(exp.token);
    detail = `published=${a.ok ? 'OK' : 'FAIL'} rebuilt=${b.ok ? 'OK' : 'FAIL'} next=${JSON.stringify(b.msg.slice(0, 70))}`;
    if (!ok) detail += `\n           expected token: ${exp.token}`;
  }
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'}     ${slug.padEnd(26)} ${exp.state.padEnd(9)} ${detail}`);
}

console.log(bad === 0 ? 'GATE PASS' : `GATE FAIL (${bad})`);
process.exit(bad === 0 ? 0 : 1);