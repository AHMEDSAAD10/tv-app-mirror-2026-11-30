// deploy/docker-entrypoint.mjs — runs wsproxy.js and serve.js as one unit.
// If either process exits, the container exits, so the platform restarts it.
'use strict';
import { spawn } from 'node:child_process';

const children = ['wsproxy.js', 'serve.js'].map((file) =>
  spawn(process.execPath, [file], { stdio: 'inherit', env: process.env })
);

let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const c of children) { try { c.kill('SIGTERM'); } catch (e) { /* gone */ } }
  setTimeout(() => process.exit(code == null ? 0 : code), 1500).unref();
}

for (const c of children) {
  c.on('exit', (code, signal) => {
    console.error('[entrypoint] child exited code=' + code + ' signal=' + signal);
    stop(code == null ? (signal ? 143 : 0) : code);
  });
}
process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));
